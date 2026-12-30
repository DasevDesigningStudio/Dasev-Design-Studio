/* ============================================================================
   PayFlow — Payment Manager
   Backend server (Express.js)
   ============================================================================ */

const express = require("express");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const multer = require("multer");
const { Pool } = require("pg");
const workEngine = require("./modules/work-engine");
const { mountWorkRoutes } = require("./modules/work-routes");
const financeEngine = require("./modules/finance-engine");
const { mountFinanceRoutes } = require("./modules/finance-routes");

const app = express();
const PORT = process.env.PORT || 5000;
const IS_VERCEL = !!process.env.VERCEL;

app.use(express.json({ limit: "25mb" }));

// Zero-dependency gzip compression for JSON/text API & HTML responses (>= 1 KB)
// On Vercel, edge CDN handles Brotli/Gzip automatically.
app.use((req, res, next) => {
  if (IS_VERCEL) return next();
  const accept = String(req.headers["accept-encoding"] || "");
  if (!accept.includes("gzip") || /^\/api\/files\//.test(req.path)) return next();
  const origSend = res.send.bind(res);
  res.send = function (body) {
    try {
      if (
        res.statusCode >= 200 && res.statusCode < 300 &&
        !res.getHeader("Content-Encoding") &&
        (typeof body === "string" || Buffer.isBuffer(body))
      ) {
        if (typeof body === "string" && !res.getHeader("Content-Type")) {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
        }
        const ct = String(res.getHeader("Content-Type") || "");
        const compressible = typeof body === "string" || /^(text\/|application\/(json|javascript|xml|svg\+xml))/i.test(ct);
        const len = Buffer.byteLength(body);
        if (compressible && len >= 1024) {
          const gz = zlib.gzipSync(body);
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Vary", "Accept-Encoding");
          res.setHeader("Content-Length", gz.length);
          return origSend(gz);
        }
      }
    } catch (_) {}
    return origSend(body);
  };
  next();
});

// Static files (index.html, style.css, script.js, etc.)
/* ---------------------------------------------------------------------- */
/* Users, login, roles                                                    */
/* - Darek member no potano login (email + password), hash thai ne store  */
/* - Roles ni access table (deny by default) neeche ACCESS ma che         */
/* - APP_PASSWORD have fakt pehli vaar "Owner account" banava mate        */
/* ---------------------------------------------------------------------- */

const crypto = require("crypto");
const { promisify } = require("util");
const { AsyncLocalStorage } = require("async_hooks");
const scryptAsync = promisify(crypto.scrypt);

app.set("trust proxy", 1);
app.use(express.urlencoded({ extended: false }));

/* ---------- Security hardening (headers, CSRF, no-store) ---------------- */
app.disable("x-powered-by");
const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");
app.use((req, res, next) => {
  res.setHeader("Content-Security-Policy", CSP_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  // Private data should never be cached by the browser / shared devices.
  if (req.path.startsWith("/api") || /^\/(login|setup|logout|change-password|activity)/.test(req.path)) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});
// CSRF guard: a state-changing request must come from our own origin.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const origin = req.headers.origin;
  if (origin === undefined) return next(); // non-browser client; SameSite cookie still protects
  let ok = false;
  try { ok = new URL(origin).host === req.get("host"); } catch (_) { ok = false; }
  if (!ok) return res.status(403).json({ error: "Blocked: cross-site request." });
  next();
});

// On Vercel serverless, wait for DB initialization on cold start instead of
// returning 503 while a background timer runs.
if (IS_VERCEL) {
  app.use(async (req, res, next) => {
    if (/\.(css|js|png|jpg|jpeg|svg|ico|webp|woff2?)$/i.test(req.path)) return next();
    try {
      await ensureDbReady();
    } catch (err) {
      dbLastError = err.message;
      console.error("Vercel DB init failed:", err.message);
    }
    next();
  });
}


const APP_PASSWORD = process.env.APP_PASSWORD || "";
// SESSION_SECRET Render ma alag set karvu best che. Na hoy to fallback vaparay che.
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"); // random per boot if not set (set it in Render!)
const COOKIE_NAME = "aos_session";
const SESSION_DAYS = 30;
const MIN_PASSWORD = 10;

if (!process.env.SESSION_SECRET) {
  console.warn("SESSION_SECRET set nathi — Render Environment ma ek lambo random SESSION_SECRET umero.");
}

/* ---------- Roles & access (deny by default) -------------------------- */
const F = "full";
const V = "view";
const CREATIVE = { calendar: F, clients: V }; // Editor / Designer / Shooter / SM

const ACCESS = {
  owner:    { dashboard: F, calendar: F, clients: F, payments: F, leads: F, expenses: F, my_finance: F, reports: F, backup: F, settings: F, team: F, activity: F, work: F, tasks: F },
  manager:  { dashboard: F, calendar: F, clients: F, payments: F, leads: F, expenses: F, reports: F, activity: V, work: F, tasks: F },
  sales:    { calendar: F, clients: F, leads: F, work: V, tasks: V },
  finance:  { dashboard: F, calendar: V, clients: V, payments: F, expenses: F, my_finance: F, reports: F, tasks: V },
  editor:   { ...CREATIVE, work: F },
  designer: { ...CREATIVE, work: F },
  shooter:  { ...CREATIVE, work: F },
  sm:       { ...CREATIVE, work: F },
  viewer:   { calendar: V, clients: V, leads: V, work: V, tasks: V }
};
const ROLES = Object.keys(ACCESS);

function accessLevel(role, module) {
  return (ACCESS[role] && ACCESS[role][module]) || null;
}
function canMoney(userOrRole) {
  if (userOrRole && typeof userOrRole === "object" && userOrRole.permissions) {
    return userOrRole.permissions.payments?.view === true || userOrRole.permissions.payments?.manage === true;
  }
  const role = typeof userOrRole === "string" ? userOrRole : userOrRole?.role;
  return !!accessLevel(role, "payments");
}

const AUTH = "__auth__"; // koi pan logged-in user (read-only reference data)
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const getOr = (module) => () => module;
const getOrElse = (readModule, writeModule) => (req) => (SAFE_METHODS.has(req.method) ? readModule : writeModule);

// Je route aa list ma nathi e BAND (403).
const ROUTE_RULES = [
  [/^\/me$/, () => AUTH],
  [/^\/bootstrap$/, () => AUTH],
  [/^\/settings$/, getOr("settings")],
  [/^\/categories(\/|$)/, getOr("payments")],
  [/^\/platform-options$/, getOr("settings")],
  [/^\/lead-sources$/, getOr("leads")],
  [/^\/expense-categories$/, getOr("expenses")],
  [/^\/payments(\/|$)/, () => "payments"],
  [/^\/expenses(\/|$)/, () => "expenses"],
  [/^\/my-finance(\/|$)/, () => "my_finance"],
  [/^\/dashboard$/, () => "dashboard"],
  [/^\/overview$/, () => "dashboard"],
  [/^\/calendar(-events)?(\/|$)/, () => "calendar"],
  [/^\/clients(\/|$)/, () => "clients"],
  [/^\/client-profiles(\/|$)/, () => "clients"],
  [/^\/packages\/[^/]+\/activity$/, () => "activity"],
  // Posts/Reels/Stories work records: creative team + sales + manager can edit (no money access needed)
  [/^\/packages\/[^/]+\/(works|uploads|ads)(\/|$)/, getOrElse("clients", "calendar")],
  [/^\/(one-time-jobs|packages)(\/|$)/, getOrElse("clients", "payments")],
  [/^\/whatsapp(\/|$)/, () => "payments"],
  [/^\/task-assignees$/, () => "tasks"],
  [/^\/tasks(\/|$)/, () => "tasks"],
  [/^\/files\/f_[a-f0-9]{32}$/, () => AUTH],
  [/^\/backups(\/|$)/, () => "backup"],
  [/^\/leads(\/|$)/, () => "leads"],
  [/^\/reports(\/|$)/, () => "reports"],
  [/^\/export\/csv$/, () => "payments"],
  [/^\/export\/expenses-csv$/, () => "expenses"],
  [/^\/export\/leads-csv$/, () => "leads"],
  [/^\/export\//, () => "reports"],
  [/^\/(backup|restore)$/, () => "backup"],
  [/^\/activity$/, () => "activity"],
  [/^\/(users|roles)(\/|$)/, () => "team"],
  [/^\/festival-orders\/[^/]+\/payment(\/|$)/, () => "payments"],
  [/^\/work-engine\/items\/[^/]+\/payments(\/|$)/, () => "payments"],
  [/^\/work-engine(\/|$)/, getOrElse("work", "work")],
  [/^\/(work|production|shoots|designs|social-media|social-management|monthly-cycles|festival-orders)(\/|$)/, getOrElse("work", "work")]
];

function resolveModule(req) {
  for (const [re, fn] of ROUTE_RULES) if (re.test(req.path)) return fn(req);
  return null;
}

/* ---------- Money hide (jene paisa na jova joie) ----------------------- */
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
function containsMoneyInput(value) {
  if (Array.isArray(value)) return value.some(containsMoneyInput);
  if (!value || typeof value !== "object") return false;
  for (const [key, child] of Object.entries(value)) {
    if (MONEY_KEYS.has(key)) return true;
    if (containsMoneyInput(child)) return true;
  }
  return false;
}
function containsBillableWorkMoney(body) {
  if (!body || typeof body !== "object") return false;
  if (Number(body.amount) > 0 || Number(body.paidAmount) > 0 || Number(body.totalAmount) > 0) return true;
  if (Array.isArray(body.paymentHistory) && body.paymentHistory.length > 0) return true;
  return false;
}

/* ---------- Passwords & sessions -------------------------------------- */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}
async function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored || "").split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const key = await scryptAsync(pw, Buffer.from(saltHex, "hex"), 64);
  const expected = Buffer.from(hashHex, "hex");
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}
let _dummyHash = null;
async function dummyHash() {
  return _dummyHash || (_dummyHash = await hashPassword("dummy-password-for-timing"));
}

function sign(value) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(value).digest("hex");
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function getCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setSession(req, res, user) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const payload = `${user.id}.${user.session_version}.${exp}`;
  const token = payload + "." + sign(payload);
  const secure = req.secure ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`
  );
}
const authUserCache = new Map();
async function userFromRequest(req) {
  const token = getCookie(req, COOKIE_NAME);
  if (!token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 4) return null;
  const [id, sv, exp, sig] = parts;
  if (!safeEqual(sig, sign(`${id}.${sv}.${exp}`)) || Number(exp) <= Date.now()) return null;
  const uid = Number(id);
  if (!Number.isInteger(uid)) return null;
  const cacheKey = `${uid}:${sv}`;
  const hit = authUserCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 5000) return hit.user;
  const { rows } = await pool.query(
    "SELECT id, email, name, role, role_id, client_scope_mode, active, must_change_password, session_version FROM users WHERE id = $1",
    [uid]
  );
  const u = rows[0];
  if (!u || !u.active || u.session_version !== Number(sv)) { authUserCache.delete(cacheKey); return null; }
  u.permissions = await effectivePermissions(u);
  authUserCache.set(cacheKey, { at: Date.now(), user: u });
  return u;
}

// Brute-force limit (15 minute window)
const attempts = new Map();
function isBlocked(key, max) {
  const r = attempts.get(key);
  if (!r) return false;
  if (Date.now() - r.first > 15 * 60000) { attempts.delete(key); return false; }
  return r.count >= max;
}
function noteFail(key) {
  const r = attempts.get(key);
  if (!r || Date.now() - r.first > 15 * 60000) attempts.set(key, { count: 1, first: Date.now() });
  else r.count++;
}

/* ---------- Activity log ---------------------------------------------- */
async function logActivity(dbc, user, action, entity, entityId, summary, details) {
  try {
    await dbc.query(
      "INSERT INTO activity_log (user_id, user_name, action, entity, entity_id, summary, details) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [user ? user.id : null, user ? user.name : null, action, entity || null, entityId || null, summary || null, details ? JSON.stringify(details) : null]
    );
  } catch (err) {
    console.error("Activity log failed:", err.message);
  }
}

/* ---------- Small HTML pages (login / setup / change password) -------- */
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function authPage({ title, subtitle, fields, button, action, message, footer }) {
  const inputs = fields
    .map((f) => `<label class="lbl" for="f-${esc(f.name)}">${esc(f.label || f.placeholder || f.name)}</label>
  <input id="f-${esc(f.name)}" type="${f.type || "text"}" name="${f.name}" placeholder="${esc(f.hint || "")}" autocomplete="${f.auto || "off"}" ${f.value ? `value="${esc(f.value)}"` : ""} ${f.autofocus ? "autofocus" : ""} required>`)
    .join("\n  ");
  const icon = (d) => `<span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></span>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · AgencyOS</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&family=Inter:wght@400;500;600&display=swap">
