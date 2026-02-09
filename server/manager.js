import { v4 as uuidv4 } from "uuid";
import path from "path";
import fs from "fs/promises";
import db from "./db.js";
import { resolvePort } from "./port-finder.js";

const DATA_DIR = path.join(import.meta.dir, "..", "data");
const SERVERS_DIR = path.join(DATA_DIR, "servers");
const JAR_CACHE_DIR = path.join(DATA_DIR, "jars");

// --- Software definitions (hardcoded) ---

const MC_VERSIONS = [
  "1.21.4", "1.21.3", "1.21.2", "1.21.1", "1.21",
  "1.20.6", "1.20.4", "1.20.3", "1.20.2", "1.20.1", "1.20",
  "1.19.4", "1.19.3", "1.19.2", "1.19.1", "1.19",
  "1.18.2", "1.18.1", "1.18",
  "1.17.1", "1.17",
  "1.16.5", "1.16.4", "1.16.3", "1.16.2", "1.16.1",
  "1.15.2", "1.14.4", "1.13.2", "1.12.2",
];

const SOFTWARE = {
  paper: {
    name: "Paper", versions: MC_VERSIONS, requiresManualJar: false,
    async resolveJarUrl(version) {
      const res = await fetch(`https://api.papermc.io/v2/projects/paper/versions/${version}/builds`);
      if (!res.ok) return null;
      const data = await res.json();
      const builds = data.builds || [];
      if (builds.length === 0) return null;
      const latest = builds[builds.length - 1];
      const dl = latest.downloads?.application;
      if (!dl) return null;
      return `https://api.papermc.io/v2/projects/paper/versions/${version}/builds/${latest.build}/downloads/${dl.name}`;
    },
  },
  purpur: {
    name: "Purpur", versions: MC_VERSIONS, requiresManualJar: false,
    async resolveJarUrl(version) {
      return `https://api.purpurmc.org/v2/purpur/${version}/latest/download`;
    },
  },
  vanilla: {
    name: "Vanilla", versions: MC_VERSIONS, requiresManualJar: false,
    async resolveJarUrl(version) {
      const manifest = await fetch("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
      const mdata = await manifest.json();
      const ver = mdata.versions.find((v) => v.id === version);
      if (!ver) return null;
      const vres = await fetch(ver.url);
      const vdata = await vres.json();
      return vdata.downloads?.server?.url || null;
    },
  },
  fabric: {
    name: "Fabric", versions: MC_VERSIONS, requiresManualJar: false,
    async resolveJarUrl(version) {
      const loaders = await fetch("https://meta.fabricmc.net/v2/versions/loader");
      const loaderData = await loaders.json();
      const latestLoader = loaderData[0]?.version;
      const installers = await fetch("https://meta.fabricmc.net/v2/versions/installer");
      const installerData = await installers.json();
      const latestInstaller = installerData[0]?.version;
      if (!latestLoader || !latestInstaller) return null;
      return `https://meta.fabricmc.net/v2/versions/loader/${version}/${latestLoader}/${latestInstaller}/server/jar`;
    },
  },
  forge: {
    name: "Forge", versions: MC_VERSIONS, requiresManualJar: true,
    async resolveJarUrl() { return null; },
  },
  custom: {
    name: "Custom", versions: [], requiresManualJar: true,
    async resolveJarUrl() { return null; },
  },
};

// --- server.properties schema ---

const SERVER_PROPERTIES_SCHEMA = [
  { key: "server-port", type: "number", description: "Port the server listens on" },
  { key: "server-ip", type: "string", description: "IP to bind to (leave empty for all)" },
  { key: "motd", type: "motd", description: "Message of the day shown in server list" },
  { key: "max-players", type: "number", description: "Maximum player count" },
  { key: "difficulty", type: "select", options: ["peaceful", "easy", "normal", "hard"], description: "Game difficulty" },
  { key: "gamemode", type: "select", options: ["survival", "creative", "adventure", "spectator"], description: "Default game mode" },
  { key: "level-name", type: "string", description: "Name of the world folder" },
  { key: "level-seed", type: "string", description: "World generation seed" },
  { key: "level-type", type: "select", options: ["minecraft:normal", "minecraft:flat", "minecraft:large_biomes", "minecraft:amplified", "minecraft:single_biome_surface"], description: "World type" },
  { key: "online-mode", type: "boolean", description: "Verify players against Mojang" },
  { key: "pvp", type: "boolean", description: "Allow player vs player combat" },
  { key: "spawn-animals", type: "boolean", description: "Spawn animals" },
  { key: "spawn-monsters", type: "boolean", description: "Spawn hostile mobs" },
  { key: "spawn-npcs", type: "boolean", description: "Spawn villagers" },
  { key: "allow-flight", type: "boolean", description: "Allow flight in survival" },
  { key: "allow-nether", type: "boolean", description: "Enable the Nether dimension" },
  { key: "white-list", type: "boolean", description: "Enable whitelist" },
  { key: "enable-command-block", type: "boolean", description: "Enable command blocks" },
  { key: "spawn-protection", type: "number", description: "Spawn protection radius" },
  { key: "view-distance", type: "number", description: "View distance in chunks" },
  { key: "simulation-distance", type: "number", description: "Simulation distance in chunks" },
  { key: "max-world-size", type: "number", description: "Maximum world border radius" },
  { key: "enable-rcon", type: "boolean", description: "Enable remote console" },
  { key: "rcon.port", type: "number", description: "RCON port" },
  { key: "rcon.password", type: "string", description: "RCON password" },
  { key: "enable-query", type: "boolean", description: "Enable GameSpy4 query" },
  { key: "query.port", type: "number", description: "Query port" },
  { key: "enable-status", type: "boolean", description: "Show server in multiplayer list" },
  { key: "hardcore", type: "boolean", description: "Hardcore mode" },
  { key: "force-gamemode", type: "boolean", description: "Force default gamemode on join" },
];

// --- Properties parsing ---

function parseProperties(content) {
  const result = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const raw = trimmed.substring(eqIdx + 1).trim();
    result[trimmed.substring(0, eqIdx).trim()] = raw.replace(/\\:/g, ":").replace(/\\\\/g, "\\");
  }
  return result;
}

