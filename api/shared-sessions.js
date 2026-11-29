
/* =========================================================
   ONE TWO GMAIL TOOL
   SHARED SESSIONS API
   File: /api/shared-sessions.js

   Database: Supabase PostgreSQL
   Hosting: Vercel
   ========================================================= */

import { createHash, randomBytes } from "node:crypto";

/* ================= CONFIGURATION ================= */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const MAX_ACCOUNTS_PER_IMPORT = 500;
const MAX_SESSION_NAME_LENGTH = 80;

/* ================= RESPONSE ================= */

function send(res, status, data) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");

  return res.status(status).json(data);
}

/* ================= SECURITY HELPERS ================= */

function hash(value) {
  return createHash("sha256")
    .update(String(value))
    .digest("hex");
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function normalizeCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, "");
}

function generateSessionCode() {
  // 12 random hexadecimal characters.
  // Example: TRAGAHA-A83F91C20D4B
  return "TRAGAHA-" +
    randomBytes(6).toString("hex").toUpperCase();
}

function actorName(value) {
  return String(value || "User")
    .trim()
    .slice(0, 40) || "User";
}

function validateUUID(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    .test(String(value || ""));
}

/* ================= SUPABASE REST CLIENT ================= */

async function db(table, options = {}) {
  const {
    method = "GET",
    query = "",
    body,
    prefer
  } = options;

  const headers = {
    apikey: SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
    "Content-Type": "application/json"
  };

  if (prefer) {
    headers.Prefer = prefer;
  }

  const url =
    `${SUPABASE_URL}/rest/v1/${table}` +
    (query ? `?${query}` : "");

  const response = await fetch(url, {
    method,
    headers,
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {})
  });

  const text = await response.text();

  let data = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const error = new Error(
      data?.message || "Supabase database error."
    );

    error.status = response.status;
    error.code = data?.code;

    throw error;
  }

  return data;
}

/* ================= ACTIVITY HISTORY ================= */

async function logActivity(
  sessionId,
  action,
  actorLabel,
  accountEmail = null,
  details = {}
) {
  await db("activity_logs", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      session_id: sessionId,
      actor_label: actorName(actorLabel),
      action,
      account_email: accountEmail,
      details
    }
  });
}

/* ================= SESSION TIMESTAMP ================= */

async function touchSession(sessionId) {
  await db("sessions", {
    method: "PATCH",
    query: `id=eq.${sessionId}`,
    prefer: "return=minimal",
    body: {
      updated_at: new Date().toISOString()
    }
  });
}

/* ================= SESSION AUTHENTICATION ================= */

async function authenticate(code, accessToken) {
  const normalizedCode = normalizeCode(code);

  if (!normalizedCode || !accessToken) {
    throw new Error(
      "Session code and access token are required."
    );
  }

  const sessions = await db("sessions", {
    query:
      `select=id,name,is_active,created_at,updated_at` +
      `&code_hash=eq.${hash(normalizedCode)}` +
      `&is_active=eq.true&limit=1`
  });

  const session = sessions?.[0];

  if (!session) {
    throw new Error("Invalid or closed session.");
  }

  const members = await db("session_members", {
    query:
      `select=id,role` +
      `&session_id=eq.${session.id}` +
      `&member_token_hash=eq.${hash(accessToken)}` +
      `&limit=1`
  });

  const member = members?.[0];

  if (!member) {
    throw new Error("Invalid session access token.");
  }

  return { session, member };
}

/* ================= PERMISSIONS ================= */

function requireOwner(member) {
  if (member.role !== "owner") {
    const error = new Error("Owner permission required.");
    error.status = 403;
    throw error;
  }
}

function requireEditor(member) {
  if (!["owner", "editor"].includes(member.role)) {
    const error = new Error("Editor permission required.");
    error.status = 403;
    throw error;
  }
}

/* =========================================================
   CREATE SESSION
   ========================================================= */

async function createSession(body) {
  const name = String(body.name || "Shared Session").trim();

  if (!name || name.length > MAX_SESSION_NAME_LENGTH) {
    throw new Error("Invalid session name.");
  }

  const sessionCode = generateSessionCode();
  const ownerToken = randomToken();

  const sessions = await db("sessions", {
    method: "POST",
    prefer: "return=representation",
    body: {
      name,
      code_hash: hash(normalizeCode(sessionCode)),
      owner_token_hash: hash(ownerToken),
      is_active: true
    }
  });

  const session = sessions?.[0];

  if (!session) {
    throw new Error("Could not create session.");
  }

  try {
    await db("session_members", {
      method: "POST",
      prefer: "return=minimal",
      body: {
        session_id: session.id,
        member_token_hash: hash(ownerToken),
        role: "owner"
      }
    });

    await logActivity(
      session.id,
      "session_created",
      "Owner"
    );

  } catch (error) {
    await db("sessions", {
      method: "DELETE",
      query: `id=eq.${session.id}`
    }).catch(() => {});

    throw error;
  }

  return {
    success: true,
    session: {
      id: session.id,
      name: session.name,
      code: sessionCode,
      accessToken: ownerToken,
      role: "owner",
      createdAt: session.created_at
    }
  };
}

