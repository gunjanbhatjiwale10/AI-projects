/**
 * Blocato® Arcade - Cloud Account, Profile, Guest Migration, Session Verification & Official Leaderboard Service
 * Uses Firebase Auth (in-memory ID tokens), Firestore (hardened security rules), and verified Express session APIs.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  Timestamp,
} from 'firebase/firestore';
import {
  deleteUser,
  sendEmailVerification,
  sendPasswordResetEmail,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AuthProvider, AuthUser } from '../types/auth';
import type { GameMode, GameSettings, ScoreEntry, UserProfile } from '../types/tetris';
import { CHALLENGE_POOL } from '../utils/dailyChallenge';
import { resolveProfileConflict, type CloudProfileSnapshot } from '../sync/conflictResolution';
import type { ClearEvent, PiecePlacement, VerificationResult } from '../server/antiCheat';
import type { SlowMotionEvent } from '../utils/gameplayEnhancements';
import type {
  FreeToPlayPolicy,
  MilestoneFrequency,
  MilestoneRewardClass,
} from '../config/coinEconomyConfig';
import {
  DEFAULT_CRICKET_PREFERENCES,
  findCountryByCode,
  type CricketPreferences,
} from '../types/cricket';
import { resolveApiUrl } from '../utils/runtime';
import { idbGetKv, idbSetKv } from '../storage/indexedDb';
import {
  getLeaderboardCycleWindow,
  type LeaderboardCycle,
  type LeaderboardCycleWindow,
} from '../utils/leaderboardCycles';
import type {
  AchievementProgressView,
  CosmeticLoadout,
  ProgressionSnapshot,
} from '../server/progressionStore';
import type { CosmeticCategory } from '../config/engagementConfig';
import type { AllowedTelemetryEvent } from '../server/observability';

export interface ClientWalletTransaction {
  transactionId: string;
  sessionId: string;
  type: 'milestone_reward' | 'revive_spend' | 'revive_refund';
  amount: number;
  balanceAfter: number;
  mode?: GameMode;
  milestoneId?: string;
  milestoneName?: string;
  rewardClass?: MilestoneRewardClass;
  frequency?: MilestoneFrequency;
  createdAtMs: number;
}

export interface ClientAwardedMilestone {
  milestoneId: string;
  name: string;
  coins: number;
  rewardClass: MilestoneRewardClass;
  frequency: MilestoneFrequency;
  transactionId: string;
  nextEligibilityLabel: string;
}

export interface ClientMilestoneStatus {
  id: string;
  name: string;
  description: string;
  coins: number;
  rewardClass: MilestoneRewardClass;
  frequency: MilestoneFrequency;
  eligibleModes: readonly GameMode[];
  maxClaimsPerPeriod: number;
  resetTimezone: string;
  status: 'available' | 'claimed_once' | 'period_cap_reached';
  claimsInCurrentPeriod: number;
  nextEligibilityLabel: string;
}

export interface ClientCoinWallet {
  userId: string;
  balance: number;
  transactions: ClientWalletTransaction[];
  milestones: ClientMilestoneStatus[];
  reviveCostCoins: number;
  maxRevivesPerSession: number;
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  freeToPlayPolicy: FreeToPlayPolicy;
  pendingSettlementCount?: number;
}

export type ClientRewardSettlementSummary =
  import('../server/rewardSettlementStore').RewardSettlementPublicSummary;

export interface WalletFetchResult {
  ok: boolean;
  wallet: ClientCoinWallet | null;
  error?: string;
  status?: number;
  corrupted?: boolean;
}

export interface ReconcileSettlementApiResponse {
  ok: boolean;
  settlement?: ClientRewardSettlementSummary;
  settlements?: ClientRewardSettlementSummary[];
  reconciledCount?: number;
  remainingPendingCount?: number;
  wallet?: ClientCoinWallet;
  reason?: string;
  error?: string;
}

export interface ClientCoinRewardResponse {
  ok: boolean;
  balance: number;
  creditedCoins: number;
  awardedMilestones: ClientAwardedMilestone[];
  transactions: ClientWalletTransaction[];
  milestones: ClientMilestoneStatus[];
  configVersion: string;
  approvalStatus: 'illustrative_unapproved' | 'approved_production';
  duplicate: boolean;
  replayVerified?: boolean;
  reason?: string;
  error?: string;
}

export interface ClientReviveResponse {
  ok: boolean;
  sessionId?: string;
  revived?: boolean;
  reviveCount?: number;
  reviveTransactionId?: string;
  revivePlacementSeq?: number;
  clearTopOccupiedRows?: number;
  costCoins?: number;
  balance?: number;
  duplicate?: boolean;
  reason?: string;
  error?: string;
}

export interface ActiveCompetitiveSession {
  sessionId: string;
  nonce: string;
  seed?: number;
  mode: GameMode;
  rulesetVersion: string;
  startedAtMs: number;
  expiresAtMs: number;
}

export interface OfficialLeaderboardPage {
  entries: ScoreEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  cycle: LeaderboardCycle;
  cycleWindow: LeaderboardCycleWindow;
  fromCache?: boolean;
  cachedAtMs?: number;
}

export interface VerifiedScoreSubmissionResponse extends VerificationResult {
  newlyUnlockedAchievements?: AchievementProgressView[];
  updatedPersonalBestGhost?: boolean;
  rewardSettlement?: ClientRewardSettlementSummary;
}

export interface ClaimRewardApiResponse {
  ok: boolean;
  duplicate?: boolean;
  creditedCoins?: number;
  creditedXp?: number;
  balance?: number;
  reason?: string;
  error?: string;
  snapshot?: ProgressionSnapshot;
}

export interface PurchaseCosmeticApiResponse {
  ok: boolean;
  duplicate?: boolean;
  balance?: number;
  reason?: string;
  error?: string;
  snapshot?: ProgressionSnapshot;
}

export interface EquipCosmeticApiResponse {
  ok: boolean;
  equippedCosmetics?: CosmeticLoadout;
  reason?: string;
  error?: string;
  snapshot?: ProgressionSnapshot;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

function sanitizeDocId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned && VALID_ID_REGEX.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: string | undefined, maxLen: number, fallback: string): string {
  const trimmed = (val || '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function clampAvatar(avatar: string | undefined): string {
  if (!avatar || avatar.length > 2500) return 'preset:ninja';
  return avatar;
}

function toIsoDate(dateStr?: string): string {
  if (dateStr && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateStr)) return dateStr;
  return new Date().toISOString().split('T')[0];
}

function timestampToMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }
  return Date.now();
}

/**
 * Retrieve fresh Firebase ID token directly from memory (never persisted to localStorage)
 */
