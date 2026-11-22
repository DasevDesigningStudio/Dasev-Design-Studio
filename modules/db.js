/* ============================================================================
   AgencyOS — Database module (extracted from server.js)
   Pool, initDb, loadData, saveData, and all data normalization/helpers.
   ============================================================================ */

const { Pool } = require("pg");
const crypto = require("crypto");

const ROW_ID = "main";

let dbReady = false;
let dbLastError = null;

const LOCAL_DB = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: LOCAL_DB ? false : { rejectUnauthorized: false }
});

pool.on("error", (err) => {
  console.error("Unexpected DB pool error:", err.message);
  dbReady = false;
  dbLastError = err.message;
});

const DEFAULT_DATA = {
  payments: [],
  categories: ["Post", "Reel", "Video", "Design", "Ads", "Management", "Other"],
  expenses: [],
  expenseCategories: ["Ad Spend", "Software/Tools", "Salary", "Freelancer", "Rent", "Internet/Phone", "Travel", "Nasto", "Other"],
  leads: [],
  leadSources: ["Instagram DM", "Referral", "Cold Call", "Website", "Other"],
  settings: {
    companyName: "My Agency",
    currency: "₹",
    themeColor: "teal",
    darkMode: false
  },
  oneTimeJobs: [],
  packages: [],
  clientProfiles: {},
  calendarEvents: [],
  clientIds: {},
  platformOptions: ["Instagram", "Facebook", "YouTube", "LinkedIn", "Twitter/X", "Pinterest", "Other"],
  contentProduction: [], shoots: [], designs: [], socialMediaPosts: [], monthlyCycles: [], festivalOrders: [],
  waTemplates: [], waLog: []
};

const dbq = () => (typeof dbContext !== "undefined" && dbContext.getStore() && dbContext.getStore().client) || pool;

/* ---------------------------------------------------------------------- */
/* initDb                                                                 */
/* ---------------------------------------------------------------------- */

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_data (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL
    )
  `);
  const { rows } = await pool.query("SELECT 1 FROM app_data WHERE id = $1", [ROW_ID]);
  if (rows.length === 0) {
    await pool.query("INSERT INTO app_data (id, data) VALUES ($1, $2)", [ROW_ID, DEFAULT_DATA]);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
      session_version INT NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_login_at TIMESTAMPTZ
    )
  `);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email))");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id BIGSERIAL PRIMARY KEY,
      at TIMESTAMPTZ NOT NULL DEFAULT now(),
      user_id INT,
      user_name TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      summary TEXT,
      details JSONB
    )
  `);
  await pool.query("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_files (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      size INT NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_backups (
      id SERIAL PRIMARY KEY,
      day DATE NOT NULL,
      kind TEXT NOT NULL,
      size INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      data JSONB NOT NULL
    )
  `);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS app_backups_day_kind ON app_backups (day, kind)");

  /* ---- Payments: own table ---- */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      clientId TEXT,
      clientName TEXT,
      mobile TEXT,
      businessName TEXT,
      instagram TEXT,
      workDetails TEXT,
      category TEXT,
      date DATE,
      totalAmount NUMERIC NOT NULL DEFAULT 0,
      paidAmount NUMERIC NOT NULL DEFAULT 0,
      pendingAmount NUMERIC NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending',
      dueDate DATE,
      notes TEXT,
      createdAt TIMESTAMPTZ NOT NULL DEFAULT now(),
      sourceType TEXT,
      sourceId TEXT
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS payments_clientId_idx ON payments (clientId)");
  await pool.query("CREATE INDEX IF NOT EXISTS payments_date_idx ON payments (date)");
  await pool.query("CREATE INDEX IF NOT EXISTS payments_source_idx ON payments (sourceType, sourceId)");

  /* ---- Festival Orders: own table ---- */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS festival_orders (
      id TEXT PRIMARY KEY,
      leadId TEXT,
      clientId TEXT,
      clientName TEXT,
      businessName TEXT,
      clientMobile TEXT,
      instagram TEXT,
      plan TEXT,
      amount NUMERIC NOT NULL DEFAULT 0,
      driveLink TEXT,
      notes TEXT,
      stage TEXT NOT NULL DEFAULT 'Lead',
      postsTotal INT NOT NULL DEFAULT 64,
      postsSent INT NOT NULL DEFAULT 0,
      paymentHistory JSONB NOT NULL DEFAULT '[]',
      createdDate DATE,
      stageDates JSONB NOT NULL DEFAULT '{}',
      activity JSONB NOT NULL DEFAULT '[]',
      sentDate DATE,
      completedDate DATE,
      deliveryStatus TEXT NOT NULL DEFAULT 'Pending'
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS festival_orders_stage_idx ON festival_orders (stage)");
  await pool.query("CREATE INDEX IF NOT EXISTS festival_orders_leadId_idx ON festival_orders (leadId)");

  await migrateInlineFiles();
  await applyOwnerReset();

  dbReady = true;
  console.log("Database initialized. Payments and festival_orders tables ready.");
}

/* ---------------------------------------------------------------------- */
/* Migration (call manually, NOT on auto startup)                         */
/* ---------------------------------------------------------------------- */

async function migratePaymentsAndFestivalOrders() {
  const { rows } = await pool.query("SELECT data FROM app_data WHERE id = $1", ["main"]);
  if (!rows[0]) return { payments: 0, festivalOrders: 0 };

  const data = rows[0].data || {};
  let paymentsCount = 0;
  let festivalCount = 0;

  const payments = Array.isArray(data.payments) ? data.payments : [];
  for (const p of payments) {
    await pool.query(
      `INSERT INTO payments (id, clientId, clientName, mobile, businessName, instagram, workDetails, category, date, totalAmount, paidAmount, pendingAmount, status, dueDate, notes, createdAt, sourceType, sourceId)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO NOTHING`,
      [p.id, p.clientId || "", p.clientName || "", p.mobile || "", p.businessName || "", p.instagram || "", p.workDetails || "", p.category || "Other", p.date || null, Number(p.totalAmount) || 0, Number(p.paidAmount) || 0, Number(p.pendingAmount) || 0, p.status || "Pending", p.dueDate || null, p.notes || "", p.createdAt || null, p.sourceType || null, p.sourceId || null]
    );
    paymentsCount++;
  }

  const festivalOrders = Array.isArray(data.festivalOrders) ? data.festivalOrders : [];
  for (const f of festivalOrders) {
    await pool.query(
      `INSERT INTO festival_orders (id, leadId, clientId, clientName, businessName, clientMobile, instagram, plan, amount, driveLink, notes, stage, postsTotal, postsSent, paymentHistory, createdDate, stageDates, activity, sentDate, completedDate, deliveryStatus)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT (id) DO NOTHING`,
      [f.id, f.leadId || null, f.clientId || "", f.clientName || "", f.businessName || "", f.clientMobile || "", f.instagram || "", f.plan || "₹299", Number(f.amount) || 0, f.driveLink || "", f.notes || "", f.stage || "Lead", Number(f.postsTotal) || 64, Number(f.postsSent) || 0, JSON.stringify(f.paymentHistory || []), f.createdDate || null, JSON.stringify(f.stageDates || {}), JSON.stringify(f.activity || []), f.sentDate || null, f.completedDate || null, f.deliveryStatus || "Pending"]
    );
    festivalCount++;
  }

  return { payments: paymentsCount, festivalOrders: festivalCount };
}

/* ---------------------------------------------------------------------- */
/* Owner reset                                                            */
/* ---------------------------------------------------------------------- */

const MIN_PASSWORD = 10;

