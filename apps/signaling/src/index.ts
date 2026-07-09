import websocket from "@fastify/websocket";
import {
  ClientToServerMessageSchema,
  IceSettingsSchema,
  ServerToClientMessageSchema,
  buildIceSettingsResponse,
  signalingMessageKinds,
  type ClientToServerMessage,
  type ErrorMessage,
  type PeerJoinedMessage,
  type PeerLeftMessage,
  type ServerToClientMessage,
  type SignalErrorCode,
  type SignalingMessageKind,
} from "@homertc/protocol";
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import { pathToFileURL } from "node:url";
import type { WebSocket } from "ws";

import { IceSettingsStore } from "./ice-settings.js";
import { RoomRegistry, type PeerSession } from "./rooms.js";

export const SIGNALING_PATH = "/signaling";
export const ICE_SETTINGS_PATH = "/api/ice-settings";

export type BuildSignalingServerOptions = {
  logger?: FastifyServerOptions["logger"];
  rooms?: RoomRegistry;
  iceSettingsStore?: IceSettingsStore;
};

const openSocketState = 1;
type ErrorRequestKind = Exclude<SignalingMessageKind, "error">;

export function buildSignalingServer(
  options: BuildSignalingServerOptions = {},
): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? true,
  });
  const rooms = options.rooms ?? new RoomRegistry();
  const iceSettingsStore = options.iceSettingsStore ?? new IceSettingsStore();

  app.addHook("onRequest", (request, reply, done) => {
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
    reply.header("Access-Control-Allow-Headers", "content-type");

    if (request.method === "OPTIONS") {
      void reply.code(204).send();
      return;
    }

    done();
  });

  void app.register(websocket);

  void app.register(async (routes) => {
    routes.get(ICE_SETTINGS_PATH, async (request, reply) => {
      try {
        return await iceSettingsStore.readResponse();
      } catch (error) {
        request.log.error(error, "failed to read ICE settings");
        return reply.code(500).send({
          error: "Could not read ICE settings.",
        });
      }
    });

    routes.put(ICE_SETTINGS_PATH, async (request, reply) => {
      const parsedSettings = IceSettingsSchema.safeParse(request.body);

      if (!parsedSettings.success) {
        return reply.code(400).send({
          error: "ICE settings must include a valid mode and coturn settings.",
        });
      }

      try {
        const settings = await iceSettingsStore.write(parsedSettings.data);

        return buildIceSettingsResponse(settings);
      } catch (error) {
        request.log.error(error, "failed to save ICE settings");
        return reply.code(500).send({
          error: "Could not save ICE settings.",
        });
      }
    });

    routes.get(SIGNALING_PATH, { websocket: true }, (socket, request) => {
      const log = request.log;

      log.info({ path: SIGNALING_PATH }, "signaling socket connected");

      socket.on("message", (rawMessage) => {
        const parsedMessage = parseClientMessage(rawMessage);

        if (!parsedMessage.ok) {
          sendError(socket, toErrorPayload("invalid-message", parsedMessage));
          log.warn(
            { requestKind: parsedMessage.requestKind },
            "invalid signaling message",
          );
          return;
        }

        handleClientMessage(socket, parsedMessage.message, rooms, log);
      });

      socket.on("close", () => {
        const result = rooms.leaveConnection(socket);

        if (result?.ok !== true) {
          log.info({ path: SIGNALING_PATH }, "signaling socket disconnected");
          return;
        }

        notifyPeerLeft(result.remainingPeers, {
          kind: "peer-left",
          roomId: result.roomId,
          peerId: result.peerId,
        });
        log.info(
          {
            roomId: result.roomId,
            peerId: result.peerId,
            roomDeleted: result.roomDeleted,
            roomSize: result.roomSize,
          },
          "peer disconnected",
        );
      });
    });

    routes.get("/health", async () => ({
      ok: true,
      rooms: rooms.roomCount,
    }));
  });

  return app;
}

function handleClientMessage(
  socket: WebSocket,
  message: ClientToServerMessage,
  rooms: RoomRegistry,
  log: FastifyBaseLogger,
): void {
  switch (message.kind) {
    case "join-room":
      handleJoinRoom(socket, message, rooms, log);
      return;
    case "leave-room":
      handleLeaveRoom(socket, message, rooms, log);
      return;
    case "offer":
    case "answer":
    case "ice-candidate":
      forwardPeerMessage(socket, message, rooms, log);
      return;
  }
}