<style>
  *{box-sizing:border-box}
  html,body{margin:0}
  body{min-height:100vh;font-family:'Inter',"Segoe UI",system-ui,-apple-system,sans-serif;color:#142524;background:#f4f7f8}
  h1,h2,.name,.hero h2,button{font-family:'Plus Jakarta Sans','Inter',"Segoe UI",system-ui,sans-serif}
  .wrap{display:flex;min-height:100vh}
  .brand{
    flex:1 1 50%;display:flex;flex-direction:column;justify-content:space-between;padding:48px;color:#fff;
    background:
      radial-gradient(640px 520px at 92% 100%, rgba(53,194,179,.35), transparent 60%),
      linear-gradient(160deg,#06201f 0%,#0d3f3c 48%,#12756c 100%)
  }
  .logo{display:flex;align-items:center;gap:12px}
  .tile{width:50px;height:50px;border-radius:13px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:20px}
  .name{font-weight:700;font-size:19px;letter-spacing:-.01em}
  .hero{max-width:480px}
  .hero h2{margin:0 0 18px;font-size:clamp(34px,4vw,52px);line-height:1.08;font-weight:800;letter-spacing:-.02em}
  .hero h2 em{font-style:normal;color:#35c2b3}
  .hero p{margin:0 0 26px;font-size:17px;line-height:1.55;color:rgba(255,255,255,.82)}
  .hero ul{list-style:none;margin:0;padding:0}
  .hero li{display:flex;align-items:center;gap:13px;margin-bottom:13px;font-size:15.5px;font-weight:500}
  .ic{width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.26);display:inline-flex;align-items:center;justify-content:center;flex:none}
  .ic svg{width:17px;height:17px;stroke:#fff;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
  .copy{font-size:12.5px;color:rgba(255,255,255,.65)}
  .panel{flex:1 1 50%;display:flex;align-items:center;justify-content:center;padding:32px}
  form{width:100%;max-width:420px}
  .mlogo{display:none}
  h1{margin:0 0 8px;font-size:32px;font-weight:800;letter-spacing:-.02em}
  .sub{margin:0 0 28px;color:#6c8280;font-size:14.5px;line-height:1.5}
  .lbl{display:block;margin:0 0 7px;font-size:13.5px;font-weight:600}
  input{width:100%;height:48px;padding:0 15px;margin:0 0 18px;border:1.5px solid #e7edef;border-radius:11px;background:#fbfdfd;font-size:15px;color:#142524;outline:none;transition:border-color .15s,box-shadow .15s,background .15s;font-family:inherit}
  input:focus{border-color:#12756c;background:#fff;box-shadow:0 0 0 3px #e3f6f3}
  button{width:100%;height:48px;border:0;border-radius:11px;background:#12756c;color:#fff;font-size:15.5px;font-weight:700;cursor:pointer;margin-top:4px}
  button:hover{background:#0f524d}
  .err{background:#fbe8e9;border:1px solid #f4c6c8;color:#c5333a;border-radius:11px;padding:12px 14px;font-size:14px;margin-bottom:20px;line-height:1.4}
  .foot{margin-top:22px;text-align:center;font-size:13px;color:#6c8280}.foot a{color:#12756c;font-weight:600;text-decoration:none}.foot a:hover{text-decoration:underline}
  @media(max-width:900px){
    .brand{display:none}.panel{padding:24px}
    .mlogo{display:flex;align-items:center;gap:12px;margin-bottom:26px}
    .mlogo .tile{background:#12756c;color:#fff;border-color:#12756c}
    h1{font-size:28px}
  }
</style></head><body>
<div class="wrap">
  <aside class="brand">
    <div class="logo"><span class="tile">A</span><span class="name">AgencyOS</span></div>
    <div class="hero">
      <h2>Run your agency,<br><em>beautifully.</em></h2>
      <p>Payments, clients, leads, content and your whole team — all in one place, built for how agencies actually work.</p>
      <ul>
        <li>${icon("M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z")}Role-based access, no surprises</li>
        <li>${icon("M13 2L4 14h6l-1 8 9-12h-6z")}Payments and dues at a glance</li>
        <li>${icon("M4 5h16v11H9l-5 4z")}WhatsApp bulk reminders, built in</li>
      </ul>
    </div>
    <div class="copy">© ${new Date().getFullYear()} AgencyOS</div>
  </aside>
  <main class="panel">
    <form method="POST" action="${action}">
      <div class="mlogo"><span class="tile">A</span><span class="name">AgencyOS</span></div>
      <h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
      ${message ? `<div class="err">${esc(message)}</div>` : ""}
      ${inputs}
      <button type="submit">${esc(button)}</button>
      ${footer ? `<div class="foot">${footer}</div>` : ""}
    </form>
  </main>
</div>
</body></html>`;
}

const loginPage = (message) =>
  authPage({
    title: "Sign in", subtitle: "Welcome back. Enter your email and password to continue.", action: "/login", button: "Sign in →", message,
    footer: "Trouble signing in? Contact your administrator.",
    fields: [
      { name: "email", type: "email", label: "Email address", auto: "username", autofocus: true },
      { name: "password", type: "password", label: "Password", auto: "current-password" }
    ]
  });

const setupPage = (message, v = {}) =>
  authPage({
    title: "Owner account banavo",
    subtitle: "Pehli vaar setup. Atyar no APP_PASSWORD nakho, pachi tamaro Owner account banavo.",
    action: "/setup", button: "Owner banavo", message,
    fields: [
      { name: "appPassword", type: "password", placeholder: "Atyar no APP_PASSWORD (Render ma che)", autofocus: true },
      { name: "name", placeholder: "Tamaru naam", auto: "name", value: v.name },
      { name: "email", type: "email", placeholder: "Email", auto: "username", value: v.email },
      { name: "password", type: "password", placeholder: `Navo password (min ${MIN_PASSWORD} akshar)`, auto: "new-password" },
      { name: "confirm", type: "password", placeholder: "Password pharithi", auto: "new-password" }
    ]
  });

const changePasswordPage = (message, forced) =>
  authPage({
    title: "Password badlo",
    subtitle: forced ? "Aagal vadhva pehla navo password set karo." : "Tamaro potano password badlo.",
    action: "/change-password", button: "Password badlo", message,
    footer: forced ? "" : '<a href="/">Pachu</a>',
    fields: [
      { name: "current", type: "password", placeholder: "Atyar no password", auto: "current-password", autofocus: true },
      { name: "password", type: "password", placeholder: `Navo password (min ${MIN_PASSWORD} akshar)`, auto: "new-password" },
      { name: "confirm", type: "password", placeholder: "Navo password pharithi", auto: "new-password" }
    ]
  });

const dbDownPage = () =>
  authPage({ title: "Agency OS", subtitle: "Database connect thai rahyo che. Thodi vaar pachi refresh karo.", fields: [], button: "Refresh", action: "/login", message: "" });

async function userCount() {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM users");
  return rows[0].n;
}
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/* ---------- Login / Setup / Logout / Change password ------------------ */
app.get("/login", async (req, res) => {
  try {
    if (!dbReady) return res.status(503).send(dbDownPage());
    if ((await userCount()) === 0) return res.redirect("/setup");
    res.send(loginPage(""));
  } catch (err) {
    res.status(500).send(loginPage("Server error. Pharithi try karo."));
  }
});

app.post("/login", async (req, res) => {
  try {
    if (!dbReady) return res.status(503).send(dbDownPage());
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const ipKey = "ip:" + req.ip;
    const emKey = "em:" + email;
    if (isBlocked(ipKey, 20) || isBlocked(emKey, 5)) {
      return res.status(429).send(loginPage("Ghana vadhare prayatno. 15 minute pachi try karo."));
    }
    const { rows } = await pool.query("SELECT * FROM users WHERE lower(email) = $1", [email]);
    const u = rows[0];
    const ok = await verifyPassword(password, u ? u.password_hash : await dummyHash());
    if (!u || !ok) {
      noteFail(ipKey); noteFail(emKey);
      return res.status(401).send(loginPage("Email ke password khotu che."));
    }
    if (!u.active) return res.status(403).send(loginPage("Aa account band che. Owner no sampark karo."));
    attempts.delete(emKey);
    await pool.query("UPDATE users SET last_login_at = now() WHERE id = $1", [u.id]);
    await logActivity(pool, u, "login", "user", String(u.id), `${u.name} logged in`);
    setSession(req, res, u);
    res.redirect(u.must_change_password ? "/change-password" : "/");
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).send(loginPage("Server error. Pharithi try karo."));
  }
});

app.get("/setup", async (req, res) => {
  try {
    if (!dbReady) return res.status(503).send(dbDownPage());
    if ((await userCount()) > 0) return res.redirect("/login");
    res.send(setupPage(APP_PASSWORD ? "" : "APP_PASSWORD Render ma set nathi — setup mate e jaruri che."));
  } catch (err) {
    res.status(500).send(setupPage("Server error."));
  }
});

app.post("/setup", async (req, res) => {
  const body = req.body || {};
  const keep = { name: body.name, email: body.email };
  if (!dbReady) return res.status(503).send(dbDownPage());
  let c;
  try {
    c = await pool.connect();
    const ipKey = "setup:" + req.ip;
    if (isBlocked(ipKey, 5)) return res.status(429).send(setupPage("Ghana vadhare prayatno. 15 minute pachi try karo.", keep));
    if (!APP_PASSWORD) return res.status(503).send(setupPage("APP_PASSWORD Render ma set nathi.", keep));
    if (!safeEqual(body.appPassword || "", APP_PASSWORD)) {
      noteFail(ipKey);
      return res.status(401).send(setupPage("APP_PASSWORD khotu che.", keep));
    }
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!name) return res.status(400).send(setupPage("Naam jaruri che.", keep));
    if (!validEmail(email)) return res.status(400).send(setupPage("Sacho email nakho.", keep));
    if (password.length < MIN_PASSWORD) return res.status(400).send(setupPage(`Password kam ma kam ${MIN_PASSWORD} akshar no hovo joie.`, keep));
    if (password !== body.confirm) return res.status(400).send(setupPage("Banne password match nathi thata.", keep));

    const hash = await hashPassword(password);
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(727001)");
    const n = (await c.query("SELECT count(*)::int AS n FROM users")).rows[0].n;
    if (n > 0) {
      await c.query("ROLLBACK");
      return res.redirect("/login");
    }
    const { rows } = await c.query(
      "INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,'owner',$3) RETURNING id, email, name, role, session_version",
      [email, name, hash]
    );
    await logActivity(c, rows[0], "setup", "user", String(rows[0].id), `${name} created the Owner account`);
    await c.query("COMMIT");
    setSession(req, res, rows[0]);
    res.redirect("/");
  } catch (err) {
    try { if (c) await c.query("ROLLBACK"); } catch (_) {}
    console.error("Setup error:", err);
    res.status(500).send(setupPage("Server error. Pharithi try karo.", keep));
  } finally {
    if (c) c.release();
  }
});

app.get("/logout", (req, res) => {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.redirect("/login");
});

// Everything below needs a logged-in, active user.
app.use(async (req, res, next) => {
  if (req.path === "/healthz") return next();
  const isApi = req.path.startsWith("/api");
  try {
    if (!dbReady) {
      return isApi ? res.status(503).json({ error: "Database is not connected yet. Try again shortly." }) : res.status(503).send(dbDownPage());
    }
    const user = await userFromRequest(req);
    if (!user) {
      if (isApi) return res.status(401).json({ error: "Login required" });
      return res.redirect((await userCount()) === 0 ? "/setup" : "/login");
    }
    req.user = user;
    if (user.must_change_password && req.path !== "/change-password") {
      if (isApi) return res.status(403).json({ error: "Pehla navo password set karo.", code: "MUST_CHANGE_PASSWORD" });
      return res.redirect("/change-password");
    }
    next();
  } catch (err) {
    console.error("Auth error:", err);
    isApi ? res.status(500).json({ error: "Auth error" }) : res.status(500).send("Server error");
  }
});

app.get("/change-password", (req, res) => {
  res.send(changePasswordPage("", req.user.must_change_password));
});

app.post("/change-password", async (req, res) => {
  const forced = req.user.must_change_password;
  try {
    const { current = "", password = "", confirm = "" } = req.body || {};
    const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
    if (!rows[0] || !(await verifyPassword(String(current), rows[0].password_hash))) {
      return res.status(401).send(changePasswordPage("Atyar nu password khotu che.", forced));
    }
    if (password.length < MIN_PASSWORD) return res.status(400).send(changePasswordPage(`Navo password kam ma kam ${MIN_PASSWORD} akshar no hovo joie.`, forced));
    if (password !== confirm) return res.status(400).send(changePasswordPage("Banne password match nathi thata.", forced));
    if (password === current) return res.status(400).send(changePasswordPage("Navo password juna thi alag hovo joie.", forced));
    const hash = await hashPassword(password);
    const upd = await pool.query(
      "UPDATE users SET password_hash = $1, must_change_password = FALSE, session_version = session_version + 1 WHERE id = $2 RETURNING id, session_version",
      [hash, req.user.id]
    );
    await logActivity(pool, req.user, "password_changed", "user", String(req.user.id), `${req.user.name} changed their password`);
    setSession(req, res, upd.rows[0]); // aa device logged-in rahe, bija badha device logout
    res.redirect("/");
  } catch (err) {
    console.error("Change password error:", err);
    res.status(500).send(changePasswordPage("Server error.", forced));
  }
});

// Simple activity page (Owner + Manager)
app.get("/activity", async (req, res) => {
  if (!accessLevel(req.user.role, "activity")) return res.status(403).send("Aa page mate permission nathi.");
  const { rows } = await pool.query("SELECT * FROM activity_log ORDER BY id DESC LIMIT 300");
  const tr = rows
    .map((r) => `<tr><td>${esc(new Date(r.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))}</td><td>${esc(r.user_name || "-")}</td><td>${esc(r.action)}</td><td>${esc(r.summary || "")}</td></tr>`)
    .join("");
  res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Activity</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:20px;background:#f8fafc;color:#0f172a}h1{font-size:20px}a{color:#0d9488}
table{border-collapse:collapse;width:100%;background:#fff;font-size:14px}th,td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top}th{background:#f1f5f9}
.w{overflow-x:auto}</style></head><body><h1>Activity log <small><a href="/">← App</a></small></h1><div class="w"><table>
<tr><th>Kyare (IST)</th><th>Kon</th><th>Shu</th><th>Vigat</th></tr>${tr || '<tr><td colspan="4">Haju kai nathi.</td></tr>'}</table></div></body></html>`);
});

// Only serve the real front-end files (NOT server.js, data.json, .env, etc.) with mtime-checked gzip cache.
const STATIC_MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8" };
const staticFileCache = new Map();
["style.css", "script.js", "my-finance.js", "mobile-app.js", "index.html"].forEach((f) => {
  app.get("/" + f, (req, res) => {
    try {
      const full = path.join(__dirname, f);
      const st = fs.statSync(full);
      let entry = staticFileCache.get(f);
      if (!entry || entry.mtimeMs !== st.mtimeMs) {
        const raw = fs.readFileSync(full);
        entry = { mtimeMs: st.mtimeMs, raw, gz: zlib.gzipSync(raw), mime: STATIC_MIME[path.extname(f)] || "application/octet-stream" };
        staticFileCache.set(f, entry);
      }
      res.setHeader("Content-Type", entry.mime);
      if (f !== "index.html" && req.query.v) res.setHeader("Cache-Control", "no-cache");
      if (String(req.headers["accept-encoding"] || "").includes("gzip")) {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Vary", "Accept-Encoding");
        return res.send(entry.gz);
      }
      return res.send(entry.raw);
    } catch (_) {
      return res.sendFile(path.join(__dirname, f));
    }
  });
});


/* ---------------------------------------------------------------------- */
/* Database (Supabase Postgres) — replaces the old data.json file so data */
/* survives restarts / free-tier spin-downs.                              */
/* ---------------------------------------------------------------------- */

const LOCAL_DB = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: LOCAL_DB ? false : { rejectUnauthorized: false },
  max: IS_VERCEL ? 5 : 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true
});

const ROW_ID = "main";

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
  await pool.query(`
    CREATE TABLE IF NOT EXISTS aos_roles (
      id SERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS aos_user_client_access (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, client_key)
    )
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES aos_roles(id)`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS client_scope_mode TEXT NOT NULL DEFAULT 'all' CHECK (client_scope_mode IN ('all','selected'))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS aos_user_client_access_user_idx ON aos_user_client_access(user_id)`);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email))");
  // Seed immutable compatibility templates. Legacy task access was available to
  // every signed-in member; Manager/Owner could manage all tasks.
  for (const [slug, legacy] of Object.entries(ACCESS)) {
    const source = {...legacy, tasks: F};
    const permissions = Object.fromEntries(Object.entries(source).map(([m,v]) => [m,
      m === "tasks" ? {view:true,create:true,edit:true,delete:true,manage:slug === "owner" || slug === "manager"} :
      (v === F ? {view:true,create:true,edit:true,delete:true,manage:true} : {view:true,create:false,edit:false,delete:false,manage:false})
    ]));
    await pool.query("INSERT INTO aos_roles(slug,name,permissions,is_system) VALUES($1,$2,$3,TRUE) ON CONFLICT(slug) DO UPDATE SET name=EXCLUDED.name, permissions=EXCLUDED.permissions, is_system=TRUE, updated_at=now()", [slug, slug[0].toUpperCase()+slug.slice(1), JSON.stringify(permissions)]);
  }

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
  // Ensure backup storage exists before migrating legacy tasks.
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
  // Dedicated relational task storage. Legacy tasks are migrated once, without deleting the source JSON.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      assigned_to INTEGER,
      assigned_to_name TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Urgent','High','Medium','Low')),
      due_date DATE,
      status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','In Progress','Review','Done')),
      created_by INTEGER,
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS client_key TEXT`);
  // Upgrade a previously-created v2 table safely if Urgent was not in its CHECK constraint.
  await pool.query("ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_priority_check");
  await pool.query("ALTER TABLE tasks ADD CONSTRAINT tasks_priority_check CHECK (priority IN ('Urgent','High','Medium','Low'))");
  await pool.query("CREATE INDEX IF NOT EXISTS tasks_assigned_due_idx ON tasks (assigned_to, due_date)");
  await pool.query("CREATE INDEX IF NOT EXISTS tasks_status_due_idx ON tasks (status, due_date)");
  await pool.query("CREATE INDEX IF NOT EXISTS tasks_created_by_idx ON tasks (created_by)");
  await migrateLegacyTasks();
  // Images/files DB ni main JSON ma nahi, alag table ma (app fast rahe).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_files (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      size INT NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  // Daily auto backups (last 30 days) + one-time safety copy before the files migration.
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
  await migrateInlineFiles();
  await workEngine.initWorkSchema(pool);
  await workEngine.syncWorkFoundation(pool, loadData, saveData);
  await financeEngine.initFinanceSchema(pool);
  await applyOwnerReset();
}

// One-time, transactional migration from app_data.data.tasks into the relational tasks table.
// The original JSON array is deliberately retained as a recovery copy.
async function migrateLegacyTasks() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(71420311)");
    const marker = await client.query("SELECT value FROM app_meta WHERE key = 'tasks_relational_migration_v1'");
    if (marker.rows[0]?.value === 'done') {
      await client.query("COMMIT");
      return;
    }
    const source = await client.query("SELECT data FROM app_data WHERE id = $1 FOR UPDATE", [ROW_ID]);
    const originalData = source.rows[0]?.data || {};
    const legacy = Array.isArray(originalData.tasks) ? originalData.tasks : [];
    const snapshotText = JSON.stringify(originalData);
    await client.query(
      `INSERT INTO app_backups (day, kind, size, data)
       VALUES (CURRENT_DATE, 'pre-task-migration', $1, $2::jsonb)
       ON CONFLICT (day, kind) DO NOTHING`,
      [Buffer.byteLength(snapshotText), snapshotText]
    );
    let migrated = 0;
    let skipped = 0;
    for (const old of legacy) {
      if (!old || !old.id || !String(old.title || '').trim()) { skipped++; continue; }
      const assigned = Number(old.assignedTo);
      const creator = Number(old.createdBy);
      const status = old.status === 'Done' ? 'Done' : (['Open','In Progress','Review'].includes(old.status) ? old.status : 'Open');
      const priority = ['Urgent','High','Medium','Low'].includes(old.priority) ? old.priority : 'Medium';
      const dueDate = normalizeTaskDate(old.dueDate);
      const createdAt = old.createdAt && !Number.isNaN(Date.parse(old.createdAt)) ? new Date(old.createdAt) : new Date();
      const completedAt = old.completedAt && !Number.isNaN(Date.parse(old.completedAt)) ? new Date(old.completedAt) : (status === 'Done' ? createdAt : null);
      await client.query(
        `INSERT INTO tasks (id,title,notes,assigned_to,assigned_to_name,priority,due_date,status,created_by,created_by_name,created_at,completed_at,metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb) ON CONFLICT (id) DO NOTHING`,
        [String(old.id), String(old.title).trim().slice(0,140), String(old.notes || '').slice(0,2000), Number.isSafeInteger(assigned) && assigned > 0 ? assigned : null,
         String(old.assignedToName || ''), priority, dueDate, status, Number.isSafeInteger(creator) && creator > 0 ? creator : null,
         String(old.createdByName || ''), createdAt, completedAt, JSON.stringify(old)]
      );
      migrated++;
    }
    await client.query("INSERT INTO app_meta (key,value) VALUES ('tasks_relational_migration_v1','done') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value");
    await client.query("COMMIT");
    console.log(`Task migration complete: ${migrated} legacy task(s) imported; ${skipped} invalid row(s) skipped. Original JSONB snapshot retained.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Emergency: Owner password bhulay to Render ma OWNER_RESET_PASSWORD set karo
// (optional OWNER_RESET_EMAIL). Server restart par ek vaar j apply thase, ane
// Owner e pehli login par navo password set karvo padse. Pachi variable kadhi nakho.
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
  const hash = await hashPassword(pw);
  await pool.query(
    "UPDATE users SET password_hash = $1, must_change_password = TRUE, active = TRUE, session_version = session_version + 1 WHERE id = $2",
    [hash, q.rows[0].id]
  );
  await pool.query(
    "INSERT INTO app_meta (key, value) VALUES ('owner_reset_fp', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [fp]
  );
  await logActivity(pool, null, "owner_reset", "user", String(q.rows[0].id), `Owner password was reset via OWNER_RESET_PASSWORD (${q.rows[0].name})`);
  console.warn("Owner password reset applied. OWNER_RESET_PASSWORD Render mathi kadhi nakho.");
}

/* ---------------------------------------------------------------------- */
/* Data helpers                                                           */
/* ---------------------------------------------------------------------- */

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
  // ---- One-Time Jobs / Packages tracking ----
  oneTimeJobs: [],
  packages: [],
  clientProfiles: {},        // keyed by mobile (or clientName fallback) -> { location, folderPath }
  calendarEvents: [],        // manual calendar events
  clientIds: {},             // keyed by mobile (or clientName fallback) -> permanent ID, e.g. "CLI-000124"
  platformOptions: ["Instagram", "Facebook", "YouTube", "LinkedIn", "Twitter/X", "Pinterest", "Other"],
  contentProduction: [], shoots: [], designs: [], socialMediaPosts: [], monthlyCycles: [], festivalOrders: [],
  waTemplates: [], waLog: [], tasks: []
};

const dbq = () => (dbContext.getStore() || {}).client || pool;

const APP_DATA_CACHE_TTL_MS = 60000;
let appDataCacheJson = null;
let appDataCacheAt = 0;
let appDataInflight = null;

function invalidateAppDataCache() {
  appDataCacheJson = null;
  appDataCacheAt = 0;
}

function normalizeAppData(raw) {
  return {
    payments: Array.isArray(raw.payments) ? raw.payments : [],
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
    festivalOrders: Array.isArray(raw.festivalOrders) ? raw.festivalOrders : [],
    waTemplates: Array.isArray(raw.waTemplates) ? raw.waTemplates : [],
    waLog: Array.isArray(raw.waLog) ? raw.waLog : [],
    tasks: []
  };
}

async function loadData() {
  const inTx = Boolean(dbContext.getStore());
  if (!inTx && appDataCacheJson && (Date.now() - appDataCacheAt < APP_DATA_CACHE_TTL_MS)) {
    return normalizeAppData(JSON.parse(appDataCacheJson));
  }

  let raw;
  if (inTx) {
    const { rows } = await dbq().query("SELECT data FROM app_data WHERE id = $1", [ROW_ID]);
    raw = rows[0] ? rows[0].data : {};
  } else {
    if (!appDataInflight) {
      appDataInflight = pool.query("SELECT data FROM app_data WHERE id = $1", [ROW_ID])
        .then(({ rows }) => {
          const r = rows[0] ? rows[0].data : {};
          appDataCacheJson = JSON.stringify(r);
          appDataCacheAt = Date.now();
          return appDataCacheJson;
        })
        .finally(() => { appDataInflight = null; });
    }
    const jsonStr = await appDataInflight;
    raw = JSON.parse(jsonStr);
  }

  const data = normalizeAppData(raw);

  // One-time migration: make sure the "Nasto" expense category exists on
  // data that was created before it was added to the defaults.
  if (!data.expenseCategories.some((c) => c.toLowerCase() === "nasto")) {
    data.expenseCategories.push("Nasto");
    if (inTx) await saveData(data);
  }

  // Permanent Client IDs: give every client that has none yet an ID.
  // Existing IDs are never changed or reused.
  if (reconcileClients(data) && inTx) {
    await saveData(data);
  }

  return data;
}

async function saveData(data) {
  reconcileClients(data);
  const db = dbq();
  // Keep the original JSONB task array as a recovery snapshot. Relational tasks
  // are the live source of truth, but unrelated app_data saves must not erase it.
  const legacy = await db.query("SELECT data->'tasks' AS legacy_tasks FROM app_data WHERE id = $1", [ROW_ID]);
  const persisted = { ...data };
  if (Array.isArray(legacy.rows[0]?.legacy_tasks)) persisted.tasks = legacy.rows[0].legacy_tasks;
  else delete persisted.tasks;
  await extractInlineFiles(persisted, db);
  await db.query("UPDATE app_data SET data = $1 WHERE id = $2", [persisted, ROW_ID]);
  invalidateAppDataCache();
}

/* ---------------------------------------------------------------------- */
/* Inline files (data:image/...;base64,...) -> app_files table            */
/* ---------------------------------------------------------------------- */

const INLINE_FILE_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;
const INLINE_MIN_CHARS = 2000; // nana icons ne chhedvana nathi

// Data ma koi pan jagya e moti base64 string hoy to tene app_files ma muki,
// ane string ni jagya e "/api/files/<id>" link muke che. Same file ek j var store thay (hash).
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

// Startup par ek var: juna data ma base64 images hoy to bahar kadhi nakho.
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
    // Safety: images sathe nu original backup ma rakho (delete nahi thatu).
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

// auto: roj no pehlo backup j rakho (bad edit pachi e divas no saacho copy bache).
// manual: aaj no manual backup navo thai jay.
async function runBackup(kind, client = pool) {
  const onConflict = kind === "auto"
    ? "DO NOTHING"
    : "DO UPDATE SET data = EXCLUDED.data, size = EXCLUDED.size, created_at = now()";
  const base = await client.query("SELECT data FROM app_data WHERE id = $1", [ROW_ID]);
  const snapshot = base.rows[0]?.data || {};
  const taskRows = await client.query("SELECT * FROM tasks ORDER BY created_at");
  snapshot.tasks = taskRows.rows.map(taskOut);
  const snapshotJson = JSON.stringify(snapshot);
  await client.query(
    `INSERT INTO app_backups (day, kind, size, data) VALUES ($1::date,$2,$3,$4::jsonb)
     ON CONFLICT (day, kind) ${onConflict}`,
    [istDay(), kind, Buffer.byteLength(snapshotJson), snapshotJson]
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

function computeStatus(totalAmount, paidAmount) {
  const total = Number(totalAmount) || 0;
  const paid = Number(paidAmount) || 0;
  if (paid <= 0) return "Pending";
  if (paid >= total && total > 0) return "Paid";
  return "Partial";
}

function paymentReceiptEntries(p) {
  if (!p) return [];
  if (Array.isArray(p.paymentHistory) && p.paymentHistory.length > 0) {
    return p.paymentHistory
      .map((h) => ({
        id: h.id || "",
        date: String(h.date || p.paidDate || p.date || "").slice(0, 10),
        amount: Number(h.amount) || 0,
        mode: (h.mode || "").toString(),
        note: (h.note || "").toString(),
        addedBy: (h.addedBy || "").toString()
      }))
      .filter((h) => h.amount > 0);
  }
  const paid = Number(p.paidAmount) || 0;
  if (paid > 0) {
    return [{
      id: "PH-legacy",
      date: String(p.paidDate || p.date || "").slice(0, 10),
      amount: paid,
      mode: "",
      note: "",
      addedBy: ""
    }];
  }
  return [];
}

function latestPaidDateOf(history, fallback = "") {
  const dates = (history || [])
    .map((h) => String(h.date || "").slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (dates.length) return dates[dates.length - 1];
  const fb = String(fallback || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(fb) ? fb : "";
}

function normalizePayment(input, existing = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const totalAmount = Number(input.totalAmount ?? existing.totalAmount) || 0;
  const workDate = String(input.date ?? existing.date ?? today).slice(0, 10);
  const inputHasHistory = Array.isArray(input.paymentHistory);
  let paymentHistory = inputHasHistory
    ? input.paymentHistory.map((h) => normalizePaymentHistoryEntry(h)).filter((h) => h.amount > 0)
    : (Array.isArray(existing.paymentHistory) ? existing.paymentHistory.map((h) => normalizePaymentHistoryEntry(h)).filter((h) => h.amount > 0) : []);

  let paidAmount;
  let paidDate = String(input.paidDate ?? existing.paidDate ?? "").slice(0, 10);

  if (inputHasHistory) {
    paidAmount = Math.round(paymentHistory.reduce((s, h) => s + (Number(h.amount) || 0), 0) * 100) / 100;
    paidDate = paidAmount > 0 ? latestPaidDateOf(paymentHistory, paidDate || today) : "";
  } else {
    paidAmount = Number(input.paidAmount ?? existing.paidAmount) || 0;
    const isNew = !existing.id;
    const prevPaid = Number(existing.paidAmount) || 0;

    if (paidAmount <= 0) {
      paymentHistory = [];
      paidDate = "";
    } else {
      const targetPaidDate = paidDate || (isNew ? workDate : today);
      if (isNew && paidAmount > 0 && paymentHistory.length === 0) {
        paymentHistory = [normalizePaymentHistoryEntry({
          date: targetPaidDate,
          amount: paidAmount,
          note: "Initial payment",
          mode: input.mode || ""
        })];
      } else if (!isNew && paymentHistory.length === 0 && prevPaid > 0) {
        paymentHistory = [normalizePaymentHistoryEntry({
          date: existing.paidDate || existing.date || workDate,
          amount: prevPaid,
          note: "Previous payment"
        })];
      }
      if (!isNew && paidAmount > prevPaid + 0.009) {
        const diff = Math.round((paidAmount - prevPaid) * 100) / 100;
        paymentHistory.push(normalizePaymentHistoryEntry({
          date: targetPaidDate,
          amount: diff,
          note: input.paymentNote || "Payment received",
          mode: input.mode || ""
        }));
      } else if (!isNew && paidAmount < prevPaid - 0.009) {
        // Manual downward edit in modal: collapse history cleanly to edited total
        paymentHistory = [normalizePaymentHistoryEntry({
          date: targetPaidDate,
          amount: paidAmount,
          note: "Adjusted payment"
        })];
      }
      paidDate = latestPaidDateOf(paymentHistory, targetPaidDate);
    }
  }

  const pendingAmount = Math.max(Math.round((totalAmount - paidAmount) * 100) / 100, 0);
  const status = input.status && ["Paid", "Partial", "Pending"].includes(input.status) && inputHasHistory === false && Math.abs(paidAmount - (Number(input.paidAmount ?? existing.paidAmount) || 0)) < 0.01
    ? computeStatus(totalAmount, paidAmount)
    : computeStatus(totalAmount, paidAmount);

  return {
    id: existing.id,
    clientId: (existing.clientId || input.clientId || "").toString().trim(),
    clientName: (input.clientName ?? existing.clientName ?? "").toString().trim(),
    mobile: (input.mobile ?? existing.mobile ?? "").toString().trim(),
    businessName: (input.businessName ?? existing.businessName ?? "").toString().trim(),
    instagram: (input.instagram ?? existing.instagram ?? "").toString().trim(),
    workDetails: (input.workDetails ?? existing.workDetails ?? "").toString().trim(),
    category: input.category ?? existing.category ?? "Other",
    date: workDate,
    totalAmount,
    paidAmount,
    pendingAmount,
    status,
    paidDate: paidAmount > 0 ? paidDate : "",
    paymentHistory,
    dueDate: input.dueDate ?? existing.dueDate ?? "",
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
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

function normalizeLead(input, existing = {}) {
  const status = LEAD_STATUSES.includes(input.status)
    ? input.status
    : (existing.status || "New");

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
/* One-Time Jobs / Packages                                               */
/* Both belong directly to a Client (clientMobile / clientName).          */
/* Package has a `type`: "PostReel" (fixed deliverable counts) or         */
/* "Management" (ongoing, platform-wise upload counters).                 */
/* ---------------------------------------------------------------------- */

const JOB_STATUSES = ["Active", "In Progress", "On Hold", "Completed"];
const JOB_PRIORITIES = ["Low", "Medium", "High"];
const PACKAGE_STATUSES = ["Upcoming", "Active", "On Hold", "Completed", "Expired", "Cancelled"];
const BILLING_CYCLES = ["Monthly", "Quarterly", "Half-Yearly", "Yearly", "One-time"];
const DELIVERABLE_CYCLES = ["Month", "Week", "Quarter", "Year", "Total"];
const WORK_KINDS = ["post", "reel", "story"];
const WORK_STATUSES = ["Pending", "In Progress", "Completed"];
const PACKAGE_TYPES = ["PostReel", "Management"];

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

/* ---- Permanent Client IDs (CLI-000001 …) ----------------------------- */
/* Every payment / package / one-time job carries a `clientId`. The ID    */
/* is generated once by the server and never changes, even if the         */
/* client's mobile number or name is edited later.                        */
/* data.clientIds is an alias table: mobile (or name) -> clientId. Old    */
/* and new mobile numbers can both point to the same ID.                  */
// CLIENT_ID_START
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

  // Pass 1: records that already have an ID make sure their current
  // mobile/name points at that ID (this is how a changed mobile is learned).
  records.forEach((r) => {
    const key = recordClientKey(r);
    if (r.clientId && key && !ids[key]) {
      ids[key] = r.clientId;
      changed = true;
    }
  });

  // Pass 2: records without an ID get one (existing client by key, or new).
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

  // Client profiles are stored under the permanent ID (not mobile/name).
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

// When a record is edited and its mobile/name now matches a DIFFERENT
// existing client, move the record to that client. If the new mobile/name
// is unknown, the record simply keeps its client (contact detail changed).
function retargetClientId(data, oldRec, newRec) {
  const oldKey = recordClientKey(oldRec);
  const newKey = recordClientKey(newRec);
  if (oldKey === newKey) return;
  const mapped = (data.clientIds || {})[newKey];
  if (mapped && mapped !== newRec.clientId) newRec.clientId = mapped;
}
// CLIENT_ID_END

function clientProfileKey(mobile, clientName) {
  return (mobile || clientName || "").toString().trim();
}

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

// ONE-TIME JOB — a single, non-recurring task for a client.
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
    // Optional multi-unit progress (e.g. "10 Banners")
    totalUnits: Number(input.totalUnits ?? existing.totalUnits ?? 0) || 0,
    doneUnits: Number(input.doneUnits ?? existing.doneUnits ?? 0) || 0,
    // Payment
    totalAmount,
    paymentHistory,
    paidAmount,
    pendingAmount,
    paymentStatus,
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

function normalizeCounterPair(input) {
  return {
    total: Number(input?.total) || 0,
    done: Number(input?.done) || 0
  };
}

// A single piece of delivered work (post / reel / story) inside a Post & Reel package.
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

// One upload/post a team member logged for a Management package.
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

const AD_TYPES = ["Reel Boost", "Post Boost", "Ad Campaign"];
const AD_PLATFORMS = ["Meta (Instagram & Facebook)", "Instagram", "Facebook", "YouTube", "Google"];
const AD_STATUSES = ["Scheduled", "Running", "Paused", "Completed"];

// One ad / boost the agency runs for the client (e.g. Meta reel boost).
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

// PACKAGE — flat, belongs directly to a Client. type = "PostReel" tracks
// fixed Posts/Reels/Stories counts; type = "Management" tracks per-platform
// upload counters against the fixed platform master list.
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
    businessName: (input.businessName ?? existing.businessName ?? "").toString().trim(),
    instagram: (input.instagram ?? existing.instagram ?? "").toString().trim(),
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
    autoGenerateDeliverables: input.autoGenerateDeliverables !== undefined ? !!input.autoGenerateDeliverables : (existing.autoGenerateDeliverables !== false),
    createdAt: existing.createdAt || new Date().toISOString()
  };

  if (type === "Management") {
    const uploads = Array.isArray(input.uploads)
      ? input.uploads.map((u) => normalizeUpload(u, u))
      : (Array.isArray(existing.uploads) ? existing.uploads : []);
    const prevUploads = Array.isArray(existing.uploads) ? existing.uploads : [];
    const exRows = Array.isArray(existing.platforms) ? existing.platforms : [];
    const rows = Array.isArray(input.platforms) ? input.platforms.map(normalizePlatformRow) : exRows;

    // Platform counters = logged uploads + any older manually entered number (legacy).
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
    const handlingScopes = Array.isArray(input.handlingScopes)
      ? input.handlingScopes.map((s) => String(s).trim()).filter(Boolean)
      : (Array.isArray(existing.handlingScopes) ? existing.handlingScopes : []);
    const adsIncluded = input.adsIncluded !== undefined ? !!input.adsIncluded : !!existing.adsIncluded;
    const clientAdBudget = Number(input.clientAdBudget ?? existing.clientAdBudget) || 0;
    const agencyAdFee = Number(input.agencyAdFee ?? existing.agencyAdFee) || 0;
    return {
      ...base, platforms, uploads, ads, handlingScopes, adsIncluded, clientAdBudget, agencyAdFee,
      targets: { posts: t("posts"), reels: t("reels"), stories: t("stories") }
    };
  }

  // PostReel type. "done" is derived from the real work records
  // (completed works + any older manually-entered count kept as legacyDone).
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
    // The old edit form sends a typed "done" number: keep the difference as legacy.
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
    festivalPosts: deliverable("festivalPosts", "festival_post"),
    works
  };
}

// Derived, never stored.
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
/* Derived data builders                                                  */
/* ---------------------------------------------------------------------- */

function buildClients(payments, clientIds = {}) {
  const map = new Map();
  payments.forEach((p) => {
    const key = p.clientId || p.mobile || p.clientName;
    if (!map.has(key)) {
      map.set(key, {
        clientKey: key,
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
    // Keep most recent contact info (a client's mobile/name may change)
    if (p.clientName) c.clientName = p.clientName;
    if (p.mobile) c.mobile = p.mobile;
    if (p.businessName) c.businessName = p.businessName;
    if (p.instagram) c.instagram = p.instagram;
  });
  return Array.from(map.values()).sort((a, b) => b.totalBusiness - a.totalBusiness);
}

function buildDashboard(payments, monthKey) {
  // Dropdown should always list the full current year (Jan–Dec) so every
  // month is selectable even before it has any payments, plus any other
  // months that actually have data (work date OR paid date).
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthKey = `${currentYear}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${currentYear}-${String(i + 1).padStart(2, "0")}`);
  const dataMonths = Array.from(new Set(
    payments.flatMap((p) => [
      (p.date || "").slice(0, 7),
      (p.paidDate || "").slice(0, 7),
      ...paymentReceiptEntries(p).map((h) => (h.date || "").slice(0, 7))
    ]).filter(Boolean)
  ));
  const availableMonths = Array.from(new Set([...yearMonths, ...dataMonths])).sort((a, b) => b.localeCompare(a));

  let selectedMonth;
  if (monthKey === "all") selectedMonth = "all";
  else if (monthKey) selectedMonth = monthKey;
  else selectedMonth = currentMonthKey;

  const billedInMonth = selectedMonth === "all"
    ? payments
    : payments.filter((p) => (p.date || "").slice(0, 7) === selectedMonth);

  const totalBusiness = billedInMonth.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);

  // Cash received is counted in the month of ACTUAL paidDate (paymentHistory[].date),
  // so a previous-month invoice paid this month shows up as RECEIVED in this month!
  const receivedInMonth = (p, m) => {
    const entries = paymentReceiptEntries(p);
    if (m === "all") return entries.reduce((s, h) => s + (Number(h.amount) || 0), 0);
    return entries.filter((h) => (h.date || "").slice(0, 7) === m).reduce((s, h) => s + (Number(h.amount) || 0), 0);
  };
  const paidUpToMonth = (p, m) => {
    const entries = paymentReceiptEntries(p);
    if (m === "all") return entries.reduce((s, h) => s + (Number(h.amount) || 0), 0);
    return entries.filter((h) => (h.date || "").slice(0, 7) <= m).reduce((s, h) => s + (Number(h.amount) || 0), 0);
  };

  const received = payments.reduce((sum, p) => sum + receivedInMonth(p, selectedMonth), 0);

  // Pending includes current-month unpaid balances + carry-forward unpaid from previous months
  // as of the end of selectedMonth.
  const pendingRows = payments.map((p) => {
    const workM = (p.date || "").slice(0, 7);
    if (selectedMonth !== "all" && workM && workM > selectedMonth) return { p, rem: 0, carry: false };
    const rem = Math.max((Number(p.totalAmount) || 0) - paidUpToMonth(p, selectedMonth), 0);
    const carry = selectedMonth !== "all" && Boolean(workM) && workM < selectedMonth && rem > 0;
    return { p, rem, carry };
  }).filter((x) => x.rem > 0);

  const pending = pendingRows.reduce((sum, x) => sum + x.rem, 0);
  const carryForwardPending = pendingRows.filter((x) => x.carry).reduce((sum, x) => sum + x.rem, 0);

  // Relevant rows for this month: billed in month, paid in month, OR carried-forward pending
  const scoped = selectedMonth === "all"
    ? payments
    : payments.filter((p) => {
        const workM = (p.date || "").slice(0, 7);
        if (workM === selectedMonth) return true;
        if (receivedInMonth(p, selectedMonth) > 0) return true;
        if (workM && workM < selectedMonth && (Number(p.pendingAmount) || 0) > 0) return true;
        return false;
      });

  const clientKeys = new Set(scoped.map((p) => p.clientId || p.mobile || p.clientName));
  const totalClients = clientKeys.size;

  const monthlyBusiness = payments.reduce((sum, p) => sum + receivedInMonth(p, currentMonthKey), 0);

  const todayStr = now.toISOString().slice(0, 10);
  const todaysCollection = payments.reduce((sum, p) => {
    return sum + paymentReceiptEntries(p)
      .filter((h) => h.date === todayStr)
      .reduce((s, h) => s + (Number(h.amount) || 0), 0);
  }, 0);
  const todaysPending = payments
    .filter((p) => p.date === todayStr)
    .reduce((sum, p) => sum + (Number(p.pendingAmount) || 0), 0);

  const paymentProgress = totalBusiness > 0 ? Math.round((received / totalBusiness) * 100) : (received > 0 ? 100 : 0);

  const recentPayments = [...scoped]
    .sort((a, b) => new Date(b.paidDate || b.createdAt || b.date) - new Date(a.paidDate || a.createdAt || a.date))
    .slice(0, 6);

  const upcomingDue = pendingRows
    .map((x) => x.p)
    .filter((p) => p.pendingAmount > 0 && p.dueDate)
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))
    .slice(0, 6);

  const statusCounts = { Paid: 0, Partial: 0, Pending: 0 };
  scoped.forEach((p) => {
    if (statusCounts[p.status] !== undefined) statusCounts[p.status] += 1;
  });

  // Monthly income trend attributes cash received strictly to the paidDate month.
  const monthlyIncome = {};
  payments.forEach((p) => {
    paymentReceiptEntries(p).forEach((h) => {
      const key = (h.date || "").slice(0, 7);
      if (!key) return;
      monthlyIncome[key] = (monthlyIncome[key] || 0) + (Number(h.amount) || 0);
    });
  });

  const categoryTotals = {};
  billedInMonth.forEach((p) => {
    categoryTotals[p.category] = (categoryTotals[p.category] || 0) + (Number(p.totalAmount) || 0);
  });

  return {
    selectedMonth,
    availableMonths,
    totalBusiness,
    received,
    pending,
    carryForwardPending,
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

/* ---------------------------------------------------------------------- */
/* Overview — 100% computed analytics layer.                             */
/* Never stores its own numbers: everything below is derived live from   */
/* One-Time Jobs (payments), Packages (+ their payment history) and      */
/* Leads, so it automatically reflects any change to those records.      */
/* ---------------------------------------------------------------------- */

function clientKeyOfPayment(p) {
  return (p.clientId || p.mobile || p.clientName || "").toString().trim();
}
function clientKeyOfPackage(pkg) {
  return (pkg.clientId || pkg.clientMobile || pkg.clientName || "").toString().trim();
}

// Whole-month difference between two YYYY-MM-DD strings, rounded up to at
// least 1 — used to bucket packages by sold duration (1 Month, 2 Months…)
// and to spread a package's total value into a monthly-equivalent (MRR).
function monthSpan(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start) || isNaN(end)) return null;
  let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  const dayAdjust = end.getDate() >= start.getDate() ? 0 : -1;
  months += dayAdjust;
  return Math.max(months, 1);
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

  /* ---------------- Clients (union across One-Time Jobs + Packages) --- */
  const oneTimeClientKeys = new Set(payments.map(clientKeyOfPayment).filter(Boolean));
  const packageClientKeys = new Set(packages.map(clientKeyOfPackage).filter(Boolean));
  const allClientKeys = new Set([...oneTimeClientKeys, ...packageClientKeys]);
  const oneTimeOnlyKeys = new Set([...oneTimeClientKeys].filter((k) => !packageClientKeys.has(k)));

  const firstSeen = new Map();
  payments.forEach((p) => {
    const key = clientKeyOfPayment(p);
    if (!key) return;
    const d = p.date || (p.createdAt || "").slice(0, 10);
    if (!firstSeen.has(key) || d < firstSeen.get(key)) firstSeen.set(key, d);
  });
  packages.forEach((p) => {
    const key = clientKeyOfPackage(p);
    if (!key) return;
    const d = p.startDate || (p.createdAt || "").slice(0, 10);
    if (!firstSeen.has(key) || d < firstSeen.get(key)) firstSeen.set(key, d);
  });
  const newClientsThisMonth = Array.from(firstSeen.values()).filter((d) => (d || "").slice(0, 7) === currentMonthKey).length;

  /* ---------------- Income split (One-Time vs Package), scoped -------- */
  const oneTimeIncome = payments.reduce((sum, p) => {
    return sum + paymentReceiptEntries(p)
      .filter((h) => inScope(h.date))
      .reduce((s, h) => s + (Number(h.amount) || 0), 0);
  }, 0);

  const packageIncome = packages.reduce((sum, pkg) => {
    return sum + (pkg.paymentHistory || [])
      .filter((h) => inScope(h.date))
      .reduce((s, h) => s + (Number(h.amount) || 0), 0);
  }, 0);

  // MRR — active packages' total value spread evenly across their sold
  // duration, summed. Packages without a usable end date are ignored.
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

  /* ---------------- Completion status ---------------------------------- */
  // One-Time Jobs don't carry a separate "job status" field — payment
  // status doubles as the job lifecycle: Paid = Completed, anything else
  // (Partial/Pending) = Active/Running.
  const totalJobs = payments.length;
  const jobsCompleted = payments.filter((p) => p.status === "Paid").length;
  const jobsActive = totalJobs - jobsCompleted;
  const packagesCompleted = packages.filter((p) => p.status === "Completed").length;
  const packagesRunning = packages.filter((p) => p.status === "Active").length;

  /* ---------------- Package duration breakdown -------------------------- */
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

  /* ---------------- One-Time -> Package upsell funnel -------------------- */
  const convertedKeys = new Set([...oneTimeClientKeys].filter((k) => packageClientKeys.has(k)));
  const upsellPct = oneTimeClientKeys.size ? Math.round((convertedKeys.size / oneTimeClientKeys.size) * 100) : 0;

  const packageCountByClient = new Map();
  packages.forEach((pkg) => {
    const key = clientKeyOfPackage(pkg);
    if (!key) return;
    packageCountByClient.set(key, (packageCountByClient.get(key) || 0) + 1);
  });
  const repeatClients = Array.from(packageCountByClient.values()).filter((n) => n >= 2).length;
  const repeatPackagePct = packageClientKeys.size ? Math.round((repeatClients / packageClientKeys.size) * 100) : 0;

  /* ---------------- Income by service (category), scoped ---------------- */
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

  /* ---------------- Business health signals ------------------------------ */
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
      const diff = firstDay.getDate() - day + (day === 0 ? -6 : 1); // Monday start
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
    "Category", "Date", "Paid Date", "Total", "Paid", "Pending", "Status", "Due Date", "Notes"
  ];
  const rows = payments.map((p) => [
    p.id, p.clientName, p.mobile, p.businessName, p.instagram, p.workDetails,
    p.category, p.date, p.paidDate || "", p.totalAmount, p.paidAmount, p.pendingAmount, p.status, p.dueDate, p.notes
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
/* File upload (for restore)                                              */
/* ---------------------------------------------------------------------- */

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });

/* ---------------------------------------------------------------------- */
/* Home page                                                              */
/* ---------------------------------------------------------------------- */

app.get("/", async (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/healthz", (req, res) => {
  res.status(dbReady ? 200 : 503).json({ ok: dbReady });
});

// Gate every /api/* call on the database actually being connected, so a
// DB outage returns a clear 503 immediately instead of every route
// hanging on a query that will never resolve.
app.use("/api", (req, res, next) => {
  if (!dbReady) {
    return res.status(503).json({ error: "Database is not connected yet. Try again shortly." });
  }
  next();
});

/* ---------------------------------------------------------------------- */
/* API guard: role check (server par) -> row lock -> activity log         */
/* ---------------------------------------------------------------------- */

// Never send internal / database error text to the browser (log it instead).
app.use("/api", (req, res, next) => {
  const orig = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body.error === "string" &&
        !/^(Database is not connected|Bijo user|Pehla navo)/.test(body.error)) {
      console.error("API " + res.statusCode + " " + req.method + " " + req.path + ": " + body.error);
      body = { ...body, error: "Server error. Pharithi try karo." };
    }
    return orig(body);
  };
  next();
});

function validateRolePermissions(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const allowed = new Set([...new Set(Object.values(ACCESS).flatMap(x => Object.keys(x))), "tasks", "my_finance"]);
  const clean = {};
  for (const [module, value] of Object.entries(input)) {
    if (!allowed.has(module) || !value || typeof value !== "object" || Array.isArray(value)) return null;
    clean[module] = {};
    for (const action of ["view", "create", "edit", "delete", "manage"]) {
      if (value[action] !== undefined && typeof value[action] !== "boolean") return null;
      clean[module][action] = value[action] === true;
    }
  }
  return clean;
}
async function allowedClientKeys(user) {
  if (user.role === "owner" || user.client_scope_mode !== "selected") return null;
  const rows = (await pool.query("SELECT client_key FROM aos_user_client_access WHERE user_id=$1", [user.id])).rows;
  return new Set(rows.map(r => String(r.client_key)));
}
function recordClientAliases(x) {
  if (!x || typeof x !== "object") return [];
  const values = [x.clientKey, x.clientId, x.clientMobile, x.mobile, x.clientName];
  if (x.mobile && x.name) values.push(x.name); // lead/contact shape
  return [...new Set(values.map(v => String(v || "").trim()).filter(Boolean))];
}
function recordClientKey(x) { return recordClientAliases(x)[0] || ""; }
function clientAllowed(x, keys, inherited=[]) {
  if (keys === null) return true;
  const aliases = [...new Set([...inherited, ...recordClientAliases(x)])];
  // Unlinked agency-wide records remain visible; linked records are strictly scoped.
  if (!aliases.length) return true;
  return aliases.some(k => keys.has(k));
}
function filterClientScopedResponse(path, body, keys) {
  if (keys === null || body == null) return body;
  if (path === "/client-profiles" && body && typeof body === "object" && !Array.isArray(body)) {
    const out = {};
    for (const [k,v] of Object.entries(body)) if (keys.has(String(k))) out[k]=v;
    return out;
  }
  const walk = (value, inherited=[]) => {
    if (Array.isArray(value)) return value.map(v => walk(v,inherited)).filter(v => v !== undefined);
    if (!value || typeof value !== "object") return value;
    const aliases = [...new Set([...inherited, ...recordClientAliases(value)])];
    const isLinked = recordClientAliases(value).length > 0;
    if (isLinked && !aliases.some(k => keys.has(k))) return undefined;
    const out = {};
    for (const [k,v] of Object.entries(value)) {
      const filtered = walk(v, aliases);
      if (filtered !== undefined) out[k]=filtered;
    }
    return out;
  };
  return walk(body);
}
function findRecordWithClientContext(value, id, inherited=[]) {
  if (Array.isArray(value)) {
    for (const item of value) { const found=findRecordWithClientContext(item,id,inherited); if(found) return found; }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const aliases=[...new Set([...inherited,...recordClientAliases(value)])];
  if (String(value.id ?? "") === String(id)) return { record:value, aliases };
  for (const child of Object.values(value)) { const found=findRecordWithClientContext(child,id,aliases); if(found) return found; }
  return null;
}
function findFileScopes(value, fileId, inherited=[]) {
  const target = "/api/files/" + String(fileId);
  if (typeof value === "string") return value.includes(target) ? [inherited] : [];
  if (Array.isArray(value)) return value.flatMap(item => findFileScopes(item, fileId, inherited));
  if (!value || typeof value !== "object") return [];
  const aliases = [...new Set([...inherited, ...recordClientAliases(value)])];
  return Object.values(value).flatMap(child => findFileScopes(child, fileId, aliases));
}
const CLIENT_SCOPED_PATH = /^\/(payments|clients|leads|calendar|calendar-events|client-profiles|one-time-jobs|packages|work|production|shoots|designs|social-media|social-management|monthly-cycles|festival-orders)(\/|$)/;
async function assertClientScopeRequest(req, keys) {
  if (keys === null || !CLIENT_SCOPED_PATH.test(req.path)) return true;
  const safeRead = SAFE_METHODS.has(req.method);
  const data = await loadData();
  // Client profile/detail paths use a client key rather than a row ID.
  const clientPath = req.path.match(/^\/(?:clients|client-profiles)\/([^/]+)/);
  if (clientPath) {
    const decoded=decodeURIComponent(clientPath[1]);
    if (keys.has(decoded)) return true;
    const match=buildClients(data.payments||[],data.clientIds||{}).find(c=>String(c.clientId||"")===decoded || String(c.clientKey||"")===decoded || String(c.mobile||"")===decoded);
    if (match && [match.clientKey,match.clientId,match.mobile,match.clientName].filter(Boolean).some(v=>keys.has(String(v)))) return true;
    return false;
  }
  // For nested routes, the first ID is normally the parent package/cycle/shoot.
  const parts=req.path.split("/").filter(Boolean);
  const candidates=[];
  if (parts.length>1) candidates.push(parts[1]);
  // Collection GETs have no resource ID; their response is filtered record-by-record.
  if (safeRead && !candidates.length) return true;
  for (const id of candidates) {
    const found=findRecordWithClientContext(data,id);
    if (found && found.aliases.length) return found.aliases.some(k=>keys.has(k));
    if (found && req.path.startsWith("/calendar-events/")) return true;
  }
  // Try a child entity ID for routes whose first parameter is not a client row.
  for (const id of candidates.slice(1)) {
    const found=findRecordWithClientContext(data,id);
    if (found && found.aliases.length) return found.aliases.some(k=>keys.has(k));
    if (found && req.path.startsWith("/calendar-events/")) return true;
  }
  const incoming=recordClientAliases(req.body);
  if (incoming.length) return incoming.some(k=>keys.has(k));
  // A safe read to a collection-like endpoint may not expose a single row ID.
  if (safeRead) return true;
  // Creating an unlinked, agency-wide calendar event is permitted; client-bound creates are checked above.
  if (req.path === "/calendar-events") return true;
  // For other client resource writes, no identity means we cannot prove ownership.
  return false;
}
async function effectivePermissions(user) {
  if (user.role === "owner") {
    const all = {};
    for (const m of [...new Set(Object.values(ACCESS).flatMap(x => Object.keys(x)).concat(["tasks", "my_finance"]))]) all[m] = { view:true, create:true, edit:true, delete:true, manage:true };
    return all;
  }
  if (user.role_id) {
    const r = (await pool.query("SELECT permissions FROM aos_roles WHERE id=$1", [user.role_id])).rows[0];
    if (r && r.permissions) return r.permissions;
  }
  const old = ACCESS[user.role] || {};
  const out = {};
  for (const [m, level] of Object.entries(old)) out[m] = level === F
    ? { view:true, create:true, edit:true, delete:true, manage:true }
    : { view:true, create:false, edit:false, delete:false, manage:false };
  // Preserve the pre-existing task experience for users not yet migrated to a role_id.
  out.tasks = { view:true, create:true, edit:true, delete:true, manage:user.role === "manager" };
  return out;
}
function permissionAction(method, pathname="") {
  if (pathname === "/restore") return "manage";
  if (["GET","HEAD","OPTIONS"].includes(method)) return "view";
  if (method === "POST") return "create";
  if (["PUT","PATCH"].includes(method)) return "edit";
  if (method === "DELETE") return "delete";
  return "manage";
}
async function userCan(user, module, action) {
  if (user.role === "owner") return true;
  const p = user.permissions || await effectivePermissions(user);
  const modulePerms = p[module];
  if (!modulePerms) return false;
  // Manage is an independent oversight capability: it opens the module and its
  // overview, but does not silently grant Create/Edit/Delete. Client scope stays enforced.
  return !!(modulePerms[action] === true ||
    (action === "view" && modulePerms.manage === true) ||
    (action === "view" && modulePerms === V) || modulePerms === F);
}
app.get("/api/me", async (req, res) => {
  const u = req.user;
  const permissions = await effectivePermissions(u);
  const clients = (await pool.query("SELECT client_key FROM aos_user_client_access WHERE user_id=$1 ORDER BY client_key", [u.id])).rows.map(x => x.client_key);
  res.json({ id:u.id, name:u.name, email:u.email, role:u.role, roleId:u.role_id || null, access:ACCESS[u.role] || {}, permissions, clientScope:{ mode: u.client_scope_mode || "all", clients } });
});

// API authorization: each action is independent; unknown routes remain denied.
app.use("/api", async (req, res, next) => {
  try {
    const need = resolveModule(req);
    if (need !== AUTH) {
      if (!need) return res.status(403).json({ error: "Route access denied." });
      const action = permissionAction(req.method, req.path);
      if (!(await userCan(req.user, need, action))) return res.status(403).json({ error: "Aa action mate permission nathi." });
      // Financial fields embedded in Work/Calendar records still require explicit Payments write access.
      if (need !== "payments" && !SAFE_METHODS.has(req.method) && containsMoneyInput(req.body)) {
        const allowZeroWork = /^\/work-engine\/items(\/|$)/.test(req.path) && !containsBillableWorkMoney(req.body);
        if (!allowZeroWork) {
          const moneyAction = req.method === "DELETE" ? "delete" : action;
          if (!(await userCan(req.user,"payments",moneyAction))) return res.status(403).json({error:"Financial fields mate Payments permission joie."});
        }
      }
    } else if (/^\/files\/f_[a-f0-9]{32}$/.test(req.path)) {
      const fid = req.path.split("/").pop();
      const finOwner = (await pool.query("SELECT 1 FROM finance_attachments WHERE app_file_id = $1 AND user_id = $2 LIMIT 1", [fid, req.user.id]).catch(() => ({ rowCount: 0 }))).rowCount > 0;
      if (!finOwner && !(await userCan(req.user,"clients","view")) && !(await userCan(req.user,"work","view"))) {
        return res.status(403).json({error:"File access denied."});
      }
      if (finOwner) return next();
    }
    const keys = await allowedClientKeys(req.user);
    req.clientScopeKeys = keys;
    if (keys !== null) {
      if (/^\/(activity|backups?|backup|restore)(\/|$)/.test(req.path)) {
        return res.status(403).json({ error: "Aa audit/backup endpoint client-scoped access ma available nathi." });
      }
      if (req.path === "/files/" || /^\/files\//.test(req.path)) {
        if (!(await userCan(req.user,"clients","view")) && !(await userCan(req.user,"work","view"))) return res.status(403).json({error:"File access denied."});
        const fileId = req.path.split("/").pop();
        const fileData = await loadData();
        const refs = findFileScopes(fileData, fileId);
        let allowed = refs.length && refs.some(aliasSet => aliasSet.length === 0 || aliasSet.some(key => keys.has(key)));
        if (!allowed) {
          const wfRes = await pool.query(
            `SELECT w.client_key, w.client_id, w.client_mobile, w.client_name
             FROM work_files wf JOIN work_items w ON w.id = wf.work_id
             WHERE wf.app_file_id = $1`, [fileId]
          );
          if (wfRes.rows.some(r => !r.client_key || [r.client_key, r.client_id, r.client_mobile, r.client_name].filter(Boolean).some(k => keys.has(String(k))))) {
            allowed = true;
          }
        }
        if (!allowed) return res.status(404).json({error:"File not found."});
      }
      if (!(await assertClientScopeRequest(req, keys))) return res.status(404).json({error:"Record not found."});
      const orig = res.json.bind(res);
      res.json = (body) => {
        body = filterClientScopedResponse(req.path, body, keys);
        if (!canMoney(req.user) && /^\/(clients|packages|one-time-jobs|calendar|festival-orders|work-engine)/.test(req.path)) body=stripMoney(req.path, body);
        return orig(body);
      };
    } else if (!canMoney(req.user)) {
      const orig = res.json.bind(res);
      res.json = (body) => orig(stripMoney(req.path, body));
    }
    next();
  } catch (e) { console.error("Permission check failed", e); res.status(500).json({error:"Permission check failed."}); }
});

// ---- Custom role and client access APIs (Owner only) -------------------
function ownerOnly(req,res,next){ if(req.user.role!=="owner") return res.status(403).json({error:"Owner access required."}); next(); }
app.get("/api/roles", ownerOnly, async (req,res)=>{
  const rows=(await pool.query("SELECT id,slug,name,permissions,is_system,created_at,updated_at FROM aos_roles ORDER BY is_system DESC,name")).rows;
  res.json(rows);
});
app.post("/api/roles", ownerOnly, async (req,res)=>{
  try {
    const name=String(req.body.name||"").trim().slice(0,80);
    const slug=String(req.body.slug||name.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"")||("custom_"+Date.now().toString(36))).slice(0,60);
    const permissions=req.body.permissions;
    if(!name || !/^[a-z0-9_]+$/.test(slug) || !permissions || typeof permissions!=="object" || Array.isArray(permissions)) return res.status(400).json({error:"Valid role name and permissions required."});
    const cleanPermissions=validateRolePermissions(permissions);
    if(!cleanPermissions) return res.status(400).json({error:"Invalid permission matrix. Check module names and boolean permission values."});
    const {rows}=await pool.query("INSERT INTO aos_roles(slug,name,permissions) VALUES($1,$2,$3) RETURNING *",[slug,name,JSON.stringify(cleanPermissions)]);
    res.status(201).json(rows[0]);
  } catch(e){ if(e.code==="23505") return res.status(409).json({error:"Role slug already exists."}); res.status(500).json({error:"Could not create role."}); }
});
app.put("/api/roles/:id", ownerOnly, async(req,res)=>{
  try {
    const id=Number(req.params.id); const old=(await pool.query("SELECT * FROM aos_roles WHERE id=$1",[id])).rows[0];
    if(!old) return res.status(404).json({error:"Role not found."});
    if(old.is_system) return res.status(403).json({error:"System roles are protected. Duplicate to customize."});
    const name=String(req.body.name||old.name).trim().slice(0,80);
    const permissions=req.body.permissions===undefined ? old.permissions : validateRolePermissions(req.body.permissions);
    if(!name || !permissions) return res.status(400).json({error:"Invalid role name or permission matrix."});
    const {rows}=await pool.query("UPDATE aos_roles SET name=$1,permissions=$2,updated_at=now() WHERE id=$3 RETURNING *",[name,JSON.stringify(permissions),id]);
    await pool.query("UPDATE users SET session_version=session_version+1 WHERE role_id=$1",[id]); authUserCache.clear(); res.json(rows[0]);
  }catch(e){res.status(500).json({error:"Could not update role."});}
});
app.delete("/api/roles/:id", ownerOnly, async(req,res)=>{
  const id=Number(req.params.id); const r=(await pool.query("SELECT is_system FROM aos_roles WHERE id=$1",[id])).rows[0];
  if(!r) return res.status(404).json({error:"Role not found."}); if(r.is_system) return res.status(403).json({error:"System role cannot be deleted."});
  if((await pool.query("SELECT 1 FROM users WHERE role_id=$1 LIMIT 1",[id])).rowCount) return res.status(409).json({error:"Role is assigned to members."});
  await pool.query("DELETE FROM aos_roles WHERE id=$1",[id]); res.json({ok:true});
});
app.get("/api/users/:id/access", ownerOnly, async(req,res)=>{
  const id=Number(req.params.id); const u=(await pool.query("SELECT id,role,role_id,client_scope_mode FROM users WHERE id=$1",[id])).rows[0]; if(!u)return res.status(404).json({error:"Member not found."});
  const clients=(await pool.query("SELECT client_key FROM aos_user_client_access WHERE user_id=$1 ORDER BY client_key",[id])).rows.map(x=>x.client_key);
  res.json({user:u,permissions:await effectivePermissions(u),clientKeys:clients,clientScope:u.client_scope_mode||"all"});
});
app.put("/api/users/:id/access", ownerOnly, async(req,res)=>{
  const id=Number(req.params.id); const u=(await pool.query("SELECT id,role FROM users WHERE id=$1",[id])).rows[0]; if(!u)return res.status(404).json({error:"Member not found."}); if(u.role==="owner")return res.status(403).json({error:"Owner access is immutable."});
  const roleId=req.body.roleId===null?null:Number(req.body.roleId);
  const scopeMode=req.body.clientScopeMode === "selected" ? "selected" : req.body.clientScopeMode === "all" ? "all" : null;
  const clientKeys=Array.isArray(req.body.clientKeys)?[...new Set(req.body.clientKeys.map(x=>String(x).trim().slice(0,240)).filter(Boolean))]:[];
  if(roleId!==null) {
    const roleRow=(await pool.query("SELECT slug FROM aos_roles WHERE id=$1",[roleId])).rows[0];
    if(!roleRow)return res.status(400).json({error:"Role not found."});
    if(roleRow.slug === "owner")return res.status(400).json({error:"Owner template cannot be assigned to a team member."});
  }
  if(!scopeMode)return res.status(400).json({error:"Client scope mode must be all or selected."});
  // Expand each selected canonical client key to all known aliases for reliable filtering.
  const d=await loadData(); const allClients=buildClients(d.payments,d.clientIds||{}); const expanded=new Set();
  for(const key of clientKeys){
    expanded.add(key);
    const c=allClients.find(x=>String(x.clientKey||x.clientId||x.mobile||x.clientName)===key);
    if(c) {
      if(c.clientId) expanded.add(String(c.clientId).trim());
      if(c.mobile) expanded.add(String(c.mobile).trim());
      if(c.clientName && allClients.filter(x=>String(x.clientName||"").trim().toLowerCase()===String(c.clientName).trim().toLowerCase()).length===1) expanded.add(String(c.clientName).trim());
    }
  }
  const db=await pool.connect(); try{await db.query("BEGIN"); await db.query("UPDATE users SET role_id=$1,client_scope_mode=$2,session_version=session_version+1 WHERE id=$3",[roleId,scopeMode,id]); await db.query("DELETE FROM aos_user_client_access WHERE user_id=$1",[id]); if(scopeMode==="selected") for(const key of expanded) await db.query("INSERT INTO aos_user_client_access(user_id,client_key) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,key]); await db.query("COMMIT"); res.json({ok:true,requiresRelogin:true});}catch(e){await db.query("ROLLBACK");res.status(500).json({error:"Could not update member access."});}finally{db.release();}
});

// ---- Team management (Owner only: module "team") ----------------------
const TEAM_ROLES = ROLES.filter((r) => r !== "owner");
function tempPassword() {
  const a = "abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(10), (b) => a[b % a.length]).join("");
}
const USER_COLS = "id, email, name, role, role_id, client_scope_mode, active, must_change_password, created_at, last_login_at";

app.get("/api/users", ownerOnly, async (req, res) => {
  try {
    res.json((await pool.query(`SELECT ${USER_COLS}, (SELECT name FROM aos_roles WHERE id=users.role_id) AS assigned_role_name FROM users ORDER BY id`)).rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/users", ownerOnly, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const role = String(req.body.role || "");
    if (!name) return res.status(400).json({ error: "Naam jaruri che." });
    if (!validEmail(email)) return res.status(400).json({ error: "Sacho email nakho." });
    if (!TEAM_ROLES.includes(role)) return res.status(400).json({ error: "Role sacho nathi." });
    const temp = tempPassword();
    const { rows } = await pool.query(
      `INSERT INTO users (email, name, role, password_hash, must_change_password) VALUES ($1,$2,$3,$4,TRUE) RETURNING ${USER_COLS}`,
      [email, name, role, await hashPassword(temp)]
    );
    await logActivity(pool, req.user, "user_created", "user", String(rows[0].id), `${req.user.name} added ${name} (${role})`);
    res.status(201).json({ user: rows[0], tempPassword: temp });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Aa email thi member pehla thi che." });
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/users/:id", ownerOnly, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const t = (await pool.query("SELECT id, name, role, active FROM users WHERE id = $1", [id])).rows[0];
    if (!t) return res.status(404).json({ error: "Member malyo nahi." });
    if (t.role === "owner" || id === req.user.id) return res.status(400).json({ error: "Owner (ane potani jaat) ne aahiya thi badli nathi shakatu." });
    const sets = [], vals = [];
    if (req.body.role !== undefined) {
      if (!TEAM_ROLES.includes(req.body.role)) return res.status(400).json({ error: "Role sacho nathi." });
      vals.push(req.body.role); sets.push(`role = $${vals.length}`);
    }
    if (req.body.active !== undefined) { vals.push(!!req.body.active); sets.push(`active = $${vals.length}`); }
    if (!sets.length) return res.status(400).json({ error: "Kai badalvanu nathi." });
    sets.push("session_version = session_version + 1");
    vals.push(id);
    const { rows } = await pool.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${vals.length} RETURNING ${USER_COLS}`, vals);
    authUserCache.clear();
    await logActivity(pool, req.user, "user_updated", "user", String(id), `${req.user.name} updated ${t.name}: ${Object.entries(req.body).map(([k, v]) => k + "=" + v).join(", ")}`);
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/users/:id/reset-password", ownerOnly, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const t = (await pool.query("SELECT id, name, role FROM users WHERE id = $1", [id])).rows[0];
    if (!t) return res.status(404).json({ error: "Member malyo nahi." });
    if (t.role === "owner") return res.status(400).json({ error: "Owner no password aahiya thi reset nathi thato." });
    const temp = tempPassword();
    await pool.query("UPDATE users SET password_hash = $1, must_change_password = TRUE, session_version = session_version + 1 WHERE id = $2", [await hashPassword(temp), id]);
    authUserCache.clear();
    await logActivity(pool, req.user, "password_reset", "user", String(id), `${req.user.name} reset password for ${t.name}`);
    res.json({ tempPassword: temp });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 2) Row lock — darek save (POST/PUT/DELETE) ek pachi ek thay, overwrite na thai.
const dbContext = new AsyncLocalStorage();
const reenterDb = (req, res, next) => dbContext.run({ client: req.dbClient }, next);

const ENTITY_LABEL = {
  payments: "payment", expenses: "expense", leads: "lead", "one-time-jobs": "one-time job",
  packages: "package", "calendar-events": "calendar event", categories: "category",
  "lead-sources": "lead source", "expense-categories": "expense category",
  clients: "client", "festival-orders": "festival order", "client-profiles": "client profile", settings: "settings", restore: "backup", whatsapp: "WhatsApp", backups: "backup"
};
const LIST_OF = {
  payments: "payments", expenses: "expenses", leads: "leads", "one-time-jobs": "oneTimeJobs",
  packages: "packages", "calendar-events": "calendarEvents", "festival-orders": "festivalOrders"
};
const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

function describeEntity(key, o) {
  if (!o) return "";
  switch (key) {
    case "payments": return `${o.clientName || ""} · ${inr(o.totalAmount)}`;
    case "expenses": return `${o.category || ""} · ${inr(o.amount)}`;
    case "leads": return o.name || "";
    case "one-time-jobs":
    case "packages": return `${o.name || ""}${o.clientName ? " (" + o.clientName + ")" : ""}`;
    case "calendar-events": return o.title || "";
    default: return "";
  }
}

const SKIP_DIFF = new Set(["createdAt", "paymentHistory", "platforms", "progress"]);
function diffObjects(before, after) {
  const out = {};
  if (!before || !after || typeof after !== "object") return out;
  for (const k of Object.keys(after)) {
    if (SKIP_DIFF.has(k)) continue;
    const a = JSON.stringify(before[k]);
    const b = JSON.stringify(after[k]);
    if (a !== b && typeof after[k] !== "object") out[k] = [before[k] ?? null, after[k]];
  }
  return out;
}

function buildActivity(req, res, before, relPath) {
  const segs = relPath.split("/").filter(Boolean);
  const key = segs[0];
  const id = segs[1] ? decodeURIComponent(segs[1]) : null;
  const sub = segs[2];
  const body = res.locals.body;
  const label = ENTITY_LABEL[key] || key;

  if (key === "packages") {
    const pkgBody = body && typeof body === "object" ? body : null;
    const KIND = { post: "Post", reel: "Reel", story: "Story" };
    if (sub === "works") {
      const workId = segs[3] ? decodeURIComponent(segs[3]) : null;
      const wBefore = ((before && before.works) || []).find((w) => w.id === workId);
      const list = (pkgBody && pkgBody.works) || [];
      const wAfter = workId ? list.find((w) => w.id === workId) : list[list.length - 1];
      const w = wAfter || wBefore || {};
      const k = KIND[w.kind] || "Work";
      let text;
      if (req.method === "POST") text = `${k} added: ${w.name}`;
      else if (req.method === "DELETE") text = `${k} removed: ${w.name}`;
      else if (wBefore && wAfter && wBefore.status !== wAfter.status) text = wAfter.status === "Completed" ? `${k} completed: ${w.name}` : `${k} marked ${wAfter.status}: ${w.name}`;
      else text = `${k} updated: ${w.name}`;
      return { action: "work_" + req.method.toLowerCase(), entity: "package", entityId: id, summary: text, details: { work: w.name, kind: w.kind, status: w.status } };
    }
    if (sub === "ads") {
      const adId = segs[3] ? decodeURIComponent(segs[3]) : null;
      const list = (pkgBody && pkgBody.ads) || [];
      const a = adId ? list.find((x) => x.id === adId) : list[list.length - 1];
      const b = ((before && before.ads) || []).find((x) => x.id === adId);
      const ad = a || b || {};
      const label = `${ad.type || "Ad"}${ad.title ? ": " + ad.title : ""}`;
      let text = req.method === "POST" ? `Ad added — ${label}` : req.method === "DELETE" ? `Ad removed — ${label}` : `Ad updated — ${label}`;
      if (req.method === "PUT" && b && a && b.status !== a.status) text = `Ad ${a.status.toLowerCase()} — ${label}`;
      return { action: "ad_" + req.method.toLowerCase(), entity: "package", entityId: id, summary: text, details: null };
    }
    if (sub === "uploads") {
      const upId = segs[3] ? decodeURIComponent(segs[3]) : null;
      const list = (pkgBody && pkgBody.uploads) || [];
      const a = upId ? list.find((u) => u.id === upId) : list[list.length - 1];
      const b = ((before && before.uploads) || []).find((u) => u.id === upId);
      const u = a || b || {};
      const k = KIND[u.kind] || "Upload";
      const where = u.platform ? ` on ${u.platform}` : "";
      const text = req.method === "POST" ? `${k} uploaded${where} (${u.count || 1})`
        : req.method === "DELETE" ? `${k} upload removed${where}` : `${k} upload updated${where}`;
      return { action: "upload_" + req.method.toLowerCase(), entity: "package", entityId: id, summary: text, details: null };
    }
    if (sub === "payments") {
      const last = pkgBody && (pkgBody.paymentHistory || []).slice(-1)[0];
      return { action: req.method === "DELETE" ? "payment_removed" : "payment_added", entity: "package", entityId: id, summary: req.method === "DELETE" ? "Payment removed" : `Payment added: ${inr(last && last.amount)}`, details: null };
    }
    if (req.method === "POST") return { action: "create", entity: "package", entityId: (pkgBody && pkgBody.id) || id, summary: `Package created: ${(pkgBody && pkgBody.name) || ""}`, details: null };
    if (req.method === "DELETE") return { action: "delete", entity: "package", entityId: id, summary: `Package deleted: ${(before && before.name) || ""}`, details: null };
    if (req.method === "PUT") {
      const ch = diffObjects(before, pkgBody);
      ["posts", "reels", "stories"].forEach((k) => {
        const a = before && before[k] && before[k].total;
        const b = pkgBody && pkgBody[k] && pkgBody[k].total;
        if (a !== b) ch[k + " quantity"] = [a ?? null, b ?? null];
      });
      return { action: "update", entity: "package", entityId: id, summary: "Package updated", details: Object.keys(ch).length ? { changes: ch } : null };
    }
  }

  if (key === "whatsapp") {
    if (id === "templates") return { action: "update", entity: "WhatsApp", entityId: null, summary: "WhatsApp templates updated", details: null };
    const ents = req.body && Array.isArray(req.body.entries) ? req.body.entries : [];
    const e0 = ents[0] || {};
    return { action: "whatsapp_send", entity: "WhatsApp", entityId: null, summary: `WhatsApp opened for ${e0.name || "client"} (${e0.templateName || "message"})${ents.length > 1 ? " +" + (ents.length - 1) + " more" : ""}`, details: null };
  }

  if (key === "festival-orders") {
    const o = ((req.method === "DELETE" && !sub ? before : body) || before || {});
    const who = o.businessName || o.clientName || id || "";
    let text;
    if (sub === "stage") text = `Festival ${who}: stage → ${o.stage}`;
    else if (sub === "payment") text = req.method === "DELETE" ? `Festival ${who}: payment entry removed` : `Festival ${who}: payment ${inr(req.body && req.body.amount)} received`;
    else if (sub === "posts") text = `Festival ${who}: posts ${o.postsSent}/${o.postsTotal}`;
    else if (req.method === "POST") text = `Festival order created: ${who}`;
    else if (req.method === "DELETE") text = `Festival order deleted: ${who}`;
    else text = `Festival order updated: ${who}`;
    return { action: "festival_" + (sub || req.method.toLowerCase()), entity: "festival order", entityId: o.id || id, summary: text, details: null };
  }

  let action, entityId = id, shown = before;
  if (key === "restore") return { action: "restore", entity: "backup", entityId: null, summary: "restored a backup file", details: null };
  if (key === "settings") return { action: "update", entity: "settings", entityId: null, summary: "updated settings", details: { changes: diffObjects(before, body) } };
  if (sub === "duplicate") { action = "duplicate"; entityId = body && body.id || id; shown = body; }
  else if (sub === "convert") { action = "convert"; shown = body && body.lead; entityId = id; }
  else if (sub === "payments") { action = req.method === "DELETE" ? "remove payment entry" : "add payment entry"; shown = body || before; }
  else if (req.method === "POST") { action = "create"; entityId = (body && body.id) || id; shown = body; }
  else if (req.method === "PUT") { action = "update"; shown = body || before; }
  else if (req.method === "DELETE") { action = "delete"; shown = before; }
  else action = req.method.toLowerCase();

  const desc = describeEntity(key, shown) || (!id && body && body.name) || (segs[1] ? "" : (req.body && req.body.name) || "");
  const idText = entityId && typeof entityId === "string" ? ` ${entityId}` : "";
  const summary = `${action} ${label}${idText}${desc ? " (" + desc + ")" : ""}`.trim();
  const changes = action === "update" ? diffObjects(before, body) : null;
  return { action, entity: label, entityId: entityId || null, summary, details: changes && Object.keys(changes).length ? { changes } : null };
}

app.use("/api", async (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || /^\/my-finance(\/|$)/.test(req.path)) return next();

  const relPath = req.path; // handler pachi Express req.path ma /api pacho umere che, etle atyare j save
  let client;
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    try { await client.query(commit ? "COMMIT" : "ROLLBACK"); } catch (e) { console.error("TX end failed:", e.message); }
    client.release();
    invalidateAppDataCache();
  };

  let before = null;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '60s'");
    await client.query("SELECT 1 FROM app_data WHERE id = $1 FOR UPDATE", [ROW_ID]);

    // Delete/update ni pehla nu record yaad rakho (activity log mate)
    const seg = relPath.split("/").filter(Boolean);
    const list = LIST_OF[seg[0]];
    if (list && seg[1]) {
      const raw = (await client.query("SELECT data FROM app_data WHERE id = $1", [ROW_ID])).rows[0];
      const arr = raw && raw.data && raw.data[list];
      before = Array.isArray(arr) ? arr.find((x) => x.id === decodeURIComponent(seg[1])) || null : null;
    } else if (seg[0] === "settings") {
      const raw = (await client.query("SELECT data FROM app_data WHERE id = $1", [ROW_ID])).rows[0];
      before = raw && raw.data ? raw.data.settings : null;
    }
  } catch (err) {
    if (client) await finish(false);
    const busy = /lock timeout/i.test(err.message);
    return res.status(503).json({ error: busy ? "Bijo user save kari rahyo che, thodi vaar pachi try karo." : "Database error: " + err.message });
  }

  req.dbClient = client;

  const origJson = res.json.bind(res);
  res.json = (body) => { res.locals.body = body; return origJson(body); };

  // Response jata pehla commit karo, jethi turant pachi no GET navo data j joe.
  const origEnd = res.end.bind(res);
  res.end = function (...args) {
    if (done || res.locals._ending) return origEnd(...args);
    res.locals._ending = true;
    (async () => {
      try {
        if (res.statusCode < 400) {
          // Task handlers write their own detailed activity rows within dbContext.
          if (!/^\/tasks(?:\/|$)/.test(relPath)) {
            const a = buildActivity(req, res, before, relPath);
            await logActivity(client, req.user, a.action, a.entity, a.entityId, `${req.user.name}: ${a.summary}`, a.details);
          }
          await finish(true);
        } else {
          await finish(false);
        }
        origEnd(...args);
      } catch (err) {
        console.error("Commit failed:", err);
        await finish(false);
        const msg = JSON.stringify({ error: "Save na thayu. Pharithi try karo." });
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Length", Buffer.byteLength(msg));
        origEnd(msg);
      }
    })();
    return res;
  };

  dbContext.run({ client }, next);
});

app.get("/api/activity", async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  const before = parseInt(req.query.before, 10);
  const { rows } = before
    ? await pool.query("SELECT * FROM activity_log WHERE id < $1 ORDER BY id DESC LIMIT $2", [before, limit])
    : await pool.query("SELECT * FROM activity_log ORDER BY id DESC LIMIT $1", [limit]);
  res.json(rows);
});

