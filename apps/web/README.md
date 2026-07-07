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
- remote peer video rendering
- microphone and camera toggles
- camera and microphone permission handling
- basic signaling errors and peer presence
- WebRTC offer, answer, and ICE candidate exchange

TURN configuration is not exposed in the UI yet.
