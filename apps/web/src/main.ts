import "./styles.css";

import {
  IceSettingsResponseSchema,
  IceSettingsSchema,
  buildIceSettingsResponse,
  defaultIceSettings,
  getIceSettingsWarnings,
  type IceServer,
  type IceServerMode,
  type IceSettings,
  type IceSettingsResponse,
} from "@homertc/protocol";

type ConnectionState = "idle" | "joining" | "joined" | "disconnected";
type PermissionStateName = "unknown" | "prompt" | "granted" | "denied";
type IceSettingsStatus = "loading" | "ready" | "saving" | "error";

type PeerJoinedMessage = {
  kind: "peer-joined";
  roomId: string;
  peerId: string;
  peerName?: string;
};

type PeerLeftMessage = {
  kind: "peer-left";
  roomId: string;
  peerId: string;
};

type OfferMessage = {
  kind: "offer";
  roomId: string;
  fromPeerId: string;
  toPeerId: string;
  offer: {
    type: "offer";
    sdp: string;
  };
};

type AnswerMessage = {
  kind: "answer";
  roomId: string;
  fromPeerId: string;
  toPeerId: string;
  answer: {
    type: "answer";
    sdp: string;
  };
};

type IceCandidatePayload = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};

type IceCandidateMessage = {
  kind: "ice-candidate";
  roomId: string;
  fromPeerId: string;
  toPeerId: string;
  candidate: IceCandidatePayload;
};

type ErrorMessage = {
  kind: "error";
  code: string;
  message: string;
  requestKind?: string;
  roomId?: string;
  peerId?: string;
};

type ServerMessage =
  | PeerJoinedMessage
  | PeerLeftMessage
  | OfferMessage
  | AnswerMessage
  | IceCandidateMessage
  | ErrorMessage;

type ClientMessage =
  | {
      kind: "join-room";
      roomId: string;
      peerId: string;
      peerName?: string;
    }
  | {
      kind: "leave-room";
      roomId: string;
      peerId: string;
    }
  | OfferMessage
  | AnswerMessage
  | IceCandidateMessage;

type MediaStatus =
  | "not-requested"
  | "requesting"
  | "ready"
  | "blocked"
  | "unavailable";

type PeerRecord = {
  peerId: string;
  peerName?: string;
  connectionState: RTCPeerConnectionState | "waiting";
  remoteStream?: MediaStream;
};

type PeerConnectionState = {
  peerId: string;
  connection: RTCPeerConnection;
  pendingCandidates: IceCandidatePayload[];
  remoteStream: MediaStream;
};

const roomIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const peerId = getOrCreatePeerId();
const peers = new Map<string, PeerRecord>();
const peerConnections = new Map<string, PeerConnectionState>();

let connectionState: ConnectionState = "idle";
let mediaStatus: MediaStatus = "not-requested";
let cameraPermission: PermissionStateName = "unknown";
let microphonePermission: PermissionStateName = "unknown";
let activeRoomId: string | undefined;
let socket: WebSocket | undefined;
let localStream: MediaStream | undefined;
let isIntentionalDisconnect = false;
let microphoneEnabled = true;
let cameraEnabled = true;
let iceSettingsStatus: IceSettingsStatus = "loading";
let iceSettingsStatusMessage = "Loading ICE settings";
let iceSettingsResponse: IceSettingsResponse =
  buildIceSettingsResponse(defaultIceSettings);

const app = document.querySelector<HTMLDivElement>("#app");

if (app === null) {
  throw new Error("App root was not found.");
}

