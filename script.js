
/* =========================================================
   ONE TWO GMAIL TOOL - COMPLETE SCRIPT.JS
   Version: Advanced Account Manager
   ========================================================= */

/* ================= GLOBAL STATE ================= */

let latestVariations = [];
let convertedAccounts = [];

let accessMode = '';
let codeUsed = false;

const MAX_ATTEMPTS = 5;
const ATTEMPT_KEY = "invalid_attempts";
const LAST_ATTEMPT_KEY = "last_attempt_time";

/* ================= SECURITY / ATTEMPT RESET ================= */

(() => {
  const now = Date.now();
  const lastTry = parseInt(localStorage.getItem(LAST_ATTEMPT_KEY), 10) || 0;

  if (now - lastTry > 15 * 60 * 1000) {
    localStorage.removeItem(ATTEMPT_KEY);
    localStorage.removeItem(LAST_ATTEMPT_KEY);
  }
})();

/* ================= THEME TOGGLE ================= */

const toggleBtn = document.getElementById("theme-toggle");

if (toggleBtn) {
  toggleBtn.onclick = () => {
    document.body.classList.toggle("dark");

    toggleBtn.textContent =
      document.body.classList.contains("dark") ? "☀️" : "🌙";
  };
}

/* ================= TABS ================= */

(function initTabs() {
  const tabs = document.querySelectorAll(".tab");
  const sections = document.querySelectorAll(".section");

  if (!tabs.length || !sections.length) return;

  function showSection(id) {
    sections.forEach(section => {
      section.style.display = section.id === id ? "block" : "none";
      section.classList.toggle("active", section.id === id);
    });

    tabs.forEach(tab => {
      tab.classList.toggle("active", tab.dataset.tab === id);
    });

    const aiPanel = document.getElementById("ai-response-panel");

    if (aiPanel) {
      aiPanel.style.display = id === "help" ? "block" : "none";
    }
  }

  const active = document.querySelector(".tab.active");

  showSection(active ? active.dataset.tab : "generator");

  tabs.forEach(tab => {
    tab.onclick = () => showSection(tab.dataset.tab);
  });
})();

/* ================= ACCESS CODE ================= */

async function submitAccessCode() {
  const codeEl = document.getElementById("access-code");

  if (!codeEl) return alert("Access input missing.");

  const code = codeEl.value.trim();

  if (!code) return alert("Enter access code.");

  try {
    const res = await fetch("/api/validate-access-code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ code })
    });

    if (!res.ok) {
      throw new Error("Server error");
    }

    const data = await res.json();

    if (!data.valid) {
      recordInvalidAttempt();
      return alert("❌ Invalid or expired access code");
    }

    accessMode = data.mode || "";
    codeUsed = true;

    unlockTool(accessMode);
    resetInvalidAttempts();

  } catch (err) {
    console.error(err);
    alert("Server error checking code.");
  }
}

function unlockTool(mode) {
  const genPanel = document.getElementById("generator-panel");

  if (genPanel) {
    genPanel.style.display = "block";
  }
}

function recordInvalidAttempt() {
  let attempts = parseInt(localStorage.getItem(ATTEMPT_KEY), 10) || 0;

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

  if (modal) {
    modal.style.display = "flex";
  }
}

function dismissCrashWarning() {
  const modal = document.getElementById("crash-warning-modal");

  if (modal) {
    modal.style.display = "none";
  }
}

/* ================= GMAIL VARIATION GENERATOR ================= */

