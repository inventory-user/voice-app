// Server: keeps track of rooms and people, and passes messages between browsers.
// The actual voice audio does NOT go through this server (it goes browser-to-browser).
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

// rooms = { roomId: { id, title, people: { socketId: { name, speaker } } } }
const rooms = {};

function roomList() {
  return Object.values(rooms).map((r) => ({
    id: r.id,
    title: r.title,
    count: Object.keys(r.people).length,
  }));
}

function roomState(roomId) {
  const room = rooms[roomId];
  if (!room) return null;
  return {
    id: room.id,
    title: room.title,
    people: Object.entries(room.people).map(([id, p]) => ({
      id,
      name: p.name,
      speaker: p.speaker,
    })),
  };
}

function leaveCurrentRoom(socket) {
  const roomId = socket.data.roomId;
  if (!roomId || !rooms[roomId]) return;
  delete rooms[roomId].people[socket.id];
  socket.leave(roomId);
  socket.data.roomId = null;
  if (Object.keys(rooms[roomId].people).length === 0) {
    delete rooms[roomId]; // empty rooms disappear
  } else {
    io.to(roomId).emit("room-state", roomState(roomId));
  }
  io.emit("rooms", roomList());
}

io.on("connection", (socket) => {
  socket.emit("rooms", roomList());

  socket.on("create-room", ({ name, title }, cb) => {
    leaveCurrentRoom(socket);
    const id = Math.random().toString(36).slice(2, 8);
    rooms[id] = { id, title: title || "Untitled room", people: {} };
    joinRoom(socket, id, name, cb);
  });

  socket.on("join-room", ({ roomId, name }, cb) => {
    leaveCurrentRoom(socket);
    if (!rooms[roomId]) return cb && cb({ error: "Room not found" });
    joinRoom(socket, roomId, name, cb);
  });

  socket.on("leave-room", () => leaveCurrentRoom(socket));

  // Grab or release the mic
  socket.on("set-speaker", (isSpeaker) => {
    const roomId = socket.data.roomId;
    if (!roomId || !rooms[roomId]) return;
    rooms[roomId].people[socket.id].speaker = !!isSpeaker;
    io.to(roomId).emit("room-state", roomState(roomId));
  });

  // Pass WebRTC connection messages between two people
  socket.on("signal", ({ to, data }) => {
    io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("disconnect", () => leaveCurrentRoom(socket));
});

function joinRoom(socket, roomId, name, cb) {
  const cleanName = (name || "Guest").slice(0, 30);
  rooms[roomId].people[socket.id] = { name: cleanName, speaker: false };
  socket.join(roomId);
  socket.data.roomId = roomId;
  io.to(roomId).emit("room-state", roomState(roomId));
  io.emit("rooms", roomList());
  if (cb) cb({ ok: true, roomId, yourId: socket.id });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Voice app running at http://localhost:${PORT}`);
});
