/**
 * Automated verification for Mandatory Sign-In Lock After 2 Free Guest Games:
 * 1. Guest runs are counted immediately on game start (blocking Restart/Quit/Mode Switch/Zen/Refresh bypasses)
 * 2. Full-screen non-dismissible Sign-In lock engages immediately after Game 2 ends/exits/reloads/sign-out
 * 3. Triple-layer monotonic persistence (localStorage + IndexedDB + HMAC-signed HttpOnly server cookie)
 * 4. Server CSRF origin guard, cookie tamper detection, and HTTPS SameSite=None; Secure; Partitioned attributes
 * 5. AuthModal omits the Close button when isMandatory=true
 */

import { describe, it, expect } from 'vitest';
import http from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { app } from '../src/server/apiApp.ts';
import {
  GUEST_QUOTA_COOKIE_NAME,
  createSignedGuestQuotaCookieValue,
  parseSignedGuestQuotaCookieValue,
} from '../src/server/guestQuota.ts';
import {
  MAX_FREE_GUEST_GAMES,
  evaluateGuestGameStart,
  reconcileMonotonicGuestCount,
  shouldEngageGuestHardLock,
} from '../src/utils/guestQuota.ts';
import { AuthModal } from '../src/components/AuthModal.tsx';
import { THEMES } from '../src/utils/themes.ts';

async function callExpressWithHeaders(
  method: string,
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: any; setCookies: string[] }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to bind test server'));
        return;
      }
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: addr.port,
          path: urlPath,
          method,
          headers: {
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) } : {}),
            ...headers,
          },
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => {
            server.close();
            let parsed: any = null;
            try {
              parsed = raw ? JSON.parse(raw) : null;
            } catch {
              parsed = { raw };
            }
            const rawSetCookie = res.headers['set-cookie'];
            const setCookies = Array.isArray(rawSetCookie)
              ? rawSetCookie
              : rawSetCookie
              ? [rawSetCookie]
              : [];
            resolve({
              status: res.statusCode || 0,
              json: parsed,
              setCookies,
            });
          });
        }
      );
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  });
}

function extractCookiePair(setCookies: string[], name: string): string {
  for (const line of setCookies) {
    const firstPart = line.split(';')[0]?.trim() || '';
    if (firstPart.startsWith(`${name}=`)) {
      return firstPart;
    }
  }
  return '';
}

