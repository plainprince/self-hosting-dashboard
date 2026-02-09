/**
 * File browser: tree view, editor, upload, context menu.
 */

let currentPath = "";
let fileTreeData = [];
let currentEditingFile = null;
let currentVimRequestId = null;

async function loadFileTree(dirPath) {
  const serverId = window.SHD.currentServerId;
  if (!serverId) return;

  currentPath = dirPath || "";

  const tree = document.getElementById("file-tree");
  tree.innerHTML = '<div class="spinner" style="margin: 1rem auto;"></div>';

  try {
    fileTreeData = await api.get(`/api/servers/${serverId}/files?path=${encodeURIComponent(currentPath)}`);
    renderFileTree(tree, fileTreeData);
  } catch (err) {
    tree.innerHTML = `<p style="padding: 0.75rem; color: var(--red); font-size: 0.8125rem;">${window.SHD.escapeHtml(err.message)}</p>`;
  }
}

function renderFileTree(container, items) {
  container.innerHTML = "";

  // Breadcrumb / back button
  if (currentPath) {
    const back = document.createElement("div");
    back.className = "file-tree-item";
    back.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
      <span style="color: var(--text-secondary);">..</span>
    `;
    back.addEventListener("click", () => {
      const parent = currentPath.split("/").slice(0, -1).join("/");
      loadFileTree(parent);
    });
    container.appendChild(back);
  }

  if (items.length === 0 && !currentPath) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding: 0.75rem; font-size: 0.75rem; color: var(--text-tertiary);";
    empty.textContent = "Empty directory";
    container.appendChild(empty);
    return;
  }

  for (const item of items) {
    const el = document.createElement("div");
    el.className = "file-tree-item";
    el.dataset.path = item.path;
    el.dataset.type = item.type;

    const icon = item.type === "directory"
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="2" stroke-linecap="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';

    el.innerHTML = `${icon}<span>${window.SHD.escapeHtml(item.name)}</span>`;

    el.addEventListener("click", () => {
      if (item.type === "directory") {
        loadFileTree(item.path);
      } else {
        // Check if it's a locked file
        const lockedFiles = window.SHD.lockedFiles || [];
        if (lockedFiles.includes(item.name)) {
          window.SHD.switchTab("locked-" + item.name);
        } else {
          openFileInEditor(item.path);
        }
      }
    });

    // Right-click context menu
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, item);
    });

    container.appendChild(el);
  }
}

async function openFileInEditor(filePath, vimRequestId) {
  const serverId = window.SHD.currentServerId;
  if (!serverId) return;

  currentEditingFile = filePath;
  currentVimRequestId = vimRequestId || null;

  document.getElementById("editor-empty").style.display = "none";
  const area = document.getElementById("editor-area");
  area.style.display = "flex";

  document.getElementById("editor-filename").textContent = filePath;

  const textarea = document.getElementById("editor-content");
  textarea.value = "Loading...";
  textarea.disabled = true;

  try {
    const data = await api.get(`/api/servers/${serverId}/files/read?path=${encodeURIComponent(filePath)}`);
    textarea.value = data.content;
    textarea.disabled = false;
    textarea.focus();
  } catch (err) {
    textarea.value = `Error: ${err.message}`;
  }
}

async function saveCurrentFile() {
  const serverId = window.SHD.currentServerId;
  if (!serverId || !currentEditingFile) return;

  const content = document.getElementById("editor-content").value;

  try {
    await api.put(`/api/servers/${serverId}/files/write`, {
      path: currentEditingFile,
      content,
    });
    showToast("File saved", "success");

    // Close vim bridge if active
    if (currentVimRequestId) {
      closeVimBridge();
      currentVimRequestId = null;
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

// Context menu
function showContextMenu(x, y, item) {
  removeContextMenu();

  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.id = "active-context-menu";
  menu.style.left = x + "px";
  menu.style.top = y + "px";

  if (item) {
    if (item.type === "file") {
      addMenuItem(menu, "Open", () => openFileInEditor(item.path));
    }
    addMenuItem(menu, "Delete", async () => {
      if (!confirm(`Delete ${item.name}?`)) return;
      try {
        await api.del(`/api/servers/${window.SHD.currentServerId}/files?path=${encodeURIComponent(item.path)}`);
        showToast("Deleted", "success");
        loadFileTree(currentPath);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  document.body.appendChild(menu);

  // Close on click outside
  setTimeout(() => {
    document.addEventListener("click", removeContextMenu, { once: true });
  }, 0);
}

function addMenuItem(menu, label, onClick) {
  const item = document.createElement("div");
  item.className = "context-menu-item";
  item.textContent = label;
  item.addEventListener("click", (e) => {
    e.stopPropagation();
    removeContextMenu();
    onClick();
  });
  menu.appendChild(item);
}

function removeContextMenu() {
  const menu = document.getElementById("active-context-menu");
  if (menu) menu.remove();
}

// New file
async function createNewFile() {
  const name = prompt("File name:");
  if (!name) return;

  const filePath = currentPath ? currentPath + "/" + name : name;
  try {
    await api.put(`/api/servers/${window.SHD.currentServerId}/files/write`, {
      path: filePath,
      content: "",
    });
    showToast("File created", "success");
    loadFileTree(currentPath);
  } catch (err) {
    showToast(err.message, "error");
  }
}

// New folder
async function createNewFolder() {
  const name = prompt("Folder name:");
  if (!name) return;

  const folderPath = currentPath ? currentPath + "/" + name : name;
  try {
    await api.post(`/api/servers/${window.SHD.currentServerId}/files/mkdir`, {
      path: folderPath,
    });
    showToast("Folder created", "success");
    loadFileTree(currentPath);
  } catch (err) {
    showToast(err.message, "error");
  }
}

// Upload
function showUploadDialog() {
  const tpl = document.getElementById("tpl-upload-modal");
  const clone = tpl.content.cloneNode(true);
  document.body.appendChild(clone);

  const modal = document.getElementById("modal-upload");
  modal.querySelector("#upload-cancel").addEventListener("click", () => modal.remove());
  modal.querySelector("#upload-confirm").addEventListener("click", async () => {
    const input = modal.querySelector("#upload-input");
    const file = input.files[0];
    if (!file) {
      showToast("No file selected", "error");
      return;
    }

    const content = await file.text();
    const filePath = currentPath ? currentPath + "/" + file.name : file.name;

    try {
      await api.post(`/api/servers/${window.SHD.currentServerId}/files/upload`, {
        path: filePath,
        content,
      });
      modal.remove();
      showToast("File uploaded", "success");
      loadFileTree(currentPath);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.remove();
  });
}

// Wire up buttons
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("btn-new-file")?.addEventListener("click", createNewFile);
  document.getElementById("btn-new-folder")?.addEventListener("click", createNewFolder);
  document.getElementById("btn-upload")?.addEventListener("click", showUploadDialog);
  document.getElementById("editor-save")?.addEventListener("click", saveCurrentFile);

  // Keyboard shortcut: Ctrl+S to save
  document.getElementById("editor-content")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      saveCurrentFile();
    }
  });
});
