import { Router } from "express";
import path from "path";
import fs from "fs/promises";
import { getServerDataDir } from "../manager.js";

const router = Router();

const ALLOWED_UPLOAD_EXT = new Set([
  ".txt", ".cfg", ".conf", ".ini", ".yml", ".yaml",
  ".json", ".toml", ".properties", ".log", ".csv",
  ".jar", ".sh", ".bat",
]);

function resolveSafe(serverId, filePath) {
  const dataDir = getServerDataDir(serverId);
  const resolved = path.resolve(dataDir, filePath || "");
  if (!resolved.startsWith(dataDir)) return null;
  return resolved;
}

router.get("/api/servers/:id/files", async (req, res) => {
  const target = resolveSafe(req.params.id, req.query.path || "");
  if (!target) return res.status(403).json({ error: "Invalid path" });

  try {
    const entries = await fs.readdir(target, { withFileTypes: true });
    const items = entries
      .filter((e) => !e.name.startsWith("."))
      .map((e) => ({
        name: e.name,
        type: e.isDirectory() ? "directory" : "file",
        path: path.relative(getServerDataDir(req.params.id), path.join(target, e.name)),
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    res.json(items);
  } catch (err) {
    if (err.code === "ENOENT") return res.json([]);
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/servers/:id/files/read", async (req, res) => {
  const target = resolveSafe(req.params.id, req.query.path);
  if (!target) return res.status(403).json({ error: "Invalid path" });

  try {
    const content = await fs.readFile(target, "utf-8");
    res.json({ content, path: req.query.path });
  } catch (err) {
    if (err.code === "ENOENT") return res.status(404).json({ error: "File not found" });
    res.status(500).json({ error: err.message });
  }
});

router.put("/api/servers/:id/files/write", async (req, res) => {
  const target = resolveSafe(req.params.id, req.body.path);
  if (!target) return res.status(403).json({ error: "Invalid path" });

  try {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, req.body.content || "");
    res.json({ ok: true, path: req.body.path });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/servers/:id/files/mkdir", async (req, res) => {
  const target = resolveSafe(req.params.id, req.body.path);
  if (!target) return res.status(403).json({ error: "Invalid path" });

  try {
    await fs.mkdir(target, { recursive: true });
    res.json({ ok: true, path: req.body.path });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/servers/:id/files/upload", async (req, res) => {
  const filePath = req.body.path;
  const content = req.body.content;
  if (!filePath) return res.status(400).json({ error: "Path required" });

  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_UPLOAD_EXT.has(ext)) {
    return res.status(400).json({ error: `File type ${ext} not allowed. Allowed: ${[...ALLOWED_UPLOAD_EXT].join(", ")}` });
  }

  const target = resolveSafe(req.params.id, filePath);
  if (!target) return res.status(403).json({ error: "Invalid path" });

  try {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content || "");
    res.json({ ok: true, path: filePath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/servers/:id/files", async (req, res) => {
  const target = resolveSafe(req.params.id, req.query.path);
  if (!target) return res.status(403).json({ error: "Invalid path" });

  if (target === getServerDataDir(req.params.id)) {
    return res.status(403).json({ error: "Cannot delete root directory" });
  }

  try {
    const stat = await fs.stat(target);
    if (stat.isDirectory()) await fs.rm(target, { recursive: true });
    else await fs.unlink(target);
    res.json({ ok: true });
  } catch (err) {
    if (err.code === "ENOENT") return res.status(404).json({ error: "Not found" });
    res.status(500).json({ error: err.message });
  }
});

export default router;
