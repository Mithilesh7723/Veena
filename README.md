<div align="center">

<img src="public/icon-512.png" alt="VEENA App Icon" width="110" />

# VEENA

### *Sound beyond the soul.*

**Crafted by Horizon Flare India**

[![Download APK](https://img.shields.io/badge/Download-Android%20APK%20v1.0.0-FA2D48?style=for-the-badge&logo=android&logoColor=white)](https://github.com/Mithilesh7723/Veena/releases/latest)
[![Audio Engine](https://img.shields.io/badge/Audio-Flare%20Acoustic%20Engine%E2%84%A2-111115?style=for-the-badge)](#flare-acoustic-engine)
[![Playback](https://img.shields.io/badge/Resolution-24--bit%20%2F%20192%20kHz%20Lossless-D4AF37?style=for-the-badge)](#flare-acoustic-engine)
[![Privacy](https://img.shields.io/badge/Privacy-Zero%20Telemetry-10B981?style=for-the-badge)](PRIVACY.md)

**[Download Page](https://mithilesh7723.github.io/Veena/) · [GitHub Releases](https://github.com/Mithilesh7723/Veena/releases/latest) · [Privacy Policy](PRIVACY.md) · [APK Security & Verification](SECURITY.md)**

</div>

---

**VEENA** is a high-fidelity music player, local audio vault, and multi-device synchronized listening experience engineered by **Horizon Flare India**. Built around tactile acoustic instrumentation and zero-distraction obsidian glass surfaces, VEENA brings studio-grade sound shaping, effortless offline library management, and live room synchronization into one unified app across Android and desktop web.

---

## Download & Installation (Android)

1. Download the signed release APK (`Veena-v1.0.0-release.apk` / `app-release.apk`, ~3.7 MB, Android 6.0+ / API 23–35) from **[GitHub Releases](https://github.com/Mithilesh7723/Veena/releases/latest)** or the **[Download Page](https://mithilesh7723.github.io/Veena/)**.
2. *(Optional, recommended)* Verify the **v1/v2/v3 APK signature** matches our official `4,096-bit RSA` release certificate (`1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe`) — see [SECURITY.md](SECURITY.md).
3. Tap the downloaded APK on Android and allow installation from your browser/file manager when prompted. Future signed releases upgrade seamlessly in place without losing playlists or equalizer presets.
4. *(Tip)* You can track automatic APK updates in **[Obtainium](https://obtainium.imranr.dev/)** by adding `https://github.com/Mithilesh7723/Veena`.

---

## Visual Showcase

<div align="center">
<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/fullscreen-player.png" alt="Fullscreen Now Playing" width="230" /><br />
      <strong>Fullscreen Player</strong><br />
      <sub>3D Vinyl flip, lossless badge &amp; switchable timelines</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/graphic-equalizer.png" alt="Flare Acoustic Engine Equalizer" width="230" /><br />
      <strong>Flare Acoustic Engine™</strong><br />
      <sub>6-band EQ, Bass Boost + &amp; Spatial stage</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/veena-sync.png" alt="Veena Sync Room" width="230" /><br />
      <strong>Veena Sync</strong><br />
      <sub>Instant QR &amp; PIN multi-device room sync</sub>
    </td>
  </tr>
</table>

<br />

<img src="docs/screenshots/homescreen-widget.png" alt="VEENA Obsidian Glass Homescreen Widget" width="440" /><br />
<strong>Obsidian Glass Homescreen Widget</strong><br />
<sub>Half-art, emerging vinyl disc, live track progress &amp; instant playback controls</sub>
</div>

---

## Key Capabilities

### Flare Acoustic Engine™
- **6-Band Parametric Equalizer**: Tune across **32 Hz, 64 Hz, 250 Hz, 1 kHz, 4 kHz, and 16 kHz** with persistent vertical faders, an animated live frequency-response curve, dynamic `-1 dBFS` peak limiter, and curated acoustic presets (*Flat, Bass Booster, Vocal, Electronic, Rock, Acoustic, Jazz*).
- **Bass Boost + & Spatial Soundstage**: Dedicated rotary dials backed by native Android hardware audio effect routing.
- **Audio Quality Control**: Switch seamlessly between **Data Saver**, **Balanced**, **High Fidelity**, and **Studio Lossless (24-bit / 48 kHz, 96 kHz, 192 kHz)** modes.

### Veena Sync
- **Shared Listening Rooms**: Host or join synchronized listening sessions across phones, tablets, and computers over Wi-Fi or Personal Hotspot.
- **Authoritative Room Clock & Barrier Launch**: Two-phase pre-buffered barrier waits for active decoding before launching playback with generation-stamped sync recovery.
- **Device-Independent DelayNode V-Lock**: Adjust per-device audio offset (`+/-` ms) on the go using a dedicated `500 ms` Web Audio `DelayNode` buffer—compensating phone speaker or Bluetooth latency locally without disturbing other listeners.
- **Instant Entry & DJ Democracy**: Connect via camera QR scan or 6-digit PIN, and toggle cleanly between Host-only broadcast and shared guest playback control.

### Immersive Playback & Offline Vault
- **Parallel Dual-API Search**: Unified search across JioSaavn, InnerTube, and curated lossless/radio sources with duplicate suppression and smart artist/album autocomplete.
- **On This Device Scanner**: Discover and play local FLAC, WAV, AAC, and MP3 tracks through a strict loopback-isolated media server (`127.0.0.1:8767`).
- **3D Turntable, Gestures & StandBy Clock**: Flip artwork to a rotating vinyl disc, swipe mini-player left/right to skip tracks, cycle 4 scrubber timeline styles, or dock horizontally into **StandBy Clock Mode**.
- **Android Homescreen Widgets & Desktop PWA**: Pin 4×2 and 2×2 frosted glass widgets on Android or install VEENA as a standalone Desktop PWA.

---

## Building From Source

### Web & Desktop PWA
```bash
npm install
npm run dev
```

### Production Web Bundle
```bash
npm run build
```

### Signed Android Release APK
1. Create `android/keystore.properties` from [android/keystore.properties.example](android/keystore.properties.example) (or export `VEENA_STORE_FILE`, `VEENA_STORE_PASSWORD`, `VEENA_KEY_ALIAS`, and `VEENA_KEY_PASSWORD`).
2. Build and sign:
```bash
npm run build:apk
```
3. Output lands at `android/app/build/outputs/apk/release/app-release.apk` (minified and resource-shrunk with R8, signed with APK Signature Schemes v1/v2/v3).

---

## Documentation & Policies

* **[Privacy Policy & Permissions](PRIVACY.md)** *(also available for GitHub Pages at `docs/privacy.html`)*
* **[APK Security & Verification](SECURITY.md)**
* **[System Architecture](docs/ARCHITECTURE.md)**
* **[Flare Acoustic Engine™ White Paper](docs/FLARE_ACOUSTIC_ENGINE_WHITE_PAPER.md)**
* **[Veena Sync Protocol Specification](docs/VEENA_SYNC_SPECIFICATION.md)**

---

## Legal Notice

**VEENA** and **Flare Acoustic Engine™** are proprietary software of **Horizon Flare India**.  
Copyright © 2026 Horizon Flare India. All Rights Reserved.

> VEENA does not host, store, upload, distribute, modify, or claim ownership over any third-party music, albums, or artwork. It operates strictly as a client playback interface for **personal, non-commercial use only**. End users assume sole responsibility for copyright compliance.

Governed by the laws of India · **support@horizonflare.in**
