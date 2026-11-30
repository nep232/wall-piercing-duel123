const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const TICK = 20; // 降低同步频率，减轻移动网络负担
const W = 1000, H = 600, WALL_X = 500;
const PLAYER_R = 17, BULLET_R = 5;
const SHOOTER_SPEED = 210, DODGER_SPEED = 245, BULLET_SPEED = 720;
const MAX_AMMO = 3, ROUND_SECONDS = 45;

const app = express();
app.use(express.static("public"));
app.get("/health", (_, res) => res.json({ ok: true }));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const rooms = new Map();
const randCode = () => crypto.randomBytes(3).toString("hex").toUpperCase();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cleanName = s => String(s || "玩家").replace(/[<>]/g, "").slice(0, 12);

function publicState(room) {
  return {
    code: room.code, phase: room.phase, hostId: room.hostId,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, ready: p.ready, role: p.role,
      x: p.x, y: p.y, connected: true
    })),
    shooterId: room.shooterId, ammo: room.ammo,
    bullets: room.bullets.map(b => ({ x:b.x, y:b.y, vx:b.vx, vy:b.vy })),
    winner: room.winner, reason: room.reason, timeLeft: room.timeLeft
  };
}
function emitState(room) { io.to(room.code).emit("state", publicState(room)); }
function makeRoom(socket, name, preference) {
  let code;
  do { code = randCode(); } while (rooms.has(code));
  const room = {
    code, hostId: socket.id, players: new Map(), phase: "waiting",
    shooterId: null, ammo: MAX_AMMO, bullets: [], winner: null,
    reason: "", timeLeft: ROUND_SECONDS, lastTick: Date.now(),
    preference: ["random","shooter","dodger"].includes(preference) ? preference : "random"
  };
  rooms.set(code, room);
  addPlayer(room, socket, name);
  return room;
}
function addPlayer(room, socket, name) {
  const p = {
    id: socket.id, name: cleanName(name), ready: false,
    x: room.players.size === 0 ? 250 : 750, y: H/2,
    input: { up:false, down:false, left:false, right:false },
    lastShot: 0, role: null
  };
  room.players.set(socket.id, p);
  socket.join(room.code);
  socket.data.roomCode = room.code;
}
function startRound(room, forceSwap = false) {
  if (room.players.size !== 2) return;
  const ids = [...room.players.keys()];
  let shooter;
  if (forceSwap && room.shooterId) shooter = ids.find(id => id !== room.shooterId);
  else if (room.preference === "shooter") shooter = ids[0];
  else if (room.preference === "dodger") shooter = ids[1];
  else shooter = Math.random() < .5 ? ids[0] : ids[1];
  room.shooterId = shooter;
  room.players.forEach((p, id) => {
    p.role = id === shooter ? "shooter" : "dodger";
    p.x = p.role === "shooter" ? 750 : 250;
    p.y = H/2; p.input = {up:false,down:false,left:false,right:false};
    p.ready = false;
  });
  room.phase = "playing"; room.ammo = MAX_AMMO;
  room.bullets = []; room.winner = null; room.reason = "";
  room.timeLeft = ROUND_SECONDS; room.lastTick = Date.now();
  emitState(room);
}
function finish(room, winner, reason) {
  if (room.phase !== "playing") return;
  room.phase = "ended"; room.winner = winner; room.reason = reason;
  room.bullets = []; emitState(room);
}
function inOwnHalf(p) {
  if (p.role === "shooter") p.x = clamp(p.x, WALL_X + PLAYER_R + 5, W - PLAYER_R);
  else p.x = clamp(p.x, PLAYER_R, WALL_X - PLAYER_R - 5);
  p.y = clamp(p.y, PLAYER_R, H - PLAYER_R);
}
function tick(room, dt) {
  if (room.phase !== "playing") return;
  const shooter = room.players.get(room.shooterId);
  const dodger = [...room.players.values()].find(p => p.id !== room.shooterId);
  if (!shooter || !dodger) return;
  for (const p of room.players.values()) {
    const speed = p.role === "shooter" ? SHOOTER_SPEED : DODGER_SPEED;
    let dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    let dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    const len = Math.hypot(dx,dy) || 1;
    p.x += dx/len * speed * dt; p.y += dy/len * speed * dt;
    inOwnHalf(p);
  }
  for (const b of room.bullets) { b.x += b.vx*dt; b.y += b.vy*dt; }
  for (const b of room.bullets) {
    if (Math.hypot(b.x-dodger.x, b.y-dodger.y) <= PLAYER_R+BULLET_R) {
      finish(room, "shooter", "命中！"); return;
    }
  }
  room.bullets = room.bullets.filter(b => b.x > -20 && b.x < W+20 && b.y > -20 && b.y < H+20);
  if (room.ammo <= 0 && room.bullets.length === 0) {
    finish(room, "dodger", "子弹耗尽，躲枪者存活！"); return;
  }
  room.timeLeft -= dt;
  if (room.timeLeft <= 0) finish(room, "dodger", "时间结束，躲枪者存活！");
}
function shoot(socket, data) {
  const room = rooms.get(socket.data.roomCode);
  if (!room || room.phase !== "playing" || socket.id !== room.shooterId || room.ammo <= 0) return;
  const p = room.players.get(socket.id);
  const now = Date.now();
  if (!p || now - p.lastShot < 700) return;
  const tx = Number(data?.x), ty = Number(data?.y);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
  let dx = tx-p.x, dy = ty-p.y, len = Math.hypot(dx,dy);
  if (len < 1) return;
  dx /= len; dy /= len;
  room.bullets.push({ x:p.x+dx*(PLAYER_R+8), y:p.y+dy*(PLAYER_R+8), vx:dx*BULLET_SPEED, vy:dy*BULLET_SPEED });
  room.ammo--; p.lastShot = now;
  if (room.ammo === 0) room.reason = "最后一发已射出";
  emitState(room);
}
io.on("connection", socket => {
  socket.emit("connected", { id: socket.id });
  socket.on("createRoom", ({name, preference} = {}, cb = () => {}) => {
    if (socket.data.roomCode) return cb({error:"你已经在房间中"});
    const room = makeRoom(socket, name, preference);
    cb({code:room.code}); emitState(room);
  });
  socket.on("joinRoom", ({code,name} = {}, cb = () => {}) => {
    const room = rooms.get(String(code||"").trim().toUpperCase());
    if (!room) return cb({error:"房间不存在"});
    if (room.players.size >= 2) return cb({error:"房间已满"});
    if (room.phase === "playing") return cb({error:"对局正在进行"});
    addPlayer(room, socket, name);
    cb({code:room.code}); emitState(room);
    if (room.players.size === 2) io.to(room.code).emit("roomFull", {});
  });
  socket.on("setReady", ready => {
    const room = rooms.get(socket.data.roomCode); const p = room?.players.get(socket.id);
    if (!room || !p || room.phase !== "waiting") return;
    p.ready = !!ready; emitState(room);
  });
  socket.on("startGame", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id || room.players.size !== 2) return;
    startRound(room);
  });
  socket.on("nextRound", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== "ended" || room.players.size !== 2) return;
    startRound(room, true);
  });
  socket.on("input", data => {
    const room = rooms.get(socket.data.roomCode); const p = room?.players.get(socket.id);
    if (!room || room.phase !== "playing" || !p) return;
    const keys = ["up","down","left","right"];
    for (const k of keys) p.input[k] = !!data?.[k];
  });
  socket.on("shoot", data => shoot(socket, data));
  socket.on("disconnect", () => {
    const code = socket.data.roomCode, room = rooms.get(code);
    if (!room) return;
    room.players.delete(socket.id);
    if (room.phase === "playing") {
      room.phase = "ended"; room.winner = [...room.players.keys()][0] || null;
      room.reason = "对手断开连接"; room.bullets = [];
    }
    if (room.players.size === 0) rooms.delete(code);
    else { room.hostId = [...room.players.keys()][0]; emitState(room); io.to(code).emit("opponentLeft", {}); }
  });
});
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const dt = Math.min((now-room.lastTick)/1000, .05);
    room.lastTick = now;
    if (room.phase === "playing") { tick(room, dt); emitState(room); }
  }
}, 1000/TICK);
server.listen(PORT, () => console.log(`穿墙枪手运行中: http://localhost:${PORT}`));
