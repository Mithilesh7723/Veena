# Security Policy

## Verifying Official Android Releases

Official VEENA Android releases are cryptographically signed so you can verify authenticity before installing and receive seamless updates.

### Signing Certificate Fingerprints

* **Signer:** `CN=Veena Music, OU=Veena Audio, O=Veena, L=Bengaluru, ST=Karnataka, C=IN`
* **SHA-256 Digest:**
  ```text
  1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe
  ```
* **SHA-1 Digest:**
  ```text
  a25fc569064bb6245cf8cbc600a13990f4b59b8c
  ```

### Verify an APK

```bash
apksigner verify --verbose --print-certs Veena-v1.0.0-release.apk
```

Confirm the APK passes verification and the certificate **SHA-256 digest** matches `1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe`.

---

## Reporting Vulnerabilities

To report a security issue privately, contact **Horizon Flare India** at **`support@horizonflare.in`**. Please avoid opening public issues for undisclosed vulnerabilities.
