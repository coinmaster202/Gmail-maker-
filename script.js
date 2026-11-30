
/* =========================================================
   ONE TWO GMAIL TOOL
   VERSION: SQLITE SHARED SESSION EDITION
   Backend: Ubuntu SQLite API
   ========================================================= */

/* ================= CONFIGURATION ================= */

const API_URL = "https://api.tragaha.uk/api/shared-sessions";
const SESSION_STORAGE_KEY = "onetwo_shared_sessions";
const ACTIVE_SESSION_KEY = "onetwo_active_session";

const MAX_ATTEMPTS = 5;
const ATTEMPT_KEY = "invalid_attempts";
const LAST_ATTEMPT_KEY = "last_attempt_time";

const MAX_VARIATIONS = 50000;
const SYNC_INTERVAL = 3000;

/* ================= GLOBAL STATE ================= */

let latestVariations = [];
let importedAccounts = [];
let sharedAccounts = [];

let accessMode = "";
let pollTimer = null;
let pollBusy = false;
let lastAccountSnapshot = "";

let initialized = false;

/* ================= HELPERS ================= */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function getStoredSessions() {
  try {
    return JSON.parse(
      localStorage.getItem(SESSION_STORAGE_KEY) || "[]"
    );
  } catch {
    return [];
  }
}

function saveStoredSessions(sessions) {
  localStorage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify(sessions)
  );
}

function getActiveSession() {
  const code = localStorage.getItem(ACTIVE_SESSION_KEY);

  return getStoredSessions().find(
    session => session.code === code
  ) || null;
}