/* =========================================================
   JOIN SESSION
   ========================================================= */

async function joinSession(body) {
  const code = normalizeCode(body.code);

  if (!code) {
    throw new Error("Enter a session code.");
  }

  const sessions = await db("sessions", {
    query:
      `select=id,name,created_at` +
      `&code_hash=eq.${hash(code)}` +
      `&is_active=eq.true&limit=1`
  });

  const session = sessions?.[0];

  if (!session) {
    throw new Error("Invalid or closed session code.");
  }

  // Every joining user gets a separate credential.
  const accessToken = randomToken();

  await db("session_members", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      session_id: session.id,
      member_token_hash: hash(accessToken),
      role: "editor"
    }
  });

  await logActivity(
    session.id,
    "member_joined",
    actorName(body.actorLabel)
  );

  return {
    success: true,
    session: {
      id: session.id,
      name: session.name,
      code,
      accessToken,
      role: "editor",
      createdAt: session.created_at
    }
  };
}

/* =========================================================
   GET ACCOUNTS
   ========================================================= */

async function getAccounts(session) {
  const accounts = await db("accounts", {
    query:
      `select=id,email,coins,status,used,sort_order,created_at,updated_at` +
      `&session_id=eq.${session.id}` +
      `&order=sort_order.asc,created_at.asc`
  });

  return {
    success: true,
    session: {
      id: session.id,
      name: session.name,
      updatedAt: session.updated_at
    },
    accounts: accounts || []
  };
}

/* =========================================================
   ADD ACCOUNTS
   ========================================================= */

async function addAccounts(session, body, member) {
  requireEditor(member);

  const input = body.accounts;

  if (!Array.isArray(input) || input.length === 0) {
    throw new Error("Provide an accounts array.");
  }

  if (input.length > MAX_ACCOUNTS_PER_IMPORT) {
    throw new Error("Maximum 500 accounts per import.");
  }

  const accounts = input.map((item, index) => {
    const email = String(item.email || "").trim();

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new Error(`Invalid email at row ${index + 1}.`);
    }

    const coins = item.coins == null
      ? null
      : Number(item.coins);

    if (
      coins !== null &&
      (!Number.isSafeInteger(coins) || coins < 0)
    ) {
      throw new Error(`Invalid coin balance at row ${index + 1}.`);
    }

    const status = String(item.status || "Unknown");

    if (status.length > 40) {
      throw new Error(`Invalid status at row ${index + 1}.`);
    }

    return {
      session_id: session.id,
      email,
      coins,
      status,
      used: Boolean(item.used),
      sort_order: Number.isSafeInteger(item.sort_order)
        ? item.sort_order
        : index
    };
  });

  const inserted = await db("accounts", {
    method: "POST",
    prefer: "return=representation",
    body: accounts
  });

  await touchSession(session.id);

  await logActivity(
    session.id,
    "accounts_added",
    body.actorLabel,
    null,
    { count: inserted.length }
  );

  return {
    success: true,
    added: inserted.length,
    accounts: inserted
  };
}

/* =========================================================
   UPDATE ACCOUNT
   ========================================================= */

