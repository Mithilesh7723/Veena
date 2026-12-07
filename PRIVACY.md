# VEENA — Privacy Policy, Terms & Copyright Notice

**Effective Date:** December 7, 2026  
**Publisher:** Horizon Flare India  
**Contact:** `support@horizonflare.in`

---

## 1. Zero Telemetry & Privacy by Design

**VEENA** is built with strict privacy by design:

- **No Tracking or Ads:** VEENA does not collect telemetry, serve advertisements, deploy analytics SDKs, fingerprint your device, or require account sign-up.
- **On-Device State:** Listening history, liked tracks, playlists, equalizer presets, and audio quality settings are stored exclusively on your local device (`IndexedDB` / `localStorage` inside your OS-isolated app sandbox) and are removed when you uninstall the app or clear app data.
- **Portable User Backups:** Export/import backups in Profile & Settings remain local JSON files controlled solely by you.

---

## 2. Device Permissions & Why They Are Used

VEENA requests only permissions required for explicit playback and Party Mode features:

| Permission | Purpose | Scope |
| :--- | :--- | :--- |
| **`CAMERA`** | Scanning Veena Sync room QR codes to join a friend's listening room. | Activated only when tapping the QR scanner inside Party Mode; images/video never leave your device or get recorded. |
| **`READ_MEDIA_AUDIO`** *(Android 13+)* / **`READ_EXTERNAL_STORAGE`** *(Android ≤ 12)* | Discovering and playing local audio files (FLAC, WAV, AAC, MP3) in **On This Device**. | Read-only local audio scan on your phone. Local files are streamed strictly within `127.0.0.1` loopback for playback (and optionally to peers inside a live LAN Party Mode session hosted by you). |
| **`INTERNET` / `ACCESS_WIFI_STATE` / `CHANGE_WIFI_STATE`** | Streaming remote music catalogs, fetching lyrics/artwork, and hosting or joining **Veena Sync** rooms over your local Wi-Fi / Personal Hotspot. | Party Mode binds only when you actively host/join a room (`0.0.0.0:8765`), while your personal device audio file server binds strictly to loopback (`127.0.0.1:8767`). |
| **`FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` / `POST_NOTIFICATIONS`** | Continuing background audio playback, lockscreen media controls, and home-screen widget updates. | System media controls only; no promotional push notifications. |
| **`MODIFY_AUDIO_SETTINGS` / `WAKE_LOCK` / `VIBRATE`** | Routing to Android hardware DSP equalizer effects, keeping Party Sync playback alive smoothly, and battery-aware tactile haptics. | Local hardware audio pipeline only. |

---

## 3. Flare Acoustic Engine™ Local Processing

Equalizer bands, Bass Boost +, Spatial soundstage processing, dynamic `-1 dBFS` peak limiting, and Veena Sync `DelayNode` latency trim execute **100% locally** on your device via Web Audio DSP and Android `AudioTrack`/`AudioEffect` APIs. VEENA never captures microphone audio.

---

## 4. Zero Content Hosting & Copyright Disclaimer

> **VEENA does not host, store, upload, distribute, modify, or claim ownership over any music, albums, artwork, or third-party streams.**

All audio recordings, album artwork, lyrics, and trademarks remain the exclusive property of their respective artists, labels, and copyright owners. VEENA functions strictly as a client playback interface bridging user-selected local files and publicly accessible third-party sources for **personal, non-commercial use only**.

---

## 5. End-User Responsibility

By using VEENA, you acknowledge that full responsibility for compliance with local, national, and international copyright and terms-of-service rules rests solely with you as the end user.

---

## 6. Software Ownership & Takedown Contact

**VEENA** and the **Flare Acoustic Engine™** brand, UI design, and original source code are proprietary software of **Horizon Flare India**.  
Copyright © 2026 Horizon Flare India. All Rights Reserved.  
Governed by the laws of India. For legal inquiries or notices: **`support@horizonflare.in`**.
