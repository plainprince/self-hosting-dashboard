import { Router } from "express";
import {
  handleVimOpen,
  checkVimRequest,
  completeVimRequest,
  getTerminalWs,
} from "./terminal.js";
import { getServerDataDir } from "./manager.js";
import path from "path";

const router = Router();

/**
 * Validate vim-bridge token.
 */
function validateVimToken(req, res, next) {
  const token = req.headers["x-vim-token"];
  const expected = process.env.SESSION_SECRET || "vim-secret";
  if (token !== expected) {
    return res.status(403).json({ error: "Invalid token" });
  }
  next();
}

/**
 * POST /internal/vim-open
 * Called by the vim wrapper script when the user types vim/vi/nano <file>.
 */
router.post("/internal/vim-open", validateVimToken, (req, res) => {
  const { file, serverId } = req.body;
  if (!file || !serverId) {
    return res.status(400).json({ error: "Missing file or serverId" });
  }

  // Ensure the file is within the server's data directory
  const dataDir = getServerDataDir(serverId);
  const resolvedFile = path.resolve(file);
  if (!resolvedFile.startsWith(dataDir)) {
    return res.status(403).json({ error: "File outside server directory" });
  }

  const relativePath = path.relative(dataDir, resolvedFile);

  // Send a message to the browser via the terminal's WebSocket
  const ws = getTerminalWs(serverId);
  if (ws && ws.readyState === 1) {
    const { requestId } = handleVimOpen(serverId, relativePath);

    // Send open-editor command to the client
    // Prefix with \x00 to distinguish from PTY data
    ws.send(
      "\x00" + JSON.stringify({
        type: "vim-bridge",
        action: "open",
        file: relativePath,
        requestId,
        serverId,
      })
    );

    res.json({ wait: true, requestId });
  } else {
    res.json({ wait: false, error: "No active terminal connection" });
  }
});

/**
 * GET /internal/vim-check?requestId=...
 * Polled by the vim wrapper script to check if the editor was closed.
 */
router.get("/internal/vim-check", validateVimToken, (req, res) => {
  const { requestId } = req.query;
  if (!requestId) {
    return res.status(400).json({ error: "Missing requestId" });
  }

  const done = checkVimRequest(requestId);
  res.json({ done });
});

/**
 * POST /internal/vim-close
 * Called by the browser when the user closes the editor.
 */
router.post("/internal/vim-close", (req, res) => {
  const { requestId } = req.body;
  if (!requestId) {
    return res.status(400).json({ error: "Missing requestId" });
  }
  completeVimRequest(requestId);
  res.json({ ok: true });
});

export default router;
