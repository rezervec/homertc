import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ICE_SETTINGS_PATH,
  IceSettingsStore,
  buildSignalingServer,
} from "../dist/index.js";

test("returns default ICE settings when no settings file exists", async (t) => {
  const { app } = await createHarness(t);

  const response = await app.inject({
    method: "GET",
    url: ICE_SETTINGS_PATH,
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    settings: {
      mode: "google-stun",
      coturn: {
        urls: [],
        username: "",
        credential: "",
      },
    },
    iceServers: [
      {
        urls: "stun:stun.l.google.com:19302",
      },
    ],
    warnings: [],
  });
});

test("persists updated ICE settings and returns resolved ICE servers", async (t) => {
  const { app, settingsPath } = await createHarness(t);
  const payload = {
    mode: "google-stun-coturn",
    coturn: {
      urls: [
        "turn:turn.example.lan:3478?transport=udp",
        "turn:turn.example.lan:3478?transport=tcp",
      ],
      username: "home-user",
      credential: "home-password",
    },
  };

  const response = await app.inject({
    method: "PUT",
    url: ICE_SETTINGS_PATH,
    payload,
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    settings: payload,
    iceServers: [
      {
        urls: "stun:stun.l.google.com:19302",
      },
      {
        urls: payload.coturn.urls,
        username: payload.coturn.username,
        credential: payload.coturn.credential,
      },
    ],
    warnings: [],
  });

  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), payload);
});

test("returns a warning when coturn mode has incomplete settings", async (t) => {
  const { app } = await createHarness(t);
  const response = await app.inject({
    method: "PUT",
    url: ICE_SETTINGS_PATH,
    payload: {
      mode: "coturn",
      coturn: {
        urls: [],
        username: "",
        credential: "",
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().warnings, [
    "coturn mode is selected, but coturn settings are incomplete.",
  ]);
  assert.deepEqual(response.json().iceServers, []);
});

test("rejects invalid ICE settings updates", async (t) => {
  const { app } = await createHarness(t);
  const response = await app.inject({
    method: "PUT",
    url: ICE_SETTINGS_PATH,
    payload: {
      mode: "google-stun-coturn",
      coturn: {
        urls: "turn:turn.example.lan:3478",
      },
    },
  });

  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.json(), {
    error: "ICE settings must include a valid mode and coturn settings.",
  });
});

async function createHarness(t) {
  const tempDirectory = await mkdtemp(join(tmpdir(), "homertc-ice-"));
  const settingsPath = join(tempDirectory, "ice-servers.json");
  const app = buildSignalingServer({
    logger: false,
    iceSettingsStore: new IceSettingsStore(settingsPath),
  });

  t.after(async () => {
    await app.close();
    await rm(tempDirectory, { recursive: true, force: true });
  });

  await app.ready();

  return {
    app,
    settingsPath,
  };
}
