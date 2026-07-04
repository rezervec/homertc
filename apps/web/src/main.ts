import "./styles.css";

type ConnectionState = "idle" | "joining" | "joined" | "disconnected";
type PermissionStateName = "unknown" | "prompt" | "granted" | "denied";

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

type ErrorMessage = {
  kind: "error";
  code: string;
  message: string;
  requestKind?: string;
  roomId?: string;
  peerId?: string;
};

type ServerMessage = PeerJoinedMessage | PeerLeftMessage | ErrorMessage;

type MediaStatus =
  | "not-requested"
  | "requesting"
  | "ready"
  | "blocked"
  | "unavailable";

const roomIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const peerId = getOrCreatePeerId();
const peers = new Map<string, string | undefined>();

let connectionState: ConnectionState = "idle";
let mediaStatus: MediaStatus = "not-requested";
let cameraPermission: PermissionStateName = "unknown";
let microphonePermission: PermissionStateName = "unknown";
let activeRoomId: string | undefined;
let socket: WebSocket | undefined;
let localStream: MediaStream | undefined;
let isIntentionalDisconnect = false;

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

    <section class="workspace" aria-label="Room controls and local preview">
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

        <div class="peer-panel">
          <div class="section-heading">
            <h2>Room peers</h2>
            <span id="peer-count">0</span>
          </div>
          <ul class="peer-list" id="peer-list"></ul>
        </div>

        <p class="error-message" id="error-message" role="alert" aria-live="polite" hidden></p>
      </form>

      <section class="preview-panel" aria-label="Local media preview">
        <div class="video-frame">
          <video id="local-video" autoplay muted playsinline></video>
          <div class="video-placeholder" id="video-placeholder">
            <strong>Local preview</strong>
            <span>Camera and microphone are off</span>
          </div>
        </div>
        <div class="preview-footer">
          <span id="media-status">Media not requested</span>
          <span id="room-status">No room joined</span>
        </div>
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
const peerList = getElement<HTMLUListElement>("peer-list");
const peerCount = getElement<HTMLSpanElement>("peer-count");
const mediaStatusText = getElement<HTMLSpanElement>("media-status");
const roomStatus = getElement<HTMLSpanElement>("room-status");

roomInput.value = window.localStorage.getItem("homertc:last-room") ?? "";
nameInput.value = window.localStorage.getItem("homertc:display-name") ?? "";

roomForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void joinRoom();
});
leaveButton.addEventListener("click", () => {
  leaveRoom();
});
window.addEventListener("beforeunload", () => {
  leaveRoom({ stopMedia: true });
});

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

  connectionState = "joining";
  mediaStatus = "requesting";
  peers.clear();
  render();

  try {
    await startLocalPreview();
    await connectSignaling(roomId, peerName);
    activeRoomId = roomId;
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
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    localVideo.srcObject = localStream;
    await localVideo.play().catch(() => undefined);
    mediaStatus = "ready";
  } catch (error) {
    mediaStatus = isPermissionDenied(error) ? "blocked" : "unavailable";
    throw error;
  }
}

async function connectSignaling(
  roomId: string,
  peerName: string,
): Promise<void> {
  const nextSocket = new WebSocket(getSignalingUrl());
  socket = nextSocket;
  isIntentionalDisconnect = false;

  nextSocket.addEventListener("message", (event) => {
    handleServerMessage(event.data);
  });

  nextSocket.addEventListener("close", () => {
    if (socket !== nextSocket) {
      return;
    }

    socket = undefined;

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

  const joinMessage = {
    kind: "join-room",
    roomId,
    peerId,
    ...(peerName.length === 0 ? {} : { peerName }),
  };

  nextSocket.send(JSON.stringify(joinMessage));
}

function handleServerMessage(data: unknown): void {
  let message: ServerMessage;

  try {
    message = JSON.parse(String(data)) as ServerMessage;
  } catch {
    showError("Received an unreadable signaling message.");
    render();
    return;
  }

  if (message.kind === "peer-joined") {
    peers.set(message.peerId, message.peerName);
    render();
    return;
  }

  if (message.kind === "peer-left") {
    peers.delete(message.peerId);
    render();
    return;
  }

  if (message.kind === "error") {
    showError(message.message);
    render();
  }
}

function leaveRoom(options: { stopMedia?: boolean } = {}): void {
  const currentSocket = socket;

  isIntentionalDisconnect = true;

  if (
    currentSocket !== undefined &&
    currentSocket.readyState === WebSocket.OPEN &&
    activeRoomId !== undefined
  ) {
    currentSocket.send(
      JSON.stringify({
        kind: "leave-room",
        roomId: activeRoomId,
        peerId,
      }),
    );
  }

  currentSocket?.close();
  socket = undefined;
  activeRoomId = undefined;
  peers.clear();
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
  cameraStatus.textContent = getPermissionLabel(cameraPermission, mediaStatus);
  microphoneStatus.textContent = getPermissionLabel(
    microphonePermission,
    mediaStatus,
  );
  mediaStatusText.textContent = getMediaLabel(mediaStatus);
  roomStatus.textContent =
    activeRoomId === undefined ? "No room joined" : `Room ${activeRoomId}`;
  videoPlaceholder.hidden = mediaStatus === "ready";

  renderPeers();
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

  for (const [id, name] of peers) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    const detail = document.createElement("small");

    label.textContent = name ?? id;
    detail.textContent = name === undefined ? "connected" : id;

    item.append(label, detail);
    peerList.append(item);
  }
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

function getOrCreatePeerId(): string {
  const existingPeerId = window.localStorage.getItem("homertc:peer-id");

  if (existingPeerId !== null && roomIdPattern.test(existingPeerId)) {
    return existingPeerId;
  }

  const nextPeerId =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `peer-${Math.random().toString(36).slice(2, 12)}`;

  window.localStorage.setItem("homertc:peer-id", nextPeerId);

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
      return "Preview active";
    case "blocked":
      return "Permission blocked";
    case "unavailable":
      return "Media unavailable";
  }
}

function getPermissionLabel(
  permission: PermissionStateName,
  status: MediaStatus,
): string {
  if (status === "ready") {
    return "Ready";
  }

  if (status === "blocked") {
    return "Blocked";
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
