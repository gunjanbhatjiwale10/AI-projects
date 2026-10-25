/**
 * Blocato® Arcade - Authentication & Social Account Types
 */

export type AuthProvider = 'facebook' | 'linkedin' | 'x' | 'playstore' | 'appstore' | 'email';

export interface AuthUser {
  id: string;
  displayName: string;
  email?: string;
  phoneNumber?: string; // Optional mobile number as requested
  provider: AuthProvider;
  providerUsername?: string;
  avatar: string;
  title: string;
  createdAt: string;
  isVerified?: boolean;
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