app.innerHTML = `
  <main class="app-shell">
    <header class="topbar">
      <div>
        <p class="eyebrow">HomeRTC</p>
        <h1>Private room console</h1>
      </div>
      <div class="connection-pill" data-state="idle" id="connection-pill">Offline</div>
    </header>

    <section class="workspace" aria-label="Room controls and video">
      <form class="control-panel" id="room-form">
        <div class="field-group">
          <label for="room-input">Room</label>
          <input
            id="room-input"
            name="room"
            autocomplete="off"
            spellcheck="false"
            maxlength="128"
            placeholder="family-room"
            required
          />
        </div>

        <div class="field-group">
          <label for="name-input">Name</label>
          <input
            id="name-input"
            name="name"
            autocomplete="name"
            maxlength="80"
            placeholder="This device"
          />
        </div>

        <div class="button-row">
          <button class="primary-button" id="join-button" type="submit">Join</button>
          <button class="secondary-button" id="leave-button" type="button" disabled>Leave</button>
        </div>

        <div class="status-grid" aria-label="Connection status">
          <div>
            <span>Signaling</span>
            <strong id="signaling-status">Idle</strong>
          </div>
          <div>
            <span>Camera</span>
            <strong id="camera-status">Unknown</strong>
          </div>
          <div>
            <span>Microphone</span>
            <strong id="microphone-status">Unknown</strong>
          </div>
        </div>

        <div class="media-controls" aria-label="Media controls">
          <button
            class="media-toggle"
            id="microphone-toggle"
            type="button"
            data-state="missing"
            disabled
          >
            No microphone
          </button>
          <button
            class="media-toggle"
            id="camera-toggle"
            type="button"
            data-state="missing"
            disabled
          >
            No camera
          </button>
        </div>

        <section class="settings-panel" aria-label="ICE server settings">
          <div class="section-heading">
            <h2>ICE settings</h2>
            <span id="ice-settings-mode">Loading</span>
          </div>

          <div class="mode-control" role="radiogroup" aria-label="ICE mode">
            <label>
              <input type="radio" name="ice-mode" value="google-stun" />
              <span>Google STUN</span>
            </label>
            <label>
              <input type="radio" name="ice-mode" value="coturn" />
              <span>coturn</span>
            </label>
            <label>
              <input type="radio" name="ice-mode" value="google-stun-coturn" />
              <span>Google STUN + coturn</span>
            </label>
          </div>

          <div class="field-group">
            <label for="coturn-urls-input">coturn URLs</label>
            <textarea
              id="coturn-urls-input"
              spellcheck="false"
              rows="3"
              placeholder="turn:turn.example.lan:3478?transport=udp"
            ></textarea>
          </div>

          <div class="field-group">
            <label for="coturn-username-input">coturn username</label>
            <input
              id="coturn-username-input"
              autocomplete="off"
              spellcheck="false"
              placeholder="home-user"
            />
          </div>

          <div class="field-group">
            <label for="coturn-credential-input">coturn credential</label>
            <input
              id="coturn-credential-input"
              autocomplete="off"
              spellcheck="false"
              type="password"
              placeholder="turn password"
            />
          </div>

          <button
            class="secondary-button"
            id="save-ice-settings-button"
            type="button"
          >
            Save ICE settings
          </button>

          <p
            class="settings-status"
            id="ice-settings-status"
            aria-live="polite"
          ></p>
          <p
            class="warning-message"
            id="ice-settings-warning"
            role="alert"
            aria-live="polite"
            hidden
          ></p>
        </section>

        <div class="peer-panel">
          <div class="section-heading">
            <h2>Room peers</h2>
            <span id="peer-count">0</span>
          </div>
          <ul class="peer-list" id="peer-list"></ul>
        </div>

        <p class="error-message" id="error-message" role="alert" aria-live="polite" hidden></p>
      </form>

      <section class="video-column">
        <section class="preview-panel" aria-label="Local media preview">
          <div class="video-frame">
            <video id="local-video" autoplay muted playsinline></video>
            <div class="video-placeholder" id="video-placeholder">
              <strong id="video-placeholder-title">Local preview</strong>
              <span id="video-placeholder-detail">Camera and microphone are off</span>
            </div>
          </div>
          <div class="preview-footer">
            <span id="media-status">Media not requested</span>
            <span id="room-status">No room joined</span>
          </div>
        </section>

        <section class="remote-panel" aria-label="Remote peer video">
          <div class="section-heading">
            <h2>Remote video</h2>
            <span id="remote-count">0</span>
          </div>
          <div class="remote-grid" id="remote-grid"></div>
        </section>
      </section>
    </section>
  </main>
`;

const roomForm = getElement<HTMLFormElement>("room-form");
const roomInput = getElement<HTMLInputElement>("room-input");
const nameInput = getElement<HTMLInputElement>("name-input");
const joinButton = getElement<HTMLButtonElement>("join-button");
const leaveButton = getElement<HTMLButtonElement>("leave-button");
const connectionPill = getElement<HTMLDivElement>("connection-pill");
const signalingStatus = getElement<HTMLElement>("signaling-status");
const cameraStatus = getElement<HTMLElement>("camera-status");
const microphoneStatus = getElement<HTMLElement>("microphone-status");
const errorMessage = getElement<HTMLParagraphElement>("error-message");
const localVideo = getElement<HTMLVideoElement>("local-video");
const videoPlaceholder = getElement<HTMLDivElement>("video-placeholder");
const videoPlaceholderTitle = getElement<HTMLElement>("video-placeholder-title");
const videoPlaceholderDetail = getElement<HTMLElement>(
  "video-placeholder-detail",
);
const peerList = getElement<HTMLUListElement>("peer-list");
const peerCount = getElement<HTMLSpanElement>("peer-count");
const remoteGrid = getElement<HTMLDivElement>("remote-grid");
const remoteCount = getElement<HTMLSpanElement>("remote-count");
const mediaStatusText = getElement<HTMLSpanElement>("media-status");
const roomStatus = getElement<HTMLSpanElement>("room-status");
const microphoneToggle = getElement<HTMLButtonElement>("microphone-toggle");
const cameraToggle = getElement<HTMLButtonElement>("camera-toggle");
const iceModeInputs = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="ice-mode"]'),
];
const iceSettingsMode = getElement<HTMLSpanElement>("ice-settings-mode");
const coturnUrlsInput = getElement<HTMLTextAreaElement>("coturn-urls-input");
const coturnUsernameInput = getElement<HTMLInputElement>(
  "coturn-username-input",
);
const coturnCredentialInput = getElement<HTMLInputElement>(
  "coturn-credential-input",
);
const saveIceSettingsButton = getElement<HTMLButtonElement>(
  "save-ice-settings-button",
);
const iceSettingsStatusText = getElement<HTMLParagraphElement>(
  "ice-settings-status",
);
const iceSettingsWarning = getElement<HTMLParagraphElement>(
  "ice-settings-warning",
);

roomInput.value = window.localStorage.getItem("homertc:last-room") ?? "";
nameInput.value = window.localStorage.getItem("homertc:display-name") ?? "";
setIceSettingsFormValues(iceSettingsResponse.settings);

roomForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void joinRoom();
});
leaveButton.addEventListener("click", () => {
  leaveRoom();
});
microphoneToggle.addEventListener("click", () => {
  toggleLocalMedia("audio");
});
cameraToggle.addEventListener("click", () => {
  toggleLocalMedia("video");
});
for (const input of iceModeInputs) {
  input.addEventListener("change", () => {
    renderIceSettingsPanel();
  });
}
coturnUrlsInput.addEventListener("input", () => {
  renderIceSettingsPanel();
});
coturnUsernameInput.addEventListener("input", () => {
  renderIceSettingsPanel();
});
coturnCredentialInput.addEventListener("input", () => {
  renderIceSettingsPanel();
});
saveIceSettingsButton.addEventListener("click", () => {
  void saveIceSettings();
});
window.addEventListener("beforeunload", () => {
  leaveRoom({ stopMedia: true });
});

void loadIceSettings();
void refreshPermissionState();
render();

async function joinRoom(): Promise<void> {
  const roomId = roomInput.value.trim();
  const peerName = nameInput.value.trim();

  clearError();

  if (!roomIdPattern.test(roomId)) {
    showError(
      "Room names may contain letters, numbers, dots, underscores, and hyphens.",
    );
    roomInput.focus();
    return;
  }

  if (peerName.length > 80) {
    showError("Names must be 80 characters or fewer.");
    nameInput.focus();
    return;
  }

  if (!("RTCPeerConnection" in window)) {
    showError("WebRTC is not available in this browser.");
    return;
  }

  await loadIceSettings();

  connectionState = "joining";
  mediaStatus = "requesting";
  activeRoomId = roomId;
  peers.clear();
  cleanupAllPeerConnections();
  render();

  try {
    await startLocalPreview();
    await connectSignaling(roomId, peerName);
    connectionState = "joined";
    window.localStorage.setItem("homertc:last-room", roomId);

    if (peerName.length > 0) {
      window.localStorage.setItem("homertc:display-name", peerName);
    } else {
      window.localStorage.removeItem("homertc:display-name");
    }
  } catch (error) {
    leaveRoom({ stopMedia: true });
    connectionState = "idle";
    showError(getReadableError(error));
  } finally {
    await refreshPermissionState();
    render();
  }
}

async function startLocalPreview(): Promise<void> {
  if (!("mediaDevices" in navigator) || navigator.mediaDevices === undefined) {
    mediaStatus = "unavailable";
    throw new Error("Media devices are not available in this browser.");
  }

  try {
    microphoneEnabled = true;
    cameraEnabled = true;
    localStream = await requestLocalStream();
    bindLocalTrackEvents();
    applyLocalMediaState();
    localVideo.srcObject = localStream;
    await localVideo.play().catch(() => undefined);
    mediaStatus = "ready";
  } catch (error) {
    mediaStatus = isPermissionDenied(error) ? "blocked" : "unavailable";
    throw error;
  }
}

async function requestLocalStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(getFullMediaConstraints());
  } catch (error) {
    if (isPermissionDenied(error)) {
      throw error;
    }

    const tracks: MediaStreamTrack[] = [];
    let audioError: unknown;
    let videoError: unknown;

    try {
      const videoOnlyStream = await navigator.mediaDevices.getUserMedia({
        video: getVideoConstraints(),
      });
      tracks.push(...videoOnlyStream.getVideoTracks());
    } catch (nextError) {
      videoError = nextError;
    }

    try {
      const audioOnlyStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      tracks.push(...audioOnlyStream.getAudioTracks());
    } catch (nextError) {
      audioError = nextError;
    }

    if (tracks.length === 0) {
      throw error;
    }

    const partialMessage = getPartialMediaMessage(audioError, videoError);

    if (partialMessage !== undefined) {
      showError(partialMessage);
    }

    return new MediaStream(tracks);
  }
}

function getFullMediaConstraints(): MediaStreamConstraints {
  return {
    audio: true,
    video: getVideoConstraints(),
  };
}