export async function getActiveIdToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function resolveFirebaseProvider(fbUser: FirebaseUser): AuthProvider {
  const providerIds = new Set(fbUser.providerData.map((p) => p.providerId));
  if (providerIds.has('google.com')) return 'google';
  if (providerIds.has('apple.com')) return 'apple';
  if (providerIds.has('facebook.com')) return 'facebook';
  if (providerIds.has('twitter.com')) return 'twitter';
  return 'email';
}

const inFlightUserBootstrap = new Map<
  string,
  Promise<{ authUser: AuthUser; mergedProfile: UserProfile; needsGuestMigrationPrompt: boolean }>
>();

/**
 * Bootstrap or load private /users/{uid} and public-safe /profiles/{uid} on sign-in.
 * Serialized per UID so concurrent onAuthStateChanged + signInWithPopup callbacks never
 * issue racing setDoc() creates that collide on immutable createdAt rules.
 */
export async function ensureUserAccountAndProfile(
  fbUser: FirebaseUser,
  localProfile: UserProfile,
  options?: { phoneNumber?: string; termsAcceptedAt?: string }
): Promise<{ authUser: AuthUser; mergedProfile: UserProfile; needsGuestMigrationPrompt: boolean }> {
  const uid = fbUser.uid;
  const existingPromise = inFlightUserBootstrap.get(uid);
  if (existingPromise) {
    const result = await existingPromise;
    // If the caller also provided a phone number after the first call started, apply it safely via updateDoc
    const extraPhone = options?.phoneNumber?.trim().slice(0, 32);
    if (
      extraPhone &&
      fbUser.emailVerified &&
      result.authUser.accountStatus !== 'deleted' &&
      extraPhone !== result.authUser.phoneNumber
    ) {
      try {
        await updateDoc(doc(db, 'users', uid), {
          phoneNumber: extraPhone,
          updatedAt: serverTimestamp(),
        });
        return {
          ...result,
          authUser: { ...result.authUser, phoneNumber: extraPhone },
        };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    }
    return result;
  }

  const bootstrapPromise = runEnsureUserAccountAndProfile(fbUser, localProfile, options);
  inFlightUserBootstrap.set(uid, bootstrapPromise);
  try {
    return await bootstrapPromise;
  } finally {
    if (inFlightUserBootstrap.get(uid) === bootstrapPromise) {
      inFlightUserBootstrap.delete(uid);
    }
  }
}

async function runEnsureUserAccountAndProfile(
  fbUser: FirebaseUser,
  localProfile: UserProfile,
  options?: { phoneNumber?: string; termsAcceptedAt?: string }
): Promise<{ authUser: AuthUser; mergedProfile: UserProfile; needsGuestMigrationPrompt: boolean }> {
  const uid = fbUser.uid;
  const provider = resolveFirebaseProvider(fbUser);
  const email = (fbUser.email || '').trim().toLowerCase();
  const displayNameFallback = clampString(
    fbUser.displayName || localProfile.name || email.split('@')[0],
    30,
    'Arcade Player'
  );
  const termsAcceptedAt = options?.termsAcceptedAt || new Date().toISOString();

  // If email is not yet verified, Firestore rules block writes (by security design).
  // Return an authenticated session shell with emailVerified=false so UI prompts verification cleanly.
  if (!fbUser.emailVerified) {
    return {
      authUser: {
        id: uid,
        displayName: displayNameFallback,
        email,
        emailVerified: false,
        phoneNumber: options?.phoneNumber?.trim() || undefined,
        provider,
        avatar: clampAvatar(localProfile.avatar),
        title: clampString(localProfile.title, 40, 'Arcade Member'),
        createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
        isVerified: false,
        accountStatus: 'active',
        guestMigrated: false,
      },
      mergedProfile: {
        ...localProfile,
        name: displayNameFallback,
      },
      needsGuestMigrationPrompt: false,
    };
  }

  const userDocRef = doc(db, 'users', uid);
  const profileDocRef = doc(db, 'profiles', uid);

  let guestMigrated = false;
  let accountStatus: 'active' | 'deletion_requested' | 'deleted' = 'active';
  let phoneNumber = options?.phoneNumber?.trim() || '';

  // 1. Ensure /users/{uid} exists
  try {
    const userSnap = await getDoc(userDocRef);
    if (!userSnap.exists()) {
      const userPayload: Record<string, unknown> = {
        uid,
        email: clampString(email, 254, 'player@blocato.app'),
        provider,
        role: 'player',
        accountStatus: 'active',
        termsAcceptedAt: termsAcceptedAt.slice(0, 64),
        guestMigrated: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (phoneNumber) {
        userPayload.phoneNumber = phoneNumber.slice(0, 32);
      }
      await setDoc(userDocRef, userPayload);
    } else {
      const data = userSnap.data();
      guestMigrated = Boolean(data.guestMigrated);
      accountStatus = data.accountStatus || 'active';
      phoneNumber = data.phoneNumber || phoneNumber;

      if (options?.phoneNumber?.trim() && options.phoneNumber.trim() !== data.phoneNumber && accountStatus !== 'deleted') {
        await updateDoc(userDocRef, {
          phoneNumber: options.phoneNumber.trim().slice(0, 32),
          updatedAt: serverTimestamp(),
        });
        phoneNumber = options.phoneNumber.trim().slice(0, 32);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  // 2. Ensure /profiles/{uid} exists and resolve conflicts deterministically
  let mergedProfile: UserProfile = { ...localProfile };
  try {
    const profileSnap = await getDoc(profileDocRef);
    const localBadgeIds = (localProfile.badges || []).map((b) => b.id).slice(0, 20);

    if (!profileSnap.exists()) {
      const country = findCountryByCode(localProfile.countryCode);
      // DEV-013 / BR-003: Client profile creation initializes authoritative xp=0, badges=[]
      // Server progression store remains the sole authority for earned XP and badges.
      const initialProfile = {
        userId: uid,
        displayName: displayNameFallback,
        avatar: clampAvatar(localProfile.avatar),
        title: clampString(localProfile.title, 40, 'Arcade Novice'),
        badges: [] as string[],
        xp: 0,
        countryCode: country.code,
        countryName: country.name,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(profileDocRef, initialProfile);
      mergedProfile = {
        name: initialProfile.displayName,
        avatar: initialProfile.avatar,
        title: initialProfile.title,
        countryCode: initialProfile.countryCode,
        countryName: initialProfile.countryName,
        badges: localProfile.badges || [],
        xp: Math.max(0, Math.round(localProfile.xp || 0)),
        version: 1,
        updatedAt: new Date().toISOString(),
      };
    } else {
      const remoteData = profileSnap.data();
      const remoteSnapshot: CloudProfileSnapshot = {
        displayName: remoteData.displayName || displayNameFallback,
        avatar: remoteData.avatar || 'preset:ninja',
        title: remoteData.title || 'Arcade Novice',
        badges: Array.isArray(remoteData.badges) ? remoteData.badges : [],
        xp: typeof remoteData.xp === 'number' ? remoteData.xp : 0,
        version: typeof remoteData.version === 'number' ? remoteData.version : 1,
        updatedAtMs: timestampToMs(remoteData.updatedAt),
      };

      const localSnapshot: CloudProfileSnapshot = {
        displayName: clampString(localProfile.name, 30, displayNameFallback),
        avatar: clampAvatar(localProfile.avatar),
        title: clampString(localProfile.title, 40, 'Arcade Novice'),
        badges: localBadgeIds,
        xp: Math.max(0, Math.round(localProfile.xp || 0)),
        version: localProfile.version || 0,
        updatedAtMs: localProfile.updatedAt ? Date.parse(localProfile.updatedAt) || 0 : 0,
      };

      const { merged } = resolveProfileConflict(localSnapshot, remoteSnapshot);
      const resolvedCountry = findCountryByCode(
        typeof remoteData.countryCode === 'string'
          ? remoteData.countryCode
          : localProfile.countryCode
      );

      // Rehydrate full Badge objects from CHALLENGE_POOL for UI display
      const hydratedBadges = merged.badges
        .map((badgeId) => {
          const existingLocal = (localProfile.badges || []).find((b) => b.id === badgeId);
          if (existingLocal) return existingLocal;
          const match = CHALLENGE_POOL.find((c) => c.badgeReward.id === badgeId);
          return match ? { ...match.badgeReward } : null;
        })
        .filter((b): b is NonNullable<typeof b> => b !== null);

      mergedProfile = {
        name: merged.displayName,
        avatar: merged.avatar,
        title: merged.title,
        countryCode: resolvedCountry.code,
        countryName:
          typeof remoteData.countryName === 'string' && remoteData.countryName.trim()
            ? remoteData.countryName.trim().slice(0, 60)
            : resolvedCountry.name,
        badges: hydratedBadges,
        xp: merged.xp,
        version: merged.version,
        updatedAt: new Date(merged.updatedAtMs).toISOString(),
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `profiles/${uid}`);
  }

  return {
    authUser: {
      id: uid,
      displayName: mergedProfile.name,
      email,
      emailVerified: true,
      phoneNumber: phoneNumber || undefined,
      provider,
      avatar: mergedProfile.avatar,
      title: mergedProfile.title || 'Arcade Novice',
      createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
      isVerified: true,
      accountStatus,
      guestMigrated,
    },
    mergedProfile,
    needsGuestMigrationPrompt: !guestMigrated && accountStatus === 'active',
  };
}

/**
 * Sync updated profile to Firestore /profiles/{uid} with optimistic conflict resolution (US-007, US-012)
 */
export async function syncProfileToCloud(profile: UserProfile): Promise<UserProfile | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;

  const uid = fbUser.uid;
  const profileDocRef = doc(db, 'profiles', uid);

  try {
    const snap = await getDoc(profileDocRef);
    const localBadgeIds = (profile.badges || []).map((b) => b.id).slice(0, 20);
    const localSnapshot: CloudProfileSnapshot = {
      displayName: clampString(profile.name, 30, 'Arcade Player'),
      avatar: clampAvatar(profile.avatar),
      title: clampString(profile.title, 40, 'Arcade Novice'),
      badges: localBadgeIds,
      xp: Math.max(0, Math.min(1000000, Math.round(profile.xp || 0))),
      version: Math.max(1, (profile.version || 0) + 1),
      updatedAtMs: Date.now(),
    };

    const country = findCountryByCode(profile.countryCode);

    if (!snap.exists()) {
      // DEV-013 / BR-003: Client creates display profile only; xp=0 & badges=[]
      await setDoc(profileDocRef, {
        userId: uid,
        displayName: localSnapshot.displayName,
        avatar: localSnapshot.avatar,
        title: localSnapshot.title,
        badges: [],
        xp: 0,
        countryCode: country.code,
        countryName: country.name,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        ...profile,
        countryCode: country.code,
        countryName: country.name,
        version: 1,
        updatedAt: new Date().toISOString(),
      };
    }

    const remoteData = snap.data();
    const remoteSnapshot: CloudProfileSnapshot = {
      displayName: remoteData.displayName || 'Arcade Player',
      avatar: remoteData.avatar || 'preset:ninja',
      title: remoteData.title || 'Arcade Novice',
      badges: Array.isArray(remoteData.badges) ? remoteData.badges : [],
      xp: typeof remoteData.xp === 'number' ? remoteData.xp : 0,
      version: typeof remoteData.version === 'number' ? remoteData.version : 1,
      updatedAtMs: timestampToMs(remoteData.updatedAt),
    };

    // Ensure local explicit save bumps version above remote for editable display fields only.
    const { merged } = resolveProfileConflict(
      { ...localSnapshot, version: Math.max(localSnapshot.version, remoteSnapshot.version + 1) },
      remoteSnapshot
    );

    // DEV-013 / BR-003: Never write xp or badges from client; only editable display fields.
    await updateDoc(profileDocRef, {
      displayName: merged.displayName,
      avatar: merged.avatar,
      title: merged.title,
      countryCode: country.code,
      countryName: country.name,
      version: merged.version,
      updatedAt: serverTimestamp(),
    });

    return {
      ...profile,
      name: merged.displayName,
      avatar: merged.avatar,
      title: merged.title,
      countryCode: country.code,
      countryName: country.name,
      xp: profile.xp,
      version: merged.version,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `profiles/${uid}`);
  }
}

/**
 * Sync private game settings to /users/{uid}/private/settings
 */
export async function syncSettingsToCloud(
  settings: GameSettings,
  version: number
): Promise<number | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  const uid = fbUser.uid;
  const ref = doc(db, 'users', uid, 'private', 'settings');

  try {
    const snap = await getDoc(ref);
    const nextVersion = snap.exists()
      ? Math.max((snap.data().version || 1) + 1, version)
      : Math.max(1, version);

    const safeMap: Record<string, unknown> = {
      soundVolume: settings.soundVolume,
      musicVolume: settings.musicVolume,
      soundEnabled: settings.soundEnabled,
      musicEnabled: settings.musicEnabled,
      musicMode: settings.musicMode,
      aiVoiceEnabled: settings.aiVoiceEnabled,
      ghostPiece: settings.ghostPiece,
      gridLines: settings.gridLines,
      screenShake: settings.screenShake,
      hapticFeedback: settings.hapticFeedback,
      theme: settings.theme,
      das: settings.das,
      arr: settings.arr,
      touchLayout: settings.touchLayout,
      gestureControls: settings.gestureControls,
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        userId: uid,
        kind: 'settings',
        version: nextVersion,
        data: safeMap,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        version: nextVersion,
        data: safeMap,
        updatedAt: serverTimestamp(),
      });
    }
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/settings`);
  }
}

/**
 * Load private cricket & country preferences from /users/{uid}/private/cricketPreferences
 */
export async function loadCricketPreferencesFromCloud(): Promise<CricketPreferences | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  const uid = fbUser.uid;
  const ref = doc(db, 'users', uid, 'private', 'cricketPreferences');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const raw = snap.data()?.data || {};
    const country = findCountryByCode(raw.countryCode);
    const followedCompetitions = Array.isArray(raw.followedCompetitions)
      ? raw.followedCompetitions.filter((c: unknown): c is 'ipl' | 'icc_events' => c === 'ipl' || c === 'icc_events')
      : DEFAULT_CRICKET_PREFERENCES.followedCompetitions;
    const followedTeams = Array.isArray(raw.followedTeams)
      ? raw.followedTeams.filter((t: unknown): t is string => typeof t === 'string' && t.length > 0).slice(0, 12)
      : DEFAULT_CRICKET_PREFERENCES.followedTeams;

    return {
      ...DEFAULT_CRICKET_PREFERENCES,
      countryCode: country.code,
      countryName: country.name,
      followedTeams: followedTeams.length > 0 ? followedTeams : ['india'],
      followedCompetitions,
      showLiveTicker: typeof raw.showLiveTicker === 'boolean' ? raw.showLiveTicker : true,
      tickerMode: raw.tickerMode === 'live_and_recent' ? 'live_and_recent' : 'live_only',
      showCachedOfflineScores:
        typeof raw.showCachedOfflineScores === 'boolean' ? raw.showCachedOfflineScores : true,
      matchDetailMode: 'summary',
      maxTickerMatches:
        typeof raw.maxTickerMatches === 'number'
          ? Math.max(1, Math.min(5, Math.round(raw.maxTickerMatches)))
          : 5,
      preferredLanguage: typeof raw.preferredLanguage === 'string' ? raw.preferredLanguage.slice(0, 12) : 'en',
      timezone: typeof raw.timezone === 'string' ? raw.timezone.slice(0, 60) : 'Asia/Kolkata',
      version: typeof snap.data()?.version === 'number' ? snap.data().version : 1,
      updatedAt: new Date(timestampToMs(snap.data()?.updatedAt)).toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/private/cricketPreferences`);
  }
}

/**
 * Sync private cricket & country preferences to /users/{uid}/private/cricketPreferences
 */
export async function syncCricketPreferencesToCloud(
  prefs: CricketPreferences
): Promise<number | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  const uid = fbUser.uid;
  const ref = doc(db, 'users', uid, 'private', 'cricketPreferences');

  try {
    const snap = await getDoc(ref);
    const nextVersion = snap.exists()
      ? Math.max((snap.data().version || 1) + 1, prefs.version || 1)
      : Math.max(1, prefs.version || 1);

    const country = findCountryByCode(prefs.countryCode);
    const safeMap: Record<string, unknown> = {
      countryCode: country.code,
      countryName: country.name,
      followedTeams: prefs.followedTeams.slice(0, 12),
      followedCompetitions: prefs.followedCompetitions.filter(
        (c) => c === 'ipl' || c === 'icc_events'
      ),
      showLiveTicker: Boolean(prefs.showLiveTicker),
      tickerMode: prefs.tickerMode === 'live_and_recent' ? 'live_and_recent' : 'live_only',
      showCachedOfflineScores: Boolean(prefs.showCachedOfflineScores),
      matchDetailMode: 'summary',
      maxTickerMatches: Math.max(1, Math.min(5, Math.round(prefs.maxTickerMatches || 5))),
      preferredLanguage: (prefs.preferredLanguage || 'en').slice(0, 12),
      timezone: (prefs.timezone || 'Asia/Kolkata').slice(0, 60),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        userId: uid,
        kind: 'cricketPreferences',
        version: nextVersion,
        data: safeMap,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        version: nextVersion,
        data: safeMap,
        updatedAt: serverTimestamp(),
      });
    }
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/cricketPreferences`);
  }
}

/**
 * Idempotent Guest-to-Account Migration (US-008)
 * - Transfers local profile, settings, and historical local player scores.
 * - Guest scores are strictly stored as validationStatus='local_migrated' (NEVER promoted to official verified rankings!).
 * - Safe against retries using /users/{uid}/migrations/{migrationKey}.
 */
export async function migrateGuestDataToAccount(params: {
  migrationKey: string;
  localProfile: UserProfile;
  localSettings: GameSettings;
  localPlayerScores: ScoreEntry[];
}): Promise<{ alreadyMigrated: boolean; migratedScores: number }> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) {
    throw new Error('Please verify your email address before migrating local data.');
  }

  const uid = fbUser.uid;
  const safeKey = sanitizeDocId(params.migrationKey, 'mig');
  const migrationRef = doc(db, 'users', uid, 'migrations', safeKey);

  try {
    const existingMig = await getDoc(migrationRef);
    if (existingMig.exists()) {
      return {
        alreadyMigrated: true,
        migratedScores: existingMig.data().migratedScoreCount || 0,
      };
    }

    // 1. Merge profile & settings to cloud
    await syncProfileToCloud(params.localProfile);
    await syncSettingsToCloud(params.localSettings, 1);

    // 2. Migrate only actual local player historical scores (exclude sample Hall of Fame)
    const eligibleScores = params.localPlayerScores
      .filter((s) => s.isLocalPlayer && !s.isSample)
      .slice(0, 50);

    let migratedScores = 0;
    for (const s of eligibleScores) {
      const scoreDocId = sanitizeDocId(`mig_${uid.slice(0, 8)}_${s.id}`, 'migscore');
      const scoreRef = doc(db, 'scores', scoreDocId);
      const existingScore = await getDoc(scoreRef);
      if (!existingScore.exists()) {
        await setDoc(scoreRef, {
          userId: uid,
          playerName: clampString(s.playerName || params.localProfile.name, 30, 'Arcade Player'),
          avatar: clampAvatar(s.avatar || params.localProfile.avatar),
          mode: s.mode,
          verifiedScore: Math.max(0, Math.min(50000000, Math.round(s.score || 0))),
          lines: Math.max(0, Math.min(100000, Math.round(s.lines || 0))),
          level: Math.max(1, Math.min(99, Math.round(s.level || 1))),
          elapsedMs: Math.max(0, Math.min(86400000, Math.round(s.timeMs || 0))),
          validationStatus: 'local_migrated',
          reasonCodes: ['GUEST_LOCAL_MIGRATED'],
          sessionId: scoreDocId,
          verificationSignature: 'guest_migrated',
          rulesetVersion: 'line-wipe-v1',
          date: toIsoDate(s.date),
          createdAt: serverTimestamp(),
        });
        migratedScores++;
      }
    }

    // 3. Write immutable migration record & flag account migrated
    await setDoc(migrationRef, {
      userId: uid,
      migrationKey: safeKey,
      migratedScoreCount: migratedScores,
      migratedSettings: true,
      migratedProfile: true,
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'users', uid), {
      guestMigrated: true,
      updatedAt: serverTimestamp(),
    });

    return { alreadyMigrated: false, migratedScores };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/migrations/${safeKey}`);
  }
}