function handleJoinRoom(
  socket: WebSocket,
  message: Extract<ClientToServerMessage, { kind: "join-room" }>,
  rooms: RoomRegistry,
  log: FastifyBaseLogger,
): void {
  const previousMembership = rooms.leaveConnection(socket);

  if (previousMembership?.ok === true) {
    notifyPeerLeft(previousMembership.remainingPeers, {
      kind: "peer-left",
      roomId: previousMembership.roomId,
      peerId: previousMembership.peerId,
    });
  }

  const result = rooms.join(socket, message);

  if (!result.ok) {
    sendError(socket, {
      code: result.code,
      message: result.message,
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.peerId,
    });
    log.warn(
      { roomId: message.roomId, peerId: message.peerId, code: result.code },
      "peer failed to join room",
    );
    return;
  }

  for (const existingPeer of result.existingPeers) {
    sendMessage(socket, {
      kind: "peer-joined",
      roomId: result.roomId,
      peerId: existingPeer.peerId,
      ...(existingPeer.peerName === undefined
        ? {}
        : { peerName: existingPeer.peerName }),
    });
  }

  notifyPeerJoined(result.existingPeers, {
    kind: "peer-joined",
    roomId: result.roomId,
    peerId: result.peerId,
    ...(result.peerName === undefined ? {} : { peerName: result.peerName }),
  });

  log.info(
    {
      roomId: result.roomId,
      peerId: result.peerId,
      roomSize: result.roomSize,
    },
    "peer joined room",
  );
}

function handleLeaveRoom(
  socket: WebSocket,
  message: Extract<ClientToServerMessage, { kind: "leave-room" }>,
  rooms: RoomRegistry,
  log: FastifyBaseLogger,
): void {
  const result = rooms.leave(socket, message.roomId, message.peerId);

  if (!result.ok) {
    sendError(socket, {
      code: result.code,
      message: result.message,
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.peerId,
    });
    log.warn(
      { roomId: message.roomId, peerId: message.peerId, code: result.code },
      "peer failed to leave room",
    );
    return;
  }

  notifyPeerLeft(result.remainingPeers, {
    kind: "peer-left",
    roomId: result.roomId,
    peerId: result.peerId,
  });
  log.info(
    {
      roomId: result.roomId,
      peerId: result.peerId,
      roomDeleted: result.roomDeleted,
      roomSize: result.roomSize,
    },
    "peer left room",
  );
}

function forwardPeerMessage(
  socket: WebSocket,
  message: Extract<
    ClientToServerMessage,
    { kind: "offer" | "answer" | "ice-candidate" }
  >,
  rooms: RoomRegistry,
  log: FastifyBaseLogger,
): void {
  const fromMembership = rooms.getConnectionMembership(socket);

  if (fromMembership === undefined) {
    sendError(socket, {
      code: "peer-not-found",
      message: "Sending peer is not joined on this connection.",
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.fromPeerId,
    });
    log.warn(
      {
        roomId: message.roomId,
        fromPeerId: message.fromPeerId,
        toPeerId: message.toPeerId,
        kind: message.kind,
      },
      "unjoined peer tried to send signaling message",
    );
    return;
  }

  if (fromMembership.roomId !== message.roomId) {
    sendError(socket, {
      code: "room-not-found",
      message: "Sending peer is not joined to that room.",
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.fromPeerId,
    });
    log.warn(
      {
        currentRoomId: fromMembership.roomId,
        roomId: message.roomId,
        fromPeerId: message.fromPeerId,
        toPeerId: message.toPeerId,
        kind: message.kind,
      },
      "peer tried to send signaling message outside current room",
    );
    return;
  }

  if (fromMembership.peerId !== message.fromPeerId) {
    sendError(socket, {
      code: "peer-not-found",
      message: "Sending peer is not joined on this connection.",
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.fromPeerId,
    });
    log.warn(
      {
        roomId: message.roomId,
        fromPeerId: message.fromPeerId,
        joinedPeerId: fromMembership.peerId,
        toPeerId: message.toPeerId,
        kind: message.kind,
      },
      "peer tried to send signaling message for another sender",
    );
    return;
  }

  const targetPeer = rooms.getPeer(message.roomId, message.toPeerId);

  if (targetPeer === undefined) {
    sendError(socket, {
      code: "peer-not-found",
      message: "Target peer is not in the room.",
      requestKind: message.kind,
      roomId: message.roomId,
      peerId: message.toPeerId,
    });
    log.warn(
      {
        roomId: message.roomId,
        fromPeerId: message.fromPeerId,
        toPeerId: message.toPeerId,
        kind: message.kind,
      },
      "target peer not found",
    );
    return;
  }

  sendMessage(targetPeer.socket, message);
  log.info(
    {
      roomId: message.roomId,
      fromPeerId: message.fromPeerId,
      toPeerId: message.toPeerId,
      kind: message.kind,
    },
    "forwarded signaling message",
  );
}

