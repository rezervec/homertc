import assert from "node:assert/strict";
import test from "node:test";

import {
  IceSettingsResponseSchema,
  IceSettingsSchema,
  buildIceServers,
  buildIceSettingsResponse,
  getIceSettingsWarnings,
} from "../dist/index.js";

test("builds Google STUN-only ICE servers by default", () => {
  const settings = IceSettingsSchema.parse({
    mode: "google-stun",
  });

  assert.deepEqual(buildIceServers(settings), [
    {
      urls: "stun:stun.l.google.com:19302",
    },
  ]);
  assert.deepEqual(getIceSettingsWarnings(settings), []);
});

test("builds coturn ICE servers when coturn settings are complete", () => {
  const settings = IceSettingsSchema.parse({
    mode: "coturn",
    coturn: {
      urls: ["turn:turn.example.lan:3478?transport=udp"],
      username: "home-user",
      credential: "home-password",
    },
  });

  assert.deepEqual(buildIceServers(settings), [
    {
      urls: ["turn:turn.example.lan:3478?transport=udp"],
      username: "home-user",
      credential: "home-password",
    },
  ]);
  assert.deepEqual(getIceSettingsWarnings(settings), []);
});

test("combines Google STUN and coturn when both are selected", () => {
  const settings = IceSettingsSchema.parse({
    mode: "google-stun-coturn",
    coturn: {
      urls: ["turn:turn.example.lan:3478?transport=tcp"],
      username: "home-user",
      credential: "home-password",
    },
  });

  assert.deepEqual(buildIceServers(settings), [
    {
      urls: "stun:stun.l.google.com:19302",
    },
    {
      urls: ["turn:turn.example.lan:3478?transport=tcp"],
      username: "home-user",
      credential: "home-password",
    },
  ]);
});

test("warns when coturn mode is selected without coturn settings", () => {
  const settings = IceSettingsSchema.parse({
    mode: "coturn",
  });

  assert.deepEqual(buildIceServers(settings), []);
  assert.deepEqual(getIceSettingsWarnings(settings), [
    "coturn mode is selected, but coturn settings are incomplete.",
  ]);
});

test("builds a documented ICE settings response shape", () => {
  const response = buildIceSettingsResponse(
    IceSettingsSchema.parse({
      mode: "google-stun",
    }),
  );

  assert.equal(IceSettingsResponseSchema.safeParse(response).success, true);
});
