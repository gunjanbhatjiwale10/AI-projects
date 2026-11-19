/**
 * Blocato® Arcade - Auth Error Handling & Unauthorized Domain Recovery Tests
 */

import { describe, it, expect } from 'vitest';
import {
  formatFirebaseAuthError,
  getFirebaseAuthorizedDomainsUrl,
  isUnauthorizedDomainError,
} from '../src/utils/auth';

describe('Firebase Auth Error Formatting & Unauthorized Domain Helper', () => {
  it('detects auth/unauthorized-domain by Firebase error code and message', () => {
    expect(isUnauthorizedDomainError({ code: 'auth/unauthorized-domain' })).toBe(true);
    expect(
      isUnauthorizedDomainError(new Error('Firebase: Error (auth/unauthorized-domain).'))
    ).toBe(true);
    expect(isUnauthorizedDomainError({ code: 'auth/popup-closed-by-user' })).toBe(false);
  });

  it('returns an actionable message instead of raw Firebase error for unauthorized domains', () => {
    const formatted = formatFirebaseAuthError({ code: 'auth/unauthorized-domain' });
    expect(formatted).toContain('Authorized domains');
    expect(formatted).not.toContain('Firebase: Error');
  });

  it('builds the direct Firebase Console Authentication Settings URL for the configured project', () => {
    const url = getFirebaseAuthorizedDomainsUrl('steam-tine-083d0');
    expect(url).toBe(
      'https://console.firebase.google.com/project/steam-tine-083d0/authentication/settings'
    );

    const defaultUrl = getFirebaseAuthorizedDomainsUrl();
    expect(defaultUrl).toContain('console.firebase.google.com/project/steam-tine-083d0/authentication/settings');
  });

  it('preserves friendly messages for popup closure and disabled email/password provider', () => {
    expect(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' })).toContain(
      'Sign-in window was closed'
    );
    expect(formatFirebaseAuthError({ code: 'auth/operation-not-allowed' })).toContain(
      'Sign-in method'
    );
  });
});