function notifyPeerJoined(
  peers: PeerSession[],
  message: PeerJoinedMessage,
): void {
  for (const peer of peers) {
    sendMessage(peer.socket, message);
  }
}

function notifyPeerLeft(peers: PeerSession[], message: PeerLeftMessage): void {
  for (const peer of peers) {
    sendMessage(peer.socket, message);
  }
}

function sendError(
  socket: WebSocket,
  error: {
    code: SignalErrorCode;
    message: string;
    requestKind?: ErrorRequestKind;
    roomId?: string;
    peerId?: string;
  },
): void {
  let message: ErrorMessage = {
    kind: "error",
    code: error.code,
    message: error.message,
  };

  if (error.requestKind !== undefined) {
    message = { ...message, requestKind: error.requestKind };
  }

  if (error.roomId !== undefined) {
    message = { ...message, roomId: error.roomId };
  }

  if (error.peerId !== undefined) {
    message = { ...message, peerId: error.peerId };
  }

  sendMessage(socket, message);
}

function sendMessage(
  socket: { readyState: number; send(data: string): void },
  message: ServerToClientMessage,
): void {
  if (socket.readyState !== openSocketState) {
    return;
  }

  const parsedMessage = ServerToClientMessageSchema.parse(message);
  socket.send(JSON.stringify(parsedMessage));
}

function parseClientMessage(
  rawMessage: WebSocket.RawData,
):
  | { ok: true; message: ClientToServerMessage }
  | {
      ok: false;
      message: string;
      requestKind?: ErrorRequestKind;
    } {
  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(rawMessage.toString());
  } catch {
    return {
      ok: false,
      message: "Message must be valid JSON.",
    };
  }

  const result = ClientToServerMessageSchema.safeParse(parsedJson);

  if (!result.success) {
    const requestKind = getRequestKind(parsedJson);

    if (requestKind === undefined) {
      return {
        ok: false,
        message: "Message does not match the signaling protocol.",
      };
    }

    return {
      ok: false,
      message: "Message does not match the signaling protocol.",
      requestKind,
    };
  }

  return {
    ok: true,
    message: result.data,
  };
}

function getRequestKind(message: unknown): ErrorRequestKind | undefined {
  if (
    typeof message !== "object" ||
    message === null ||
    !("kind" in message) ||
    typeof message.kind !== "string"
  ) {
    return undefined;
  }

  const kind = message.kind;

  if (
    kind === "error" ||
    !signalingMessageKinds.includes(kind as SignalingMessageKind)
  ) {
    return undefined;
  }

  return kind as ErrorRequestKind;
}

function toErrorPayload(
  code: SignalErrorCode,
  error: {
    message: string;
    requestKind?: ErrorRequestKind;
  },
): {
  code: SignalErrorCode;
  message: string;
  requestKind?: ErrorRequestKind;
} {
  if (error.requestKind === undefined) {
    return {
      code,
      message: error.message,
    };
  }

  return {
    code,
    message: error.message,
    requestKind: error.requestKind,
  };
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number.parseInt(process.env.PORT ?? "3001", 10);
  const host = process.env.HOST ?? "0.0.0.0";
  const app = buildSignalingServer();

  try {
    await app.listen({ host, port });
  } catch (error) {
    app.log.error(error, "failed to start signaling server");
    process.exit(1);
  }
}

export { RoomRegistry };
export { IceSettingsStore };
export type { PeerSession, RoomSnapshot } from "./rooms.js";