function getVideoConstraints(): MediaTrackConstraints {
  return {
    facingMode: "user",
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
}

async function connectSignaling(
  roomId: string,
  peerName: string,
): Promise<void> {
  const nextSocket = new WebSocket(getSignalingUrl());
  socket = nextSocket;
  isIntentionalDisconnect = false;

  nextSocket.addEventListener("message", (event) => {
    void handleServerMessage(event.data).catch((error: unknown) => {
      showError(getReadableError(error));
      render();
    });
  });

  nextSocket.addEventListener("close", () => {
    if (socket !== nextSocket) {
      return;
    }

    socket = undefined;
    cleanupAllPeerConnections();
    peers.clear();

    if (!isIntentionalDisconnect && connectionState === "joined") {
      connectionState = "disconnected";
      showError("Signaling connection closed.");
      stopLocalPreview();
      render();
    }
  });

  nextSocket.addEventListener("error", () => {
    if (connectionState === "joining") {
      showError("Could not connect to the signaling server.");
    }
  });

  await waitForSocketOpen(nextSocket);

  sendSignal({
    kind: "join-room",
    roomId,
    peerId,
    ...(peerName.length === 0 ? {} : { peerName }),
  });
}

async function handleServerMessage(data: unknown): Promise<void> {
  let message: ServerMessage;

  try {
    message = JSON.parse(String(data)) as ServerMessage;
  } catch {
    showError("Received an unreadable signaling message.");
    render();
    return;
  }

  if (message.kind === "peer-joined") {
    await handlePeerJoined(message);
    return;
  }

  if (message.kind === "peer-left") {
    handlePeerLeft(message);
    return;
  }

  if (message.kind === "offer") {
    await handleOffer(message);
    return;
  }

  if (message.kind === "answer") {
    await handleAnswer(message);
    return;
  }

  if (message.kind === "ice-candidate") {
    await handleIceCandidate(message);
    return;
  }

  if (message.kind === "error") {
    showError(message.message);
    render();
  }
}

async function handlePeerJoined(message: PeerJoinedMessage): Promise<void> {
  if (!isMessageForCurrentRoom(message.roomId) || message.peerId === peerId) {
    return;
  }

  upsertPeer(message.peerId, message.peerName);
  getOrCreatePeerConnection(message.peerId);
  render();

  // Deterministic offer ownership prevents both peers from creating offers at once.
  if (shouldCreateOffer(message.peerId)) {
    await createAndSendOffer(message.peerId);
  }
}

function handlePeerLeft(message: PeerLeftMessage): void {
  if (!isMessageForCurrentRoom(message.roomId)) {
    return;
  }

  removePeer(message.peerId);
  render();
}

async function handleOffer(message: OfferMessage): Promise<void> {
  if (
    !isMessageForCurrentRoom(message.roomId) ||
    message.toPeerId !== peerId ||
    message.fromPeerId === peerId
  ) {
    return;
  }

  upsertPeer(message.fromPeerId);
  const peerConnection = getOrCreatePeerConnection(message.fromPeerId);

  await peerConnection.connection.setRemoteDescription(message.offer);
  await flushPendingCandidates(peerConnection);

  const answer = await peerConnection.connection.createAnswer();
  await peerConnection.connection.setLocalDescription(answer);

  const localDescription = peerConnection.connection.localDescription;

  if (localDescription?.type !== "answer") {
    throw new Error("Could not create an answer for the remote peer.");
  }

  sendSignal({
    kind: "answer",
    roomId: message.roomId,
    fromPeerId: peerId,
    toPeerId: message.fromPeerId,
    answer: {
      type: "answer",
      sdp: localDescription.sdp,
    },
  });
}

async function handleAnswer(message: AnswerMessage): Promise<void> {
  if (
    !isMessageForCurrentRoom(message.roomId) ||
    message.toPeerId !== peerId ||
    message.fromPeerId === peerId
  ) {
    return;
  }

  const peerConnection = peerConnections.get(message.fromPeerId);

  if (peerConnection === undefined) {
    return;
  }

  await peerConnection.connection.setRemoteDescription(message.answer);
  await flushPendingCandidates(peerConnection);
}

async function handleIceCandidate(message: IceCandidateMessage): Promise<void> {
  if (
    !isMessageForCurrentRoom(message.roomId) ||
    message.toPeerId !== peerId ||
    message.fromPeerId === peerId
  ) {
    return;
  }

  upsertPeer(message.fromPeerId);
  const peerConnection = getOrCreatePeerConnection(message.fromPeerId);

  await addRemoteCandidate(peerConnection, message.candidate);
}

function getOrCreatePeerConnection(remotePeerId: string): PeerConnectionState {
  const currentConnection = peerConnections.get(remotePeerId);

  if (currentConnection !== undefined) {
    return currentConnection;
  }

  const connection = new RTCPeerConnection(getRtcConfiguration());
  const remoteStream = new MediaStream();
  const peerConnection: PeerConnectionState = {
    peerId: remotePeerId,
    connection,
    pendingCandidates: [],
    remoteStream,
  };

  if (localStream !== undefined) {
    for (const track of localStream.getTracks()) {
      connection.addTrack(track, localStream);
    }
  }

  connection.addEventListener("icecandidate", (event) => {
    if (event.candidate === null || activeRoomId === undefined) {
      return;
    }

    sendSignal({
      kind: "ice-candidate",
      roomId: activeRoomId,
      fromPeerId: peerId,
      toPeerId: remotePeerId,
      candidate: toIceCandidatePayload(event.candidate),
    });
  });

  connection.addEventListener("track", (event) => {
    const tracks = event.streams[0]?.getTracks() ?? [event.track];

    for (const track of tracks) {
      const hasTrack = remoteStream
        .getTracks()
        .some((currentTrack) => currentTrack.id === track.id);

      if (!hasTrack) {
        remoteStream.addTrack(track);
      }
    }

    const peer = upsertPeer(remotePeerId);
    peer.remoteStream = remoteStream;
    render();
  });

  connection.addEventListener("connectionstatechange", () => {
    const peer = upsertPeer(remotePeerId);

    peer.connectionState = connection.connectionState;

    if (connection.connectionState === "failed") {
      showError("Peer connection failed.");
    }

    render();
  });

  const peer = upsertPeer(remotePeerId);
  peer.remoteStream = remoteStream;
  peer.connectionState = connection.connectionState;
  peerConnections.set(remotePeerId, peerConnection);

  return peerConnection;
}

async function createAndSendOffer(remotePeerId: string): Promise<void> {
  if (activeRoomId === undefined) {
    return;
  }

  const peerConnection = getOrCreatePeerConnection(remotePeerId);

  if (peerConnection.connection.signalingState !== "stable") {
    return;
  }

  const offer = await peerConnection.connection.createOffer();
  await peerConnection.connection.setLocalDescription(offer);

  const localDescription = peerConnection.connection.localDescription;

  if (localDescription?.type !== "offer") {
    throw new Error("Could not create an offer for the remote peer.");
  }

  sendSignal({
    kind: "offer",
    roomId: activeRoomId,
    fromPeerId: peerId,
    toPeerId: remotePeerId,
    offer: {
      type: "offer",
      sdp: localDescription.sdp,
    },
  });
}

async function addRemoteCandidate(
  peerConnection: PeerConnectionState,
  candidate: IceCandidatePayload,
): Promise<void> {
  if (peerConnection.connection.remoteDescription === null) {
    // ICE can arrive before SDP over signaling, so hold it until a remote description exists.
    peerConnection.pendingCandidates.push(candidate);
    return;
  }

  await peerConnection.connection.addIceCandidate(candidate);
}

async function flushPendingCandidates(
  peerConnection: PeerConnectionState,
): Promise<void> {
  const candidates = peerConnection.pendingCandidates.splice(0);

  for (const candidate of candidates) {
    await peerConnection.connection.addIceCandidate(candidate);
  }
}

function toIceCandidatePayload(candidate: RTCIceCandidate): IceCandidatePayload {
  return {
    candidate: candidate.candidate,
    ...(candidate.sdpMid === null ? {} : { sdpMid: candidate.sdpMid }),
    ...(candidate.sdpMLineIndex === null
      ? {}
      : { sdpMLineIndex: candidate.sdpMLineIndex }),
    ...(candidate.usernameFragment === null
      ? {}
      : { usernameFragment: candidate.usernameFragment }),
  };
}

function toggleLocalMedia(kind: "audio" | "video"): void {
  const tracks = getLiveLocalTracks(kind);

  if (tracks.length === 0) {
    showError(
      kind === "audio"
        ? "No microphone track is available."
        : "No camera track is available.",
    );
    render();
    return;
  }

  const nextEnabled =
    kind === "audio" ? !microphoneEnabled : !cameraEnabled;

  if (kind === "audio") {
    microphoneEnabled = nextEnabled;
  } else {
    cameraEnabled = nextEnabled;
  }

  setTrackEnabled(kind, nextEnabled);
  render();
}

function setTrackEnabled(kind: "audio" | "video", enabled: boolean): void {
  for (const track of getLiveLocalTracks(kind)) {
    track.enabled = enabled;
  }
}

function applyLocalMediaState(): void {
  setTrackEnabled("audio", microphoneEnabled);
  setTrackEnabled("video", cameraEnabled);
}

function bindLocalTrackEvents(): void {
  for (const track of localStream?.getTracks() ?? []) {
    track.addEventListener("ended", () => {
      if (track.kind === "audio" && getLiveLocalTracks("audio").length === 0) {
        microphoneEnabled = false;
      }

      if (track.kind === "video" && getLiveLocalTracks("video").length === 0) {
        cameraEnabled = false;
      }

      render();
    });
  }
}

function getLiveLocalTracks(kind: "audio" | "video"): MediaStreamTrack[] {
  const tracks =
    kind === "audio"
      ? (localStream?.getAudioTracks() ?? [])
      : (localStream?.getVideoTracks() ?? []);

  return tracks.filter((track) => track.readyState === "live");
}

function hasLiveLocalTrack(kind: "audio" | "video"): boolean {
  return getLiveLocalTracks(kind).length > 0;
}

function hasEnabledLocalTrack(kind: "audio" | "video"): boolean {
  return getLiveLocalTracks(kind).some((track) => track.enabled);
}

function leaveRoom(options: { stopMedia?: boolean } = {}): void {
  const currentSocket = socket;

  isIntentionalDisconnect = true;

  if (
    currentSocket !== undefined &&
    currentSocket.readyState === WebSocket.OPEN &&
    activeRoomId !== undefined
  ) {
    sendSignal({
      kind: "leave-room",
      roomId: activeRoomId,
      peerId,
    });
  }

  currentSocket?.close();
  socket = undefined;
  activeRoomId = undefined;
  peers.clear();
  cleanupAllPeerConnections();
  connectionState = "idle";

  if (options.stopMedia ?? true) {
    stopLocalPreview();
  }

  render();
}

function stopLocalPreview(): void {
  for (const track of localStream?.getTracks() ?? []) {
    track.stop();
  }

  localStream = undefined;
  localVideo.srcObject = null;

  if (mediaStatus !== "blocked" && mediaStatus !== "unavailable") {
    mediaStatus = "not-requested";
  }
}

function removePeer(remotePeerId: string): void {
  cleanupPeerConnection(remotePeerId);
  peers.delete(remotePeerId);
}

function cleanupAllPeerConnections(): void {
  for (const remotePeerId of [...peerConnections.keys()]) {
    cleanupPeerConnection(remotePeerId);
  }
}

function cleanupPeerConnection(remotePeerId: string): void {
  const peerConnection = peerConnections.get(remotePeerId);

  if (peerConnection === undefined) {
    return;
  }

  peerConnection.connection.close();

  for (const track of peerConnection.remoteStream.getTracks()) {
    track.stop();
  }

  peerConnections.delete(remotePeerId);
}

function upsertPeer(remotePeerId: string, peerName?: string): PeerRecord {
  const currentPeer = peers.get(remotePeerId);

  if (currentPeer !== undefined) {
    if (peerName !== undefined) {
      currentPeer.peerName = peerName;
    }

    return currentPeer;
  }

  const nextPeer: PeerRecord = {
    peerId: remotePeerId,
    connectionState: "waiting",
    ...(peerName === undefined ? {} : { peerName }),
  };

  peers.set(remotePeerId, nextPeer);

  return nextPeer;
}

function sendSignal(message: ClientMessage): void {
  const currentSocket = socket;

  if (
    currentSocket === undefined ||
    currentSocket.readyState !== WebSocket.OPEN
  ) {
    return;
  }

  currentSocket.send(JSON.stringify(message));
}

function render(): void {
  const isJoining = connectionState === "joining";
  const isJoined = connectionState === "joined";

  joinButton.disabled = isJoining || isJoined;
  leaveButton.disabled = !isJoining && !isJoined;
  roomInput.disabled = isJoining || isJoined;
  nameInput.disabled = isJoining || isJoined;

  connectionPill.dataset.state = connectionState;
  connectionPill.textContent = getConnectionLabel(connectionState);
  signalingStatus.textContent = getConnectionLabel(connectionState);
  cameraStatus.textContent = getDeviceStatusLabel("video");
  microphoneStatus.textContent = getDeviceStatusLabel("audio");
  mediaStatusText.textContent = getMediaLabel(mediaStatus);
  roomStatus.textContent =
    activeRoomId === undefined ? "No room joined" : `Room ${activeRoomId}`;

  renderMediaControls();
  renderIceSettingsPanel();
  renderVideoPlaceholder();
  renderPeers();
  renderRemoteVideos();
}

function renderMediaControls(): void {
  renderMediaToggle(microphoneToggle, "audio", microphoneEnabled);
  renderMediaToggle(cameraToggle, "video", cameraEnabled);
}

function renderMediaToggle(
  button: HTMLButtonElement,
  kind: "audio" | "video",
  enabled: boolean,
): void {
  const hasTrack = hasLiveLocalTrack(kind);
  const label = kind === "audio" ? "Microphone" : "Camera";

  button.disabled = mediaStatus !== "ready" || !hasTrack;
  button.dataset.state = hasTrack ? (enabled ? "on" : "off") : "missing";
  button.ariaPressed = hasTrack ? String(enabled) : "false";
  button.textContent = hasTrack
    ? `${label} ${enabled ? "on" : "off"}`
    : `No ${label.toLowerCase()}`;
}

function renderVideoPlaceholder(): void {
  const hasCamera = hasLiveLocalTrack("video");
  const cameraIsEnabled = hasEnabledLocalTrack("video");

  videoPlaceholder.hidden = hasCamera && cameraIsEnabled;

  if (mediaStatus === "requesting") {
    videoPlaceholderTitle.textContent = "Requesting media";
    videoPlaceholderDetail.textContent = "Waiting for browser permission";
    return;
  }

  if (mediaStatus === "blocked") {
    videoPlaceholderTitle.textContent = "Permission blocked";
    videoPlaceholderDetail.textContent = "Camera or microphone access was denied";
    return;
  }

  if (mediaStatus === "unavailable") {
    videoPlaceholderTitle.textContent = "Media unavailable";
    videoPlaceholderDetail.textContent = "No usable camera or microphone was found";
    return;
  }

  if (mediaStatus === "ready" && !hasCamera) {
    videoPlaceholderTitle.textContent = "No camera";
    videoPlaceholderDetail.textContent = hasLiveLocalTrack("audio")
      ? "Microphone is available"
      : "No local media tracks are active";
    return;
  }

  if (mediaStatus === "ready" && !cameraIsEnabled) {
    videoPlaceholderTitle.textContent = "Camera off";
    videoPlaceholderDetail.textContent = hasEnabledLocalTrack("audio")
      ? "Microphone is still on"
      : "Microphone is off";
    return;
  }

  videoPlaceholderTitle.textContent = "Local preview";
  videoPlaceholderDetail.textContent = "Camera and microphone are off";
}

function renderPeers(): void {
  peerList.replaceChildren();
  peerCount.textContent = String(peers.size);

  if (peers.size === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "peer-empty";
    emptyItem.textContent =
      connectionState === "joined" ? "Waiting for peers" : "Not joined";
    peerList.append(emptyItem);
    return;
  }

  for (const peer of peers.values()) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    const detail = document.createElement("small");

    label.textContent = peer.peerName ?? peer.peerId;
    detail.textContent =
      peer.peerName === undefined
        ? getPeerStateLabel(peer.connectionState)
        : `${peer.peerId} - ${getPeerStateLabel(peer.connectionState)}`;

    item.append(label, detail);
    peerList.append(item);
  }
}

