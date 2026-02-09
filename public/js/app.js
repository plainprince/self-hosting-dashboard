const ACCENT_COLORS = [
  { hex: "#FF3B30", name: "Red" },
  { hex: "#FF9500", name: "Orange" },
  { hex: "#FFCC00", name: "Yellow" },
  { hex: "#28CD41", name: "Green" },
  { hex: "#55BEF0", name: "Cyan" },
  { hex: "#007AFF", name: "Blue" },
  { hex: "#5856D6", name: "Purple" },
  { hex: "#AF52DE", name: "Violet" },
  { hex: "#FF2D55", name: "Pink" },
  { hex: "#8E8E93", name: "Graphite" },
];

let currentServerId = null;
let currentTab = "config";
let servers = [];
let providers = [];
let publicIP = "127.0.0.1";
let lockedFiles = [];
let autoSaveTimer = null;
let lockedAutoSaveTimer = null;

(async function init() {
  try { await api.get("/api/me"); } catch { window.location.href = "/login.html"; return; }
  try { const d = await api.get("/api/config/public-ip"); publicIP = d.ip; } catch {}
  try { providers = await api.get("/api/providers"); } catch { providers = []; }
  await refreshServerList();
  setupEventListeners();
})();

async function refreshServerList() {
  try { servers = await api.get("/api/servers"); } catch { servers = []; }
  renderServerList();
}

function renderServerList() {
  const list = document.getElementById("server-list");
  list.innerHTML = "";
  if (servers.length === 0) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding: 1rem 0.75rem; font-size: 0.75rem; color: var(--text-tertiary);";
    empty.textContent = "No servers yet";
    list.appendChild(empty);
    return;
  }
  for (const server of servers) {
    const item = document.createElement("button");
    item.className = "sidebar-item" + (currentServerId === server.id ? " active" : "");
    item.style.width = "100%";
    item.innerHTML = `
      <span class="server-color-dot" style="background: ${escapeHtml(server.color)}"></span>
      <span style="flex: 1; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(server.name)}</span>
      <span class="status-dot ${server.status === "running" ? "running" : "stopped"}"></span>
    `;
    item.addEventListener("click", () => selectServer(server.id));
    list.appendChild(item);
  }
}

async function selectServer(id) {
  currentServerId = id;
  renderServerList();
  document.getElementById("empty-state").style.display = "none";
  document.getElementById("server-view").style.display = "flex";

  const server = servers.find((s) => s.id === id);
  if (!server) return;

  document.getElementById("header-color-dot").style.background = server.color;
  document.getElementById("header-name").textContent = server.name;
  document.getElementById("header-software").textContent = (server.software || "Paper") + " " + (server.version || "");
  document.getElementById("header-url").textContent = `${publicIP}:${server.port}`;

  const isRunning = server.status === "running";
  document.getElementById("header-status").className = `status-dot ${isRunning ? "running" : "stopped"}`;
  document.getElementById("btn-start-server").style.display = isRunning ? "none" : "";
  document.getElementById("btn-stop-server").style.display = isRunning ? "" : "none";

  try { lockedFiles = await api.get(`/api/servers/${id}/locked-files`); } catch { lockedFiles = []; }
  rebuildTabBar();
  switchTab("config");
}

function rebuildTabBar() {
  const bar = document.getElementById("tab-bar");
  bar.querySelectorAll("[data-tab^='locked-']").forEach((el) => el.remove());
  const lastBtn = bar.lastElementChild;
  for (const filename of lockedFiles) {
    const btn = document.createElement("button");
    btn.className = "tab-btn";
    btn.dataset.tab = "locked-" + filename;
    btn.textContent = filename;
    btn.addEventListener("click", () => switchTab("locked-" + filename));
    if (lastBtn) bar.insertBefore(btn, lastBtn.nextSibling);
    else bar.appendChild(btn);
  }
  document.querySelectorAll(".locked-file-pane-dynamic").forEach((el) => el.remove());
}

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll(".tab-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));
  document.querySelectorAll(".tab-pane").forEach((pane) => (pane.style.display = "none"));

  if (tab === "config") { document.getElementById("tab-config").style.display = "block"; loadConfigTab(); }
  else if (tab === "terminal") { document.getElementById("tab-terminal").style.display = "block"; initTerminal(); }
  else if (tab === "logs") { document.getElementById("tab-logs").style.display = "block"; loadLogsTab(); }
  else if (tab === "files") { document.getElementById("tab-files").style.display = "block"; loadFileTree(); }
  else if (tab.startsWith("locked-")) showLockedFileEditor(tab.replace("locked-", ""));
}

