/**
 * Blocato® Arcade - Capacitor Native Shell Bridge
 * Wraps StatusBar, SplashScreen, Haptics, Android Back Button, and Native Firebase Auth.
 * Safely no-ops on Web / PWA while unlocking native device behavior inside Android APK & iOS IPA.
 */

import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { getPlatformName, isNativeApp } from './runtime';

export interface NativeOAuthTokens {
  idToken: string;
  accessToken?: string;
  rawNonce?: string;
}

/**
 * Initialize native chrome (dark status bar, hide splash screen once React renders).
 */
export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return;

  try {
    await StatusBar.setStyle({ style: Style.Dark });
    if (getPlatformName() === 'android') {
      await StatusBar.setBackgroundColor({ color: '#020617' });
      await StatusBar.setOverlaysWebView({ overlay: false });
    }
  } catch {
    // Non-fatal if status bar plugin is unavailable
  }

  try {
    await SplashScreen.hide();
  } catch {
    // Non-fatal if splash screen already hidden
  }
}

/**
 * Trigger tactile haptic feedback using native Capacitor Haptics on Android/iOS
 * or navigator.vibrate fallback on mobile web browsers.
 */
export function triggerHapticFeedback(
  intensity: 'light' | 'medium' | 'heavy' = 'light',
  fallbackDurationMs = 15
): void {
  if (isNativeApp()) {
    const style =
      intensity === 'heavy'
        ? ImpactStyle.Heavy
        : intensity === 'medium'
        ? ImpactStyle.Medium
        : ImpactStyle.Light;
    void Haptics.impact({ style }).catch(() => {});
    return;
  }

  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(fallbackDurationMs);
    } catch {
      // Ignore if vibration is restricted by browser policy
    }
  }
}

/**
 * Register Android hardware Back button handler.
 * `onBack` returns `true` when the app handled the back action (e.g., closed a modal or paused),
 * or `false` to allow minimizing the native app.
 */
export function registerNativeBackButtonHandler(onBack: () => boolean): () => void {
  if (!isNativeApp()) {
    return () => {};
  }

  let disposed = false;
  let removeHandle: (() => Promise<void>) | null = null;

  void CapacitorApp.addListener('backButton', () => {
    const handled = onBack();
    if (!handled) {
      if (getPlatformName() === 'android') {
        void CapacitorApp.minimizeApp().catch(() => {
          void CapacitorApp.exitApp().catch(() => {});
        });
      }
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        removeHandle = () => handle.remove();
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (removeHandle) {
      void removeHandle().catch(() => {});
    }
  };
}

/**
 * Register native app background/inactive lifecycle listeners (FE-007).
 * Uses Capacitor App `appStateChange` and `pause` events to reliably auto-pause
 * gameplay when switching apps, receiving incoming calls, or locking the device screen.
 */
export function registerNativeAppLifecycleHandler(
  onBackground: () => void,
  onForeground?: () => void
): () => void {
  if (!isNativeApp()) {
    return () => {};
  }

  let disposed = false;
  const removers: Array<() => Promise<void>> = [];

  const registerListener = async () => {
    try {
      const stateHandle = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          onBackground();
        } else {
          onForeground?.();
        }
      });
      if (disposed) {
        void stateHandle.remove();
      } else {
        removers.push(() => stateHandle.remove());
      }
    } catch {
      // Non-fatal if plugin listener unavailable
    }

    try {
      const pauseHandle = await CapacitorApp.addListener('pause', () => {
        onBackground();
      });
      if (disposed) {
        void pauseHandle.remove();
      } else {
        removers.push(() => pauseHandle.remove());
      }
    } catch {
      // Non-fatal if pause event is unsupported on current platform
    }
  };

  void registerListener();

  return () => {
    disposed = true;
    for (const remove of removers) {
      void remove().catch(() => {});
    }
  };
}

/**
 * Invoke native Google Sign-In SDK (Android Credential Manager / iOS GoogleSignIn)
 * and return the Google ID token to bridge into Firebase JS Auth.
 */
export async function signInWithNativeGoogle(): Promise<NativeOAuthTokens> {
  try {
    const result = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
    });
    const idToken = result.credential?.idToken;
    if (!idToken) {
      const err = new Error(
        'Native Google Sign-In did not return an ID token. Ensure Firebase native config (google-services.json / GoogleService-Info.plist) is bundled.'
      ) as Error & { code?: string };
      err.code = 'auth/native-google-not-configured';
      throw err;
    }
    return {
      idToken,
      accessToken: result.credential?.accessToken || undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      message.toLowerCase().includes('cancel') ||
      message.toLowerCase().includes('closed')
    ) {
      const cancelled = new Error('Sign-in was cancelled.') as Error & { code?: string };
      cancelled.code = 'auth/popup-closed-by-user';
      throw cancelled;
    }
    if (
      message.includes('NOT_IMPLEMENTED') ||
      message.includes('not implemented') ||
      message.includes('FirebaseApp is not initialized') ||
      message.includes('default_web_client_id')
    ) {
      const err = new Error(message) as Error & { code?: string };
      err.code = 'auth/native-google-not-configured';
      throw err;
    }
    throw error;
  }
}

/**
 * Invoke native Sign in with Apple on iOS and return ID token + nonce.
 */
export async function signInWithNativeApple(): Promise<NativeOAuthTokens> {
  try {
    const result = await FirebaseAuthentication.signInWithApple({
      skipNativeAuth: true,
    });
    const idToken = result.credential?.idToken;
    if (!idToken) {
      const err = new Error('Native Apple Sign-In did not return an ID token.') as Error & {
        code?: string;
      };
      err.code = 'auth/native-apple-not-configured';
      throw err;
    }
    return {
      idToken,
      rawNonce: result.credential?.nonce || undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes('cancel')) {
      const cancelled = new Error('Sign-in was cancelled.') as Error & { code?: string };
      cancelled.code = 'auth/popup-closed-by-user';
      throw cancelled;
    }
    throw error;
  }
}

/**
 * Clear native Firebase Authentication state on sign-out.
 */
export async function signOutNativeAuth(): Promise<void> {
  if (!isNativeApp()) return;
  await FirebaseAuthentication.signOut().catch(() => {});
}