/* ---------------------------------------------------------------------- */
/* Payments CRUD                                                          */
/* ---------------------------------------------------------------------- */

app.get("/api/payments", async (req, res) => {
  const data = await loadData();
  const keys = await allowedClientKeys(req.user);
  res.json(data.payments.filter(p => clientAllowed(p, keys)));
});

app.post("/api/payments", async (req, res) => {
  try {
    const data = await loadData();
    const payment = normalizePayment(req.body, {});
    payment.id = nextPaymentId(data.payments);
    payment.createdAt = new Date().toISOString();
    data.payments.push(payment);
    await saveData(data);
    res.json(payment);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/payments/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.payments.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Payment not found" });
    }
    const updated = normalizePayment(req.body, data.payments[idx]);
    updated.id = data.payments[idx].id;
    retargetClientId(data, data.payments[idx], updated);
    data.payments[idx] = updated;
    await saveData(data);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/payments/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.payments.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Payment not found" });
    }
    data.payments.splice(idx, 1);
    await saveData(data);
    res.json({ success: true, message: "Payment deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/payments/:id/collect", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.payments.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Payment not found" });

    const existing = data.payments[idx];
    const totalAmount = Number(existing.totalAmount) || 0;
    const history = Array.isArray(existing.paymentHistory) && existing.paymentHistory.length > 0
      ? existing.paymentHistory.map((h) => normalizePaymentHistoryEntry(h))
      : ((Number(existing.paidAmount) || 0) > 0
          ? [normalizePaymentHistoryEntry({ date: existing.paidDate || existing.date, amount: Number(existing.paidAmount), note: "Previous payment" })]
          : []);

    const prevPaid = Math.round(history.reduce((s, h) => s + (Number(h.amount) || 0), 0) * 100) / 100;
    const remaining = Math.max(Math.round((totalAmount - prevPaid) * 100) / 100, 0);

    const requestedMode = String(req.body.status || "");
    const rawAmt = req.body.amount !== undefined && req.body.amount !== "" ? Number(req.body.amount) : NaN;
    const collectAmount = Number.isFinite(rawAmt) && rawAmt > 0
      ? Math.round(rawAmt * 100) / 100
      : (requestedMode === "Paid" ? remaining : 0);

    if (collectAmount <= 0) {
      return res.status(400).json({ error: "Amount 0 karta vadhare hovi joie." });
    }
    if (totalAmount > 0 && collectAmount > remaining + 0.01) {
      return res.status(400).json({ error: `Baki rakam ₹${remaining} karta vadhare nakhi shakai nahi.` });
    }

    const paidDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date || ""))
      ? String(req.body.date).slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    history.push(normalizePaymentHistoryEntry({
      date: paidDate,
      amount: collectAmount,
      mode: req.body.mode || "",
      note: req.body.note || (collectAmount >= remaining - 0.01 ? "Full payment received" : "Partial payment received"),
      addedBy: (req.user && req.user.name) || ""
    }));

    const updated = normalizePayment({ ...existing, paymentHistory: history, paidDate }, existing);
    updated.id = existing.id;
    data.payments[idx] = updated;
    await saveData(data);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/payments/:id/history/:entryId", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.payments.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Payment not found" });

    const existing = data.payments[idx];
    const history = (existing.paymentHistory || []).filter((h) => h.id !== req.params.entryId);
    const updated = normalizePayment({ ...existing, paymentHistory: history }, existing);
    updated.id = existing.id;
    data.payments[idx] = updated;
    await saveData(data);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/payments/:id/duplicate", async (req, res) => {
  try {
    const data = await loadData();
    const original = data.payments.find((p) => p.id === req.params.id);
    if (!original) {
      return res.status(404).json({ error: "Payment not found" });
    }
    const copy = {
      ...original,
      id: nextPaymentId(data.payments),
      paidAmount: 0,
      pendingAmount: Number(original.totalAmount) || 0,
      status: "Pending",
      paidDate: "",
      paymentHistory: [],
      createdAt: new Date().toISOString()
    };
    data.payments.push(copy);
    await saveData(data);
    res.json(copy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Clients                                                                */
/* ---------------------------------------------------------------------- */

app.get("/api/clients", async (req, res) => {
  const data = await loadData();
  const month = req.query.month;
  const keys = await allowedClientKeys(req.user);
  const payments = (month && month !== "all")
    ? data.payments.filter((p) => (p.date || "").slice(0, 7) === month && clientAllowed(p, keys))
    : data.payments.filter(p => clientAllowed(p, keys));
  const clients = buildClients(payments, data.clientIds);
  res.json(keys ? clients.filter(c => keys.has(String(c.clientId || c.mobile || c.clientName || "").trim())) : clients);
});

/* ---------------------------------------------------------------------- */
/* Leads                                                                  */
/* ---------------------------------------------------------------------- */

app.get("/api/leads", async (req, res) => {
  const data = await loadData(); const keys=await allowedClientKeys(req.user);
  res.json(data.leads.filter(x=>clientAllowed(x,keys)));
});

app.post("/api/leads", async (req, res) => {
  try {
    const data = await loadData();
    const lead = normalizeLead(req.body, {});
    lead.id = nextLeadId(data.leads);
    lead.createdAt = new Date().toISOString();
    const payment = ensurePendingPaymentForLead(data, lead);
    data.leads.push(lead);
    await saveData(data);
    res.json(payment ? { ...lead, createdPayment: payment } : lead);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// When a lead becomes "Converted", its payment must show up as PENDING in Payments.
function ensurePendingPaymentForLead(data, lead) {
  if (lead.status !== "Converted") return null;
  if (lead.convertedPaymentId && data.payments.some((p) => p.id === lead.convertedPaymentId)) return null;
  const payment = normalizePayment({
    clientName: lead.name,
    mobile: lead.mobile,
    businessName: lead.businessName,
    instagram: lead.instagram,
    workDetails: lead.businessName ? `Lead converted: ${lead.businessName}` : "Lead converted",
    category: "Other",
    date: new Date().toISOString().slice(0, 10),
    totalAmount: lead.expectedValue,
    paidAmount: 0,
    notes: lead.notes
  }, {});
  payment.id = nextPaymentId(data.payments);
  payment.createdAt = new Date().toISOString();
  data.payments.push(payment);
  lead.convertedPaymentId = payment.id;
  return payment;
}

app.put("/api/leads/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.leads.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Lead not found" });
    }
    const updated = normalizeLead(req.body, data.leads[idx]);
    updated.id = data.leads[idx].id;
    const payment = ensurePendingPaymentForLead(data, updated);
    data.leads[idx] = updated;
    await saveData(data);
    res.json(payment ? { ...updated, createdPayment: payment } : updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/leads/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.leads.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Lead not found" });
    }
    data.leads.splice(idx, 1);
    await saveData(data);
    res.json({ success: true, message: "Lead deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Convert a lead into a paying client: creates a payment record from the
// lead's details and marks the lead as "Converted", linking the two so the
// lead keeps a reference to the payment it produced.
app.post("/api/leads/:id/convert", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.leads.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Lead not found" });
    }
    const lead = data.leads[idx];

    const payment = normalizePayment(
      {
        clientName: lead.name,
        mobile: lead.mobile,
        businessName: lead.businessName,
        instagram: lead.instagram,
        workDetails: req.body.workDetails || "",
        category: req.body.category || "Other",
        date: req.body.date || new Date().toISOString().slice(0, 10),
        totalAmount: req.body.totalAmount ?? lead.expectedValue,
        paidAmount: req.body.paidAmount ?? 0,
        dueDate: req.body.dueDate || "",
        notes: lead.notes
      },
      {}
    );
    payment.id = nextPaymentId(data.payments);
    payment.createdAt = new Date().toISOString();
    data.payments.push(payment);

    lead.status = "Converted";
    lead.convertedPaymentId = payment.id;
    data.leads[idx] = lead;

    await saveData(data);
    res.json({ lead, payment });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/lead-sources", async (req, res) => {
  const data = await loadData();
  res.json(data.leadSources);
});

app.post("/api/lead-sources", async (req, res) => {
  try {
    const data = await loadData();
    const name = (req.body.name || "").toString().trim();
    if (!name) {
      return res.status(400).json({ error: "Source name is required" });
    }
    if (data.leadSources.some((s) => s.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: "Source already exists" });
    }
    data.leadSources.push(name);
    await saveData(data);
    res.json(data.leadSources);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Client Profiles (location + PC/Drive folder path)                      */
/* ---------------------------------------------------------------------- */

/* ---------------------------------------------------------------------- */
/* Agency Calendar                                                        */
/* Automatic events come from existing data (one event per record, so     */
/* they can never be duplicated). Manual events are stored separately.    */
/* ---------------------------------------------------------------------- */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function buildCalendarEvents(data) {
  const events = [];
  const auto = (type, ref, date, title, extra = {}) => {
    if (!DATE_RE.test(date || "")) return;
    events.push({ id: `auto:${type}:${ref}`, source: "auto", type, date, allDay: true, title, ...extra });
  };

  (data.payments || []).forEach((p) => {
    if (p.sourceType) return; // mirrored from a job/package, shown there instead
    if (!(Number(p.pendingAmount) > 0)) return;
    auto("payment", p.id, p.dueDate, `${p.clientName} · ₹${Number(p.pendingAmount).toLocaleString("en-IN")} due`, {
      clientId: p.clientId || "", clientName: p.clientName, notes: p.workDetails || p.notes || "", link: "payments"
    });
  });
  (data.leads || []).forEach((l) => {
    if (l.status === "Converted" || l.status === "Lost") return;
    auto("lead", l.id, l.nextFollowupDate, `Follow-up: ${l.name}`, {
      clientName: l.name, notes: l.notes || "", link: "leads"
    });
  });
  (data.oneTimeJobs || []).forEach((j) => {
    if (j.status === "Completed") return;
    auto("job", j.id, j.dueDate, `Job due: ${j.name}`, {
      clientId: j.clientId || "", clientName: j.clientName, notes: j.notes || "", link: "clients"
    });
  });
  (data.packages || []).forEach((k) => {
    if (k.status === "Completed") return;
    auto("package", k.id, k.endDate, `Package ends: ${k.name}`, {
      clientId: k.clientId || "", clientName: k.clientName, notes: k.notes || "", link: "clients"
    });
  });

  (data.calendarEvents || []).forEach((e) => events.push({ ...e, source: "manual", type: "manual" }));
  return events;
}

function normalizeCalendarEvent(input, existing = {}) {
  const title = (input.title ?? existing.title ?? "").toString().trim();
  const date = (input.date ?? existing.date ?? "").toString().trim();
  if (!title) throw new Error("Title is required");
  if (!DATE_RE.test(date)) throw new Error("Valid date is required");
  const allDay = input.allDay !== undefined ? !!input.allDay : (existing.allDay ?? true);
  const startTime = allDay ? "" : (input.startTime ?? existing.startTime ?? "").toString().trim();
  const endTime = allDay ? "" : (input.endTime ?? existing.endTime ?? "").toString().trim();
  if (startTime && !TIME_RE.test(startTime)) throw new Error("Invalid start time");
  if (endTime && !TIME_RE.test(endTime)) throw new Error("Invalid end time");
  return {
    id: existing.id,
    title,
    date,
    allDay,
    startTime,
    endTime,
    notes: (input.notes ?? existing.notes ?? "").toString().trim(),
    clientId: (input.clientId ?? existing.clientId ?? "").toString().trim(),
    createdAt: existing.createdAt || new Date().toISOString()
  };
}

app.get("/api/calendar", async (req, res) => {
  try {
    const data = await loadData();
    const events = buildCalendarEvents(data);
    const scopeKeys = await allowedClientKeys(req.user);
    const seen = new Set(events.map((e) => e.id));

    // Append Work Start / Due / Review / Delivery events (no duplicates)
    try {
      const isManager = workEngine.userCanManageAllWork(req.user);
      const { rows: wRows } = await dbq().query(
        `SELECT * FROM work_items w
         WHERE ($1::boolean OR w.created_by = $2 OR EXISTS (SELECT 1 FROM work_assignments a WHERE a.work_id = w.id AND a.user_id = $2))`,
        [isManager, req.user.id]
      );
      for (const w of wRows) {
        if (scopeKeys !== null && w.client_key && ![w.client_key, w.client_id, w.client_mobile, w.client_name].filter(Boolean).some((k) => scopeKeys.has(String(k)))) {
          continue;
        }
        const pushWorkEvt = (kind, dateVal, prefix, statusOk = true) => {
          if (!statusOk || !dateVal) return;
          const date = String(dateVal).slice(0, 10);
          if (!DATE_RE.test(date)) return;
          const id = `auto:work-${kind}:${w.id}`;
          if (seen.has(id)) return;
          seen.add(id);
          events.push({
            id,
            source: "auto",
            type: kind === "due" ? "job" : "manual",
            workCategory: w.category,
            workId: w.id,
            date,
            allDay: true,
            title: `${prefix}: ${w.title}`,
            clientId: w.client_id || w.client_key || "",
            clientName: w.client_name || (w.category === "internal" ? "Internal" : ""),
            notes: `${w.work_type || w.category} · ${w.status}`,
            link: `work/${w.id}`
          });
        };
        if (w.status !== "Delivered") {
          pushWorkEvt("start", w.start_date, "Work Start");
          // Avoid duplicate calendar dot if one_time_job_id already generated auto:job:<id> on same due date
          const hasLegacyJobEvt = w.one_time_job_id && events.some((e) => e.id === `auto:job:${w.one_time_job_id}` && e.date === String(w.due_date || "").slice(0, 10));
          if (!hasLegacyJobEvt) pushWorkEvt("due", w.due_date, "Work Due");
          pushWorkEvt("review", w.review_date, "Review Deadline");
        } else {
          pushWorkEvt("delivered", w.delivered_date, "Delivered", true);
        }
      }

      // Append Task deadlines from canonical tasks table (never duplicate across views)
      const { rows: tRows } = await dbq().query(
        `SELECT id, title, status, due_date, priority, client_key, work_id, assigned_to_name
         FROM tasks
         WHERE due_date IS NOT NULL AND status <> 'Done'
           AND ($1::boolean OR assigned_to = $2 OR created_by = $2)
           AND ($3::boolean OR client_key IS NULL OR client_key = ANY($4::text[]))`,
        [isOwnerOrManager(req.user), req.user.id, scopeKeys === null, scopeKeys === null ? [] : [...scopeKeys]]
      );
      for (const t of tRows) {
        const date = String(t.due_date).slice(0, 10);
        if (!DATE_RE.test(date)) continue;
        const id = `auto:task:${t.id}`;
        if (seen.has(id)) continue;
        seen.add(id);
        events.push({
          id,
          source: "auto",
          type: "lead",
          date,
          allDay: true,
          title: `Task Due: ${t.title}`,
          clientId: t.client_key || "",
          clientName: t.assigned_to_name ? `Assignee: ${t.assigned_to_name}` : "",
          notes: `${t.priority} · ${t.status}`,
          link: t.work_id ? `work/${t.work_id}` : "tasks"
        });
      }
    } catch (_) {}

    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/calendar-events", async (req, res) => {
  try {
    const data = await loadData();
    const ev = normalizeCalendarEvent(req.body);
    ev.id = "EVT-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    data.calendarEvents.push(ev);
    await saveData(data);
    res.status(201).json(ev);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/calendar-events/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.calendarEvents.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Event not found" });
    const ev = normalizeCalendarEvent(req.body, data.calendarEvents[idx]);
    data.calendarEvents[idx] = ev;
    await saveData(data);
    res.json(ev);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/calendar-events/:id", async (req, res) => {
  try {
    const data = await loadData();
    const before = data.calendarEvents.length;
    data.calendarEvents = data.calendarEvents.filter((e) => e.id !== req.params.id);
    if (data.calendarEvents.length === before) return res.status(404).json({ error: "Event not found" });
    await saveData(data);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Edit a client's contact details everywhere at once. The Client ID stays the same.
app.put("/api/clients/:clientId/details", async (req, res) => {
  try {
    const data = await loadData();
    const clientId = req.params.clientId;
    if (!/^CLI-\d+$/.test(clientId)) return res.status(400).json({ error: "Invalid client ID" });

    const clientName = (req.body.clientName ?? "").toString().trim();
    const mobile = (req.body.mobile ?? "").toString().trim();
    const businessName = req.body.businessName;
    const instagram = req.body.instagram;
    if (!clientName) return res.status(400).json({ error: "Client name is required" });

    const newKey = mobile || clientName;
    const owner = data.clientIds[newKey];
    if (owner && owner !== clientId) {
      return res.status(409).json({ error: `Aa mobile/naam bija client (${owner}) ma pehla thi che` });
    }

    let touched = 0;
    data.payments.forEach((p) => {
      if (p.clientId !== clientId) return;
      p.clientName = clientName;
      p.mobile = mobile;
      if (businessName !== undefined) p.businessName = businessName.toString().trim();
      if (instagram !== undefined) p.instagram = instagram.toString().trim();
      touched++;
    });
    [...data.packages, ...data.oneTimeJobs].forEach((r) => {
      if (r.clientId !== clientId) return;
      r.clientName = clientName;
      r.clientMobile = mobile;
      touched++;
    });
    if (!touched) return res.status(404).json({ error: "Client not found" });

    // Old mobile/name no longer belong to this client; the new one does.
    Object.keys(data.clientIds).forEach((k) => {
      if (data.clientIds[k] === clientId) delete data.clientIds[k];
    });
    data.clientIds[newKey] = clientId;

    await saveData(data);
    const client = buildClients(data.payments, data.clientIds).find((c) => c.clientId === clientId);
    res.json(client || { clientId, clientName, mobile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/client-profiles", async (req, res) => {
  const data = await loadData();
  res.json(data.clientProfiles);
});

app.put("/api/client-profiles/:key", async (req, res) => {
  try {
    const data = await loadData();
    let key = decodeURIComponent(req.params.key);
    if (!key) return res.status(400).json({ error: "Client key is required" });
    if (!/^CLI-\d+$/.test(key) && data.clientIds[key]) key = data.clientIds[key];
    const existing = data.clientProfiles[key] || {};
    data.clientProfiles[key] = {
      location: (req.body.location ?? existing.location ?? "").toString().trim(),
      folderPath: (req.body.folderPath ?? existing.folderPath ?? "").toString().trim()
    };
    await saveData(data);
    res.json(data.clientProfiles[key]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Mirror Job/Package payment totals into the main `payments` list so the */
/* existing Payments tab / Dashboard / Reports / Export keep working      */
/* unchanged — one mirrored payment row per Job/Package, kept in sync.    */
/* ---------------------------------------------------------------------- */

function syncMirroredPayment(data, entity, sourceType) {
  // Rule: Amount may be zero; free work/package must not create unnecessary payment records.
  if ((sourceType === "one-time-job" || sourceType === "package") && (Number(entity.totalAmount) || 0) <= 0 && !(entity.paymentHistory && entity.paymentHistory.length)) {
    removeMirroredPayment(data, sourceType, entity.id);
    return;
  }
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
/* One-Time Jobs                                                          */
/* ---------------------------------------------------------------------- */

function matchesClient(entity, clientKey) {
  if (!clientKey) return true;
  return entity.clientId === clientKey || entity.clientMobile === clientKey || entity.clientName === clientKey;
}

app.get("/api/one-time-jobs", async (req, res) => {
  const data = await loadData();
  const keys = await allowedClientKeys(req.user);
  const list = data.oneTimeJobs.filter((j) => matchesClient(j, req.query.client) && clientAllowed(j, keys));
  res.json(list);
});

app.get("/api/one-time-jobs/:id", async (req, res) => {
  const data = await loadData();
  const job = data.oneTimeJobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: "One-time job not found" });
  if (!clientAllowed(job, await allowedClientKeys(req.user))) return res.status(404).json({error:"Record not found."});
  res.json(job);
});

app.post("/api/one-time-jobs", async (req, res) => {
  try {
    const data = await loadData();
    const job = normalizeOneTimeJob(req.body, {});
    job.id = nextId(data.oneTimeJobs, "JOB");
    job.createdAt = new Date().toISOString();
    data.oneTimeJobs.push(job);
    syncMirroredPayment(data, job, "one-time-job");
    const workRow = await workEngine.syncOneTimeJobToWork(dbq(), job, data, req.user);
    if (workRow) job.workId = workRow.id;
    await saveData(data);
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/one-time-jobs/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.oneTimeJobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "One-time job not found" });
    const updated = normalizeOneTimeJob(req.body, data.oneTimeJobs[idx]);
    updated.id = data.oneTimeJobs[idx].id;
    updated.workId = data.oneTimeJobs[idx].workId || "";
    retargetClientId(data, data.oneTimeJobs[idx], updated);
    data.oneTimeJobs[idx] = updated;
    syncMirroredPayment(data, updated, "one-time-job");
    const workRow = await workEngine.syncOneTimeJobToWork(dbq(), updated, data, req.user);
    if (workRow) updated.workId = workRow.id;
    await saveData(data);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/one-time-jobs/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.oneTimeJobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "One-time job not found" });
    data.oneTimeJobs.splice(idx, 1);
    removeMirroredPayment(data, "one-time-job", req.params.id);
    await saveData(data);
    await dbq().query("DELETE FROM work_items WHERE one_time_job_id = $1", [req.params.id]);
    res.json({ success: true, message: "One-time job deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/one-time-jobs/:id/payments", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.oneTimeJobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "One-time job not found" });
    const entry = normalizePaymentHistoryEntry(req.body, {});
    const job = data.oneTimeJobs[idx];
    job.paymentHistory = [...(job.paymentHistory || []), entry];
    data.oneTimeJobs[idx] = normalizeOneTimeJob(job, job);
    syncMirroredPayment(data, data.oneTimeJobs[idx], "one-time-job");
    await saveData(data);
    await workEngine.syncOneTimeJobToWork(dbq(), data.oneTimeJobs[idx], data, req.user);
    res.json(data.oneTimeJobs[idx]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/one-time-jobs/:id/payments/:entryId", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.oneTimeJobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "One-time job not found" });
    const job = data.oneTimeJobs[idx];
    job.paymentHistory = (job.paymentHistory || []).filter((h) => h.id !== req.params.entryId);
    data.oneTimeJobs[idx] = normalizeOneTimeJob(job, job);
    syncMirroredPayment(data, data.oneTimeJobs[idx], "one-time-job");
    await saveData(data);
    await workEngine.syncOneTimeJobToWork(dbq(), data.oneTimeJobs[idx], data, req.user);
    res.json(data.oneTimeJobs[idx]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Packages — flat, belongs directly to a Client. type: PostReel |        */
/* Management                                                             */
/* ---------------------------------------------------------------------- */

app.get("/api/packages", async (req, res) => {
  const data = await loadData();
  const keys = await allowedClientKeys(req.user);
  const list = data.packages.filter((p) => matchesClient(p, req.query.client) && clientAllowed(p, keys)).map(enrichPackage);
  res.json(list);
});

app.get("/api/packages/:id", async (req, res) => {
  const data = await loadData();
  const pkg = data.packages.find((p) => p.id === req.params.id);
  if (!pkg) return res.status(404).json({ error: "Package not found" });
  if (!clientAllowed(pkg, await allowedClientKeys(req.user))) return res.status(404).json({error:"Record not found."});
  res.json(enrichPackage(pkg));
});

app.post("/api/packages", async (req, res) => {
  try {
    const data = await loadData();
    const pkg = normalizePackage(req.body, {});
    pkg.id = nextId(data.packages, "PKG");
    pkg.createdAt = new Date().toISOString();
    data.packages.push(pkg);
    syncMirroredPayment(data, pkg, "package");
    await saveData(data);
    if (pkg.status === "Active" && pkg.autoGenerateDeliverables !== false) {
      await workEngine.generateDeliverablesForPackage(dbq(), pkg, req.user, true);
    }
    res.json(enrichPackage(pkg));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/packages/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const updated = normalizePackage(req.body, data.packages[idx]);
    updated.id = data.packages[idx].id;
    retargetClientId(data, data.packages[idx], updated);
    data.packages[idx] = updated;
    syncMirroredPayment(data, updated, "package");
    await saveData(data);
    if (updated.status === "Active" && updated.autoGenerateDeliverables !== false) {
      await workEngine.generateDeliverablesForPackage(dbq(), updated, req.user, true);
    }
    res.json(enrichPackage(updated));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/packages/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    data.packages.splice(idx, 1);
    removeMirroredPayment(data, "package", req.params.id);
    await saveData(data);
    await dbq().query("DELETE FROM work_items WHERE package_id = $1", [req.params.id]);
    await dbq().query("DELETE FROM work_deliverables WHERE package_id = $1", [req.params.id]);
    res.json({ success: true, message: "Package deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Package-level history (who did what) — Owner / Manager only.
app.get("/api/packages/:id/activity", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, at, user_name, action, summary, details FROM activity_log WHERE entity = 'package' AND entity_id = $1 ORDER BY id DESC LIMIT 200",
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Upload log inside a Management package ----
async function mutateUploads(req, res, fn) {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    if (pkg.type !== "Management") return res.status(400).json({ error: "Aa Management package nathi." });
    const uploads = fn(pkg, data);
    if (!uploads) return res.status(404).json({ error: "Upload not found" });
    data.packages[idx] = normalizePackage({ ...pkg, uploads }, pkg);
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function mutateAds(req, res, fn) {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    if (pkg.type !== "Management") return res.status(400).json({ error: "Aa Management package nathi." });
    const ads = fn(pkg, data);
    if (!ads) return res.status(404).json({ error: "Ad not found" });
    data.packages[idx] = normalizePackage({ ...pkg, ads }, pkg);
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

app.post("/api/packages/:id/ads", (req, res) => mutateAds(req, res, (pkg, data) => {
  const a = normalizeAd({ ...req.body, addedBy: (req.user && req.user.name) || "" }, {});
  a.id = nextId(data.packages.flatMap((p) => p.ads || []), "ADS");
  return [...(pkg.ads || []), a];
}));

app.put("/api/packages/:id/ads/:aid", (req, res) => mutateAds(req, res, (pkg) => {
  const list = (pkg.ads || []).slice();
  const i = list.findIndex((a) => a.id === req.params.aid);
  if (i === -1) return null;
  list[i] = normalizeAd(req.body, list[i]);
  return list;
}));

app.delete("/api/packages/:id/ads/:aid", (req, res) => mutateAds(req, res, (pkg) => {
  const list = pkg.ads || [];
  return list.some((a) => a.id === req.params.aid) ? list.filter((a) => a.id !== req.params.aid) : null;
}));

app.post("/api/packages/:id/uploads", (req, res) => mutateUploads(req, res, (pkg, data) => {
  const u = normalizeUpload({ ...req.body, addedBy: (req.user && req.user.name) || "" }, {});
  u.id = nextId(data.packages.flatMap((p) => p.uploads || []), "UPL");
  return [...(pkg.uploads || []), u];
}));

app.put("/api/packages/:id/uploads/:uid", (req, res) => mutateUploads(req, res, (pkg) => {
  const list = (pkg.uploads || []).slice();
  const i = list.findIndex((u) => u.id === req.params.uid);
  if (i === -1) return null;
  list[i] = normalizeUpload(req.body, list[i]);
  return list;
}));

app.delete("/api/packages/:id/uploads/:uid", (req, res) => mutateUploads(req, res, (pkg) => {
  const list = pkg.uploads || [];
  return list.some((u) => u.id === req.params.uid) ? list.filter((u) => u.id !== req.params.uid) : null;
}));

// ---- Work records (posts / reels / stories) inside a Post & Reel package ----
app.post("/api/packages/:id/works", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    if (pkg.type === "Management") return res.status(400).json({ error: "Management package ma Posts/Reels/Stories tracking nathi." });
    if (!WORK_KINDS.includes(req.body && req.body.kind)) return res.status(400).json({ error: "kind post, reel ke story hovo joie." });
    const work = normalizeWork(req.body, {});
    work.id = nextId(data.packages.flatMap((p) => p.works || []), "WRK");
    if (!work.name) {
      const n = (pkg.works || []).filter((w) => w.kind === work.kind).length + 1;
      work.name = `${work.kind[0].toUpperCase()}${work.kind.slice(1)} #${n}`;
    }
    data.packages[idx] = normalizePackage({ ...pkg, works: [...(pkg.works || []), work] }, pkg);
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/packages/:id/works/:workId", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    const wIdx = (pkg.works || []).findIndex((w) => w.id === req.params.workId);
    if (wIdx === -1) return res.status(404).json({ error: "Work not found" });
    const works = pkg.works.slice();
    works[wIdx] = normalizeWork({ ...req.body, kind: works[wIdx].kind }, works[wIdx]);
    if (!works[wIdx].name) works[wIdx].name = pkg.works[wIdx].name;
    data.packages[idx] = normalizePackage({ ...pkg, works }, pkg);
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/packages/:id/works/:workId", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    if (!(pkg.works || []).some((w) => w.id === req.params.workId)) return res.status(404).json({ error: "Work not found" });
    data.packages[idx] = normalizePackage({ ...pkg, works: pkg.works.filter((w) => w.id !== req.params.workId) }, pkg);
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/packages/:id/payments", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const entry = normalizePaymentHistoryEntry({ ...req.body, addedBy: (req.user && req.user.name) || "" }, {});
    const pkg = data.packages[idx];
    pkg.paymentHistory = [...(pkg.paymentHistory || []), entry];
    data.packages[idx] = normalizePackage(pkg, pkg);
    syncMirroredPayment(data, data.packages[idx], "package");
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/packages/:id/payments/:entryId", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.packages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Package not found" });
    const pkg = data.packages[idx];
    pkg.paymentHistory = (pkg.paymentHistory || []).filter((h) => h.id !== req.params.entryId);
    data.packages[idx] = normalizePackage(pkg, pkg);
    syncMirroredPayment(data, data.packages[idx], "package");
    await saveData(data);
    res.json(enrichPackage(data.packages[idx]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/platform-options", async (req, res) => {
  const data = await loadData();
  res.json(data.platformOptions);
});

/* ---------------------------------------------------------------------- */
/* Client Overview — live counts for the Overview tab                     */
/* ---------------------------------------------------------------------- */

app.get("/api/clients/:key/overview", async (req, res) => {
  const data = await loadData();
  const key = decodeURIComponent(req.params.key);
  const jobs = data.oneTimeJobs.filter((j) => matchesClient(j, key));
  const pkgs = data.packages.filter((p) => matchesClient(p, key));

  const countBy = (list, statuses) => {
    const out = { total: list.length, paymentPending: list.filter((x) => x.paymentStatus !== "Paid").length };
    statuses.forEach((s) => {
      out[s] = list.filter((x) => x.status === s).length;
    });
    return out;
  };

  res.json({
    clientId: /^CLI-\d+$/.test(key) ? key : (data.clientIds[key] || ""),
    oneTime: countBy(jobs, ["Active", "In Progress", "On Hold", "Completed"]),
    packages: countBy(pkgs, ["Active", "On Hold", "Completed"])
  });
});



/* ---------------------------------------------------------------------- */
/* WORK — migrated from legacy AgencyOS                                 */
/* ---------------------------------------------------------------------- */
const WORK_STAGES = ["Shoot Planned","Assigned to Editor","Upload","Revision","Completed"];
const nextWorkId = (list, prefix) => {
  let max = 1000;
  for (const x of list || []) { const m = new RegExp(`^${prefix}-(\\d+)$`).exec(String(x.id || "")); if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}-${max + 1}`;
};
const cleanText = (v, fallback="") => String(v ?? fallback).trim();

app.get("/api/work/summary", async (req,res) => {
  const d=await loadData(); const keys=await allowedClientKeys(req.user);
  if(keys!==null) for(const field of ["contentProduction","shoots","socialMediaPosts","monthlyCycles","festivalOrders"]) if(Array.isArray(d[field])) d[field]=d[field].filter(x=>clientAllowed(x,keys));
  const today=new Date().toISOString().slice(0,10);
  res.json({
    production:{total:d.contentProduction.length,active:d.contentProduction.filter(x=>x.stage!=="Completed").length,completed:d.contentProduction.filter(x=>x.stage==="Completed").length,overdue:d.contentProduction.filter(x=>x.stage!=="Completed" && (x.dueDate||"")<today && x.dueDate).length},
    shoots:{total:d.shoots.length,planned:d.shoots.filter(x=>x.status==="Planned").length,completed:d.shoots.filter(x=>x.status==="Completed").length},
    social:{posts:d.socialMediaPosts.length,published:d.socialMediaPosts.filter(x=>x.status==="Published").length,pending:d.socialMediaPosts.filter(x=>x.status!=="Published").length,cycles:d.monthlyCycles.length},
    festival:{total:d.festivalOrders.length,pending:d.festivalOrders.filter(x=>!["Completed","Lost"].includes(festUpgrade(x).stage)).length,completed:d.festivalOrders.filter(x=>festUpgrade(x).stage==="Completed").length}
  });
});

app.get("/api/production", async (req,res)=>{
  const d=await loadData(); let a=d.contentProduction.slice();
  const q=cleanText(req.query.search).toLowerCase(), stage=cleanText(req.query.stage), editor=cleanText(req.query.editor);
  if(q) a=a.filter(x=>[x.clientName,x.contentTitle,x.type,x.platform,x.shootCategory,x.editor,x.shootBy].some(v=>String(v||"").toLowerCase().includes(q)));
  if(stage && stage!=="all") a=a.filter(x=>x.stage===stage);
  if(editor && editor!=="all") a=a.filter(x=>(x.editor||"")===editor);
  a.sort((x,y)=>String(y.createdAt||"").localeCompare(String(x.createdAt||"")));
  res.json(a);
});
app.get("/api/production/:id", async (req,res)=>{ const d=await loadData(); const x=d.contentProduction.find(x=>x.id===req.params.id); if(!x)return res.status(404).json({error:"Content not found"}); res.json(x); });
app.post("/api/production", async (req,res)=>{
  const d=await loadData(), b=req.body||{}; const item={
    id:nextWorkId(d.contentProduction,"CP"), clientId:cleanText(b.clientId), clientName:cleanText(b.clientName,"Unknown Client"), clientMobile:cleanText(b.clientMobile),
    contentTitle:cleanText(b.contentTitle,"Untitled Content"), type:cleanText(b.type,"Reel"), shootCategory:cleanText(b.shootCategory,"Other"), platform:cleanText(b.platform,"Instagram"),
    stage:WORK_STAGES.includes(b.stage)?b.stage:"Shoot Planned", shootPlannedDate:cleanText(b.shootPlannedDate), shootDate:cleanText(b.shootDate), shootBy:cleanText(b.shootBy,"Dasev"),
    editor:cleanText(b.editor), assignedDate:cleanText(b.assignedDate), dueDate:cleanText(b.dueDate), priority:cleanText(b.priority,"Medium"), notes:cleanText(b.notes), aspectRatio:cleanText(b.aspectRatio,"9:16"), reelNumber:cleanText(b.reelNumber),
    activity:[{id:`ACT-${Date.now()}`,timestamp:new Date().toISOString(),action:`Content created — ${cleanText(b.contentTitle,"Untitled Content")}`}], revisionHistory:[], createdAt:new Date().toISOString().slice(0,10)
  }; d.contentProduction.unshift(item); await saveData(d); res.status(201).json(item);
});
app.put("/api/production/:id", async (req,res)=>{ const d=await loadData(), i=d.contentProduction.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Content not found"}); const before=d.contentProduction[i]; d.contentProduction[i]={...before,...req.body,id:before.id,activity:before.activity||[],revisionHistory:before.revisionHistory||[]}; await saveData(d); res.json(d.contentProduction[i]); });
app.patch("/api/production/:id/stage", async (req,res)=>{ const d=await loadData(), i=d.contentProduction.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Content not found"}); const x=d.contentProduction[i], next=cleanText(req.body.stage); if(!WORK_STAGES.includes(next))return res.status(400).json({error:"Invalid stage"}); x.activity=[...(x.activity||[]),{id:`ACT-${Date.now()}`,timestamp:new Date().toISOString(),action:`Stage changed: ${x.stage} → ${next}`}]; x.stage=next; if(next==="Completed")x.completedDate=new Date().toISOString().slice(0,10); await saveData(d); res.json(x); });
app.post("/api/production/:id/revisions", async (req,res)=>{ const d=await loadData(), i=d.contentProduction.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Content not found"}); const x=d.contentProduction[i], r={id:`REV-${Date.now()}`,revisionNumber:(x.revisionHistory||[]).length+1,requestedBy:cleanText(req.body.requestedBy,"Client"),feedback:cleanText(req.body.feedback),status:"Open",createdAt:new Date().toISOString()}; x.revisionHistory=[...(x.revisionHistory||[]),r]; x.stage="Revision"; await saveData(d); res.status(201).json(r); });
app.patch("/api/production/:id/revisions/:rid", async(req,res)=>{ const d=await loadData(), i=d.contentProduction.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Content not found"}); const x=d.contentProduction[i],r=(x.revisionHistory||[]).find(r=>r.id===req.params.rid); if(!r)return res.status(404).json({error:"Revision not found"}); Object.assign(r,req.body); await saveData(d); res.json(r); });
app.post("/api/production/:id/duplicate", async(req,res)=>{ const d=await loadData(), src=d.contentProduction.find(x=>x.id===req.params.id); if(!src)return res.status(404).json({error:"Content not found"}); const copy={...src,id:nextWorkId(d.contentProduction,"CP"),contentTitle:`${src.contentTitle} — Copy`,stage:"Shoot Planned",createdAt:new Date().toISOString().slice(0,10),activity:[],revisionHistory:[]}; d.contentProduction.unshift(copy); await saveData(d); res.status(201).json(copy); });
app.delete("/api/production/:id", async(req,res)=>{ const d=await loadData(),i=d.contentProduction.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Content not found"}); d.contentProduction.splice(i,1); await saveData(d); res.json({success:true}); });

app.get("/api/shoots", async(req,res)=>{ const d=await loadData(); let a=d.shoots.slice(); const q=cleanText(req.query.search).toLowerCase(); if(q)a=a.filter(x=>[x.title,x.clientName,x.location,x.shootType].some(v=>String(v||"").toLowerCase().includes(q))); res.json(a.sort((x,y)=>String(y.shootDate||"").localeCompare(String(x.shootDate||"")))); });
app.get("/api/shoots/:id", async(req,res)=>{ const d=await loadData(),x=d.shoots.find(x=>x.id===req.params.id); if(!x)return res.status(404).json({error:"Shoot not found"}); res.json({...x,linkedContentItems:d.contentProduction.filter(c=>c.shootId===x.id||(x.linkedContentIds||[]).includes(c.id))}); });
app.post("/api/shoots", async(req,res)=>{ const d=await loadData(),b=req.body||{},x={id:nextWorkId(d.shoots,"SHT"),clientId:cleanText(b.clientId),clientName:cleanText(b.clientName,"Unknown Client"),clientMobile:cleanText(b.clientMobile),title:cleanText(b.title,"Content Shoot"),shootType:cleanText(b.shootType,"Reels Batch"),shootDate:cleanText(b.shootDate),callTime:cleanText(b.callTime),wrapTime:cleanText(b.wrapTime),location:cleanText(b.location),status:cleanText(b.status,"Planned"),crew:Array.isArray(b.crew)?b.crew:[],gearChecklist:Array.isArray(b.gearChecklist)?b.gearChecklist:[],plannedDeliverables:b.plannedDeliverables||{reelsCount:0,photosCount:0,longVideosCount:0,shotListNotes:""},driveLinks:b.driveLinks||{},expenses:Array.isArray(b.expenses)?b.expenses:[],linkedContentIds:[],notes:cleanText(b.notes),createdAt:new Date().toISOString().slice(0,10)}; d.shoots.unshift(x); await saveData(d); res.status(201).json(x); });
app.put("/api/shoots/:id", async(req,res)=>{ const d=await loadData(),i=d.shoots.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Shoot not found"}); d.shoots[i]={...d.shoots[i],...req.body,id:d.shoots[i].id}; await saveData(d); res.json(d.shoots[i]); });
app.patch("/api/shoots/:id/status", async(req,res)=>{ const d=await loadData(),x=d.shoots.find(x=>x.id===req.params.id); if(!x)return res.status(404).json({error:"Shoot not found"}); x.status=cleanText(req.body.status,x.status); await saveData(d); res.json(x); });
app.post("/api/shoots/:id/create-content-items", async(req,res)=>{ const d=await loadData(),x=d.shoots.find(x=>x.id===req.params.id); if(!x)return res.status(404).json({error:"Shoot not found"}); const titles=Array.isArray(req.body.titles)?req.body.titles:[]; const n=Math.max(titles.length,Number(req.body.count)||Number(x.plannedDeliverables?.reelsCount)||0); const made=[]; for(let i=0;i<n;i++){const c={id:nextWorkId([...d.contentProduction,...made],"CP"),clientId:x.clientId,clientName:x.clientName,clientMobile:x.clientMobile,contentTitle:titles[i]||`${x.title} - Reel #${i+1}`,type:"Reel",shootCategory:"Other",platform:"Instagram",stage:"Shoot Planned",shootPlannedDate:x.shootDate,shootDate:x.shootDate,shootBy:(x.crew?.[0]?.name)||"Dasev",editor:"",dueDate:"",priority:"Medium",notes:`Generated from Shoot ${x.id}`,aspectRatio:"9:16",reelNumber:`#${i+1}`,shootId:x.id,activity:[],revisionHistory:[],createdAt:new Date().toISOString().slice(0,10)}; d.contentProduction.unshift(c); made.push(c); x.linkedContentIds=[...(x.linkedContentIds||[]),c.id]; } await saveData(d); res.status(201).json({createdItems:made,shoot:x}); });
app.delete("/api/shoots/:id", async(req,res)=>{ const d=await loadData(),i=d.shoots.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Shoot not found"}); d.shoots.splice(i,1); await saveData(d); res.json({success:true}); });

app.get("/api/designs", async(req,res)=>{ const d=await loadData(); let a=d.designs.slice(); const q=cleanText(req.query.search).toLowerCase(); if(q)a=a.filter(x=>[x.title,x.clientName,x.category,x.designer,x.stage].some(v=>String(v||"").toLowerCase().includes(q))); res.json(a); });
app.post("/api/designs", async(req,res)=>{ const d=await loadData(),b=req.body||{},x={id:nextWorkId(d.designs,"DES"),clientId:cleanText(b.clientId),clientName:cleanText(b.clientName,"Unknown Client"),clientMobile:cleanText(b.clientMobile),title:cleanText(b.title,"Untitled Design"),category:cleanText(b.category,"Post"),aspectRatio:cleanText(b.aspectRatio,"4:5"),designer:cleanText(b.designer,"Unassigned"),stage:cleanText(b.stage,"Brief"),priority:cleanText(b.priority,"Medium"),dates:b.dates||{},driveLinks:b.driveLinks||{},revisions:Array.isArray(b.revisions)?b.revisions:[],waitingOn:cleanText(b.waitingOn,"None"),specifications:cleanText(b.specifications),notes:cleanText(b.notes),createdAt:new Date().toISOString().slice(0,10)}; d.designs.unshift(x); await saveData(d); res.status(201).json(x); });
app.put("/api/designs/:id", async(req,res)=>{ const d=await loadData(),i=d.designs.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Design not found"}); d.designs[i]={...d.designs[i],...req.body,id:d.designs[i].id}; await saveData(d); res.json(d.designs[i]); });
app.delete("/api/designs/:id", async(req,res)=>{ const d=await loadData(),i=d.designs.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Design not found"}); d.designs.splice(i,1); await saveData(d); res.json({success:true}); });

app.get("/api/social-media/posts", async(req,res)=>{ const d=await loadData(); let a=d.socialMediaPosts.slice(); const q=cleanText(req.query.search).toLowerCase(); if(q)a=a.filter(x=>[x.title,x.clientName,x.platform,x.contentType,x.status].some(v=>String(v||"").toLowerCase().includes(q))); res.json(a); });
app.post("/api/social-media/posts", async(req,res)=>{ const d=await loadData(),b=req.body||{},x={id:nextWorkId(d.socialMediaPosts,"SMP"),clientId:cleanText(b.clientId),clientName:cleanText(b.clientName,"Unknown Client"),clientMobile:cleanText(b.clientMobile),platform:cleanText(b.platform,"Instagram"),contentType:cleanText(b.contentType,"Post"),title:cleanText(b.title,"Untitled Post"),caption:cleanText(b.caption),hashtags:cleanText(b.hashtags),scheduledDate:cleanText(b.scheduledDate),scheduledTime:cleanText(b.scheduledTime),status:cleanText(b.status,"Draft"),linkedProductionId:cleanText(b.linkedProductionId),mediaAssetUrl:cleanText(b.mediaAssetUrl),accountManager:cleanText(b.accountManager),notes:cleanText(b.notes),createdAt:new Date().toISOString().slice(0,10)}; d.socialMediaPosts.unshift(x); await saveData(d); res.status(201).json(x); });
app.put("/api/social-media/posts/:id", async(req,res)=>{ const d=await loadData(),i=d.socialMediaPosts.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Social post not found"}); d.socialMediaPosts[i]={...d.socialMediaPosts[i],...req.body,id:d.socialMediaPosts[i].id}; await saveData(d); res.json(d.socialMediaPosts[i]); });
app.delete("/api/social-media/posts/:id", async(req,res)=>{ const d=await loadData(),i=d.socialMediaPosts.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Social post not found"}); d.socialMediaPosts.splice(i,1); await saveData(d); res.json({success:true}); });

/* ---------------------------------------------------------------------- */
/* Social Media Management — package-wise client tracking                 */
/* ---------------------------------------------------------------------- */
function smMonthKey(value){
  const v=String(value||"").trim();
  if(/^\d{4}-\d{2}$/.test(v)) return v;
  const d=new Date(v);
  if(!Number.isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
  const m=v.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if(m){ const n=new Date(`${m[1]} 1, ${m[2]}`); if(!Number.isNaN(n.getTime())) return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,"0")}`; }
  const now=new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
}
function smMonthLabel(key){ const [y,m]=smMonthKey(key).split("-").map(Number); return new Date(y,m-1,1).toLocaleString("en-IN",{month:"long",year:"numeric"}); }
function smEnsureCycle(pkg, data, monthKey){
  const key=smMonthKey(monthKey);
  let c=(data.monthlyCycles||[]).find(x=>String(x.packageId||"")===String(pkg.id) && smMonthKey(x.monthKey||x.month)===key);
  if(c) return c;
  const pTargets=(pkg.platforms||[]).reduce((a,p)=>({posts:a.posts+Number(p.posts)||0,reels:a.reels+Number(p.reels)||0,stories:a.stories+Number(p.stories)||0}),{posts:0,reels:0,stories:0});
  c={id:`CYC-SM-${Date.now()}`,packageId:pkg.id,packageName:pkg.name,clientId:pkg.clientId||"",clientName:pkg.clientName,clientMobile:pkg.clientMobile,monthKey:key,month:smMonthLabel(key),stage:"Plan",status:"Active",targets:{...pTargets,shoots:0},completed:{posts:0,reels:0,stories:0,shoots:0},adsIncluded:false,agencyAdFee:0,clientAdBudget:0,actualAdSpend:0,adCampaigns:[],contentItems:[],performance:{reach:0,impressions:0,messages:0,leads:0,profileVisits:0,engagements:0},activity:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  data.monthlyCycles.unshift(c); return c;
}
function smCycleStats(c){
  const items=Array.isArray(c?.contentItems)?c.contentItems:[];
  const by=(kind)=>{const a=items.filter(x=>String(x.contentType||"").toLowerCase()===kind); const published=a.filter(x=>x.status==="Published").length; return {total:Number(c?.targets?.[kind+"s"])||0,created:a.length,published,pending:Math.max(0,(Number(c?.targets?.[kind+"s"])||0)-published)};};
  const posts=by("post"), reels=by("reel"), stories=by("story");
  const ads=Array.isArray(c?.adCampaigns)?c.adCampaigns:[];
  const spend=ads.reduce((n,a)=>n+(Number(a.actualSpend)||0),0);
  return {posts,reels,stories,shoots:{total:Number(c?.targets?.shoots)||0,done:Number(c?.completed?.shoots)||0},published:posts.published+reels.published+stories.published,boosted:items.filter(x=>x.boosted).length,adSpend:spend,adBudget:Number(c?.clientAdBudget)||0,remainingAdBudget:Math.max(0,(Number(c?.clientAdBudget)||0)-spend),ads};
}
app.get("/api/social-management/packages", async(req,res)=>{
  try{ const d=await loadData(); const month=smMonthKey(req.query.month); const list=d.packages.filter(p=>p.type==="Management" && (!req.query.search || `${p.clientName} ${p.name}`.toLowerCase().includes(String(req.query.search).toLowerCase()))).map(p=>{const c=smEnsureCycle(p,d,month); const st=smCycleStats(c); return {...p,monthKey:month,cycleId:c.id,stats:st};}); if(list.length) await saveData(d); res.json(list); }catch(e){res.status(500).json({error:e.message});}
});
app.get("/api/social-management/packages/:id/dashboard", async(req,res)=>{
  try{ const d=await loadData(); const p=d.packages.find(x=>x.id===req.params.id && x.type==="Management"); if(!p)return res.status(404).json({error:"Management package not found"}); const month=smMonthKey(req.query.month); const c=smEnsureCycle(p,d,month); if(!c.contentItems) c.contentItems=[]; if(!c.adCampaigns)c.adCampaigns=[]; if(!c.performance)c.performance={reach:0,impressions:0,messages:0,leads:0,profileVisits:0,engagements:0}; if(!c.activity)c.activity=[]; const st=smCycleStats(c); if(st.adSpend!==Number(c.actualAdSpend||0))c.actualAdSpend=st.adSpend; await saveData(d); res.json({package:p,cycle:c,stats:st,history:d.monthlyCycles.filter(x=>x.packageId===p.id).sort((a,b)=>String(b.monthKey||b.month).localeCompare(String(a.monthKey||a.month))).map(x=>({monthKey:x.monthKey||smMonthKey(x.month),month:x.month,stage:x.stage,status:x.status,stats:smCycleStats(x)}))}); }catch(e){res.status(500).json({error:e.message});}
});
app.post("/api/social-management/packages/:id/cycles", async(req,res)=>{
  try{const d=await loadData(); const p=d.packages.find(x=>x.id===req.params.id&&x.type==="Management"); if(!p)return res.status(404).json({error:"Management package not found"}); const key=smMonthKey(req.body.monthKey||req.body.month); const existing=d.monthlyCycles.find(x=>x.packageId===p.id&&smMonthKey(x.monthKey||x.month)===key); if(existing)return res.status(409).json({error:"Aa month nu cycle already exists"}); const c=smEnsureCycle({...p,platforms:p.platforms},d,key); c.targets={posts:Number(req.body.targets?.posts)||0,reels:Number(req.body.targets?.reels)||0,stories:Number(req.body.targets?.stories)||0,shoots:Number(req.body.targets?.shoots)||0}; c.clientAdBudget=Number(req.body.clientAdBudget)||0;c.agencyAdFee=Number(req.body.agencyAdFee)||0;c.adsIncluded=!!req.body.adsIncluded;c.notes=cleanText(req.body.notes);await saveData(d);res.status(201).json(c);}catch(e){res.status(500).json({error:e.message});}
});
app.put("/api/social-management/cycles/:id", async(req,res)=>{try{const d=await loadData();const c=d.monthlyCycles.find(x=>x.id===req.params.id);if(!c)return res.status(404).json({error:"Cycle not found"});Object.assign(c,req.body,{id:c.id,updatedAt:new Date().toISOString()});if(req.body.monthKey)c.month=smMonthLabel(req.body.monthKey);await saveData(d);res.json(c);}catch(e){res.status(500).json({error:e.message});}});
app.post("/api/social-management/cycles/:id/content", async(req,res)=>{try{const d=await loadData();const c=d.monthlyCycles.find(x=>x.id===req.params.id);if(!c)return res.status(404).json({error:"Cycle not found"});const b=req.body||{};const type=["Post","Reel","Story"].includes(b.contentType)?b.contentType:"Post";const x={id:`SMC-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,clientId:c.clientId,clientName:c.clientName,packageId:c.packageId,cycleId:c.id,title:cleanText(b.title,"Untitled Content"),contentType:type,platform:cleanText(b.platform,"Instagram"),status:cleanText(b.status,"Planned"),scheduledDate:cleanText(b.scheduledDate),scheduledTime:cleanText(b.scheduledTime),assignedTo:cleanText(b.assignedTo),editor:cleanText(b.editor),mediaAssetUrl:cleanText(b.mediaAssetUrl),caption:cleanText(b.caption),hashtags:cleanText(b.hashtags),linkedProductionId:cleanText(b.linkedProductionId),boosted:!!b.boosted,boostSpend:Number(b.boostSpend)||0,notes:cleanText(b.notes),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};c.contentItems=Array.isArray(c.contentItems)?c.contentItems:[];c.contentItems.unshift(x);c.activity=Array.isArray(c.activity)?c.activity:[];c.activity.unshift({at:new Date().toISOString(),action:"Content added",summary:`${type}: ${x.title}`});await saveData(d);res.status(201).json(x);}catch(e){res.status(500).json({error:e.message});}});
app.put("/api/social-management/content/:id", async(req,res)=>{try{const d=await loadData();let found;for(const c of d.monthlyCycles||[]){const i=(c.contentItems||[]).findIndex(x=>x.id===req.params.id);if(i>=0){c.contentItems[i]={...c.contentItems[i],...req.body,id:req.params.id,updatedAt:new Date().toISOString()};found=c.contentItems[i];break;}}if(!found)return res.status(404).json({error:"Content not found"});await saveData(d);res.json(found);}catch(e){res.status(500).json({error:e.message});}});
app.delete("/api/social-management/content/:id", async(req,res)=>{try{const d=await loadData();for(const c of d.monthlyCycles||[]){const i=(c.contentItems||[]).findIndex(x=>x.id===req.params.id);if(i>=0){c.contentItems.splice(i,1);await saveData(d);return res.json({success:true});}}res.status(404).json({error:"Content not found"});}catch(e){res.status(500).json({error:e.message});}});
app.post("/api/social-management/cycles/:id/ads", async(req,res)=>{try{const d=await loadData();const c=d.monthlyCycles.find(x=>x.id===req.params.id);if(!c)return res.status(404).json({error:"Cycle not found"});const b=req.body||{};const a={id:`ADS-${Date.now()}`,campaign:cleanText(b.campaign,"Untitled Campaign"),platform:cleanText(b.platform,"Instagram"),contentId:cleanText(b.contentId),objective:cleanText(b.objective,"Engagement"),startDate:cleanText(b.startDate),endDate:cleanText(b.endDate),plannedBudget:Number(b.plannedBudget)||0,actualSpend:Number(b.actualSpend)||0,status:cleanText(b.status,"Running"),reach:Number(b.reach)||0,impressions:Number(b.impressions)||0,messages:Number(b.messages)||0,leads:Number(b.leads)||0,profileVisits:Number(b.profileVisits)||0,engagements:Number(b.engagements)||0,notes:cleanText(b.notes),createdAt:new Date().toISOString()};c.adCampaigns=Array.isArray(c.adCampaigns)?c.adCampaigns:[];c.adCampaigns.unshift(a);c.actualAdSpend=c.adCampaigns.reduce((n,x)=>n+(Number(x.actualSpend)||0),0);await saveData(d);res.status(201).json(a);}catch(e){res.status(500).json({error:e.message});}});
app.put("/api/social-management/ads/:id", async(req,res)=>{try{const d=await loadData();let found;for(const c of d.monthlyCycles||[]){const i=(c.adCampaigns||[]).findIndex(x=>x.id===req.params.id);if(i>=0){c.adCampaigns[i]={...c.adCampaigns[i],...req.body,id:req.params.id};c.actualAdSpend=c.adCampaigns.reduce((n,x)=>n+(Number(x.actualSpend)||0),0);found=c.adCampaigns[i];break;}}if(!found)return res.status(404).json({error:"Campaign not found"});await saveData(d);res.json(found);}catch(e){res.status(500).json({error:e.message});}});
app.delete("/api/social-management/ads/:id", async(req,res)=>{try{const d=await loadData();for(const c of d.monthlyCycles||[]){const i=(c.adCampaigns||[]).findIndex(x=>x.id===req.params.id);if(i>=0){c.adCampaigns.splice(i,1);c.actualAdSpend=c.adCampaigns.reduce((n,x)=>n+(Number(x.actualSpend)||0),0);await saveData(d);return res.json({success:true});}}res.status(404).json({error:"Campaign not found"});}catch(e){res.status(500).json({error:e.message});}});
app.put("/api/social-management/cycles/:id/performance", async(req,res)=>{try{const d=await loadData();const c=d.monthlyCycles.find(x=>x.id===req.params.id);if(!c)return res.status(404).json({error:"Cycle not found"});c.performance={...(c.performance||{}),reach:Number(req.body.reach)||0,impressions:Number(req.body.impressions)||0,messages:Number(req.body.messages)||0,leads:Number(req.body.leads)||0,profileVisits:Number(req.body.profileVisits)||0,engagements:Number(req.body.engagements)||0};await saveData(d);res.json(c.performance);}catch(e){res.status(500).json({error:e.message});}});

app.get("/api/monthly-cycles", async(req,res)=>{ const d=await loadData(); res.json(d.monthlyCycles); });
app.post("/api/monthly-cycles", async(req,res)=>{ const d=await loadData(),b=req.body||{},month=cleanText(b.month,new Date().toLocaleString("en-IN",{month:"long",year:"numeric"})); const x={id:`CYC-${month.replace(/[^0-9A-Za-z]/g,"")}-${Date.now().toString().slice(-4)}`,...b,month,status:b.status||"Active",stage:b.stage||"Plan",targets:b.targets||{posts:0,reels:0,stories:0,shoots:0},completed:b.completed||{posts:0,reels:0,stories:0,shoots:0},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}; d.monthlyCycles.unshift(x); await saveData(d); res.status(201).json(x); });
app.put("/api/monthly-cycles/:id", async(req,res)=>{ const d=await loadData(),i=d.monthlyCycles.findIndex(x=>x.id===req.params.id); if(i<0)return res.status(404).json({error:"Cycle not found"}); d.monthlyCycles[i]={...d.monthlyCycles[i],...req.body,id:d.monthlyCycles[i].id,updatedAt:new Date().toISOString()}; await saveData(d); res.json(d.monthlyCycles[i]); });

/* ---------------------------------------------------------------------- */
/* 64 Festival Posts — sales pipeline                                     */
/* Lead → Interested → Details Done → Demo Done → Payment Done →          */
/* Posts Sending (64) → Completed.                                        */
/* Payment aavta j Payments tab ma auto entry (mirrored) thai jaay che.   */
/* ---------------------------------------------------------------------- */
const FEST_STAGES = ["Lead", "Interested", "Details Done", "Demo Done", "Payment Done", "Posts Sending", "Completed"];
const FEST_PRE_PAYMENT = ["Lead", "Interested", "Details Done", "Demo Done"]; // stages you can move by hand
const FEST_TOTAL_POSTS = 64;
const festToday = () => new Date().toISOString().slice(0, 10);

// Normalises an order (also upgrades old records saved before the pipeline existed).
function festUpgrade(o) {
  const x = { ...o };
  x.postsTotal = Number(x.postsTotal) || FEST_TOTAL_POSTS;
  x.amount = Number(x.amount) || 0;
  x.paymentHistory = Array.isArray(x.paymentHistory) ? x.paymentHistory.slice() : [];
  const legacyPaid = Number(x.paidAmount) || 0;
  if (!x.paymentHistory.length && legacyPaid > 0) {
    x.paymentHistory = [{ id: "PH-legacy", date: x.createdDate || festToday(), amount: legacyPaid, type: "Payment", note: "Old record", method: "", reference: "", addedBy: "" }];
  }
  x.paidAmount = x.paymentHistory.reduce((n, h) => n + (Number(h.amount) || 0), 0);
  x.pendingAmount = Math.max(x.amount - x.paidAmount, 0);
  x.paymentStatus = computeStatus(x.amount, x.paidAmount);
  if (x.stage !== "Lost" && !FEST_STAGES.includes(x.stage)) {
    x.stage = x.deliveryStatus === "Completed" ? "Completed"
      : x.paidAmount > 0 && x.paidAmount >= x.amount ? "Payment Done"
      : x.paidAmount > 0 ? "Demo Done" : "Lead";
  }
  x.postsSent = Math.min(Math.max(Number(x.postsSent) || 0, 0), x.postsTotal);
  if (x.stage === "Completed" && x.postsSent === 0) x.postsSent = x.postsTotal;
  x.deliveryStatus = x.postsSent >= x.postsTotal ? "Completed" : x.postsSent > 0 ? "Partial" : "Pending";
  x.stageDates = x.stageDates && typeof x.stageDates === "object" ? { ...x.stageDates } : {};
  x.activity = Array.isArray(x.activity) ? x.activity.slice(-100) : [];
  return x;
}

function festLog(x, user, text) {
  x.activity.push({ at: new Date().toISOString(), by: user ? user.name : "", text });
  if (x.activity.length > 100) x.activity = x.activity.slice(-100);
}

function festSetStage(x, stage, user, text) {
  x.stage = stage;
  x.stageDates[stage] = festToday();
  if (stage === "Completed") x.completedDate = festToday();
  festLog(x, user, text || `Stage → ${stage}`);
}

// Keep Payments tab + the linked Lead in step with this order.
function festSync(data, x) {
  const entity = {
    id: x.id, clientId: x.clientId || "", clientName: x.clientName, clientMobile: x.clientMobile,
    businessName: x.businessName, instagram: x.instagram,
    name: `64 Festival Posts${x.businessName ? " — " + x.businessName : ""}`,
    startDate: (x.paymentHistory[0] && x.paymentHistory[0].date) || x.createdDate || festToday(),
    totalAmount: x.amount, paidAmount: x.paidAmount, pendingAmount: x.pendingAmount,
    paymentStatus: x.paymentStatus, dueDate: "", notes: x.notes || ""
  };
  if (x.paidAmount > 0) syncMirroredPayment(data, entity, "festival");
  else removeMirroredPayment(data, "festival", x.id);

  const lead = x.leadId ? data.leads.find((l) => l.id === x.leadId) : null;
  if (!lead) return;
  const idx = FEST_STAGES.indexOf(x.stage);
  if (idx >= FEST_STAGES.indexOf("Payment Done")) {
    const pay = data.payments.find((p) => p.sourceType === "festival" && p.sourceId === x.id);
    lead.status = "Converted";
    if (pay) lead.convertedPaymentId = pay.id;
  } else if (x.stage === "Lost") {
    if (lead.status !== "Converted") lead.status = "Lost";
  } else if (idx >= 1 && ["New", "Contacted", "Follow-up"].includes(lead.status)) {
    lead.status = "Interested";
  }
}

// Fully paid while still at "Demo Done"  →  Payment Done (and back if a payment is removed).
function festSettleStage(x, user) {
  if (x.stage === "Demo Done" && x.amount > 0 && x.paidAmount >= x.amount) {
    festSetStage(x, "Payment Done", user, `Payment poru thayu (₹${x.paidAmount}) — have posts mokalo`);
  } else if (["Payment Done", "Posts Sending", "Completed"].includes(x.stage) && x.paidAmount < x.amount && x.postsSent === 0) {
    festSetStage(x, "Demo Done", user, "Payment ghatyu — pacho Demo Done par");
  }
}

async function festFind(req, res) {
  const data = await loadData();
  const idx = data.festivalOrders.findIndex((o) => o.id === req.params.id);
  if (idx === -1) { res.status(404).json({ error: "Festival order not found" }); return null; }
  return { data, idx, x: festUpgrade(data.festivalOrders[idx]) };
}

const festStr = (v) => (v ?? "").toString().trim();

app.get("/api/festival-orders", async (req, res) => {
  try {
    const d = await loadData();
    let a = d.festivalOrders.map(festUpgrade);
    const q = festStr(req.query.search).toLowerCase();
    if (q) a = a.filter((x) => [x.clientName, x.businessName, x.clientMobile, x.instagram, x.stage].some((v) => String(v || "").toLowerCase().includes(q)));
    res.json(a);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/festival-orders", async (req, res) => {
  try {
    const d = await loadData(), b = req.body || {};
    let lead = null;
    if (b.leadId) {
      lead = d.leads.find((l) => l.id === b.leadId);
      if (!lead) return res.status(404).json({ error: "Lead malyo nahi." });
      if (d.festivalOrders.some((o) => o.leadId === lead.id)) return res.status(409).json({ error: "Aa lead nu festival order pehla thi che." });
    }
    const clientName = festStr(b.clientName) || (lead ? lead.name : "");
    const businessName = festStr(b.businessName) || (lead ? lead.businessName : "");
    if (!clientName && !businessName) return res.status(400).json({ error: "Client ke business nu naam jaruri che." });
    const x = festUpgrade({
      id: `FEST-${Date.now()}`,
      leadId: lead ? lead.id : "",
      clientName, businessName,
      clientMobile: festStr(b.clientMobile) || (lead ? lead.mobile : ""),
      instagram: festStr(b.instagram) || (lead ? lead.instagram : ""),
      plan: festStr(b.plan) || "₹299",
      amount: canMoney(req.user) ? Number(b.amount) || 0 : 0,
      driveLink: festStr(b.driveLink), notes: festStr(b.notes),
      stage: "Lead", postsTotal: FEST_TOTAL_POSTS, postsSent: 0, paymentHistory: [],
      createdDate: festToday(), stageDates: { Lead: festToday() }, activity: []
    });
    festLog(x, req.user, lead ? `Lead ${lead.id} mathi order banyu` : "Order banyu");
    d.festivalOrders.unshift(x);
    festSync(d, x);
    await saveData(d);
    res.status(201).json(x);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Edit details only (stage / payment / posts have their own endpoints below).
app.put("/api/festival-orders/:id", async (req, res) => {
  try {
    const f = await festFind(req, res); if (!f) return;
    const { data, idx, x } = f, b = req.body || {};
    ["clientName", "businessName", "clientMobile", "instagram", "plan", "driveLink", "notes"].forEach((k) => { if (b[k] !== undefined) x[k] = festStr(b[k]); });
    if (b.amount !== undefined && canMoney(req.user)) x.amount = Math.max(Number(b.amount) || 0, 0);
    const up = festUpgrade(x);
    festSettleStage(up, req.user);
    data.festivalOrders[idx] = up;
    festSync(data, up);
    await saveData(data);
    res.json(up);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Move through the sales steps by hand: Lead → Interested → Details Done → Demo Done (or Lost / back one step).
app.patch("/api/festival-orders/:id/stage", async (req, res) => {
  try {
    const f = await festFind(req, res); if (!f) return;
    const { data, idx, x } = f;
    const target = festStr(req.body && req.body.stage);
    const cur = x.stage;
    if (cur === "Lost") {
      if (target !== "Lead") return res.status(400).json({ error: "Lost order fakt 'Lead' ma pacho kholi shakay." });
    } else if (!FEST_PRE_PAYMENT.includes(cur)) {
      return res.status(400).json({ error: "Payment pachi stage hathe thi badli nathi shakati." });
    } else if (target === "Lost") {
      if (x.paidAmount > 0) return res.status(400).json({ error: "Payment aavi gayu che — Lost nathi kari shakato." });
    } else if (target === "Payment Done") {
      return res.status(400).json({ error: "Payment record karo, stage potani j badlase." });
    } else {
      const ci = FEST_PRE_PAYMENT.indexOf(cur), ti = FEST_PRE_PAYMENT.indexOf(target);
      if (ti === -1 || Math.abs(ti - ci) !== 1) return res.status(400).json({ error: "Stage ek ek step j badli shakay." });
      if (ti < ci && x.paidAmount > 0) return res.status(400).json({ error: "Payment aavi gayu che — pachi nathi java deta." });
    }
    if (target === "Lost") x.lostReason = festStr(req.body.reason);
    festSetStage(x, target, req.user, target === "Lost" ? `Lost${x.lostReason ? ": " + x.lostReason : ""}` : `Stage → ${target}`);
    data.festivalOrders[idx] = x;
    festSync(data, x);
    await saveData(data);
    res.json(x);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Payment received (needs Payments access). Demo pachi j. Full paid thay etle Payment Done + Payments ma entry.
app.post("/api/festival-orders/:id/payment", async (req, res) => {
  try {
    const f = await festFind(req, res); if (!f) return;
    const { data, idx, x } = f, b = req.body || {};
    if (FEST_STAGES.indexOf(x.stage) < FEST_STAGES.indexOf("Demo Done")) return res.status(400).json({ error: "Pehla demo done karo, pachi payment lo." });
    if (!(x.amount > 0)) return res.status(400).json({ error: "Pehla order ni amount set karo (Edit)." });
    const amount = Number(b.amount) || 0;
    if (amount <= 0) return res.status(400).json({ error: "Sachi amount nakho." });
    if (amount > x.pendingAmount) return res.status(400).json({ error: `Baki fakt ₹${x.pendingAmount} che.` });
    x.paymentHistory.push(normalizePaymentHistoryEntry({
      date: b.date, amount, type: x.paidAmount + amount >= x.amount ? "Final" : "Advance",
      method: b.method, note: b.note, addedBy: req.user.name
    }));
    const up = festUpgrade(x);
    festLog(up, req.user, `Payment ₹${amount}${b.method ? " (" + festStr(b.method) + ")" : ""}`);
    festSettleStage(up, req.user);
    data.festivalOrders[idx] = up;
    festSync(data, up);
    await saveData(data);
    res.json(up);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/festival-orders/:id/payment/:entryId", async (req, res) => {
  try {
    const f = await festFind(req, res); if (!f) return;
    const { data, idx, x } = f;
    if (x.postsSent > 0) return res.status(400).json({ error: "Posts moklya pachi payment entry kadhi nathi shakati." });
    if (!x.paymentHistory.some((h) => h.id === req.params.entryId)) return res.status(404).json({ error: "Payment entry malyi nahi." });
    x.paymentHistory = x.paymentHistory.filter((h) => h.id !== req.params.entryId);
    const up = festUpgrade(x);
    festLog(up, req.user, "Payment entry kadhi");
    festSettleStage(up, req.user);
    data.festivalOrders[idx] = up;
    festSync(data, up);
    await saveData(data);
    res.json(up);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Posts sent counter (count can be negative to correct a mistake). 64/64 → Completed.
app.post("/api/festival-orders/:id/posts", async (req, res) => {
  try {
    const f = await festFind(req, res); if (!f) return;
    const { data, idx, x } = f;
    if (FEST_STAGES.indexOf(x.stage) < FEST_STAGES.indexOf("Payment Done")) return res.status(400).json({ error: "Payment pehla, pachi posts." });
    const count = parseInt(req.body && req.body.count, 10);
    if (!Number.isInteger(count) || count === 0 || Math.abs(count) > x.postsTotal) return res.status(400).json({ error: "Sacho posts no number nakho." });
    const before = x.postsSent;
    x.postsSent = Math.min(Math.max(before + count, 0), x.postsTotal);
    if (x.postsSent === before) return res.json(x);
    if (!x.sentDate && x.postsSent > 0) x.sentDate = festToday();
    const up = festUpgrade(x);
    const stage = up.postsSent >= up.postsTotal ? "Completed" : up.postsSent > 0 ? "Posts Sending" : "Payment Done";
    festLog(up, req.user, `Posts ${count > 0 ? "+" : ""}${count} → ${up.postsSent}/${up.postsTotal}`);
    if (stage !== up.stage) festSetStage(up, stage, req.user, stage === "Completed" ? `Badha ${up.postsTotal} posts moklya ✓` : `Stage → ${stage}`);
    if (stage !== "Completed") up.completedDate = "";
    data.festivalOrders[idx] = up;
    festSync(data, up);
    await saveData(data);
    res.json(up);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/festival-orders/:id", async (req, res) => {
  try {
    const d = await loadData(), i = d.festivalOrders.findIndex((x) => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: "Festival order not found" });
    d.festivalOrders.splice(i, 1);
    removeMirroredPayment(d, "festival", req.params.id);
    await saveData(d);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

/* ---------------------------------------------------------------------- */
/* Categories                                                             */
/* ---------------------------------------------------------------------- */

app.get("/api/categories", async (req, res) => {
  const data = await loadData();
  res.json(data.categories);
});

app.post("/api/categories", async (req, res) => {
  try {
    const data = await loadData();
    const name = (req.body.name || "").toString().trim();
    if (!name) {
      return res.status(400).json({ error: "Category name is required" });
    }
    if (data.categories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: "Category already exists" });
    }
    data.categories.push(name);
    await saveData(data);
    res.json(data.categories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/categories/:name", async (req, res) => {
  try {
    const data = await loadData();
    const name = decodeURIComponent(req.params.name);
    const idx = data.categories.findIndex((c) => c === name);
    if (idx === -1) {
      return res.status(404).json({ error: "Category not found" });
    }
    data.categories.splice(idx, 1);
    await saveData(data);
    res.json(data.categories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Expenses                                                               */
/* ---------------------------------------------------------------------- */

app.get("/api/expenses", async (req, res) => {
  const data = await loadData();
  res.json(data.expenses);
});

app.post("/api/expenses", async (req, res) => {
  try {
    const data = await loadData();
    const expense = normalizeExpense(req.body, {});
    expense.id = nextExpenseId(data.expenses);
    expense.createdAt = new Date().toISOString();
    data.expenses.push(expense);
    await saveData(data);
    res.json(expense);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/expenses/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.expenses.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Expense not found" });
    }
    const updated = normalizeExpense(req.body, data.expenses[idx]);
    updated.id = data.expenses[idx].id;
    data.expenses[idx] = updated;
    await saveData(data);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/expenses/:id", async (req, res) => {
  try {
    const data = await loadData();
    const idx = data.expenses.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: "Expense not found" });
    }
    data.expenses.splice(idx, 1);
    await saveData(data);
    res.json({ success: true, message: "Expense deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/expense-categories", async (req, res) => {
  const data = await loadData();
  res.json(data.expenseCategories);
});

app.post("/api/expense-categories", async (req, res) => {
  try {
    const data = await loadData();
    const name = (req.body.name || "").toString().trim();
    if (!name) {
      return res.status(400).json({ error: "Category name is required" });
    }
    if (data.expenseCategories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: "Category already exists" });
    }
    data.expenseCategories.push(name);
    await saveData(data);
    res.json(data.expenseCategories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Settings                                                               */
/* ---------------------------------------------------------------------- */

/* ---------------------------------------------------------------------- */
/* WhatsApp bulk (wa.me): message templates + "kone mokalyu" log          */
/* ---------------------------------------------------------------------- */

const WA_MAX_TEMPLATES = 30;
const WA_LOG_KEEP = 3000;

app.get("/api/whatsapp", async (req, res) => {
  const data = await loadData();
  res.json({ templates: data.waTemplates, log: data.waLog.slice(-1000) });
});

app.put("/api/whatsapp/templates", async (req, res) => {
  try {
    const list = Array.isArray(req.body && req.body.templates) ? req.body.templates : null;
    if (!list) return res.status(400).json({ error: "Templates ni list joie." });
    if (list.length > WA_MAX_TEMPLATES) return res.status(400).json({ error: `Vadhaare ma vadhaare ${WA_MAX_TEMPLATES} templates.` });
    const seen = new Set();
    const clean = [];
    for (const t of list) {
      const name = cleanText(t && t.name).slice(0, 60);
      const text = String((t && t.text) || "").slice(0, 1000);
      if (!name || !text.trim()) return res.status(400).json({ error: "Darek template ma naam ane message joie." });
      let id = cleanText(t.id).slice(0, 40);
      if (!id || seen.has(id)) id = "WAT-" + crypto.randomBytes(4).toString("hex");
      seen.add(id);
      clean.push({ id, name, text });
    }
    const data = await loadData();
    data.waTemplates = clean;
    await saveData(data);
    res.json(clean);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/whatsapp/log", async (req, res) => {
  try {
    const entries = Array.isArray(req.body && req.body.entries) ? req.body.entries.slice(0, 200) : [];
    if (!entries.length) return res.status(400).json({ error: "Entries joie." });
    const data = await loadData();
    const at = new Date().toISOString();
    entries.forEach((e) => {
      data.waLog.push({
        id: "WAL-" + crypto.randomBytes(4).toString("hex"),
        at,
        by: req.user.name,
        clientKey: cleanText(e && e.clientKey).slice(0, 120),
        name: cleanText(e && e.name).slice(0, 120),
        mobile: cleanText(e && e.mobile).slice(0, 20),
        templateId: cleanText(e && e.templateId).slice(0, 40),
        templateName: cleanText(e && e.templateName).slice(0, 60)
      });
    });
    if (data.waLog.length > WA_LOG_KEEP) data.waLog = data.waLog.slice(-WA_LOG_KEEP);
    await saveData(data);
    res.json({ ok: true, count: entries.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Stored files + auto backups                                            */
/* ---------------------------------------------------------------------- */

const SAFE_INLINE_MIME = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/;

app.get("/api/files/:id", async (req, res) => {
  try {
    const { rows } = await dbq().query("SELECT mime, data FROM app_files WHERE id = $1", [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: "File malyi nahi." });
    const inline = SAFE_INLINE_MIME.test(rows[0].mime);
    res.setHeader("Content-Type", inline ? rows[0].mime : "application/octet-stream");
    if (!inline) res.setHeader("Content-Disposition", "attachment");
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable"); // id = content hash
    res.send(rows[0].data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/backups", async (req, res) => {
  try {
    const list = await dbq().query("SELECT id, day::text AS day, kind, size, created_at FROM app_backups ORDER BY day DESC, kind LIMIT 60");
    const size = await dbq().query("SELECT octet_length(data::text) AS bytes FROM app_data WHERE id = $1", [ROW_ID]);
    const files = await dbq().query("SELECT count(*)::int AS n, COALESCE(sum(size), 0)::bigint AS bytes FROM app_files");
    res.json({
      backups: list.rows,
      dbBytes: Number(size.rows[0] ? size.rows[0].bytes : 0),
      files: { count: files.rows[0].n, bytes: Number(files.rows[0].bytes) }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/backups/run", async (req, res) => {
  try {
    await runBackup("manual", dbq());
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/backups/:id/download", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "Backup id sacho nathi." });
    const { rows } = await dbq().query("SELECT day::text AS day, kind, data FROM app_backups WHERE id = $1", [id]);
    if (!rows[0]) return res.status(404).json({ error: "Backup malyo nahi." });
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="agencyos-${rows[0].kind}-${rows[0].day}.json"`);
    res.send(JSON.stringify(rows[0].data, null, 2));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Team tasks — relational PostgreSQL implementation                      */
/* ---------------------------------------------------------------------- */

const TASK_PRIORITIES = ["Urgent", "High", "Medium", "Low"];
const TASK_STATUSES = ["Open", "In Progress", "Review", "Done"];
const isOwnerOrManager = (user) => user?.role === "owner" || user?.permissions?.tasks?.manage === true;
const taskToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

function normalizeTaskDate(value) {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? text : null;
}

function taskOut(row) {
  const dueDate = row.due_date ? String(row.due_date).slice(0, 10) : "";
  const status = row.status || "Open";
  const completedAt = row.completed_at ? new Date(row.completed_at).toISOString() : "";
  return {
    id: row.id,
    title: row.title,
    notes: row.notes || "",
    assignedTo: row.assigned_to == null ? "" : String(row.assigned_to),
    assignedToName: row.assigned_to_name || "",
    priority: row.priority || "Medium",
    dueDate,
    status,
    createdBy: row.created_by == null ? "" : String(row.created_by),
    createdByName: row.created_by_name || "",
    clientKey: row.client_key || "",
    workId: row.work_id || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    completedAt,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : "",
    overdue: status !== "Done" && !!dueDate && dueDate < taskToday()
  };
}

function taskCanSee(row, user) {
  return isOwnerOrManager(user) || Number(row.assigned_to) === Number(user.id) || Number(row.created_by) === Number(user.id);
}

app.get("/api/task-assignees", async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT id, name, role FROM users WHERE active = TRUE ORDER BY name");
    res.json(rows);
  } catch (err) {
    console.error("Task assignee load failed:", err.message);
    res.status(500).json({ error: "Team members load nathi thai shakya." });
  }
});

app.get("/api/tasks", async (req, res) => {
  try {
    const scopeKeys=await allowedClientKeys(req.user);
    const { rows } = await pool.query(`
      SELECT * FROM tasks
      WHERE ($1::boolean OR assigned_to = $2 OR created_by = $2)
        AND ($3::boolean OR client_key IS NULL OR client_key = ANY($4::text[]))
      ORDER BY CASE status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Review' THEN 3 ELSE 4 END,
               due_date NULLS LAST, created_at DESC
    `, [isOwnerOrManager(req.user), req.user.id, scopeKeys===null, scopeKeys===null?[]:[...scopeKeys]]);
    res.json(rows.map(taskOut));
  } catch (err) {
    console.error("Task list failed:", err.message);
    res.status(500).json({ error: "Tasks load nathi thai shakya." });
  }
});

app.post("/api/tasks", async (req, res) => {
  try {
    const db = dbq();
    const b = req.body || {};
    const title = cleanText(b.title).slice(0, 140);
    if (!title) return res.status(400).json({ error: "Task nu title joie." });
    const assignedId = Number(b.assignedTo);
    if (!Number.isSafeInteger(assignedId) || assignedId < 1) return res.status(400).json({ error: "Task kone assign karvu che te chuno." });
    const member = await db.query("SELECT id, name FROM users WHERE id = $1 AND active = TRUE", [assignedId]);
    if (!member.rows[0]) return res.status(400).json({ error: "Aa team member active nathi ke malyo nahi." });
    const priority = TASK_PRIORITIES.includes(b.priority) ? b.priority : "Medium";
    const status = TASK_STATUSES.includes(b.status) ? b.status : "Open";
    if (b.dueDate && !normalizeTaskDate(b.dueDate)) return res.status(400).json({ error: "Due date valid nathi." });
    const dueDate = normalizeTaskDate(b.dueDate);
    const id = "TSK-" + crypto.randomBytes(5).toString("hex");
    const completedAt = status === "Done" ? new Date() : null;
    const taskClientKey=cleanText(b.clientKey);
    const scopeKeys=await allowedClientKeys(req.user);
    if(taskClientKey && !(await userCan(req.user,"clients","view"))) return res.status(403).json({error:"Client link karva Clients view permission joie."});
    if(taskClientKey && scopeKeys!==null && !scopeKeys.has(taskClientKey)) return res.status(404).json({error:"Client access nathi."});
    const { rows } = await db.query(`
      INSERT INTO tasks (id,title,notes,assigned_to,assigned_to_name,priority,due_date,status,created_by,created_by_name,completed_at,client_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *
    `, [id, title, cleanText(b.notes).slice(0, 2000), member.rows[0].id, member.rows[0].name, priority, dueDate, status, req.user.id, req.user.name, completedAt, taskClientKey || null]);
    await logActivity(db, req.user, "task_created", "task", id, `${req.user.name} assigned "${title}" to ${member.rows[0].name}`, { status, priority, dueDate });
    res.status(201).json(taskOut(rows[0]));
  } catch (err) {
    console.error("Task create failed:", err.message);
    res.status(500).json({ error: "Task create nathi thayu." });
  }
});

app.put("/api/tasks/:id", async (req, res) => {
  try {
    const db = dbq();
    const found = await db.query("SELECT * FROM tasks WHERE id = $1 FOR UPDATE", [req.params.id]);
    const current = found.rows[0];
    if (!current) return res.status(404).json({ error: "Task malyu nahi." });
    const scopeKeys=await allowedClientKeys(req.user);
    if (scopeKeys!==null && current.client_key && !scopeKeys.has(String(current.client_key))) return res.status(404).json({error:"Task not found."});
    if (!taskCanSee(current, req.user)) return res.status(403).json({ error: "Aa task tamaru nathi." });
    const b = req.body || {};
    if(b.clientKey!==undefined && b.clientKey && !(await userCan(req.user,"clients","view"))) return res.status(403).json({error:"Client link karva Clients view permission joie."});
    if(b.clientKey!==undefined && scopeKeys!==null && b.clientKey && !scopeKeys.has(String(b.clientKey))) return res.status(404).json({error:"Client access nathi."});
    const canEditAll = isOwnerOrManager(req.user) || req.user.permissions?.tasks?.edit === true || Number(current.created_by) === Number(req.user.id);
    const hasDetails = ["title", "notes", "priority", "dueDate", "assignedTo"].some((key) => b[key] !== undefined);
    if (hasDetails && !canEditAll) return res.status(403).json({ error: "Aa task tame edit nathi kari shakta, matra status badli shako." });

    const title = b.title === undefined ? current.title : cleanText(b.title).slice(0, 140);
    if (!title) return res.status(400).json({ error: "Task nu title joie." });
    const notes = b.notes === undefined ? current.notes : cleanText(b.notes).slice(0, 2000);
    const priority = b.priority === undefined ? current.priority : b.priority;
    if (!TASK_PRIORITIES.includes(priority)) return res.status(400).json({ error: "Priority khoti che." });
    if (b.dueDate !== undefined && b.dueDate && !normalizeTaskDate(b.dueDate)) return res.status(400).json({ error: "Due date valid nathi." });
    const dueDate = b.dueDate === undefined ? (current.due_date ? String(current.due_date).slice(0, 10) : null) : normalizeTaskDate(b.dueDate);

    let assignee = current.assigned_to;
    let assigneeName = current.assigned_to_name;
    if (b.assignedTo !== undefined && String(b.assignedTo) !== String(current.assigned_to)) {
      const assignedId = Number(b.assignedTo);
      if (!Number.isSafeInteger(assignedId) || assignedId < 1) return res.status(400).json({ error: "Assignee valid nathi." });
      const member = await db.query("SELECT id, name FROM users WHERE id = $1 AND active = TRUE", [assignedId]);
      if (!member.rows[0]) return res.status(400).json({ error: "Aa team member active nathi ke malyo nahi." });
      assignee = member.rows[0].id;
      assigneeName = member.rows[0].name;
    }

    const status = b.status === undefined ? current.status : b.status;
    if (!TASK_STATUSES.includes(status)) return res.status(400).json({ error: "Status khotu nathi." });
    const completedAt = status === "Done" ? (current.completed_at || new Date()) : null;
    const { rows } = await db.query(`
      UPDATE tasks SET title=$1, notes=$2, priority=$3, due_date=$4, assigned_to=$5, assigned_to_name=$6,
        status=$7, completed_at=$8, client_key=$9, updated_at=now()
      WHERE id=$10 RETURNING *
    `, [title, notes, priority, dueDate, assignee, assigneeName, status, completedAt, b.clientKey===undefined?current.client_key:(cleanText(b.clientKey)||null), req.params.id]);
    await logActivity(db, req.user, "task_updated", "task", current.id, `${req.user.name} updated task "${title}"`, { status, priority, dueDate });
    res.json(taskOut(rows[0]));
  } catch (err) {
    console.error("Task update failed:", err.message);
    res.status(500).json({ error: "Task update nathi thayu." });
  }
});

app.delete("/api/tasks/:id", async (req, res) => {
  try {
    const db = dbq();
    const found = await db.query("SELECT * FROM tasks WHERE id = $1 FOR UPDATE", [req.params.id]);
    const task = found.rows[0];
    if (!task) return res.status(404).json({ error: "Task malyu nahi." });
    const scopeKeys=await allowedClientKeys(req.user);
    if (scopeKeys!==null && task.client_key && !scopeKeys.has(String(task.client_key))) return res.status(404).json({error:"Task not found."});
    if (!taskCanSee(task, req.user)) {
      return res.status(403).json({ error: "Aa task tame delete nathi kari shakta." });
    }
    await db.query("DELETE FROM tasks WHERE id = $1", [req.params.id]);
    await logActivity(db, req.user, "task_deleted", "task", task.id, `${req.user.name} deleted task "${task.title}"`, null);
    res.json({ ok: true });
  } catch (err) {
    console.error("Task delete failed:", err.message);
    res.status(500).json({ error: "Task delete nathi thayu." });
  }
});

app.get("/api/tasks/:id/activity", async (req, res) => {
  try {
    const task = (await pool.query("SELECT * FROM tasks WHERE id = $1", [req.params.id])).rows[0];
    if (!task) return res.status(404).json({ error: "Task malyu nahi." });
    const scopeKeys=await allowedClientKeys(req.user);
    if (scopeKeys!==null && task.client_key && !scopeKeys.has(String(task.client_key))) return res.status(404).json({error:"Task not found."});
    if (!taskCanSee(task, req.user)) return res.status(403).json({ error: "Aa task ni activity jovani permission nathi." });
    const { rows } = await pool.query(
      "SELECT id, at, user_name, action, summary FROM activity_log WHERE entity = 'task' AND entity_id = $1 ORDER BY id DESC LIMIT 30",
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    console.error("Task activity load failed:", err.message);
    res.status(500).json({ error: "Task activity load nathi thai." });
  }
});

app.get("/api/settings", async (req, res) => {
  const data = await loadData();
  res.json(data.settings);
});

app.put("/api/settings", async (req, res) => {
  try {
    const data = await loadData();
    data.settings = { ...data.settings, ...req.body };
    await saveData(data);
    res.json(data.settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Dashboard                                                              */
/* ---------------------------------------------------------------------- */

app.get("/api/dashboard", async (req, res) => {
  const data = await loadData(); const keys=await allowedClientKeys(req.user);
  res.json(buildDashboard(data.payments.filter(p=>clientAllowed(p,keys)), req.query.month));
});

// Single-request app bootstrap: combines initial startup data with 1 cached DB pass + RBAC/client-scope filtering.
app.get("/api/bootstrap", async (req, res) => {
  try {
    const u = req.user;
    const [data, permissions, keys, clientAccessRows] = await Promise.all([
      loadData(),
      effectivePermissions(u),
      allowedClientKeys(u),
      pool.query("SELECT client_key FROM aos_user_client_access WHERE user_id=$1 ORDER BY client_key", [u.id])
    ]);
    const canMod = (m) => u.role === "owner" || Boolean(permissions?.[m]?.view);
    const hasMoney = canMoney(u);
    const mask = (v) => (hasMoney ? v : stripMoney("/bootstrap", v));

    const paymentsAllowed = canMod("payments") ? data.payments.filter((p) => clientAllowed(p, keys)) : [];
    const leadsAllowed = canMod("leads") ? data.leads.filter((l) => clientAllowed(l, keys)) : [];
    const profilesAllowed = canMod("clients")
      ? (keys === null ? data.clientProfiles : Object.fromEntries(Object.entries(data.clientProfiles || {}).filter(([k]) => keys.has(String(k)))))
      : {};
    let tasksAllowed = [];
    if (canMod("tasks")) {
      const { rows } = await pool.query(`
        SELECT * FROM tasks
        WHERE ($1::boolean OR assigned_to = $2 OR created_by = $2)
          AND ($3::boolean OR client_key IS NULL OR client_key = ANY($4::text[]))
        ORDER BY CASE status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Review' THEN 3 ELSE 4 END,
                 due_date NULLS LAST, created_at DESC
      `, [isOwnerOrManager(u), u.id, keys === null, keys === null ? [] : [...keys]]);
      tasksAllowed = rows.map(taskOut);
    }

    res.json({
      me: {
        id: u.id, name: u.name, email: u.email, role: u.role, roleId: u.role_id || null,
        access: ACCESS[u.role] || {}, permissions,
        clientScope: { mode: u.client_scope_mode || "all", clients: clientAccessRows.rows.map((x) => x.client_key) }
      },
      payments: mask(paymentsAllowed),
      categories: data.categories,
      settings: data.settings,
      expenses: canMod("expenses") ? data.expenses : [],
      expenseCategories: data.expenseCategories,
      leads: leadsAllowed,
      platformOptions: data.platformOptions,
      clientProfiles: profilesAllowed,
      dashboard: canMod("dashboard") ? mask(buildDashboard(data.payments.filter((p) => clientAllowed(p, keys)), req.query.month)) : null,
      tasks: tasksAllowed
    });
  } catch (err) {
    console.error("Bootstrap error:", err);
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------- */
/* Overview — computed analytics (derives from payments + packages+leads) */
/* ---------------------------------------------------------------------- */

app.get("/api/overview", async (req, res) => {
  const data = await loadData(); const keys=await allowedClientKeys(req.user);
  if(keys!==null){
    for(const field of ["payments","leads","oneTimeJobs","packages","contentProduction","shoots","designs","socialMediaPosts","monthlyCycles","festivalOrders"]) if(Array.isArray(data[field])) data[field]=data[field].filter(x=>clientAllowed(x,keys));
  }
  res.json(buildOverview(data, req.query.month));
});

/* ---------------------------------------------------------------------- */
/* Reports                                                                */
/* ---------------------------------------------------------------------- */

// Optional date range (YYYY-MM-DD) on the payment date, used by Reports.
function filterPaymentsByRange(payments, from, to) {
  const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
  from = ok(from) ? from : "";
  to = ok(to) ? to : "";
  if (!from && !to) return payments;
  return payments.filter((p) => {
    const d = String(p.date || "").slice(0, 10);
    return d && (!from || d >= from) && (!to || d <= to);
  });
}

app.get("/api/reports", async (req, res) => {
  const data = await loadData();
  const type = req.query.type || "monthly";
  const status = req.query.status || "";
  const keys=await allowedClientKeys(req.user);
  const payments = filterPaymentsByRange(data.payments.filter(p=>clientAllowed(p,keys)), req.query.from, req.query.to);
  res.json(buildReport(payments, type, status));
});

app.get("/api/reports/top-clients", async (req, res) => {
  const data = await loadData();
  const keys=await allowedClientKeys(req.user);
  const payments = filterPaymentsByRange(data.payments.filter(p=>clientAllowed(p,keys)), req.query.from, req.query.to);
  const clients = buildClients(payments, data.clientIds)
    .sort((a, b) => b.totalBusiness - a.totalBusiness)
    .slice(0, 10)
    .map((c) => ({
      clientName: c.clientName,
      businessName: c.businessName,
      totalBusiness: c.totalBusiness,
      totalPending: c.totalPending
    }));
  res.json(clients);
});

/* ---------------------------------------------------------------------- */
/* Export CSV                                                             */
/* ---------------------------------------------------------------------- */

app.get("/api/export/csv", async (req, res) => {
  const data = await loadData(); const keys=await allowedClientKeys(req.user);
  const csv = paymentsToCsv(data.payments.filter(p=>clientAllowed(p,keys)));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="payments-export-${Date.now()}.csv"`);
  res.send("\uFEFF" + csv);
});

app.get("/api/export/expenses-csv", async (req, res) => {
  const data = await loadData();
  const csv = expensesToCsv(data.expenses);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="expenses-export-${Date.now()}.csv"`);
  res.send("\uFEFF" + csv);
});

app.get("/api/export/leads-csv", async (req, res) => {
  const data = await loadData(); const keys=await allowedClientKeys(req.user);
  const csv = leadsToCsv(data.leads.filter(l=>clientAllowed(l,keys)));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="leads-export-${Date.now()}.csv"`);
  res.send("\uFEFF" + csv);
});

/* ---------------------------------------------------------------------- */
/* Backup / Restore                                                       */
/* ---------------------------------------------------------------------- */

async function restoreTasksFromBackup(list, db = dbq()) {
  // Called from /api/restore inside the existing request transaction.
  await db.query("DELETE FROM tasks");
  for (const t of (Array.isArray(list) ? list : [])) {
    if (!t || !t.id || !String(t.title || "").trim()) continue;
    const assigned = Number(t.assignedTo);
    const creator = Number(t.createdBy);
    const status = TASK_STATUSES.includes(t.status) ? t.status : "Open";
    const priority = TASK_PRIORITIES.includes(t.priority) ? t.priority : "Medium";
    const dueDate = normalizeTaskDate(t.dueDate);
    await db.query(`INSERT INTO tasks (id,title,notes,assigned_to,assigned_to_name,priority,due_date,status,created_by,created_by_name,created_at,completed_at,metadata)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`, [
      String(t.id), String(t.title).slice(0, 140), String(t.notes || "").slice(0, 2000),
      Number.isSafeInteger(assigned) && assigned > 0 ? assigned : null, String(t.assignedToName || ""), priority, dueDate, status,
      Number.isSafeInteger(creator) && creator > 0 ? creator : null, String(t.createdByName || ""),
      t.createdAt && !Number.isNaN(Date.parse(t.createdAt)) ? new Date(t.createdAt) : new Date(),
      t.completedAt && !Number.isNaN(Date.parse(t.completedAt)) ? new Date(t.completedAt) : null,
      JSON.stringify(t)
    ]);
  }
}

app.get("/api/backup", async (req, res) => {
  const data = await loadData();
  const taskRows = await pool.query("SELECT * FROM tasks ORDER BY created_at");
  data.tasks = taskRows.rows.map(taskOut);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="payflow-backup-${Date.now()}.json"`);
  res.send(JSON.stringify(data, null, 2));
});

app.post("/api/restore", upload.single("backupFile"), reenterDb, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No backup file provided" });
    }
    const parsed = JSON.parse(req.file.buffer.toString("utf8"));
    const restored = {
      payments: Array.isArray(parsed.payments) ? parsed.payments : [],
      categories: Array.isArray(parsed.categories) ? parsed.categories : [...DEFAULT_DATA.categories],
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      expenseCategories: Array.isArray(parsed.expenseCategories) ? parsed.expenseCategories : [...DEFAULT_DATA.expenseCategories],
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      leadSources: Array.isArray(parsed.leadSources) ? parsed.leadSources : [...DEFAULT_DATA.leadSources],
      settings: {
        ...DEFAULT_DATA.settings,
        ...(parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {})
      },
      oneTimeJobs: Array.isArray(parsed.oneTimeJobs) ? parsed.oneTimeJobs : [],
      packages: Array.isArray(parsed.packages) ? parsed.packages : [],
      clientProfiles: parsed.clientProfiles && typeof parsed.clientProfiles === "object" ? parsed.clientProfiles : {},
      clientIds: parsed.clientIds && typeof parsed.clientIds === "object" ? parsed.clientIds : {},
      calendarEvents: Array.isArray(parsed.calendarEvents) ? parsed.calendarEvents : [],
      platformOptions: Array.isArray(parsed.platformOptions) ? parsed.platformOptions : [...DEFAULT_DATA.platformOptions],
      contentProduction: Array.isArray(parsed.contentProduction) ? parsed.contentProduction : [],
      shoots: Array.isArray(parsed.shoots) ? parsed.shoots : [],
      designs: Array.isArray(parsed.designs) ? parsed.designs : [],
      socialMediaPosts: Array.isArray(parsed.socialMediaPosts) ? parsed.socialMediaPosts : [],
      monthlyCycles: Array.isArray(parsed.monthlyCycles) ? parsed.monthlyCycles : [],
      festivalOrders: Array.isArray(parsed.festivalOrders) ? parsed.festivalOrders : [],
      waTemplates: Array.isArray(parsed.waTemplates) ? parsed.waTemplates : [],
      waLog: Array.isArray(parsed.waLog) ? parsed.waLog : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : []
    };
    const restoredTasks = restored.tasks;
    restored.tasks = []; // relational table is the single source of truth
    await saveData(restored);
    await restoreTasksFromBackup(restoredTasks);
    res.json({ success: true, message: "Backup restored successfully" });
  } catch (err) {
    res.status(500).json({ error: "Invalid backup file: " + err.message });
  }
});

mountWorkRoutes(app, {
  pool,
  dbq,
  loadData,
  saveData,
  allowedClientKeys,
  userCan,
  canMoney,
  logActivity,
  syncMirroredPayment,
  removeMirroredPayment,
  normalizeOneTimeJob,
  normalizePackage,
  enrichPackage,
  normalizePaymentHistoryEntry,
  buildClients,
  nextId
});

mountFinanceRoutes(app, {
  pool,
  loadData,
  saveInlineUploadToAppFiles: workEngine.saveInlineUploadToAppFiles,
  canMoney,
  logActivity
});

/* ---------------------------------------------------------------------- */
/* Start server                                                           */
/* ---------------------------------------------------------------------- */

let dbReady = false;
let dbLastError = null;
let dbInitPromise = null;

function ensureDbReady() {
  if (dbReady) return Promise.resolve();
  if (!dbInitPromise) {
    dbInitPromise = initDb()
      .then(() => {
        dbReady = true;
        dbLastError = null;
        console.log("Database connected.");
      })
      .catch((err) => {
        dbReady = false;
        dbLastError = err.message;
        dbInitPromise = null;
        throw err;
      });
  }
  return dbInitPromise;
}

function connectDb(attempt = 1) {
  ensureDbReady()
    .then(() => {
      startBackupScheduler();
    })
    .catch((err) => {
      const delay = Math.min(30000, attempt * 3000);
      console.error(
        `Database connection failed (attempt ${attempt}): ${err.message} — retrying in ${delay / 1000}s`
      );
      setTimeout(() => connectDb(attempt + 1), delay);
    });
}

// Bind the HTTP port immediately when running as a normal Node server
// (local or Render/VPS). On Vercel serverless, export the Express app instead.
if (!IS_VERCEL && require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Payment Manager running on http://localhost:${PORT}`);
  });
  try {
    const u = new URL(process.env.DATABASE_URL || "");
    console.log(`DB target -> host=${u.hostname} port=${u.port} user=${u.username}`);
  } catch {
    console.error("DATABASE_URL is missing or not a valid connection string.");
  }
  connectDb();
}

module.exports = app;

// Safety net: in newer Node versions an unhandled promise rejection
// terminates the process. Several routes above don't wrap loadData()/
// saveData() in try/catch, so a DB hiccup there would previously be able
// to crash the whole server, not just that one request. Log it instead.
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection (ignored, server stays up):", err);
});