function renderRemoteVideos(): void {
  remoteGrid.replaceChildren();
  remoteCount.textContent = String(peers.size);

  if (peers.size === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "remote-empty";
    emptyState.textContent =
      connectionState === "joined" ? "Waiting for remote video" : "Not joined";
    remoteGrid.append(emptyState);
    return;
  }

  for (const peer of peers.values()) {
    const card = document.createElement("article");
    const frame = document.createElement("div");
    const video = document.createElement("video");
    const footer = document.createElement("div");
    const name = document.createElement("span");
    const state = document.createElement("small");

    card.className = "remote-card";
    frame.className = "remote-video-frame";
    footer.className = "remote-card-footer";
    video.autoplay = true;
    video.playsInline = true;
    video.controls = true;

    if (
      peer.remoteStream !== undefined &&
      peer.remoteStream.getTracks().length > 0
    ) {
      video.srcObject = peer.remoteStream;
      void video.play().catch(() => undefined);
      frame.append(video);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "remote-placeholder";
      placeholder.textContent = "Waiting for stream";
      frame.append(placeholder);
    }

    name.textContent = peer.peerName ?? peer.peerId;
    state.textContent = getPeerStateLabel(peer.connectionState);
    footer.append(name, state);
    card.append(frame, footer);
    remoteGrid.append(card);
  }
}

