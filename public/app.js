// Browser side: shows screens, talks to the server, and connects voice to other people.
const socket = io();

const lobby = document.getElementById("lobby");
const roomScreen = document.getElementById("room");
const nameInput = document.getElementById("nameInput");
const titleInput = document.getElementById("titleInput");
const roomList = document.getElementById("roomList");
const roomTitle = document.getElementById("roomTitle");
const speakersEl = document.getElementById("speakers");
const listenersEl = document.getElementById("listeners");
const micBtn = document.getElementById("micBtn");
const statusEl = document.getElementById("status");

let myId = null;
let myRoomId = null;
let myState = { speaker: false };
let localStream = null;          // your microphone
const peers = {};                // socketId -> { pc, audio }

// ---------- Lobby ----------
socket.on("rooms", (list) => {
  roomList.innerHTML = "";
  if (list.length === 0) {
    roomList.innerHTML = "<li>No rooms yet. Start one!</li>";
  }
  list.forEach((r) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${escapeHtml(r.title)}</span><span>${r.count} in room</span>`;
    li.onclick = () => joinRoom(r.id);
    roomList.appendChild(li);
  });
});

document.getElementById("createBtn").onclick = () => {
  const name = nameInput.value.trim() || "Guest";
  const title = titleInput.value.trim() || "Untitled room";
  socket.emit("create-room", { name, title }, onJoined);
};

function joinRoom(roomId) {
  const name = nameInput.value.trim() || "Guest";
  socket.emit("join-room", { roomId, name }, onJoined);
}

async function onJoined(res) {
  if (res.error) return alert(res.error);
  myId = res.yourId;
  myRoomId = res.roomId;
  lobby.classList.add("hidden");
  roomScreen.classList.remove("hidden");
  try {
    // Ask for the microphone once. It stays off until you grab the mic.
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStream.getAudioTracks().forEach((t) => (t.enabled = false));
    statusEl.textContent = "Connected. Grab the mic to talk.";
  } catch (err) {
    statusEl.textContent = "Microphone blocked. You can listen but not talk.";
  }
}

document.getElementById("leaveBtn").onclick = () => {
  socket.emit("leave-room");
  closeAllPeers();
  if (localStream) localStream.getTracks().forEach((t) => t.stop());
  localStream = null;
  myRoomId = null;
  roomScreen.classList.add("hidden");
  lobby.classList.remove("hidden");
};

// ---------- Mic button ----------
micBtn.onclick = () => {
  if (!myRoomId) return;
  const newState = !myState.speaker;
  socket.emit("set-speaker", newState);
};

// ---------- Room updates from server ----------
socket.on("room-state", (state) => {
  if (!state || state.id !== myRoomId) return;
  roomTitle.textContent = state.title;

  const me = state.people.find((p) => p.id === myId);
  myState = { speaker: me ? me.speaker : false };
  micBtn.textContent = myState.speaker ? "Leave the mic" : "Grab the mic";
  micBtn.className = myState.speaker ? "big danger" : "big";

  // Turn your mic on/off for others to hear
  if (localStream) {
    localStream.getAudioTracks().forEach((t) => (t.enabled = myState.speaker));
  }
  if (myState.speaker) statusEl.textContent = "You are on the mic. Talk!";
  else if (localStream) statusEl.textContent = "Listening. Grab the mic to talk.";

  // Show people
  speakersEl.innerHTML = "";
  listenersEl.innerHTML = "";
  state.people.forEach((p) => {
    const li = document.createElement("li");
    li.textContent = (p.id === myId ? p.name + " (you)" : p.name);
    li.dataset.id = p.id;
    (p.speaker ? speakersEl : listenersEl).appendChild(li);
  });

  // Connect to everyone else in the room
  const otherIds = state.people.map((p) => p.id).filter((id) => id !== myId);
  otherIds.forEach((id) => {
    if (!peers[id]) createPeer(id);
  });
  // Close connections to people who left
  Object.keys(peers).forEach((id) => {
    if (!otherIds.includes(id)) closePeer(id);
  });
});

// ---------- Voice connections (WebRTC) ----------
// Only one side starts the call (the one with the smaller id) to avoid duplicates.
function createPeer(otherId) {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  peers[otherId] = { pc, audio: null };

  if (localStream) {
    localStream.getAudioTracks().forEach((t) => pc.addTrack(t, localStream));
  } else {
    pc.addTransceiver("audio", { direction: "recvonly" });
  }

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit("signal", { to: otherId, data: { candidate: e.candidate } });
  };

  pc.ontrack = (e) => {
    const audio = new Audio();
    audio.srcObject = e.streams[0];
    audio.autoplay = true;
    peers[otherId].audio = audio;
  };

  if (myId < otherId) {
    pc.onnegotiationneeded = async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("signal", { to: otherId, data: { sdp: pc.localDescription } });
    };
  }
  return pc;
}

socket.on("signal", async ({ from, data }) => {
  let entry = peers[from];
  if (!entry) {
    createPeer(from);
    entry = peers[from];
  }
  const pc = entry.pc;

  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("signal", { to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.candidate) {
      await pc.addIceCandidate(data.candidate);
    }
  } catch (err) {
    console.error("Signal error", err);
  }
});

function closePeer(id) {
  const entry = peers[id];
  if (!entry) return;
  entry.pc.close();
  if (entry.audio) entry.audio.srcObject = null;
  delete peers[id];
}

function closeAllPeers() {
  Object.keys(peers).forEach(closePeer);
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}
