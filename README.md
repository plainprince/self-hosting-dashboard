# fake-self-hosting

Web dashboard for managing Minecraft servers with a real terminal, visual config editors, file browser, and jar store. Runs on Bun with Express -- no bundler, no TypeScript.

## Quick start

```bash
# Install dependencies
bun install

# Copy and edit the env file
cp .env.example .env

# Start the server
bun run dev
```

Open `http://localhost:3000` and sign in with the credentials from your `.env`.

## Features

- **Server management** -- create, start, stop, delete Minecraft servers
- **Real terminal** -- full PTY via xterm.js + Bun.Terminal, scoped to each server's directory
- **File browser** -- browse, edit, create, upload, and delete files per server
- **Visual config editor** -- server.properties and eula.txt are parsed into form fields
- **Vim bridge** -- typing `vim`, `vi`, or `nano` in the terminal opens the web GUI editor
- **Jar store** -- add download URLs for server jars, download them to any server
- **Port management** -- configurable ports with automatic collision detection (auto-increments)
- **Extensible** -- add new server types by extending `ServerProvider`

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `FSH_USERNAME` | - | Login username (required) |
| `FSH_PASSWORD` | - | Login password (required) |
| `FSH_PORT` | `3000` | Dashboard port |
| `PRIVACY_MODE` | `false` | Use 127.0.0.1 instead of public IP |
| `PUBLIC_IP` | auto-detect | Override the displayed public IP |
| `SESSION_SECRET` | - | Session signing secret |

## Extending with new server types

Create a new provider in `server/providers/`:

```javascript
import ServerProvider from "./ServerProvider.js";

export default class MyServer extends ServerProvider {
  static get providerName() { return "My Server"; }
  static get providerKey() { return "myserver"; }

  getLockedFiles() { return ["config.yml"]; }

  parseLockedFile(filename, content) {
    // Return array of { key, value, type, description }
  }

  serializeLockedFile(filename, fields) {
    // Return file content string
  }

  async start() {
    // Spawn the server process
    this.process = Bun.spawn([...], { cwd: this.dataDir });
    return this.process;
  }
}
```

Then register it in `server/manager.js` in the `PROVIDERS` map.

## Tech stack

- **Bun** -- runtime
- **Express** -- HTTP server
- **bun:sqlite** -- database
- **xterm.js** -- terminal emulator
- **Bun.Terminal** -- server-side PTY
- **Tailwind CSS v4 CDN** -- styling
- **Vanilla JS** -- no framework, no bundler
