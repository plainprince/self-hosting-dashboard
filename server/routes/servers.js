import { Router } from "express";
import {
  listServers, getServer, createServer, updateServer, deleteServer,
  downloadJarFromUrl, getAllProviders, getSoftware, ensureJar, prepareStart,
  getLockedFiles, parseLockedFile, serializeLockedFile, getStopCommand,
  getServerDataDir,
} from "../manager.js";
import { writeToTerminal, clearLog, readLog } from "../terminal.js";
import fs from "fs/promises";
import path from "path";

const router = Router();

router.get("/api/servers", (req, res) => { res.json(listServers()); });

router.get("/api/servers/:id", (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: "Server not found" });
  res.json(server);
});

router.post("/api/servers", async (req, res) => {
  try {
    const { name, provider, version, port, jar_url } = req.body;
    const server = await createServer({ name, provider: provider || "paper", version, port, jar_url });
    res.json(server);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.put("/api/servers/:id", (req, res) => {
  try { res.json(updateServer(req.params.id, req.body)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete("/api/servers/:id", async (req, res) => {
  try { await deleteServer(req.params.id); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/api/servers/:id/start", async (req, res) => {
  try {
    const { command, server } = await prepareStart(req.params.id);
    await clearLog(req.params.id);

    const shdPort = Number(process.env.SHD_PORT) || 3000;
    const token = process.env.SESSION_SECRET || "vim-secret";
    const callback = `curl -s -X POST http://127.0.0.1:${shdPort}/internal/server-exited -H "X-Vim-Token: ${token}" -H "Content-Type: application/json" -d '{"serverId":"${req.params.id}"}'`;
    const fullCommand = `${command}; ${callback}`;

    const written = writeToTerminal(req.params.id, fullCommand + "\n");
    res.json({ ...server, command: fullCommand, terminalConnected: written });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/api/servers/:id/stop", async (req, res) => {
  try {
    writeToTerminal(req.params.id, getStopCommand() + "\n");
    res.json(getServer(req.params.id));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.get("/api/servers/:id/locked-files", (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: "Server not found" });
  res.json(getLockedFiles());
});

router.get("/api/servers/:id/locked-file/:filename", async (req, res) => {
  try {
    const dataDir = getServerDataDir(req.params.id);
    const filePath = path.join(dataDir, req.params.filename);
    const content = await fs.readFile(filePath, "utf-8");
    const fields = parseLockedFile(req.params.filename, content);
    res.json({ fields });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.put("/api/servers/:id/locked-file/:filename", async (req, res) => {
  try {
    const dataDir = getServerDataDir(req.params.id);
    const filePath = path.join(dataDir, req.params.filename);
    const content = serializeLockedFile(req.params.filename, req.body.fields);
    await fs.writeFile(filePath, content);
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/api/servers/:id/download-jar", async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "URL is required" });
  try { res.json({ ok: true, filename: await downloadJarFromUrl(req.params.id, url) }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/api/servers/:id/ensure-jar", async (req, res) => {
  try { res.json({ ok: true, filename: await ensureJar(req.params.id) }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.get("/api/servers/:id/logs", async (req, res) => {
  try {
    const content = await readLog(req.params.id);
    res.json({ content });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.get("/api/providers", (req, res) => { res.json(getAllProviders()); });

router.get("/api/providers/:key/resolve", async (req, res) => {
  const sw = getSoftware(req.params.key);
  if (!sw) return res.status(404).json({ error: "Unknown provider" });
  try {
    const url = await sw.resolveJarUrl(req.query.version);
    res.json({ url });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

export default router;