describe('Guest 2-Game Quota & Mandatory Sign-In Lock', () => {
  it('counts guest games on start (0->1->2), blocks 3rd start / restart, and never blocks signed-in users', () => {
    const run1 = evaluateGuestGameStart({ isAuthenticated: false, currentGuestGamesUsed: 0 });
    expect(run1).toEqual({
      allowed: true,
      nextGuestGamesUsed: 1,
      mustLockImmediately: false,
    });

    const run2 = evaluateGuestGameStart({ isAuthenticated: false, currentGuestGamesUsed: 1 });
    expect(run2).toEqual({
      allowed: true,
      nextGuestGamesUsed: 2,
      mustLockImmediately: false,
    });

    // Attempting a 3rd run (or restarting mid-Run 2) is immediately blocked
    const run3 = evaluateGuestGameStart({ isAuthenticated: false, currentGuestGamesUsed: 2 });
    expect(run3).toEqual({
      allowed: false,
      nextGuestGamesUsed: MAX_FREE_GUEST_GAMES,
      mustLockImmediately: true,
    });

    // Authenticated player can start unlimited runs even when device guest quota is 2/2
    const signedInRun = evaluateGuestGameStart({ isAuthenticated: true, currentGuestGamesUsed: 2 });
    expect(signedInRun).toEqual({
      allowed: true,
      nextGuestGamesUsed: 2,
      mustLockImmediately: false,
    });
  });

  it('engages full hard lock after Game 2 ends/exits/reloads/sign-out without flashing during auth hydration or Game 2', () => {
    // Wait for Firebase Auth hydration before locking so returning signed-in users see no false flash
    expect(
      shouldEngageGuestHardLock({
        authHydrated: false,
        isAuthenticated: false,
        guestGamesUsed: 2,
        activeGuestRunInProgress: false,
      })
    ).toBe(false);

    // Allow Game 2 itself to play to completion once legitimately launched
    expect(
      shouldEngageGuestHardLock({
        authHydrated: true,
        isAuthenticated: false,
        guestGamesUsed: 2,
        activeGuestRunInProgress: true,
      })
    ).toBe(false);

    // Immediately lock the moment Game 2 finishes, exits to Home, switches mode, or page reloads
    expect(
      shouldEngageGuestHardLock({
        authHydrated: true,
        isAuthenticated: false,
        guestGamesUsed: 2,
        activeGuestRunInProgress: false,
      })
    ).toBe(true);

    // Unlock immediately once signed in
    expect(
      shouldEngageGuestHardLock({
        authHydrated: true,
        isAuthenticated: true,
        guestGamesUsed: 2,
        activeGuestRunInProgress: false,
      })
    ).toBe(false);
  });

  it('reconciles guest counts monotonically across storage layers so clearing localStorage cannot reset quota', () => {
    // e.g., localStorage cleared (0), memory (0), IndexedDB (2), server cookie (1) => 2
    expect(reconcileMonotonicGuestCount(0, '0', 2, 1)).toBe(2);
    // e.g., localStorage + IndexedDB cleared (0), server cookie (2) => 2
    expect(reconcileMonotonicGuestCount(0, null, undefined, 2)).toBe(2);
    // Clamps out-of-range or malformed inputs safely
    expect(reconcileMonotonicGuestCount(-5, 'nan', 99)).toBe(2);
  });

  it('verifies HMAC-signed server cookie values and detects tampering', () => {
    const validCookie = createSignedGuestQuotaCookieValue(2, 1_750_000_000_000);
    const parsedValid = parseSignedGuestQuotaCookieValue(validCookie);
    expect(parsedValid).toEqual({ valid: true, tampered: false, count: 2 });

    // Downgrading count from 2 -> 0 without server secret invalidates HMAC
    const forgedDowngrade = validCookie.replace(/^v1\.2\./, 'v1.0.');
    const parsedTampered = parseSignedGuestQuotaCookieValue(forgedDowngrade);
    expect(parsedTampered.valid).toBe(false);
    expect(parsedTampered.tampered).toBe(true);
  });

  it('enforces monotonic 2-game quota over Express API with HttpOnly signed cookies and CSRF origin protection', async () => {
    // 1. Fresh guest starts at 0/2
    const initial = await callExpressWithHeaders('GET', '/api/guest-quota');
    expect(initial.status).toBe(200);
    expect(initial.json.guestGamesUsed).toBe(0);
    expect(initial.json.blocked).toBe(false);

    // 2. Consume Run 1 (over simulated HTTPS proxy to verify Secure; SameSite=None; Partitioned)
    const r1 = await callExpressWithHeaders(
      'POST',
      '/api/guest-quota/consume',
      { clientCount: 0 },
      {
        'X-Requested-With': 'BlocatoClient',
        'X-Forwarded-Proto': 'https',
      }
    );
    expect(r1.status).toBe(200);
    expect(r1.json.allowed).toBe(true);
    expect(r1.json.guestGamesUsed).toBe(1);
    expect(r1.json.blocked).toBe(false);
    const cookie1 = extractCookiePair(r1.setCookies, GUEST_QUOTA_COOKIE_NAME);
    expect(cookie1).toContain(`${GUEST_QUOTA_COOKIE_NAME}=`);
    expect(r1.setCookies.join(';')).toContain('HttpOnly');
    expect(r1.setCookies.join(';')).toContain('Secure');
    expect(r1.setCookies.join(';')).toContain('SameSite=None');
    expect(r1.setCookies.join(';')).toContain('Partitioned');

    // 3. Consume Run 2 using Run 1 cookie
    const r2 = await callExpressWithHeaders(
      'POST',
      '/api/guest-quota/consume',
      { clientCount: 1 },
      {
        'X-Requested-With': 'BlocatoClient',
        Cookie: cookie1,
      }
    );
    expect(r2.status).toBe(200);
    expect(r2.json.allowed).toBe(true);
    expect(r2.json.guestGamesUsed).toBe(2);
    expect(r2.json.blocked).toBe(true);
    const cookie2 = extractCookiePair(r2.setCookies, GUEST_QUOTA_COOKIE_NAME);
    expect(cookie2).toContain(`${GUEST_QUOTA_COOKIE_NAME}=`);

    // 4. Attempting Run 3 (even if client wipes localStorage and claims clientCount: 0) is BLOCKED
    const r3 = await callExpressWithHeaders(
      'POST',
      '/api/guest-quota/consume',
      { clientCount: 0 },
      {
        'X-Requested-With': 'BlocatoClient',
        Cookie: cookie2,
      }
    );
    expect(r3.status).toBe(200);
    expect(r3.json.allowed).toBe(false);
    expect(r3.json.guestGamesUsed).toBe(2);
    expect(r3.json.blocked).toBe(true);

    // 5. Refreshing / GET /api/guest-quota with cookie2 still reports 2/2 blocked
    const afterRefresh = await callExpressWithHeaders('GET', '/api/guest-quota', undefined, {
      Cookie: cookie2,
    });
    expect(afterRefresh.status).toBe(200);
    expect(afterRefresh.json.guestGamesUsed).toBe(2);
    expect(afterRefresh.json.blocked).toBe(true);

    // 6. Untrusted cross-site POST without X-Requested-With header is rejected with 403
    const csrfBlocked = await callExpressWithHeaders(
      'POST',
      '/api/guest-quota/consume',
      { clientCount: 0 },
      {
        Origin: 'https://untrusted-site.example',
      }
    );
    expect(csrfBlocked.status).toBe(403);
    expect(csrfBlocked.json.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('AuthModal omits the Close button completely in mandatory lock mode and shows it in optional mode', () => {
    const lockedHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        onClose: () => {},
        onAuthSuccess: () => {},
        themeConfig: THEMES.arcade,
        initialMode: 'signin',
        isMandatory: true,
      })
    );
    expect(lockedHtml).toContain('data-mandatory-auth-lock="true"');
    expect(lockedHtml).toContain('2 of 2 Free Guest Games Used');
    expect(lockedHtml).not.toContain('Close account modal');

    const optionalHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        onClose: () => {},
        onAuthSuccess: () => {},
        themeConfig: THEMES.arcade,
        initialMode: 'signin',
        isMandatory: false,
      })
    );
    expect(optionalHtml).toContain('data-mandatory-auth-lock="false"');
    expect(optionalHtml).toContain('Close account modal');
  });
});