// --- Config tab ---

function loadConfigTab() {
  const server = servers.find((s) => s.id === currentServerId);
  if (!server) return;

  document.getElementById("cfg-name").value = server.name;
  document.getElementById("cfg-description").value = server.description || "";
  document.getElementById("cfg-port").value = server.port;
  document.getElementById("cfg-jar-url").value = server.jar_url || "";
  document.getElementById("cfg-jar-status").textContent = server.jar_path ? `Current jar: ${server.jar_path}` : "No jar downloaded yet.";
  document.getElementById("cfg-status").textContent = "";

  populateProviderSelect("cfg-provider", server.provider);
  updateVersionSelect("cfg-version", server.provider, server.version);
  updateJarUrlVisibility("cfg-provider", "cfg-jar-url-row");
  renderColorSwatches("cfg-color-swatches", server.color || "#007AFF");
}

function populateProviderSelect(selectId, selectedKey) {
  const sel = document.getElementById(selectId);
  sel.innerHTML = "";
  for (const p of providers) {
    const opt = document.createElement("option");
    opt.value = p.key;
    opt.textContent = p.name;
    if (p.key === selectedKey) opt.selected = true;
    sel.appendChild(opt);
  }
}

function updateVersionSelect(selectId, providerKey, selectedVersion) {
  const sel = document.getElementById(selectId);
  sel.innerHTML = "";
  const prov = providers.find((p) => p.key === providerKey);
  if (!prov || prov.versions.length === 0) {
    const opt = document.createElement("option");
    opt.value = selectedVersion || "";
    opt.textContent = selectedVersion || "N/A";
    sel.appendChild(opt);
    return;
  }
  for (const v of prov.versions) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    if (v === selectedVersion) opt.selected = true;
    sel.appendChild(opt);
  }
}

function updateJarUrlVisibility(providerSelectId, jarRowId) {
  const key = document.getElementById(providerSelectId).value;
  const prov = providers.find((p) => p.key === key);
  document.getElementById(jarRowId).style.display = prov && prov.requiresManualJar ? "block" : "none";
}

function renderColorSwatches(containerId, selectedColor) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";
  const norm = selectedColor.toUpperCase();
  for (const c of ACCENT_COLORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "color-swatch" + (c.hex.toUpperCase() === norm ? " selected" : "");
    btn.style.background = c.hex;
    btn.title = c.name;
    btn.dataset.hex = c.hex;
    btn.addEventListener("click", () => {
      container.querySelectorAll(".color-swatch").forEach((s) => s.classList.remove("selected"));
      btn.classList.add("selected");
      scheduleAutoSave();
    });
    container.appendChild(btn);
  }
}

function getSelectedColor(containerId) {
  const selected = document.getElementById(containerId).querySelector(".color-swatch.selected");
  return selected ? selected.dataset.hex : "#007AFF";
}

// --- Auto-save (config tab) ---

function scheduleAutoSave() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  document.getElementById("cfg-status").textContent = "Unsaved changes...";
  autoSaveTimer = setTimeout(() => doAutoSave(), 800);
}

async function doAutoSave() {
  autoSaveTimer = null;
  if (!currentServerId) return;

  const data = {
    name: document.getElementById("cfg-name").value,
    description: document.getElementById("cfg-description").value,
    color: getSelectedColor("cfg-color-swatches"),
    port: Number(document.getElementById("cfg-port").value),
    provider: document.getElementById("cfg-provider").value,
    version: document.getElementById("cfg-version").value,
    jar_url: document.getElementById("cfg-jar-url").value,
  };

  try {
    await api.put(`/api/servers/${currentServerId}`, data);
    document.getElementById("cfg-status").textContent = "Saved";
    setTimeout(() => {
      const el = document.getElementById("cfg-status");
      if (el && el.textContent === "Saved") el.textContent = "";
    }, 2000);
    await refreshServerList();
    const server = servers.find((s) => s.id === currentServerId);
    if (server) {
      document.getElementById("header-color-dot").style.background = server.color;
      document.getElementById("header-name").textContent = server.name;
      document.getElementById("header-software").textContent = (server.software || "Paper") + " " + (server.version || "");
      document.getElementById("header-url").textContent = `${publicIP}:${server.port}`;
    }
  } catch (err) {
    document.getElementById("cfg-status").textContent = "Save failed";
    showToast(err.message, "error");
  }
}

