<div align="center">

<img src="public/icon-512.png" alt="VEENA" width="96" />

# VEENA

Music player and multi-device LAN room sync for Android and desktop web, built around the **Flare Acoustic Engine**.

[![Download APK](https://img.shields.io/badge/Android%20APK-v1.0.0%20(3.7%20MB)-FA2D48?style=flat-square)](https://github.com/Mithilesh7723/Veena/releases/latest)
[![Download Site](https://img.shields.io/badge/Download%20Page-GitHub%20Pages-18181B?style=flat-square)](https://mithilesh7723.github.io/Veena/)
[![Privacy](https://img.shields.io/badge/Privacy-Zero%20Telemetry-10B981?style=flat-square)](PRIVACY.md)

</div>

---

## Download (Android)

Grab the signed release APK from **[GitHub Releases](https://github.com/Mithilesh7723/Veena/releases/latest)** or the **[download page](https://mithilesh7723.github.io/Veena/)**.

- Minimum Android: **6.0 (API 23)**, targets **API 35**
- Signed with **v1 + v2 + v3** schemes (`RSA-4096 / SHA384withRSA`)
- Certificate SHA-256: `1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe` ([how to verify](SECURITY.md))
- Works with **[Obtainium](https://obtainium.imranr.dev/)** using `https://github.com/Mithilesh7723/Veena` for automatic release updates.

---

## How VEENA Works: Flare Acoustic Engine

Almost everything in VEENA runs through one shared audio core (**Flare Acoustic Engine**) rather than isolated audio/sync hacks:

```
Stream / Local File (127.0.0.1:8767)
  └── AudioEngine (Web Audio DSP + Android HAL telemetry)
        ├── 6-Band EQ (32 Hz, 64 Hz, 250 Hz, 1 kHz, 4 kHz, 16 kHz)
        ├── Bass Boost + & Spatial Width
        ├── Peak Limiter (-1 dBFS brickwall protection)
        └── DelayNode V-Lock Buffer (500 ms headroom in Party Mode)
              ├── V-Clock  -> Kalman-filtered LAN/Hotspot clock sync
              ├── V-Phase  -> Drift PLL (12 ms deadband, rate slew, seek > 280 ms)
              └── V-Lock   -> Per-device speaker / wired DAC / Bluetooth offset
```

Because **EQ, Bass Boost, Spatial, Limiting, and Sync all live in the same DSP chain**:
- Turning EQ up won't clip on peak transients (`-1 dBFS` limiter catches cumulative gain).
- In **Party Mode**, every phone keeps its own `DelayNode` trim. Sliding your phone's `+/-` latency offset adjusts only *your* speaker or Bluetooth delay at sample resolution—it never seeks the track or sends a ripple that throws the rest of the party out of sync.
- Track starts wait on a pre-buffered barrier (`readyState >= 3`) so everyone drops on the same beat instead of chasing each other mid-buffer.

---

## Features

- **DSP & Quality**: 6-band EQ with presets, Bass Boost +, Spatial control, `-1 dBFS` limiter, and quality tiers from Data Saver up to Studio 24-bit modes.
- **Party Mode (Veena Sync)**: Host a room over Wi-Fi or hotspot, let friends join via QR scan or 6-digit PIN, toggle Host-only vs DJ Democracy queue control, and track live RTT/offset per device.
- **Music Sources & Local Vault**: Parallel catalog search, offline track caching in browser/app sandbox, and **On This Device** scanning for local FLAC, WAV, AAC, and MP3 files (`LocalMediaServer` bound strictly to `127.0.0.1:8767`).
- **Android Native Extras**: Background media notification controls, lockscreen metadata, 4×2 & 2×2 homescreen widgets, StandBy landscape clock dock, and local JSON library backup/restore.

<details>
<summary>Screenshots</summary>

| Player | Flare Equalizer | Party Sync | Homescreen Widget |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/fullscreen-player.png" width="180" alt="Player" /> | <img src="docs/screenshots/graphic-equalizer.png" width="180" alt="Equalizer" /> | <img src="docs/screenshots/veena-sync.png" width="180" alt="Veena Sync" /> | <img src="docs/screenshots/homescreen-widget.png" width="240" alt="Widget" /> |

</details>

---

## Build Locally

### Web / Desktop PWA
```bash
npm install
npm run dev       # local dev server
npm run build     # production web bundle -> dist/
```

### Signed Android Release APK
1. Copy `android/keystore.properties.example` to `android/keystore.properties` and point it to your `.jks` keystore (or pass `VEENA_STORE_FILE`, `VEENA_STORE_PASSWORD`, `VEENA_KEY_ALIAS`, `VEENA_KEY_PASSWORD` via environment variables).
2. Run:
   ```bash
   npm run build:apk
   ```
3. Signed output: `android/app/build/outputs/apk/release/app-release.apk` (R8-minified, v1/v2/v3 signed).

---

## Docs & Legal

- [Privacy Policy & Permissions](PRIVACY.md) ([web page](https://mithilesh7723.github.io/Veena/privacy.html))
- [APK Verification & Security](SECURITY.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Flare Acoustic Engine White Paper](docs/FLARE_ACOUSTIC_ENGINE_WHITE_PAPER.md)
- [Veena Sync Protocol Spec](docs/VEENA_SYNC_SPECIFICATION.md)

**Horizon Flare India** · Copyright © 2026 · `support@horizonflare.in`  
VEENA does not host or own third-party media streams; all external audio and artwork belong to their respective rights holders and playback is strictly for personal use.