function generateEmails() {
  const userEl = document.getElementById("gmail-user");

  if (!userEl) return alert("Missing Gmail field.");

  const username = userEl.value.trim();

  if (!/^[a-zA-Z0-9]+$/.test(username)) {
    return alert("Invalid Gmail username (letters & numbers only).");
  }

  if (username.length < 2) {
    return alert("Username must contain at least 2 characters.");
  }

  const total = Math.pow(2, username.length - 1);

  const countEl = document.getElementById("possibility-count");

  if (countEl) {
    countEl.textContent =
      `Possible: ${total.toLocaleString()} variations`;
  }

  if (total > 50000) {
    const warn = document.getElementById("crash-warning-modal");

    if (warn) {
      warn.style.display = "flex";
    }

    return;
  }

  const emails = [];

  // BigInt masks avoid JavaScript's 32-bit bitwise limitation.
  const variationCount = 1n << BigInt(username.length - 1);

  for (let mask = 1n; mask < variationCount; mask++) {
    let result = "";

    for (let i = 0; i < username.length; i++) {
      result += username[i];

      if (
        i < username.length - 1 &&
        (mask & (1n << BigInt(username.length - 2 - i)))
      ) {
        result += ".";
      }
    }

    emails.push(result + "@gmail.com");
  }

  latestVariations = emails;

  const listEl = document.getElementById("variation-list");

  if (listEl) {
    listEl.innerHTML = `
      <p>Showing first 300 of ${latestVariations.length} variations.</p>
      <ul>
        ${latestVariations.slice(0, 300).map(email =>
          `<li>${escapeHTML(email)}</li>`
        ).join("")}
      </ul>
    `;
  }
}

/* ================= COPY / DOWNLOAD ================= */

function copyEmails() {
  if (!latestVariations.length) {
    return alert("Nothing to copy.");
  }

  navigator.clipboard.writeText(latestVariations.join("\n"))
    .then(() => alert("Copied!"))
    .catch(() => alert("Copy failed."));
}

function downloadEmails() {
  if (!latestVariations.length) {
    return alert("Generate first.");
  }

  const csv = [
    "Email",
    ...latestVariations.map(email => csvEscape(email))
  ].join("\r\n");

  const blob = new Blob([csv], {
    type: "text/csv;charset=utf-8;"
  });

  triggerDownload(blob, "gmail_variations.csv");
}

/* =========================================================
   ADVANCED ACCOUNT CSV CONVERTER
   Supports:
   1. Standard email lists
   2. Numbered account results
   3. Coin balances
   4. Success / failed indicators
   5. Duplicate removal
   ========================================================= */

/* ================= CONVERT ================= */

function convertToCSV() {
  const input = document.getElementById("csv-input")?.value.trim() || "";

  if (!input) {
    return alert("Paste account results first.");
  }

  const lines = input.split(/\r?\n/).filter(Boolean);

  const accounts = [];

  for (const line of lines) {

    // Extract email.
    const emailMatch = line.match(
      /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/
    );

    if (!emailMatch) continue;

    const email = emailMatch[1].trim();

    // Extract original account number when present.
    const numberMatch = line.match(/^\s*(\d+)\s*[.)]/);

    // Extract coin balance.
    const coinMatch = line.match(
      /(?:💰\s*)?([\d,]+)\s*Coins?/i
    );

    const coins = coinMatch
      ? Number(coinMatch[1].replace(/,/g, ""))
      : "";

    // Extract status.
    let status = "Unknown";

    if (/❌|failed|failure|error|inactive/i.test(line)) {
      status = "Failed";
    } else if (/✅|success|successful|active/i.test(line)) {
      status = "Success";
    }

    accounts.push({
      number: numberMatch ? Number(numberMatch[1]) : accounts.length + 1,
      email,
      coins,
      status,
      used: false
    });
  }

  if (!accounts.length) {
    return alert("No valid email accounts found.");
  }

  // Remove exact duplicate email addresses.
  // Gmail dots remain preserved.
  const seen = new Set();

  const originalCount = accounts.length;

  convertedAccounts = accounts.filter(account => {
    const key = account.email.toLowerCase();

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });

  convertedAccounts.forEach((account, index) => {
    account.number = index + 1;
  });

  renderConvertedAccounts();

  const duplicates = originalCount - convertedAccounts.length;

  const stats = document.getElementById("csv-stats");

  if (stats) {
    stats.textContent =
      `Found: ${originalCount} | Unique: ${convertedAccounts.length} | Duplicates removed: ${duplicates}`;
  }
}

/* ================= ACCOUNT PREVIEW ================= */

