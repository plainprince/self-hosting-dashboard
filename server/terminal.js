import { getServerDataDir, markStopped } from "./manager.js";
import path from "path";
import fs from "fs/promises";
import { createWriteStream } from "fs";

const terminals = new Map();
const vimBridgeRequests = new Map();
const logStreams = new Map();
const terminalBuffers = new Map();

const RUNTIME_DIR = path.join(import.meta.dir, "..", "data", ".runtime");
const VIM_WRAPPER_DIR = path.join(RUNTIME_DIR, "vim-wrappers");
const PTY_BRIDGE = path.join(import.meta.dir, "pty-bridge.py");

// 8-byte prefix: \x00 R E S I Z E \x00
const RESIZE_PREFIX = Buffer.from([0x00, 0x52, 0x45, 0x53, 0x49, 0x5a, 0x45, 0x00]);

const MAX_BUFFER_SIZE = 256 * 1024; // 256KB scrollback

export async function ensureVimWrappers(internalPort) {
  const { mkdir, writeFile, chmod } = await import("fs/promises");
  await mkdir(RUNTIME_DIR, { recursive: true });
  await mkdir(VIM_WRAPPER_DIR, { recursive: true });

  const wrapperContent = `#!/bin/bash
FILE="$1"
if [ -z "$FILE" ]; then echo "Usage: vim <file>"; exit 1; fi
if [[ "$FILE" != /* ]]; then FILE="$(pwd)/$FILE"; fi
RESPONSE=$(curl -s -X POST "http://127.0.0.1:${internalPort}/internal/vim-open" \\
  -H "Content-Type: application/json" \\
  -H "X-Vim-Token: $SHD_VIM_TOKEN" \\
  -d "{\\"file\\": \\"$FILE\\", \\"serverId\\": \\"$SHD_SERVER_ID\\"}")
if echo "$RESPONSE" | grep -q '"wait"'; then
  REQUEST_ID=$(echo "$RESPONSE" | grep -o '"requestId":"[^"]*"' | cut -d'"' -f4)
  while true; do
    sleep 0.5
    CHECK=$(curl -s "http://127.0.0.1:${internalPort}/internal/vim-check?requestId=$REQUEST_ID" \\
      -H "X-Vim-Token: $SHD_VIM_TOKEN")
    if echo "$CHECK" | grep -q '"done"'; then break; fi
  done
fi
`;

  for (const name of ["vim", "vi", "nano"]) {
    const p = path.join(VIM_WRAPPER_DIR, name);
    await writeFile(p, wrapperContent);
    await chmod(p, 0o755);
  }
}

// --- Scrollback buffer ---

function bufferOutput(serverId, data) {
  let buf = terminalBuffers.get(serverId);
  if (!buf) {
    buf = { chunks: [], totalSize: 0 };
    terminalBuffers.set(serverId, buf);
  }
  const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
  buf.chunks.push(chunk);
  buf.totalSize += chunk.length;
  while (buf.totalSize > MAX_BUFFER_SIZE && buf.chunks.length > 1) {
    const removed = buf.chunks.shift();
    buf.totalSize -= removed.length;
  }
}

function getBufferedOutput(serverId) {
  const buf = terminalBuffers.get(serverId);
  if (!buf || buf.chunks.length === 0) return null;
  return Buffer.concat(buf.chunks);
}

function clearBuffer(serverId) {
  terminalBuffers.delete(serverId);
}

// --- Log capture ---

function getLogPath(serverId) {
  return path.join(getServerDataDir(serverId), "latest.log");
}

export async function clearLog(serverId) {
  const logPath = getLogPath(serverId);
  try { await fs.writeFile(logPath, ""); } catch {}

  const old = logStreams.get(serverId);
  if (old) { old.end(); logStreams.delete(serverId); }

  const stream = createWriteStream(logPath, { flags: "a" });
  logStreams.set(serverId, stream);
}

function appendLog(serverId, data) {
  const stream = logStreams.get(serverId);
  if (stream) stream.write(data);
}

export async function readLog(serverId) {
  const logPath = getLogPath(serverId);
  try { return await fs.readFile(logPath, "utf-8"); } catch { return ""; }
}

// --- Terminal management ---

