# AgencyOS — Payment & Agency Operating System

**AgencyOS** is the operating system for **Dasev Designing Studio** (Surat, India) — a social media marketing agency offering Graphic Design, Video Editing, Social Media Management, Meta Ads, and Website Development.

Track client payments, pending balances, packages, one-time jobs, leads, expenses, calendar, festival orders, and production work — all in one dashboard.

---

## 🗂 Project Structure

```
AgencyOS-APK/
├── server.js              # Express backend + all API routes + data logic (~3800 lines)
├── harden.js              # Security hardening patcher (CSP, CSRF, headers, .gitignore)
├── CLAUDE.md              # Project context for AI agents
├── package.json           # Node dependencies (express, pg, multer, @capacitor/*)
├── .env                   # DATABASE_URL, APP_PASSWORD, SESSION_SECRET, PORT (never commit)
├── .env.example           # Environment variable template
├── .gitignore             # Ignores node_modules, .env, data.json, *.bak, android build dirs
├── .bak-archive/          # Archived .bak backups from harden.js runs
├── data.json              # Legacy flat-file store (superseded by Supabase)
├── add-user.js            # Utility to add users
├── migrate-to-supabase.js # One-time migration from data.json to Supabase
├── migrate-content-production.js
├── migration/content-production.json
├── SETUP_SUPABASE.md      # Step-by-step Supabase + Render setup guide
├── index.html             # App shell (synced with www/index.html)
├── script.js              # Frontend logic (synced with www/script.js)
├── style.css              # Design system (synced with www/style.css)
├── www/                   # Capacitor web assets (synced with root files)
│   ├── index.html
│   ├── script.js
│   └── style.css
└── android/               # Capacitor Android project
```

---

## 🚀 Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Then edit `.env`:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
APP_PASSWORD=CHANGE_ME
SESSION_SECRET=CHANGE_ME_TO_A_LONG_RANDOM_VALUE
PORT=5000
```

> ⚠️ **Never commit `.env`.** It is in `.gitignore`. Never print `.env` values in logs or console output.

### 3. Start the server

```bash
npm start
```

The app will be available at `http://localhost:5000` (or the PORT you set).

---

## 🔌 REST API Reference

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/payments` | List all payments |
| GET | `/api/payments/:id` | Get a single payment |
| POST | `/api/payments` | Create a payment |
| PUT | `/api/payments/:id` | Update a payment |
| DELETE | `/api/payments/:id` | Delete a payment |
| POST | `/api/payments/:id/duplicate` | Duplicate a payment |
| GET | `/api/festival-orders` | List all festival orders |
| POST | `/api/festival-orders` | Create a festival order |
| PUT | `/api/festival-orders/:id` | Update a festival order |
| DELETE | `/api/festival-orders/:id` | Delete a festival order |
| POST | `/api/festival-orders/:id/payment` | Add payment to a festival order |
| DELETE | `/api/festival-orders/:id/payment/:entryId` | Remove a festival-order payment entry |
| GET | `/api/clients` | Client directory (derived from payments) |
| GET | `/api/leads` | List leads |
| POST | `/api/leads` | Create a lead |
| PUT | `/api/leads/:id` | Update a lead |
| DELETE | `/api/leads/:id` | Delete a lead |
| GET | `/api/packages` | List packages |
| POST | `/api/packages` | Create a package |
| PUT | `/api/packages/:id` | Update a package |
| DELETE | `/api/packages/:id` | Delete a package |
| GET | `/api/one-time-jobs` | List one-time jobs |
| POST | `/api/one-time-jobs` | Create a one-time job |
| GET | `/api/expenses` | List expenses |
| POST | `/api/expenses` | Create an expense |
| GET | `/api/settings` | Get settings |
| PUT | `/api/settings` | Update settings |
| GET | `/api/dashboard` | Dashboard stats |
| GET | `/api/overview` | Overview analytics |
| GET | `/api/reports` | Grouped report data |
| GET | `/api/reports/top-clients` | Top 10 clients |
| GET | `/api/backup` | Download JSON backup |
| POST | `/api/restore` | Restore from backup |
| GET | `/api/export/csv` | Export payments as CSV |
| GET | `/api/me` | Current user info |
| GET | `/api/users` | Team members |
| GET | `/api/healthz` | Health check |

---

## 🔐 Authentication & Roles

- Session via HttpOnly cookie (`aos_session`)
- Passwords hashed with `scrypt`
- Roles (deny by default): `owner`, `manager`, `sales`, `finance`, `editor`, `designer`, `shooter`, `sm`, `viewer`
- Only roles with `payments` access can see money fields (`canMoney`)
- First run: visit `/setup` to create the Owner account (requires `APP_PASSWORD`)

---

## 🛡 Security

`harden.js` applies:
- Content Security Policy (CSP)
- CSRF origin check on state-changing requests
- `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`
- No-store cache on auth/API routes
- Minimum password length: 10 characters
- `.env`, `data.json`, `*.bak` in `.gitignore`

Run `harden.js` from the project folder:

```bash
node harden.js
```

It creates `.bak` backups before patching and is safe to run twice.

---

## 📱 Mobile (Capacitor Android)

The Android project lives in `android/`. Web assets (`www/`) are synced with the root `script.js`, `index.html`, and `style.css`.

To sync web assets to Android:

```bash
npx cap copy android
npx cap sync android
```

---

## 💾 Database

Data lives in PostgreSQL (Supabase) in a single `app_data` table with a JSONB column. Tables:

- `app_data` — all app data (one JSONB row)
- `users` — team accounts
- `activity_log` — audit trail
- `app_meta` — key-value metadata
- `app_files` — extracted inline images (BYTEA)
- `app_backups` — daily auto backups (30 days)

See `SETUP_SUPABASE.md` for connecting to Supabase and migrating from `data.json`.

---

## 🧪 Testing

- `node --check server.js` — syntax check the server
- `node --check www/script.js` — syntax check the frontend
- Never write to the live production database during development

---

## 📄 License

MIT — free to use and modify for your agency.