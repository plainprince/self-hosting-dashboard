import { Router } from "express";
import db from "../db.js";

const router = Router();

/**
 * Detect public IP on startup.
 */
let cachedPublicIP = null;

export async function detectPublicIP() {
  if (process.env.PRIVACY_MODE === "true") {
    cachedPublicIP = "127.0.0.1";
    return;
  }

  if (process.env.PUBLIC_IP) {
    cachedPublicIP = process.env.PUBLIC_IP;
    return;
  }

  try {
    const res = await fetch("https://api.ipify.org?format=text");
    cachedPublicIP = (await res.text()).trim();
  } catch {
    cachedPublicIP = "127.0.0.1";
  }
}

// Get public IP
router.get("/api/config/public-ip", (req, res) => {
  res.json({ ip: cachedPublicIP || "127.0.0.1" });
});

// Get/set global config values
router.get("/api/config/:key", (req, res) => {
  const row = db.query("SELECT value FROM config WHERE key = ?").get(req.params.key);
  res.json({ key: req.params.key, value: row ? row.value : null });
});

router.put("/api/config/:key", (req, res) => {
  db.query("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    req.params.key,
    req.body.value
  );
  res.json({ ok: true });
});

export default router;
