/**
 * Terminal management: xterm.js + WebSocket to server PTY.
 * PTY persists on the server across reconnections; scrollback is replayed.
 */

let term = null;
let termWs = null;
let termFit = null;
let termServerId = null;
let reconnectTimer = null;

function initTerminal() {
  const serverId = window.SHD.currentServerId;
  if (!serverId) return;

  // If already connected to this server, just fit
  if (termServerId === serverId && term && termWs && termWs.readyState === 1) {
    fitTerminal();
    return;
  }

  // Same server but WS disconnected: reconnect without destroying xterm
  if (termServerId === serverId && term) {
    connectWebSocket(serverId);
    return;
  }

  // Different server or no terminal yet: full setup
  destroyCurrentTerminal();

  const container = document.getElementById("terminal-el");
  container.innerHTML = "";

  termServerId = serverId;

  term = new Terminal({
    theme: {
      background: "#000000",
      foreground: "#ffffff",
      cursor: "#ffffff",
      cursorAccent: "#000000",
      selectionBackground: "rgba(255, 255, 255, 0.15)",
      black: "#000000",
      red: "#ff453a",
      green: "#30d158",
      yellow: "#ffd60a",
      blue: "#0a84ff",
      magenta: "#bf5af2",
      cyan: "#64d2ff",
      white: "#ffffff",
      brightBlack: "#555555",
      brightRed: "#ff6961",
      brightGreen: "#4cd964",
      brightYellow: "#ffe620",
      brightBlue: "#409cff",
      brightMagenta: "#da8fff",
      brightCyan: "#70d7ff",
      brightWhite: "#ffffff",
    },
    fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
    fontSize: 13,
    lineHeight: 1.3,
    cursorBlink: true,
    cursorStyle: "block",
    scrollback: 5000,
    allowProposedApi: true,
  });

  termFit = new FitAddon.FitAddon();
  term.loadAddon(termFit);

  try {
    const webLinks = new WebLinksAddon.WebLinksAddon();
    term.loadAddon(webLinks);
  } catch {}

  term.open(container);
  fitTerminal();

  // Send user input to server
  term.onData((data) => {
    if (termWs && termWs.readyState === 1) {
      termWs.send(data);
    }
  });

  // Handle resize
  term.onResize(({ cols, rows }) => {
    if (termWs && termWs.readyState === 1) {
      termWs.send(JSON.stringify({ type: "resize", cols, rows }));
    }
  });

  // Resize observer
  const resizeObserver = new ResizeObserver(() => fitTerminal());
  resizeObserver.observe(container);

  connectWebSocket(serverId);
}

function connectWebSocket(serverId) {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (termWs && (termWs.readyState === 0 || termWs.readyState === 1)) {
    termWs.close();
  }

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  termWs = new WebSocket(`${protocol}//${location.host}/ws/terminal/${serverId}`);
  termWs.binaryType = "arraybuffer";

  termWs.addEventListener("open", () => {
    // On reconnect to an existing PTY, the server replays history.
    // Clear the local xterm so replayed content doesn't duplicate.
    term.clear();
    termWs.send(JSON.stringify({ type: "init", cols: term.cols, rows: term.rows }));
  });

  termWs.addEventListener("message", (event) => {
    const data = event.data;

    // Check for control messages (prefixed with \x00)
    if (typeof data === "string" && data.charAt(0) === "\x00") {
      try {
        const msg = JSON.parse(data.slice(1));
        if (msg.type === "vim-bridge" && msg.action === "open") {
          handleVimBridgeOpen(msg);
          return;
        }
      } catch {}
      return;
    }

    if (data instanceof ArrayBuffer) {
      term.write(new Uint8Array(data));
    } else {
      term.write(data);
    }
  });

  termWs.addEventListener("close", () => {
    // Auto-reconnect after a delay if still viewing this server
    reconnectTimer = setTimeout(() => {
      if (termServerId === serverId && term) {
        connectWebSocket(serverId);
      }
    }, 2000);
  });
}

function fitTerminal() {
  if (termFit) {
    try { termFit.fit(); } catch {}
  }
}

function destroyCurrentTerminal() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (termWs) {
    termWs.close();
    termWs = null;
  }
  if (term) {
    term.dispose();
    term = null;
  }
  termFit = null;
  termServerId = null;
}

/**
 * Handle vim-bridge open request: switch to the appropriate tab.
 */
function handleVimBridgeOpen(msg) {
  const { file, requestId, serverId } = msg;

  const lockedFiles = window.SHD.lockedFiles || [];
  if (lockedFiles.includes(file)) {
    window.SHD.switchTab("locked-" + file);
  } else {
    window.SHD.switchTab("files");
    setTimeout(() => {
      if (typeof openFileInEditor === "function") {
        openFileInEditor(file, requestId);
      }
    }, 100);
  }

  window._activeVimRequest = requestId;
}

/**
 * Close the active vim-bridge request.
 */
function closeVimBridge() {
  if (window._activeVimRequest) {
    fetch("/internal/vim-close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: window._activeVimRequest }),
    }).catch(() => {});
    window._activeVimRequest = null;
  }
}
