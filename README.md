# Blocato Arcade

> **Blocato Arcade © 2026 Gunjan Bhatjiwale. All Rights Reserved.**  
> *Any unauthorized copying, cloning, rebranding, or distribution of this software, name, or design without prior written authorization is strictly prohibited.*

A fast-paced, retro-modern block puzzle arcade game built for high performance on web browsers, mobile touch devices (Android & iOS), and native app wrappers. Features standard guideline physics, an original procedural chiptune soundtrack with Gemini AI voice announcements, customizable neon/retro themes, and a persistent multi-mode high-score leaderboard.

---

## 🎮 Key Features

### 1. Guideline Physics & Mechanics
- **Super Rotation System (SRS)**: Authentic wall-kicks and floor-kicks for all 7 tetrominoes (I, J, L, O, S, T, Z).
- **7-Bag Randomizer**: True non-repeating bag generation preventing piece starvation or unfair droughts.
- **Lock Delay (0.5s)**: Up to 15 movement or rotation resets before block lock.
- **Ghost Piece Projection**: Real-time translucent target showing exact landing coordinates.
- **Hold & Next Queues**: 1-swap lock delay hold queue and 4-piece upcoming preview pipeline.
- **Revised Line Wipe Scoring**:
  - **1 Line Wipe (1x)**: $100 \times \text{Level}$ (1x multiplier)
  - **2 Line Wipe (2x)**: $200 \times \text{Level}$ (2x multiplier)
  - **3 Line Wipe (3x)**: $300 \times \text{Level}$ (3x multiplier)
  - **4 Line Wipe (4x Quad Blocato)**: $400 \times \text{Level}$ (4x multiplier, 1.5× with Back-to-Back)
  - **T-Spins**: Master rotation kick bonus with line wipe multiplier
  - **Combos**: Sequential line wipe multiplier chains ($50 \times \text{Combo} \times \text{Level}$)

### 2. Game Modes & Free-to-Play Access
- **Open Free-to-Play Access**: All four modes are available with unlimited gameplay and local high-score tracking, with optional cloud accounts planned for an upcoming update.
- **Marathon**: Classic 15-level progression with dynamic gravity scaling.
- **Sprint (40 Lines)**: Speedrun race with high-resolution millisecond timer.
- **Ultra (2 Minutes)**: 120-second score attack countdown.
- **Zen**: Endless stacking without game-over pressure for practicing kicks and setups.

### 3. Original Procedural Audio & Gemini AI Voice
- **Original Chiptune Soundtrack (*Arcade Pulse*)**:
  - An original, royalty-free procedural chiptune loop synthesized in real time via the Web Audio API, paired with atmospheric menu synth chords and crisp tactile sound effects (move clicks, rotate chimes, soft drop slides, hard drop slam impacts, hold whooshes).
- **Gemini AI Voice Announcer**:
  - Real-time arcade voice commentary powered by Google's Gemini Text-to-Speech API.
  - Generates voice cues for *"Ready! Go! Welcome to Blocato!"*, *"BLOCATO! Quad line clear!"*, *"Back to Back!"*, *"T-Spin!"*, *"Level Up!"*, and *"NEW HIGH SCORE!"*.
  - In-memory client/server caching ensures instant 0ms response, with zero-dependency procedural Web Audio synthesis fallback when offline.

### 4. Touch & Mobile Ergonomics
- **Virtual Touch D-Pad**: High-visibility thumb controls with multi-touch support (hold down soft drop while tapping rotate).
- **DAS & ARR Auto-Repeat**: Configurable Delayed Auto Shift (DAS) and Auto Repeat Rate (ARR) for competitive sliding.
- **Tactile Haptics**: Uses `navigator.vibrate` for physical tactile feedback on button presses.
- **Direct Screen Gestures**: Swipe left/right on matrix to move; flick down quickly to slam; tap to rotate; swipe up to hold.

