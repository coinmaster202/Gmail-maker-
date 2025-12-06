/* =============================== One Two Gmail Tool - script.js =============================== */

let latestVariations = [];
let accessMode = '';
let codeUsed = false;

const MAX_ATTEMPTS = 5;
const ATTEMPT_KEY = "invalid_attempts";
const LAST_ATTEMPT_KEY = "last_attempt_time";

const DEV_BYPASS_CODE = "devunlock";
const DEV_BYPASS_MODE = "master";

/* Reset invalid-attempt counter every 15 minutes */
(() => {
  const now = Date.now();
  const lastTry = parseInt(localStorage.getItem(LAST_ATTEMPT_KEY)) || 0;
  if (now - lastTry > 15 * 60 * 1000) {
    localStorage.removeItem(ATTEMPT_KEY);
    localStorage.removeItem(LAST_ATTEMPT_KEY);
  }
})();

/* Theme toggle */
const toggleBtn = document.getElementById("theme-toggle");
if (toggleBtn) {
  toggleBtn.onclick = () => {
    document.body.classList.toggle("dark");
    toggleBtn.textContent = document.body.classList.contains("dark") ? "☀️" : "🌙";
  };
}

/* ================= TABS ================= */
(function initTabs() {
  const tabs = document.querySelectorAll(".tab");
  const sections = document.querySelectorAll(".section");
  if (!tabs.length || !sections.length) return;

  function showSection(id) {
    sections.forEach(sec => {
      sec.style.display = sec.id === id ? "block" : "none";
      sec.classList.toggle("active", sec.id === id);
    });

    tabs.forEach(t => t.classList.toggle("active", t.dataset.tab === id));

    const aiPanel = document.getElementById("ai-response-panel");
    if (aiPanel) aiPanel.style.display = id === "help" ? "block" : "none";
  }

  let active = document.querySelector(".tab.active");
  showSection(active ? active.dataset.tab : "generator");

  tabs.forEach(tab => tab.onclick = () => showSection(tab.dataset.tab));
})();

/* ================= ACCESS CODE ================= */

