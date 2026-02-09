import bcrypt from "bcrypt";
import db from "./db.js";

const SALT_ROUNDS = 10;

/**
 * Ensure the .env user exists in the database (upsert on startup).
 */
export async function ensureUser() {
  const username = process.env.SHD_USERNAME;
  const password = process.env.SHD_PASSWORD;

  if (!username || !password) {
    throw new Error("SHD_USERNAME and SHD_PASSWORD must be set in .env");
  }

  const existing = db.query("SELECT id, password_hash FROM users WHERE username = ?").get(username);

  if (!existing) {
    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    db.query("INSERT INTO users (username, password_hash) VALUES (?, ?)").run(username, hash);
    console.log(`[auth] Created user '${username}'`);
  } else {
    // Update password if changed
    const match = await bcrypt.compare(password, existing.password_hash);
    if (!match) {
      const hash = await bcrypt.hash(password, SALT_ROUNDS);
      db.query("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, existing.id);
      console.log(`[auth] Updated password for '${username}'`);
    }
  }
}

/**
 * Validate credentials. Returns user object or null.
 */
export async function validateCredentials(username, password) {
  const user = db.query("SELECT id, username, password_hash FROM users WHERE username = ?").get(username);
  if (!user) return null;

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) return null;

  return { id: user.id, username: user.username };
}

/**
 * Express middleware: require authenticated session.
 */
export function requireAuth(req, res, next) {
  if (req.session && req.session.user) {
    return next();
  }
  // Allow login-related routes
  if (req.path === "/api/login") return next();

  // For API routes, return 401 JSON
  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Not authenticated" });
  }

  // For page requests, redirect to login
  return res.redirect("/login.html");
}