function setActiveSession(code) {
  localStorage.setItem(ACTIVE_SESSION_KEY, code);

  lastAccountSnapshot = "";
  sharedAccounts = [];

  renderSessionManager();
  loadSharedAccounts();
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;

  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

/* ================= API CLIENT ================= */

async function sessionAPI(action, extra = {}) {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    cache: "no-store",
    body: JSON.stringify({
      action,
      ...extra
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    throw new Error(
      data.error ||
      `API request failed (${response.status}).`
    );
  }

  return data;
}

function sessionCredentials() {
  const session = getActiveSession();

  if (!session) {
    throw new Error("Select or join a session first.");
  }

  return {
    code: session.code,
    accessToken: session.accessToken
  };
}

function saveSession(session) {
  const sessions = getStoredSessions();

  const index = sessions.findIndex(
    item => item.code === session.code
  );

  if (index >= 0) {
    sessions[index] = session;
  } else {
    sessions.push(session);
  }

  saveStoredSessions(sessions);

  localStorage.setItem(
    ACTIVE_SESSION_KEY,
    session.code
  );

  lastAccountSnapshot = "";
}

/* =========================================================
   SHARED SESSION INTERFACE
========================================================= */

function injectSessionInterface() {
  const csvSection = document.getElementById("csv");

  if (
    !csvSection ||
    document.getElementById("shared-session-manager")
  ) {
    return;
  }

  const manager = document.createElement("div");

  manager.id = "shared-session-manager";

  manager.innerHTML = `
    <div class="shared-session-header">
      <h2>🌐 Shared Account Manager</h2>
      <p>Manage accounts together using independent shared sessions.</p>
    </div>

    <div class="shared-session-card">

      <div class="shared-session-status">
        <span id="session-status-dot"></span>
        <span id="session-status-text">Not connected</span>
      </div>

      <label for="session-selector">Your sessions</label>

      <select id="session-selector">
        <option value="">No session selected</option>
      </select>

      <div id="active-session-details"></div>

      <div class="shared-session-actions">

        <button type="button" id="create-session-btn">
          + Create New Session
        </button>

        <input
          id="join-session-code"
          type="text"
          placeholder="Enter shared session code"
          autocomplete="off"
        >

        <button type="button" id="join-session-btn">
          Join Existing Session
        </button>

      </div>

    </div>

    <div class="shared-session-card">

      <h3>Account overview</h3>

      <div class="shared-session-stats">

        <div>
          <strong id="shared-total">0</strong>
          <span>Total accounts</span>
        </div>

        <div>
          <strong id="shared-used">0</strong>
          <span>Used</span>
        </div>

        <div>
          <strong id="shared-unused">0</strong>
          <span>Unused</span>
        </div>

      </div>

      <div class="shared-session-toolbar">

        <button type="button" id="refresh-session-btn">
          Refresh
        </button>

        <button type="button" id="export-shared-btn">
          Export all
        </button>

        <button type="button" id="export-unused-btn">
          Export unused
        </button>

      </div>

      <div id="shared-sync-info">
        Waiting for session...
      </div>

    </div>

    <div class="shared-session-card">

      <h3>Import accounts into session</h3>

      <p>
        Paste your account results into the CSV converter below,
        then import them into the selected session.
      </p>

      <button type="button" id="import-shared-btn">
        Import parsed accounts
      </button>

      <div id="import-preview"></div>

    </div>

    <div class="shared-session-card">

      <h3>Shared accounts</h3>

      <div id="shared-account-list">
        <p>No session selected.</p>
      </div>

    </div>

    <div class="shared-session-card">

      <h3>Recent activity</h3>

      <button type="button" id="load-history-btn">
        Load activity history
      </button>

      <div id="shared-history"></div>

    </div>

    <div
      class="shared-session-card"
      id="owner-controls"
      style="display:none"
    >

      <h3>Session administration</h3>

      <button type="button" id="close-session-btn">
        Close this session
      </button>

    </div>
  `;

  csvSection.insertBefore(manager, csvSection.firstChild);

  bindSessionControls();
  renderSessionManager();
}

function bindSessionControls() {
  document.getElementById("create-session-btn").onclick =
    createSharedSession;

  document.getElementById("join-session-btn").onclick =
    joinSharedSession;

  document.getElementById("session-selector").onchange = event => {
    if (event.target.value) {
      setActiveSession(event.target.value);
    }
  };

  document.getElementById("refresh-session-btn").onclick =
    loadSharedAccounts;

  document.getElementById("import-shared-btn").onclick =
    importAccountsToSession;

  document.getElementById("export-shared-btn").onclick =
    () => exportSharedAccounts(false);

  document.getElementById("export-unused-btn").onclick =
    () => exportSharedAccounts(true);

  document.getElementById("load-history-btn").onclick =
    loadSessionHistory;

  document.getElementById("close-session-btn").onclick =
    closeSharedSession;
}

/* ================= SESSION UI ================= */

function renderSessionManager() {
  const selector = document.getElementById("session-selector");

  if (!selector) return;

  const sessions = getStoredSessions();
  const active = getActiveSession();

  selector.innerHTML = `
    <option value="">Select a session</option>

    ${sessions.map(session => `
      <option
        value="${escapeHTML(session.code)}"
        ${active?.code === session.code ? "selected" : ""}
      >
        ${escapeHTML(session.name)}
        (${escapeHTML(session.code)})
      </option>
    `).join("")}
  `;

  const details = document.getElementById(
    "active-session-details"
  );

  if (details) {
    details.innerHTML = active ? `
      <div class="session-code-display">

        <span>SHARED SESSION CODE</span>

        <strong>${escapeHTML(active.code)}</strong>

        <button
          type="button"
          onclick="copySessionCode()"
        >
          Copy code
        </button>

        <span>Role: ${escapeHTML(active.role)}</span>

      </div>
    ` : "<p>Create or join a session to begin.</p>";
  }

  const ownerControls = document.getElementById("owner-controls");

  if (ownerControls) {
    ownerControls.style.display =
      active?.role === "owner" ? "block" : "none";
  }

  updateConnectionStatus(Boolean(active));
}

function updateConnectionStatus(connected) {
  const dot = document.getElementById("session-status-dot");
  const label = document.getElementById("session-status-text");

  if (!dot || !label) return;

  dot.style.background = connected ? "#16a36a" : "#999";

  label.textContent = connected
    ? "Session selected"
    : "Not connected";
}

async function copySessionCode() {
  const session = getActiveSession();

  if (!session) return;

  try {
    await navigator.clipboard.writeText(session.code);
    alert("Session code copied.");
  } catch {
    prompt("Copy your session code:", session.code);
  }
}

/* ================= CREATE SESSION ================= */

async function createSharedSession() {
  const button = document.getElementById("create-session-btn");

  if (!button) return;

  try {
    button.disabled = true;
    button.textContent = "Creating...";

    const name = prompt("Enter a name for your new session:");

    if (name === null) return;

    const result = await sessionAPI("create", {
      name: name.trim() || "Shared Session"
    });

    const session = {
      id: result.session.id,
      name: result.session.name,
      code: result.session.code,
      accessToken: result.session.accessToken,
      role: result.session.role,
      createdAt: result.session.createdAt
    };

    saveSession(session);

    renderSessionManager();

    sharedAccounts = [];
    renderSharedAccounts();

    await loadSharedAccounts();

    alert(
      "Session created successfully!\n\n" +
      "Session code: " + session.code +
      "\n\nShare this code with your collaborators."
    );

  } catch (error) {
    alert(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "+ Create New Session";
  }
}

/* ================= JOIN SESSION ================= */

async function joinSharedSession() {
  const input = document.getElementById("join-session-code");

  if (!input) return;

  const code = input.value.trim().toUpperCase();

  if (!code) {
    return alert("Enter a session code.");
  }

  try {
    const result = await sessionAPI("join", {
      code,
      actorLabel: "Collaborator"
    });

    const session = {
      id: result.session.id,
      name: result.session.name,
      code,
      accessToken: result.session.accessToken,
      role: result.session.role,
      createdAt: result.session.createdAt
    };

    saveSession(session);

    input.value = "";

    renderSessionManager();

    await loadSharedAccounts();

    alert("Successfully joined the shared session.");

  } catch (error) {
    alert(error.message);
  }
}

/* ================= LOAD SHARED ACCOUNTS ================= */

async function loadSharedAccounts() {
  if (!getActiveSession()) {
    renderSharedAccounts();
    return;
  }

  try {
    const result = await sessionAPI(
      "get",
      sessionCredentials()
    );

    const accounts = Array.isArray(result.accounts)
      ? result.accounts
      : [];

    const snapshot = JSON.stringify(accounts);

    if (snapshot !== lastAccountSnapshot) {
      sharedAccounts = accounts;
      lastAccountSnapshot = snapshot;

      renderSharedAccounts();
      updateSharedStatistics();
    }

    const syncInfo = document.getElementById("shared-sync-info");

    if (syncInfo) {
      syncInfo.textContent =
        "Last synchronised: " +
        new Date().toLocaleTimeString();
    }

    updateConnectionStatus(true);

  } catch (error) {
    updateConnectionStatus(false);

    const syncInfo = document.getElementById("shared-sync-info");

    if (syncInfo) {
      syncInfo.textContent = "Sync error: " + error.message;
    }
  }
}

/* ================= AUTOMATIC SYNC ================= */

async function syncSessions() {
  if (pollBusy || document.hidden) return;
  if (!getActiveSession()) return;

  pollBusy = true;

  try {
    await loadSharedAccounts();
  } finally {
    pollBusy = false;
  }
}

function startSessionSync() {
  if (pollTimer) {
    clearInterval(pollTimer);
  }

  pollTimer = setInterval(
    syncSessions,
    SYNC_INTERVAL
  );
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    syncSessions();
  }
});

/* ================= RENDER SHARED ACCOUNTS ================= */

function renderSharedAccounts() {
  const output = document.getElementById("shared-account-list");

  if (!output) return;

  if (!getActiveSession()) {
    output.innerHTML = "<p>Select or join a session.</p>";
    return;
  }

  if (!sharedAccounts.length) {
    output.innerHTML = "<p>No accounts in this session yet.</p>";
    return;
  }

  const session = getActiveSession();

  const canEdit = ["owner", "editor"].includes(session.role);

  output.innerHTML = sharedAccounts.map((account, index) => `
    <div
      class="csv-account-row"
      data-account-id="${escapeHTML(account.id)}"
    >

      <div class="csv-account-details">

        <strong>
          ${index + 1}. ${escapeHTML(account.email)}
        </strong>

        <div>
          💰 ${
            account.coins == null
              ? "Unknown"
              : Number(account.coins).toLocaleString() + " Coins"
          }

          · ${escapeHTML(account.status)}
        </div>

      </div>

      <label>
        <input
          type="checkbox"
          ${account.used ? "checked" : ""}
          ${canEdit ? "" : "disabled"}
          onchange="updateSharedUsed('${escapeHTML(account.id)}', this.checked)"
        >
        Used
      </label>

      ${canEdit ? `
        <button
          type="button"
          onclick="editSharedCoins('${escapeHTML(account.id)}')"
        >
          Coins
        </button>

        <button
          type="button"
          onclick="deleteSharedAccount('${escapeHTML(account.id)}')"
        >
          Delete
        </button>
      ` : ""}

    </div>
  `).join("");
}

/* ================= STATISTICS ================= */

function updateSharedStatistics() {
  const total = sharedAccounts.length;

  const used = sharedAccounts.filter(
    account => account.used
  ).length;

  const unused = total - used;

  const totalElement = document.getElementById("shared-total");
  const usedElement = document.getElementById("shared-used");
  const unusedElement = document.getElementById("shared-unused");

  if (totalElement) totalElement.textContent = total;
  if (usedElement) usedElement.textContent = used;
  if (unusedElement) unusedElement.textContent = unused;
}

/* ================= UPDATE USED STATUS ================= */

async function updateSharedUsed(accountId, used) {
  const account = sharedAccounts.find(
    item => item.id === accountId
  );

  if (!account) return;

  const previous = account.used;

  account.used = used;

  renderSharedAccounts();
  updateSharedStatistics();

  try {
    await sessionAPI("update", {
      ...sessionCredentials(),
      accountId,
      changes: { used },
      actorLabel: "Collaborator"
    });

    await loadSharedAccounts();

  } catch (error) {
    account.used = previous;

    renderSharedAccounts();
    updateSharedStatistics();

    alert(error.message);
  }
}

/* ================= EDIT COINS ================= */

async function editSharedCoins(accountId) {
  const account = sharedAccounts.find(
    item => item.id === accountId
  );

  if (!account) return;

  const value = prompt(
    "Enter new coin balance:",
    account.coins ?? ""
  );

  if (value === null) return;

  const coins = Number(value);

  if (!Number.isSafeInteger(coins) || coins < 0) {
    return alert(
      "Enter a valid non-negative whole number."
    );
  }

  try {
    await sessionAPI("update", {
      ...sessionCredentials(),
      accountId,
      changes: { coins },
      actorLabel: "Collaborator"
    });

    await loadSharedAccounts();

  } catch (error) {
    alert(error.message);
  }
}

/* ================= DELETE SHARED ACCOUNT ================= */

async function deleteSharedAccount(accountId) {
  const account = sharedAccounts.find(
    item => item.id === accountId
  );

  if (!account) return;

  if (!confirm(`Delete ${account.email}?`)) return;

  try {
    await sessionAPI("delete", {
      ...sessionCredentials(),
      accountId,
      actorLabel: "Collaborator"
    });

    await loadSharedAccounts();

  } catch (error) {
    alert(error.message);
  }
}

/* ================= CSV PARSER ================= */

function parseAccountResults(input) {
  const lines = input.split(/\r?\n/).filter(Boolean);

  const accounts = [];

  for (const line of lines) {
    const emailMatch = line.match(
      /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/
    );

    if (!emailMatch) continue;

    const email = emailMatch[1].trim();

    const coinMatch = line.match(
      /(?:💰\s*)?([\d,]+)\s*Coins?/i
    );

    const coins = coinMatch
      ? Number(coinMatch[1].replace(/,/g, ""))
      : null;

    let status = "Unknown";

    if (/❌|failed|failure|error|inactive/i.test(line)) {
      status = "Failed";
    } else if (/✅|success|successful|active/i.test(line)) {
      status = "Success";
    }

    accounts.push({
      email,
      coins,
      status,
      used: false
    });
  }

  const seen = new Set();

  return accounts.filter(account => {
    const key = normalizeEmail(account.email);

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });
}

/* ================= CSV CONVERTER ================= */

function convertToCSV() {
  const input = document
    .getElementById("csv-input")
    ?.value.trim() || "";

  if (!input) {
    return alert("Paste account results first.");
  }

  importedAccounts = parseAccountResults(input);

  if (!importedAccounts.length) {
    return alert("No valid email accounts found.");
  }

  const preview = document.getElementById("import-preview");

  const count = importedAccounts.length;

  if (preview) {
    preview.innerHTML = `
      <p>
        <strong>${count}</strong>
        unique accounts ready to import.
      </p>

      <ul>
        ${importedAccounts.slice(0, 20).map(account => `
          <li>
            ${escapeHTML(account.email)}
            · ${
              account.coins == null
                ? "Unknown coins"
                : account.coins.toLocaleString() + " Coins"
            }
          </li>
        `).join("")}
      </ul>

      ${count > 20
        ? `<p>And ${count - 20} more...</p>`
        : ""}
    `;
  }

  const stats = document.getElementById("csv-stats");

  if (stats) {
    stats.textContent =
      `${count} unique accounts parsed successfully.`;
  }

  exportImportedAccounts();
}

/* ================= IMPORT INTO SHARED SESSION ================= */

async function importAccountsToSession() {
  if (!getActiveSession()) {
    return alert("Create or join a session first.");
  }

  if (!importedAccounts.length) {
    return alert("Convert your CSV first.");
  }

  try {
    const result = await sessionAPI("add", {
      ...sessionCredentials(),
      accounts: importedAccounts,
      actorLabel: "Collaborator"
    });

    alert(
      `${result.added} accounts imported successfully.`
    );

    importedAccounts = [];

    const preview = document.getElementById("import-preview");

    if (preview) preview.innerHTML = "";

    await loadSharedAccounts();

  } catch (error) {
    alert(error.message);
  }
}

/* ================= EXPORT IMPORTED CSV ================= */

function exportImportedAccounts() {
  if (!importedAccounts.length) return;

  const headers = [
    "Email",
    "Coins",
    "Status",
    "Used"
  ];

  const rows = importedAccounts.map(account => [
    account.email,
    account.coins ?? "",
    account.status,
    account.used ? "Yes" : "No"
  ]);

  const csv = [headers, ...rows]
    .map(row => row.map(csvEscape).join(","))
    .join("\r\n");

  triggerDownload(
    new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8"
    }),
    "imported_accounts.csv"
  );
}