async function downloadJarFromConfig() {
  const url = document.getElementById("cfg-jar-url").value;
  if (!url) { showToast("Enter a jar URL first", "error"); return; }

  const btn = document.getElementById("cfg-download-jar");
  const status = document.getElementById("cfg-jar-status");
  btn.disabled = true; btn.textContent = "Downloading..."; status.textContent = "Downloading...";

  try {
    const result = await api.post(`/api/servers/${currentServerId}/download-jar`, { url });
    showToast(`Downloaded ${result.filename}`, "success");
    await refreshServerList();
    const server = servers.find((s) => s.id === currentServerId);
    status.textContent = server ? `Current jar: ${server.jar_path}` : `Downloaded: ${result.filename}`;
  } catch (err) {
    showToast(err.message, "error"); status.textContent = "Download failed.";
  } finally { btn.disabled = false; btn.textContent = "Download"; }
}

async function deleteCurrentServer() {
  if (!confirm("Delete this server? This cannot be undone.")) return;
  try {
    await api.del(`/api/servers/${currentServerId}`);
    currentServerId = null;
    document.getElementById("server-view").style.display = "none";
    document.getElementById("empty-state").style.display = "flex";
    await refreshServerList();
    showToast("Server deleted", "success");
  } catch (err) { showToast(err.message, "error"); }
}

async function startCurrentServer() {
  const btn = document.getElementById("btn-start-server");
  btn.disabled = true;
  btn.textContent = "Starting...";
  try {
    const result = await api.post(`/api/servers/${currentServerId}/start`);
    switchTab("terminal");
    if (!result.terminalConnected && result.command) {
      setTimeout(() => {
        if (termWs && termWs.readyState === 1) {
          termWs.send(result.command + "\n");
        }
      }, 500);
    }
    showToast("Server starting...", "success");
    await refreshServerList();
    updateHeaderStatus();
    pollServerStatus(currentServerId);
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Start";
  }
}

async function stopCurrentServer() {
  const btn = document.getElementById("btn-stop-server");
  btn.disabled = true;
  btn.textContent = "Stopping...";
  try {
    await api.post(`/api/servers/${currentServerId}/stop`);
    showToast("Server stopping...", "success");
    pollServerStatus(currentServerId);
  } catch (err) { showToast(err.message, "error"); btn.disabled = false; btn.textContent = "Stop"; }
}

function pollServerStatus(serverId) {
  const poll = async () => {
    try {
      const s = await api.get(`/api/servers/${serverId}`);
      if (s.status === "stopped") {
        await refreshServerList();
        updateHeaderStatus();
        return;
      }
    } catch {}
    setTimeout(poll, 1500);
  };
  setTimeout(poll, 2000);
}

function updateHeaderStatus() {
  const server = servers.find((s) => s.id === currentServerId);
  if (!server) return;
  const running = server.status === "running";
  document.getElementById("header-status").className = `status-dot ${running ? "running" : "stopped"}`;
  const startBtn = document.getElementById("btn-start-server");
  const stopBtn = document.getElementById("btn-stop-server");
  startBtn.style.display = running ? "none" : "";
  startBtn.disabled = false;
  startBtn.textContent = "Start";
  stopBtn.style.display = running ? "" : "none";
  stopBtn.disabled = false;
  stopBtn.textContent = "Stop";
}

// --- Logs tab ---

const ansiUp = typeof AnsiUp !== "undefined" ? new AnsiUp() : null;

async function loadLogsTab() {
  const el = document.getElementById("logs-content");
  el.innerHTML = '<span style="color: var(--text-tertiary);">Loading...</span>';
  try {
    const data = await api.get(`/api/servers/${currentServerId}/logs`);
    if (!data.content) {
      el.innerHTML = '<span style="color: var(--text-tertiary);">No logs yet. Start the server to see output here.</span>';
    } else if (ansiUp) {
      el.innerHTML = ansiUp.ansi_to_html(data.content);
    } else {
      el.textContent = data.content;
    }
    el.scrollTop = el.scrollHeight;
  } catch (err) {
    el.innerHTML = '<span style="color: var(--red);">Failed to load logs: ' + escapeHtml(err.message) + '</span>';
  }
}

