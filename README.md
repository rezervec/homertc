# HomeRTC

[![CI](https://github.com/rezervec/homertc/actions/workflows/ci.yml/badge.svg)](https://github.com/rezervec/homertc/actions/workflows/ci.yml)

HomeRTC is a small self-hosted WebRTC app for private browser-to-browser video calls on home servers and Raspberry Pi.

The repository is currently an initial scaffold. WebRTC call logic, protocol schemas, and the signaling server are intentionally not implemented yet.

## Goals

- Run on a small home server or Raspberry Pi.
- Keep audio and video peer-to-peer whenever possible.
- Use a small signaling service only for room coordination and WebRTC message exchange.
- Support optional coturn deployment for difficult NAT or firewall cases.

## Workspace

```text
apps/
  web/          Future browser client
  signaling/    Future signaling service
packages/
  protocol/     Future shared message contracts
deploy/
  coturn/       Optional coturn Docker Compose example
docs/
  architecture.md
  ice-settings.md
  raspberry-pi.md
  stun-turn.md
  technical-scope.md
```

## Getting Started

Requirements:

- Node.js 22.13 or newer
- pnpm 11

Install dependencies:

```sh
pnpm install
```

Run the current placeholder scripts:

```sh
pnpm typecheck
pnpm dev:web
pnpm dev:signaling
```

## Documentation

- [Architecture](docs/architecture.md)
- [ICE settings](docs/ice-settings.md)
- [Raspberry Pi deployment](docs/raspberry-pi.md)
- [STUN and TURN](docs/stun-turn.md)
- [Technical scope](docs/technical-scope.md)

## License

MIT