/* ================= EXPORT SHARED CSV ================= */

function exportSharedAccounts(unusedOnly = false) {
  if (!sharedAccounts.length) {
    return alert("No shared accounts available.");
  }

  const accounts = unusedOnly
    ? sharedAccounts.filter(account => !account.used)
    : sharedAccounts;

  if (!accounts.length) {
    return alert("No accounts available for export.");
  }

  const headers = [
    "Email",
    "Coins",
    "Status",
    "Used"
  ];

  const rows = accounts.map(account => [
    account.email,
    account.coins ?? "",
    account.status,
    account.used ? "Yes" : "No"
  ]);

  const csv = [headers, ...rows]
    .map(row => row.map(csvEscape).join(","))
    .join("\r\n");

  triggerDownload(
    new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8"
    }),
    unusedOnly
      ? "shared_unused_accounts.csv"
      : "shared_accounts.csv"
  );
}

/* ================= ACTIVITY HISTORY ================= */

async function loadSessionHistory() {
  if (!getActiveSession()) {
    return alert("Select a session first.");
  }

  const output = document.getElementById("shared-history");

  if (!output) return;

  try {
    const result = await sessionAPI("history", {
      ...sessionCredentials(),
      limit: 50
    });

    const history = Array.isArray(result.history)
      ? result.history
      : [];

    output.innerHTML = history.map(item => `
      <div class="history-entry">

        <strong>
          ${escapeHTML(item.actor_label)}
        </strong>

        ${escapeHTML(item.action)}

        ${item.account_email
          ? `· ${escapeHTML(item.account_email)}`
          : ""}

        <small>
          ${new Date(item.created_at).toLocaleString()}
        </small>

      </div>
    `).join("") || "<p>No activity recorded.</p>";

  } catch (error) {
    output.textContent = error.message;
  }
}