async function loadIceSettings(): Promise<void> {
  iceSettingsStatus = "loading";
  iceSettingsStatusMessage = "Loading ICE settings";
  renderIceSettingsPanel();

  try {
    const response = await fetch(getIceSettingsUrl(), {
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error("Could not load ICE settings.");
    }

    iceSettingsResponse = IceSettingsResponseSchema.parse(
      (await response.json()) as unknown,
    );
    setIceSettingsFormValues(iceSettingsResponse.settings);
    iceSettingsStatus = "ready";
    iceSettingsStatusMessage = getIceSettingsStatusMessage();
  } catch (error) {
    iceSettingsStatus = "error";
    iceSettingsStatusMessage = getReadableError(error);
  }

  render();
}

async function saveIceSettings(): Promise<void> {
  clearError();

  const nextSettings = readIceSettingsForm();
  const parsedSettings = IceSettingsSchema.safeParse(nextSettings);

  if (!parsedSettings.success) {
    iceSettingsStatus = "error";
    iceSettingsStatusMessage = "ICE settings are invalid.";
    renderIceSettingsPanel();
    return;
  }

  iceSettingsStatus = "saving";
  iceSettingsStatusMessage = "Saving ICE settings";
  renderIceSettingsPanel();

  try {
    const response = await fetch(getIceSettingsUrl(), {
      method: "PUT",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(parsedSettings.data),
    });

    if (!response.ok) {
      throw new Error("Could not save ICE settings.");
    }

    iceSettingsResponse = IceSettingsResponseSchema.parse(
      (await response.json()) as unknown,
    );
    setIceSettingsFormValues(iceSettingsResponse.settings);
    iceSettingsStatus = "ready";
    iceSettingsStatusMessage = "ICE settings saved";
  } catch (error) {
    iceSettingsStatus = "error";
    iceSettingsStatusMessage = getReadableError(error);
  }

  render();
}

function renderIceSettingsPanel(): void {
  const formSettings = readIceSettingsForm();
  const formWarnings = getIceSettingsWarnings(formSettings);
  const savedWarnings = iceSettingsResponse.warnings;
  const warnings = formWarnings.length > 0 ? formWarnings : savedWarnings;

  iceSettingsMode.textContent = getIceModeLabel(formSettings.mode);
  saveIceSettingsButton.disabled =
    iceSettingsStatus === "loading" || iceSettingsStatus === "saving";
  coturnUrlsInput.disabled = saveIceSettingsButton.disabled;
  coturnUsernameInput.disabled = saveIceSettingsButton.disabled;
  coturnCredentialInput.disabled = saveIceSettingsButton.disabled;

  for (const input of iceModeInputs) {
    input.disabled = saveIceSettingsButton.disabled;
  }

  iceSettingsStatusText.dataset.state = iceSettingsStatus;
  iceSettingsStatusText.textContent = iceSettingsStatusMessage;

  if (warnings.length === 0) {
    iceSettingsWarning.hidden = true;
    iceSettingsWarning.textContent = "";
    return;
  }

  iceSettingsWarning.hidden = false;
  iceSettingsWarning.textContent = warnings.join(" ");
}

function readIceSettingsForm(): IceSettings {
  return {
    mode: getSelectedIceMode(),
    coturn: {
      urls: parseCoturnUrls(coturnUrlsInput.value),
      username: coturnUsernameInput.value.trim(),
      credential: coturnCredentialInput.value.trim(),
    },
  };
}

function setIceSettingsFormValues(settings: IceSettings): void {
  for (const input of iceModeInputs) {
    input.checked = input.value === settings.mode;
  }

  coturnUrlsInput.value = settings.coturn.urls.join("\n");
  coturnUsernameInput.value = settings.coturn.username;
  coturnCredentialInput.value = settings.coturn.credential;
}

function getSelectedIceMode(): IceServerMode {
  const selectedInput = iceModeInputs.find((input) => input.checked);

  if (selectedInput?.value === "coturn") {
    return "coturn";
  }

  if (selectedInput?.value === "google-stun-coturn") {
    return "google-stun-coturn";
  }

  return "google-stun";
}

function parseCoturnUrls(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
}

function getIceSettingsStatusMessage(): string {
  const count = iceSettingsResponse.iceServers.length;

  if (count === 0) {
    return "No ICE servers configured";
  }

  return `${count} ICE ${count === 1 ? "server" : "servers"} configured`;
}

function getIceModeLabel(mode: IceServerMode): string {
  switch (mode) {
    case "google-stun":
      return "Google STUN";
    case "coturn":
      return "coturn";
    case "google-stun-coturn":
      return "STUN + TURN";
  }
}

function getRtcConfiguration(): RTCConfiguration {
  return {
    iceServers: iceSettingsResponse.iceServers.map(toRtcIceServer),
  };
}

function toRtcIceServer(server: IceServer): RTCIceServer {
  return {
    urls: server.urls,
    ...(server.username === undefined ? {} : { username: server.username }),
    ...(server.credential === undefined
      ? {}
      : { credential: server.credential }),
  };
}

async function refreshPermissionState(): Promise<void> {
  const permissions = navigator.permissions;

  if (permissions === undefined) {
    return;
  }

  cameraPermission = await queryPermission("camera");
  microphonePermission = await queryPermission("microphone");
  render();
}

async function queryPermission(name: string): Promise<PermissionStateName> {
  try {
    const status = await navigator.permissions.query({
      name: name as PermissionName,
    });

    status.addEventListener("change", () => {
      void refreshPermissionState();
    });

    return status.state;
  } catch {
    return "unknown";
  }
}

function getSignalingUrl(): string {
  const configuredUrl = import.meta.env.VITE_SIGNALING_URL as
    | string
    | undefined;

  if (configuredUrl !== undefined && configuredUrl.trim().length > 0) {
    return configuredUrl;
  }

  const url = new URL("/signaling", window.location.href);
  url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";

  if (window.location.port === "5173") {
    url.port = "3001";
  }

  return url.toString();
}

function getIceSettingsUrl(): string {
  const configuredUrl = import.meta.env.VITE_SIGNALING_HTTP_URL as
    | string
    | undefined;

  if (configuredUrl !== undefined && configuredUrl.trim().length > 0) {
    return new URL("/api/ice-settings", configuredUrl).toString();
  }

  const url = new URL("/api/ice-settings", window.location.href);

  if (window.location.port === "5173") {
    url.port = "3001";
  }

  return url.toString();
}

function waitForSocketOpen(nextSocket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Timed out connecting to the signaling server."));
    }, 5000);

    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Could not connect to the signaling server."));
    };

    const cleanup = () => {
      window.clearTimeout(timeout);
      nextSocket.removeEventListener("open", onOpen);
      nextSocket.removeEventListener("error", onError);
    };

    nextSocket.addEventListener("open", onOpen);
    nextSocket.addEventListener("error", onError);
  });
}

