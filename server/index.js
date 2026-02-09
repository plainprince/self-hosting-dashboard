import express from "express";
import session from "express-session";
import path from "path";
import { WebSocketServer } from "ws";
import http from "http";

import db from "./db.js";
import { ensureUser, requireAuth } from "./auth.js";
import { markStopped } from "./manager.js";
import {
  ensureVimWrappers,
  createTerminal,
  writeToTerminal,
  resizeTerminal,
  detachTerminal,
  destroyAllTerminals,
  completeVimRequest,
} from "./terminal.js";
import { detectPublicIP } from "./routes/config.js";

import authRoutes from "./routes/auth.js";
import serverRoutes from "./routes/servers.js";
import fileRoutes from "./routes/files.js";
import configRoutes from "./routes/config.js";
import vimBridge from "./vim-bridge.js";

const PORT = Number(process.env.SHD_PORT) || 3000;

await ensureUser();
await detectPublicIP();
await ensureVimWrappers(PORT);

const app = express();

app.use(
  session({
    secret: process.env.SESSION_SECRET || "change-this-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", maxAge: 1000 * 60 * 60 * 24 * 7 },
  })
);

app.use(express.json({ limit: "10mb" }));

app.use("/login.html", express.static(path.join(import.meta.dir, "..", "public", "login.html")));
app.use("/css", express.static(path.join(import.meta.dir, "..", "public", "css")));
app.use("/js", express.static(path.join(import.meta.dir, "..", "public", "js")));
app.use("/lib", express.static(path.join(import.meta.dir, "..", "public", "lib")));

app.use(authRoutes);
app.use(vimBridge);

// Internal route: server process exited (called by the terminal callback)
app.post("/internal/server-exited", (req, res) => {
  const token = req.headers["x-vim-token"];
  if (token !== (process.env.SESSION_SECRET || "vim-secret")) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const { serverId } = req.body;
  if (serverId) {
    markStopped(serverId);
    console.log(`[server-exited] Server ${serverId} process exited`);
  }
  res.json({ ok: true });
});

app.use((req, res, next) => {
  if (req.path === "/login.html" || req.path.startsWith("/css/") || req.path.startsWith("/js/") || req.path.startsWith("/lib/")) return next();
  if (req.path.startsWith("/internal/")) return next();
  requireAuth(req, res, next);
});

app.use(serverRoutes);
app.use(fileRoutes);
app.use(configRoutes);

app.get("/", (req, res) => {
  res.sendFile(path.join(import.meta.dir, "..", "public", "index.html"));
});

app.use(express.static(path.join(import.meta.dir, "..", "public")));

const server = http.createServer(app);

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const match = url.pathname.match(/^\/ws\/terminal\/([a-f0-9-]+)$/);
  if (!match) { socket.destroy(); return; }

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.serverId = match[1];
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  const serverId = ws.serverId;
  console.log(`[ws] Terminal connected for server ${serverId}`);

  // Don't create terminal yet -- wait for the "init" message with dimensions
  ws.on("message", (data) => {
    try {
      const str = data.toString();
      if (str.startsWith("{")) {
        const msg = JSON.parse(str);
        if (msg.type === "init") {
          createTerminal(serverId, ws, msg.cols || 80, msg.rows || 24);
          return;
        }
        if (msg.type === "resize") {
          resizeTerminal(serverId, msg.cols, msg.rows);
          return;
        }
        if (msg.type === "vim-close") {
          completeVimRequest(msg.requestId);
          return;
        }
      }
    } catch {}

    writeToTerminal(serverId, data);
  });

  ws.on("close", () => {
    console.log(`[ws] Terminal disconnected for server ${serverId}`);
    detachTerminal(serverId);
  });
});

// Cleanup on exit
function cleanup() {
  console.log("[cleanup] Shutting down...");
  destroyAllTerminals();
  db.query("UPDATE servers SET status = 'stopped' WHERE status = 'running'").run();
  process.exit(0);
}

process.on("SIGTERM", cleanup);
process.on("SIGINT", cleanup);

server.listen(PORT, () => {
  console.log(`\n  Self-Hosting Dashboard running on http://localhost:${PORT}\n`);
});
