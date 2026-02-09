import { Database } from "bun:sqlite";
import path from "path";
import { mkdirSync } from "fs";

const DATA_DIR = path.join(import.meta.dir, "..", "data");
mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "shd.sqlite");
const db = new Database(DB_PATH, { create: true });

db.exec("PRAGMA journal_mode=WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    color TEXT DEFAULT '#007AFF',
    provider TEXT NOT NULL DEFAULT 'paper',
    software TEXT DEFAULT 'Paper',
    version TEXT DEFAULT '1.21.4',
    port INTEGER NOT NULL,
    jar_path TEXT DEFAULT '',
    jar_url TEXT DEFAULT '',
    status TEXT DEFAULT 'stopped',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

// On startup, reset any servers marked as running (stale from previous crash/kill)
db.exec("UPDATE servers SET status = 'stopped' WHERE status = 'running'");

export default db;
