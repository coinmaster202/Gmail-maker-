
import { createHash, randomBytes } from "node:crypto";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const MAX_ACCOUNTS_PER_IMPORT = 500;

function send(res, status, data) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(data);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function normalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[\s-]/g, "");
}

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

  if (prefer) headers.Prefer = prefer;

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ""}`,
    {
      method,
      headers,
      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {})
    }
  );

  const text = await response.text();

  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const error = new Error(
      data?.message || "Database operation failed"
    );
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }

  return data;
}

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
      action,
      actor_label: actorLabel,
      account_email: accountEmail,
      details
    }
  });
}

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

/* ================= AUTHENTICATION ================= */

async function authenticate(code, token) {
  const normalizedCode = normalizeCode(code);

  if (!normalizedCode || !token) {
    throw new Error("Session code and access token required.");
  }

  const sessions = await db(
    "sessions",
    {
      query:
        `select=id,name,is_active,created_at,updated_at` +
        `&code_hash=eq.${hash(normalizedCode)}` +
        `&is_active=eq.true&limit=1`
    }
  );

  const session = sessions?.[0];

  if (!session) {
    throw new Error("Session not found or closed.");
  }

  const members = await db("session_members", {
    query:
      `select=id,role&session_id=eq.${session.id}` +
      `&member_token_hash=eq.${hash(token)}&limit=1`
  });

  const member = members?.[0];

  if (!member) {
    throw new Error("Invalid session access token.");
  }

  return { session, member };
}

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

function actorName(value) {
  return String(value || "User")
    .trim()
    .slice(0, 40) || "User";
}

/* ================= SESSION CREATION ================= */

async function createSession(body) {
  const name = String(body.name || "Shared Session").trim();

  if (name.length > 80) {
    throw new Error("Session name is too long.");
  }

  // Each session receives independent credentials.
  const sessionCode = randomToken(10).toUpperCase();
  const ownerToken = randomToken();

  const sessions = await db("sessions", {
    method: "POST",
    prefer: "return=representation",
    body: {
      name,
      code_hash: hash(sessionCode),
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
    // Avoid leaving an unusable session behind.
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

/* ================= JOIN SESSION ================= */

async function joinSession(body) {
  const code = normalizeCode(body.code);

  if (!code) throw new Error("Enter a session code.");

  const sessions = await db("sessions", {
    query:
      `select=id,name,created_at&code_hash=eq.${hash(code)}` +
      `&is_active=eq.true&limit=1`
  });

  const session = sessions?.[0];

  if (!session) {
    throw new Error("Invalid or closed session code.");
  }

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
      accessToken,
      role: "editor",
      createdAt: session.created_at
    }
  };
}

/* ================= GET ACCOUNTS ================= */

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

/* ================= ADD ACCOUNTS ================= */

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

    return {
      session_id: session.id,
      email,
      coins,
      status: String(item.status || "Unknown").slice(0, 40),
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
    actorName(body.actorLabel),
    null,
    { count: inserted.length }
  );

  return {
    success: true,
    added: inserted.length,
    accounts: inserted
  };
}

/* ================= UPDATE ACCOUNT ================= */

async function updateAccount(session, body, member) {
  requireEditor(member);

  const accountId = String(body.accountId || "");

  if (!/^[0-9a-f-]{36}$/i.test(accountId)) {
    throw new Error("Invalid account ID.");
  }

  const allowed = [
    "email",
    "coins",
    "status",
    "used",
    "sort_order"
  ];

  const changes = {};

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body.changes || {}, key)) {
      changes[key] = body.changes[key];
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

    if (!Number.isSafeInteger(changes.coins) || changes.coins < 0) {
      throw new Error("Invalid coin balance.");
    }
  }

  if (changes.used !== undefined &&
      typeof changes.used !== "boolean") {
    throw new Error("Used must be true or false.");
  }

  if (changes.status !== undefined) {
    changes.status = String(changes.status).slice(0, 40);
  }

  if (changes.sort_order !== undefined &&
      !Number.isSafeInteger(changes.sort_order)) {
    throw new Error("Invalid sort order.");
  }

  changes.updated_at = new Date().toISOString();

  const updated = await db("accounts", {
    method: "PATCH",
    query:
      `id=eq.${accountId}&session_id=eq.${session.id}`,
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
    actorName(body.actorLabel),
    updated[0].email,
    { changes }
  );

  return {
    success: true,
    account: updated[0]
  };
}

/* ================= DELETE ACCOUNT ================= */

async function deleteAccount(session, body, member) {
  requireEditor(member);

  const accountId = String(body.accountId || "");

  if (!/^[0-9a-f-]{36}$/i.test(accountId)) {
    throw new Error("Invalid account ID.");
  }

  const removed = await db("accounts", {
    method: "DELETE",
    query:
      `id=eq.${accountId}&session_id=eq.${session.id}` +
      `&select=id,email`,
    prefer: "return=representation"
  });

  if (!removed?.length) {
    throw new Error("Account not found.");
  }

  await touchSession(session.id);

  await logActivity(
    session.id,
    "account_deleted",
    actorName(body.actorLabel),
    removed[0].email
  );

  return {
    success: true,
    deleted: removed[0]
  };
}

/* ================= ACTIVITY HISTORY ================= */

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

/* ================= CLOSE SESSION ================= */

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
    actorName(body.actorLabel)
  );

  return { success: true, message: "Session closed." };
}

/* ================= MAIN API ================= */

export default async function handler(req, res) {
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
    console.error("Missing Supabase server configuration.");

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

    // These actions do not require an existing access token.
    if (action === "create") {
      const result = await createSession(body);
      return send(res, 201, result);
    }

    if (action === "join") {
      const result = await joinSession(body);
      return send(res, 200, result);
    }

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
    console.error("Shared session API:", error);

    const status =
      error.status ||
      (error.message.includes("Invalid session") ||
       error.message.includes("Session not found") ||
       error.message.includes("access token")
        ? 401
        : error.code === "23505"
          ? 409
          : 400);

    return send(res, status, {
      success: false,
      error: error.code === "23505"
        ? "This account already exists in the session."
        : error.message || "Request failed."
    });
  }
}
