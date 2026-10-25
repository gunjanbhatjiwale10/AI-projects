/**
 * Blocato® Arcade - Authentication & Social Account Management
 * Supports Facebook, LinkedIn, X, Google Play Store, Apple App Store, and Email with optional Mobile Number.
 */

import { AuthProvider, AuthUser } from '../types/auth';
import { getUserProfile, saveUserProfile } from './avatars';
import { setSavedPlayerName } from './leaderboard';

const AUTH_STORAGE_KEY = 'blocato_auth_user_v1';

export const SOCIAL_PROVIDERS: {
  id: AuthProvider;
  name: string;
  tagline: string;
  color: string;
  badge: string;
  defaultTitle: string;
  iconType: 'facebook' | 'linkedin' | 'x' | 'playstore' | 'appstore';
}[] = [
  {
    id: 'playstore',
    name: 'Google Play Games',
    tagline: 'Android Games & Cloud XP',
    color: '#00C853',
    badge: 'PLAY GAMES VERIFIED',
    defaultTitle: 'Play Games Champion',
    iconType: 'playstore',
  },
  {
    id: 'appstore',
    name: 'Apple Game Center',
    tagline: 'iOS & Game Center Cloud',
    color: '#000000',
    badge: 'APPLE ID VERIFIED',
    defaultTitle: 'Game Center Ace',
    iconType: 'appstore',
  },
  {
    id: 'x',
    name: 'X (formerly Twitter)',
    tagline: 'Connect with @handle',
    color: '#000000',
    badge: 'X VERIFIED PLAYER',
    defaultTitle: 'X Speedster',
    iconType: 'x',
  },
  {
    id: 'facebook',
    name: 'Facebook Gaming',
    tagline: 'Challenge FB Friends',
    color: '#1877F2',
    badge: 'FACEBOOK PLAYER',
    defaultTitle: 'Arcade Legend',
    iconType: 'facebook',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn Gaming',
    tagline: 'Professional High Scores',
    color: '#0A66C2',
    badge: 'LINKEDIN VERIFIED',
    defaultTitle: 'Executive Grandmaster',
    iconType: 'linkedin',
  },
];

/**
 * Retrieve currently logged in user from localStorage
 */
export function getCurrentUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Save user to localStorage and synchronize with UserProfile
 */
export function persistAuthUser(user: AuthUser): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    // Synchronize player profile
    saveUserProfile({
      name: user.displayName,
      avatar: user.avatar,
      title: user.title,
    });
    setSavedPlayerName(user.displayName);
  } catch (e) {
    console.warn('Failed to persist auth user:', e);
  }
}

/**
 * Sign in or sign up with a Social Provider
 */
export function signInWithSocial(
  provider: AuthProvider,
  customUsername?: string,
  optionalPhone?: string
): AuthUser {
  const providerMeta = SOCIAL_PROVIDERS.find((p) => p.id === provider);
  const currentProfile = getUserProfile();

  const handle = customUsername?.trim()
    ? customUsername.trim().replace(/^@/, '')
    : provider === 'playstore'
    ? 'PlayGamer_' + Math.floor(1000 + Math.random() * 9000)
    : provider === 'appstore'
    ? 'AppleChamp_' + Math.floor(100 + Math.random() * 900)
    : provider === 'x'
    ? 'BlocatoAce_' + Math.floor(10 + Math.random() * 90)
    : provider === 'facebook'
    ? 'FBPlayer_' + Math.floor(100 + Math.random() * 900)
    : 'ProPlayer_' + Math.floor(100 + Math.random() * 900);

  // Pick an iconic preset avatar based on provider if user has default
  const defaultAvatars: Record<AuthProvider, string> = {
    playstore: 'preset:alien',
    appstore: 'preset:champion',
    x: 'preset:cyborg',
    facebook: 'preset:ninja',
    linkedin: 'preset:robot',
    email: 'preset:ninja',
  };

  const chosenAvatar =
    currentProfile.avatar && currentProfile.avatar !== 'preset:ninja'
      ? currentProfile.avatar
      : defaultAvatars[provider];

  const newUser: AuthUser = {
    id: `usr_${provider}_${Date.now()}`,
    displayName: handle,
    provider,
    providerUsername: `@${handle}`,
    email: `${handle.toLowerCase()}@arcade.${provider}.com`,
    phoneNumber: optionalPhone?.trim() || undefined,
    avatar: chosenAvatar,
    title: providerMeta?.defaultTitle || 'Arcade Veteran',
    createdAt: new Date().toISOString(),
    isVerified: true,
  };

  persistAuthUser(newUser);
  return newUser;
}

/**
 * Sign up with Email + Password + Optional Mobile Number
 */
export function signUpWithEmail(
  name: string,
  email: string,
  password: string, // in frontend simulated auth
  phoneNumber?: string
): AuthUser {
  const currentProfile = getUserProfile();
  const displayName = name.trim() || email.split('@')[0] || 'Arcade Player';

  const newUser: AuthUser = {
    id: `usr_email_${Date.now()}`,
    displayName,
    email: email.trim().toLowerCase(),
    phoneNumber: phoneNumber?.trim() || undefined,
    provider: 'email',
    avatar: currentProfile.avatar || 'preset:ninja',
    title: 'Arcade Member',
    createdAt: new Date().toISOString(),
    isVerified: false,
  };

  persistAuthUser(newUser);
  return newUser;
}

/**
 * Sign in with existing email
 */
export function signInWithEmail(email: string, password: string): AuthUser {
  const existing = getCurrentUser();
  if (existing && existing.email?.toLowerCase() === email.trim().toLowerCase()) {
    return existing;
  }

  // Construct authenticated session
  const displayName = email.split('@')[0] || 'Player';
  const user: AuthUser = {
    id: `usr_email_${Date.now()}`,
    displayName,
    email: email.trim().toLowerCase(),
    provider: 'email',
    avatar: 'preset:ninja',
    title: 'Arcade Player',
    createdAt: new Date().toISOString(),
    isVerified: true,
  };

  persistAuthUser(user);
  return user;
}

/**
 * Sign out
 */
export function signOutUser(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (e) {
    console.warn('Failed to clear auth session:', e);
  }
}
