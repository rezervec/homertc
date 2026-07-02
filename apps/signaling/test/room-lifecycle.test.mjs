import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSignalingServer,
  RoomRegistry,
  SIGNALING_PATH,
} from "../dist/index.js";

const roomId = "family-room";

test("notifies peers on join and leave, then deletes an empty room", async (t) => {
  const rooms = new RoomRegistry();
  const app = buildSignalingServer({ logger: false, rooms });
  let alice;
  let bob;

  t.after(async () => {
    alice?.terminate();
    bob?.terminate();
    await app.close();
  });

  await app.ready();

  alice = await app.injectWS(SIGNALING_PATH);
  bob = await app.injectWS(SIGNALING_PATH);

  alice.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "alice-01",
      peerName: "Alice",
    }),
  );
  await waitFor(() => rooms.getRoomSize(roomId) === 1);

  const aliceSawBobJoin = nextJsonMessage(alice);
  const bobSawAliceJoin = nextJsonMessage(bob);

  bob.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "bob-01",
      peerName: "Bob",
    }),
  );

  assert.deepEqual(await aliceSawBobJoin, {
    kind: "peer-joined",
    roomId,
    peerId: "bob-01",
    peerName: "Bob",
  });
  assert.deepEqual(await bobSawAliceJoin, {
    kind: "peer-joined",
    roomId,
    peerId: "alice-01",
    peerName: "Alice",
  });
  assert.deepEqual(rooms.snapshot(), [
    {
      roomId,
      peers: [
        { peerId: "alice-01", peerName: "Alice" },
        { peerId: "bob-01", peerName: "Bob" },
      ],
    },
  ]);

  const aliceSawBobLeave = nextJsonMessage(alice);

  bob.send(
    JSON.stringify({
      kind: "leave-room",
      roomId,
      peerId: "bob-01",
    }),
  );

  assert.deepEqual(await aliceSawBobLeave, {
    kind: "peer-left",
    roomId,
    peerId: "bob-01",
  });
  await waitFor(() => rooms.getRoomSize(roomId) === 1);

  alice.send(
    JSON.stringify({
      kind: "leave-room",
      roomId,
      peerId: "alice-01",
    }),
  );

  await waitFor(() => rooms.roomCount === 0);
  assert.deepEqual(rooms.snapshot(), []);
});

test("cleans up membership and notifies remaining peers on socket close", async (t) => {
  const rooms = new RoomRegistry();
  const app = buildSignalingServer({ logger: false, rooms });
  let alice;
  let bob;

  t.after(async () => {
    alice?.terminate();
    bob?.terminate();
    await app.close();
  });

  await app.ready();

  alice = await app.injectWS(SIGNALING_PATH);
  bob = await app.injectWS(SIGNALING_PATH);

  alice.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "alice-01",
    }),
  );
  await waitFor(() => rooms.getRoomSize(roomId) === 1);

  const aliceSawBobJoin = nextJsonMessage(alice);

  bob.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "bob-01",
    }),
  );

  assert.deepEqual(await aliceSawBobJoin, {
    kind: "peer-joined",
    roomId,
    peerId: "bob-01",
  });
  await waitFor(() => rooms.getRoomSize(roomId) === 2);

  const aliceSawBobLeave = nextJsonMessage(alice);

  bob.terminate();

  assert.deepEqual(await aliceSawBobLeave, {
    kind: "peer-left",
    roomId,
    peerId: "bob-01",
  });
  await waitFor(() => rooms.getRoomSize(roomId) === 1);

  alice.terminate();

  await waitFor(() => rooms.roomCount === 0);
});

test("rejects duplicate peer IDs without changing room membership", async (t) => {
  const rooms = new RoomRegistry();
  const app = buildSignalingServer({ logger: false, rooms });
  let alice;
  let duplicateAlice;

  t.after(async () => {
    alice?.terminate();
    duplicateAlice?.terminate();
    await app.close();
  });

  await app.ready();

  alice = await app.injectWS(SIGNALING_PATH);
  duplicateAlice = await app.injectWS(SIGNALING_PATH);

  alice.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "alice-01",
    }),
  );
  await waitFor(() => rooms.getRoomSize(roomId) === 1);

  const duplicateError = nextJsonMessage(duplicateAlice);

  duplicateAlice.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "alice-01",
    }),
  );

  assert.deepEqual(await duplicateError, {
    kind: "error",
    code: "peer-id-taken",
    message: "A peer with that ID is already in the room.",
    requestKind: "join-room",
    roomId,
    peerId: "alice-01",
  });
  assert.deepEqual(rooms.snapshot(), [
    {
      roomId,
      peers: [{ peerId: "alice-01" }],
    },
  ]);
});

function nextJsonMessage(socket) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for WebSocket message."));
    }, 1000);

    const onMessage = (data) => {
      cleanup();
      resolve(JSON.parse(data.toString()));
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };

    const cleanup = () => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      socket.off("error", onError);
    };

    socket.once("message", onMessage);
    socket.once("error", onError);
  });
}

function waitFor(predicate) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const poll = () => {
      if (predicate()) {
        resolve();
        return;
      }

      if (Date.now() - startedAt > 1000) {
        reject(new Error("Timed out waiting for condition."));
        return;
      }

      setTimeout(poll, 5);
    };

    poll();
  });
}