/**
 * Account Recovery (US-009): Send password reset email
 */
export async function sendAccountPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

/**
 * Resend Email Verification for Email/Password accounts
 */
export async function resendAccountEmailVerification(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('No active account session found.');
  }
  await sendEmailVerification(auth.currentUser);
}

export interface AccountDeletionResult {
  status: 'completed' | 'requires_reauth' | 'partial_retry_needed';
  authDeleted: boolean;
  deletionRequestedRecorded: boolean;
  failedSteps: string[];
  message: string;
}

export interface AccountDeletionAdapter {
  recordDeletionRequested: () => Promise<boolean>;
  deleteUserOwnedDocs: () => Promise<string[]>;
  deleteAuthIdentity: () => Promise<void>;
}

/**
 * Pure, resumable account deletion workflow (BR-008, SEC-A11):
 * 1. Records `deletion_requested` BEFORE any destructive operations.
 * 2. Deletes user-owned profile and private documents, tracking any failures explicitly.
 * 3. Attempts Firebase Auth identity deletion; if `auth/requires-recent-login` occurs,
 *    leaves the account in `deletion_requested` so the user can reauthenticate and resume
 *    without ever falsely claiming completion.
 */
export async function executeResumableAccountDeletion(
  adapter: AccountDeletionAdapter
): Promise<AccountDeletionResult> {
  let deletionRequestedRecorded = false;
  try {
    deletionRequestedRecorded = await adapter.recordDeletionRequested();
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unable to record deletion request.';
    return {
      status: 'partial_retry_needed',
      authDeleted: false,
      deletionRequestedRecorded: false,
      failedSteps: ['record_deletion_requested'],
      message: `Could not start account deletion (${detail}). No data was finalized; please retry.`,
    };
  }

  const failedSteps = await adapter.deleteUserOwnedDocs();
  if (failedSteps.length > 0) {
    return {
      status: 'partial_retry_needed',
      authDeleted: false,
      deletionRequestedRecorded,
      failedSteps,
      message:
        'Some cloud profile or preference records could not be deleted yet. Your deletion request is saved — please retry to finish cleanup.',
    };
  }

  try {
    await adapter.deleteAuthIdentity();
    return {
      status: 'completed',
      authDeleted: true,
      deletionRequestedRecorded,
      failedSteps: [],
      message: 'Your account, public profile, and private settings have been permanently deleted.',
    };
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code || '';
    if (code === 'auth/requires-recent-login') {
      return {
        status: 'requires_reauth',
        authDeleted: false,
        deletionRequestedRecorded,
        failedSteps: ['delete_auth_identity'],
        message:
          'Recent sign-in required: your deletion request has been recorded and your profile/settings were removed, but your login identity is still active. Sign out, sign back in, and click Confirm Permanent Deletion again to finish.',
      };
    }

    const detail = error instanceof Error ? error.message : 'Authentication deletion failed.';
    return {
      status: 'partial_retry_needed',
      authDeleted: false,
      deletionRequestedRecorded,
      failedSteps: ['delete_auth_identity'],
      message: `Account deletion did not finish (${detail}). Your deletion request remains active — please retry.`,
    };
  }
}

