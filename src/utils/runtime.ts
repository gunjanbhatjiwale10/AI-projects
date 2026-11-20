/**
 * Blocato® Arcade - Cross-Platform Runtime & Offline-First API Gateway
 * Supports Web / PWA (relative /api/*), Offline-First Native APK/IPA (graceful local fallback),
 * and Online Native APK/IPA (configured via VITE_API_BASE_URL).
 */

import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'android' | 'ios' | 'web';

export interface RuntimeResolutionOptions {
  isNative: boolean;
  apiBaseUrl?: string;
}

/**
 * Normalize an optional API base URL (trim whitespace and strip trailing slashes).
 */
export function normalizeApiBaseUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

/**
 * Pure helper to resolve an API path for a given runtime configuration.
 * - On Web: returns `${base}${path}` if base is set, else relative `${path}`.
 * - On Native (Capacitor Android/iOS):
 *     - If `apiBaseUrl` is configured -> returns `${base}${path}`.
 *     - If `apiBaseUrl` is unset (Offline-First Local Testing APK) -> returns `null`
 *       so callers gracefully fall back to offline-local behavior without failing network calls.
 */
export function resolveApiUrlForRuntime(
  path: string,
  options: RuntimeResolutionOptions
): string | null {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = normalizeApiBaseUrl(options.apiBaseUrl);

  if (options.isNative) {
    if (!base) {
      return null;
    }
    return `${base}${normalizedPath}`;
  }

  return base ? `${base}${normalizedPath}` : normalizedPath;
}

/**
 * True when running inside a Capacitor native Android or iOS shell.
 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Current runtime platform identifier.
 */
export function getPlatformName(): AppPlatform {
  try {
    const platform = Capacitor.getPlatform();
    if (platform === 'android' || platform === 'ios') {
      return platform;
    }
    return 'web';
  } catch {
    return 'web';
  }
}

/**
 * Configured remote API base URL from build-time environment (optional).
 */
export function getApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  return normalizeApiBaseUrl(envUrl);
}

/**
 * Returns true when backend `/api/*` endpoints are reachable in the current runtime.
 * Always true on web; true on native only when VITE_API_BASE_URL is configured.
 */
export function isApiBackendConfigured(): boolean {
  if (!isNativeApp()) return true;
  return Boolean(getApiBaseUrl());
}

/**
 * Resolve a backend API route for the active runtime.
 * Returns `null` in offline-first native builds when no remote backend URL is set.
 */
export function resolveApiUrl(path: string): string | null {
  return resolveApiUrlForRuntime(path, {
    isNative: isNativeApp(),
    apiBaseUrl: getApiBaseUrl(),
  });
}
