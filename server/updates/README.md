# Veena on Netlify

The website and Android update feed are shipped as one static deploy to the separate Netlify project `veena-horizonflare`. Netlify serves both JSON and APKs directly. No function, R2 bucket or assistant change is required. GitHub Actions is the release builder and publisher. The site has no public repository links. The app checks veena.horizonflare.in, then veena-horizonflare.netlify.app, then the public GitHub release feed.

## What is served

- `/api/version` rewrites to the current `version.json` with CORS and no-store. Both app and website read this file.
- `/download` and `/download/checksum` redirect to version-specific files. The app uses a pinned file URL and passes the manifest SHA-256 to the native installer. Android still requires installation consent.
- Only the website assets, verified APK, checksum, Netlify routing files and manifest go into the deployment. Optional `public-notes.txt` attached to the release adds user-facing notes. Never put secrets or private release notes there.
- Each version upgrade also includes the last live APK and checksum for in-flight downloads. A site-only redeploy packages the current version. Do not run a separate Netlify Git build that might overwrite the update feed.

## Configuration and recovery

1. Rotate any token shared in chat. Use a new Netlify personal access token with an expiry and the minimum necessary team access. Store it as an Actions repository secret named `VEENA_NETLIFY_TOKEN` in Settings → Secrets and variables → Actions. Never place credentials in the website, app or committed files.
2. Merge the landing files, updater, scripts and both workflows to the default branch. Keep `VEENA_NETLIFY_ENABLED` disabled until ready. The project ID in publish.py is public configuration. The site name is also checked before publishing.
3. When ready to go live, assign `veena.horizonflare.in` to the project in Netlify domain management. For external DNS use the CNAME target Netlify displays. Verify certificate provisioning. No DNS changes are needed for draft testing.
4. Set the **Actions variable** `VEENA_NETLIFY_ENABLED` to `true`. Manually dispatch “Deploy Veena site and signed Android update to Netlify” with stable tag `v1.2.3` to seed production. This publishes the website with an existing build, without creating a new app release. Verify the domain, both download routes and SHA-256.
5. Sign each approved bridge build using the original key and app ID. Increment package.json, Android versionName and Android versionCode together. Test installation over the previous build without clearing data. Publish the bridge release on the original public GitHub repository and verify the Netlify workflow. Check an older phone for the GitHub prompt, then check the updated phone against Netlify.

Old installations cannot learn the Netlify address without installing a newer APK. Preserve public releases at the original GitHub owner/repository path for late upgraders. Making that path private cuts off unupgraded devices. Users can still install the newer signed APK manually over the existing app. Never uninstall to upgrade.

## Subsequent releases

Attach `Veena-vX.Y.Z-release.apk` and its matching `.apk.sha256` before publishing a stable GitHub release. The workflow reuses the signed binary and verifies package name, signer, version, digest and monotonically increasing Android versionCode. The tag build invokes the same workflow directly because GitHub's workflow token does not trigger another release event. If a release was published before its assets, dispatch the workflow again after attaching them. For website-only changes, dispatch with the current release tag. Keep only one production publisher. Netlify account bandwidth and deploy credits apply.

## Local verification from repository root

Requires Python 3.11+, Android build tools (aapt and apksigner) on PATH and installed Node dependencies.

    node --test server/updates/test.mjs
    python3 -B server/updates/test_publish.py
    python3 server/updates/publish.py v1.2.3 landing/downloads --output /tmp/veena-new-directory

The output directory must not already exist. For a separate preview, use `--draft` instead of `--output PATH` and enter the token at the hidden prompt. Draft URLs are accessible to anyone with the link. The production option must only be used with approval. Plain file servers do not implement Netlify redirects.
