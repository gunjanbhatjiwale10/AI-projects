# Blocato® Arcade — Baseline Architecture & Behavior Documentation (US-001)

## 1. Routes & Views
- **SPA Root (`/`)**: Two-screen pagewise flow managed in `src/App.tsx`:
  - **Screen 1 (`home`)**: Arcade Overview Hub (`HomeScreen.tsx` + `Header.tsx`) with mode cards, Daily Challenge, Leaderboard, Profile/Avatar, How to Play, Terms, and Account controls.
  - **Screen 2 (`game`)**: Dedicated fullscreen (`100dvh`, zero page scroll) gameplay HUD with minimal top bar (`Home`, live Score/Level/Lines, Pause, Restart, `Details` menu button), responsive Hold/Board/Next layout, and virtual touch controls.
- **API Routes (`server.ts`)**:
  - `POST /api/ai-voice` — Gemini TTS arcade voice announcements (`gemini-3.8-flash-lite-tts`), hardened with rate limiting, input validation, and bounded LRU+TTL cache.
  - `POST /api/ai-melody` — Gemini 8-bit chiptune melody generator (`gemini-3.8-flash`).
  - `POST /api/ai-avatar` — Gemini 10×10 pixel-art avatar generator (`gemini-3.8-flash`).
  - `POST /api/sessions/start` — Authenticated competitive session issuer (single-use `sessionId` + cryptographic `nonce`, mode, ruleset version).
  - `POST /api/sessions/verify` — Authenticated server-side anti-cheat verifier (recomputes exact line-wipe score, checks timing bounds, enforces single-use consumption & idempotency, emits signed receipt).
  - `GET /api/health` — Minimal liveness check (no internal diagnostics).

## 2. Game Modes & Scoring Rules (`src/utils/tetrisLogic.ts`)
- **Modes**:
  - `marathon`: Endless escalating gravity (`level = floor(lines / 10) + 1`), ranked by highest verified score.
  - `sprint`: 40-line time trial (`victory` at `lines >= 40`), ranked by fastest verified completion time (`elapsedMs` asc, score desc).
  - `ultra`: 120-second (`120000ms`) score attack, ranked by highest verified score.
  - `zen`: Relaxed fixed-gravity (`800ms`, level 1) practice mode; **excluded** from official competitive leaderboards.
- **Line-Wipe-Only Scoring (`rulesetVersion: "line-wipe-v1"`)**:
  - Zero points awarded for soft drops, hard drops, or piece locks that clear 0 lines.
  - Base line wipe multipliers: **1 line = 1×**, **2 lines = 2×**, **3 lines = 3×**, **4 lines = 4×** (`wipeMultiplier * 100 * level`).
  - T-Spin line wipe (3-corner check + last move was rotation + `linesCleared > 0`): `(wipeMultiplier * 100 + 400) * level` (sets Back-to-Back).
  - Back-to-Back (consecutive T-Spin clear or 4-line Quad Blocato): `Math.floor(basePoints * 1.5)`.
  - Combo bonus (consecutive line-clearing locks, `combo > 0`): `50 * combo * level`.

## 3. Authentication, Guest Policy & Persistence Keys
- **Guest Pass Limit**: Up to 2 completed guest games before sign-in/sign-up is mandatory (`blocato_guest_games_count_v1` mirrored in IndexedDB). Terms & Conditions acceptance occurs strictly inside the Sign-In / Sign-Up modal.
- **Identity Providers (v1)**: Real Firebase Authentication supporting **Google Sign-In** (popup OAuth) and **Email/Password** (with password recovery and confirmed account deletion).
- **Storage Architecture**:
  - **Primary Local Store**: IndexedDB (`blocato_arcade_db`, version 1) with stores for `kv` (profile, settings, dailyChallenge, guestCount, migrationFlags), `localScores`, and `syncOutbox`.
  - **Legacy `localStorage` Keys (auto-migrated to IndexedDB on first load)**:
    - `tetris_arcade_scores_v1`
    - `tetris_arcade_saved_player_name`
    - `tetris_arcade_settings_v1`
    - `blocato_user_profile_v1`
    - `blocato_daily_challenge_v1`
    - `blocato_guest_games_count_v1`
    - `blocato_terms_agreed_v1`
    - `blocato_auth_user_v1` (legacy simulated auth key — cleared upon real Firebase auth migration)
  - **Cloud Persistence**: Firestore (`users/{uid}`, `profiles/{uid}`, `users/{uid}/private/{docId}`, `users/{uid}/migrations/{migrationId}`, `scores/{scoreId}`) governed by hardened `firestore.rules`.