// --- Locked file editor (with auto-save) ---

async function showLockedFileEditor(filename) {
  let pane = document.querySelector(`.locked-file-pane-dynamic[data-filename="${filename}"]`);
  if (!pane) {
    const tpl = document.getElementById("tpl-locked-file-pane");
    const clone = tpl.content.cloneNode(true);
    pane = clone.querySelector(".locked-file-pane");
    pane.classList.add("locked-file-pane-dynamic");
    pane.dataset.filename = filename;
    document.getElementById("tab-content").appendChild(pane);
  }
  pane.style.display = "block";
  pane.querySelector(".locked-file-title").textContent = filename;

  const fieldsContainer = pane.querySelector(".locked-file-fields");
  const statusEl = pane.querySelector(".locked-file-status");
  fieldsContainer.innerHTML = '<div class="spinner" style="margin: 1rem auto;"></div>';

  try {
    const data = await api.get(`/api/servers/${currentServerId}/locked-file/${filename}`);
    renderLockedFileFields(fieldsContainer, data.fields, filename, statusEl);
  } catch (err) {
    fieldsContainer.innerHTML = `<p style="color: var(--red); font-size: 0.8125rem;">${escapeHtml(err.message)}</p>`;
  }
}

function scheduleLockedAutoSave(filename, fieldsContainer, statusEl) {
  if (lockedAutoSaveTimer) clearTimeout(lockedAutoSaveTimer);
  statusEl.textContent = "Unsaved changes...";
  lockedAutoSaveTimer = setTimeout(() => doLockedAutoSave(filename, fieldsContainer, statusEl), 800);
}

async function doLockedAutoSave(filename, fieldsContainer, statusEl) {
  lockedAutoSaveTimer = null;
  if (!currentServerId) return;
  const fields = collectLockedFileFields(fieldsContainer);
  try {
    await api.put(`/api/servers/${currentServerId}/locked-file/${filename}`, { fields });
    statusEl.textContent = "Saved";
    setTimeout(() => { if (statusEl.textContent === "Saved") statusEl.textContent = ""; }, 2000);
  } catch (err) {
    statusEl.textContent = "Save failed";
    showToast(err.message, "error");
  }
}

function renderLockedFileFields(container, fields, filename, statusEl) {
  container.innerHTML = "";
  const triggerSave = () => scheduleLockedAutoSave(filename, container, statusEl);

  for (const field of fields) {
    const row = document.createElement("div");
    row.style.cssText = "display: flex; align-items: flex-start; gap: 1rem;";

    const labelDiv = document.createElement("div");
    labelDiv.style.cssText = "min-width: 180px; padding-top: 0.5rem;";
    labelDiv.innerHTML = `
      <div style="font-size: 0.8125rem; font-weight: 500; color: var(--text);">${escapeHtml(field.key)}</div>
      ${field.description ? `<div style="font-size: 0.6875rem; color: var(--text-tertiary); margin-top: 0.125rem;">${escapeHtml(field.description)}</div>` : ""}
    `;

    const inputDiv = document.createElement("div");
    inputDiv.style.cssText = "flex: 1;";

    if (field.type === "motd") {
      const wrapper = document.createElement("div");
      wrapper.className = "motd-field-preview";
      const preview = document.createElement("div");
      preview.className = "motd-preview";
      preview.innerHTML = renderMotdHtml(field.value);
      const editBtn = document.createElement("button");
      editBtn.className = "btn-icon";
      editBtn.title = "Edit MOTD";
      editBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
      const hidden = document.createElement("input");
      hidden.type = "hidden"; hidden.dataset.key = field.key; hidden.value = field.value;
      editBtn.addEventListener("click", () => {
        openMotdEditor(hidden.value, (newValue) => {
          hidden.value = newValue;
          preview.innerHTML = renderMotdHtml(newValue);
          triggerSave();
        });
      });
      wrapper.appendChild(preview); wrapper.appendChild(editBtn);
      inputDiv.appendChild(wrapper); inputDiv.appendChild(hidden);
    } else if (field.type === "boolean") {
      const btn = document.createElement("button");
      btn.className = `toggle ${field.value === "true" ? "on" : ""}`;
      btn.dataset.key = field.key; btn.dataset.value = field.value;
      btn.addEventListener("click", () => {
        const isOn = btn.classList.toggle("on");
        btn.dataset.value = isOn ? "true" : "false";
        triggerSave();
      });
      inputDiv.appendChild(btn);
    } else if (field.type === "select" && field.options) {
      const select = document.createElement("select");
      select.dataset.key = field.key;
      for (const opt of field.options) {
        const option = document.createElement("option");
        option.value = opt; option.textContent = opt;
        if (opt === field.value) option.selected = true;
        select.appendChild(option);
      }
      select.addEventListener("change", triggerSave);
      inputDiv.appendChild(select);
    } else {
      const input = document.createElement("input");
      input.type = field.type === "number" ? "number" : "text";
      input.value = field.value; input.dataset.key = field.key;
      input.addEventListener("input", triggerSave);
      inputDiv.appendChild(input);
    }

    row.appendChild(labelDiv); row.appendChild(inputDiv);
    container.appendChild(row);
  }
}

