# Blocato Arcade — Android APK & iOS IPA Mobile Build Guide

Blocato Arcade is pre-configured with **Capacitor** (`com.blocato.arcade`) so you can build an **Offline-First Local Testing Android APK** right away, and scale cleanly to signed Google Play AAB and Apple App Store IPA releases.

---

## 1. Offline-First Mode vs. Online Cloud Mode

| Mode | Configuration | What Works |
| --- | --- | --- |
| **Offline-First Local Testing APK** (Default) | Leave `VITE_API_BASE_URL` empty | Full gameplay (Marathon, Sprint 40L, Ultra 2m, Zen), local leaderboards, daily challenges, themes, preset & pixel-canvas avatars, 8-bit Web Audio synth, native haptics, hardware Back button. Zero broken `/api/*` network errors. |
| **Online Cloud Build** | Set `VITE_API_BASE_URL="https://your-express-backend.run.app"` | Everything above **plus** server-verified competitive leaderboards, live cricket ticker, Gemini AI avatars, and Gemini AI voice announcements. |

---

## 2. Fastest Path: Get an Installable Android APK via GitHub Actions

No Android Studio installation required:

1. Push this repository to GitHub.
2. Open **Actions → Build Android APK (Blocato Arcade) → Run workflow**.
3. Leave `api_base_url` blank for an **Offline-First Local Testing APK**.
4. Download the **`blocato-arcade-debug-apk`** artifact (`app-debug.apk`) and install it on any Android phone (enable *Install unknown apps* when prompted).

### Signed Release APK / Google Play AAB via GitHub Secrets
Add these repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
- `ANDROID_KEYSTORE_BASE64`: `base64 -w 0 release.keystore`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `GOOGLE_SERVICES_JSON_BASE64` *(optional, for native Google Sign-In)*

Then re-run the workflow with **Build signed Release APK & AAB** checked.

---

## 3. Local Build with Android Studio (Windows / macOS / Linux)

Prerequisites: **Node.js 20+**, **Java 17**, and **Android Studio** (with Android SDK installed).

```bash
npm install
npm run cap:add:android          # Run once to generate the android/ folder
npm run cap:assets:prepare       # Copies high-res icons & generates adaptive Android icons
npm run mobile:android           # Builds mobile bundle, syncs Capacitor, opens Android Studio
```

Inside Android Studio:
- **Debug APK (Local Testing)**: `Build → Build Bundle(s) / APK(s) → Build APK(s)`
- **Play Store AAB (Release)**: `Build → Generate Signed Bundle / APK → Android App Bundle`

---

## 4. Local Build with Xcode (macOS) & GitHub Actions iOS CI

Prerequisites for local iOS builds: **macOS** with **Xcode 16+**, **CocoaPods** (`sudo gem install cocoapods`), and an **Apple Developer account** (free account works for your own USB-connected iPhone; paid $99/yr required for TestFlight / App Store).

```bash
npm install
npm run cap:add:ios              # Run once to generate the ios/ folder
npm run cap:assets:prepare       # Generates iOS AppIcon & splash screen assets
npm run mobile:ios               # Builds mobile bundle, syncs CocoaPods, opens Xcode
```

Inside Xcode:
1. Select the **App** target → **Signing & Capabilities** → choose your Apple Team.
2. Connect an iPhone (or choose an iOS Simulator) and click **Run (▶)**.
3. For TestFlight / App Store: choose **Any iOS Device (arm64)** → **Product → Archive → Distribute App**.

You can also run **Actions → Build iOS App (Blocato Arcade)** on GitHub to verify native macOS/Xcode Simulator compilation without owning a Mac.

---

## 5. Enabling Native Google Sign-In & Apple Sign-In in APK / IPA

Google blocks standard browser popups inside mobile WebViews. Blocato Arcade automatically bridges native sign-in through `@capacitor-firebase/authentication` once you add your Firebase native configuration files:

