/**
 * Blocato® Arcade - Real Firebase Authentication Service (Sprint 2 + PRS v1.2 OD-01)
 * Supports Google, Apple, Facebook, X (Twitter), and Email/Password via Firebase Auth.
 * Never fabricates identities or stores auth tokens in localStorage.
 */

import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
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

const LEGACY_SIMULATED_AUTH_KEY = 'blocato_auth_user_v1';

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

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open. Complete or close it and try again.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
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

    try {
      const localProfile = getUserProfile();
      const { authUser, mergedProfile, needsGuestMigrationPrompt } =
        await ensureUserAccountAndProfile(fbUser, localProfile);

      saveUserProfile(mergedProfile);
      setSavedPlayerName(mergedProfile.name);
      onUserResolved({ user: authUser, needsGuestMigrationPrompt });
    } catch (err) {
      console.error('Failed to hydrate cloud user session:', err);
      const fallbackProfile = getUserProfile();
      onUserResolved({
        user: {
          id: fbUser.uid,
          displayName: fbUser.displayName || fallbackProfile.name || 'Arcade Player',
          email: fbUser.email || '',
          emailVerified: fbUser.emailVerified,
          provider: resolveFirebaseProvider(fbUser),
          avatar: fallbackProfile.avatar,
          title: fallbackProfile.title || 'Arcade Member',
          createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
          isVerified: fbUser.emailVerified,
        },
        needsGuestMigrationPrompt: false,
      });
    }
  });
}

async function signInWithOAuthPopup(
  provider: FirebaseAuthProvider,
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
  clearLegacySimulatedAuth();
  const credential = await signInWithPopup(auth, provider);
  const localProfile = getUserProfile();

  const { authUser, mergedProfile, needsGuestMigrationPrompt } =
    await ensureUserAccountAndProfile(credential.user, localProfile, {
      phoneNumber: optionalPhone,
      termsAcceptedAt: new Date().toISOString(),
    });

  saveUserProfile(mergedProfile);
  setSavedPlayerName(mergedProfile.name);
  return { user: authUser, needsGuestMigrationPrompt };
}

/**
 * Sign in with Google via Firebase Auth Popup
 */
export async function signInWithGoogleAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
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
 * Sign in with Apple via Firebase Auth Popup (OD-01)
 */
export async function signInWithAppleAccount(
  optionalPhone?: string
): Promise<{ user: AuthUser; needsGuestMigrationPrompt: boolean }> {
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
  await signOut(auth);
}
