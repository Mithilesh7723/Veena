# 🏛️ VEENA: System Architecture & Engineering Blueprint

**Project Name**: VEENA (Aetheria Music)  
**Company / Studio**: Horizon Flare India  
**Core Technologies**: React 18, TypeScript, Tailwind CSS, Vite, Capacitor, Web Audio API, Java/Android SDK  
**Architecture Classification**: Hybrid Native-Web Audiophile Engine  

---

## 1. High-Level Architectural Topology

VEENA is structured as a **Dual-Plane Hybrid Architecture**:
1. **High-Precision Signaling Plane**: Encapsulates room discovery, session arbitration, and Kalman-filtered NTP clock synchronization via RFC 6455 WebSockets and UDP broadcast beacons.
2. **Low-Latency Streaming Plane**: Manages 32-bit floating-point Web Audio DSP decoding, 10-band parametric equalization, offline IndexedDB blob retrieval, and HTTP 206 partial-content peer audio streaming.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        VEENA Client Application                        │
│                                                                        │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │                   VisionOS Liquid Glass UI                     │   │
│   │  (Listen Now · Search · Library · Fullscreen · StandBy Dock)   │   │
│   └───────────────────────────────┬────────────────────────────────┘   │
│                                   │                                    │
│   ┌───────────────────────────────┴────────────────────────────────┐   │
│   │                  State Management & Orchestrator               │   │
│   │               (PlayerState · Queue · PersonaRadar)             │   │
│   └───────────────┬────────────────────────────────┬───────────────┘   │
│                   │                                │                   │
│                   ▼                                ▼                   │
│   ┌───────────────────────────────┐┌───────────────────────────────┐   │
│   │      Flare Acoustic Engine    ││        Veena Sync (VSP)       │   │
│   │ 32-Bit DSP · 10-Band EQ · AGC ││ V-Clock · V-Phase · V-Lock   │   │
│   └───────────────┬───────────────┘└───────────────┬───────────────┘   │
└───────────────────┼────────────────────────────────┼───────────────────┘
                    │                                │
    ┌───────────────┴────────────────────────────────┴───────────────┐
    │                Capacitor Native Android Bridge                 │
    └───────────────┬────────────────────────────────┬───────────────┘
                    │                                │
                    ▼                                ▼
    ┌───────────────────────────────┐┌───────────────────────────────┐
    │     Native Media Service      ││     Embedded PartyServer      │
    │ Foreground Notification · Lock││ HTTP 206 Partial Content · WS │
    │ Route Detection · Screen Rot  ││ UDP Beacon Discovery Hub      │
    └───────────────────────────────┘└───────────────────────────────┘