/**
 * Confirmed Account Deletion (BR-008, SEC-A11):
 * Records `deletion_requested` first, removes public profile & private subcollection docs,
 * then deletes Firebase Auth identity. Never claims completion if a step fails or requires reauth.
 */
export async function deleteAccountAndData(): Promise<AccountDeletionResult> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('You must be signed in to delete your account.');
  }

  const uid = fbUser.uid;
  const isVerified = Boolean(fbUser.emailVerified);

  const safeDeleteDoc = async (pathLabel: string, ref: ReturnType<typeof doc>): Promise<string | null> => {
    try {
      await deleteDoc(ref);
      return null;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'not-found') return null;
      return pathLabel;
    }
  };

  return executeResumableAccountDeletion({
    async recordDeletionRequested() {
      if (!isVerified) return false;
      const userRef = doc(db, 'users', uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) return false;
      const currentStatus = userSnap.data()?.accountStatus;
      if (currentStatus === 'deleted') return true;
      await updateDoc(userRef, {
        accountStatus: 'deletion_requested',
        phoneNumber: '',
        updatedAt: serverTimestamp(),
      });
      return true;
    },
    async deleteUserOwnedDocs() {
      if (!isVerified) return [];
      const targets: Array<[string, ReturnType<typeof doc>]> = [
        [`profiles/${uid}`, doc(db, 'profiles', uid)],
        [`users/${uid}/private/settings`, doc(db, 'users', uid, 'private', 'settings')],
        [`users/${uid}/private/daily_challenge`, doc(db, 'users', uid, 'private', 'daily_challenge')],
        [`users/${uid}/private/cricketPreferences`, doc(db, 'users', uid, 'private', 'cricketPreferences')],
      ];
      const failed: string[] = [];
      for (const [label, ref] of targets) {
        const failure = await safeDeleteDoc(label, ref);
        if (failure) failed.push(failure);
      }
      return failed;
    },
    async deleteAuthIdentity() {
      await deleteUser(fbUser);
    },
  });
}

