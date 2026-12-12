/**
 * Blocato® Arcade — Release Feature Flags
 *
 * Controls staged rollout of external login / cloud accounts vs. open
 * Free-to-Play mode. Keep `externalLoginEnabled` and `enforceGuestGameLimit`
 * disabled for the current open Free-to-Play release; flip both to `true`
 * in the upcoming cloud-accounts update to restore sign-in flows cleanly.
 */

export const RELEASE_FEATURES = Object.freeze({
  /** External login UI (Google, Apple, Facebook, X, Email/Password) & Sign-In modals */
  externalLoginEnabled: false,
  /** 2-free-guest-game limit & mandatory Sign-In lock */
  enforceGuestGameLimit: false,
} as const);
