# @homertc/web

Vite + TypeScript browser client for HomeRTC.

## Runtime

```sh
pnpm --filter @homertc/web dev
```

By default, the dev client connects to `ws://<host>:3001/signaling`.
Set `VITE_SIGNALING_URL` to use a different signaling server.

## Current Scope

- room name input
- join and leave controls
- local camera preview
- camera and microphone permission handling
- basic signaling errors and peer presence

No WebRTC peer connection logic is included yet.