// ============================================================================
// Sprint 4: Competitive Sessions, Server Verification & Official Leaderboard
// ============================================================================

export async function startCompetitiveSession(
  mode: GameMode
): Promise<ActiveCompetitiveSession | null> {
  const endpoint = resolveApiUrl('/api/sessions/start');
  if (!endpoint) return null;

  const token = await getActiveIdToken();
  if (!token) return null;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ mode }),
    });
    if (!res.ok) return null;
    return (await res.json()) as ActiveCompetitiveSession;
  } catch {
    // Offline or unreachable — gameplay must NEVER be blocked!
    return null;
  }
}

export async function fetchCoinWalletWithStatus(): Promise<WalletFetchResult> {
  const endpoint = resolveApiUrl('/api/wallet');
  if (!endpoint) {
    return { ok: false, wallet: null, error: 'Wallet service unavailable offline.' };
  }
  const token = await getActiveIdToken();
  if (!token) {
    return { ok: false, wallet: null, status: 401, error: 'Verified sign-in required for Gold Coin wallet.' };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const body = (await res.json().catch(() => null)) as
      | (ClientCoinWallet & { error?: string; code?: string; reason?: string })
      | null;
    if (!res.ok || !body || typeof body.balance !== 'number') {
      return {
        ok: false,
        wallet: null,
        status: res.status,
        corrupted: body?.code === 'STORE_CORRUPTED',
        error: body?.error || `Unable to refresh wallet (HTTP ${res.status}).`,
      };
    }
    return { ok: true, wallet: body, status: res.status };
  } catch {
    return {
      ok: false,
      wallet: null,
      error: 'Network error while refreshing wallet. Showing last confirmed balance.',
    };
  }
}