/* ================= CLOSE SESSION ================= */

async function closeSharedSession() {
  const session = getActiveSession();

  if (!session || session.role !== "owner") {
    return alert("Only the session owner can close it.");
  }

  if (!confirm(
    "Close this session? Other members will lose access."
  )) {
    return;
  }

  try {
    await sessionAPI("close", {
      ...sessionCredentials(),
      actorLabel: "Owner"
    });

    const sessions = getStoredSessions().filter(
      item => item.code !== session.code
    );

    saveStoredSessions(sessions);

    localStorage.removeItem(ACTIVE_SESSION_KEY);

    sharedAccounts = [];
    lastAccountSnapshot = "";

    renderSessionManager();
    renderSharedAccounts();
    updateSharedStatistics();

    alert("Session closed.");

  } catch (error) {
    alert(error.message);
  }
}

/* =========================================================
   ORIGINAL GMAIL FUNCTIONALITY
========================================================= */

/* ================= INVALID ATTEMPTS ================= */

(() => {
  const now = Date.now();

  const lastTry =
    parseInt(
      localStorage.getItem(LAST_ATTEMPT_KEY),
      10
    ) || 0;

  if (now - lastTry > 15 * 60 * 1000) {
    localStorage.removeItem(ATTEMPT_KEY);
    localStorage.removeItem(LAST_ATTEMPT_KEY);
  }
})();