### 5. Visual Themes
- **Cyber Neon**: Deep obsidian matrix with vibrant glowing borders and inner bevel highlights.
- **Classic Arcade**: Saturated arcade cabinet color blocks with high-contrast bevels.
- **Retro Pocket LCD**: Nostalgic 4-shade phosphor olive LCD handheld styling.
- **Midnight Synth**: Velvet violet and electric pastel aesthetics.
- **Monochrome Minimal**: Architectural flat dark slate design.

### 6. User Profile & Pixel Art Avatar Studio
- **Retro Preset Gallery**: 8 hand-crafted 10x10 arcade avatar icons (Shadow Ninja, Cyber Bot 8000, Neon Neko, Chrono Mage, Space Invader, Arcade King, Retro Reaper, Vortex Cyborg).
- **Interactive 10x10 Pixel Canvas**: Full in-game drawing studio with pencil, eraser, flood fill bucket, custom color palette, and clear grid tools.
- **Gemini AI Avatar Generator**: Real-time generation of custom 10x10 pixel art character matrices from plain text prompts via Google Gemini (`gemini-3.8-flash`).
- **Leaderboard Integration**: Avatars render with crisp SVG resolution alongside player names in the Hall of Fame, in header profile badges, and on game-over score cards.

### 7. High Score Leaderboards
- Dedicated leaderboards for **Marathon**, **Sprint (40L)**, **Ultra (2M)**, and **All-Time**.
- Pre-seeded Hall of Fame champions to challenge with signature retro avatars.
- Confetti celebration when a new record is achieved.
- LocalStorage persistence with JSON backup, export to clipboard, and import capability.

### 8. Social Sign In & Registration
- **Multi-Platform Authentication**:
  - **Google Play Games / Store**: Android games identity, XP, and cloud save.
  - **Apple App Store / ID**: iOS Game Center profile synchronization.
  - **X (formerly Twitter)**: Connect with `@handle` to share and brag about high scores.
  - **Facebook Gaming**: Challenge friends and sync tournament ranks.
  - **LinkedIn Gaming**: Connect professional high scores and executive arcade rankings.
  - **Email & Password**: Direct registration with **optional mobile phone number** for 2FA recovery & SMS alerts.
- Verified platform badges and automatic avatar assignment.

### 9. Interactive Score Sharing (Available on Every Page)
- **HTML5 Canvas Tournament Trading Card**:
  - Dynamically draws high-resolution (1200×675) arcade scorecard with player avatar, score, level, lines, time, T-spins, and trademark watermark.
  - 4 customizable aesthetic themes: **Cyber Neon**, **Retro Gold**, **Synthwave**, and **Matrix Phosphor**.
- **1-Click Social Media Posting**:
  - **X**: Direct intent URL with custom caption and hashtags.
  - **Facebook**: Direct feed post creator.
  - **LinkedIn**: Professional scorecard feed post.
  - **WhatsApp**: Direct chat card with formatted scores.
  - **Native Mobile Web Share (`navigator.share`)**: Opens native iOS / Android share sheet with PNG file attached.
  - **Download Card**: Instant `.png` image export for Instagram, TikTok, Reddit, or Discord.
- **Universal Access**: Accessible from the universal top header, in-game pause screen, live stats HUD, leaderboard rows, game-over screen, and player profile.

### 10. 24-Hour Rotating Daily Challenge & Digital Badges
- **Rotating 24-Hour Goals**: New player objectives automatically rotate every 24 hours at midnight UTC (e.g. Reach Level 10 Ascension, Clear 150 Lines, 120,000 Pts High Roller, 4 Quad Clears, 3 T-Spins, 5x Combos).
- **Live In-Game Metric Tracking**: Automatically tracks gameplay progress across sessions during active gameplay.
- **Unique Digital Badges**: Unlocks authentic profile badges with rarity tiers (`common`, `rare`, `epic`, `legendary`), dedicated icons, XP bonuses, and date stamps.
- **Trophy Showcase**: Badges appear in the player's profile under the "Digital Badges" tab and on gamer scorecards.