export async function fetchCoinWallet(): Promise<ClientCoinWallet | null> {
  const result = await fetchCoinWalletWithStatus();
  return result.ok ? result.wallet : null;
}

export async function reconcileRewardSettlementApi(params?: {
  sessionId?: string;
  idempotencyKey?: string;
}): Promise<ReconcileSettlementApiResponse> {
  const endpoint = resolveApiUrl('/api/wallet/settlements/reconcile');
  if (!endpoint) {
    return { ok: false, error: 'Backend server unavailable offline.' };
  }
  const token = await getActiveIdToken();
  if (!token) {
    return { ok: false, error: 'Verified sign-in required to reconcile pending rewards.' };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params || {}),
    });
    const data = (await res.json().catch(() => null)) as ReconcileSettlementApiResponse | null;
    if (!res.ok || !data) {
      return {
        ok: false,
        reason: data?.reason,
        error: data?.error || `Settlement reconciliation failed (HTTP ${res.status}).`,
      };
    }
    return data;
  } catch {
    return { ok: false, error: 'Network error while reconciling pending rewards.' };
  }
}

export async function fetchPendingSettlementsApi(): Promise<{
  ok: boolean;
  pendingCount: number;
  settlements: ClientRewardSettlementSummary[];
  error?: string;
}> {
  const endpoint = resolveApiUrl('/api/wallet/settlements');
  if (!endpoint) {
    return { ok: false, pendingCount: 0, settlements: [], error: 'Backend unavailable.' };
  }
  const token = await getActiveIdToken();
  if (!token) {
    return { ok: false, pendingCount: 0, settlements: [], error: 'Sign-in required.' };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      pendingCount?: number;
      settlements?: ClientRewardSettlementSummary[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        pendingCount: 0,
        settlements: [],
        error: data?.error || `Unable to load pending settlements (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      pendingCount: data.pendingCount ?? 0,
      settlements: Array.isArray(data.settlements) ? data.settlements : [],
    };
  } catch {
    return { ok: false, pendingCount: 0, settlements: [], error: 'Network error loading settlements.' };
  }
}

export async function claimGameCoinReward(params: {
  sessionId: string;
  nonce: string;
  idempotencyKey: string;
  mode: GameMode;
  elapsedMs: number;
  placements: PiecePlacement[];
  isVictory: boolean;
}): Promise<ClientCoinRewardResponse | null> {
  const endpoint = resolveApiUrl('/api/wallet/reward');
  if (!endpoint) return null;
  const token = await getActiveIdToken();
  if (!token) return null;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as ClientCoinRewardResponse;
    if (!res.ok) {
      return {
        ok: false,
        balance: 0,
        creditedCoins: 0,
        awardedMilestones: [],
        transactions: [],
        milestones: [],
        configVersion: '',
        approvalStatus: 'illustrative_unapproved',
        duplicate: false,
        reason: data.reason,
        error: data.error || 'Milestone verification failed.',
      };
    }
    return data;
  } catch {
    return null;
  }
}

export async function requestSessionRevive(params: {
  sessionId: string;
  nonce: string;
  idempotencyKey: string;
  placementSeq: number;
}): Promise<ClientReviveResponse> {
  const endpoint = resolveApiUrl('/api/sessions/revive');
  if (!endpoint) {
    return { ok: false, error: 'Revive requires an active backend connection.' };
  }
  const token = await getActiveIdToken();
  if (!token) {
    return { ok: false, error: 'Sign in required to spend Gold Coins for a revive.' };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as ClientReviveResponse;
    return data;
  } catch {
    return { ok: false, error: 'Network error while confirming revive. Your coin balance was not changed.' };
  }
}

export async function verifyAndPersistCompetitiveScore(params: {
  sessionId?: string;
  nonce?: string;
  idempotencyKey: string;
  mode: GameMode;
  claimedScore: number;
  claimedLines: number;
  claimedLevel: number;
  elapsedMs: number;
  piecesDropped: number;
  playerName: string;
  avatar: string;
  date: string;
  events: ClearEvent[];
  placements?: PiecePlacement[];
  slowMotionEvents?: SlowMotionEvent[];
  claimedRevived?: boolean;
  isVictory: boolean;
  offlineFallback?: boolean;
}): Promise<VerifiedScoreSubmissionResponse> {
  const endpoint = resolveApiUrl('/api/sessions/verify');
  if (!endpoint) {
    throw new Error('Remote verification server is not configured in offline-first build.');
  }

  const fbUser = auth.currentUser;
  const token = await getActiveIdToken();
  if (!fbUser || !token) {
    throw new Error('Authentication required to submit competitive score.');
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      sessionId: params.sessionId,
      nonce: params.nonce,
      idempotencyKey: params.idempotencyKey,
      mode: params.mode,
      claimedScore: params.claimedScore,
      claimedLines: params.claimedLines,
      claimedLevel: params.claimedLevel,
      elapsedMs: params.elapsedMs,
      piecesDropped: params.piecesDropped,
      playerName: clampString(params.playerName, 30, 'Arcade Player'),
      avatar: clampAvatar(params.avatar),
      date: toIsoDate(params.date),
      events: params.events,
      placements: params.placements,
      slowMotionEvents: params.slowMotionEvents,
      claimedRevived: Boolean(params.claimedRevived),
      isVictory: params.isVictory,
      offlineFallback: params.offlineFallback,
    }),
  });

  const verification = (await res.json()) as VerifiedScoreSubmissionResponse;
  // DEV-011 / BR-002: Official verified score persistence occurs exclusively on the trusted backend
  // inside POST /api/sessions/verify. The client never writes official verified scores directly to Firestore.
  return verification;
}

/**
 * Fetch Official Global Leaderboard (DEV-011 / BR-002 + FE-034 Offline Snapshot Cache)
 * - Reads exclusively from backend-authoritative GET /api/leaderboards/official.
 * - Strictly verified runs only (validationStatus == 'verified'); excludes Zen mode.
 * - Caches the latest fetched page in IndexedDB so offline play displays a clearly labelled
 *   CACHED / OFFLINE snapshot with last-updated timestamp (never labelled LIVE).
 */
export async function fetchOfficialLeaderboard(
  mode: 'marathon' | 'sprint' | 'ultra',
  page = 1,
  pageSize = 20,
  cycle: LeaderboardCycle = 'all_time'
): Promise<OfficialLeaderboardPage> {
  const cycleWindow = getLeaderboardCycleWindow(cycle);
  const cacheKey = `official_leaderboard_cache_v2:${mode}:${cycle}:${page}:${pageSize}`;
  const currentUid = auth.currentUser?.uid;
  const endpoint = resolveApiUrl(
    `/api/leaderboards/official?mode=${encodeURIComponent(mode)}&cycle=${encodeURIComponent(cycle)}&page=${page}&pageSize=${pageSize}`
  );

  if (endpoint) {
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          entries?: ScoreEntry[];
          totalCount?: number;
          page?: number;
          pageSize?: number;
          hasMore?: boolean;
          cycle?: LeaderboardCycle;
          cycleWindow?: LeaderboardCycleWindow;
        };
        const entries: ScoreEntry[] = Array.isArray(data.entries)
          ? data.entries.map((entry) => ({
              ...entry,
              isLocalPlayer: Boolean(currentUid && entry.userId === currentUid),
              validationStatus: 'verified',
            }))
          : [];
        const result: OfficialLeaderboardPage = {
          entries,
          totalCount: typeof data.totalCount === 'number' ? data.totalCount : entries.length,
          page: typeof data.page === 'number' ? data.page : page,
          pageSize: typeof data.pageSize === 'number' ? data.pageSize : pageSize,
          hasMore: Boolean(data.hasMore),
          cycle: data.cycle || cycle,
          cycleWindow: data.cycleWindow || cycleWindow,
          fromCache: false,
          cachedAtMs: Date.now(),
        };
        await idbSetKv(cacheKey, result).catch(() => {});
        return result;
      }
    } catch {
      // Fall through to cached offline snapshot
    }
  }

  // FE-034: Return cached leaderboard snapshot clearly marked fromCache=true when offline/unreachable
  try {
    const cached = await idbGetKv<OfficialLeaderboardPage>(cacheKey);
    if (cached && Array.isArray(cached.entries)) {
      return {
        ...cached,
        entries: cached.entries.map((entry) => ({
          ...entry,
          isLocalPlayer: Boolean(currentUid && entry.userId === currentUid),
        })),
        fromCache: true,
        cachedAtMs: cached.cachedAtMs || Date.now(),
      };
    }
  } catch {
    // Ignore IDB errors and return empty offline snapshot
  }

  return {
    entries: [],
    totalCount: 0,
    page,
    pageSize,
    hasMore: false,
    cycle,
    cycleWindow,
    fromCache: true,
    cachedAtMs: undefined,
  };
}

// ============================================================================
// v2.0 Phases 4–6: Server-Authoritative Progression, Achievements,
// Daily Missions, Personal Stats, Cosmetic Shop & Privacy-Safe Telemetry
// ============================================================================

export async function fetchProgression(): Promise<ProgressionSnapshot | null> {
  const endpoint = resolveApiUrl('/api/progression');
  if (!endpoint) return null;
  const token = await getActiveIdToken();
  if (!token) return null;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return (await res.json()) as ProgressionSnapshot;
  } catch {
    return null;
  }
}

export async function claimAchievement(
  achievementId: string,
  idempotencyKey: string
): Promise<ClaimRewardApiResponse> {
  const endpoint = resolveApiUrl('/api/progression/achievements/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim achievements.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ achievementId, idempotencyKey }),
    });
    return (await res.json()) as ClaimRewardApiResponse;
  } catch {
    return { ok: false, error: 'Network error while claiming achievement.' };
  }
}

export async function claimDailyMission(
  missionId: string,
  idempotencyKey: string
): Promise<ClaimRewardApiResponse> {
  const endpoint = resolveApiUrl('/api/progression/missions/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim daily missions.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ missionId, idempotencyKey }),
    });
    return (await res.json()) as ClaimRewardApiResponse;
  } catch {
    return { ok: false, error: 'Network error while claiming daily mission.' };
  }
}

export async function purchaseCosmeticItem(
  itemId: string,
  idempotencyKey: string
): Promise<PurchaseCosmeticApiResponse> {
  const endpoint = resolveApiUrl('/api/shop/purchase');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to unlock cosmetics.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ itemId, idempotencyKey }),
    });
    return (await res.json()) as PurchaseCosmeticApiResponse;
  } catch {
    return { ok: false, error: 'Network error while unlocking cosmetic item.' };
  }
}

export async function equipCosmeticItem(
  category: CosmeticCategory,
  applyKey: string | null
): Promise<EquipCosmeticApiResponse> {
  const endpoint = resolveApiUrl('/api/shop/equip');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to equip cosmetics.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ category, applyKey }),
    });
    return (await res.json()) as EquipCosmeticApiResponse;
  } catch {
    return { ok: false, error: 'Network error while equipping cosmetic item.' };
  }
}

export function sendTelemetryEvent(
  event: AllowedTelemetryEvent,
  meta?: { mode?: GameMode; code?: string }
): void {
  const endpoint = resolveApiUrl('/api/telemetry/event');
  if (!endpoint) return;
  try {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, mode: meta?.mode, code: meta?.code }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry
  }
}

// ============================================================================
// v2.1 Daily Engagement & Live-Ops Client API Helpers
// ============================================================================

export type ClientLiveOpsSnapshot = import('../server/liveOpsStore').LiveOpsSnapshot;
export type ClientSpinLuckyDrawResult = import('../server/liveOpsStore').SpinLuckyDrawResult & {
  error?: string;
};
export type ClientClaimLiveOpsResult = import('../server/liveOpsStore').ClaimLiveOpsRewardResult & {
  error?: string;
};

export interface LiveOpsFetchResult {
  ok: boolean;
  snapshot: ClientLiveOpsSnapshot | null;
  error?: string;
  status?: number;
  corrupted?: boolean;
}

/**
 * FIX-006 / AT-LO-003 / AT-LO-004:
 * Distinguishes API failure, malformed payload, and persisted store corruption from valid
 * zero-progress state so the Progression Hub never silently renders false zero progress.
 */
export async function fetchLiveOpsSnapshotWithStatus(): Promise<LiveOpsFetchResult> {
  const endpoint = resolveApiUrl('/api/liveops');
  if (!endpoint) {
    return { ok: false, snapshot: null, error: 'Live Ops service is unavailable offline.' };
  }
  const token = await getActiveIdToken();
  if (!token) {
    return { ok: false, snapshot: null, status: 401, error: 'Sign in required to load Daily Rewards.' };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const raw = (await res.json().catch(() => null)) as
      | (ClientLiveOpsSnapshot & { error?: string; code?: string })
      | null;
    if (!res.ok) {
      return {
        ok: false,
        snapshot: null,
        status: res.status,
        corrupted: raw?.code === 'STORE_CORRUPTED',
        error:
          raw?.error ||
          (res.status === 503
            ? 'Daily Rewards data is under recovery; progress was not reset.'
            : `Unable to load Daily Rewards (HTTP ${res.status}).`),
      };
    }
    if (
      !raw ||
      typeof raw !== 'object' ||
      !raw.luckyDraw ||
      !raw.streak ||
      !Array.isArray(raw.treasureTrail)
    ) {
      return {
        ok: false,
        snapshot: null,
        status: res.status,
        error: 'Received malformed Daily Rewards response from server. Tap Retry to refresh.',
      };
    }
    return { ok: true, snapshot: raw, status: res.status };
  } catch {
    return {
      ok: false,
      snapshot: null,
      error: 'Unable to reach Daily Rewards service right now. Tap Retry once reconnected.',
    };
  }
}

export async function fetchLiveOpsSnapshot(): Promise<ClientLiveOpsSnapshot | null> {
  const result = await fetchLiveOpsSnapshotWithStatus();
  return result.ok ? result.snapshot : null;
}

export async function spinDailyLuckyDrawApi(
  idempotencyKey: string
): Promise<Partial<ClientSpinLuckyDrawResult> & { ok: boolean; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/lucky-draw/spin');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required for Daily Lucky Draw.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ idempotencyKey }),
    });
    return (await res.json()) as ClientSpinLuckyDrawResult;
  } catch {
    return { ok: false, error: 'Network error while spinning Daily Lucky Draw.' };
  }
}

export async function claimStreakDayApi(
  day: number,
  idempotencyKey: string
): Promise<Partial<ClientClaimLiveOpsResult> & { ok: boolean; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/streak/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim play streak rewards.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ day, idempotencyKey }),
    });
    return (await res.json()) as ClientClaimLiveOpsResult;
  } catch {
    return { ok: false, error: 'Network error while claiming streak reward.' };
  }
}

export async function claimTreasureTrailStepApi(
  stepId: string,
  idempotencyKey: string
): Promise<Partial<ClientClaimLiveOpsResult> & { ok: boolean; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/trail/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim Treasure Trail rewards.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ stepId, idempotencyKey }),
    });
    return (await res.json()) as ClientClaimLiveOpsResult;
  } catch {
    return { ok: false, error: 'Network error while claiming Treasure Trail milestone.' };
  }
}

export async function claimTournamentRewardApi(
  tournamentId: string,
  idempotencyKey: string
): Promise<Partial<ClientClaimLiveOpsResult> & { ok: boolean; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/tournaments/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim tournament rewards.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tournamentId, idempotencyKey }),
    });
    return (await res.json()) as ClientClaimLiveOpsResult;
  } catch {
    return { ok: false, error: 'Network error while claiming tournament reward.' };
  }
}

export async function claimSeasonalEventRewardApi(
  eventId: string,
  idempotencyKey: string
): Promise<Partial<ClientClaimLiveOpsResult> & { ok: boolean; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/events/claim');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to claim event rewards.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ eventId, idempotencyKey }),
    });
    return (await res.json()) as ClientClaimLiveOpsResult;
  } catch {
    return { ok: false, error: 'Network error while claiming event reward.' };
  }
}

export async function updateProfilePrivacyApi(privacy: {
  showVerifiedStatsPublic?: boolean;
  showCollectionPublic?: boolean;
  showPersonalBestsPublic?: boolean;
}): Promise<{ ok: boolean; snapshot?: ClientLiveOpsSnapshot; error?: string }> {
  const endpoint = resolveApiUrl('/api/liveops/profile-privacy');
  if (!endpoint) return { ok: false, error: 'Backend server is not configured.' };
  const token = await getActiveIdToken();
  if (!token) return { ok: false, error: 'Sign in required to save privacy preferences.' };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(privacy),
    });
    return (await res.json()) as { ok: boolean; snapshot?: ClientLiveOpsSnapshot; error?: string };
  } catch {
    return { ok: false, error: 'Network error while updating profile privacy.' };
  }
}

/**
 * Fetch authenticated player's own cloud score history (including verified, flagged, and migrated runs)
 */
export async function fetchMyCloudScores(): Promise<ScoreEntry[]> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];

  const q = query(
    collection(db, 'scores'),
    where('userId', '==', fbUser.uid),
    limit(100)
  );

  try {
    const snap = await getDocs(q);
    const items: ScoreEntry[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      items.push({
        id: docSnap.id,
        userId: d.userId,
        playerName: d.playerName,
        avatar: d.avatar,
        mode: d.mode,
        score: d.verifiedScore || 0,
        lines: d.lines || 0,
        level: d.level || 1,
        timeMs: d.elapsedMs || 0,
        date: d.date || '',
        isLocalPlayer: true,
        validationStatus: d.validationStatus,
        reasonCodes: d.reasonCodes,
        sessionId: d.sessionId,
        rulesetVersion: d.rulesetVersion,
        revived: Boolean(d.revived),
        reviveCount: typeof d.reviveCount === 'number' ? d.reviveCount : d.revived ? 1 : 0,
        reviveTransactionId: typeof d.reviveTransactionId === 'string' ? d.reviveTransactionId : undefined,
      });
    });
    return items.sort((a, b) => b.score - a.score);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `scores?userId=${fbUser.uid}`);
  }
}
