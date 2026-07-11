# Architecture

## Overview

HomeRTC has three main parts:

- Web client
- Signaling server
- Optional coturn server

## WebRTC flow

1. User opens the web app
2. User joins a room
3. Browser connects to signaling server over WebSocket
4. Peers exchange offer/answer/ICE candidates
5. Media flows peer-to-peer when possible
6. TURN is used only when direct peer-to-peer connection is not possible

## Components

### Web app

Responsible for:

- local media permissions
- room UI
- WebRTC peer connection
- ICE server mode selection

### Signaling server

Responsible for:

- room lifecycle
- peer discovery
- forwarding offer/answer/ICE candidate messages

Not responsible for:

- handling video/audio media
- storing user data
- authentication in v0.1

### coturn

Optional deployment component for difficult NAT/firewall cases.