function serializeProperties(fields) {
  const lines = ["#Minecraft server properties", "#Generated by shd"];
  for (const f of fields) {
    const escaped = f.value.replace(/\\/g, "\\\\").replace(/:/g, "\\:");
    lines.push(`${f.key}=${escaped}`);
  }
  return lines.join("\n") + "\n";
}

// --- Locked file handling ---

export function getLockedFiles() { return ["server.properties"]; }

export function parseLockedFile(filename, content) {
  if (filename !== "server.properties") return [];
  const parsed = parseProperties(content);
  const fields = [];
  for (const s of SERVER_PROPERTIES_SCHEMA) {
    fields.push({
      key: s.key,
      value: String(parsed[s.key] !== undefined ? parsed[s.key] : ""),
      type: s.type, description: s.description, options: s.options || null,
    });
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!SERVER_PROPERTIES_SCHEMA.find((s) => s.key === key)) {
      fields.push({ key, value: String(value), type: "string", description: "", options: null });
    }
  }
  return fields;
}

export function serializeLockedFile(filename, fields) {
  return serializeProperties(fields);
}

// --- Default files ---

function generateDefaultFiles(port) {
  return {
    "eula.txt": "eula=true\n",
    "server.properties": serializeProperties([
      { key: "server-port", value: String(port) },
      { key: "server-ip", value: "" },
      { key: "motd", value: "A Minecraft Server" },
      { key: "max-players", value: "20" },
      { key: "difficulty", value: "easy" },
      { key: "gamemode", value: "survival" },
      { key: "level-name", value: "world" },
      { key: "level-seed", value: "" },
      { key: "level-type", value: "minecraft:normal" },
      { key: "online-mode", value: "true" },
      { key: "pvp", value: "true" },
      { key: "spawn-animals", value: "true" },
      { key: "spawn-monsters", value: "true" },
      { key: "spawn-npcs", value: "true" },
      { key: "allow-flight", value: "false" },
      { key: "allow-nether", value: "true" },
      { key: "white-list", value: "false" },
      { key: "enable-command-block", value: "false" },
      { key: "spawn-protection", value: "16" },
      { key: "view-distance", value: "10" },
      { key: "simulation-distance", value: "10" },
      { key: "max-world-size", value: "29999984" },
      { key: "enable-rcon", value: "false" },
      { key: "rcon.port", value: "25575" },
      { key: "rcon.password", value: "" },
      { key: "enable-query", value: "false" },
      { key: "query.port", value: "25565" },
      { key: "enable-status", value: "true" },
      { key: "hardcore", value: "false" },
      { key: "force-gamemode", value: "false" },
    ]),
  };
}

