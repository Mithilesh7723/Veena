# Veena shared assistant

This Worker handles Gemini, Sarvam and ElevenLabs. It does not handle AudD or unrelated music services. The public origin is safe to include in a build. Never put provider keys in Gradle, Vite, wrangler.jsonc, a command argument, or source control.

## Deploy from the repository root

Use Node 24. Create fresh keys specifically for this deployment. Rotate any credentials previously shared in chat. Check provider billing and hard spending limits first. The caps here measure calls and characters, not money. Use a free Workers plan with SQLite-backed Durable Objects if eligible. Check that rate limit namespace 7649321 is unused in your Cloudflare account.

```sh
cd server/flare-worker
npm ci
npm test
bash test-runtime.sh
npm run check
npx wrangler login
npx wrangler whoami
npm run deploy
npx wrangler secret put SARVAM_API_KEY
npx wrangler secret put ELEVENLABS_API_KEY
npx wrangler secret put GEMINI_API_KEY
```

Enter each secret at Wrangler’s private prompt. The first deploy prints the HTTPS workers.dev origin. If asked, choose a workers.dev subdomain. Missing secrets disable their respective routes. Each secret put updates the Worker. Rotate a key later with the same secret put command. Do not deploy local-test.mjs.

## Connect Android

Replace the example origin with the deployed URL, without a trailing slash. Run from server/flare-worker.

```sh
cd ../..
export VEENA_FLARE_WORKER_URL=https://veena-flare.YOUR-SUBDOMAIN.workers.dev
npm run build:apk
```

Set the same environment variable for every subsequent build, including CI. Without it the app remains personal-key-only. The native bridge checks each provider independently. A present key goes directly to its provider. A missing key uses the Worker. A rejected personal key does not silently spend shared quota for that same provider. Voice may try the second provider, which can use its own shared allowance. An existing personal voice key is preferred over a shared one.

## Verify and operate

On a test installation without personal keys, enable Ask Veena, then Veena Voice. Ask a general question in English and Hindi. Inspect Worker request counts in Cloudflare. Local playback controls normally make no request. Updating an existing installation preserves its encrypted personal keys. In Assistant settings under Personal keys, leave a field blank to keep its key or enter a single dash to remove it. Only remove a key you can restore. Do not clear app storage. With all three personal keys set, successful requests should not reach the Worker.

Edit wrangler.jsonc and rerun npm run deploy to change limits. The per-IP burst limit is approximate and local to each Cloudflare location. The shared Durable Object reserves usage before provider calls, including failures. Daily and monthly buckets reset at UTC calendar boundaries. The daily IP counter includes all three routes, so a spoken reply typically consumes two requests and a voice retry consumes a third. Users on shared Wi-Fi or mobile networks may share one address. Set ENABLED to "false" and redeploy to stop shared traffic. Changing the name of the Durable Object or Worker can reset the counters.

The service is anonymous. Anyone with the URL can submit requests and exhaust the shared allowance. Rate limiting does not authenticate an app. Before wider distribution consider verified user sessions or server-verified Android app attestation. Keep provider spending limits enabled. Cloudflare processes the request and IP address. The app sends text and relevant context, never a personal provider key to the Worker. The Worker stores counts with a daily hashed IP identifier, not prompts or audio. Do not enable body logging.

[Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) · [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
