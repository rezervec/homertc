# ICE Settings

HomeRTC stores local ICE server settings in `data/ice-servers.json`. This file is ignored by Git because coturn credentials may be private.

See [STUN and TURN](stun-turn.md) for when Google STUN is enough and when optional coturn deployment is useful.

Start from the example:

```sh
cp data/ice-servers.example.json data/ice-servers.json
```

## Format

```json
{
  "mode": "google-stun",
  "coturn": {
    "urls": ["turn:turn.example.lan:3478?transport=udp"],
    "username": "replace-with-coturn-username",
    "credential": "replace-with-coturn-password"
  }
}
```

## Modes

- `google-stun`: use `stun:stun.l.google.com:19302`.
- `coturn`: use only the configured coturn server.
- `google-stun-coturn`: use Google STUN plus the configured coturn server.

When a coturn mode is selected without coturn URLs, username, or credential, HomeRTC keeps the settings but returns a warning to the web UI.