function isMessageForCurrentRoom(roomId: string): boolean {
  return activeRoomId !== undefined && roomId === activeRoomId;
}

function shouldCreateOffer(remotePeerId: string): boolean {
  return peerId < remotePeerId;
}

function getOrCreatePeerId(): string {
  const existingPeerId = window.sessionStorage.getItem("homertc:peer-id");

  if (existingPeerId !== null && roomIdPattern.test(existingPeerId)) {
    return existingPeerId;
  }

  const nextPeerId =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `peer-${Math.random().toString(36).slice(2, 12)}`;

  window.sessionStorage.setItem("homertc:peer-id", nextPeerId);

  return nextPeerId;
}

function getReadableError(error: unknown): string {
  if (isPermissionDenied(error)) {
    return "Camera or microphone permission was denied.";
  }

  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No camera or microphone was found.";
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong.";
}

function isPermissionDenied(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
}

function getConnectionLabel(state: ConnectionState): string {
  switch (state) {
    case "idle":
      return "Offline";
    case "joining":
      return "Joining";
    case "joined":
      return "Joined";
    case "disconnected":
      return "Disconnected";
  }
}

function getMediaLabel(status: MediaStatus): string {
  switch (status) {
    case "not-requested":
      return "Media not requested";
    case "requesting":
      return "Requesting media";
    case "ready":
      return `${getMediaSummary("video")}, ${getMediaSummary("audio")}`;
    case "blocked":
      return "Permission blocked";
    case "unavailable":
      return "Media unavailable";
  }
}

