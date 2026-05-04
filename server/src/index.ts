import { config as loadEnv } from "dotenv";
import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import path from "path";
import { fileURLToPath } from "url";
import crypto from "crypto";
import { loadDictionary } from "./dict.js";
import { GameRoom } from "./game.js";
import type { ClientMessage, ServerMessage } from "./protocol.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load server/.env regardless of current working directory (pm2, systemd, ...)
// __dirname is server/dist after build, so ../.env → server/.env
loadEnv({ path: path.resolve(__dirname, "../.env") });

const PORT = Number(process.env.PORT || 3000);
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || "";

const dict = loadDictionary();
console.log(`[dict] loaded ${dict.size} words`);

const rooms = new Map<string, GameRoom>();

const app = express();
app.use(express.json());

app.get("/healthz", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, dictSize: dict.size });
});

// Exchange Discord OAuth code for an access_token (Activity identify flow).
app.post("/api/token", async (req, res) => {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return res.status(500).json({ error: "Discord credentials not configured" });
  }
  const code = req.body?.code;
  if (typeof code !== "string" || !code) {
    return res.status(400).json({ error: "Missing code" });
  }
  try {
    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      client_secret: DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
    });
    const r = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    });
    if (!r.ok) {
      const text = await r.text();
      console.error("[oauth] discord rejected:", r.status, text);
      return res.status(502).json({ error: "Discord token exchange failed" });
    }
    const data = (await r.json()) as { access_token?: string };
    if (!data.access_token) return res.status(502).json({ error: "No access_token" });
    return res.json({ access_token: data.access_token });
  } catch (e) {
    console.error("[oauth] error:", e);
    return res.status(500).json({ error: "Token exchange error" });
  }
});

// Serve built client (client/dist) from the same origin.
const clientDist = path.resolve(__dirname, "../../client/dist");
app.use(express.static(clientDist));
app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));

const server = createServer(app);
const wss = new WebSocketServer({ noServer: true });

// Cloudflare closes idle WebSockets after ~100s. Ping every 30s to keep alive.
const HEARTBEAT_MS = 30_000;

server.on("upgrade", (req, socket, head) => {
  if (req.url === "/ws") {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  } else {
    socket.destroy();
  }
});

wss.on("connection", (ws) => {
  let room: GameRoom | null = null;
  let memberId: string | null = null;

  let isAlive = true;
  ws.on("pong", () => {
    isAlive = true;
  });
  const heartbeat = setInterval(() => {
    if (!isAlive) {
      ws.terminate();
      return;
    }
    isAlive = false;
    try {
      ws.ping();
    } catch {
      // ignore
    }
  }, HEARTBEAT_MS);

  const sendError = (message: string) => {
    const msg: ServerMessage = { type: "error", message };
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  ws.on("message", (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return sendError("Invalid JSON");
    }

    if (msg.type === "join") {
      if (room) return;
      const id = crypto.randomUUID();
      let r = rooms.get(msg.instanceId);
      if (!r) {
        r = new GameRoom(msg.instanceId, dict, () => rooms.delete(msg.instanceId));
        rooms.set(msg.instanceId, r);
      }
      const added = r.addMember(id, msg.name, ws, msg.avatarUrl ?? null);
      if (added) {
        room = r;
        memberId = id;
      }
      return;
    }

    if (!room || !memberId) return sendError("Join room first");

    if (msg.type === "sitDown") {
      room.sitDown(memberId);
    } else if (msg.type === "standUp") {
      room.standUp(memberId);
    } else if (msg.type === "start") {
      room.start(memberId);
    } else if (msg.type === "submit") {
      room.submit(memberId, msg.word);
    }
  });

  ws.on("close", () => {
    clearInterval(heartbeat);
    if (room && memberId) room.removeMember(memberId);
  });
});

server.listen(PORT, () => {
  console.log(`[server] listening on :${PORT}`);
});