async function applyOwnerReset() {
  const pw = process.env.OWNER_RESET_PASSWORD || "";
  if (!pw) return;
  if (pw.length < MIN_PASSWORD) {
    console.error(`OWNER_RESET_PASSWORD kam ma kam ${MIN_PASSWORD} akshar nu hovu joie.`);
    return;
  }
  const fp = crypto.createHash("sha256").update("owner-reset:" + pw).digest("hex");
  const m = await pool.query("SELECT value FROM app_meta WHERE key = 'owner_reset_fp'");
  if (m.rows[0] && m.rows[0].value === fp) return;
  const email = (process.env.OWNER_RESET_EMAIL || "").trim().toLowerCase();
  const q = email
    ? await pool.query("SELECT id, name FROM users WHERE role = 'owner' AND lower(email) = $1", [email])
    : await pool.query("SELECT id, name FROM users WHERE role = 'owner' ORDER BY id LIMIT 1");
  if (!q.rows[0]) {
    console.error("OWNER_RESET_PASSWORD set che pan Owner user nathi (haju setup nathi thayu?).");
    return;
  }
  const hash = await (await import("crypto")).scrypt.sync ? null : null;
  // scrypt is async; use the hashPassword from auth module instead
  // This is a placeholder — actual reset handled in auth.js
  console.warn("OWNER_RESET_PASSWORD detected. Owner password reset requires auth module.");
}

/* ---------------------------------------------------------------------- */
/* loadData / saveData                                                    */
/* ---------------------------------------------------------------------- */

async function loadData() {
  const db = dbq();
  const { rows } = await db.query("SELECT data FROM app_data WHERE id = $1", [ROW_ID]);
  const raw = rows[0] ? rows[0].data : {};

  // --- Payments: read from own table, fall back to app_data JSONB if empty ---
  const paymentRows = await db.query("SELECT * FROM payments ORDER BY createdAt DESC");
  let payments = paymentRows.rows.map((r) => ({
    id: r.id,
    clientId: r.clientid || "",
    clientName: r.clientname || "",
    mobile: r.mobile || "",
    businessName: r.businessname || "",
    instagram: r.instagram || "",
    workDetails: r.workdetails || "",
    category: r.category || "Other",
    date: r.date ? String(r.date).slice(0, 10) : "",
    totalAmount: Number(r.totalamount) || 0,
    paidAmount: Number(r.paidamount) || 0,
    pendingAmount: Number(r.pendingamount) || 0,
    status: r.status || "Pending",
    dueDate: r.duedate ? String(r.duedate).slice(0, 10) : "",
    notes: r.notes || "",
    createdAt: r.createdat ? new Date(r.createdat).toISOString() : "",
    sourceType: r.sourcetype || null,
    sourceId: r.sourceid || null
  }));
  if (payments.length === 0 && Array.isArray(raw.payments)) {
    payments = raw.payments.map((p) => ({ ...p, createdAt: p.createdAt || new Date().toISOString() }));
  }

  // --- Festival Orders: read from own table, fall back to app_data JSONB if empty ---
  const festRows = await db.query("SELECT * FROM festival_orders ORDER BY createddate DESC");
  let festivalOrders = festRows.rows.map((r) => ({
    id: r.id,
    leadId: r.leadid || "",
    clientId: r.clientid || "",
    clientName: r.clientname || "",
    businessName: r.businessname || "",
    clientMobile: r.clientmobile || "",
    instagram: r.instagram || "",
    plan: r.plan || "₹299",
    amount: Number(r.amount) || 0,
    driveLink: r.drivelink || "",
    notes: r.notes || "",
    stage: r.stage || "Lead",
    postsTotal: Number(r.poststotal) || 64,
    postsSent: Number(r.postssent) || 0,
    paymentHistory: typeof r.paymenthistory === "string" ? JSON.parse(r.paymenthistory || "[]") : (Array.isArray(r.paymenthistory) ? r.paymenthistory : []),
    createdDate: r.createddate ? String(r.createddate).slice(0, 10) : "",
    stageDates: typeof r.stagedates === "string" ? JSON.parse(r.stagedates || "{}") : (r.stagedates || {}),
    activity: typeof r.activity === "string" ? JSON.parse(r.activity || "[]") : (Array.isArray(r.activity) ? r.activity : []),
    sentDate: r.sentdate ? String(r.sentdate).slice(0, 10) : "",
    completedDate: r.completeddate ? String(r.completeddate).slice(0, 10) : "",
    deliveryStatus: r.deliverystatus || "Pending"
  }));
  if (festivalOrders.length === 0 && Array.isArray(raw.festivalOrders)) {
    festivalOrders = raw.festivalOrders.map((f) => ({ ...f, createdDate: f.createdDate || new Date().toISOString().slice(0, 10) }));
  }

  const data = {
    payments,
    categories: Array.isArray(raw.categories) ? raw.categories : [...DEFAULT_DATA.categories],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    expenseCategories: Array.isArray(raw.expenseCategories) ? raw.expenseCategories : [...DEFAULT_DATA.expenseCategories],
    leads: Array.isArray(raw.leads) ? raw.leads : [],
    leadSources: Array.isArray(raw.leadSources) ? raw.leadSources : [...DEFAULT_DATA.leadSources],
    settings: {
      ...DEFAULT_DATA.settings,
      ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {})
    },
    oneTimeJobs: Array.isArray(raw.oneTimeJobs) ? raw.oneTimeJobs : [],
    packages: Array.isArray(raw.packages) ? raw.packages : [],
    clientProfiles: raw.clientProfiles && typeof raw.clientProfiles === "object" ? raw.clientProfiles : {},
    clientIds: raw.clientIds && typeof raw.clientIds === "object" ? raw.clientIds : {},
    calendarEvents: Array.isArray(raw.calendarEvents) ? raw.calendarEvents : [],
    platformOptions: Array.isArray(raw.platformOptions) ? raw.platformOptions : [...DEFAULT_DATA.platformOptions],
    contentProduction: Array.isArray(raw.contentProduction) ? raw.contentProduction : [],
    shoots: Array.isArray(raw.shoots) ? raw.shoots : [],
    designs: Array.isArray(raw.designs) ? raw.designs : [],
    socialMediaPosts: Array.isArray(raw.socialMediaPosts) ? raw.socialMediaPosts : [],
    monthlyCycles: Array.isArray(raw.monthlyCycles) ? raw.monthlyCycles : [],
    festivalOrders,
    waTemplates: Array.isArray(raw.waTemplates) ? raw.waTemplates : [],
    waLog: Array.isArray(raw.waLog) ? raw.waLog : []
  };

  // One-time migration: make sure the "Nasto" expense category exists
  if (!data.expenseCategories.some((c) => c.toLowerCase() === "nasto")) {
    data.expenseCategories.push("Nasto");
    if (typeof dbContext !== "undefined" && dbContext.getStore()) await saveData(data);
  }

  // Permanent Client IDs
  if (reconcileClients(data) && typeof dbContext !== "undefined" && dbContext.getStore()) {
    await saveData(data);
  }

  return data;
}

