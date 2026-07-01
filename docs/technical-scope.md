# Technical Scope

## Goal

HomeRTC is a small self-hosted WebRTC app for private peer-to-peer video calls on a home server or Raspberry Pi.

## Non-goals for v0.1

- No user accounts
- No database
- No recording
- No group calls
- No chat
- No end-to-end encryption claims beyond native WebRTC behavior
- No production SaaS hosting

## Stack

- Node.js
- TypeScript
- pnpm workspaces
- Vite + React for web UI
- Fastify + WebSocket for signaling
- Zod for message validation
- coturn as optional TURN server
- Docker Compose for optional deployment

## Main features for v0.1

- Create/join room
- Browser-to-browser video call
- Camera/microphone controls
- WebSocket signaling server
- Google STUN mode
- coturn mode
- Google STUN + coturn mode
- Persist local ICE server settings
- Raspberry Pi deployment guide

## Constraints

- Media should not pass through the signaling server
- TURN is optional
- App should be simple to run locally