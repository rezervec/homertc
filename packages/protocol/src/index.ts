import { z } from "zod";

export const signalingMessageKinds = [
  "join-room",
  "leave-room",
  "peer-joined",
  "peer-left",
  "offer",
  "answer",
  "ice-candidate",
  "error",
] as const;

export const SignalingMessageKindSchema = z.enum(signalingMessageKinds);
export type SignalingMessageKind = z.infer<typeof SignalingMessageKindSchema>;

export const SignalErrorCodeSchema = z.enum([
  "invalid-message",
  "room-not-found",
  "room-full",
  "peer-not-found",
  "peer-id-taken",
  "internal-error",
]);
export type SignalErrorCode = z.infer<typeof SignalErrorCodeSchema>;

export const RoomIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, {
    message:
      "Room IDs may contain letters, numbers, dots, underscores, and hyphens.",
  });
export type RoomId = z.infer<typeof RoomIdSchema>;

export const PeerIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, {
    message:
      "Peer IDs may contain letters, numbers, dots, underscores, and hyphens.",
  });
export type PeerId = z.infer<typeof PeerIdSchema>;

export const PeerNameSchema = z.string().min(1).max(80);
export type PeerName = z.infer<typeof PeerNameSchema>;

export const SessionOfferSchema = z
  .object({
    type: z.literal("offer"),
    sdp: z.string().min(1),
  })
  .strict();
export type SessionOffer = z.infer<typeof SessionOfferSchema>;

export const SessionAnswerSchema = z
  .object({
    type: z.literal("answer"),
    sdp: z.string().min(1),
  })
  .strict();
export type SessionAnswer = z.infer<typeof SessionAnswerSchema>;

export const IceCandidateSchema = z
  .object({
    candidate: z.string(),
    sdpMid: z.string().nullable().optional(),
    sdpMLineIndex: z.number().int().nonnegative().nullable().optional(),
    usernameFragment: z.string().nullable().optional(),
  })
  .strict();
export type IceCandidate = z.infer<typeof IceCandidateSchema>;

export const iceServerModes = [
  "google-stun",
  "coturn",
  "google-stun-coturn",
] as const;

export const IceServerModeSchema = z.enum(iceServerModes);
export type IceServerMode = z.infer<typeof IceServerModeSchema>;

export const CoturnSettingsSchema = z
  .object({
    urls: z.array(z.string().min(1)).default([]),
    username: z.string().default(""),
    credential: z.string().default(""),
  })
  .strict();
export type CoturnSettings = z.infer<typeof CoturnSettingsSchema>;

export const IceSettingsSchema = z
  .object({
    mode: IceServerModeSchema,
    coturn: CoturnSettingsSchema.default({
      urls: [],
      username: "",
      credential: "",
    }),
  })
  .strict();
export type IceSettings = z.infer<typeof IceSettingsSchema>;

export const IceServerSchema = z
  .object({
    urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
    username: z.string().min(1).optional(),
    credential: z.string().min(1).optional(),
  })
  .strict();
export type IceServer = z.infer<typeof IceServerSchema>;

export const IceSettingsResponseSchema = z
  .object({
    settings: IceSettingsSchema,
    iceServers: z.array(IceServerSchema),
    warnings: z.array(z.string()),
  })
  .strict();
export type IceSettingsResponse = z.infer<typeof IceSettingsResponseSchema>;

export const defaultIceSettings: IceSettings = {
  mode: "google-stun",
  coturn: {
    urls: [],
    username: "",
    credential: "",
  },
};

export const googleStunIceServer: IceServer = {
  urls: "stun:stun.l.google.com:19302",
};

export function normalizeIceSettings(settings: IceSettings): IceSettings {
  return {
    mode: settings.mode,
    coturn: {
      urls: settings.coturn.urls
        .map((url) => url.trim())
        .filter((url) => url.length > 0),
      username: settings.coturn.username.trim(),
      credential: settings.coturn.credential.trim(),
    },
  };
}

export function modeUsesCoturn(mode: IceServerMode): boolean {
  return mode === "coturn" || mode === "google-stun-coturn";
}

export function hasCompleteCoturnSettings(settings: IceSettings): boolean {
  const normalizedSettings = normalizeIceSettings(settings);

  return (
    normalizedSettings.coturn.urls.length > 0 &&
    normalizedSettings.coturn.username.length > 0 &&
    normalizedSettings.coturn.credential.length > 0
  );
}

export function getIceSettingsWarnings(settings: IceSettings): string[] {
  const normalizedSettings = normalizeIceSettings(settings);

  if (
    modeUsesCoturn(normalizedSettings.mode) &&
    !hasCompleteCoturnSettings(normalizedSettings)
  ) {
    return ["coturn mode is selected, but coturn settings are incomplete."];
  }

  return [];
}

