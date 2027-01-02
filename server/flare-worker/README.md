# Veena shared assistant

This Worker handles optional OpenAI reasoning, Gemini, Sarvam and ElevenLabs. It does not handle AudD or unrelated music services. The public origin is safe to include in a build. Never put provider keys in Gradle, Vite, wrangler.jsonc, a command argument, or source control.

## Deploy from the repository root

Use Node 24. Create fresh keys specifically for this deployment. Rotate any credentials previously shared in chat. Check provider billing and hard spending limits first. The monthly INR estimate is a Worker admission control, not a provider billing guarantee. Use a free Workers plan with SQLite-backed Durable Objects if eligible. Check that rate limit namespace 7649321 is unused in your Cloudflare account.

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

Release builds default to the Veena Worker. Set VEENA_FLARE_WORKER_URL to override it or explicitly set it to an empty string for a personal-key-only build. Debug builds default to personal keys only. The native bridge checks each provider independently. A present key goes directly to its provider. A missing key uses the Worker. A rejected personal key does not silently spend shared quota for that same provider. Voice may try the second provider, which can use its own shared allowance. An existing personal voice key is preferred over a shared one.

## Verify and operate

On a test installation without personal keys, enable Ask Veena, then Veena Voice. Ask a general question in English and Hindi. Inspect Worker request counts in Cloudflare. Local playback controls normally make no request. Updating an existing installation preserves its encrypted personal keys. In Assistant settings under Personal keys, leave a field blank to keep its key or enter a single dash to remove it. Only remove a key you can restore. Do not clear app storage. With all three personal keys set, successful requests should not reach the Worker.

Edit wrangler.jsonc and rerun npm run deploy to change limits. The per-IP burst limit is approximate and local to each Cloudflare location. The shared Durable Object reserves usage before provider calls, including failures. Daily and monthly buckets reset at UTC calendar boundaries. Reading usage consumes burst capacity only. Transcription and speech output have independent abuse limits. Only the model request counts against the daily question allowance. Users on shared Wi-Fi or mobile networks may share one address. Set ENABLED to "false" and redeploy to stop shared traffic. Changing the name of the Durable Object or Worker can reset the counters.

The service is anonymous. Anyone with the URL can submit requests and exhaust the shared allowance. Rate limiting does not authenticate an app. Before wider distribution consider verified user sessions or server-verified Android app attestation. Keep provider spending limits enabled. Cloudflare processes the request and IP address. The app sends text and relevant context, never a personal provider key to the Worker. The Worker stores counts with a daily hashed IP identifier, not prompts or audio. Do not enable body logging.

[Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) · [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## Optional GPT reasoning

The shared Android assistant uses the existing /v1/gemini wire format. After consent to OpenAI speech, the app uses shared GPT for reasoning even if a personal Gemini key is saved. Legacy clients retain their original key preference. Set OPENAI_API_KEY using Wrangler secret put and set GPT_ENABLED to "true" in the deployed configuration to select GPT-6 Luna for shared text requests. Leave GPT_ENABLED false to retain Gemini. No OpenAI key belongs in the APK. Review the privacy notice before activating a new external processor.

Wake detection remains local. The Worker receives text and bounded app context after activation. No wake audio goes to GPT. After opt-in, /v1/transcribe takes one bounded PCM16 mono command at 16 kHz and /v1/voice returns WAV or MP3. VOICE_MODE=free uses Sarvam first for Hindi/Hinglish and ElevenLabs first for English. Only enable a provider’s FREE_ONLY flag for a verified free-only account. The flags are operator attestations, not account balance checks. Disable before topping up or enabling paid billing. Sarvam signup credit is one-time. Exhaustion, errors or timeouts allow one alternate provider, then text only. Daily and monthly character ceilings apply independently. LEGACY_VOICES=false keeps direct routes disabled. OpenAI speech requires an explicit change to VOICE_MODE=openai. The Responses API uses store=false. This does not guarantee zero provider retention.

OPENAI_DAILY and OPENAI_MONTHLY count attempts, including failed calls. The last turn ID and input hash allow up to four provider attempts in 45 seconds to share one question. Each provider attempt still counts against its own ceiling and the shared cost budget. Refusals stop processing. Outages, missing credentials and exhausted GPT allocation can use the separately capped Gemini route. Provider unit limits apply in addition to the global INR budget.

## Shared usage
The Worker allows 30 requests/minute per network, 300 questions per network per UTC day and 150 per installation per UTC day. Older clients without an installation token share a fallback bucket per network. A random app ID does not authenticate a user. Reinstalling can change it. The network, provider and global ceilings still apply.

MONTHLY_INR defaults to ₹500 for all shared AI calls combined. The Durable Object reserves a conservative cost before each upstream call. The budget uses integer micro-rupees at a planning rate of ₹100/USD. GPT and Gemini use provider token reports, including cached GPT input when reported. Voice output is priced conservatively as audio. Transcription rounds up to whole seconds. If usage is unknown, the reservation remains. Unpriced shared voice routes fail closed. Review budget.mjs when changing models, prices, output lengths or exchange assumptions. Existing monthly counters are converted once using approximate costs. Historical Gemini counts only exist for the current day. Earlier costs cannot be reconstructed exactly. Excludes taxes, FX fees, Cloudflare charges and personal keys.

POST /v1/usage with JSON {} and an X-Veena-Install header containing 32 lowercase hex characters returns only the remaining daily allowance, capped by the network allowance. Budget and cost data stay inside the Durable Object.
