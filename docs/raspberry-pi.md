# Raspberry Pi Deployment

This guide is for running HomeRTC on a Raspberry Pi at home. It keeps the setup practical: start LAN-only first, confirm two devices can join a room, then add public internet access only if you need it.

## Supported target

Recommended target:

- Raspberry Pi 4, Raspberry Pi 5, Raspberry Pi 400, or Compute Module 4/5
- Raspberry Pi OS Lite or Desktop, 64-bit
- 2 GB RAM or more
- Wired Ethernet when possible
- Node.js 22.13 or newer
- pnpm 11

Raspberry Pi OS 64-bit is the preferred target because HomeRTC uses modern Node.js and pnpm releases. Raspberry Pi Zero, older Pi boards, and 32-bit OS images may work for light testing, but they are not the main deployment target.

## Install system packages

Update the Pi first:

```sh
sudo apt update
sudo apt full-upgrade -y
sudo apt install -y git curl build-essential
sudo reboot
```

After reboot, SSH back into the Pi.

## Install Node.js and pnpm

HomeRTC requires Node.js 22.13 or newer. On a 64-bit Raspberry Pi OS image, one reliable option is to install the official Linux ARM64 build.

Set the version you want to install:

```sh
NODE_VERSION=22.23.1
```

Download and install Node.js:

```sh
cd /tmp
curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-arm64.tar.xz"
sudo mkdir -p /usr/local/lib/nodejs
sudo tar -xJf "node-v${NODE_VERSION}-linux-arm64.tar.xz" -C /usr/local/lib/nodejs
echo "export PATH=/usr/local/lib/nodejs/node-v${NODE_VERSION}-linux-arm64/bin:\$PATH" >> ~/.profile
source ~/.profile
```

After Node.js is installed, confirm the version:

```sh
node --version
npm --version
```

Then enable pnpm through Corepack:

```sh
sudo npm install --global corepack@latest
corepack enable pnpm
corepack prepare pnpm@11.9.0 --activate
pnpm --version
```

The final command should print `11.9.0`.

## Install HomeRTC

Clone the repository and install dependencies:

```sh
git clone https://github.com/rezervec/homertc.git
cd homertc
pnpm install
pnpm typecheck
pnpm test
```

Build the shared packages and signaling server:

```sh
pnpm --filter @homertc/protocol build
pnpm --filter @homertc/signaling build
```

## Run on your LAN

Find the Pi address:

```sh
hostname -I
```

Assume the Pi is `192.168.1.50` in the examples below.

Start the signaling server:

```sh
HOST=0.0.0.0 PORT=3001 pnpm --filter @homertc/signaling start
```

In another SSH session, start the web app:

```sh
VITE_SIGNALING_URL=ws://192.168.1.50:3001/signaling \
VITE_SIGNALING_HTTP_URL=http://192.168.1.50:3001 \
pnpm --filter @homertc/web dev
```

Open the web app from another device on the same network:

```text
http://192.168.1.50:5173
```

For LAN testing, Google STUN is usually enough and coturn is not required.

## Keep services running

For a simple home deployment, run each process under `systemd`. Build the web app with the LAN signaling URLs first:

```sh
VITE_SIGNALING_URL=ws://192.168.1.50:3001/signaling \
VITE_SIGNALING_HTTP_URL=http://192.168.1.50:3001 \
pnpm --filter @homertc/web build
```

Create `/etc/systemd/system/homertc-signaling.service`:

```ini
[Unit]
Description=HomeRTC signaling server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/homertc
Environment=HOST=0.0.0.0
Environment=PORT=3001
ExecStart=/usr/bin/env pnpm --filter @homertc/signaling start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Create `/etc/systemd/system/homertc-web.service`:

```ini
[Unit]
Description=HomeRTC web app
After=network-online.target homertc-signaling.service
Wants=network-online.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/homertc
ExecStart=/usr/bin/env pnpm --filter @homertc/web preview -- --host 0.0.0.0 --port 5173
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Enable both services:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now homertc-signaling
sudo systemctl enable --now homertc-web
```

Check logs:

```sh
journalctl -u homertc-signaling -f
journalctl -u homertc-web -f
```

## Docker

HomeRTC does not currently include Docker images for the web app or signaling server. Use the Node.js setup above for the application itself.

Docker is useful for the optional coturn deployment. Install Docker Engine and the Compose plugin from Docker's Raspberry Pi OS instructions, then check:

```sh
docker --version
docker compose version
```

Run coturn with Docker Compose:

```sh
cd deploy/coturn
cp turnserver.conf.example turnserver.conf
```

Edit `turnserver.conf`, then run:

```sh
docker compose up -d
```

See [STUN and TURN](stun-turn.md) for coturn ports, credentials, and security notes.

## Public internet setup

For public access, use a real domain name and HTTPS. Browser media APIs are much happier on secure origins, and public WebRTC apps should not be served over plain HTTP.

Typical setup:

1. Point a DNS name such as `rtc.example.com` to your home public IP.
2. Forward router ports `80/tcp` and `443/tcp` to the Pi.
3. Put a reverse proxy such as Caddy, nginx, or Traefik in front of HomeRTC.
4. Proxy the web app to `127.0.0.1:5173`.
5. Proxy WebSocket signaling and ICE settings API requests to `127.0.0.1:3001`.

If the reverse proxy terminates HTTPS, configure the web app to use secure signaling URLs:

```sh
VITE_SIGNALING_URL=wss://rtc.example.com/signaling \
VITE_SIGNALING_HTTP_URL=https://rtc.example.com \
pnpm --filter @homertc/web build
```

These `VITE_` values are build-time settings. Rebuild the web app after changing them.

For temporary development runs, the same values can be passed to `pnpm --filter @homertc/web dev`:

```sh
VITE_SIGNALING_URL=wss://rtc.example.com/signaling \
VITE_SIGNALING_HTTP_URL=https://rtc.example.com \
pnpm --filter @homertc/web dev
```

Required public app ports:

| Port          | Protocol | Purpose                                                                   |
| ------------- | -------- | ------------------------------------------------------------------------- |
| `80`          | TCP      | HTTP challenge and redirect to HTTPS.                                     |
| `443`         | TCP      | HTTPS web app and secure WebSocket signaling.                             |
| `3001`        | TCP      | Signaling server, only if you expose it directly. Prefer a reverse proxy. |
| `3478`        | UDP/TCP  | Optional coturn STUN/TURN listener.                                       |
| `49152-49200` | UDP      | Optional coturn relay range from the example config.                      |

Do not expose `5173` or `3001` directly on the public internet unless you understand the risk. A reverse proxy with HTTPS is the cleaner setup.

## When coturn is needed

Start without coturn:

- same LAN calls
- normal home networks
- simple remote calls where both sides allow outbound UDP

Add coturn when:

- one side is behind strict NAT or carrier-grade NAT
- calls work on LAN but fail from mobile networks
- hotel, school, office, or guest Wi-Fi blocks UDP
- calls connect but media never appears
- you need a reliable fallback for public internet use

Use `google-stun-coturn` mode first so browsers can try direct peer-to-peer and fall back to TURN only when needed.

## Troubleshooting

### Camera or microphone permission is blocked

Check the browser address bar permission icon and allow camera/microphone access. If permission was denied earlier, reset the site permission and reload.

On phones, also check the operating system browser permissions.

### Camera works on localhost but not from another device

Browsers require a secure context for camera and microphone access. `localhost` is treated specially, but `http://192.168.1.50:5173` may be restricted by some browsers. For reliable device testing, use HTTPS with a local certificate or test from a browser that allows media on local HTTP origins.

### Web app opens but cannot connect to signaling

Check that the signaling server is listening:

```sh
curl http://192.168.1.50:3001/health
```

Check that the web app was started with the Pi address:

```sh
VITE_SIGNALING_URL=ws://192.168.1.50:3001/signaling
VITE_SIGNALING_HTTP_URL=http://192.168.1.50:3001
```

If you use HTTPS, the signaling URL must use `wss://`, not `ws://`.

### Firewall blocks the app

For LAN testing, allow:

```sh
sudo ufw allow 5173/tcp
sudo ufw allow 3001/tcp
```

For public HTTPS behind a reverse proxy, allow `80/tcp` and `443/tcp`. For coturn, also allow `3478/udp`, `3478/tcp`, and the configured UDP relay range.

### Peers join but video never appears

This is usually ICE/NAT trouble, not signaling. Try these in order:

1. Confirm both devices can load the web app and join the same room.
2. Test both devices on the same LAN.
3. Check browser camera/microphone permissions.
4. Switch ICE mode to `google-stun-coturn` with a working coturn server.
5. Confirm router/firewall UDP rules for coturn.

### Public setup fails from outside the house

Check:

- your DNS record points to the current public IP
- the router forwards `80/tcp` and `443/tcp` to the Pi
- the reverse proxy has a valid certificate
- WebSocket upgrade headers are supported by the proxy
- your ISP is not using carrier-grade NAT

If your ISP uses carrier-grade NAT, normal port forwarding will not work. Use a VPS, tunnel, VPN, or host coturn/signaling on a machine with a real public IP.

## Useful references

- [Raspberry Pi OS downloads](https://www.raspberrypi.com/software/operating-systems/)
- [Node.js downloads](https://nodejs.org/en/download)
- [pnpm installation](https://pnpm.io/installation)
- [Docker Engine on Raspberry Pi OS](https://docs.docker.com/engine/install/raspberry-pi-os/)