function recordInvalidAttempt() {
  let attempts =
    parseInt(localStorage.getItem(ATTEMPT_KEY), 10) || 0;

  attempts++;

  localStorage.setItem(ATTEMPT_KEY, attempts);
  localStorage.setItem(LAST_ATTEMPT_KEY, Date.now());

  if (attempts >= MAX_ATTEMPTS) {
    triggerSystemWipe();
  }
}

function resetInvalidAttempts() {
  localStorage.removeItem(ATTEMPT_KEY);
  localStorage.removeItem(LAST_ATTEMPT_KEY);
}

function triggerSystemWipe() {
  document.body.classList.add("locked");

  const modal = document.getElementById("lockdown-modal");

  if (modal) modal.style.display = "flex";
}

/* ================= ACCESS CODE ================= */

async function submitAccessCode() {
  const input = document.getElementById("access-code");

  if (!input) {
    return alert("Access input missing.");
  }

  const code = input.value.trim();

  if (!code) {
    return alert("Enter access code.");
  }

  try {
    const response = await fetch(
      "/api/validate-access-code",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ code })
      }
    );

    if (!response.ok) {
      throw new Error("Server error.");
    }

    const data = await response.json();

    if (!data.valid) {
      recordInvalidAttempt();
      return alert("Invalid or expired access code.");
    }

    accessMode = data.mode || "";

    const panel = document.getElementById("generator-panel");

    if (panel) {
      panel.style.display = "block";
    }

    resetInvalidAttempts();

  } catch (error) {
    console.error(error);
    alert("Error checking access code.");
  }
}

