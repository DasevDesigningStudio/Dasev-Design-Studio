// Root web files -> www/ (Capacitor webDir).
// Root is the source of truth: Express serves root index.html/script.js/style.css.
//   node scripts/sync-www.js           copy changed files into www/
//   node scripts/sync-www.js --check   only compare; exit 1 if anything differs
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FILES = ["index.html", "script.js", "my-finance.js", "mobile-app.js", "style.css"];
const ROOT = path.join(__dirname, "..");
const WWW = path.join(ROOT, "www");
const checkOnly = process.argv.includes("--check");

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
let problems = 0;

for (const f of FILES) {
  const src = path.join(ROOT, f);
  const dst = path.join(WWW, f);
  if (!fs.existsSync(src)) { console.error("MISSING  " + f + " (root)"); problems++; continue; }
  if (fs.existsSync(dst) && sha(src) === sha(dst)) { console.log("SAME     " + f); continue; }
  if (checkOnly) { console.log("DIFF     " + f); problems++; continue; }
  fs.mkdirSync(WWW, { recursive: true });
  fs.copyFileSync(src, dst);
  console.log("COPIED   " + f);
}

if (checkOnly && problems) console.error("\nroot ane www/ ma farak che. Run: npm run sync");
process.exit(problems ? 1 : 0);