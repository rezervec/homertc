import type {
  JoinRoomMessage,
  PeerId,
  PeerName,
  RoomId,
  SignalErrorCode,
} from "@homertc/protocol";

export type PeerSocket = {
  readyState: number;
  send(data: string): void;
};

export type PeerSession = {
  peerId: PeerId;
  peerName?: PeerName;
  socket: PeerSocket;
};

export type RoomSnapshot = {
  roomId: RoomId;
  peers: Array<{
    peerId: PeerId;
    peerName?: PeerName;
  }>;
};

type Room = {
  roomId: RoomId;
  peers: Map<PeerId, PeerSession>;
};

type Membership = {
  roomId: RoomId;
  peerId: PeerId;
};

export type JoinRoomResult =
  | {
      ok: true;
      roomId: RoomId;
      peerId: PeerId;
      peerName?: PeerName;
      existingPeers: PeerSession[];
      roomSize: number;
    }
  | {
      ok: false;
      code: Extract<SignalErrorCode, "peer-id-taken">;
      message: string;
    };

export type LeaveRoomResult =
  | {
      ok: true;
      roomId: RoomId;
      peerId: PeerId;
      remainingPeers: PeerSession[];
      roomDeleted: boolean;
      roomSize: number;
    }
  | {
      ok: false;
      code: Extract<SignalErrorCode, "room-not-found" | "peer-not-found">;
      message: string;
    };

export class RoomRegistry {
  private readonly rooms = new Map<RoomId, Room>();
  private readonly memberships = new Map<PeerSocket, Membership>();

  get roomCount(): number {
    return this.rooms.size;
  }

  getRoomSize(roomId: RoomId): number {
    return this.rooms.get(roomId)?.peers.size ?? 0;
  }

  getPeer(roomId: RoomId, peerId: PeerId): PeerSession | undefined {
    return this.rooms.get(roomId)?.peers.get(peerId);
  }

  getConnectionMembership(socket: PeerSocket): Membership | undefined {
    return this.memberships.get(socket);
  }

  join(socket: PeerSocket, message: JoinRoomMessage): JoinRoomResult {
    const room = this.getOrCreateRoom(message.roomId);

    if (room.peers.has(message.peerId)) {
      return {
        ok: false,
        code: "peer-id-taken",
        message: "A peer with that ID is already in the room.",
      };
    }

    const existingPeers = [...room.peers.values()];
    const peer: PeerSession = {
      peerId: message.peerId,
      socket,
      ...(message.peerName === undefined ? {} : { peerName: message.peerName }),
    };

    room.peers.set(message.peerId, peer);
    this.memberships.set(socket, {
      roomId: message.roomId,
      peerId: message.peerId,
    });

    return {
      ok: true,
      roomId: message.roomId,
      peerId: message.peerId,
      ...(message.peerName === undefined ? {} : { peerName: message.peerName }),
      existingPeers,
      roomSize: room.peers.size,
    };
  }

  leave(socket: PeerSocket, roomId: RoomId, peerId: PeerId): LeaveRoomResult {
    const membership = this.memberships.get(socket);

    if (membership?.roomId !== roomId || membership.peerId !== peerId) {
      return {
        ok: false,
        code: "peer-not-found",
        message: "That peer is not joined on this connection.",
      };
    }

    return this.removePeer(roomId, peerId);
  }

  leaveConnection(socket: PeerSocket): LeaveRoomResult | undefined {
    const membership = this.memberships.get(socket);

    if (membership === undefined) {
      return undefined;
    }

    return this.removePeer(membership.roomId, membership.peerId);
  }

  snapshot(): RoomSnapshot[] {
    return [...this.rooms.values()].map((room) => ({
      roomId: room.roomId,
      peers: [...room.peers.values()].map((peer) => ({
        peerId: peer.peerId,
        ...(peer.peerName === undefined ? {} : { peerName: peer.peerName }),
      })),
    }));
  }

  private getOrCreateRoom(roomId: RoomId): Room {
    let room = this.rooms.get(roomId);

    if (room === undefined) {
      room = {
        roomId,
        peers: new Map(),
      };
      this.rooms.set(roomId, room);
    }

    return room;
  }

  private removePeer(roomId: RoomId, peerId: PeerId): LeaveRoomResult {
    const room = this.rooms.get(roomId);

    if (room === undefined) {
      return {
        ok: false,
        code: "room-not-found",
        message: "That room does not exist.",
      };
    }

    const peer = room.peers.get(peerId);

    if (peer === undefined) {
      return {
        ok: false,
        code: "peer-not-found",
        message: "That peer is not in the room.",
      };
    }

    room.peers.delete(peerId);
    this.memberships.delete(peer.socket);

    const remainingPeers = [...room.peers.values()];
    const roomDeleted = remainingPeers.length === 0;

    if (roomDeleted) {
      this.rooms.delete(roomId);
    }

    return {
      ok: true,
      roomId,
      peerId,
      remainingPeers,
      roomDeleted,
      roomSize: remainingPeers.length,
    };
  }
}
