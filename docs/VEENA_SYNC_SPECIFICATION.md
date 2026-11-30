# RFC-VSP-2401: Veena Sync Protocol (VSP) Specification

**Protocol Version**: 2.4.0  
**Status**: Standards Track / Definitive Protocol Reference  
**Subsystem**: Flare Acoustic Engine™ // Distributed Synchronization Plane  
**Transport**: WebSocket (TCP), HTTP 206 (TCP), UDP Multicast/Broadcast  

---

## Table of Contents

1. [Abstract & Terminology](#1-abstract--terminology)
2. [Protocol Architecture](#2-protocol-architecture)
3. [Transport Layer Bindings & Port Allocation](#3-transport-layer-bindings--port-allocation)
4. [Zero-Configuration Peer Discovery](#4-zero-configuration-peer-discovery)
5. [Frame Formats & Message Schemas](#5-frame-formats--message-schemas)
   - 5.1 [Common Envelope Structure](#51-common-envelope-structure)
   - 5.2 [Session Lifecycle Messages](#52-session-lifecycle-messages)
   - 5.3 [Clock Calibration Messages (V-Clock)](#53-clock-calibration-messages-v-clock)
   - 5.4 [Playback Control Messages (V-Control)](#54-playback-control-messages-v-control)
   - 5.5 [Arbitration & Governance Messages](#55-arbitration--governance-messages)
6. [Mathematical Clock Synchronization (V-Clock Engine)](#6-mathematical-clock-synchronization-v-clock-engine)
   - 6.1 [NTP 4-Timestamp Matrix](#61-ntp-4-timestamp-matrix)
   - 6.2 [Kalman Filtering Formulation](#62-kalman-filtering-formulation)
7. [Phase Alignment & Anti-Hunting (V-Phase Engine)](#7-phase-alignment--anti-hunting-v-phase-engine)
   - 7.1 [Phase Error Calculation](#71-phase-error-calculation)
   - 7.2 [Dynamic Speed Slewing Formulation](#72-dynamic-speed-slewing-formulation)
   - 7.3 [State Transition Table](#73-state-transition-table)
8. [Hardware Latency Compensation (V-Lock Engine)](#8-hardware-latency-compensation-v-lock-engine)
9. [Peer Audio Distribution Engine (HTTP 206 Partial Content)](#9-peer-audio-distribution-engine-http-206-partial-content)
10. [Arbitration, Governance & Failure Modes](#10-arbitration-governance--failure-modes)
11. [Formal Security & Encryption Considerations](#11-formal-security--encryption-considerations)

---

## 1. Abstract & Terminology

The **Veena Sync Protocol (VSP)** is a high-precision, low-jitter multi-device audio synchronization protocol engineered for consumer local area networks (Wi-Fi 5/6/6E/7 and Mobile Wi-Fi Hotspots). It establishes sub-millisecond clock synchronization and sub-20-millisecond acoustic phase coherence across heterogeneous client hardware (Android smartphones, tablets, macOS, and Windows PCs).

### Terminology & Definitions

- **Host (Master Coordinator)**: The primary endpoint originating or proxying the audio stream, managing room state, and acting as the NTP stratum-1 clock authority.
- **Guest (Client Endpoint)**: A subscribing endpoint receiving room metadata, synchronizing its local clock to the Host via V-Clock, and rendering audio in phase lock.
- **V-Clock (Virtual Distributed Clock)**: The algorithmic clock discipline engine utilizing 4-timestamp packet exchanges combined with a 1D recursive Kalman filter to eliminate network jitter and clock skew.
- **V-Phase (Phase Alignment & Continuous Slewing Engine)**: The client-side closed-loop resampler that enforces phase coherence through continuous fractional speed slewing ($\pm 0.05\%$) without pitch distortion or acoustic flutter.
- **V-Lock (Hardware Latency Calibration)**: An endpoint-specific compensation offset compensating for Bluetooth A2DP audio buffers, Android AudioTrack DSP pipeline delays, and external DAC latencies.
- **V-Control (Dual-Mode Arbitration)**: The session governance model offering either strict unilateral host control (**Party Broadcaster**) or peer-authorized collective control (**DJ Democracy**).

The key words **"MUST"**, **"MUST NOT"**, **"REQUIRED"**, **"SHALL"**, **"SHALL NOT"**, **"SHOULD"**, **"SHOULD NOT"**, **"RECOMMENDED"**, **"MAY"**, and **"OPTIONAL"** in this document are to be interpreted as described in RFC 2119.

---

## 2. Protocol Architecture

VSP employs a decoupled **Dual-Plane Architecture** separating high-frequency signaling and clock arbitration from bulk audio media transport.

```
+-------------------------------------------------------------------------+
|                              VEENA CLOUD / LAN                          |
+-------------------------------------------------------------------------+
              |                                          |
  [Control / Signaling Plane]                [Media Streaming Plane]
              |                                          |
    WebSocket (TCP 8765)                        HTTP 206 Range (TCP 8765)
    UDP Beacon (UDP 8766)                                |
              v                                          v
+-----------------------------+            +------------------------------+
|     V-Clock Discipline      |            |     Audio Buffer / Cache     |
|   4-Timestamp Round-Trip    |            |   Lossless FLAC / Opus 320k  |
+-----------------------------+            +------------------------------+
              |                                          |
              v                                          v
+-----------------------------+            +------------------------------+
|   V-Phase Anti-Hunting      |----------->|  Flare Acoustic Engine (DSP) |
|   Rate Governor (±0.05%)    |            |   32-bit Biquad EQ + Limiter |
+-----------------------------+            +------------------------------+
              |                                          |
              +-------------------+----------------------+
                                  v
                   +------------------------------+
                   |   V-Lock Latency Profiler    |
                   |   Hardware Delay Correction  |
                   +------------------------------+
                                  |
                                  v
                   [ Physical Audio Transducer ]
```

1. **Signaling Plane (WebSocket / TCP)**: Lightweight JSON-RPC frames for presence, clock calibration, state replication, and playback control commands.
2. **Discovery Plane (UDP Multicast / Broadcast)**: Sub-second zero-configuration host advertisement and peer discovery without cloud rendezvous.
3. **Media Streaming Plane (HTTP / TCP)**: Byte-range chunked delivery of high-bitrate PCM, FLAC, AAC, or Opus streams directly between host and guest nodes.

---

## 3. Transport Layer Bindings & Port Allocation

VSP endpoints SHALL bind to the following standardized port definitions:

| Port | Transport | Purpose | Scope |
| :--- | :--- | :--- | :--- |
| **8765** | TCP | WebSocket Signaling & JSON Control Framing | Local Subnet / Hotspot |
| **8765** | TCP | HTTP 1.1 / 206 Partial Content Audio Streaming | Local Subnet / Hotspot |
| **8766** | UDP | Peer Discovery Beacon (Multicast / Subnet Broadcast) | Subnet Direct |

### Network Interface Priority
On multi-homed Android devices (e.g., simultaneous Cellular LTE and Wi-Fi / Hotspot active), VSP MUST explicitly bind its servers and multicast sockets to the local Wi-Fi or tethering interface (`wlan0`, `ap0`, or `rndis0`).

---

## 4. Zero-Configuration Peer Discovery

To connect devices without requiring users to manually transcribe IPv4 addresses, VSP defines an autonomous UDP discovery protocol.

### 4.1 Discovery Beacon Flow

```
Guest (Unconnected)                             Host (Active Room)
      |                                                 |
      |--- UDP Broadcast [Port 8766] ------------------>|
      |    "VEENA_QUERY:<ROOM_CODE>"                    |
      |                                                 |
      |<-- UDP Unicast / Broadcast [Port 8766] ---------|
      |    "VEENA_REPLY:<ROOM_CODE>:<HOST_IP>:8765:<HOST_NAME>"
      |                                                 |
      |=== Establish WebSocket TCP:8765 ===============>|
      |    Handshake & State Replication                |
```

### 4.2 Packet Formats

#### Query Packet (Guest to Broadcast)
- **Destination**: `255.255.255.255:8766` or Subnet Broadcast (e.g., `192.168.43.255:8766`)
- **Payload Format**: String UTF-8
```text
VEENA_QUERY:<6_DIGIT_ROOM_CODE>
```
*Example*: `VEENA_QUERY:482910`

#### Reply Packet (Host to Guest)
- **Destination**: Requesting Client Socket or Broadcast
- **Payload Format**: String UTF-8
```text
VEENA_REPLY:<ROOM_CODE>:<HOST_IP>:<PORT>:<HOST_NAME>
```
*Example*: `VEENA_REPLY:482910:192.168.43.1:8765:POCO_X5_PRO_HOST`

### 4.3 Fallback Pairing Mechanisms
When local UDP broadcast is disabled by network isolation or client firewall rules:
1. **Dynamic QR Code**: The host screen renders a 2D QR matrix encoding:
   ```text
   veena://party?code=482910&ip=192.168.43.1&port=8765&name=POCO_X5_PRO_HOST
   ```
2. **Direct Manual 6-Digit Code**: The client enters the 6-digit code. In Hotspot mode, the client automatically attempts connection to the standard gateway address (`192.168.43.1:8765`).

---

## 5. Frame Formats & Message Schemas

All signaling frames SHALL be encoded as standard JSON over a WebSocket connection.

### 5.1 Common Envelope Structure

```json
{
  "type": "STRING",
  "sessionId": "STRING_UUID",
  "senderId": "STRING_CLIENT_ID",
  "timestamp": 1732838400123,
  "payload": {}
}
```

- `type`: Strict enumeration defining the RPC procedure or event.
- `sessionId`: Unique identifier of the current party room.
- `senderId`: Originating peer identity.
- `timestamp`: Sender's local monotonic wall-clock time in milliseconds at serialization.
- `payload`: Contextual data object.

---

### 5.2 Session Lifecycle Messages

#### 5.2.1 `join` (Client -> Host)
Initiates connection to an active session.

```json
{
  "type": "join",
  "sessionId": "room-482910",
  "senderId": "client-guest-7a8f9",
  "timestamp": 1732838401000,
  "payload": {
    "protocolVersion": "2.4.0",
    "clientName": "Pixel 8 Pro",
    "deviceType": "android",
    "supportedCodecs": ["flac", "opus", "aac", "mp3"]
  }
}
```

#### 5.2.2 `room_state` (Host -> Client)
Replicates the authoritative room state upon initial join or major topology change.

```json
{
  "type": "room_state",
  "sessionId": "room-482910",
  "senderId": "host-poco-x5",
  "timestamp": 1732838401050,
  "payload": {
    "hostId": "host-poco-x5",
    "hostName": "POCO X5 Pro 5G",
    "djDemocracy": false,
    "currentTrack": {
      "id": "trk_098234",
      "title": "Solaris Echoes",
      "artist": "Acoustic Horizon",
      "duration": 248.5,
      "audioUrl": "http://192.168.43.1:8765/stream/trk_098234.flac",
      "sampleRate": 96000,
      "bitDepth": 24
    },
    "playback": {
      "isPlaying": true,
      "position": 42.185,
      "anchorTimestamp": 1732838400000
    },
    "members": [
      { "id": "host-poco-x5", "name": "POCO X5 Pro 5G", "isHost": true },
      { "id": "client-guest-7a8f9", "name": "Pixel 8 Pro", "isHost": false }
    ]
  }
}
```

---

### 5.3 Clock Calibration Messages (V-Clock)

High-frequency NTP-style ping-pong exchanges. MUST be prioritized over bulk messages.

#### 5.3.1 `ntp_ping` (Guest -> Host)
Guest records origin timestamp $T_1$.

```json
{
  "type": "ntp_ping",
  "senderId": "client-guest-7a8f9",
  "timestamp": 1732838405100,
  "payload": {
    "t1": 1732838405100.25
  }
}
```

#### 5.3.2 `ntp_response` (Host -> Guest)
Host appends receive timestamp $T_2$ and transmit timestamp $T_3$.

```json
{
  "type": "ntp_response",
  "senderId": "host-poco-x5",
  "timestamp": 1732838405103,
  "payload": {
    "t1": 1732838405100.25,
    "t2": 1732838405102.80,
    "t3": 1732838405103.10
  }
}
```

Upon receipt, Guest records arrival timestamp $T_4$.

---

### 5.4 Playback Control Messages (V-Control)

#### 5.4.1 `broadcast_play` (Host/Authorized Peer -> Room)
Schedules synchronized playback initiation.

```json
{
  "type": "broadcast_play",
  "sessionId": "room-482910",
  "senderId": "host-poco-x5",
  "timestamp": 1732838410000,
  "payload": {
    "trackId": "trk_098234",
    "position": 42.185,
    "anchorHostTime": 1732838410250.00
  }
}
```
*Note*: `anchorHostTime` is scheduled into the immediate future ($+250\text{ms}$) to permit all clients to pre-buffer and trigger hardware playheads simultaneously.

#### 5.4.2 `broadcast_pause` (Host/Authorized Peer -> Room)
```json
{
  "type": "broadcast_pause",
  "sessionId": "room-482910",
  "senderId": "host-poco-x5",
  "timestamp": 1732838415000,
  "payload": {
    "position": 47.185
  }
}
```

#### 5.4.3 `broadcast_seek` (Host/Authorized Peer -> Room)
```json
{
  "type": "broadcast_seek",
  "sessionId": "room-482910",
  "senderId": "host-poco-x5",
  "timestamp": 1732838420000,
  "payload": {
    "newPosition": 120.500,
    "anchorHostTime": 1732838420300.00
  }
}
```

---

### 5.5 Arbitration & Governance Messages

#### 5.5.1 `set_dj_democracy` (Host -> Room)
Host toggles guest control authority.

```json
{
  "type": "set_dj_democracy",
  "sessionId": "room-482910",
  "senderId": "host-poco-x5",
  "timestamp": 1732838425000,
  "payload": {
    "enabled": true
  }
}
```

#### 5.5.2 `dj_democracy_changed` (Host Broadcast -> All Members)
Broadcast notification to update guest UI badges and enable interactive play/pause/seek controls.

---

## 6. Mathematical Clock Synchronization (V-Clock Engine)

V-Clock establishes an authoritative monotonic virtual clock on every guest device that tracks the host clock with sub-millisecond precision.

### 6.1 NTP 4-Timestamp Matrix

For each synchronization ping $k$:
- $T_1$: Guest transmission time of `ntp_ping`
- $T_2$: Host reception time of `ntp_ping`
- $T_3$: Host transmission time of `ntp_response`
- $T_4$: Guest reception time of `ntp_response`

#### Round-Trip Time ($RTT_k$):
$$RTT_k = (T_4 - T_1) - (T_3 - T_2)$$

#### Raw Clock Offset ($\theta_k$):
$$\theta_k = \frac{(T_2 - T_1) + (T_3 - T_4)}{2}$$

#### Jitter Filtering Condition:
Any sample where $RTT_k > 80.0\text{ms}$ or $RTT_k > 2.5 \times \text{median}(RTT_{k-10 \dots k})$ SHALL be rejected as a network anomaly and discarded before reaching the Kalman filter.

---

### 6.2 Kalman Filtering Formulation

A 1D recursive Kalman filter tracks the true clock offset $\hat{x}_k$ while rejecting Gaussian network delay variations.

#### Prediction Step:
$$\hat{x}_{k|k-1} = \hat{x}_{k-1|k-1}$$
$$P_{k|k-1} = P_{k-1|k-1} + Q$$
Where:
- $Q = 10^{-5}\text{ms}^2$: Process noise covariance (accounting for physical oscillator drift and thermal changes).

#### Measurement Variance:
$$R_k = \max\left(1.0, \left(\frac{RTT_k}{2}\right)^2\right)$$

#### Update Step:
$$K_k = \frac{P_{k|k-1}}{P_{k|k-1} + R_k}$$
$$\hat{x}_{k|k} = \hat{x}_{k|k-1} + K_k (\theta_k - \hat{x}_{k|k-1})$$
$$P_{k|k} = (1 - K_k) P_{k|k-1}$$

#### Virtual Host Time Calculation:
For any guest local monotonic timestamp $t_{\text{guest}}$:
$$t_{\text{host\_est}}(t_{\text{guest}}) = t_{\text{guest}} + \hat{x}_{k|k}$$

---

## 7. Phase Alignment & Anti-Hunting (V-Phase Engine)

Even with an aligned clock, slight differences in audio hardware crystal frequencies cause gradual audio phase drift. **V-Phase** continuously monitors and corrects playhead alignment without audible pitch modulation.

### 7.1 Phase Error Calculation

At sampling instant $t$:
$$\text{ExpectedPosition}(t) = \text{AnchorPosition} + \left( t_{\text{host\_est}}(t) - t_{\text{anchor}} \right) \times 1.0$$
$$\Delta(t) = \text{ActualPosition}(t) - \text{ExpectedPosition}(t) - \text{LatencyOffset}_{\text{V-Lock}}$$

---

### 7.2 Dynamic Speed Slewing Formulation

To eliminate flutter, V-Phase enforces a three-zone policy:

```
                  DEADBAND (±2.0ms)
                     [No Action]
            <--------------------------->
-150ms               -2.0ms      0      +2.0ms              +150ms
  |--------------------|=========|=========|-------------------|
   Slew Slow: 0.9995x                         Slew Fast: 1.0005x
<-- HARD SEEK BACKWARD                             HARD SEEK FORWARD -->
```

1. **Deadband Zone ($|\Delta(t)| \le 2.0\text{ms}$)**:
   $$\text{playbackRate} = 1.00000$$
   *Guarantee*: Zero speed oscillation; crystal-pure un-resampled audio.

2. **Continuous Slew Zone ($2.0\text{ms} < |\Delta(t)| \le 150.0\text{ms}$)**:
   $$\text{playbackRate} = 1.0 - \text{clamp}\left(\frac{\Delta(t)}{1000.0}, -0.0005, +0.0005\right)$$
   *Guarantee*: Speed variance is bounded strictly to $\pm 0.05\%$ (5 cents of 1 semitone), completely imperceptible to the human ear.

3. **Discontinuous Hard Seek ($|\Delta(t)| > 150.0\text{ms}$)**:
   $$\text{audioElement.currentTime} = \text{ExpectedPosition}(t) + \text{LatencyOffset}_{\text{V-Lock}}$$
   *Anti-Hunting Guard*: Hard seeks are throttled by a minimum **3000ms cooldown timer**. No two hard seeks may occur within 3 seconds of each other.

---

### 7.3 State Transition Table

| Current State | Condition | Next State | Action Taken |
| :--- | :--- | :--- | :--- |
| **LOCKED** | $|\Delta(t)| > 2.0\text{ms} \land |\Delta(t)| \le 150\text{ms}$ | **SLEWING** | Set `playbackRate = 1.0 ± 0.0005` |
| **SLEWING** | $|\Delta(t)| \le 1.0\text{ms}$ (Hysteresis) | **LOCKED** | Restore `playbackRate = 1.00000` |
| **SLEWING** | $|\Delta(t)| > 150\text{ms} \land \text{cooldown} > 3000\text{ms}$ | **SEEKING** | Hard seek playhead; reset cooldown |
| **SEEKING** | Playhead seek completed | **SLEWING** | Re-evaluate phase error |

---

## 8. Hardware Latency Compensation (V-Lock Engine)

Heterogeneous audio endpoints exhibit vastly different physical transducer delays. A phone playing through built-in speakers has near-zero buffer latency, while a phone routed over Bluetooth A2DP incurs between 40ms and 200ms of hardware encoding and buffer delay.

Without compensation, two devices with identical playhead positions will produce an unbearable acoustic echo.

### 8.1 Default Route Profiles

V-Lock automatically samples Android audio manager route events and applies the following baseline hardware offsets:

$$\text{LatencyOffset}_{\text{total}} = \text{Offset}_{\text{baseline}} + \text{Offset}_{\text{user\_trim}}$$

| Audio Output Route | Profile Identifier | Baseline Offset ($\text{Offset}_{\text{baseline}}$) |
| :--- | :--- | :--- |
| Built-in Loudspeaker | `speaker` | $0\text{ms}$ |
| 3.5mm Analog Headphone Jack | `wired_headset` | $0\text{ms}$ |
| USB-C Audio Class 2.0 DAC | `usb_dac` | $+10\text{ms}$ |
| Low-Latency Bluetooth (aptX Adaptive / LDAC) | `bluetooth_aptx` | $+60\text{ms}$ |
| Standard Bluetooth A2DP (SBC / AAC) | `bluetooth_sbc` | $+150\text{ms}$ |
| Network Cast / AirPlay Target | `network_stream` | $+250\text{ms}$ |

### 8.2 User Micro-Nudge Interface
End-users MAY override or fine-tune their device latency using the V-Lock calibration control:
- **Range**: $-100\text{ms}$ to $+200\text{ms}$
- **Micro-Nudge Increments**: $\pm 5\text{ms}$ (fine phase coherence) and $\pm 25\text{ms}$ (coarse audio sync)
- **Zero Snap**: Instantly restores the detected hardware baseline.

---

## 9. Peer Audio Distribution Engine (HTTP 206 Partial Content)

To allow full offline party synchronization without external internet access, the host device acts as an autonomous HTTP media server.

### 9.1 Server Specifications
- **Daemon**: Native Java nano-HTTP engine embedded in Capacitor Android plugin (`PartyServer.java`) and Node.js LAN server (`server/partyServer.js`).
- **Endpoint**: `http://<HOST_IP>:8765/stream/<TRACK_ID>`
- **Response Headers**:
  ```http
  HTTP/1.1 206 Partial Content
  Content-Type: audio/flac
  Accept-Ranges: bytes
  Content-Range: bytes 0-10485759/10485760
  Content-Length: 10485760
  Cache-Control: public, max-age=3600
  Access-Control-Allow-Origin: *
  ```

### 9.2 Pre-Buffering & Anchor Play Execution
Before issuing a `broadcast_play`, the host queries guest buffer states:
1. Host broadcasts `prepare_track` with audio URL and duration.
2. Guests fetch the first $2.0\text{MB}$ via HTTP 206 into their Web Audio / HTML5 audio buffer.
3. Once guests report `buffer_ready`, the host issues `broadcast_play` with an anchor timestamp scheduled $250\text{ms}$ into the future:
   $$T_{\text{anchor}} = t_{\text{host\_now}} + 250\text{ms}$$
4. At exactly $T_{\text{anchor}}$, all endpoints initiate audio output simultaneously, eliminating play-trigger latency.

---

## 10. Arbitration, Governance & Failure Modes

### 10.1 Control Modes

1. **Party Broadcaster (Default)**:
   - Only the Host holds write privileges to playback state (`play`, `pause`, `seek`, `track_change`).
   - Guest UI controls are locked into read-only slave status.
   - Any play/pause attempts from unauthorized guests are rejected with code `ERR_UNAUTHORIZED_CONTROL`.

2. **DJ Democracy**:
   - The host explicitly grants write authority to all authenticated room peers.
   - Any guest can trigger `broadcast_play`, `broadcast_pause`, or `broadcast_seek`.
   - **Conflict Resolution**: If two peers issue conflicting commands within $50\text{ms}$, the host coordinates arbitration using timestamp ordering ($t_1 < t_2$) and broadcasts the winning authoritative state.

### 10.2 Network Partition & Reconnection
- If a guest misses 3 consecutive `ntp_response` frames or experiences WebSocket timeout ($> 5000\text{ms}$):
  - The guest enters `RECONNECTING` state.
  - The guest audio engine pauses to prevent out-of-sync divergence.
  - Upon reconnection, a full `room_state` snapshot is ingested and the Kalman filter is re-seeded.

---

## 11. Formal Security & Encryption Considerations

1. **Local Network Boundary**: VSP signaling is designed to operate within RFC 1918 private subnets (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`) or peer-to-peer Wi-Fi Hotspots.
2. **Session Isolation**: A 6-digit numeric room code combined with an internal 128-bit UUID prevents cross-talk between multiple simultaneous party sessions on the same subnet.
3. **Buffer Sanitization**: Audio chunks served over HTTP 206 are strictly validated for MIME type (`audio/*`) and length bounds to prevent local buffer overflow exploits.

---

*(End of Specification - RFC-VSP-2401 v2.4)*
