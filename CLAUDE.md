# AgencyOS — CLAUDE.md

## Project Overview
**AgencyOS / PayFlow** — Payment & operating system dashboard for Dasev Designing Studio (Surat, India).
- Tracks client payments, pending balances, packages, one-time jobs, leads, expenses, calendar, festival orders, and production work.
- Built for a social media marketing agency offering: Graphic Design, Video Editing, Social Media Management, Meta Ads, Website Development.

## Tech Stack
- **Backend:** Node.js + Express.js (`server.js`, ~3800 lines, single monolithic file)
- **Database:** PostgreSQL via `pg` Pool, hosted on Supabase. Single `app_data` table stores everything as one JSONB row (`id = "main"`).
- **Frontend:** Vanilla JavaScript (`www/script.js` + root `script.js`), HTML (`www/index.html` + root `index.html`), CSS (`www/style.css`)
- **Mobile:** Capacitor Android (`android/`)
- **Session:** HttpOnly cookie (`aos_session`), scrypt-hashed passwords, role-based access (deny by default)
- **Security:** `harden.js` applies CSP, CSRF origin check, header hardening, .gitignore rewrite

## Key Files (Root)
| File | Purpose |
|---|---|
| `server.js` | Express server + all API routes + data logic |
| `server.js.bak` | Backup from `harden.js` run |
| `harden.js` | Security hardening patcher (runs in place, creates `.bak`) |
| `www/script.js` | Frontend logic (source of truth) |
| `script.js` | Root copy (should be synced with `www/script.js`) |
| `www/index.html` / `index.html` | App shell (should be synced) |
| `www/style.css` | Design system |
| `.env` | `DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`, `PORT` — **never print values** |
| `.env.example` | Template only |
| `data.json` | Legacy flat-file store (replaced by Supabase) |
| `package.json` | Express, pg, multer, @capacitor/* |
| `migrate-to-supabase.js` | One-time migration from data.json to Supabase |
| `SETUP_SUPABASE.md` | Setup guide for Supabase + Render |

## Database Tables (Supabase)
- `app_data` — id (TEXT PK), data (JSONB). All app data in one JSONB row.
- `users` — id, email, name, role, password_hash, active, must_change_password, session_version, created_at, last_login_at
- `activity_log` — id, at, user_id, user_name, action, entity, entity_id, summary, details
- `app_meta` — key, value
- `app_files` — id, mime, size, data (BYTEA), created_at — extracted from base64 inline images
- `app_backups` — id, day, kind, size, created_at, data — daily auto backups (30 days)

## Data Model (inside app_data JSONB)
- `payments[]` — one-time client payments (PMT-####)
- `festivalOrders[]` — festival order records (currently inside app_data JSONB, **Phase 1: move to own table**)
- `packages[]` — client packages (PostReel / Management)
- `oneTimeJobs[]` — one-time jobs
- `leads[]` — sales leads
- `expenses[]` — expenses
- `categories[]`, `expenseCategories[]`, `leadSources[]`, `platformOptions[]`
- `settings` — companyName, currency, themeColor, darkMode
- `clientIds` — mobile/name -> permanent CLI-#### ID mapping
- `clientProfiles` — keyed by permanent client ID
- `calendarEvents[]`, `contentProduction[]`, `shoots[]`, `designs[]`, `socialMediaPosts[]`, `monthlyCycles[]`, `waTemplates[]`, `waLog[]`

## API Routes (subset)
- `GET/POST/PUT/DELETE /api/payments` — payments CRUD
- `POST /api/payments/:id/duplicate` — duplicate payment
- `GET/POST/PUT/DELETE /api/festival-orders` — festival orders CRUD
- `POST /api/festival-orders/:id/payment` — add payment to festival order
- `DELETE /api/festival-orders/:id/payment/:entryId` — remove payment entry
- `GET/POST/PUT/DELETE /api/clients` — client directory (derived from payments)
- `GET/POST/PUT/DELETE /api/leads` — leads
- `GET/POST/PUT/DELETE /api/packages` — packages
- `GET/POST/PUT/DELETE /api/one-time-jobs` — one-time jobs
- `GET/POST/PUT/DELETE /api/expenses` — expenses
- `GET/PUT /api/settings` — settings
- `GET /api/dashboard`, `GET /api/overview` — analytics
- `GET /api/reports`, `GET /api/reports/top-clients` — reports
- `GET /api/backup`, `POST /api/restore` — backup/restore
- `GET /api/export/csv` — CSV export
- `GET /api/users`, `POST/PUT /api/users`, `POST /api/users/:id/reset-password` — team management
- `GET /api/me`, `POST /api/login`, `POST /api/setup`, `POST /api/logout`, `POST /api/change-password` — auth
- `GET /api/files/:id` — serve extracted inline files

## Role-Based Access (deny by default)
Roles: owner, manager, sales, finance, editor, designer, shooter, sm, viewer
Modules: dashboard, calendar, clients, payments, leads, expenses, reports, backup, settings, team, activity, work
- `canMoney(role)` = has `payments` access (owner, manager, finance)
- Non-money roles get money fields stripped from responses (`stripMoney`)

## Security Rules
1. **Never print `.env` values** (DATABASE_URL, APP_PASSWORD, SESSION_SECRET, PORT)
2. **Never write to the live database** during development/testing — use local test DB or in-memory checks only
3. `harden.js` creates `.bak` files before patching — these are backups, not to be committed
4. `.env` is in `.gitignore` — never commit it
5. `data.json` and `*.bak` are gitignored

## Conventions
- Comments and UI strings use Gujarati/Hindi mixed with English (Hinglish/Gujarati)
- Money amounts in Indian Rupees (₹), formatted with `en-IN` locale
- Date keys as `YYYY-MM-DD` or `YYYY-MM`
- Payment IDs: `PMT-####`, Expense: `EXP-####`, Lead: `LED-####`, Client: `CLI-######`

## Roadmap Status
- **Phase 0:** .bak files, harden.js, www/ ↔ root script.js sync, new README — pending
- **Phase 1:** Separate `payments` and `festivalOrders` into their own DB tables (API unchanged), split `server.js` + `script.js` into small modules — pending