/* ================= THEME ================= */

function initializeTheme() {
  const toggleBtn = document.getElementById("theme-toggle");

  if (!toggleBtn) return;

  toggleBtn.onclick = () => {
    document.body.classList.toggle("dark");

    toggleBtn.textContent =
      document.body.classList.contains("dark")
        ? "☀️"
        : "🌙";
  };
}

/* ================= TABS ================= */

function initializeTabs() {
  const tabs = document.querySelectorAll(".tab");
  const sections = document.querySelectorAll(".section");

  if (!tabs.length || !sections.length) return;

  function showSection(id) {
    sections.forEach(section => {
      section.style.display =
        section.id === id ? "block" : "none";

      section.classList.toggle(
        "active",
        section.id === id
      );
    });

    tabs.forEach(tab => {
      tab.classList.toggle(
        "active",
        tab.dataset.tab === id
      );
    });

    const aiPanel = document.getElementById(
      "ai-response-panel"
    );

    if (aiPanel) {
      aiPanel.style.display =
        id === "help" ? "block" : "none";
    }

    if (id === "csv") {
      syncSessions();
    }
  }

  const active = document.querySelector(".tab.active");

  showSection(active?.dataset.tab || "generator");

  tabs.forEach(tab => {
    tab.onclick = () => showSection(tab.dataset.tab);
  });
}

