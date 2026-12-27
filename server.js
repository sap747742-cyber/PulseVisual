require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.APP_ORIGIN || true } });
const db = new Database(process.env.DB_FILE || "pulsevisual.db");
const SECRET = process.env.JWT_SECRET || "development-only-change-this-secret";

db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_id INTEGER NOT NULL,
 recipient_id INTEGER NOT NULL,
 body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(sender_id) REFERENCES users(id),
 FOREIGN KEY(recipient_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS messages_pair_idx ON messages(sender_id, recipient_id, id);
`);

app.use(cors());
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

function publicUser(user) {
 return { id: user.id, username: user.username, displayName: user.display_name };
}
function auth(req, res, next) {
 const header = req.headers.authorization || "";
 try {
  req.user = jwt.verify(header.replace(/^Bearer\s+/i, ""), SECRET);
  next();
 } catch { res.status(401).json({ error: "Сессия истекла. Войди снова." }); }
}

app.post("/api/register", async (req, res) => {
 const username = String(req.body.username || "").trim().toLowerCase();
 const displayName = String(req.body.displayName || username).trim().slice(0, 32);
 const password = String(req.body.password || "");
 if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Логин: 3–20 символов, латиница, цифры и _." });
 if (password.length < 8 || password.length > 72) return res.status(400).json({ error: "Пароль должен содержать от 8 до 72 символов." });
 try {
  const hash = await bcrypt.hash(password, 12);
  const result = db.prepare("INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)").run(username, displayName || username, hash);
  const user = db.prepare("SELECT id, username, display_name FROM users WHERE id = ?").get(result.lastInsertRowid);
  const token = jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: "7d" });
  res.status(201).json({ token, user: publicUser(user) });
 } catch { res.status(409).json({ error: "Этот логин уже занят." }); }
});

app.post("/api/login", async (req, res) => {
 const username = String(req.body.username || "").trim();
 const password = String(req.body.password || "");
 const user = db.prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE").get(username);
 if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Неверный логин или пароль." });
 const token = jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: "7d" });
 res.json({ token, user: publicUser(user) });
});

app.get("/api/me", auth, (req, res) => {
 const user = db.prepare("SELECT id, username, display_name FROM users WHERE id = ?").get(req.user.id);
 if (!user) return res.status(404).json({ error: "Аккаунт не найден." });
 res.json({ user: publicUser(user) });
});

app.get("/api/users", auth, (req, res) => {
 const q = String(req.query.q || "").trim().slice(0, 30);
 const users = db.prepare("SELECT id, username, display_name FROM users WHERE id != ? AND (username LIKE ? OR display_name LIKE ?) ORDER BY username LIMIT 30")
  .all(req.user.id, `%${q}%`, `%${q}%`);
 res.json({ users: users.map(publicUser) });
});

app.get("/api/messages/:userId", auth, (req, res) => {
 const otherId = Number(req.params.userId);
 if (!Number.isSafeInteger(otherId) || otherId < 1) return res.status(400).json({ error: "Некорректный пользователь." });
 const messages = db.prepare(`SELECT m.id, m.sender_id AS senderId, m.recipient_id AS recipientId, m.body, m.created_at AS createdAt, u.username AS senderUsername
 FROM messages m JOIN users u ON u.id = m.sender_id
 WHERE (m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?)
 ORDER BY m.id DESC LIMIT 100`).all(req.user.id, otherId, otherId, req.user.id).reverse();
 res.json({ messages });
});

const online = new Map();
io.use((socket, next) => {
 try { socket.user = jwt.verify(socket.handshake.auth.token, SECRET); next(); }
 catch { next(new Error("unauthorized")); }
});
io.on("connection", socket => {
 const id = socket.user.id;
 online.set(id, (online.get(id) || 0) + 1);
 io.emit("presence", { userId: id, online: true });
 socket.on("private_message", data => {
  const recipientId = Number(data && data.recipientId);
  const body = String(data && data.body || "").trim();
  if (!Number.isSafeInteger(recipientId) || recipientId < 1 || recipientId === id || !body || body.length > 2000) return;
  const recipient = db.prepare("SELECT id FROM users WHERE id = ?").get(recipientId);
  if (!recipient) return;
  const result = db.prepare("INSERT INTO messages (sender_id, recipient_id, body) VALUES (?, ?, ?)").run(id, recipientId, body);
  const message = { id: Number(result.lastInsertRowid), senderId: id, recipientId, body, createdAt: new Date().toISOString(), senderUsername: socket.user.username };
  socket.emit("private_message", message);
  io.to(`user:${recipientId}`).emit("private_message", message);
 });
 socket.join(`user:${id}`);
 socket.on("disconnect", () => {
  const count = (online.get(id) || 1) - 1;
  if (count <= 0) { online.delete(id); io.emit("presence", { userId: id, online: false }); }
  else online.set(id, count);
 });
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "PulseVisual" }));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log(`PulseVisual listening on ${port}`));
