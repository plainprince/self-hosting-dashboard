import db from "./db.js";
import net from "net";

/**
 * Get all ports currently assigned to servers.
 */
export function getUsedPorts() {
  const rows = db.query("SELECT port FROM servers").all();
  return new Set(rows.map((r) => r.port));
}

/**
 * Resolve a desired port -- if it's already taken by another server,
 * keep incrementing until a free one is found.
 * @param {number} desired - The port the user wants
 * @param {string|null} excludeServerId - Exclude this server's own port from collision check
 * @returns {number} The resolved (possibly bumped) port
 */
export function resolvePort(desired, excludeServerId = null) {
  const rows = db.query("SELECT port, id FROM servers").all();
  const usedPorts = new Set();
  for (const row of rows) {
    if (row.id !== excludeServerId) {
      usedPorts.add(row.port);
    }
  }

  let port = desired;
  while (usedPorts.has(port)) {
    port++;
  }

  if (port > 65535) {
    throw new Error("No available ports");
  }

  return port;
}

/**
 * Quick check if a port is available on the system.
 */
export function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "0.0.0.0");
  });
}
