import { Router } from "express";
import { validateCredentials } from "../auth.js";

const router = Router();

router.post("/api/login", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: "Username and password required" });
  }

  const user = await validateCredentials(username, password);
  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  req.session.user = user;
  res.json({ ok: true, user: { username: user.username } });
});

router.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

router.get("/api/me", (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: "Not authenticated" });
  }
  res.json({ user: { username: req.session.user.username } });
});

export default router;
