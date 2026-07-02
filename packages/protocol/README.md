# @homertc/protocol

Shared signaling protocol contracts between the web client and signaling service.

The package defines Zod schemas and inferred TypeScript types for room lifecycle and WebRTC negotiation messages. It does not implement transport, room storage, or WebRTC behavior.

## Message Kinds

- `join-room`
- `leave-room`
- `peer-joined`
- `peer-left`
- `offer`
- `answer`
- `ice-candidate`
- `error`

## Scripts

```sh
pnpm --filter @homertc/protocol build
pnpm --filter @homertc/protocol test
```
