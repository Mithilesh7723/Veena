<div align="center">

<img src="public/icon-512.png" alt="VEENA" width="88" />

# VEENA

**Sound beyond the soul.**

[![Download APK](https://img.shields.io/badge/Download-Android%20APK%20v1.0.0-FA2D48?style=flat-square)](https://github.com/Mithilesh7723/Veena/releases/latest)
[![Website](https://img.shields.io/badge/Website-mithilesh7723.github.io%2FVeena-18181B?style=flat-square)](https://mithilesh7723.github.io/Veena/)
[![Privacy](https://img.shields.io/badge/Privacy-Zero%20Telemetry-10B981?style=flat-square)](PRIVACY.md)

[Download](https://mithilesh7723.github.io/Veena/) · [Releases](https://github.com/Mithilesh7723/Veena/releases/latest) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

</div>

---

**VEENA** is a high-fidelity music player and synchronized room listening app for Android and web, powered by the **Flare Acoustic Engine** from **Horizon Flare India**.

---

## Download

Get the signed Android release (`v1.0.0`, 3.7 MB, Android 6.0+) from **[Releases](https://github.com/Mithilesh7723/Veena/releases/latest)** or **[mithilesh7723.github.io/Veena](https://mithilesh7723.github.io/Veena/)**.

- Verify authenticity before installing via our [signing certificate fingerprint](SECURITY.md).
- Track automatic updates in **[Obtainium](https://obtainium.imranr.dev/)** using `https://github.com/Mithilesh7723/Veena`.

---

## Overview

### Flare Acoustic Engine
The intelligence at the center of VEENA—unifying playback, sound shaping, output protection, and multi-device timing in one engine:

- **6-Band Equalizer**: Shape sound across `32 Hz`, `64 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, and `16 kHz` with saved presets and automatic peak protection.
- **Bass Boost + & Spatial Audio**: Dedicated sub-bass punch and stereo width controls calibrated per output route.
- **Playback Quality**: Switch between Data Saver, Balanced, High Fidelity, and Studio Lossless modes.

### Veena Sync
Listen together across phones over Wi-Fi or personal hotspot:

- **Instant Room Join**: Scan a QR code or enter a 6-digit PIN to enter a shared session.
- **Independent Timing Calibration**: Adjust speaker or Bluetooth delay on your own device on the go without affecting anyone else in the room.
- **Flexible Room Control**: Host-locked broadcast or open queue sharing via DJ Democracy.

### Library, Widgets & Design
- **On-Device Audio**: Scan and play local FLAC, WAV, AAC, and MP3 files alongside online search, playlists, and lyrics.
- **Android Integration**: Lockscreen media controls, `4×2` and `2×2` homescreen widgets, and StandBy landscape clock mode.
- **Private by Default**: No accounts, no ads, and no tracking. Export and restore personal library backups anytime.

---

<details>
<summary>Screenshots</summary>

<br />

<div align="center">
<table>
  <tr>
    <td align="center"><img src="docs/screenshots/fullscreen-player.png" width="180" alt="Now Playing" /><br /><sub>Now Playing</sub></td>
    <td align="center"><img src="docs/screenshots/graphic-equalizer.png" width="180" alt="Flare Equalizer" /><br /><sub>Flare Equalizer</sub></td>
    <td align="center"><img src="docs/screenshots/veena-sync.png" width="180" alt="Veena Sync" /><br /><sub>Veena Sync</sub></td>
    <td align="center"><img src="docs/screenshots/homescreen-widget.png" width="240" alt="Android Widget" /><br /><sub>Homescreen Widget</sub></td>
  </tr>
</table>
</div>

</details>

---

## Development

```bash
# Web app
npm install
npm run dev
npm run build

# Signed Android release APK
cp android/keystore.properties.example android/keystore.properties
npm run build:apk
```

---

## Policies & Legal

- [Privacy Policy](PRIVACY.md) ([Web](https://mithilesh7723.github.io/Veena/privacy.html))
- [Security & APK Verification](SECURITY.md)

**Horizon Flare India** · Copyright © 2026 · `support@horizonflare.in`  
VEENA is proprietary software and does not host or own third-party media. All audio and artwork remain the property of their respective rights holders.
