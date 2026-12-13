/**
 * Blocato® Arcade - Real Firebase Authentication Service (Sprint 2 + PRS v1.2 OD-01)
 * Supports Google, Apple, Facebook, X (Twitter), and Email/Password via Firebase Auth.
 * Never fabricates identities or stores auth tokens in localStorage.
 */

import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  OAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type AuthProvider as FirebaseAuthProvider,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  appleAuthProvider,
  auth,
  facebookAuthProvider,
  googleAuthProvider,
  twitterAuthProvider,
} from '../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AuthProvider, AuthUser } from '../types/auth';
import {
  ensureUserAccountAndProfile,
  resolveFirebaseProvider,
} from '../services/cloudService';
import { getUserProfile, saveUserProfile } from './avatars';
import { setSavedPlayerName } from './leaderboard';
import { idbClearAllSyncItems } from '../storage/indexedDb';
import { isNativeApp } from './runtime';
import {
  signInWithNativeApple,
  signInWithNativeGoogle,
  signOutNativeAuth,
} from './nativeBridge';

const LEGACY_SIMULATED_AUTH_KEY = 'blocato_auth_user_v1';
export const TERMS_AGREED_STORAGE_KEY = 'blocato_terms_agreed_v1';

export function hasAcceptedTermsLocally(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(TERMS_AGREED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markTermsAcceptedLocally(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(TERMS_AGREED_STORAGE_KEY, 'true');
  } catch {
    // ignore storage quota / private mode restrictions
  }
}

export function getProviderDisplayLabel(provider: AuthProvider): string {
  switch (provider) {
    case 'google':
      return 'Google';
    case 'apple':
      return 'Apple';
    case 'facebook':
      return 'Facebook';
    case 'twitter':
      return 'X';
    case 'email':
    default:
      return 'Email';
  }
}

export function getFirebaseAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: string }).code || '');
  }
  return '';
}

export function isUnauthorizedDomainError(error: unknown): boolean {
  const code = getFirebaseAuthErrorCode(error);
  if (code === 'auth/unauthorized-domain') return true;
  if (error instanceof Error && error.message.includes('auth/unauthorized-domain')) {
    return true;
  }
  return false;
}

export function isPopupBlockedError(error: unknown): boolean {
  const code = getFirebaseAuthErrorCode(error);
  return code === 'auth/popup-blocked' || code === 'auth/web-storage-unsupported';
}

export function getCurrentHostname(): string {
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return window.location.hostname;
  }
  return 'localhost';
}

export function getFirebaseAuthorizedDomainsUrl(projectId?: string): string {
  const targetProject = (projectId || firebaseConfig.projectId || '').trim();
  if (!targetProject) {
    return 'https://console.firebase.google.com/';
  }
  return `https://console.firebase.google.com/project/${encodeURIComponent(targetProject)}/authentication/settings`;
}

export function formatFirebaseAuthError(error: unknown, providerLabel?: string): string {
  const code = getFirebaseAuthErrorCode(error);
  const label = providerLabel || 'Sign-in';

  if (isUnauthorizedDomainError(error)) {
    const host = getCurrentHostname();
    return `${label} is blocked because "${host}" is not yet on Firebase Authentication's Authorized domains list.`;
  }

  // Catch structured Firestore permission/network JSON errors from post-sign-in hydration
  if (error instanceof Error && error.message.trim().startsWith('{') && error.message.includes('"operationType"')) {
    return 'Signed in, but cloud profile sync could not complete right now. Please retry or continue playing locally.';
  }

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open. Complete or close it and try again.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site (or open the app in a full browser tab) and try again.';
    case 'auth/web-storage-unsupported':
      return 'Third-party cookies or browser storage are blocked in this embedded view. Open Blocato Arcade in a standalone browser tab to use Google Sign-In.';
    case 'auth/native-google-not-configured':
      return 'Native Google Sign-In requires Firebase mobile configuration (google-services.json / GoogleService-Info.plist). For offline-first local testing APK builds, use Email & Password or play locally.';
    case 'auth/native-apple-not-configured':
      return 'Native Apple Sign-In requires Apple Developer Sign in with Apple capability configured in Xcode.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider. Sign in with your original provider (such as Google or Email/Password).';
    case 'auth/operation-not-allowed':
      return `${providerLabel ? `${providerLabel} sign-in` : 'This sign-in provider'} is not yet enabled in Firebase Console → Authentication → Sign-in method. Enable it in Firebase Console or use Google Sign-In.`;
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Use "Forgot Password" to recover your account.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network unavailable. Check your connection and try again.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.';
  }
}

function clearLegacySimulatedAuth(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_SIMULATED_AUTH_KEY);
  } catch {
    // ignore
  }
}

/**
 * Hydrate Firestore profile after successful Firebase Auth credential exchange.
 * Falls back gracefully to an authenticated local session shell if Firestore is temporarily offline.
 */
