# @homertc/signaling

Small Fastify WebSocket signaling service for HomeRTC.

## Endpoint

- WebSocket signaling: `GET /signaling`
- Health check: `GET /health`

## Runtime

```sh
pnpm --filter @homertc/signaling dev
```

Environment variables:

- `HOST`, default `0.0.0.0`
- `PORT`, default `3001`

## Current Scope

- in-memory rooms
- join and leave room lifecycle
- `peer-joined` and `peer-left` notifications
- empty room cleanup
- protocol validation with `@homertc/protocol`
- forwarding of offer, answer, and ICE candidate signaling messages

No frontend WebRTC code or database is included.