function renderConvertedAccounts() {
  const output = document.getElementById("csv-account-preview");

  if (!output) return;

  output.innerHTML = `
    <div class="csv-toolbar">

      <button onclick="setAllAccountsUsed(true)">
        Mark all used
      </button>

      <button onclick="setAllAccountsUsed(false)">
        Mark all unused
      </button>

      <button onclick="exportAccountCSV(false)">
        Export all
      </button>

      <button onclick="exportAccountCSV(true)">
        Export unused
      </button>

    </div>

    <div class="csv-account-list">

      ${convertedAccounts.map((account, index) => `
        <div class="csv-account-row">

          <div class="csv-account-details">

            <strong>
              ${account.number}.
              ${escapeHTML(account.email)}
            </strong>

            <div>
              💰 ${
                account.coins === ""
                  ? "Unknown"
                  : account.coins.toLocaleString() + " Coins"
              }
              · ${escapeHTML(account.status)}
            </div>

          </div>

          <label>
            <input
              type="checkbox"
              ${account.used ? "checked" : ""}
              onchange="setAccountUsed(${index}, this.checked)"
            >
            Used
          </label>

        </div>
      `).join("")}

    </div>
  `;

  updateCSVSelectionStats();
}

/* ================= HTML ESCAPING ================= */

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

/* ================= USED CHECKBOXES ================= */

function setAccountUsed(index, checked) {
  if (!convertedAccounts[index]) return;

  convertedAccounts[index].used = checked;

  updateCSVSelectionStats();
}

function setAllAccountsUsed(checked) {
  convertedAccounts.forEach(account => {
    account.used = checked;
  });

  renderConvertedAccounts();
}

function updateCSVSelectionStats() {
  const stats = document.getElementById("csv-selection-stats");

  if (!stats) return;

  const used = convertedAccounts.filter(account => account.used).length;

  const unused = convertedAccounts.length - used;

  stats.textContent =
    `Total: ${convertedAccounts.length} | Used: ${used} | Unused: ${unused}`;
}

/* ================= CSV EXPORT ================= */

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function exportAccountCSV(unusedOnly = false) {
  if (!convertedAccounts.length) {
    return alert("Convert accounts first.");
  }

  const selected = unusedOnly
    ? convertedAccounts.filter(account => !account.used)
    : convertedAccounts;

  if (!selected.length) {
    return alert("No accounts available for export.");
  }

  const headers = [
    "Number",
    "Email",
    "Coins",
    "Status",
    "Used"
  ];

  const rows = selected.map(account => [
    account.number,
    account.email,
    account.coins,
    account.status,
    account.used ? "Yes" : "No"
  ]);

  const csv = [headers, ...rows]
    .map(row => row.map(csvEscape).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8;"
  });

  triggerDownload(
    blob,
    unusedOnly ? "unused_accounts.csv" : "all_accounts.csv"
  );
}

/* =========================================================
   DUPLICATE CHECKER
   ========================================================= */

function canonicalizeEmail(email) {
  const lower = email.trim().toLowerCase();

  const parts = lower.split("@");

  if (parts.length !== 2) return null;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) return null;

  // Dots are deliberately preserved.
  return lower;
}

function groupEmailsByCanonical(list) {
  const groups = Object.create(null);

  list.forEach(raw => {
    const canon = canonicalizeEmail(raw);

    if (!canon) return;

    if (!groups[canon]) {
      groups[canon] = [];
    }

    groups[canon].push(raw.trim());
  });

  return groups;
}

function dedupeEmails(list) {
  const seen = new Set();
  const cleaned = [];

  list.forEach(raw => {
    const canon = canonicalizeEmail(raw);

    if (!canon) return;

    if (!seen.has(canon)) {
      seen.add(canon);
      cleaned.push(raw.trim());
    }
  });

  return {
    cleaned,
    stats: {
      original: list.length,
      unique: cleaned.length,
      duplicates: list.length - cleaned.length
    }
  };
}

