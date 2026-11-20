import { describe, expect, it, beforeEach } from 'vitest';
import { normalizeApiBaseUrl, resolveApiUrlForRuntime } from '../runtime';
import {
  formatFirebaseAuthError,
  hasAcceptedTermsLocally,
  isPopupBlockedError,
  markTermsAcceptedLocally,
  TERMS_AGREED_STORAGE_KEY,
} from '../auth';

describe('Cross-platform runtime API gateway', () => {
  it('normalizes trailing slashes and whitespace from API base URLs', () => {
    expect(normalizeApiBaseUrl('  https://api.blocato.app///  ')).toBe('https://api.blocato.app');
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl(undefined)).toBe('');
  });

  it('uses relative paths on web when no API base URL is configured', () => {
    expect(resolveApiUrlForRuntime('/api/sessions/start', { isNative: false })).toBe(
      '/api/sessions/start'
    );
    expect(resolveApiUrlForRuntime('api/cricket/featured', { isNative: false })).toBe(
      '/api/cricket/featured'
    );
  });

  it('returns null in offline-first native builds when VITE_API_BASE_URL is unset', () => {
    expect(resolveApiUrlForRuntime('/api/sessions/start', { isNative: true, apiBaseUrl: '' })).toBeNull();
    expect(resolveApiUrlForRuntime('/api/ai-voice', { isNative: true })).toBeNull();
  });

  it('prefixes configured remote API base URL in online native builds', () => {
    expect(
      resolveApiUrlForRuntime('/api/sessions/verify', {
        isNative: true,
        apiBaseUrl: 'https://api.blocato.app/',
      })
    ).toBe('https://api.blocato.app/api/sessions/verify');
  });
});

describe('Auth resilience & Terms consent persistence', () => {
  beforeEach(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(TERMS_AGREED_STORAGE_KEY);
    }
  });

  it('formats structured Firestore JSON errors into a friendly user message', () => {
    const rawJsonErr = new Error(
      JSON.stringify({
        error: 'Missing or insufficient permissions.',
        operationType: 'write',
        path: 'users/123',
      })
    );
    const formatted = formatFirebaseAuthError(rawJsonErr, 'Google');
    expect(formatted).not.toContain('"operationType"');
    expect(formatted).toContain('cloud profile sync');
  });

  it('detects popup-blocked errors and formats helpful recovery guidance', () => {
    const popupErr = Object.assign(new Error('Popup blocked'), { code: 'auth/popup-blocked' });
    expect(isPopupBlockedError(popupErr)).toBe(true);
    expect(formatFirebaseAuthError(popupErr, 'Google')).toContain('Pop-up was blocked');
  });

  it('explains native Google Sign-In config cleanly for offline-first testing APKs', () => {
    const nativeErr = Object.assign(new Error('Not configured'), {
      code: 'auth/native-google-not-configured',
    });
    expect(formatFirebaseAuthError(nativeErr, 'Google')).toContain('google-services.json');
  });

  it('handles local Terms consent helpers safely in node and browser environments', () => {
    markTermsAcceptedLocally();
    if (typeof window !== 'undefined' && window.localStorage) {
      expect(hasAcceptedTermsLocally()).toBe(true);
    } else {
      expect(hasAcceptedTermsLocally()).toBe(false);
    }
  });
});