### Android (`google-services.json`)
1. In **Firebase Console → Project Settings → Your apps**, click **Add app → Android**.
2. Package name: `com.blocato.arcade`
3. Add your Debug & Release **SHA-1** and **SHA-256** signing fingerprints (get debug SHA-1 via `cd android && ./gradlew signingReport`).
4. Download `google-services.json` and place it at `android/app/google-services.json`.
5. Run `npm run cap:sync`.

### iOS (`GoogleService-Info.plist` + Apple Sign-In)
1. In **Firebase Console → Project Settings → Your apps**, click **Add app → iOS**.
2. Bundle ID: `com.blocato.arcade`
3. Download `GoogleService-Info.plist` and add it to `ios/App/App/` in Xcode.
4. In Xcode → **App Target → Info → URL Types**, add a URL Scheme matching the `REVERSED_CLIENT_ID` value inside `GoogleService-Info.plist`.
5. *(App Store Requirement)* In Xcode → **Signing & Capabilities → + Capability**, add **Sign in with Apple** and enable Apple Sign-In in Firebase Console → Authentication → Sign-in method.

---

## 6. v1.4 Dedicated Staging Android APK & Physical-Device Validation Checklist (FE-005)

Test APKs **must never target production data by default**:
- **Default CI Target (`staging`)**: `VITE_APP_ENV=staging`, isolated Android App ID `com.blocato.arcade.staging`, App Name `Blocato Arcade (Staging)`, optional `STAGING_API_BASE_URL` and `STAGING_GOOGLE_SERVICES_JSON_BASE64`.
- **Artifact Outputs**: Each workflow run produces a named APK (`blocato-arcade-staging-<sha>.apk`), its `.sha256` checksum, and `build-metadata.json` (`commitSha`, `appEnv`, `appId`, `buildTimestamp`, `publicStoreReleaseAuthorized: false`).
- **Verify Integrity Before Sideloading**:
  ```bash
  sha256sum -c blocato-arcade-staging-<sha>.apk.sha256
  ```
- **Local Staging Build (Bun)**:
  ```bash
  VITE_APP_ENV=staging VITE_CAPACITOR_BUILD=true bun run build:mobile
  VITE_APP_ENV=staging bunx cap sync android
  ```

### Physical-Device Test Evidence Checklist (Required Before Any Store Release)
Record **Device Model**, **Android OS Version**, **APK Commit SHA**, and **Pass/Fail** for every gate:
- [ ] **Staging Isolation**: App installs side-by-side as `com.blocato.arcade.staging` (`Blocato Arcade (Staging)`) without touching production data.
- [ ] **Clean Install & Upgrade/Reinstall**: Clean sideload launches cleanly; reinstalling a newer build preserves local settings/scores.
- [ ] **Core Controls & Hold (`FE-004`)**: Keyboard/touch parity, Hold locks once per piece, re-enables after lock, no repeat-hold firing.
- [ ] **Lifecycle Auto-Pause (`FE-007`)**: Switching apps, pulling notification shade, incoming call, or locking screen freezes board & Sprint/Ultra timers; returning shows blocking Pause overlay with **Continue** (exact state restore) and **Restart** (clean session).
- [ ] **Mode Rules & Clocks (`FE-006`)**: Marathon endurance, Sprint 40L completion clock, Ultra 2:00 exact real-time countdown, Zen unranked practice.
- [ ] **Slow-Motion & Gold Coin Revive (`FE-001`, `FE-002`, Section 16)**: Gravity slows for configured 5–10s window while Sprint/Ultra real-time clocks stay real-time; 1-per-session ranked Revive deducts exact fixed coin price and visibly marks leaderboard row `Revived`.
- [ ] **Audio, Orientation & Network Recovery**: Audio resumes cleanly after backgrounding; portrait/landscape safe areas stay intact; airplane mode -> reconnect syncs queued results without duplicates.

