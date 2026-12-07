# VEENA Privacy Policy & Terms

**Publisher:** Horizon Flare India  
**Updated:** December 7, 2026  
**Contact:** `support@horizonflare.in`

---

## What stays on your phone

VEENA has no user accounts, no login wall, no ad SDKs, and no analytics trackers.

Listening history, favorites, custom playlists, offline cached tracks, and Flare Acoustic Engine EQ settings are stored locally inside the app sandbox (`IndexedDB` / `localStorage`) and deleted if you clear app storage or uninstall. Manual JSON backups exported from Profile stay wherever you choose to save them.

---

## Android permissions and why they exist

| Permission | Reason |
| :--- | :--- |
| `CAMERA` | Used only when you open the Party Mode QR scanner to join a room. Frames are read locally and discarded. |
| `READ_MEDIA_AUDIO` / `READ_EXTERNAL_STORAGE` | Scans audio files stored on your phone for **On This Device**. |
| `INTERNET`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE` | Streams remote audio/lyrics and runs LAN Party Mode (`0.0.0.0:8765`) when you host or join a room. Personal local audio always stays on `127.0.0.1:8767`. |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS` | Keeps audio playing in the background with lockscreen controls and homescreen widget updates. |
| `MODIFY_AUDIO_SETTINGS`, `WAKE_LOCK`, `VIBRATE` | Connects to native Android hardware audio effects, avoids clock stalls during Party Sync, and triggers battery-aware haptics. |

All Flare Acoustic Engine DSP (EQ, Bass Boost +, Spatial width, limiter, and `DelayNode` latency trim) runs locally on-device. VEENA never opens the microphone.

---

## Third-party audio & copyright notice

VEENA does not host, upload, store, or claim ownership over any music, albums, lyrics, or artwork accessed from external services. All tracks and artwork belong to their respective artists, labels, and copyright owners.

VEENA acts solely as a client playback interface for personal, non-commercial listening. End users are solely responsible for complying with local copyright laws and third-party terms when playing external streams.

---

## Ownership & contact

VEENA and Flare Acoustic Engine™ are proprietary software owned by **Horizon Flare India** (Copyright © 2026, governed by the laws of India).  
Legal or takedown inquiries: **`support@horizonflare.in`**.