// --- Provider API ---

export function getAllProviders() {
  return Object.entries(SOFTWARE).map(([key, s]) => ({
    key, name: s.name, versions: s.versions, requiresManualJar: s.requiresManualJar,
  }));
}

export function getSoftware(key) {
  return SOFTWARE[key] || SOFTWARE.paper;
}

// --- Server CRUD ---

export function listServers() {
  return db.query("SELECT * FROM servers ORDER BY created_at DESC").all();
}

export function getServer(id) {
  return db.query("SELECT * FROM servers WHERE id = ?").get(id) || null;
}

export async function createServer({ name, provider, version, port, jar_url }) {
  const sw = getSoftware(provider);
  const id = uuidv4();
  const resolvedPort = resolvePort(port || 25565);
  const dataDir = path.join(SERVERS_DIR, id);

  await fs.mkdir(dataDir, { recursive: true });

  db.query(
    "INSERT INTO servers (id, name, provider, software, version, port, jar_url) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(id, name || "New Server", provider || "paper", sw.name, version || "1.21.4", resolvedPort, jar_url || "");

  for (const [filename, content] of Object.entries(generateDefaultFiles(resolvedPort))) {
    await fs.writeFile(path.join(dataDir, filename), content);
  }

  return getServer(id);
}

export function updateServer(id, fields) {
  const existing = db.query("SELECT * FROM servers WHERE id = ?").get(id);
  if (!existing) throw new Error("Server not found");

  const allowed = ["name", "description", "color", "port", "jar_path", "provider", "software", "version", "jar_url"];
  const updates = [];
  const values = [];

  for (const key of allowed) {
    if (fields[key] !== undefined) {
      let value = fields[key];
      if (key === "port") value = resolvePort(Number(value), id);
      if (key === "provider" && SOFTWARE[value]) {
        updates.push("software = ?");
        values.push(SOFTWARE[value].name);
      }
      updates.push(`${key} = ?`);
      values.push(value);
    }
  }

  if (updates.length === 0) return getServer(id);
  values.push(id);
  db.query(`UPDATE servers SET ${updates.join(", ")} WHERE id = ?`).run(...values);
  return getServer(id);
}

export async function deleteServer(id) {
  try { await fs.rm(path.join(SERVERS_DIR, id), { recursive: true, force: true }); } catch {}
  db.query("DELETE FROM servers WHERE id = ?").run(id);
}

export function getServerDataDir(id) {
  return path.join(SERVERS_DIR, id);
}

// --- Jar cache ---

function jarCacheKey(provider, version) {
  return `${provider}-${version}.jar`;
}

async function getCachedJar(provider, version) {
  const cached = path.join(JAR_CACHE_DIR, jarCacheKey(provider, version));
  try { await fs.access(cached); return cached; } catch { return null; }
}

async function downloadToCache(provider, version, url) {
  await fs.mkdir(JAR_CACHE_DIR, { recursive: true });
  const filename = jarCacheKey(provider, version);
  const dest = path.join(JAR_CACHE_DIR, filename);

  console.log(`[jar-cache] Downloading ${provider} ${version} -> ${dest}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);

  const buffer = await response.arrayBuffer();
  await fs.writeFile(dest, Buffer.from(buffer));
  console.log(`[jar-cache] Cached ${filename} (${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  return dest;
}

async function linkJarToServer(serverId, cachedPath) {
  const dataDir = path.join(SERVERS_DIR, serverId);
  const filename = path.basename(cachedPath);
  const dest = path.join(dataDir, filename);

  try { await fs.unlink(dest); } catch {}
  try { await fs.symlink(cachedPath, dest); } catch { await fs.copyFile(cachedPath, dest); }

  db.query("UPDATE servers SET jar_path = ? WHERE id = ?").run(filename, serverId);
  return filename;
}

export async function ensureJar(serverId) {
  const row = db.query("SELECT * FROM servers WHERE id = ?").get(serverId);
  if (!row) throw new Error("Server not found");

  if (row.jar_path) {
    const jarFullPath = path.join(SERVERS_DIR, serverId, row.jar_path);
    try { await fs.access(jarFullPath); return row.jar_path; } catch {}
  }

  const sw = getSoftware(row.provider);

  if (row.jar_url) return await downloadJarFromUrl(serverId, row.jar_url);

  if (sw.requiresManualJar) {
    throw new Error("This server type requires a jar URL. Set one in the config tab.");
  }

  let cached = await getCachedJar(row.provider, row.version);
  if (!cached) {
    const url = await sw.resolveJarUrl(row.version);
    if (!url) throw new Error(`Could not resolve jar URL for ${sw.name} ${row.version}`);
    cached = await downloadToCache(row.provider, row.version, url);
  }

  return await linkJarToServer(serverId, cached);
}

export async function downloadJarFromUrl(serverId, url) {
  const dataDir = path.join(SERVERS_DIR, serverId);
  await fs.mkdir(dataDir, { recursive: true });

  let filename;
  try {
    const urlPath = new URL(url).pathname;
    filename = urlPath.split("/").pop() || "server.jar";
    if (!filename.endsWith(".jar")) filename = "server.jar";
  } catch { filename = "server.jar"; }

  const destPath = path.join(dataDir, filename);
  console.log(`[manager] Downloading ${url} -> ${destPath}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);

  const buffer = await response.arrayBuffer();
  await fs.writeFile(destPath, Buffer.from(buffer));
  db.query("UPDATE servers SET jar_path = ?, jar_url = ? WHERE id = ?").run(filename, url, serverId);
  console.log(`[manager] Downloaded ${filename} (${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  return filename;
}

// --- Start / Stop ---

async function cleanupBeforeStart(id, port) {
  const dataDir = path.join(SERVERS_DIR, id);

  try {
    const proc = Bun.spawnSync(["lsof", "-ti", `:${port}`]);
    const pids = proc.stdout.toString().trim().split("\n").filter(Boolean);
    for (const pidStr of pids) {
      const pid = Number(pidStr);
      if (pid > 0) {
        try { process.kill(pid, "SIGKILL"); } catch {}
        console.log(`[cleanup] Killed stale PID ${pid} on port ${port}`);
      }
    }
  } catch {}

  const glob = new Bun.Glob("**/session.lock");
  for await (const match of glob.scan({ cwd: dataDir, absolute: true })) {
    try { await fs.unlink(match); console.log(`[cleanup] Removed stale ${match}`); } catch {}
  }
}

export async function prepareStart(id) {
  const row = db.query("SELECT * FROM servers WHERE id = ?").get(id);
  if (!row) throw new Error("Server not found");
  if (row.status === "running") throw new Error("Server is already running");

  await cleanupBeforeStart(id, row.port);
  await ensureJar(id);

  const updatedRow = db.query("SELECT * FROM servers WHERE id = ?").get(id);
  const dataDir = path.join(SERVERS_DIR, id);
  const jarPath = updatedRow.jar_path;

  if (!jarPath) throw new Error("No jar configured. Select a version or upload a jar in the config tab.");

  const jarFullPath = path.join(dataDir, jarPath);
  try { await fs.access(jarFullPath); } catch {
    throw new Error(`Jar not found: ${jarPath}`);
  }

  // Update port in server.properties
  const propsPath = path.join(dataDir, "server.properties");
  try {
    let content = await fs.readFile(propsPath, "utf-8");
    content = content.replace(/^server-port=.*/m, `server-port=${updatedRow.port}`);
    await fs.writeFile(propsPath, content);
  } catch {}

  // Write start.sh
  const cmd = `java -jar "${jarPath}" nogui`;
  await fs.writeFile(path.join(dataDir, "start.sh"), `#!/bin/bash\n${cmd}\n`, { mode: 0o755 });

  db.query("UPDATE servers SET status = 'running' WHERE id = ?").run(id);
  return { command: cmd, server: getServer(id) };
}

export function markStopped(id) {
  db.query("UPDATE servers SET status = 'stopped' WHERE id = ?").run(id);
  return getServer(id);
}

export function getStopCommand() {
  return "stop";
}