async function hydrateAuthenticatedUser(
  fbUser: FirebaseUser,
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  const localProfile = getUserProfile();
  try {
    const { authUser, mergedProfile, needsGuestMigrationPrompt } =
      await ensureUserAccountAndProfile(fbUser, localProfile, {
        phoneNumber: optionalPhone,
        termsAcceptedAt: new Date().toISOString(),
      });

    saveUserProfile(mergedProfile);
    setSavedPlayerName(mergedProfile.name);
    return { user: authUser, needsGuestMigrationPrompt };
  } catch (err) {
    console.error('Signed in with Firebase Auth, using local profile fallback:', err);
    const displayName = fbUser.displayName || localProfile.name || 'Arcade Player';
    const fallbackProfile = saveUserProfile({ name: displayName });
    setSavedPlayerName(fallbackProfile.name);
    return {
      user: {
        id: fbUser.uid,
        displayName: fallbackProfile.name,
        email: fbUser.email || '',
        emailVerified: fbUser.emailVerified,
        phoneNumber: optionalPhone?.trim() || undefined,
        provider: resolveFirebaseProvider(fbUser),
        avatar: fallbackProfile.avatar,
        title: fallbackProfile.title || 'Arcade Member',
        createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
        isVerified: fbUser.emailVerified,
        accountStatus: 'active',
        guestMigrated: false,
      },
      needsGuestMigrationPrompt: false,
    };
  }
}

/**
 * Subscribe to real Firebase Authentication state across page reloads
 */
export function subscribeToAuthChanges(
  onUserResolved: (result: {
    user: AuthUser | null;
    needsGuestMigrationPrompt: boolean;
  }) => void
): () => void {
  clearLegacySimulatedAuth();

  return onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
    if (!fbUser) {
      onUserResolved({ user: null, needsGuestMigrationPrompt: false });
      return;
    }

    const resolved = await hydrateAuthenticatedUser(fbUser);
    onUserResolved(resolved);
  });
}

async function signInWithOAuthPopup(
  provider: FirebaseAuthProvider,
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  clearLegacySimulatedAuth();
  const credential = await signInWithPopup(auth, provider);
  return hydrateAuthenticatedUser(credential.user, optionalPhone);
}

/**
 * Sign in with Google:
 * - On Web / PWA: Firebase Auth Popup (immediate click gesture).
 * - On Native Android APK / iOS IPA: Native Google Sign-In SDK bridged into Firebase Auth.
 */
export async function signInWithGoogleAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  if (isNativeApp()) {
    clearLegacySimulatedAuth();
    const { idToken, accessToken } = await signInWithNativeGoogle();
    const googleCred = GoogleAuthProvider.credential(idToken, accessToken);
    const result = await signInWithCredential(auth, googleCred);
    return hydrateAuthenticatedUser(result.user, optionalPhone);
  }
  return signInWithOAuthPopup(googleAuthProvider, optionalPhone);
}

/**
 * Sign in with Facebook via Firebase Auth Popup (OD-01)
 */
export async function signInWithFacebookAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  return signInWithOAuthPopup(facebookAuthProvider, optionalPhone);
}

/**
 * Sign in with X (Twitter) via Firebase Auth Popup (OD-01)
 */
export async function signInWithTwitterAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  return signInWithOAuthPopup(twitterAuthProvider, optionalPhone);
}

/**
 * Sign in with Apple:
 * - On Native iOS/Android: Native Apple Sign-In bridged into Firebase Auth.
 * - On Web: Firebase OAuth Popup.
 */
export async function signInWithAppleAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  if (isNativeApp()) {
    clearLegacySimulatedAuth();
    const { idToken, rawNonce } = await signInWithNativeApple();
    const appleProvider = new OAuthProvider('apple.com');
    const appleCred = appleProvider.credential({ idToken, rawNonce });
    const result = await signInWithCredential(auth, appleCred);
    return hydrateAuthenticatedUser(result.user, optionalPhone);
  }
  return signInWithOAuthPopup(appleAuthProvider, optionalPhone);
}

/**
 * Register a new account with Email & Password
 */
export async function signUpWithEmailAccount(
  displayName: string,
  email: string,
  password: string,
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean; verificationEmailSent: boolean }> {
  clearLegacySimulatedAuth();
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = displayName.trim().slice(0, 30) || cleanEmail.split('@')[0] || 'Arcade Player';

  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  await updateProfile(credential.user, { displayName: cleanName }).catch(() => {});

  let verificationEmailSent = false;
  try {
    await sendEmailVerification(credential.user);
    verificationEmailSent = true;
  } catch {
    // non-fatal; user can resend from UI
  }

  const localProfile = saveUserProfile({ name: cleanName });
  const { authUser, mergedProfile, needsGuestMigrationPrompt } =
    await ensureUserAccountAndProfile(credential.user, localProfile, {
      phoneNumber: optionalPhone,
      termsAcceptedAt: new Date().toISOString(),
    });

  saveUserProfile(mergedProfile);
  setSavedPlayerName(mergedProfile.name);

  return {
    user: authUser,
    needsGuestMigrationPrompt,
    verificationEmailSent,
  };
}

/**
 * Sign in with existing Email & Password
 */
export async function signInWithEmailAccount(
  email: string,
  password: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  clearLegacySimulatedAuth();
  const credential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  const localProfile = getUserProfile();

  const { authUser, mergedProfile, needsGuestMigrationPrompt } =
    await ensureUserAccountAndProfile(credential.user, localProfile, {
      termsAcceptedAt: new Date().toISOString(),
    });

  saveUserProfile(mergedProfile);
  setSavedPlayerName(mergedProfile.name);
  return { user: authUser, needsGuestMigrationPrompt };
}

/**
 * Reload current Firebase user to detect newly verified email addresses
 */
export async function refreshEmailVerificationStatus(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload();
  await user.getIdToken(true);
  return Boolean(auth.currentUser?.emailVerified);
}

/**
 * Send password recovery email
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

/**
 * Sign out cleanly and clear protected in-memory & queued account state
 */
export async function signOutUser(): Promise<void> {
  clearLegacySimulatedAuth();
  await idbClearAllSyncItems().catch(() => {});
  await signOutNativeAuth();
  await signOut(auth);
}