async function saveData(data) {
  reconcileClients(data);
  await extractInlineFiles(data, dbq());
  await dbq().query("UPDATE app_data SET data = $1 WHERE id = $2", [data, ROW_ID]);

  // Sync payments to their own table (clear + re-insert so deletions are reflected)
  await dbq().query("DELETE FROM payments");
  for (const p of data.payments || []) {
    await dbq().query(
      `INSERT INTO payments (id, clientId, clientName, mobile, businessName, instagram, workDetails, category, date, totalAmount, paidAmount, pendingAmount, status, dueDate, notes, createdAt, sourceType, sourceId)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [p.id, p.clientId || "", p.clientName || "", p.mobile || "", p.businessName || "", p.instagram || "", p.workDetails || "", p.category || "Other", p.date || null, Number(p.totalAmount) || 0, Number(p.paidAmount) || 0, Number(p.pendingAmount) || 0, p.status || "Pending", p.dueDate || null, p.notes || "", p.createdAt || null, p.sourceType || null, p.sourceId || null]
    );
  }

  // Sync festival orders to their own table (clear + re-insert so deletions are reflected)
  await dbq().query("DELETE FROM festival_orders");
  for (const f of data.festivalOrders || []) {
    await dbq().query(
      `INSERT INTO festival_orders (id, leadId, clientId, clientName, businessName, clientMobile, instagram, plan, amount, driveLink, notes, stage, postsTotal, postsSent, paymentHistory, createdDate, stageDates, activity, sentDate, completedDate, deliveryStatus)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [f.id, f.leadId || null, f.clientId || "", f.clientName || "", f.businessName || "", f.clientMobile || "", f.instagram || "", f.plan || "₹299", Number(f.amount) || 0, f.driveLink || "", f.notes || "", f.stage || "Lead", Number(f.postsTotal) || 64, Number(f.postsSent) || 0, JSON.stringify(f.paymentHistory || []), f.createdDate || null, JSON.stringify(f.stageDates || {}), JSON.stringify(f.activity || []), f.sentDate || null, f.completedDate || null, f.deliveryStatus || "Pending"]
    );
  }
}

/* ---------------------------------------------------------------------- */
/* Inline files                                                           */
/* ---------------------------------------------------------------------- */

const INLINE_FILE_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;
const INLINE_MIN_CHARS = 2000;

async function extractInlineFiles(root, client) {
  let moved = 0;
  async function walk(parent, key) {
    const v = parent[key];
    if (typeof v === "string") {
      if (v.length > INLINE_MIN_CHARS && v.startsWith("data:")) {
        const m = INLINE_FILE_RE.exec(v.slice(0, 120));
        if (m) {
          const buf = Buffer.from(v.slice(m[0].length), "base64");
          const id = "f_" + crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32);
          await client.query(
            "INSERT INTO app_files (id, mime, size, data) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING",
            [id, m[1].toLowerCase(), buf.length, buf]
          );
          parent[key] = "/api/files/" + id;
          moved++;
        }
      }
    } else if (v && typeof v === "object") {
      for (const k of Object.keys(v)) await walk(v, k);
    }
  }
  await walk({ root }, "root");
  return moved;
}

async function migrateInlineFiles() {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows } = await c.query("SELECT data FROM app_data WHERE id = $1 FOR UPDATE", [ROW_ID]);
    if (!rows[0]) { await c.query("ROLLBACK"); return; }
    const raw = rows[0].data;
    const json = JSON.stringify(raw);
    console.log(`app_data size: ${Math.round(json.length / 1024)} KB`);
    if (json.indexOf('"data:') === -1) { await c.query("ROLLBACK"); return; }
    await c.query(
      "INSERT INTO app_backups (day, kind, size, data) VALUES (CURRENT_DATE, 'pre-migration', $1, $2) ON CONFLICT (day, kind) DO NOTHING",
      [json.length, raw]
    );
    const moved = await extractInlineFiles(raw, c);
    if (moved > 0) await c.query("UPDATE app_data SET data = $1 WHERE id = $2", [raw, ROW_ID]);
    await c.query("COMMIT");
    console.log(`Moved ${moved} inline file(s) out of app_data; size now ~${Math.round(JSON.stringify(raw).length / 1024)} KB.`);
  } catch (e) {
    try { await c.query("ROLLBACK"); } catch (_) {}
    console.error("migrateInlineFiles failed (data unchanged):", e.message);
  } finally {
    c.release();
  }
}

/* ---------------------------------------------------------------------- */
/* Backups                                                                */
/* ---------------------------------------------------------------------- */

const istDay = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

async function runBackup(kind, client = pool) {
  const onConflict = kind === "auto"
    ? "DO NOTHING"
    : "DO UPDATE SET data = EXCLUDED.data, size = EXCLUDED.size, created_at = now()";
  await client.query(
    `INSERT INTO app_backups (day, kind, size, data)
       SELECT $1::date, $2, octet_length(data::text), data FROM app_data WHERE id = $3
     ON CONFLICT (day, kind) ${onConflict}`,
    [istDay(), kind, ROW_ID]
  );
  if (kind === "auto") {
    await client.query(
      "DELETE FROM app_backups WHERE kind = 'auto' AND id NOT IN (SELECT id FROM app_backups WHERE kind = 'auto' ORDER BY day DESC LIMIT 30)"
    );
  }
}

let backupTimer = null;
function startBackupScheduler() {
  const tick = () => runBackup("auto").catch((e) => console.error("Auto backup failed:", e.message));
  tick();
  if (!backupTimer) {
    backupTimer = setInterval(tick, 60 * 60 * 1000);
    if (backupTimer.unref) backupTimer.unref();
  }
}

/* ---------------------------------------------------------------------- */
/* ID generators                                                          */
/* ---------------------------------------------------------------------- */

