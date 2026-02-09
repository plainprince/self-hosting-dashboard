/**
 * Minecraft MOTD color code editor.
 * Uses section sign (\u00A7) followed by a color/format code.
 */

const MC_COLORS = {
  "0": { name: "Black", hex: "#000000" },
  "1": { name: "Dark Blue", hex: "#0000AA" },
  "2": { name: "Dark Green", hex: "#00AA00" },
  "3": { name: "Dark Aqua", hex: "#00AAAA" },
  "4": { name: "Dark Red", hex: "#AA0000" },
  "5": { name: "Dark Purple", hex: "#AA00AA" },
  "6": { name: "Gold", hex: "#FFAA00" },
  "7": { name: "Gray", hex: "#AAAAAA" },
  "8": { name: "Dark Gray", hex: "#555555" },
  "9": { name: "Blue", hex: "#5555FF" },
  "a": { name: "Green", hex: "#55FF55" },
  "b": { name: "Aqua", hex: "#55FFFF" },
  "c": { name: "Red", hex: "#FF5555" },
  "d": { name: "Light Purple", hex: "#FF55FF" },
  "e": { name: "Yellow", hex: "#FFFF55" },
  "f": { name: "White", hex: "#FFFFFF" },
};

const MC_FORMATS = {
  "l": "Bold",
  "o": "Italic",
  "n": "Underline",
  "m": "Strikethrough",
  "r": "Reset",
};

/**
 * Render a Minecraft MOTD string to HTML with colors.
 */
function renderMotdHtml(raw) {
  if (!raw) return '<span style="color: #AAAAAA;">Empty MOTD</span>';

  let html = "";
  let color = "#AAAAAA";
  let bold = false;
  let italic = false;
  let underline = false;
  let strikethrough = false;

  const chars = [...raw];
  let i = 0;

  while (i < chars.length) {
    // Check for section sign or & as color prefix
    if ((chars[i] === "\u00A7" || chars[i] === "&") && i + 1 < chars.length) {
      const code = chars[i + 1].toLowerCase();

      if (MC_COLORS[code]) {
        color = MC_COLORS[code].hex;
        bold = false;
        italic = false;
        underline = false;
        strikethrough = false;
        i += 2;
        continue;
      }

      if (code === "l") { bold = true; i += 2; continue; }
      if (code === "o") { italic = true; i += 2; continue; }
      if (code === "n") { underline = true; i += 2; continue; }
      if (code === "m") { strikethrough = true; i += 2; continue; }
      if (code === "r") {
        color = "#AAAAAA";
        bold = false;
        italic = false;
        underline = false;
        strikethrough = false;
        i += 2;
        continue;
      }
    }

    let style = `color:${color};`;
    if (bold) style += "font-weight:bold;";
    if (italic) style += "font-style:italic;";
    let deco = [];
    if (underline) deco.push("underline");
    if (strikethrough) deco.push("line-through");
    if (deco.length) style += `text-decoration:${deco.join(" ")};`;

    const ch = chars[i] === "<" ? "&lt;" : chars[i] === ">" ? "&gt;" : chars[i] === "&" ? "&amp;" : chars[i];
    html += `<span style="${style}">${ch}</span>`;
    i++;
  }

  return html || '<span style="color: #AAAAAA;">Empty MOTD</span>';
}

/**
 * Open the MOTD editor modal.
 * @param {string} currentValue - Current MOTD value
 * @param {function} onSave - Callback with the new value
 */
function openMotdEditor(currentValue, onSave) {
  const tpl = document.getElementById("tpl-motd-editor");
  const clone = tpl.content.cloneNode(true);
  document.body.appendChild(clone);

  const modal = document.getElementById("modal-motd");
  const preview = modal.querySelector("#motd-preview");
  const textarea = modal.querySelector("#motd-raw");
  const palette = modal.querySelector(".motd-palette");
  const formatBtns = modal.querySelector(".motd-format-btns");

  textarea.value = currentValue || "";

  // Update preview
  function updatePreview() {
    preview.innerHTML = renderMotdHtml(textarea.value);
  }
  updatePreview();
  textarea.addEventListener("input", updatePreview);

  // Build color palette
  for (const [code, info] of Object.entries(MC_COLORS)) {
    const btn = document.createElement("button");
    btn.className = "motd-color-btn";
    btn.style.background = info.hex;
    btn.title = info.name + " (\u00A7" + code + ")";
    btn.addEventListener("click", () => {
      insertAtCursor(textarea, "\u00A7" + code);
      updatePreview();
    });
    palette.appendChild(btn);
  }

  // Format buttons
  for (const [code, label] of Object.entries(MC_FORMATS)) {
    const btn = document.createElement("button");
    btn.className = "btn btn-ghost";
    btn.style.cssText = "padding: 0.25rem 0.5rem; font-size: 0.6875rem;";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      insertAtCursor(textarea, "\u00A7" + code);
      updatePreview();
    });
    formatBtns.appendChild(btn);
  }

  // Save
  modal.querySelector("#motd-save").addEventListener("click", () => {
    onSave(textarea.value);
    modal.remove();
  });

  // Cancel
  modal.querySelector("#motd-cancel").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.remove();
  });

  textarea.focus();
}

function insertAtCursor(textarea, text) {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const before = textarea.value.substring(0, start);
  const after = textarea.value.substring(end);
  textarea.value = before + text + after;
  textarea.selectionStart = textarea.selectionEnd = start + text.length;
  textarea.focus();
}
