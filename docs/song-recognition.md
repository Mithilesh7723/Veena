# Song recognition with AudD

Set VEENA_AUDD_TOKEN in the server environment and run `node server/musicRecognition.js` with FFmpeg on PATH. The service binds to 127.0.0.1 on VEENA_RECOGNITION_PORT (default 8770). Set VEENA_RECOGNITION_ORIGINS to a comma-separated list of allowed origins if needed.

Set VITE_VEENA_RECOGNITION_URL at build time to the HTTPS endpoint ending in /api/identify-song. For USB testing use `adb reverse tcp:8770 tcp:8770` and http://127.0.0.1:8770/api/identify-song.

The microphone captures ten seconds of recorded music. The server checks the level, boosts quiet clips and sends the recording to AudD. Temporary files are removed after each request. Keep the token on the server.