function getDeviceStatusLabel(kind: "audio" | "video"): string {
  const permission = kind === "audio" ? microphonePermission : cameraPermission;

  if (mediaStatus === "ready") {
    if (!hasLiveLocalTrack(kind)) {
      return "Missing";
    }

    return hasEnabledLocalTrack(kind) ? "On" : "Off";
  }

  if (mediaStatus === "requesting") {
    return "Requesting";
  }

  if (mediaStatus === "blocked") {
    return "Blocked";
  }

  if (mediaStatus === "unavailable") {
    return "Unavailable";
  }

  switch (permission) {
    case "granted":
      return "Granted";
    case "denied":
      return "Denied";
    case "prompt":
      return "Ask";
    case "unknown":
      return "Unknown";
  }
}

function getMediaSummary(kind: "audio" | "video"): string {
  const label = kind === "audio" ? "mic" : "camera";

  if (!hasLiveLocalTrack(kind)) {
    return `no ${label}`;
  }

  return `${label} ${hasEnabledLocalTrack(kind) ? "on" : "off"}`;
}

function getPartialMediaMessage(
  audioError: unknown,
  videoError: unknown,
): string | undefined {
  if (audioError !== undefined && videoError !== undefined) {
    return undefined;
  }

  if (audioError !== undefined) {
    return "Microphone is unavailable; joined with camera only.";
  }

  if (videoError !== undefined) {
    return "Camera is unavailable; joined with microphone only.";
  }

  return undefined;
}

function getPeerStateLabel(
  state: RTCPeerConnectionState | "waiting",
): string {
  switch (state) {
    case "new":
      return "new";
    case "connecting":
      return "connecting";
    case "connected":
      return "connected";
    case "disconnected":
      return "disconnected";
    case "failed":
      return "failed";
    case "closed":
      return "closed";
    case "waiting":
      return "waiting";
  }
}

function showError(message: string): void {
  errorMessage.hidden = false;
  errorMessage.textContent = message;
}

function clearError(): void {
  errorMessage.hidden = true;
  errorMessage.textContent = "";
}

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);

  if (element === null) {
    throw new Error(`Missing element #${id}.`);
  }

  return element as T;
}