### 11. Immersive Atmospheric Theme Effects
- **Classic Arcade (Retro CRT Mode)**: Authentic coin-op arcade monitor effect with animated CRT scanlines, phosphor glow, and curved radial vignette corners.
- **Midnight Synth**: Deep cosmic violet-indigo nebula background with glowing laser grid floor lines.
- **Monochrome Minimal**: Stark high-contrast noir dot-matrix texture inspired by vintage computing terminals.
- **Retro Pocket LCD**: 4-shade olive green phosphor LCD matrix.
- **Cyber Neon**: Obsidian matrix with cyan and magenta neon energy laser auras.

### 12. Arcade Home Screen Portal & ROM Boot Watchdog
- **Interactive Home Screen**: Pre-game arcade entrance featuring "INSERT COIN / PLAY NOW", game mode selection cards, daily challenge spotlight countdown, and player profile preview.
- **ROM Boot & Emergency Unfreeze Watchdog**: Animated ROM BIOS boot screen that guarantees the game never gets stuck. An integrated watchdog monitor displays an "Emergency Recover & Unfreeze" failsafe to reset boards and restore smooth gameplay at any time.

---

## 📱 Mobile Installation & App Store Packaging

Blocato Arcade is a certified Progressive Web App (PWA) with full service worker precaching, Web App Manifest, maskable Android icons, and Apple Touch icons.

### Install as Mobile App (PWA)

#### **Android (Google Chrome / Edge / Samsung Internet)**
1. Open the game in Chrome on Android.
2. Tap the **"Install App"** button in the header (or browser menu `⋮` → **"Install app"** / **"Add to Home screen"**).
3. Launches as a standalone fullscreen WebAPK with home screen icon, app drawer entry, and 100% offline support.

#### **iOS (iPhone & iPad Safari)**
1. Open the game in **Safari** on iOS.
2. Tap the **Share** button (box with upward arrow) in the bottom toolbar.
3. Scroll down and tap **"Add to Home Screen"**, then tap **Add**.
4. Launches in standalone fullscreen mode without Safari URL bars or browser chrome.

### Native Packaging (Google Play Store & Apple App Store)

The codebase is built with standard Web APIs and can be wrapped with **Capacitor** into native `.apk`/`.aab` (Android) and `.ipa` (iOS) projects without altering game code:

```bash
# 1. Install Capacitor
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios

# 2. Initialize project configuration
npx cap init "Blocato Arcade" "com.blocato.arcade" --web-dir dist

# 3. Build production web distribution
npm run build

# 4. Add native target platforms
npx cap add android
npx cap add ios
npx cap sync

# 5. Open in Android Studio or Xcode to compile APK / IPA:
npx cap open android
npx cap open ios
```

---

## ⌨️ Controls Reference

| Action | Keyboard | Touch Controls | Gesture |
| :--- | :--- | :--- | :--- |
| **Move Left / Right** | `←` / `→` or `A` / `D` | Left / Right D-Pad | Swipe Left / Right |
| **Soft Drop** | `↓` or `S` | Down Arrow | Drag Downward |
| **Hard Drop (Slam)** | `Space` | Red Slam Button | Quick Flick Down |
| **Rotate Clockwise** | `↑` or `W` or `X` | Cyan Rotate Button | Tap Matrix |
| **Rotate Counter-CW** | `Z` or `Ctrl` | Counter-CW Button | — |
| **Hold Piece** | `C` or `Shift` | Amber Hold Button | Swipe Up or 2-Finger Tap |
| **Pause / Resume** | `P` or `Esc` | Top Bar Pause Button | — |
| **Quick Restart** | `R` | Top Bar Restart Button | — |

---

## 🏗️ Project Architecture