function checkForDuplicates() {
  const raw = document.getElementById("dup-input")?.value.trim() || "";

  if (!raw) return alert("Paste emails first.");

  const lines = raw.split(/\r?\n/).filter(Boolean);

  const extracted = lines.map(line => {
    const match = line.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    );

    return match ? match[0] : line;
  });

  const groups = groupEmailsByCanonical(extracted);

  const dupGroups = Object.entries(groups)
    .filter(([_, arr]) => arr.length > 1);

  const out = document.getElementById("dup-result");

  if (!out) return;

  if (!dupGroups.length) {
    out.innerHTML = "<p>No duplicates found.</p>";
    return;
  }

  const count = dupGroups.reduce(
    (n, [_, arr]) => n + arr.length - 1,
    0
  );

  const markup = dupGroups.map(([canon, arr]) => `
    <li>
      <strong>${escapeHTML(canon)}</strong>:
      ${arr.map(escapeHTML).join(", ")}
    </li>
  `).join("");

  out.innerHTML = `
    <p>Found ${count} duplicates.</p>
    <ul>${markup}</ul>
  `;
}

/* =========================================================
   FORMATTER
   ========================================================= */

function formatGmailVariations() {
  const raw = document.getElementById("format-input")?.value.trim() || "";

  if (!raw) return alert("Paste variations first.");

  const lines = raw.split(/\r?\n/).filter(Boolean);

  const extracted = lines.map(line => {
    const match = line.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    );

    return match ? match[0] : line;
  });

  const groups = groupEmailsByCanonical(extracted);

  const markup = Object.entries(groups)
    .map(([canon, arr]) => `
      <li>
        <strong>${escapeHTML(canon)}</strong>:
        ${arr.map(escapeHTML).join(", ")}
      </li>
    `)
    .join("");

  const output = document.getElementById("format-output");

  if (output) {
    output.innerHTML = `<ul>${markup}</ul>`;
  }
}

/* =========================================================
   FAKE ACCOUNTS
   ========================================================= */

function generateFakeAccounts() {
  const names = ["alex", "jordan", "mika", "sam", "taylor", "kai"];

  const accounts = Array.from({ length: 10 }, () => {
    const name = names[Math.floor(Math.random() * names.length)];

    const num = Math.floor(100 + Math.random() * 900);

    return `${name}${num}@gmail.com`;
  });

  const fakeEl = document.getElementById("fake-output");

  if (fakeEl) {
    fakeEl.innerHTML = `
      <ul>
        ${accounts.map(email => `<li>${escapeHTML(email)}</li>`).join("")}
      </ul>
    `;
  }
}

/* =========================================================
   OPENAI HELP
   ========================================================= */

async function askOpenAI() {
  const inputEl = document.getElementById("user-question");

  const output = document.getElementById("ai-response");

  if (!inputEl || !output) return;

  const input = inputEl.value.trim();

  if (!input) return alert("Type question first.");

  output.textContent = "Thinking...";

  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userMsg: input
      })
    });

    if (!res.ok) {
      throw new Error("AI server error");
    }

    const data = await res.json();

    const reply = data.reply || "No response.";

    if (typeof marked !== "undefined") {
      // Sanitize rendered Markdown if DOMPurify is installed.
      const html = marked.parse(reply);

      output.innerHTML =
        typeof DOMPurify !== "undefined"
          ? DOMPurify.sanitize(html)
          : escapeHTML(reply).replace(/\n/g, "<br>");
    } else {
      output.textContent = reply;
    }

  } catch (err) {
    console.error(err);
    output.textContent = "❌ AI error.";
  }
}

/* =========================================================
   UTILITIES
   ========================================================= */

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

/* =========================================================
   EXPOSE FUNCTIONS TO HTML
   ========================================================= */

window.submitAccessCode = submitAccessCode;
window.generateEmails = generateEmails;
window.copyEmails = copyEmails;
window.downloadEmails = downloadEmails;

window.convertToCSV = convertToCSV;
window.setAccountUsed = setAccountUsed;
window.setAllAccountsUsed = setAllAccountsUsed;
window.exportAccountCSV = exportAccountCSV;

window.checkForDuplicates = checkForDuplicates;
window.formatGmailVariations = formatGmailVariations;
window.generateFakeAccounts = generateFakeAccounts;

window.askOpenAI = askOpenAI;
window.dismissCrashWarning = dismissCrashWarning;