export function createTerminal(serverId, ws, cols = 80, rows = 24) {
  const existing = terminals.get(serverId);

  // If a PTY is still alive for this server, reattach the new WebSocket
  if (existing && existing.alive) {
    existing.ws = ws;

    // Replay scrollback buffer so client sees history
    const history = getBufferedOutput(serverId);
    if (history) {
      try { if (ws.readyState === 1) ws.send(history); } catch {}
    }

    // Resize to match the new client dimensions
    resizeTerminal(serverId, cols, rows);
    return existing.proc;
  }

  // No existing PTY, create a fresh one
  const dataDir = getServerDataDir(serverId);
  const vimToken = process.env.SESSION_SECRET || "vim-secret";

  // Clean up any dead entry
  if (existing) {
    try { existing.proc.kill(); } catch {}
    terminals.delete(serverId);
  }
  clearBuffer(serverId);

  if (!logStreams.has(serverId)) {
    const logPath = getLogPath(serverId);
    const stream = createWriteStream(logPath, { flags: "a" });
    logStreams.set(serverId, stream);
  }

  const proc = Bun.spawn(["python3", PTY_BRIDGE], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    cwd: dataDir,
    env: {
      ...process.env,
      HOME: dataDir,
      PATH: VIM_WRAPPER_DIR + ":" + (process.env.PATH || ""),
      TERM: "xterm-256color",
      SHD_SERVER_ID: serverId,
      SHD_VIM_TOKEN: vimToken,
      COLUMNS: String(cols),
      LINES: String(rows),
    },
  });

  const entry = { proc, ws, alive: true };
  terminals.set(serverId, entry);

  const pipeStream = async (stream) => {
    if (!stream) return;
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bufferOutput(serverId, value);
        appendLog(serverId, value);
        const entry = terminals.get(serverId);
        try { if (entry && entry.ws && entry.ws.readyState === 1) entry.ws.send(value); } catch {}
      }
    } catch {}
  };

  pipeStream(proc.stdout);
  pipeStream(proc.stderr);

  proc.exited.then(() => {
    const e = terminals.get(serverId);
    if (e) e.alive = false;
    terminals.delete(serverId);
    // Don't clear buffer -- keep it so reconnect can replay
    try {
      if (e && e.ws && e.ws.readyState === 1) {
        e.ws.send("\r\n\x1b[90m--- Terminal exited ---\x1b[0m\r\n");
      }
    } catch {}
  });

  setTimeout(() => {
    try {
      proc.stdin.write("export PS1='\\[\\033[0;37m\\]shd\\[\\033[0m\\]:\\[\\033[0;36m\\]\\w\\[\\033[0m\\] $ '\nclear\n");
      proc.stdin.flush();
    } catch {}
  }, 200);

  return proc;
}

export function writeToTerminal(serverId, data) {
  const entry = terminals.get(serverId);
  if (!entry || !entry.proc.stdin) return false;
  try {
    if (typeof data === "string") entry.proc.stdin.write(data);
    else entry.proc.stdin.write(new Uint8Array(data));
    entry.proc.stdin.flush();
    return true;
  } catch { return false; }
}

export function resizeTerminal(serverId, cols, rows) {
  const entry = terminals.get(serverId);
  if (!entry || !entry.proc.stdin) return;
  try {
    const buf = Buffer.alloc(12);
    RESIZE_PREFIX.copy(buf, 0);
    buf.writeUInt16BE(rows, 8);
    buf.writeUInt16BE(cols, 10);
    entry.proc.stdin.write(buf);
    entry.proc.stdin.flush();
  } catch {}
}

// Detach WebSocket without killing the PTY (called on ws close)
export function detachTerminal(serverId) {
  const entry = terminals.get(serverId);
  if (entry) entry.ws = null;
}

// Full destroy: kill PTY process and clean up (called on server delete / shutdown)
export function destroyTerminal(serverId) {
  const entry = terminals.get(serverId);
  if (!entry) return;
  const pid = entry.proc.pid;
  try { entry.proc.kill(); } catch {}
  // Also try to kill the entire process group to catch orphaned children (java, etc.)
  try { process.kill(-pid, "SIGTERM"); } catch {}
  setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch {} }, 1000);
  terminals.delete(serverId);
  clearBuffer(serverId);
}

export function destroyAllTerminals() {
  for (const [serverId] of terminals) {
    destroyTerminal(serverId);
    markStopped(serverId);
  }
}

export function isTerminalConnected(serverId) {
  return terminals.has(serverId);
}

export function handleVimOpen(serverId, filePath) {
  const requestId = crypto.randomUUID();
  return {
    requestId,
    promise: new Promise((resolve) => {
      vimBridgeRequests.set(requestId, { resolve, serverId, filePath });
    }),
  };
}

export function checkVimRequest(requestId) {
  return !vimBridgeRequests.has(requestId);
}

export function completeVimRequest(requestId) {
  const entry = vimBridgeRequests.get(requestId);
  if (entry) { entry.resolve(); vimBridgeRequests.delete(requestId); }
}

export function getTerminalWs(serverId) {
  const entry = terminals.get(serverId);
  return entry ? entry.ws : null;
}
