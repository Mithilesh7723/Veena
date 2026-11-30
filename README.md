# VEENA // Ultra-Luxury Hi-Res Music Streaming & Sync Platform

> *“Ancient strings. Infinite sound.”*

[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Android%20(Capacitor)-emerald.svg)](#)
[![Audio Engine](https://img.shields.io/badge/Audio%20Engine-Flare%20Acoustic%20Engine™%2032--bit-blue.svg)](#)
[![Sync Protocol](https://img.shields.io/badge/Sync%20Protocol-Veena%20Sync%20v2.4%20(Sub--20ms)-purple.svg)](#)
[![Design System](https://img.shields.io/badge/Design-VisionOS%20Liquid%20Glass-black.svg)](#)

VEENA is an ultra-modern, luxury minimalist music streaming and multi-device acoustic synchronization platform built with **React 18, TypeScript, Tailwind CSS, shadcn UI, and Capacitor Android**. It fuses the infinite catalog of streaming media with studio-grade 24-bit Hi-Res Lossless audio (up to 192 kHz), sub-20ms distributed LAN party synchronization, an interactive **3D Disc Cascade Carousel Vinyl Vault**, and the intelligent **StandBy Orbit Dock**.

---

## 📑 Technical Documentation Suite

For comprehensive mathematical formulations, system diagrams, and network protocol specifications, explore the authoritative documentation suite in `/docs`:

- 📜 [**Flare Acoustic Engine™ Technical White Paper**](file:///home/getepay/Desktop/Skibidi/docs/FLARE_ACOUSTIC_ENGINE_WHITE_PAPER.md): Complete mathematical and architectural reference covering the 32-bit floating-point DSP, 10-band biquad equalizer, V-Clock 1D Kalman filter, V-Phase anti-hunting slew rate governor, and physical hardware latency benchmarks.
- 🏗️ [**System Architecture & Engineering Blueprint**](file:///home/getepay/Desktop/Skibidi/docs/ARCHITECTURE.md): Full end-to-end topology covering the dual-plane signaling architecture, native Android bridge plugins (`PartyServer.java`, `MediaNotificationPlugin.java`), IndexedDB offline vault, and StandBy Orbit dock.
- 📡 [**Veena Sync Protocol (VSP v2.4) RFC Specification**](file:///home/getepay/Desktop/Skibidi/docs/VEENA_SYNC_SPECIFICATION.md): RFC-style network protocol specification covering UDP zero-config discovery, WebSocket JSON-RPC framing, NTP 4-timestamp exchange matrices, and HTTP 206 byte-range peer audio streaming.

---

## ⚡ Core Innovations & Features

### 1. Flare Acoustic Engine™ (32-Bit Studio DSP)
- **High-Precision Audio Pipeline**: Processes audio through a 32-bit floating-point Web Audio API pipeline with an interactive **10-Band Biquad Parametric Equalizer** (32Hz to 16kHz) and a zero-distortion lookahead peak limiter.
- **Audiophile Quality Selector**:
  - **Data Saver**: 96 kbps Opus/AAC
  - **Balanced**: 160 kbps AAC
  - **Hi-Fi**: 320 kbps Studio AAC/MP3
  - **Studio Master Lossless**: 24-bit uncompressed FLAC supporting **48 kHz, 96 kHz, and 192 kHz** DAC sample rates with real-time status badging.
- **Audio-Reactive Visualizers**: Dynamic canvas-rendered visualizer engine offering Waveform Oscilloscope, Fast-Fourier Transform (FFT) Frequency Spectrum, and fluid Aura Orb modes.

### 2. Veena Sync (Multi-Device Acoustic Phase Lock)
- **V-Clock Matrix**: 4-timestamp NTP ping-pong clock discipline smoothed by a 1D recursive Kalman filter, achieving sub-millisecond clock tracking over Wi-Fi and Hotspots.
- **V-Phase Anti-Hunting**: Enforces phase alignment via a continuous $\pm 0.05\%$ micro-slew rate governor with a $\pm 2.0\text{ms}$ hysteresis deadband and a 3000ms hard-seek cooldown to eliminate pitch wobble and flutter.
- **V-Lock Latency Calibration**: Dynamic hardware profile detection (Built-in Speaker: 0ms, USB-C DAC: +10ms, aptX Adaptive: +60ms, Standard Bluetooth A2DP: +150ms) with intuitive user micro-nudge controls ($-25\text{ms}$ to $+25\text{ms}$).
- **V-Control Dual Governance**: Switch seamlessly between unilateral host management (**Party Broadcaster**) and peer-authorized collective control (**DJ Democracy**).
- **Offline HTTP 206 Peer Streamer**: Local devices can stream cached or offline tracks directly from the host over peer-to-peer Wi-Fi Hotspot without external internet access.

### 3. StandBy Orbit Dock
- **Intelligent Landscape Experience**: Automatically activates when the device is placed in horizontal orientation on a desk or bedside dock.
- **Dynamic Modular View**: Displays a large-format typography clock, an animated spinning vinyl turntable with interactive scratch/spin physics, live acoustic waveforms, and full playback controls.
- **Orientation Lock Guard**: Built-in lock mechanism prevents accidental landscape re-triggering when dismissed by the user.

### 4. VisionOS Liquid Glass UI & Vinyl Vault
- **Obsidian Frosted Glass Aesthetics**: Multi-layered glass surfaces styled with `backdrop-blur-3xl`, specular light borders, and dynamic album-art reactive ambient mesh lighting.
- **3D Disc Cascade Carousel (Vinyl Vault)**: Physical-style interactive record showcase located in `@/components/ui/disc-cascade-carousel.tsx`. Selecting any vinyl disc immediately cues the record into the audio engine, spins the vinyl in real time, and adapts the ambient glow.
- **Audiophile Persona Radar**: Dynamic taste vector calculations (Energy, Acoustics, Tempo, Valence, Groove, Variety) rendered on an SVG radar chart with auto-generating smart stations (*Daily Discovery*, *Midnight Flow*, *Kinetic Drive*, *Acoustic Master*).

---

## 🗂️ Project Directory Structure

```
Skibidi/
├── android/                         # Native Android Studio Project (Capacitor)
│   ├── app/src/main/java/com/veena/music/
│   │   ├── MainActivity.java        # Core Activity with full-screen edge-to-edge
│   │   ├── MediaNotificationPlugin.java # Foreground media notification & lock screen controls
│   │   └── PartyServer.java         # Embedded Android WebSocket & HTTP 206 server
│   └── app/src/main/res/            # Android icons, XML configs, drawables
├── docs/                            # Authoritative Technical Documentation Suite
│   ├── ARCHITECTURE.md              # System Architecture & Engineering Blueprint
│   ├── FLARE_ACOUSTIC_ENGINE_WHITE_PAPER.md # Flare DSP & Veena Sync White Paper
│   └── VEENA_SYNC_SPECIFICATION.md  # RFC-VSP-2401 Network Protocol Specification
├── server/                          # Standalone Node.js LAN Party Server
│   └── partyServer.js               # Node.js WebSocket & HTTP streaming hub
├── src/
│   ├── components/
│   │   ├── ui/                      # Atomic UI Primitives (shadcn/radix standard)
│   │   │   ├── disc-cascade-carousel.tsx # 3D Vinyl Carousel Component
│   │   │   ├── button.tsx           # Luxury Glass Button
│   │   │   ├── slider.tsx           # Smooth Touch Slider
│   │   │   └── ...
│   │   ├── DockMode.tsx             # StandBy Orbit Landscape Dock
│   │   ├── FullscreenPlayer.tsx     # Immersive Player with Rotating Vinyl & Lyrics
│   │   ├── PartyModeModal.tsx       # Veena Sync LAN Party Hub & V-Lock Calibration
│   │   ├── PlayerDock.tsx           # VisionOS Floating Bottom Player Dock
│   │   ├── ProfileModal.tsx         # User Profile & Flare Acoustic Engine Info
│   │   ├── QualitySelectorModal.tsx # 4-Tier Audiophile Quality & DAC Selector
│   │   ├── VinylVault.tsx           # 3D Record Showcase Browser
│   │   └── ...
│   ├── services/
│   │   ├── audioEngine.ts           # Web Audio API 32-bit DSP & 10-Band EQ
│   │   ├── musicApi.ts              # Multi-Source Streaming & Metadata Resolver
│   │   ├── offlineStorage.ts        # IndexedDB Audio Blob Storage Engine
│   │   └── partySync.ts             # V-Clock & V-Phase Synchronization Engine
│   ├── App.tsx                      # Root Application Controller & Global State
│   └── main.tsx                     # Entry Point & DOM Hydration
├── capacitor.config.ts              # Capacitor Bridge Configuration
├── tailwind.config.js               # Tailwind CSS Theme & Animation Definitions
└── package.json                     # Dependencies & Execution Scripts
```

---

## 🚀 Getting Started

### Prerequisites
- Node.js 18+ and npm
- Android Studio / Android SDK (for physical device and emulator deployment)
- USB debugging enabled on physical target device (e.g. POCO X5 Pro 5G)

### 1. Local Web Development
```bash
# Install dependencies
npm install

# Start Vite development server (accessible over LAN)
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 2. Standalone Node.js LAN Party Hub (Optional)
While Android devices can run the embedded `PartyServer.java` server directly on hotspot, a standalone server can be launched for desktop environments:
```bash
npm run server
```

### 3. Production Web Build
```bash
npm run build
```

### 4. Build and Deploy to Android Device
```bash
# Sync web dist assets with native Android wrapper
npx cap sync android

# Compile and assemble Android Debug APK
cd android && ./gradlew assembleDebug

# Install directly to connected device over ADB
adb install -r app/build/outputs/apk/debug/app-debug.apk

# Launch app directly on device
adb shell am start -n com.veena.music/.MainActivity
```

---

## 🔒 Security & Privacy

VEENA adheres to strict client-side data sovereignty:
- **Zero Tracker Ingestion**: No external analytical telemetry or behavioral trackers.
- **Local Audio Caching**: Audio tracks saved for offline listening reside strictly in the device's secure browser sandbox (`IndexedDB`).
- **Encrypted Sign-In & Backup**: Cloud backups leverage user-authorized Google Drive AppData spaces without third-party intermediary servers.

---

## 📄 License

Proprietary & Confidential. Copyright © 2026 VEENA Audio Technologies. All rights reserved.  
Flare Acoustic Engine™ and Veena Sync™ are trademarks of VEENA Audio Technologies.
