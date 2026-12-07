# Security & APK Verification Policy

## Verifying Official VEENA Android Releases

Every official **VEENA** Android release APK published on GitHub Releases is signed with our persistent `4,096-bit RSA` release key (`SHA384withRSA`) using APK Signature Schemes **v1, v2, and v3**.

### Official Signing Certificate Fingerprints

* **Subject DN:** `CN=Veena Music, OU=Veena Audio, O=Veena, L=Bengaluru, ST=Karnataka, C=IN`
* **Certificate SHA-256 Digest:**
  ```text
  1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe
  ```
* **Certificate SHA-1 Digest:**
  ```text
  a25fc569064bb6245cf8cbc600a13990f4b59b8c
  ```

### Verify Before Installing

With Android SDK `apksigner`:

```bash
apksigner verify --verbose --print-certs Veena-v1.0.0-release.apk
```

Confirm:
1. `Verifies` and `Verified using v2 scheme: true`, `v3 scheme: true`.
2. `Signer #1 certificate SHA-256 digest` matches `1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe`.

If you downloaded an APK whose signature fingerprint does not match, **do not install it**.

---

## Network & Sandbox Architecture

* **`LocalMediaServer` (`127.0.0.1:8767`):** Always bound strictly to loopback so local phone music and inner API bridges are isolated from other devices on Wi-Fi/Hotspot.
* **`PartyServer` (`0.0.0.0:8765`):** Started on demand only when the user taps **Host a Party** and stopped immediately when leaving the room, explicitly guarding against `/local-audio` leakage outside authorized room sessions.

---

## Reporting a Vulnerability

If you discover a security issue in VEENA or its LAN Party Sync protocol, please report it privately to **Horizon Flare India** at **`support@horizonflare.in`** rather than opening a public issue.
