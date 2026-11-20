/**
 * Blocato® Arcade - Authentication & Account Types (Sprint 2: Real Firebase Auth)
 */

export type AuthProvider = 'google' | 'email' | 'facebook' | 'twitter' | 'apple';

export interface AuthUser {
  id: string; // Firebase Auth UID
  displayName: string;
  email: string;
  emailVerified: boolean;
  phoneNumber?: string;
  provider: AuthProvider;
  avatar: string;
  title: string;
  createdAt: string;
  isVerified: boolean;
  accountStatus?: 'active' | 'deletion_requested' | 'deleted';
  guestMigrated?: boolean;
}

export interface ShareScoreData {
  playerName: string;
  avatar: string;
  score: number;
  lines: number;
  level: number;
  mode: string;
  timeMs?: number;
  rank?: number | string;
  date?: string;
  tetrises?: number;
  tSpins?: number;
  maxCombo?: number;
}