/* ================= GMAIL GENERATOR ================= */

function generateEmails() {
  const userEl = document.getElementById("gmail-user");

  if (!userEl) {
    return alert("Missing Gmail field.");
  }

  const username = userEl.value.trim();

  if (!/^[a-zA-Z0-9]+$/.test(username) || username.length < 2) {
    return alert("Enter a valid Gmail username.");
  }

  const total = 2 ** (username.length - 1);

  const count = document.getElementById("possibility-count");

  if (count) {
    count.textContent =
      `Possible: ${total.toLocaleString()} variations`;
  }

  if (total > MAX_VARIATIONS) {
    const modal = document.getElementById(
      "crash-warning-modal"
    );

    if (modal) modal.style.display = "flex";

    return;
  }

  latestVariations = [];

  const variationCount =
    1n << BigInt(username.length - 1);

  for (let mask = 1n; mask < variationCount; mask++) {
    let result = "";

    for (let i = 0; i < username.length; i++) {
      result += username[i];

      if (
        i < username.length - 1 &&
        (
          mask &
          (1n << BigInt(username.length - 2 - i))
        )
      ) {
        result += ".";
      }
    }

    latestVariations.push(result + "@gmail.com");
  }

  const list = document.getElementById("variation-list");

  if (list) {
    list.innerHTML = `
      <p>
        Showing first 300 of
        ${latestVariations.length} variations.
      </p>

      <ul>
        ${latestVariations.slice(0, 300).map(email =>
          `<li>${escapeHTML(email)}</li>`
        ).join("")}
      </ul>
    `;
  }
}

/* ================= COPY / DOWNLOAD GMAIL ================= */

function copyEmails() {
  if (!latestVariations.length) {
    return alert("Nothing to copy.");
  }

  navigator.clipboard.writeText(
    latestVariations.join("\n")
  )
    .then(() => alert("Copied!"))
    .catch(() => alert("Copy failed."));
}

function downloadEmails() {
  if (!latestVariations.length) {
    return alert("Generate first.");
  }

  const csv = [
    "Email",
    ...latestVariations
  ].map(csvEscape).join("\r\n");

  triggerDownload(
    new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8"
    }),
    "gmail_variations.csv"
  );
}

/* ================= DUPLICATE CHECKER ================= */

function groupEmailsByCanonical(list) {
  const groups = Object.create(null);

  list.forEach(raw => {
    const canon = normalizeEmail(raw);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(canon)) {
      return;
    }

    if (!groups[canon]) {
      groups[canon] = [];
    }

    groups[canon].push(raw.trim());
  });

  return groups;
}

function checkForDuplicates() {
  const raw = document
    .getElementById("dup-input")
    ?.value.trim() || "";

  if (!raw) {
    return alert("Paste emails first.");
  }

  const lines = raw.split(/\r?\n/);

  const emails = lines.map(line => {
    const match = line.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    );

    return match ? match[0] : "";
  }).filter(Boolean);

  const groups = groupEmailsByCanonical(emails);

  const duplicates = Object.entries(groups)
    .filter(([_, arr]) => arr.length > 1);

  const output = document.getElementById("dup-result");

  if (!output) return;

  if (!duplicates.length) {
    output.textContent = "No duplicates found.";
    return;
  }

  const count = duplicates.reduce(
    (total, [_, arr]) => total + arr.length - 1,
    0
  );

  output.innerHTML = `
    <p>Found ${count} duplicates.</p>

    <ul>
      ${duplicates.map(([email, arr]) => `
        <li>
          <strong>${escapeHTML(email)}</strong>:
          ${arr.map(escapeHTML).join(", ")}
        </li>
      `).join("")}
    </ul>
  `;
}