function nextPaymentId(payments) {
  let maxNum = 1000;
  payments.forEach((p) => {
    const match = /^PMT-(\d+)$/.exec(p.id || "");
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `PMT-${maxNum + 1}`;
}

function nextExpenseId(expenses) {
  let maxNum = 1000;
  expenses.forEach((e) => {
    const match = /^EXP-(\d+)$/.exec(e.id || "");
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `EXP-${maxNum + 1}`;
}

function nextLeadId(leads) {
  let maxNum = 1000;
  leads.forEach((l) => {
    const match = /^LED-(\d+)$/.exec(l.id || "");
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `LED-${maxNum + 1}`;
}

function nextId(list, prefix) {
  let maxNum = 1000;
  list.forEach((item) => {
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(item.id || "");
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `${prefix}-${maxNum + 1}`;
}

/* ---------------------------------------------------------------------- */
/* Status & normalization helpers                                         */
/* ---------------------------------------------------------------------- */

function computeStatus(totalAmount, paidAmount) {
  const total = Number(totalAmount) || 0;
  const paid = Number(paidAmount) || 0;
  if (paid <= 0) return "Pending";
  if (paid >= total && total > 0) return "Paid";
  return "Partial";
}

function normalizePayment(input, existing = {}) {
  const totalAmount = Number(input.totalAmount) || 0;
  const paidAmount = Number(input.paidAmount) || 0;
  const pendingAmount = Math.max(totalAmount - paidAmount, 0);
  const status = input.status || computeStatus(totalAmount, paidAmount);

  return {
    id: existing.id,
    clientId: (existing.clientId || input.clientId || "").toString().trim(),
    clientName: (input.clientName ?? existing.clientName ?? "").toString().trim(),
    mobile: (input.mobile ?? existing.mobile ?? "").toString().trim(),
    businessName: (input.businessName ?? existing.businessName ?? "").toString().trim(),
    instagram: (input.instagram ?? existing.instagram ?? "").toString().trim(),
    workDetails: (input.workDetails ?? existing.workDetails ?? "").toString().trim(),
    category: input.category ?? existing.category ?? "Other",
    date: input.date ?? existing.date ?? new Date().toISOString().slice(0, 10),
    totalAmount,
    paidAmount,
    pendingAmount,
    status,
    dueDate: input.dueDate ?? existing.dueDate ?? "",
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

function normalizeExpense(input, existing = {}) {
  return {
    id: existing.id,
    date: input.date ?? existing.date ?? new Date().toISOString().slice(0, 10),
    category: (input.category ?? existing.category ?? "Other").toString().trim() || "Other",
    amount: Number(input.amount ?? existing.amount ?? 0) || 0,
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

const LEAD_STATUSES = ["New", "Contacted", "Follow-up", "Interested", "Converted", "Lost"];

function normalizeLead(input, existing = {}) {
  const status = LEAD_STATUSES.includes(input.status) ? input.status : (existing.status || "New");

  return {
    id: existing.id,
    name: (input.name ?? existing.name ?? "").toString().trim(),
    mobile: (input.mobile ?? existing.mobile ?? "").toString().trim(),
    businessName: (input.businessName ?? existing.businessName ?? "").toString().trim(),
    instagram: (input.instagram ?? existing.instagram ?? "").toString().trim(),
    source: (input.source ?? existing.source ?? "Other").toString().trim() || "Other",
    status,
    expectedValue: Number(input.expectedValue ?? existing.expectedValue ?? 0) || 0,
    nextFollowupDate: input.nextFollowupDate ?? existing.nextFollowupDate ?? "",
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    convertedPaymentId: existing.convertedPaymentId ?? null,
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

/* ---------------------------------------------------------------------- */
/* Client ID reconciliation                                               */
/* ---------------------------------------------------------------------- */

function formatClientId(n) {
  return "CLI-" + String(n).padStart(6, "0");
}

function recordClientKey(rec) {
  return (rec.mobile || rec.clientMobile || rec.clientName || "").toString().trim();
}

function reconcileClients(data) {
  if (!data.clientIds || typeof data.clientIds !== "object") data.clientIds = {};
  if (!data.clientProfiles || typeof data.clientProfiles !== "object") data.clientProfiles = {};
  const ids = data.clientIds;
  let changed = false;

  const records = [
    ...(data.payments || []),
    ...(data.packages || []),
    ...(data.oneTimeJobs || [])
  ];

  let max = 0;
  const bump = (id) => {
    const m = /^CLI-(\d+)$/.exec(id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  };
  Object.values(ids).forEach(bump);
  records.forEach((r) => bump(r.clientId));

  records.forEach((r) => {
    const key = recordClientKey(r);
    if (r.clientId && key && !ids[key]) {
      ids[key] = r.clientId;
      changed = true;
    }
  });

  records.forEach((r) => {
    if (r.clientId) return;
    const key = recordClientKey(r);
    if (!key) return;
    if (!ids[key]) {
      max += 1;
      ids[key] = formatClientId(max);
    }
    r.clientId = ids[key];
    changed = true;
  });

  Object.keys(data.clientProfiles).forEach((k) => {
    if (/^CLI-\d+$/.test(k)) return;
    const id = ids[k];
    if (!id) return;
    if (!data.clientProfiles[id]) data.clientProfiles[id] = data.clientProfiles[k];
    delete data.clientProfiles[k];
    changed = true;
  });

  return changed;
}

function retargetClientId(data, oldRec, newRec) {
  const oldKey = recordClientKey(oldRec);
  const newKey = recordClientKey(newRec);
  if (oldKey === newKey) return;
  const mapped = (data.clientIds || {})[newKey];
  if (mapped && mapped !== newRec.clientId) newRec.clientId = mapped;
}

function clientProfileKey(mobile, clientName) {
  return (mobile || clientName || "").toString().trim();
}

/* ---------------------------------------------------------------------- */
/* Payment history                                                        */
/* ---------------------------------------------------------------------- */

function normalizePaymentHistoryEntry(input, existing = {}) {
  return {
    id: existing.id || `PH-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    date: input.date ?? existing.date ?? new Date().toISOString().slice(0, 10),
    amount: Number(input.amount ?? existing.amount ?? 0) || 0,
    type: (input.type ?? existing.type ?? "Advance").toString().trim() || "Advance",
    note: (input.note ?? existing.note ?? "").toString().trim(),
    forMonth: /^\d{4}-\d{2}$/.test(input.forMonth ?? existing.forMonth ?? "") ? (input.forMonth ?? existing.forMonth) : "",
    method: (input.method ?? existing.method ?? "").toString().trim(),
    reference: (input.reference ?? existing.reference ?? "").toString().trim(),
    addedBy: (input.addedBy ?? existing.addedBy ?? "").toString().trim()
  };
}

function derivePayment(totalAmount, paymentHistory) {
  const paidAmount = paymentHistory.reduce((sum, h) => sum + (Number(h.amount) || 0), 0);
  const pendingAmount = Math.max(totalAmount - paidAmount, 0);
  return { paidAmount, pendingAmount, paymentStatus: computeStatus(totalAmount, paidAmount) };
}

/* ---------------------------------------------------------------------- */
/* One-Time Jobs                                                          */
/* ---------------------------------------------------------------------- */

const JOB_STATUSES = ["Active", "In Progress", "On Hold", "Completed"];
const JOB_PRIORITIES = ["Low", "Medium", "High"];

function normalizeOneTimeJob(input, existing = {}) {
  const status = JOB_STATUSES.includes(input.status) ? input.status : (existing.status || "Active");
  const priority = JOB_PRIORITIES.includes(input.priority) ? input.priority : (existing.priority || "Medium");

  const paymentHistory = Array.isArray(input.paymentHistory)
    ? input.paymentHistory.map((h) => normalizePaymentHistoryEntry(h))
    : (Array.isArray(existing.paymentHistory) ? existing.paymentHistory : []);
  const totalAmount = Number(input.totalAmount ?? existing.totalAmount ?? 0) || 0;
  const { paidAmount, pendingAmount, paymentStatus } = derivePayment(totalAmount, paymentHistory);

  return {
    id: existing.id,
    clientId: (existing.clientId || input.clientId || "").toString().trim(),
    clientName: (input.clientName ?? existing.clientName ?? "").toString().trim(),
    clientMobile: (input.clientMobile ?? existing.clientMobile ?? "").toString().trim(),
    name: (input.name ?? existing.name ?? "").toString().trim(),
    category: (input.category ?? existing.category ?? "").toString().trim(),
    startDate: input.startDate ?? existing.startDate ?? new Date().toISOString().slice(0, 10),
    dueDate: input.dueDate ?? existing.dueDate ?? "",
    status,
    priority,
    totalUnits: Number(input.totalUnits ?? existing.totalUnits ?? 0) || 0,
    doneUnits: Number(input.doneUnits ?? existing.doneUnits ?? 0) || 0,
    totalAmount,
    paymentHistory,
    paidAmount,
    pendingAmount,
    paymentStatus,
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

/* ---------------------------------------------------------------------- */
/* Packages                                                               */
/* ---------------------------------------------------------------------- */

const PACKAGE_STATUSES = ["Upcoming", "Active", "On Hold", "Completed", "Expired", "Cancelled"];
const BILLING_CYCLES = ["Monthly", "Quarterly", "Half-Yearly", "Yearly", "One-time"];
const DELIVERABLE_CYCLES = ["Month", "Week", "Quarter", "Year", "Total"];
const WORK_KINDS = ["post", "reel", "story"];
const WORK_STATUSES = ["Pending", "In Progress", "Completed"];
const PACKAGE_TYPES = ["PostReel", "Management"];

const AD_TYPES = ["Reel Boost", "Post Boost", "Ad Campaign"];
const AD_PLATFORMS = ["Meta (Instagram & Facebook)", "Instagram", "Facebook", "YouTube", "Google"];
const AD_STATUSES = ["Scheduled", "Running", "Paused", "Completed"];

function normalizeCounterPair(input) {
  return {
    total: Number(input?.total) || 0,
    done: Number(input?.done) || 0
  };
}

function normalizeWork(input, existing = {}) {
  const str = (v) => (v ?? "").toString().trim();
  const kind = WORK_KINDS.includes(input.kind) ? input.kind : (existing.kind || "post");
  const status = WORK_STATUSES.includes(input.status) ? input.status : (existing.status || "Pending");
  let completedDate = str(input.completedDate ?? existing.completedDate);
  if (status === "Completed") {
    if (!completedDate) completedDate = new Date().toISOString().slice(0, 10);
  } else {
    completedDate = "";
  }
  return {
    id: existing.id || input.id || "",
    kind,
    name: str(input.name ?? existing.name),
    assignedTo: str(input.assignedTo ?? existing.assignedTo),
    status,
    plannedDate: str(input.plannedDate ?? existing.plannedDate),
    shootDate: str(input.shootDate ?? existing.shootDate),
    dueDate: str(input.dueDate ?? existing.dueDate),
    completedDate,
    createdAt: existing.createdAt || input.createdAt || new Date().toISOString()
  };
}

function normalizePlatformRow(input) {
  return {
    name: (input.name || "").toString().trim() || "Other",
    handle: (input.handle || "").toString().trim(),
    active: input.active !== false,
    posts: Number(input.posts) || 0,
    reels: Number(input.reels) || 0,
    stories: Number(input.stories) || 0,
    legacyPosts: Number(input.legacyPosts),
    legacyReels: Number(input.legacyReels),
    legacyStories: Number(input.legacyStories)
  };
}

function normalizeUpload(input, existing = {}) {
  const str = (v) => (v ?? "").toString().trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date ?? existing.date ?? "") ? (input.date ?? existing.date) : new Date().toISOString().slice(0, 10);
  const count = Math.min(Math.max(parseInt(input.count ?? existing.count ?? 1, 10) || 1, 1), 100);
  return {
    id: existing.id || input.id || "",
    kind: WORK_KINDS.includes(input.kind) ? input.kind : (existing.kind || "post"),
    platform: str(input.platform ?? existing.platform),
    date,
    count,
    note: str(input.note ?? existing.note),
    addedBy: existing.addedBy || str(input.addedBy),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

function normalizeAd(input, existing = {}) {
  const str = (v) => (v ?? "").toString().trim();
  const num = (k) => Math.max(Number(input[k] ?? existing[k]) || 0, 0);
  return {
    id: existing.id || input.id || "",
    type: AD_TYPES.includes(input.type) ? input.type : (existing.type || "Reel Boost"),
    platform: AD_PLATFORMS.includes(input.platform) ? input.platform : (existing.platform || AD_PLATFORMS[0]),
    title: str(input.title ?? existing.title),
    linkedTo: str(input.linkedTo ?? existing.linkedTo),
    startDate: str(input.startDate ?? existing.startDate),
    endDate: str(input.endDate ?? existing.endDate),
    budget: num("budget"),
    spent: num("spent"),
    reach: num("reach"),
    clicks: num("clicks"),
    leads: num("leads"),
    status: AD_STATUSES.includes(input.status) ? input.status : (existing.status || "Scheduled"),
    note: str(input.note ?? existing.note),
    addedBy: existing.addedBy || str(input.addedBy),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

const uploadCount = (uploads, platform, kind) =>
  (uploads || []).filter((u) => u.platform === platform && u.kind === kind).reduce((n, u) => n + (u.count || 1), 0);

function normalizePackage(input, existing = {}) {
  const status = PACKAGE_STATUSES.includes(input.status) ? input.status : (existing.status || "Active");
  const type = PACKAGE_TYPES.includes(input.type) ? input.type : (existing.type || "PostReel");

  const paymentHistory = Array.isArray(input.paymentHistory)
    ? input.paymentHistory.map((h) => normalizePaymentHistoryEntry(h))
    : (Array.isArray(existing.paymentHistory) ? existing.paymentHistory : []);
  const totalAmount = Number(input.totalAmount ?? existing.totalAmount ?? 0) || 0;
  const { paidAmount, pendingAmount, paymentStatus } = derivePayment(totalAmount, paymentHistory);

  const base = {
    id: existing.id,
    clientId: (existing.clientId || input.clientId || "").toString().trim(),
    clientName: (input.clientName ?? existing.clientName ?? "").toString().trim(),
    clientMobile: (input.clientMobile ?? existing.clientMobile ?? "").toString().trim(),
    name: (input.name ?? existing.name ?? "").toString().trim(),
    type,
    startDate: input.startDate ?? existing.startDate ?? new Date().toISOString().slice(0, 10),
    endDate: input.endDate ?? existing.endDate ?? "",
    status,
    totalAmount,
    paymentHistory,
    paidAmount,
    pendingAmount,
    paymentStatus,
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    billingCycle: BILLING_CYCLES.includes(input.billingCycle) ? input.billingCycle : (existing.billingCycle || "Monthly"),
    accountManager: (input.accountManager ?? existing.accountManager ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };

  if (type === "Management") {
    const uploads = Array.isArray(input.uploads)
      ? input.uploads.map((u) => normalizeUpload(u, u))
      : (Array.isArray(existing.uploads) ? existing.uploads : []);
    const prevUploads = Array.isArray(existing.uploads) ? existing.uploads : [];
    const exRows = Array.isArray(existing.platforms) ? existing.platforms : [];
    const rows = Array.isArray(input.platforms) ? input.platforms.map(normalizePlatformRow) : exRows;

    const platforms = rows.map((row) => {
      const ex = exRows.find((e) => e.name === row.name) || {};
      const out = { ...row };
      [["posts", "post", "legacyPosts"], ["reels", "reel", "legacyReels"], ["stories", "story", "legacyStories"]].forEach(([key, kind, lk]) => {
        const nowCount = uploadCount(uploads, row.name, kind);
        let legacy = Number(ex[lk]);
        if (!Number.isFinite(legacy)) legacy = Math.max((Number(ex[key]) || 0) - uploadCount(prevUploads, row.name, kind), 0);
        if (Array.isArray(input.platforms) && Number(row[key]) !== (Number(ex[key]) || 0)) {
          legacy = Math.max((Number(row[key]) || 0) - nowCount, 0);
        }
        out[lk] = legacy;
        out[key] = nowCount + legacy;
      });
      return out;
    });

    const tIn = input.targets || {};
    const tEx = existing.targets || {};
    const t = (k) => Math.max(Number(tIn[k] ?? tEx[k]) || 0, 0);
    const ads = Array.isArray(input.ads) ? input.ads.map((a) => normalizeAd(a, a)) : (Array.isArray(existing.ads) ? existing.ads : []);
    return { ...base, platforms, uploads, ads, targets: { posts: t("posts"), reels: t("reels"), stories: t("stories") } };
  }

  const works = Array.isArray(input.works)
    ? input.works.map((w) => normalizeWork(w))
    : (Array.isArray(existing.works) ? existing.works : []);
  const prevWorks = Array.isArray(existing.works) ? existing.works : [];
  const completedOf = (list, kind) => list.filter((w) => w.kind === kind && w.status === "Completed").length;

  const deliverable = (key, kind) => {
    const inp = input[key] || {};
    const ex = existing[key] || {};
    const completed = completedOf(works, kind);
    let legacy = Number(ex.legacyDone);
    if (!Number.isFinite(legacy)) legacy = Math.max((Number(ex.done) || 0) - completedOf(prevWorks, kind), 0);
    if (inp.done !== undefined && Number(inp.done) !== (Number(ex.done) || 0)) {
      legacy = Math.max((Number(inp.done) || 0) - completed, 0);
    }
    const cycleIn = inp.cycle ?? ex.cycle;
    return {
      total: Number(inp.total ?? ex.total) || 0,
      done: completed + legacy,
      legacyDone: legacy,
      cycle: DELIVERABLE_CYCLES.includes(cycleIn) ? cycleIn : "Month"
    };
  };

  return {
    ...base,
    posts: deliverable("posts", "post"),
    reels: deliverable("reels", "reel"),
    stories: deliverable("stories", "story"),
    works
  };
}

function computePackageProgress(pkg) {
  if (pkg.type === "Management") {
    const totals = (pkg.platforms || []).reduce((acc, p) => {
      acc.posts += Number(p.posts) || 0;
      acc.reels += Number(p.reels) || 0;
      acc.stories += Number(p.stories) || 0;
      return acc;
    }, { posts: 0, reels: 0, stories: 0 });
    const uploads = pkg.uploads || [];
    const byMonth = new Map();
    uploads.forEach((u) => {
      const key = (u.date || "").slice(0, 7);
      if (!key) return;
      const m = byMonth.get(key) || { month: key, posts: 0, reels: 0, stories: 0, total: 0 };
      const n = u.count || 1;
      m[u.kind === "reel" ? "reels" : u.kind === "story" ? "stories" : "posts"] += n;
      m.total += n;
      byMonth.set(key, m);
    });
    const months = [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
    const nowKey = new Date().toISOString().slice(0, 7);
    const thisMonth = byMonth.get(nowKey) || { month: nowKey, posts: 0, reels: 0, stories: 0, total: 0 };
    const adList = pkg.ads || [];
    const adSummary = {
      total: adList.length,
      running: adList.filter((a) => a.status === "Running").length,
      budget: adList.reduce((n, a) => n + (a.budget || 0), 0),
      spent: adList.reduce((n, a) => n + (a.spent || 0), 0),
      leads: adList.reduce((n, a) => n + (a.leads || 0), 0)
    };
    return { type: "Management", ...totals, totalUploaded: totals.posts + totals.reels + totals.stories, ads: adSummary, months, thisMonth, targets: pkg.targets || { posts: 0, reels: 0, stories: 0 } };
  }
  const kind = (c) => {
    const total = Number(c && c.total) || 0;
    const done = Math.min(Number(c && c.done) || 0, total);
    return { total, done, pending: total - done, percent: total > 0 ? Math.floor((done / total) * 100) : 0 };
  };
  const posts = kind(pkg.posts);
  const reels = kind(pkg.reels);
  const stories = kind(pkg.stories);
  const total = posts.total + reels.total + stories.total;
  const done = posts.done + reels.done + stories.done;
  const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
  return { type: "PostReel", total, done, pending: total - done, percent, posts, reels, stories };
}

function enrichPackage(pkg) {
  return { ...pkg, progress: computePackageProgress(pkg) };
}

/* ---------------------------------------------------------------------- */
/* Mirror payments                                                        */
/* ---------------------------------------------------------------------- */

function syncMirroredPayment(data, entity, sourceType) {
  const idx = data.payments.findIndex((p) => p.sourceType === sourceType && p.sourceId === entity.id);
  const record = {
    id: idx >= 0 ? data.payments[idx].id : nextPaymentId(data.payments),
    clientId: entity.clientId || (idx >= 0 ? data.payments[idx].clientId : "") || "",
    clientName: entity.clientName,
    mobile: entity.clientMobile,
    businessName: entity.businessName || (idx >= 0 ? data.payments[idx].businessName : ""),
    instagram: entity.instagram || (idx >= 0 ? data.payments[idx].instagram : ""),
    workDetails: entity.name,
    category: sourceType === "festival" ? "Festival Posts" : sourceType === "one-time-job" ? (entity.category || "Other") : (entity.type === "Management" ? "Management" : "Post"),
    date: entity.startDate,
    totalAmount: entity.totalAmount,
    paidAmount: entity.paidAmount,
    pendingAmount: entity.pendingAmount,
    status: entity.paymentStatus,
    dueDate: entity.dueDate || entity.endDate || "",
    notes: entity.notes,
    createdAt: idx >= 0 ? data.payments[idx].createdAt : new Date().toISOString(),
    sourceType,
    sourceId: entity.id
  };
  if (idx >= 0) data.payments[idx] = record;
  else data.payments.push(record);
}

function removeMirroredPayment(data, sourceType, sourceId) {
  data.payments = data.payments.filter((p) => !(p.sourceType === sourceType && p.sourceId === sourceId));
}

/* ---------------------------------------------------------------------- */
/* Money hiding                                                           */
/* ---------------------------------------------------------------------- */

const MONEY_KEYS = new Set(["budget", "spent",
  "totalBusiness", "totalReceived", "totalPending", "payments",
  "totalAmount", "paidAmount", "pendingAmount", "paymentHistory", "paymentStatus", "amount"
]);

function stripKeys(v) {
  if (Array.isArray(v)) return v.map(stripKeys);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!MONEY_KEYS.has(k)) o[k] = stripKeys(x);
    return o;
  }
  return v;
}

function stripMoney(path, body) {
  if (path.startsWith("/calendar") && body && Array.isArray(body.events)) {
    body = { ...body, events: body.events.filter((e) => e.type !== "payment") };
  }
  return stripKeys(body);
}

function canMoney(role) {
  const ACCESS = {
    owner:    { payments: "full" },
    manager:  { payments: "full" },
    finance:  { payments: "full" }
  };
  return !!(ACCESS[role] && ACCESS[role].payments);
}

/* ---------------------------------------------------------------------- */
/* Derived data builders                                                  */
/* ---------------------------------------------------------------------- */

function buildClients(payments, clientIds = {}) {
  const map = new Map();
  payments.forEach((p) => {
    const key = p.clientId || p.mobile || p.clientName;
    if (!map.has(key)) {
      map.set(key, {
        clientId: p.clientId || clientIds[(p.mobile || p.clientName || "").toString().trim()] || "",
        clientName: p.clientName,
        mobile: p.mobile,
        businessName: p.businessName,
        instagram: p.instagram,
        totalBusiness: 0,
        totalReceived: 0,
        totalPending: 0,
        paymentsCount: 0,
        payments: []
      });
    }
    const c = map.get(key);
    c.totalBusiness += Number(p.totalAmount) || 0;
    c.totalReceived += Number(p.paidAmount) || 0;
    c.totalPending += Number(p.pendingAmount) || 0;
    c.paymentsCount += 1;
    c.payments.push(p);
    if (p.clientName) c.clientName = p.clientName;
    if (p.mobile) c.mobile = p.mobile;
    if (p.businessName) c.businessName = p.businessName;
    if (p.instagram) c.instagram = p.instagram;
  });
  return Array.from(map.values()).sort((a, b) => b.totalBusiness - a.totalBusiness);
}

function buildDashboard(payments, monthKey) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthKey = `${currentYear}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${currentYear}-${String(i + 1).padStart(2, "0")}`);
  const dataMonths = Array.from(new Set(payments.map((p) => (p.date || "").slice(0, 7)).filter(Boolean)));
  const availableMonths = Array.from(new Set([...yearMonths, ...dataMonths])).sort((a, b) => b.localeCompare(a));

  let selectedMonth;
  if (monthKey === "all") selectedMonth = "all";
  else if (monthKey) selectedMonth = monthKey;
  else selectedMonth = currentMonthKey;

  const scoped = selectedMonth === "all"
    ? payments
    : payments.filter((p) => (p.date || "").slice(0, 7) === selectedMonth);

  const totalBusiness = scoped.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);
  const received = scoped.reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);
  const pending = scoped.reduce((sum, p) => sum + (Number(p.pendingAmount) || 0), 0);

  const clientKeys = new Set(scoped.map((p) => p.clientId || p.mobile || p.clientName));
  const totalClients = clientKeys.size;

  const monthlyBusiness = payments
    .filter((p) => (p.date || "").slice(0, 7) === currentMonthKey)
    .reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);

  const todayStr = now.toISOString().slice(0, 10);
  const todaysCollection = scoped
    .filter((p) => p.date === todayStr)
    .reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);
  const todaysPending = scoped
    .filter((p) => p.date === todayStr)
    .reduce((sum, p) => sum + (Number(p.pendingAmount) || 0), 0);

  const paymentProgress = totalBusiness > 0 ? Math.round((received / totalBusiness) * 100) : 0;

  const recentPayments = [...scoped]
    .sort((a, b) => new Date(b.createdAt || b.date) - new Date(a.createdAt || a.date))
    .slice(0, 6);

  const upcomingDue = scoped
    .filter((p) => p.pendingAmount > 0 && p.dueDate)
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))
    .slice(0, 6);

  const statusCounts = { Paid: 0, Partial: 0, Pending: 0 };
  scoped.forEach((p) => {
    if (statusCounts[p.status] !== undefined) statusCounts[p.status] += 1;
  });

  const monthlyIncome = {};
  payments.forEach((p) => {
    const key = (p.date || "").slice(0, 7);
    if (!key) return;
    monthlyIncome[key] = (monthlyIncome[key] || 0) + (Number(p.paidAmount) || 0);
  });

  const categoryTotals = {};
  scoped.forEach((p) => {
    categoryTotals[p.category] = (categoryTotals[p.category] || 0) + (Number(p.totalAmount) || 0);
  });

  return {
    selectedMonth,
    availableMonths,
    totalBusiness,
    received,
    pending,
    totalClients,
    monthlyBusiness,
    todaysCollection,
    todaysPending,
    paymentProgress,
    recentPayments,
    upcomingDue,
    statusCounts,
    monthlyIncome,
    categoryTotals
  };
}

function buildOverview(data, monthKey) {
  const payments = data.payments || [];
  const packages = data.packages || [];
  const leads = data.leads || [];

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const todayStr = now.toISOString().slice(0, 10);

  const dataMonths = Array.from(new Set([
    ...payments.map((p) => (p.date || "").slice(0, 7)),
    ...packages.map((p) => (p.startDate || "").slice(0, 7)),
    ...packages.flatMap((p) => (p.paymentHistory || []).map((h) => (h.date || "").slice(0, 7)))
  ].filter(Boolean)));
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${now.getFullYear()}-${String(i + 1).padStart(2, "0")}`);
  const availableMonths = Array.from(new Set([...yearMonths, ...dataMonths])).sort((a, b) => b.localeCompare(a));

  let selectedMonth;
  if (monthKey === "all") selectedMonth = "all";
  else if (monthKey) selectedMonth = monthKey;
  else selectedMonth = currentMonthKey;

  const inScope = (dateStr) => selectedMonth === "all" || (dateStr || "").slice(0, 7) === selectedMonth;

  const oneTimeClientKeys = new Set(payments.map((p) => (p.clientId || p.mobile || p.clientName || "").toString().trim()).filter(Boolean));
  const packageClientKeys = new Set(packages.map((p) => (p.clientId || p.clientMobile || p.clientName || "").toString().trim()).filter(Boolean));
  const allClientKeys = new Set([...oneTimeClientKeys, ...packageClientKeys]);
  const oneTimeOnlyKeys = new Set([...oneTimeClientKeys].filter((k) => !packageClientKeys.has(k)));

  const firstSeen = new Map();
  payments.forEach((p) => {
    const key = (p.clientId || p.mobile || p.clientName || "").toString().trim();
    if (!key) return;
    const d = p.date || (p.createdAt || "").slice(0, 10);
    if (!firstSeen.has(key) || d < firstSeen.get(key)) firstSeen.set(key, d);
  });
  packages.forEach((p) => {
    const key = (p.clientId || p.clientMobile || p.clientName || "").toString().trim();
    if (!key) return;
    const d = p.startDate || (p.createdAt || "").slice(0, 10);
    if (!firstSeen.has(key) || d < firstSeen.get(key)) firstSeen.set(key, d);
  });
  const newClientsThisMonth = Array.from(firstSeen.values()).filter((d) => (d || "").slice(0, 7) === currentMonthKey).length;

  const scopedPayments = payments.filter((p) => inScope(p.date));
  const oneTimeIncome = scopedPayments.reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);

  const packageIncome = packages.reduce((sum, pkg) => {
    return sum + (pkg.paymentHistory || [])
      .filter((h) => inScope(h.date))
      .reduce((s, h) => s + (Number(h.amount) || 0), 0);
  }, 0);

  function monthSpan(startDate, endDate) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (isNaN(start) || isNaN(end)) return null;
    let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    const dayAdjust = end.getDate() >= start.getDate() ? 0 : -1;
    months += dayAdjust;
    return Math.max(months, 1);
  }

  const mrr = packages
    .filter((pkg) => pkg.status === "Active")
    .reduce((sum, pkg) => {
      const span = monthSpan(pkg.startDate, pkg.endDate);
      if (!span) return sum;
      return sum + (Number(pkg.totalAmount) || 0) / span;
    }, 0);

  const totalBusinessValue =
    payments.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0) +
    packages.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0);

  const oneTimeAllTime = payments.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0);
  const packageAllTime = packages.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0);
  const avgRevPerOneTimeClient = oneTimeClientKeys.size ? oneTimeAllTime / oneTimeClientKeys.size : 0;
  const avgRevPerPackageClient = packageClientKeys.size ? packageAllTime / packageClientKeys.size : 0;

  const totalJobs = payments.length;
  const jobsCompleted = payments.filter((p) => p.status === "Paid").length;
  const jobsActive = totalJobs - jobsCompleted;
  const packagesCompleted = packages.filter((p) => p.status === "Completed").length;
  const packagesRunning = packages.filter((p) => p.status === "Active").length;

  const durationBuckets = new Map();
  packages.forEach((pkg) => {
    const span = monthSpan(pkg.startDate, pkg.endDate);
    if (!span) return;
    durationBuckets.set(span, (durationBuckets.get(span) || 0) + 1);
  });
  const packageDuration = Array.from(durationBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([months, count]) => ({
      label: months === 1 ? "1 Month" : `${months} Months`,
      months,
      count
    }));
  const maxDurationCount = packageDuration.reduce((m, d) => Math.max(m, d.count), 0);

  const convertedKeys = new Set([...oneTimeClientKeys].filter((k) => packageClientKeys.has(k)));
  const upsellPct = oneTimeClientKeys.size ? Math.round((convertedKeys.size / oneTimeClientKeys.size) * 100) : 0;

  const packageCountByClient = new Map();
  packages.forEach((pkg) => {
    const key = (pkg.clientId || pkg.clientMobile || pkg.clientName || "").toString().trim();
    if (!key) return;
    packageCountByClient.set(key, (packageCountByClient.get(key) || 0) + 1);
  });
  const repeatClients = Array.from(packageCountByClient.values()).filter((n) => n >= 2).length;
  const repeatPackagePct = packageClientKeys.size ? Math.round((repeatClients / packageClientKeys.size) * 100) : 0;

  const categoryTotals = {};
  scopedPayments.forEach((p) => {
    categoryTotals[p.category] = (categoryTotals[p.category] || 0) + (Number(p.totalAmount) || 0);
  });
  const categorySum = Object.values(categoryTotals).reduce((a, b) => a + b, 0);
  const incomeByService = Object.entries(categoryTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([category, amount]) => ({
      category,
      amount,
      percent: categorySum > 0 ? Math.round((amount / categorySum) * 100) : 0
    }));

  const overduePayments =
    payments.filter((p) => (Number(p.pendingAmount) || 0) > 0 && p.dueDate && p.dueDate < todayStr).length +
    packages.filter((p) => (Number(p.pendingAmount) || 0) > 0 && p.paymentDueDate && p.paymentDueDate < todayStr).length;

  const packagesEndingThisMonth = packages.filter(
    (p) => p.status === "Active" && p.endDate && p.endDate.slice(0, 7) === currentMonthKey
  ).length;

  const expectedCollection =
    payments
      .filter((p) => (Number(p.pendingAmount) || 0) > 0 && p.dueDate && p.dueDate.slice(0, 7) === currentMonthKey)
      .reduce((s, p) => s + (Number(p.pendingAmount) || 0), 0) +
    packages
      .filter((p) => (Number(p.pendingAmount) || 0) > 0 && p.paymentDueDate && p.paymentDueDate.slice(0, 7) === currentMonthKey)
      .reduce((s, p) => s + (Number(p.pendingAmount) || 0), 0);

  const totalOutstanding =
    payments.reduce((s, p) => s + (Number(p.pendingAmount) || 0), 0) +
    packages.reduce((s, p) => s + (Number(p.pendingAmount) || 0), 0);

  const followupsToday = leads.filter(
    (l) => l.nextFollowupDate === todayStr && l.status !== "Converted" && l.status !== "Lost"
  ).length;

  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const newLeadsThisWeek = leads.filter((l) => l.createdAt && new Date(l.createdAt) >= weekAgo).length;

  return {
    selectedMonth,
    availableMonths,
    clients: {
      total: allClientKeys.size,
      oneTimeOnly: oneTimeOnlyKeys.size,
      package: packageClientKeys.size,
      newThisMonth: newClientsThisMonth
    },
    business: {
      totalValue: totalBusinessValue,
      oneTimeIncome,
      packageIncome,
      mrr,
      avgRevPerOneTimeClient,
      avgRevPerPackageClient
    },
    completion: {
      totalJobs,
      jobsCompleted,
      jobsActive,
      packagesTotal: packages.length,
      packagesCompleted,
      packagesRunning
    },
    packageDuration,
    maxDurationCount,
    upsell: {
      oneTimeClients: oneTimeClientKeys.size,
      convertedClients: convertedKeys.size,
      conversionPercent: upsellPct,
      packageClients: packageClientKeys.size,
      repeatClients,
      repeatPercent: repeatPackagePct
    },
    incomeByService,
    health: {
      overduePayments,
      packagesEndingThisMonth,
      expectedCollection,
      totalOutstanding,
      followupsToday,
      newLeadsThisWeek
    }
  };
}

function groupKey(payment, type) {
  const date = payment.date ? new Date(payment.date) : null;
  switch (type) {
    case "daily":
      return payment.date || "Unknown";
    case "weekly": {
      if (!date || isNaN(date)) return "Unknown";
      const firstDay = new Date(date);
      const day = firstDay.getDay();
      const diff = firstDay.getDate() - day + (day === 0 ? -6 : 1);
      firstDay.setDate(diff);
      return firstDay.toISOString().slice(0, 10);
    }
    case "monthly":
      return (payment.date || "").slice(0, 7) || "Unknown";
    case "yearly":
      return (payment.date || "").slice(0, 4) || "Unknown";
    case "category":
      return payment.category || "Uncategorized";
    case "client":
      return payment.clientName || "Unknown";
    default:
      return (payment.date || "").slice(0, 7) || "Unknown";
  }
}

function buildReport(payments, type, status) {
  let list = [...payments];
  if (status) list = list.filter((p) => p.status === status);

  const map = new Map();
  list.forEach((p) => {
    const key = groupKey(p, type);
    if (!map.has(key)) {
      map.set(key, { key, count: 0, totalAmount: 0, paidAmount: 0, pendingAmount: 0 });
    }
    const g = map.get(key);
    g.count += 1;
    g.totalAmount += Number(p.totalAmount) || 0;
    g.paidAmount += Number(p.paidAmount) || 0;
    g.pendingAmount += Number(p.pendingAmount) || 0;
  });

  return Array.from(map.values()).sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

/* ---------------------------------------------------------------------- */
/* CSV                                                                    */
/* ---------------------------------------------------------------------- */

function csvEscape(val) {
  const str = String(val ?? "");
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function paymentsToCsv(payments) {
  const headers = [
    "ID", "Client", "Mobile", "Business", "Instagram", "Work Details",
    "Category", "Date", "Total", "Paid", "Pending", "Status", "Due Date", "Notes"
  ];
  const rows = payments.map((p) => [
    p.id, p.clientName, p.mobile, p.businessName, p.instagram, p.workDetails,
    p.category, p.date, p.totalAmount, p.paidAmount, p.pendingAmount, p.status, p.dueDate, p.notes
  ]);
  const lines = [headers.join(",")];
  rows.forEach((row) => lines.push(row.map(csvEscape).join(",")));
  return lines.join("\n");
}

function expensesToCsv(expenses) {
  const headers = ["ID", "Date", "Category", "Amount", "Notes"];
  const rows = expenses.map((e) => [e.id, e.date, e.category, e.amount, e.notes]);
  const lines = [headers.join(",")];
  rows.forEach((row) => lines.push(row.map(csvEscape).join(",")));
  return lines.join("\n");
}

function leadsToCsv(leads) {
  const headers = [
    "ID", "Name", "Mobile", "Business", "Instagram", "Source",
    "Status", "Expected Value", "Next Follow-up", "Notes", "Created"
  ];
  const rows = leads.map((l) => [
    l.id, l.name, l.mobile, l.businessName, l.instagram, l.source,
    l.status, l.expectedValue, l.nextFollowupDate, l.notes, l.createdAt
  ]);
  const lines = [headers.join(",")];
  rows.forEach((row) => lines.push(row.map(csvEscape).join(",")));
  return lines.join("\n");
}

/* ---------------------------------------------------------------------- */
/* Exports                                                                */
/* ---------------------------------------------------------------------- */

module.exports = {
  pool,
  ROW_ID,
  dbReady,
  dbLastError,
  LOCAL_DB,
  DEFAULT_DATA,
  dbq,
  initDb,
  loadData,
  saveData,
  migratePaymentsAndFestivalOrders,
  applyOwnerReset,
  MIN_PASSWORD,
  migrateInlineFiles,
  runBackup,
  startBackupScheduler,
  extractInlineFiles,
  nextPaymentId,
  nextExpenseId,
  nextLeadId,
  nextId,
  computeStatus,
  computePackageProgress,
  normalizePayment,
  normalizeExpense,
  normalizeLead,
  normalizeOneTimeJob,
  normalizePackage,
  normalizeWork,
  normalizePlatformRow,
  normalizeUpload,
  normalizeAd,
  uploadCount,
  enrichPackage,
  reconcileClients,
  retargetClientId,
  clientProfileKey,
  normalizePaymentHistoryEntry,
  derivePayment,
  syncMirroredPayment,
  removeMirroredPayment,
  stripKeys,
  stripMoney,
  canMoney,
  buildClients,
  buildDashboard,
  buildOverview,
  buildReport,
  paymentsToCsv,
  expensesToCsv,
  leadsToCsv,
  csvEscape
};
