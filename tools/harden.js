// AgencyOS security hardening patch.
// Run from the project folder:  node harden.js
// It edits files IN PLACE (backups saved as *.bak), prints OK / SKIP / FAIL for every step,
// and is safe to run twice.

const fs = require("fs");
const path = require("path");

const results = [];
const read = (f) => fs.readFileSync(f, "utf8");
function backup(f) {
  const b = f + ".bak";
  if (!fs.existsSync(b)) fs.copyFileSync(f, b);
}
function step(name, fn) {
  try {
    const r = fn();
    results.push([r === "skip" ? "SKIP" : "OK  ", name]);
  } catch (e) {
    results.push(["FAIL", name + "  ->  " + e.message]);
  }
}
function patch(file, name, finder, replacement, marker) {
  step(name, () => {
    let s = read(file);
    if (marker && s.includes(marker)) return "skip";
    const hits = typeof finder === "string" ? s.split(finder).length - 1 : (s.match(new RegExp(finder.source, finder.flags.replace("g", "") + "g")) || []).length;
    if (hits !== 1) throw new Error("expected 1 match, found " + hits);
    backup(file);
    s = s.replace(finder, () => replacement);
    fs.writeFileSync(file, s);
  });
}

/* ------------------------------------------------------------------ */
/* 1. server.js                                                        */
/* ------------------------------------------------------------------ */
const SERVER = "server.js";
if (!fs.existsSync(SERVER)) {
  console.log("server.js nathi malyu. Project folder (C:\\AgencyOS-APK) ma aa chalavo.");
  process.exit(1);
}

const SECURITY_BLOCK = `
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
  if (req.path.startsWith("/api") || /^\\/(login|setup|logout|change-password|activity)/.test(req.path)) {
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
`;

patch(
  SERVER,
  "Security headers + CSP + CSRF origin check",
  "app.use(express.urlencoded({ extended: false }));",
  "app.use(express.urlencoded({ extended: false }));\n" + SECURITY_BLOCK,
  "Security hardening (headers"
);

patch(
  SERVER,
  "SESSION_SECRET: stop falling back to APP_PASSWORD",
  /const SESSION_SECRET =\s*process\.env\.SESSION_SECRET \|\|\s*APP_PASSWORD \|\|\s*crypto\.createHash\([^;]*;/,
  'const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"); // random per boot if not set (set it in Render!)',
  "random per boot if not set"
);

patch(SERVER, "Password minimum 8 -> 10", "const MIN_PASSWORD = 8;", "const MIN_PASSWORD = 10;", "const MIN_PASSWORD = 10;");

patch(
  SERVER,
  "/healthz: do not leak DB error text",
  /res\.status\(dbReady \? 200 : 503\)\.json\(\{\s*ok: dbReady,\s*db: dbReady \? "connected" : "unreachable",\s*error: dbReady \? null : dbLastError\s*\}\);/,
  'res.status(dbReady ? 200 : 503).json({ ok: dbReady });',
  'json({ ok: dbReady });'
);

patch(
  SERVER,
  "Setup page: no raw error text",
  '"Server error: " + err.message, keep',
  '"Server error. Pharithi try karo.", keep',
  '"Server error. Pharithi try karo.", keep'
);

patch(
  SERVER,
  "Restore upload: size limit",
  "const upload = multer({ storage: multer.memoryStorage() });",
  "const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });",
  "limits: { fileSize: 50 * 1024 * 1024"
);

patch(
  SERVER,
  "API: hide internal error details from 500 responses",
  'app.get("/api/me", (req, res) => {',
  `// Never send internal / database error text to the browser (log it instead).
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

app.get("/api/me", (req, res) => {`,
  "Never send internal / database error text"
);

/* ------------------------------------------------------------------ */
/* 2. Android / Capacitor                                              */
/* ------------------------------------------------------------------ */
const MANIFEST = path.join("android", "app", "src", "main", "AndroidManifest.xml");
if (fs.existsSync(MANIFEST)) {
  patch(MANIFEST, "Android: allowBackup=false", 'android:allowBackup="true"', 'android:allowBackup="false"\n        android:usesCleartextTraffic="false"', 'android:allowBackup="false"');
} else results.push(["SKIP", "Android manifest not found"]);

for (const cfg of ["capacitor.config.json", path.join("android", "app", "src", "main", "assets", "capacitor.config.json")]) {
  if (!fs.existsSync(cfg)) continue;
  step("Capacitor cleartext=false  (" + cfg + ")", () => {
    const s = read(cfg);
    if (!/"cleartext"\s*:\s*true/.test(s)) return "skip";
    backup(cfg);
    fs.writeFileSync(cfg, s.replace(/"cleartext"\s*:\s*true/, '"cleartext": false'));
  });
}

/* ------------------------------------------------------------------ */
/* 3. .gitignore (old one was corrupted: the .env line was UTF-16)      */
/* ------------------------------------------------------------------ */
step(".gitignore rewritten (UTF-8)", () => {
  const body = [
    "node_modules/",
    ".env",
    ".env.*",
    "!.env.example",
    "data.json",
    "*.bak",
    "*.keystore",
    "*.jks",
    "android/.gradle/",
    "android/build/",
    "android/app/build/",
    "android/local.properties",
    "android/.idea/",
    "android/capacitor-cordova-android-plugins/build/",
    ""
  ].join("\n");
  fs.writeFileSync(".gitignore", body, "utf8");
});

console.log("\n=== Result ===");
for (const [s, n] of results) console.log(s + "  " + n);
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(failed ? "\n" + failed + " step FAIL thayu. Upar nu message mane moklo." : "\nBadhu patch thai gayu. Have: node --check server.js");
process.exit(failed ? 1 : 0);
