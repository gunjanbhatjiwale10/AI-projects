/**
 * Blocato® Arcade - Cross-Platform Runtime, Single API Configuration & Environment Alignment
 * (v2.4 Offline-First Gateway + v2.6 WS-08 DEV-082 / WS-10 DEV-092..DEV-093)
 *
 * Supports Web / PWA (relative /api/* or configured VITE_API_BASE_URL),
 * Offline-First Native APK/IPA, and Online Native APK/IPA.
 * Prevents malformed base URLs (which trigger Safari/WebKit Fetch SyntaxError) and
 * blocks production clients from accidentally submitting to staging/localhost endpoints.
 */

import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'android' | 'ios' | 'web';
export type RuntimeEnvironment = 'production' | 'staging' | 'development';

export const CLIENT_APP_VERSION = '2.6.0';
export const CLIENT_API_VERSION = '2.6.0';
export const MIN_COMPATIBLE_API_MAJOR = 2;

export interface RuntimeResolutionOptions {
  isNative: boolean;
  apiBaseUrl?: string;
}

export interface EnvironmentAlignmentCheck {
  aligned: boolean;
  clientEnvironment: RuntimeEnvironment;
  clientBuildId: string;
  clientApiVersion: string;
  endpointUrl: string | null;
  code?: 'PRODUCTION_STAGING_ENDPOINT_MISMATCH' | 'PRODUCTION_LOCALHOST_ENDPOINT' | 'INVALID_API_BASE_URL';
  reason?: string;
}

const CONTROL_OR_SPACE_REGEX = /[\s\u0000-\u001F\u007F]/;

/**
 * Normalize an optional API base URL (trim whitespace, strip trailing slashes, reject invalid URLs).
 */
export function normalizeApiBaseUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (CONTROL_OR_SPACE_REGEX.test(trimmed)) {
    return '';
  }
  const stripped = trimmed.replace(/\/+$/, '');
  try {
    const parsed = new URL(stripped);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return stripped;
  } catch {
    return '';
  }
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
 * Non-secret client build identifier for correlation diagnostics (DEV-082 / EV-005).
 */
export function getClientBuildId(): string {
  const envBuild =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_BUILD_ID as string | undefined)
      : undefined;
  if (envBuild && envBuild.trim()) {
    return envBuild.trim().slice(0, 64);
  }
  const platform = getPlatformName();
  return `${platform}-${CLIENT_APP_VERSION}-rc1`;
}

/**
 * Active frontend deployment environment (`production` | `staging` | `development`).
 */
export function getClientEnvironment(): RuntimeEnvironment {
  const explicit =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_APP_ENV as string | undefined)
      : undefined;
  const normalized = (explicit || '').trim().toLowerCase();
  if (normalized === 'production' || normalized === 'prod') return 'production';
  if (normalized === 'staging' || normalized === 'stage') return 'staging';
  if (normalized === 'development' || normalized === 'dev') return 'development';

  const mode =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.MODE as string | undefined)
      : undefined;
  if (mode === 'production') return 'production';
  return 'development';
}

/**
 * DEV-082: Prevent production clients from accidentally submitting scores or reward claims
 * to staging, localhost, or malformed endpoints.
 */
export function validateApiEndpointEnvironmentAlignment(
  endpointUrl: string | null,
  clientEnvironment: RuntimeEnvironment = getClientEnvironment(),
  rawConfiguredBaseUrl?: string
): EnvironmentAlignmentCheck {
  const clientBuildId = getClientBuildId();

  if (rawConfiguredBaseUrl && rawConfiguredBaseUrl.trim() && !normalizeApiBaseUrl(rawConfiguredBaseUrl)) {
    return {
      aligned: false,
      clientEnvironment,
      clientBuildId,
      clientApiVersion: CLIENT_API_VERSION,
      endpointUrl,
      code: 'INVALID_API_BASE_URL',
      reason: 'Configured VITE_API_BASE_URL is malformed and must be a valid http(s) URL without whitespace.',
    };
  }

  if (clientEnvironment === 'production' && endpointUrl && /^https?:\/\//i.test(endpointUrl)) {
    try {
      const parsed = new URL(endpointUrl);
      const host = parsed.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local')) {
        return {
          aligned: false,
          clientEnvironment,
          clientBuildId,
          clientApiVersion: CLIENT_API_VERSION,
          endpointUrl,
          code: 'PRODUCTION_LOCALHOST_ENDPOINT',
          reason: 'Production build is blocked from submitting to a localhost/local API endpoint.',
        };
      }
      if (/(^|[.-])(staging|stage|dev|sandbox)([.-]|$)/.test(host)) {
        return {
          aligned: false,
          clientEnvironment,
          clientBuildId,
          clientApiVersion: CLIENT_API_VERSION,
          endpointUrl,
          code: 'PRODUCTION_STAGING_ENDPOINT_MISMATCH',
          reason: 'Production build is blocked from submitting to a staging or non-production API host.',
        };
      }
    } catch {
      return {
        aligned: false,
        clientEnvironment,
        clientBuildId,
        clientApiVersion: CLIENT_API_VERSION,
        endpointUrl,
        code: 'INVALID_API_BASE_URL',
        reason: 'Resolved API endpoint URL is malformed.',
      };
    }
  }

  return {
    aligned: true,
    clientEnvironment,
    clientBuildId,
    clientApiVersion: CLIENT_API_VERSION,
    endpointUrl,
  };
}

/**
 * Checks whether a server-reported API version string (e.g. "2.6.0") is compatible with this client.
 */
export function isApiVersionCompatible(
  serverApiVersion: string | null | undefined,
  clientApiVersion: string = CLIENT_API_VERSION
): { compatible: boolean; reason?: string } {
  if (!serverApiVersion || typeof serverApiVersion !== 'string') {
    return { compatible: false, reason: 'Backend did not report an API version.' };
  }
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(serverApiVersion.trim());
  const clientMatch = /^(\d+)\.(\d+)\.(\d+)/.exec(clientApiVersion.trim());
  if (!match || !clientMatch) {
    return { compatible: false, reason: `Unrecognized API version format (${serverApiVersion}).` };
  }
  const serverMajor = Number(match[1]);
  const serverMinor = Number(match[2]);
  const clientMajor = Number(clientMatch[1]);
  const clientMinor = Number(clientMatch[2]);

  if (serverMajor !== clientMajor) {
    return {
      compatible: false,
      reason: `API major version mismatch (client v${clientApiVersion} vs backend v${serverApiVersion}). Please refresh or update the app.`,
    };
  }
  if (serverMinor < clientMinor) {
    return {
      compatible: false,
      reason: `Backend API v${serverApiVersion} is older than client v${clientApiVersion}. Coordinated backend deployment required.`,
    };
  }
  return { compatible: true };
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