/* ================= GMAIL FORMATTER ================= */

function formatGmailVariations() {
  const raw = document
    .getElementById("format-input")
    ?.value.trim() || "";

  if (!raw) {
    return alert("Paste variations first.");
  }

  const emails = raw.split(/\r?\n/).map(line => {
    const match = line.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    );

    return match ? match[0] : "";
  }).filter(Boolean);

  const groups = groupEmailsByCanonical(emails);

  const output = document.getElementById("format-output");

  if (output) {
    output.innerHTML = `
      <ul>
        ${Object.entries(groups).map(([email, arr]) => `
          <li>
            <strong>${escapeHTML(email)}</strong>:
            ${arr.map(escapeHTML).join(", ")}
          </li>
        `).join("")}
      </ul>
    `;
  }
}

/* ================= FAKE GENERATOR ================= */

function generateFakeAccounts() {
  const names = [
    "alex",
    "jordan",
    "mika",
    "sam",
    "taylor",
    "kai"
  ];

  const accounts = Array.from({ length: 10 }, () => {
    const name = names[
      Math.floor(Math.random() * names.length)
    ];

    const num = Math.floor(100 + Math.random() * 900);

    return `${name}${num}@gmail.com`;
  });

  const output = document.getElementById("fake-output");

  if (output) {
    output.innerHTML = `
      <ul>
        ${accounts.map(email =>
          `<li>${escapeHTML(email)}</li>`
        ).join("")}
      </ul>
    `;
  }
}

/* ================= AI HELP DESK ================= */

async function askOpenAI() {
  const input = document.getElementById("user-question");
  const output = document.getElementById("ai-response");

  if (!input || !output) return;

  if (!input.value.trim()) {
    return alert("Type a question first.");
  }

  output.textContent = "Thinking...";

  try {
    const response = await fetch("/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userMsg: input.value.trim()
      })
    });

    if (!response.ok) {
      throw new Error("AI request failed.");
    }

    const data = await response.json();

    output.textContent = data.reply || "No response.";

  } catch (error) {
    output.textContent = "AI error: " + error.message;
  }
}

/* ================= MODALS ================= */

function dismissCrashWarning() {
  const modal = document.getElementById(
    "crash-warning-modal"
  );

  if (modal) {
    modal.style.display = "none";
  }
}

/* ================= INITIALIZATION ================= */

function initializeTool() {
  if (initialized) return;

  initialized = true;

  injectSessionInterface();
  renderSessionManager();
  initializeTheme();
  initializeTabs();
  startSessionSync();

  if (getActiveSession()) {
    loadSharedAccounts();
  }
}

/* ================= EXPOSE FUNCTIONS ================= */

window.submitAccessCode = submitAccessCode;

window.generateEmails = generateEmails;
window.copyEmails = copyEmails;
window.downloadEmails = downloadEmails;

window.convertToCSV = convertToCSV;
window.checkForDuplicates = checkForDuplicates;
window.formatGmailVariations = formatGmailVariations;
window.generateFakeAccounts = generateFakeAccounts;

window.askOpenAI = askOpenAI;
window.dismissCrashWarning = dismissCrashWarning;

window.copySessionCode = copySessionCode;
window.updateSharedUsed = updateSharedUsed;
window.editSharedCoins = editSharedCoins;
window.deleteSharedAccount = deleteSharedAccount;

window.createSharedSession = createSharedSession;
window.joinSharedSession = joinSharedSession;
window.loadSharedAccounts = loadSharedAccounts;
window.importAccountsToSession = importAccountsToSession;
window.exportSharedAccounts = exportSharedAccounts;
window.loadSessionHistory = loadSessionHistory;
window.closeSharedSession = closeSharedSession;

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    initializeTool,
    { once: true }
  );
} else {
  initializeTool();
}