```

---

## 2. Directory Structure & Codebase Map

```
Skibidi/
├── android/                             # Native Android Studio Project
│   └── app/src/main/java/com/veena/music/
│       ├── MainActivity.java            # Capacitor Android Entry point
│       ├── MediaNotificationPlugin.java # Foreground service, audio routes, screen orientation
│       └── PartyServer.java             # Zero-config embedded HTTP 206 + WebSocket LAN server
├── docs/                                # Technical Documentation & White Papers
│   ├── ARCHITECTURE.md                  # This file
│   ├── FLARE_ACOUSTIC_ENGINE_WHITE_PAPER.md # 32-bit DSP & V-Clock/V-Phase/V-Lock white paper
│   └── VEENA_SYNC_SPECIFICATION.md      # RFC-style protocol specification
├── src/
│   ├── components/                      # Modular UI Views & Modal Controllers
│   │   ├── ui/                          # Atomic shadcn & VisionOS design primitives
│   │   │   ├── disc-cascade-carousel.tsx # 3D Vinyl record carousel
│   │   │   ├── MusicalWaves.tsx         # Real-time audio waveform animation
│   │   │   ├── CachedImage.tsx          # Resilient caching image loader
│   │   │   └── TopToastPortal.tsx       # Dynamic Island top pill notifications
│   │   ├── FullscreenPlayer.tsx         # Vinyl spinning now-playing modal with lyrics
│   │   ├── PlayerDock.tsx               # Apple Music floating glass mini-player
│   │   ├── StandByOrbitClock.tsx        # Horizon landscape dock with orbital clock & visualizer
│   │   ├── QueueDrawer.tsx              # Reorderable queue, local track likes & now playing card
│   │   ├── PartyModeModal.tsx           # Veena Sync control panel, QR generator, V-Lock card
│   │   ├── EqualizerModal.tsx           # 10-band Flare EQ with audiophile presets
│   │   ├── PlaylistView.tsx             # Playlists, Liked Songs, Downloads & Local device music
│   │   └── SearchExplore.tsx            # Multi-engine search & discovery
│   ├── services/                        # Business Logic, DSP & Core Services
│   │   ├── audioEngine.ts               # Web Audio API engine, Biquad filter bank, Gain limiter
│   │   ├── vClock.ts                    # 1D Kalman monotonic distributed clock matrix
│   │   ├── vPhase.ts                    # Anti-hunting deadband resampler (zero-repeat guard)
│   │   ├── vLock.ts                     # Hardware route latency calibrator & manual fine-tuning
│   │   ├── partySync.ts                 # VSP protocol client & arbitration manager
│   │   ├── mediaNotification.ts         # Native Capacitor bridge wrapper
│   │   ├── localMusicService.ts         # Android MediaStore local audio scanner & extractor
│   │   ├── offlineStorage.ts            # IndexedDB sandboxed storage for playlists & liked songs
│   │   ├── musicApi.ts                  # Multi-source streaming resolver
│   │   └── haptics.ts                   # Luxury vibration & haptic tick orchestrator
│   ├── types/
│   │   └── music.ts                     # TypeScript interfaces, Track, Album, PartyRoom, AudioQuality
│   ├── App.tsx                          # Root orchestration component
│   └── main.tsx                         # React 18 DOM mount point
```

---

## 3. Core Subsystems

### 3.1 Flare Acoustic Engine™ (DSP Pipeline)
- **Engine File**: [`src/services/audioEngine.ts`](file:///home/getepay/Desktop/Skibidi/src/services/audioEngine.ts)
- **Architecture**:
  1. **AudioContext Creation**: Initializes on first user interaction with $44.1\text{ kHz}$ to $192\text{ kHz}$ dynamic range.
  2. **10-Band Biquad Filter Bank**:
     - Frequencies: $32\text{ Hz}$, $64\text{ Hz}$, $125\text{ Hz}$, $250\text{ Hz}$, $500\text{ Hz}$, $1\text{ kHz}$, $2\text{ kHz}$, $4\text{ kHz}$, $8\text{ kHz}$, $16\text{ kHz}$.
     - Presets: `Flat`, `Bass Boost`, `Acoustic`, `Vocal`, `Electronic`, `Rock`, `Jazz`, `Custom`.
  3. **Master Soft-Knee Limiter**: `DynamicsCompressorNode` (Threshold: $-0.5\text{ dBFS}$, Knee: $12\text{ dB}$, Ratio: $12:1$) guarantees zero digital clipping during aggregate EQ boosts.
  4. **Analyser FFT**: 2048-point Fast Fourier Transform extracting live frequency spectrum and time-domain waveforms for visualizers.

### 3.2 Veena Sync System (VSP)
- **V-Clock** ([`src/services/vClock.ts`](file:///home/getepay/Desktop/Skibidi/src/services/vClock.ts)):
  - Monotonic epoch translation anchored to `performance.now()`.
  - 1D Kalman filter tracking phase error and frequency skew (ppm).
  - Rapid 10-ping micro-burst convergence on connection.
- **V-Phase** ([`src/services/vPhase.ts`](file:///home/getepay/Desktop/Skibidi/src/services/vPhase.ts)):
  - Psychoacoustic deadband hysteresis ($\pm 2.0\text{ms}$) where zero correction is applied.
  - Bounded fractional slew rate adjustment ($\pm 0.05\%$) to eliminate word repetitions.
  - 3000ms hard-seek cooldown lock barrier.
- **V-Lock** ([`src/services/vLock.ts`](file:///home/getepay/Desktop/Skibidi/src/services/vLock.ts)):
  - Hardware route latency compensation (Speaker: $0\text{ms}$, Bluetooth A2DP: $135\text{ms}$, aptX/LE: $60\text{ms}$, Wired: $5\text{ms}$, USB DAC: $8\text{ms}$).
  - Interactive $\pm 200\text{ms}$ manual offset fine-tuning slider with quick micro-nudge buttons (`-25ms`, `-5ms`, `0ms`, `+5ms`, `+25ms`).

### 3.3 Storage & Persistence Architecture
- **Offline Storage** ([`src/services/offlineStorage.ts`](file:///home/getepay/Desktop/Skibidi/src/services/offlineStorage.ts)):
  - Built on browser IndexedDB (`veena_offline_db`, version 2).
  - Object Stores:
    - `audio_blobs`: Stores downloaded 320k/FLAC audio data blobs.
    - `playlists`: Manages user-created playlists and the dedicated "Liked Songs" library.
    - `artwork_cache`: Fast binary caching for album art to avoid network requests when offline.
- **Local Device Music Scanner** ([`src/services/localMusicService.ts`](file:///home/getepay/Desktop/Skibidi/src/services/localMusicService.ts)):
  - Interacts with native `MediaNotificationPlugin` to scan Android `MediaStore.Audio.Media.EXTERNAL_CONTENT_URI`.
  - Extracts track metadata, format badges (MP3, FLAC, WAV, AAC), durations, and embedded album art via `MediaMetadataRetriever` and `ContentResolver.loadThumbnail`.

### 3.4 StandBy Orbit Mode (Landscape Dock)
- **Component**: [`src/components/StandByOrbitClock.tsx`](file:///home/getepay/Desktop/Skibidi/src/components/StandByOrbitClock.tsx)
- Automatically engages when the phone is rotated into landscape orientation while charging or docked (or manually opened via the StandBy button).
- Features:
  - Dual-arc orbital clock (hours on the inner sweep, minutes starting at the left arc entrance).
  - Ambient glowing vinyl record art with smooth rotation.
  - Real-time audio-reactive waveform visualizer.
  - Swipe-down gesture or dismiss button to exit.

---

## 4. Native Android Integration

The native layer bridges Web platform limitations using Capacitor:

### 4.1 Foreground Media Notification Service
- Operates a persistent Android `Service` with `startForeground()`.
- Renders rich lockscreen and notification media controls (`MediaStyle`) with album artwork, title, artist, play/pause, next, previous, and scrub seek bar.
- Maintains audio session state across app lifecycle changes, backgrounding, and phone lock.

### 4.2 Embedded PartyServer (`PartyServer.java`)
- Standalone multi-threaded Java server running directly inside the app process on port `8765`.
- **RFC 6455 WebSocket Server**: Handles connection handshakes, room state distribution, and sub-millisecond NTP ping-pong exchanges.
- **HTTP 206 Partial Content**: Implements byte-range request streaming so guest devices can stream music directly from the host's flash memory over Wi-Fi/Hotspot without internet access.
- **UDP Discovery Beacon**: Listens and replies on port `8766` for zero-configuration LAN party discovery.

---

## 5. Security & Privacy Guarantees

1. **Zero Tracking / Zero Analytics**: VEENA contains zero tracking beacons, telemetry SDKs, or third-party ad networks.
2. **Local DSP**: Equalizer and acoustic filters process audio strictly within local device memory. Microphone permission is never requested or used.
3. **Sandboxed Storage**: Downloaded songs and offline playlists reside entirely within the app's sandboxed storage and are completely wiped when the user clears data.