async function submitAccessCode() {
  const codeEl = document.getElementById("access-code");
  if (!codeEl) return alert("Access input missing.");
  const code = codeEl.value.trim();
  if (!code) return alert("Enter access code.");

  if (code === DEV_BYPASS_CODE) {
    unlockTool(DEV_BYPASS_MODE);
    return;
  }

  try {
    const res = await fetch("/api/validate-access-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });

    if (!res.ok) throw new Error("Server error");
    const data = await res.json();

    if (!data.valid) {
      recordInvalidAttempt();
      return alert("❌ Invalid or expired access code");
    }

    accessMode = data.mode || "";
    unlockTool(accessMode);
    resetInvalidAttempts();
  } catch (err) {
    console.error(err);
    alert("Server error checking code.");
  }
}

function unlockTool(mode) {
  const genPanel = document.getElementById("generator-panel");
  if (genPanel) genPanel.style.display = "block";
}

function recordInvalidAttempt() {
  let attempts = parseInt(localStorage.getItem(ATTEMPT_KEY)) || 0;
  attempts++;
  localStorage.setItem(ATTEMPT_KEY, attempts);
  localStorage.setItem(LAST_ATTEMPT_KEY, Date.now());
  if (attempts >= MAX_ATTEMPTS) triggerSystemWipe();
}

function resetInvalidAttempts() {
  localStorage.removeItem(ATTEMPT_KEY);
  localStorage.removeItem(LAST_ATTEMPT_KEY);
}

function triggerSystemWipe() {
  document.body.classList.add("locked");
  const m = document.getElementById("lockdown-modal");
  if (m) m.style.display = "flex";
}

function dismissCrashWarning() {
  const m = document.getElementById("crash-warning-modal");
  if (m) m.style.display = "none";
}

/* ================= GMAIL VARIATION GENERATOR ================= */

function generateEmails() {
  const userEl = document.getElementById("gmail-user");
  if (!userEl) return alert("Missing Gmail field.");

  const username = userEl.value.trim();
  if (!/^[a-zA-Z0-9]+$/.test(username))
    return alert("Invalid Gmail username (letters & numbers only).");

  const total = Math.pow(2, username.length - 1);

  const countEl = document.getElementById("possibility-count");
  if (countEl) countEl.textContent = `Possible: ${total.toLocaleString()} variations`;

  if (total > 50000) {
    const warn = document.getElementById("crash-warning-modal");
    if (warn) warn.style.display = "flex";
  }

  const emails = new Set();

  for (let mask = 1; mask < total; mask++) {
    let result = "";

    for (let i = 0; i < username.length; i++) {
      result += username[i];

      if (
        i < username.length - 1 &&
        (mask & (1 << (username.length - 2 - i)))
      ) {
        result += ".";
      }
    }
    emails.add(result + "@gmail.com");
  }

  latestVariations = Array.from(emails);

  const listEl = document.getElementById("variation-list");
  if (listEl) {
    listEl.innerHTML = `
      <p>Showing first 300 of ${latestVariations.length} variations.</p>
      <ul>${latestVariations.slice(0, 300).map(e => `<li>${e}</li>`).join("")}</ul>
    `;
  }
}

/* ================= COPY / DOWNLOAD ================= */

function copyEmails() {
  if (!latestVariations.length) return alert("Nothing to copy.");
  navigator.clipboard.writeText(latestVariations.join("\n"))
    .then(() => alert("Copied!"))
    .catch(() => alert("Copy failed."));
}

function downloadEmails() {
  if (!latestVariations.length) return alert("Generate first.");

  const blob = new Blob([["Email", ...latestVariations].join("\n")], {
    type: "text/csv"
  });
  triggerDownload(blob, "gmail_variations.csv");
}

/* ================= CSV CONVERTER ================= */

function convertToCSV() {
  const input = document.getElementById("csv-input")?.value.trim() || "";
  if (!input) return alert("Paste emails first.");

  const lines = input.split(/\r?\n/).filter(x => x.includes("@"));
  const { cleaned, stats } = dedupeEmails(lines);

  const blob = new Blob([cleaned.join("\n")], { type: "text/csv" });
  triggerDownload(blob, "converted_deduplicated.csv");

  alert(`Converted ${stats.original} → ${stats.unique} unique (${stats.duplicates} removed).`);
}

/* ================= DUPLICATE CHECK (DOTS KEPT!) ================= */

function canonicalizeEmail(email) {
  const lower = email.trim().toLowerCase();
  const parts = lower.split("@");
  if (parts.length !== 2) return null;

  // dots PRESERVED
  return lower;
}

function groupEmailsByCanonical(list) {
  const groups = {};
  list.forEach(raw => {
    const canon = canonicalizeEmail(raw);
    if (!canon) return;
    if (!groups[canon]) groups[canon] = [];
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
  const groups = groupEmailsByCanonical(lines);

  const dupGroups = Object.entries(groups).filter(([_, arr]) => arr.length > 1);

  const out = document.getElementById("dup-result");
  if (!out) return;

  if (!dupGroups.length) {
    out.innerHTML = `<p>No duplicates found.</p>`;
    return;
  }

  const markup = dupGroups
    .map(([canon, arr]) => `<li><strong>${canon}</strong>: ${arr.join(", ")}</li>`)
    .join("");

  out.innerHTML = `
    <p>Found ${dupGroups.reduce((n, [_, arr]) => n + (arr.length - 1), 0)} duplicates.</p>
    <ul>${markup}</ul>
  `;
}

/* ================= FORMATTER ================= */

function formatGmailVariations() {
  const raw = document.getElementById("format-input")?.value.trim() || "";
  if (!raw) return alert("Paste variations first.");

  const lines = raw.split(/\r?\n/).filter(Boolean);
  const groups = groupEmailsByCanonical(lines);

  const markup = Object.entries(groups)
    .map(([canon, arr]) => `<li><strong>${canon}</strong>: ${arr.join(", ")}</li>`)
    .join("");

  document.getElementById("format-output").innerHTML = `<ul>${markup}</ul>`;
}

/* ================= FAKE ACCOUNTS ================= */

function generateFakeAccounts() {
  const names = ["alex", "jordan", "mika", "sam", "taylor", "kai"];
  const accounts = Array.from({ length: 10 }, () => {
    const name = names[Math.floor(Math.random() * names.length)];
    const num = Math.floor(100 + Math.random() * 900);
    return `${name}${num}@gmail.com`;
  });

  const fakeEl = document.getElementById("fake-output");
  if (fakeEl) {
    fakeEl.innerHTML = `<ul>${accounts.map(e => `<li>${e}</li>`).join("")}</ul>`;
  }
}

/* ================= OPENAI ================= */

async function askOpenAI() {
  const inputEl = document.getElementById("user-question");
  const output = document.getElementById("ai-response");
  if (!inputEl || !output) return;

  const input = inputEl.value.trim();
  if (!input) return alert("Type question first.");

  output.innerHTML = "<em>Thinking...</em>";

  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userMsg: input })
    });

    const data = await res.json();
    output.innerHTML = marked.parse(data.reply || "No response.");
  } catch (err) {
    output.innerHTML = "❌ AI error.";
  }
}

/* ================= UTIL ================= */

function triggerDownload(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* Expose to window */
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