export function buildIceServers(settings: IceSettings): IceServer[] {
  const normalizedSettings = normalizeIceSettings(settings);
  const iceServers: IceServer[] = [];

  if (
    normalizedSettings.mode === "google-stun" ||
    normalizedSettings.mode === "google-stun-coturn"
  ) {
    iceServers.push(googleStunIceServer);
  }

  if (
    modeUsesCoturn(normalizedSettings.mode) &&
    hasCompleteCoturnSettings(normalizedSettings)
  ) {
    iceServers.push({
      urls: normalizedSettings.coturn.urls,
      username: normalizedSettings.coturn.username,
      credential: normalizedSettings.coturn.credential,
    });
  }

  return iceServers;
}

export function buildIceSettingsResponse(
  settings: IceSettings,
): IceSettingsResponse {
  const normalizedSettings = normalizeIceSettings(settings);

  return IceSettingsResponseSchema.parse({
    settings: normalizedSettings,
    iceServers: buildIceServers(normalizedSettings),
    warnings: getIceSettingsWarnings(normalizedSettings),
  });
}

export const JoinRoomMessageSchema = z
  .object({
    kind: z.literal("join-room"),
    roomId: RoomIdSchema,
    peerId: PeerIdSchema,
    peerName: PeerNameSchema.optional(),
  })
  .strict();
export type JoinRoomMessage = z.infer<typeof JoinRoomMessageSchema>;

export const LeaveRoomMessageSchema = z
  .object({
    kind: z.literal("leave-room"),
    roomId: RoomIdSchema,
    peerId: PeerIdSchema,
  })
  .strict();
export type LeaveRoomMessage = z.infer<typeof LeaveRoomMessageSchema>;

export const PeerJoinedMessageSchema = z
  .object({
    kind: z.literal("peer-joined"),
    roomId: RoomIdSchema,
    peerId: PeerIdSchema,
    peerName: PeerNameSchema.optional(),
  })
  .strict();
export type PeerJoinedMessage = z.infer<typeof PeerJoinedMessageSchema>;

export const PeerLeftMessageSchema = z
  .object({
    kind: z.literal("peer-left"),
    roomId: RoomIdSchema,
    peerId: PeerIdSchema,
  })
  .strict();
export type PeerLeftMessage = z.infer<typeof PeerLeftMessageSchema>;

export const OfferMessageSchema = z
  .object({
    kind: z.literal("offer"),
    roomId: RoomIdSchema,
    fromPeerId: PeerIdSchema,
    toPeerId: PeerIdSchema,
    offer: SessionOfferSchema,
  })
  .strict();
export type OfferMessage = z.infer<typeof OfferMessageSchema>;

export const AnswerMessageSchema = z
  .object({
    kind: z.literal("answer"),
    roomId: RoomIdSchema,
    fromPeerId: PeerIdSchema,
    toPeerId: PeerIdSchema,
    answer: SessionAnswerSchema,
  })
  .strict();
export type AnswerMessage = z.infer<typeof AnswerMessageSchema>;

export const IceCandidateMessageSchema = z
  .object({
    kind: z.literal("ice-candidate"),
    roomId: RoomIdSchema,
    fromPeerId: PeerIdSchema,
    toPeerId: PeerIdSchema,
    candidate: IceCandidateSchema,
  })
  .strict();
export type IceCandidateMessage = z.infer<typeof IceCandidateMessageSchema>;

export const ErrorMessageSchema = z
  .object({
    kind: z.literal("error"),
    code: SignalErrorCodeSchema,
    message: z.string().min(1).max(500),
    requestKind: SignalingMessageKindSchema.exclude(["error"]).optional(),
    roomId: RoomIdSchema.optional(),
    peerId: PeerIdSchema.optional(),
  })
  .strict();
export type ErrorMessage = z.infer<typeof ErrorMessageSchema>;

export const ClientToServerMessageSchema = z.discriminatedUnion("kind", [
  JoinRoomMessageSchema,
  LeaveRoomMessageSchema,
  OfferMessageSchema,
  AnswerMessageSchema,
  IceCandidateMessageSchema,
]);
export type ClientToServerMessage = z.infer<typeof ClientToServerMessageSchema>;

export const ServerToClientMessageSchema = z.discriminatedUnion("kind", [
  PeerJoinedMessageSchema,
  PeerLeftMessageSchema,
  OfferMessageSchema,
  AnswerMessageSchema,
  IceCandidateMessageSchema,
  ErrorMessageSchema,
]);
export type ServerToClientMessage = z.infer<typeof ServerToClientMessageSchema>;

export const SignalingMessageSchema = z.discriminatedUnion("kind", [
  JoinRoomMessageSchema,
  LeaveRoomMessageSchema,
  PeerJoinedMessageSchema,
  PeerLeftMessageSchema,
  OfferMessageSchema,
  AnswerMessageSchema,
  IceCandidateMessageSchema,
  ErrorMessageSchema,
]);
export type SignalingMessage = z.infer<typeof SignalingMessageSchema>;