async function updateAccount(session, body, member) {
  requireEditor(member);

  const accountId = String(body.accountId || "");

  if (!validateUUID(accountId)) {
    throw new Error("Invalid account ID.");
  }

  const input = body.changes || {};

  const allowed = [
    "email",
    "coins",
    "status",
    "used",
    "sort_order"
  ];

  const changes = {};

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(input, key)) {
      changes[key] = input[key];
    }
  }

  if (!Object.keys(changes).length) {
    throw new Error("No valid changes supplied.");
  }

  if (changes.email !== undefined) {
    changes.email = String(changes.email).trim();

    if (
      changes.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changes.email)
    ) {
      throw new Error("Invalid email.");
    }
  }

  if (changes.coins !== undefined && changes.coins !== null) {
    changes.coins = Number(changes.coins);

    if (
      !Number.isSafeInteger(changes.coins) ||
      changes.coins < 0
    ) {
      throw new Error("Invalid coin balance.");
    }
  }

  if (
    changes.used !== undefined &&
    typeof changes.used !== "boolean"
  ) {
    throw new Error("Invalid Used value.");
  }

  if (changes.status !== undefined) {
    changes.status = String(changes.status);

    if (changes.status.length > 40) {
      throw new Error("Status is too long.");
    }
  }

  if (
    changes.sort_order !== undefined &&
    (!Number.isSafeInteger(changes.sort_order) ||
      changes.sort_order < 0)
  ) {
    throw new Error("Invalid sort order.");
  }

  changes.updated_at = new Date().toISOString();

  const updated = await db("accounts", {
    method: "PATCH",
    query:
      `id=eq.${accountId}` +
      `&session_id=eq.${session.id}`,
    prefer: "return=representation",
    body: changes
  });

  if (!updated?.length) {
    throw new Error("Account not found.");
  }

  await touchSession(session.id);

  await logActivity(
    session.id,
    "account_updated",
    body.actorLabel,
    updated[0].email,
    { changes }
  );

  return {
    success: true,
    account: updated[0]
  };
}

/* =========================================================
   DELETE ACCOUNT
   ========================================================= */

async function deleteAccount(session, body, member) {
  requireEditor(member);

  const accountId = String(body.accountId || "");

  if (!validateUUID(accountId)) {
    throw new Error("Invalid account ID.");
  }

  const removed = await db("accounts", {
    method: "DELETE",
    query:
      `id=eq.${accountId}` +
      `&session_id=eq.${session.id}&select=id,email`,
    prefer: "return=representation"
  });

  if (!removed?.length) {
    throw new Error("Account not found.");
  }

  await touchSession(session.id);

  await logActivity(
    session.id,
    "account_deleted",
    body.actorLabel,
    removed[0].email
  );

  return {
    success: true,
    deleted: removed[0]
  };
}

/* =========================================================
   ACTIVITY HISTORY
   ========================================================= */

async function getHistory(session, body) {
  const limit = Math.min(
    Math.max(Number(body.limit) || 50, 1),
    100
  );

  const history = await db("activity_logs", {
    query:
      `select=id,actor_label,action,account_email,details,created_at` +
      `&session_id=eq.${session.id}` +
      `&order=created_at.desc&limit=${limit}`
  });

  return {
    success: true,
    history: history || []
  };
}

/* =========================================================
   CLOSE SESSION
   ========================================================= */

async function closeSession(session, member, body) {
  requireOwner(member);

  await db("sessions", {
    method: "PATCH",
    query: `id=eq.${session.id}`,
    prefer: "return=minimal",
    body: {
      is_active: false,
      updated_at: new Date().toISOString()
    }
  });

  await logActivity(
    session.id,
    "session_closed",
    body.actorLabel || "Owner"
  );

  return {
    success: true,
    message: "Session closed."
  };
}

/* =========================================================
   MAIN API HANDLER
   ========================================================= */

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return send(res, 405, {
      success: false,
      error: "Method not allowed."
    });
  }

  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    console.error("Supabase configuration missing.");

    return send(res, 500, {
      success: false,
      error: "Server configuration missing."
    });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body)
      : req.body || {};

    const action = String(body.action || "");

    // CREATE
    if (action === "create") {
      const result = await createSession(body);
      return send(res, 201, result);
    }

    // JOIN
    if (action === "join") {
      const result = await joinSession(body);
      return send(res, 200, result);
    }

    // All remaining actions require membership.
    const { session, member } = await authenticate(
      body.code,
      body.accessToken
    );

    let result;

    switch (action) {
      case "get":
        result = await getAccounts(session);
        break;

      case "add":
        result = await addAccounts(session, body, member);
        break;

      case "update":
        result = await updateAccount(session, body, member);
        break;

      case "delete":
        result = await deleteAccount(session, body, member);
        break;

      case "history":
        result = await getHistory(session, body);
        break;

      case "close":
        result = await closeSession(session, member, body);
        break;

      default:
        return send(res, 400, {
          success: false,
          error: "Unknown action."
        });
    }

    return send(res, 200, result);

  } catch (error) {
    console.error("Shared sessions API:", error);

    let status = error.status || 400;

    if (
      error.message.includes("Invalid session") ||
      error.message.includes("access token") ||
      error.message.includes("Session not found") ||
      error.message.includes("closed session")
    ) {
      status = 401;
    }

    if (error.code === "23505") {
      status = 409;
    }

    if (error.code === "23503" || error.code === "23514") {
      status = 400;
    }

    return send(res, status, {
      success: false,
      error: error.code === "23505"
        ? "This account already exists in the session."
        : error.message || "Request failed."
    });
  }
}
