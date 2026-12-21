# Flare Intelligence and Veena Voice

## Android setup

The Android app uses personal provider keys first and optionally routes missing keys through the [shared Cloudflare Worker](../server/flare-worker/README.md). It needs no computer connection after setup. In Assistant settings, enable Ask Veena and enter a personal Gemini key if prompted. Under Personal keys, use Manage keys to replace a key. A blank field preserves its previous value. Sarvam and ElevenLabs keys are optional. A provider may bill its account owner. Set usage limits with each provider before use.

Keys entered in the secure Android dialog never go through the WebView. Only the encrypted envelope is cached. The private key stays in Android Keystore. App data removal also removes the local keys. Revoke exposed credentials directly with their provider. The developer provisioning script is an alternative for trusted devices that already have all three key files on the developer computer. Never distribute a provisioned data directory or embed credentials in a build.

The desktop gateway is a separate loopback development harness. It shares reasoning and voice policy with the phone. It has no role in Android setup. Do not expose its pairing endpoint to the internet.

## Turn lifecycle

Auto wake detects the wake phrase on the phone. Android speech recognition after the chime may use a network connection. With overlay access, Halo can appear over the foreground app. Without it, voice control still works and the notification can open Veena. Android and device-specific restrictions may prevent bringing up a requested screen.

Only complete, unambiguous single controls qualify for local execution before Gemini. Android may supply multiple alternatives. Conflicting readings, recommendations, compound requests and conversations go to Gemini with Ask Veena enabled. Basic local commands also work when Ask Veena is off or the service fails. The app validates every proposed action. Model output cannot select network destinations, change permissions or install software.

Ask Veena can send up to four alternative readings and two recent exchanges within 90 seconds. Music preferences are opt-in and gated by request relevance. Catalogue metadata can be sparse. A request for a specific artist, decade or style can return no matches. Ordinary mixes exclude devotional music. An explicit language overrides the default language for that request only.

The app resolves a real title before announcing a selection. Natural advances preserve unrelated replies and pending new music. A newer manual selection invalidates pending playback. Track-specific actions expire on track change. Closing the assistant aborts the active turn. A native timeout releases wake detection if the app stops responding.

Veena Voice is separately opt-in. Hindi and Hinglish prefer Sarvam, English prefers ElevenLabs. The other configured voice is tried on failure. The shared policy prepares a spoken copy while preserving the displayed words. Music starts after the introduction or falls back to text if neither voice works.

## Verification

Run the assistant, assistant-artist, assistant-mood, assistant-audit, mood-conversation, flare and halo test scripts with Node. The gateway audio tests use ffmpeg and fake providers. Verify both languages, interrupted answers, background wake and playback on a device before distribution. The mobile workflows build dist from source. Never commit preview outputs or local key files.

## Optional model configuration

Personal builds have no configuration server. To build for an operator-controlled deployment, set VEENA_FLARE_CONFIG_URL to a trusted HTTPS JSON file before building the Android app. The app checks once when the first provider request starts, without attaching credentials or utterances. Only version 1 is accepted. Optional fields are gemini (model ID), sarvam (Bulbul model), elevenlabs (model ID) and voice (ElevenLabs voice ID). The provider hosts and request paths remain fixed. An invalid document or unavailable server leaves the bundled settings in use. Changing models can change cost and compatibility. Validate the chosen accounts and models before enabling this option.

## Playback context and saved music

The Android assistant passes a compact playback snapshot to Gemini with the latest request. The model can call respond for conversation and player controls or playCollection to select a saved source. Veena validates the arguments, resolves tracks locally and inserts a real title before speaking. The library database and playlist inventory stay local. The words of a request, recent conversation, relevant track metadata and the text spoken aloud may contain names and titles. Ordinal playlist options use numbers in model context.

A collection can be Liked Songs, downloads, a named playlist, all playlists, the library, recent plays or On Repeat. Library combines saved playlists, likes and downloads. Automatic recommendations stay out of voice-selected collections. A follow-up can exclude up to twelve previous selections within 90 seconds. Forgotten songs require a recorded play at least 14 days ago with no more recent play in the available history. Filtering depends on available title, genre, album, artist and language metadata.

Run node scripts/test-library.mjs for synthetic library, routing and function-call checks. On a device, verify that a paused track resumes, a requested favourite belongs to Liked Songs and a request for another item in an exhausted collection does not start unrelated music.
