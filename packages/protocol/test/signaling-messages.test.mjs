import assert from "node:assert/strict";
import test from "node:test";

import {
  ClientToServerMessageSchema,
  ServerToClientMessageSchema,
  SignalingMessageSchema,
  signalingMessageKinds,
} from "../dist/index.js";

const roomId = "family-room";
const alicePeerId = "alice-01";
const bobPeerId = "bob-01";

const validMessages = [
  {
    kind: "join-room",
    roomId,
    peerId: alicePeerId,
    peerName: "Alice",
  },
  {
    kind: "leave-room",
    roomId,
    peerId: alicePeerId,
  },
  {
    kind: "peer-joined",
    roomId,
    peerId: bobPeerId,
    peerName: "Bob",
  },
  {
    kind: "peer-left",
    roomId,
    peerId: bobPeerId,
  },
  {
    kind: "offer",
    roomId,
    fromPeerId: alicePeerId,
    toPeerId: bobPeerId,
    offer: {
      type: "offer",
      sdp: "v=0\r\n",
    },
  },
  {
    kind: "answer",
    roomId,
    fromPeerId: bobPeerId,
    toPeerId: alicePeerId,
    answer: {
      type: "answer",
      sdp: "v=0\r\n",
    },
  },
  {
    kind: "ice-candidate",
    roomId,
    fromPeerId: alicePeerId,
    toPeerId: bobPeerId,
    candidate: {
      candidate: "candidate:0 1 UDP 2122252543 192.0.2.1 54321 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
      usernameFragment: "ufrag",
    },
  },
  {
    kind: "error",
    code: "peer-not-found",
    message: "Target peer is no longer in the room.",
    requestKind: "offer",
    roomId,
    peerId: alicePeerId,
  },
];

const invalidMessages = [
  {
    kind: "join-room",
    roomId,
  },
  {
    kind: "join-room",
    roomId: "bad room",
    peerId: alicePeerId,
  },
  {
    kind: "peer-left",
    roomId,
    peerId: "",
  },
  {
    kind: "offer",
    roomId,
    fromPeerId: alicePeerId,
    toPeerId: bobPeerId,
    offer: {
      type: "answer",
      sdp: "v=0\r\n",
    },
  },
  {
    kind: "answer",
    roomId,
    fromPeerId: bobPeerId,
    toPeerId: alicePeerId,
  },
  {
    kind: "ice-candidate",
    roomId,
    fromPeerId: alicePeerId,
    toPeerId: bobPeerId,
    candidate: {
      candidate: 42,
    },
  },
  {
    kind: "error",
    code: "not-readable",
    message: "Unknown error code.",
  },
  {
    kind: "chat-message",
    roomId,
    peerId: alicePeerId,
  },
];

test("defines every public signaling message kind", () => {
  assert.deepEqual(signalingMessageKinds, [
    "join-room",
    "leave-room",
    "peer-joined",
    "peer-left",
    "offer",
    "answer",
    "ice-candidate",
    "error",
  ]);
});

test("accepts valid signaling messages", () => {
  for (const message of validMessages) {
    const result = SignalingMessageSchema.safeParse(message);

    assert.equal(result.success, true, `${message.kind} should be valid`);
  }
});

test("rejects invalid signaling messages", () => {
  for (const message of invalidMessages) {
    const result = SignalingMessageSchema.safeParse(message);

    assert.equal(result.success, false, `${message.kind} should be invalid`);
  }
});

test("separates client-to-server and server-to-client lifecycle messages", () => {
  const joinRoom = {
    kind: "join-room",
    roomId,
    peerId: alicePeerId,
  };
  const peerJoined = {
    kind: "peer-joined",
    roomId,
    peerId: alicePeerId,
  };

  assert.equal(ClientToServerMessageSchema.safeParse(joinRoom).success, true);
  assert.equal(ServerToClientMessageSchema.safeParse(joinRoom).success, false);
  assert.equal(ServerToClientMessageSchema.safeParse(peerJoined).success, true);
  assert.equal(
    ClientToServerMessageSchema.safeParse(peerJoined).success,
    false,
  );
});
