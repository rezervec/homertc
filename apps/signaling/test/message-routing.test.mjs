import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSignalingServer,
  RoomRegistry,
  SIGNALING_PATH,
} from "../dist/index.js";

const roomId = "family-room";
const otherRoomId = "side-room";

test("routes offer, answer, and ICE candidate messages to the target peer", async (t) => {
  const { app, rooms, sockets } = createHarness(t);

  await app.ready();

  const { alice, bob } = await joinPair(app, rooms, sockets);

  await assertRoutesOnlyToTarget({
    from: alice,
    to: bob,
    message: {
      kind: "offer",
      roomId,
      fromPeerId: "alice-01",
      toPeerId: "bob-01",
      offer: {
        type: "offer",
        sdp: "v=0\r\n",
      },
    },
  });

  await assertRoutesOnlyToTarget({
    from: bob,
    to: alice,
    message: {
      kind: "answer",
      roomId,
      fromPeerId: "bob-01",
      toPeerId: "alice-01",
      answer: {
        type: "answer",
        sdp: "v=0\r\n",
      },
    },
  });

  await assertRoutesOnlyToTarget({
    from: alice,
    to: bob,
    message: {
      kind: "ice-candidate",
      roomId,
      fromPeerId: "alice-01",
      toPeerId: "bob-01",
      candidate: {
        candidate: "candidate:0 1 UDP 2122252543 192.0.2.1 54321 typ host",
        sdpMid: "0",
        sdpMLineIndex: 0,
        usernameFragment: "ufrag",
      },
    },
  });
});

test("rejects invalid negotiation payloads without forwarding them", async (t) => {
  const { app, rooms, sockets } = createHarness(t);

  await app.ready();

  const { alice, bob } = await joinPair(app, rooms, sockets);
  const aliceError = nextJsonMessage(alice);
  const bobQuiet = expectNoJsonMessage(bob);

  alice.send(
    JSON.stringify({
      kind: "offer",
      roomId,
      fromPeerId: "alice-01",
      toPeerId: "bob-01",
      offer: {
        type: "answer",
        sdp: "v=0\r\n",
      },
    }),
  );

  assert.deepEqual(await aliceError, {
    kind: "error",
    code: "invalid-message",
    message: "Message does not match the signaling protocol.",
    requestKind: "offer",
  });
  await bobQuiet;
});

test("returns a safe error when the target peer is unknown", async (t) => {
  const { app, rooms, sockets } = createHarness(t);

  await app.ready();

  const { alice, bob } = await joinPair(app, rooms, sockets);
  const aliceError = nextJsonMessage(alice);
  const bobQuiet = expectNoJsonMessage(bob);

  alice.send(
    JSON.stringify({
      kind: "offer",
      roomId,
      fromPeerId: "alice-01",
      toPeerId: "charlie-01",
      offer: {
        type: "offer",
        sdp: "v=0\r\n",
      },
    }),
  );

  assert.deepEqual(await aliceError, {
    kind: "error",
    code: "peer-not-found",
    message: "Target peer is not in the room.",
    requestKind: "offer",
    roomId,
    peerId: "charlie-01",
  });
  await bobQuiet;
});

test("rejects messages outside the sender connection's current room", async (t) => {
  const { app, rooms, sockets } = createHarness(t);

  await app.ready();

  const { alice, bob } = await joinPair(app, rooms, sockets);
  const aliceError = nextJsonMessage(alice);
  const bobQuiet = expectNoJsonMessage(bob);

  alice.send(
    JSON.stringify({
      kind: "offer",
      roomId: otherRoomId,
      fromPeerId: "alice-01",
      toPeerId: "bob-01",
      offer: {
        type: "offer",
        sdp: "v=0\r\n",
      },
    }),
  );

  assert.deepEqual(await aliceError, {
    kind: "error",
    code: "room-not-found",
    message: "Sending peer is not joined to that room.",
    requestKind: "offer",
    roomId: otherRoomId,
    peerId: "alice-01",
  });
  await bobQuiet;
});

function createHarness(t) {
  const rooms = new RoomRegistry();
  const app = buildSignalingServer({ logger: false, rooms });
  const sockets = [];

  t.after(async () => {
    for (const socket of sockets) {
      socket.terminate();
    }

    await app.close();
  });

  return {
    app,
    rooms,
    sockets,
  };
}

async function joinPair(app, rooms, sockets) {
  const alice = await app.injectWS(SIGNALING_PATH);
  const bob = await app.injectWS(SIGNALING_PATH);

  sockets.push(alice, bob);

  alice.send(
    JSON.stringify({
      kind: "join-room",
      roomId,
      peerId: "alice-01",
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
    }),
  );

  assert.deepEqual(await aliceSawBobJoin, {
    kind: "peer-joined",
    roomId,
    peerId: "bob-01",
  });
  assert.deepEqual(await bobSawAliceJoin, {
    kind: "peer-joined",
    roomId,
    peerId: "alice-01",
  });
  await waitFor(() => rooms.getRoomSize(roomId) === 2);

  return {
    alice,
    bob,
  };
}

async function assertRoutesOnlyToTarget({ from, to, message }) {
  const targetMessage = nextJsonMessage(to);
  const senderQuiet = expectNoJsonMessage(from);

  from.send(JSON.stringify(message));

  assert.deepEqual(await targetMessage, message);
  await senderQuiet;
}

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

function expectNoJsonMessage(socket) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      resolve();
    }, 50);

    const onMessage = (data) => {
      cleanup();
      reject(
        new Error(`Expected no WebSocket message, got ${data.toString()}.`),
      );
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