```
/
├── public/                     # Static PWA assets & icons
│   ├── icon.svg                # Master vector brand logo
│   ├── pwa-192x192.png         # Android launcher icon
│   ├── pwa-512x512.png         # Full-resolution PWA icon
│   ├── pwa-maskable-512x512.png# Android adaptive squircle maskable icon
│   ├── apple-touch-icon.png    # iOS home screen icon (180x180)
│   └── favicon.ico             # Browser tab icon
├── src/
│   ├── components/             # Modular React components
│   │   ├── Header.tsx          # Top bar with game modes & quick toggles
│   │   ├── TetrisBoard.tsx     # 10x20 matrix renderer, ghost piece & gestures
│   │   ├── HoldQueue.tsx       # Hold piece preview frame
│   │   ├── NextQueue.tsx       # Upcoming 4-piece queue preview
│   │   ├── GameStats.tsx       # HUD score, lines, level & timer
│   │   ├── TouchControls.tsx   # Thumb-zone virtual arcade controller
│   │   ├── PixelAvatar.tsx     # Crisp SVG 10x10 retro pixel avatar renderer
│   │   ├── ProfileModal.tsx    # Player profile, presets, AI generator & pixel canvas
│   │   ├── LeaderboardModal.tsx# High score leaderboards with JSON backup
│   │   ├── GameOverModal.tsx   # Results modal with name input & confetti
│   │   ├── SettingsModal.tsx   # Themes, DAS/ARR, audio & AI voice controls
│   │   ├── HowToPlayModal.tsx  # Rules, scoring & trademark notice
│   │   └── InstallAppModal.tsx # PWA install instructions & Capacitor CLI guide
│   ├── hooks/
│   │   └── usePWAInstall.ts    # beforeinstallprompt & standalone detection
│   ├── types/
│   │   └── tetris.ts           # Types, matrices, and settings definitions
│   ├── utils/
│   │   ├── avatars.ts          # Pixel art presets, grid encoder & profile storage
│   │   ├── tetrisLogic.ts      # SRS kick tables, 7-bag, collisions & scoring
│   │   ├── soundEngine.ts      # Procedural Web Audio synthesizer & chiptune
│   │   ├── leaderboard.ts      # LocalStorage high-score manager
│   │   └── themes.ts           # 5 visual color schemes & block geometries
│   ├── App.tsx                 # Main application controller & game loop
│   ├── index.css               # Tailwind CSS imports & animations
│   └── main.tsx                # React DOM entry point
├── server.ts                   # Express server with Gemini AI TTS voice endpoints
├── vite.config.ts              # Vite configuration & VitePWA service worker setup
├── package.json                # Project dependencies & scripts
└── tsconfig.json               # TypeScript compiler configuration
```

---

## 🚀 Development & Build

### Prerequisites
- Node.js 18+ (tested on Node.js 22 LTS)
- npm or yarn

### Available Scripts

```bash
# Start development server with Express backend & Vite middleware
npm run dev

# Compile TypeScript and bundle production web assets
npm run build

# Run TypeScript type verification
npm run lint

# Start production server
npm start
```

---

## 🌐 Web Portal & CrazyGames Submission Metadata

| Field | Value |
| :--- | :--- |
| **Official Game Title** | **Blocato Arcade** |
| **CrazyGames Submission Title** | **Blocato Arcade** |
| **PWA Display Name / Short Name** | **Blocato Arcade** |
| **Genre** | Puzzle / Arcade / Block-Stacking |
| **Modes** | Marathon, Sprint 40L, Ultra 2M, Zen |
| **Audio** | Original procedural Web Audio chiptune (*Arcade Pulse*) & SFX |
| **Platforms** | Web (Desktop & Mobile), PWA (Offline-First), Android / iOS (Capacitor) |

---

## ⚖️ Intellectual Property Notice

**Blocato Arcade** is an original title by Gunjan Bhatjiwale. All rights reserved.

- The name **Blocato Arcade**, distinctive audio programming, visual layout, and branding assets are legally protected.
- Any unauthorized commercial distribution, cloning, public hosting under identical branding, or unauthorized submission to app marketplaces (Google Play, Apple App Store, etc.) is strictly prohibited and subject to legal enforcement under international intellectual property and DMCA laws.
- For licensing, distribution inquiries, or commercial use, contact the rights holder.