function collectLockedFileFields(container) {
  const fields = [];
  container.querySelectorAll("[data-key]").forEach((el) => {
    fields.push({ key: el.dataset.key, value: el.classList.contains("toggle") ? el.dataset.value : el.value });
  });
  return fields;
}

// --- Modals ---

function showNewServerModal() {
  const tpl = document.getElementById("tpl-new-server-modal");
  const clone = tpl.content.cloneNode(true);
  document.body.appendChild(clone);

  const modal = document.getElementById("modal-new-server");
  const provSel = modal.querySelector("#new-srv-provider");
  const verSel = modal.querySelector("#new-srv-version");
  const jarRow = modal.querySelector("#new-srv-jar-row");

  populateProviderSelect("new-srv-provider", "paper");
  updateVersionSelect("new-srv-version", "paper", "1.21.4");

  provSel.addEventListener("change", () => {
    const key = provSel.value;
    updateVersionSelect("new-srv-version", key, "");
    const prov = providers.find((p) => p.key === key);
    jarRow.style.display = prov && prov.requiresManualJar ? "block" : "none";
  });

  modal.querySelector("#new-srv-cancel").addEventListener("click", () => modal.remove());
  modal.querySelector("#new-srv-create").addEventListener("click", async () => {
    const name = modal.querySelector("#new-srv-name").value || "New Server";
    const provider = provSel.value;
    const version = verSel.value || "1.21.4";
    const jar_url = modal.querySelector("#new-srv-jar-url")?.value || "";
    const port = Number(modal.querySelector("#new-srv-port").value) || 25565;

    const createBtn = modal.querySelector("#new-srv-create");
    createBtn.disabled = true;
    createBtn.textContent = "Creating...";

    try {
      const server = await api.post("/api/servers", { name, provider, version, port, jar_url: jar_url || undefined });
      modal.remove();
      await refreshServerList();
      selectServer(server.id);
      showToast("Server created", "success");
    } catch (err) {
      showToast(err.message, "error");
      createBtn.disabled = false; createBtn.textContent = "Create";
    }
  });

  modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
}

// --- Event listeners ---

function setupEventListeners() {
  document.getElementById("btn-add-server").addEventListener("click", showNewServerModal);
  document.getElementById("btn-logout").addEventListener("click", async () => {
    await api.post("/api/logout"); window.location.href = "/login.html";
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));

  document.getElementById("cfg-delete").addEventListener("click", deleteCurrentServer);
  document.getElementById("cfg-download-jar").addEventListener("click", downloadJarFromConfig);
  document.getElementById("btn-start-server").addEventListener("click", startCurrentServer);
  document.getElementById("btn-stop-server").addEventListener("click", stopCurrentServer);

  document.querySelectorAll("[data-autosave]").forEach((el) => {
    el.addEventListener("input", scheduleAutoSave);
    el.addEventListener("change", scheduleAutoSave);
  });

  document.getElementById("cfg-provider").addEventListener("change", () => {
    const key = document.getElementById("cfg-provider").value;
    updateVersionSelect("cfg-version", key, "");
    updateJarUrlVisibility("cfg-provider", "cfg-jar-url-row");
    scheduleAutoSave();
  });
}

// --- Utilities ---

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

window.SHD = {
  get currentServerId() { return currentServerId; },
  get publicIP() { return publicIP; },
  get lockedFiles() { return lockedFiles; },
  switchTab, showToast, escapeHtml, selectServer,
};
