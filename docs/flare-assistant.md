# Flare Intelligence™ integration plan

## The default path

Android listens for the wake phrase locally when Auto wake is enabled. After the chime, VoiceSearchPlugin requests a transcript from Android. The system speech service may use a network connection. HandsFree passes the final transcript and alternatives to recognizedPlan. The parser runs locally. Music providers still receive catalog queries for music discovery.

Keep direct controls silent in both modes. Preserve the user's chosen Auto wake setting independently of AI. Never route a failed operation, a denied permission or an ambiguous destructive request to the model as an alternative way of executing it.

## Delivery sequence

1. Extract handleAssistant's action dispatcher from App.tsx behind a typed interface. Return explicit results for success, no match, unsupported, cancelled and failed. Await asynchronous work before reporting success. Bind player operations to the track ID and cancel obsolete requests on manual selection, interruption, dismissal and timeout.
2. Add an optional provider gateway behind HTTPS. The current party server supports LAN clients and must not expose an unrestricted model proxy. Keep provider credentials in server configuration. Authenticate clients, cap requests and output length per session, enforce project spend limits and redact transcripts from logs. Start with a fake provider in tests. Verify provider terms, region, audience and data use before selecting a production provider.
3. Offer separate consent for enhanced understanding and spoken replies. Send only unhandled, opted-in text and the minimum context needed. Keep wake audio, listening history, identifiers and preferences local. Resolve references like “this song” with a temporary handle. No raw audio to the reasoning provider.
4. Validate proposed actions at runtime on the device. Begin with playback, screens, mood queries and sleep timers. Reject unknown fields, URLs, invalid numbers, contradictory instructions and plans longer than three actions. Keep downloads, library edits, privacy settings and purchases outside the initial cloud action list. Require confirmation for destructive operations. Treat song titles, lyrics and artist names as data.
5. Reply in the listener's language. Use concise, gently playful Hindi, English or Hinglish when appropriate. For “Aaj ka din thoda heavy tha”, try “चलिए, थोड़ा मूड हल्का करते हैं।” Avoid humour when the listener sounds distressed. Use verified catalog results for track details. Ask one short question when intent is ambiguous.
6. Audition a feminine voice on the POCO with Hindi, English, artist names and mixed sentences. Speak only eligible AI replies. On speech failure, display text. On AI timeout, offline status or exhausted quota, preserve silent controls. Do not automatically resend private data to another provider. Cancel speech on interruption, suppress self-triggering and restore the prior audio gain even on failure. Never change system volume for assistant speech.

## Release checks

- With AI off, verify zero requests to reasoning and speech-generation endpoints.
- Simulate invalid JSON, stale results, duplicate delivery, timeouts, rate limits and a missing voice. Confirm no duplicate playback and no late speech.
- Exercise foreground, background, lock screen, headphones, Bluetooth, Karaoke and Sync. Verify no unrequested foreground launch or changes to audio routing.
- Test follow-ups with short-lived, in-memory context. Discard it on expiry, explicit reset or disabling AI. Keep persistent memory separately opt-in.
- Record aggregate latency and failure counts without transcripts. Compare against local-only behaviour before enabling a public rollout.
