/* ============================================================================
   AgencyOS — Unified Work Management Engine (Database, Sync, Integrations)
   Supports: Package Work, Single / One-Time Work, Internal / Agency Work
   ============================================================================ */

const crypto = require("crypto");

const WORK_CATEGORIES = ["package", "single", "internal"];

const WORK_WORKFLOW_STAGES = [
  "Brief Received",
  "Assigned",
  "Designing / Editing",
  "Internal Review",
  "Client Review",
  "Revision",
  "Approved",
  "Delivered"
];

const SINGLE_WORK_TYPES = [
  "Single Post",
  "Carousel",
  "Story",
  "Banner",
  "Single Reel",
  "Logo Design",
  "Thumbnail",
  "Video Editing",
  "Other Custom Work"
];

const INTERNAL_WORK_TYPES = [
  "Agency Branding",
  "Website Development",
  "Marketing Campaigns",
  "Portfolio Projects",
  "SOP Development",
  "Internal Projects",
  "Team Training",
  "Business Development"
];

const WORK_PRIORITIES = ["Urgent", "High", "Medium", "Low"];
const WORK_FILE_CATEGORIES = ["reference", "working", "final", "revision", "link"];
const REVISION_STATUSES = ["Open", "In Progress", "Resolved", "Closed"];
const APPROVAL_STAGES = ["Internal Review", "Client Review"];
const APPROVAL_DECISIONS = ["Approved", "Rejected", "Revision Requested"];

function cleanStr(v, fallback = "") {
  if (v === undefined || v === null) return fallback;
  return String(v).trim();
}

function validDateStr(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : null;
}

function istToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function makeWorkId(prefix = "WRK") {
  return `${prefix}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function stageProgress(stage, taskStats) {
  const map = {
    "Brief Received": 10,
    "Assigned": 25,
    "Designing / Editing": 45,
    "Internal Review": 65,
    "Client Review": 80,
    "Revision": 60,
    "Approved": 92,
    "Delivered": 100
  };
  const base = map[stage] ?? 10;
  if (stage === "Delivered") return 100;
  if (taskStats && taskStats.total > 0) {
    const taskPct = Math.round((taskStats.done / taskStats.total) * 100);
    return Math.min(99, Math.round(base * 0.6 + taskPct * 0.4));
  }
  return base;
}

function legacyJobStatusToWorkStage(status) {
  if (status === "Completed") return "Delivered";
  if (status === "On Hold" || status === "Cancelled") return "Brief Received";
  return "Assigned";
}

function workStageToLegacyJobStatus(stage) {
  if (stage === "Delivered") return "Completed";
  return "Active";
}

function pkgWorkStatusToStage(status) {
  if (status === "Completed") return "Delivered";
  if (status === "In Progress") return "Designing / Editing";
  return "Brief Received";
}

function workStageToPkgWorkStatus(stage) {
  if (stage === "Delivered" || stage === "Approved") return "Completed";
  if (stage === "Designing / Editing" || stage === "Internal Review" || stage === "Client Review" || stage === "Revision") return "In Progress";
  return "Pending";
}

/* -------------------------------------------------------------------------- */
/* Schema Initialization & Idempotent Migrations                              */
/* -------------------------------------------------------------------------- */

async function initWorkSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_items (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('package', 'single', 'internal')),
      work_type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      client_key TEXT,
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      client_mobile TEXT NOT NULL DEFAULT '',
      package_id TEXT,
      deliverable_id TEXT,
      one_time_job_id TEXT,
      payment_id TEXT,
      project_group TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Brief Received'
        CHECK (status IN ('Brief Received','Assigned','Designing / Editing','Internal Review','Client Review','Revision','Approved','Delivered')),
      priority TEXT NOT NULL DEFAULT 'Medium'
        CHECK (priority IN ('Urgent','High','Medium','Low')),
      start_date DATE,
      due_date DATE,
      review_date DATE,
      delivered_date DATE,
      amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'Free',
      canva_link TEXT NOT NULL DEFAULT '',
      drive_link TEXT NOT NULL DEFAULT '',
      internal_notes TEXT NOT NULL DEFAULT '',
      progress INT NOT NULL DEFAULT 10,
      created_by INT,
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  await pool.query("CREATE INDEX IF NOT EXISTS work_items_category_idx ON work_items (category)");
  await pool.query("CREATE INDEX IF NOT EXISTS work_items_status_due_idx ON work_items (status, due_date)");
  await pool.query("CREATE INDEX IF NOT EXISTS work_items_client_idx ON work_items (client_key)");
  await pool.query("CREATE INDEX IF NOT EXISTS work_items_package_idx ON work_items (package_id)");
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS work_items_job_uidx
    ON work_items (one_time_job_id) WHERE one_time_job_id IS NOT NULL AND one_time_job_id <> ''
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS work_items_deliverable_uidx
    ON work_items (deliverable_id) WHERE deliverable_id IS NOT NULL AND deliverable_id <> ''
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_deliverables (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL,
      work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
      client_key TEXT,
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      deliverable_kind TEXT NOT NULL,
      slot_index INT NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      month_key TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT 'Instagram',
      status TEXT NOT NULL DEFAULT 'Brief Received'
        CHECK (status IN ('Brief Received','Assigned','Designing / Editing','Internal Review','Client Review','Revision','Approved','Delivered')),
      assigned_to INT,
      assigned_to_name TEXT NOT NULL DEFAULT '',
      due_date DATE,
      delivered_date DATE,
      legacy_work_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS work_deliverables_pkg_kind_slot_uidx
    ON work_deliverables (package_id, month_key, deliverable_kind, slot_index)
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_deliverables_pkg_idx ON work_deliverables (package_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS work_deliverables_client_idx ON work_deliverables (client_key)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_assignments (
      id SERIAL PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL DEFAULT '',
      member_role TEXT NOT NULL DEFAULT 'Assignee',
      assigned_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (work_id, user_id)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_assignments_user_idx ON work_assignments (user_id)");

  // Link existing tasks table to work_items without duplicating tasks
  await pool.query("ALTER TABLE tasks ADD COLUMN IF NOT EXISTS work_id TEXT");
  await pool.query("CREATE INDEX IF NOT EXISTS tasks_work_id_idx ON tasks (work_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_tasks (
      id SERIAL PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (work_id, task_id)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_tasks_work_idx ON work_tasks (work_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_files (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      revision_id TEXT,
      category TEXT NOT NULL DEFAULT 'reference'
        CHECK (category IN ('reference','working','final','revision','link')),
      title TEXT NOT NULL,
      file_url TEXT NOT NULL,
      app_file_id TEXT,
      link_type TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT '',
      size INT NOT NULL DEFAULT 0,
      uploaded_by INT,
      uploaded_by_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_files_work_idx ON work_files (work_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS work_files_app_file_idx ON work_files (app_file_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_revisions (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      revision_number INT NOT NULL,
      description TEXT NOT NULL,
      attachment_url TEXT NOT NULL DEFAULT '',
      attachment_name TEXT NOT NULL DEFAULT '',
      app_file_id TEXT,
      requested_by INT,
      requested_by_name TEXT NOT NULL DEFAULT '',
      assigned_to INT,
      assigned_to_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Open'
        CHECK (status IN ('Open','In Progress','Resolved','Closed')),
      resolution_note TEXT NOT NULL DEFAULT '',
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (work_id, revision_number)
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_revisions_work_idx ON work_revisions (work_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_approvals (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK (stage IN ('Internal Review','Client Review')),
      decision TEXT NOT NULL CHECK (decision IN ('Approved','Rejected','Revision Requested')),
      comments TEXT NOT NULL DEFAULT '',
      reviewer_id INT,
      reviewer_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_approvals_work_idx ON work_approvals (work_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_activity (
      id BIGSERIAL PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      actor_id INT,
      actor_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS work_activity_work_idx ON work_activity (work_id, created_at DESC)");
}

/* -------------------------------------------------------------------------- */
/* Activity Logger & File Storage Helpers                                     */
/* -------------------------------------------------------------------------- */

async function recordWorkActivity(db, workId, actor, action, summary, details = {}) {
  if (!workId) return;
  await db.query(
    `INSERT INTO work_activity (work_id, action, summary, details, actor_id, actor_name)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
    [workId, action, cleanStr(summary, action), JSON.stringify(details || {}), actor?.id || null, cleanStr(actor?.name, "System")]
  );
}

const SAFE_UPLOAD_MIMES = new Set([
  "image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/svg+xml",
  "application/pdf",
  "video/mp4", "video/quicktime", "video/webm",
  "application/zip", "application/x-zip-compressed",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain"
]);

async function saveInlineUploadToAppFiles(db, dataUrl, fileName = "attachment") {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(dataUrl.slice(0, 120));
  if (!match) return null;
  const mime = match[1].toLowerCase();
  if (!SAFE_UPLOAD_MIMES.has(mime)) {
    throw new Error("Aa file type allowed nathi (" + mime + "). Image, PDF, Video, ZIP ke Document upload karo.");
  }
  const buf = Buffer.from(dataUrl.slice(match[0].length), "base64");
  if (buf.length > 25 * 1024 * 1024) {
    throw new Error("File size 25MB karta vadhare nathi rakhi shakat.");
  }
  const appFileId = "f_" + crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32);
  await db.query(
    `INSERT INTO app_files (id, mime, size, data) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
    [appFileId, mime, buf.length, buf]
  );
  return {
    appFileId,
    fileUrl: "/api/files/" + appFileId,
    mime,
    size: buf.length,
    title: cleanStr(fileName, "Attachment")
  };
}

/* -------------------------------------------------------------------------- */
/* Automatic & Idempotent Package Deliverable Generation                      */
/* -------------------------------------------------------------------------- */

function computePackageDeliverableSpecs(pkg) {
  const specs = [];
  const monthKey = cleanStr(pkg.startDate).slice(0, 7) || istToday().slice(0, 7);
  const dueDate = validDateStr(pkg.endDate) || null;
  const clientKey = cleanStr(pkg.clientId || pkg.clientMobile || pkg.clientName);

  if (pkg.type === "Management") {
    const platforms = Array.isArray(pkg.platforms) && pkg.platforms.length
      ? pkg.platforms.filter((p) => p.active !== false)
      : [{ name: "Instagram", posts: Number(pkg.targets?.posts) || 0, reels: Number(pkg.targets?.reels) || 0, stories: Number(pkg.targets?.stories) || 0 }];

    for (const p of platforms) {
      const pName = cleanStr(p.name, "Social");
      const kinds = [
        ["post", Number(p.posts) || 0, "Post"],
        ["reel", Number(p.reels) || 0, "Reel"],
        ["story", Number(p.stories) || 0, "Story"]
      ];
      for (const [k, count, label] of kinds) {
        const safeCount = Math.min(Math.max(0, Math.round(count)), 200);
        for (let i = 1; i <= safeCount; i++) {
          specs.push({
            package_id: pkg.id,
            client_key: clientKey || null,
            client_id: cleanStr(pkg.clientId) || null,
            client_name: cleanStr(pkg.clientName),
            deliverable_kind: k,
            slot_index: i,
            month_key: `${monthKey}:${pName}`,
            platform: pName,
            title: `${pkg.name} — ${pName} ${label} #${i}`,
            due_date: dueDate
          });
        }
      }
    }
    return specs;
  }

  // PostReel / Standard Monthly Package
  const groups = [
    ["post", Number(pkg.posts?.total) || 0, "Post"],
    ["reel", Number(pkg.reels?.total) || 0, "Reel"],
    ["story", Number(pkg.stories?.total) || 0, "Story"],
    ["festival_post", Number(pkg.festivalPosts?.total ?? pkg.festivalCount) || 0, "Festival Post"]
  ];
  for (const [k, count, label] of groups) {
    const safeCount = Math.min(Math.max(0, Math.round(count)), 200);
    for (let i = 1; i <= safeCount; i++) {
      specs.push({
        package_id: pkg.id,
        client_key: clientKey || null,
        client_id: cleanStr(pkg.clientId) || null,
        client_name: cleanStr(pkg.clientName),
        deliverable_kind: k,
        slot_index: i,
        month_key: monthKey,
        platform: "Instagram",
        title: `${pkg.name || "Package"} — ${label} #${i}`,
        due_date: dueDate
      });
    }
  }
  return specs;
}

async function generateDeliverablesForPackage(db, pkg, actor = { id: null, name: "System" }, createWorkItems = true) {
  if (!pkg || !pkg.id) return { createdDeliverables: 0, totalDeliverables: 0 };
  const specs = computePackageDeliverableSpecs(pkg);
  let createdDeliverables = 0;

  for (let idx = 0; idx < specs.length; idx++) {
    const s = specs[idx];
    const dlvId = `DLV-${pkg.id}-${s.deliverable_kind.toUpperCase()}-${String(s.month_key || "M").replace(/[^A-Za-z0-9]/g, "")}-${s.slot_index}`;

    // Check if an existing legacy work entry corresponds to this kind+index
    const legacyList = Array.isArray(pkg.works) ? pkg.works.filter((w) => w.kind === s.deliverable_kind) : [];
    const legacy = legacyList[s.slot_index - 1] || null;
    const initStage = legacy ? pkgWorkStatusToStage(legacy.status) : "Brief Received";
    const deliveredDate = initStage === "Delivered" ? validDateStr(legacy?.completedDate || istToday()) : null;

    const inserted = await db.query(
      `INSERT INTO work_deliverables
        (id, package_id, client_key, client_id, client_name, deliverable_kind, slot_index, title, month_key, platform, status, due_date, delivered_date, legacy_work_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (package_id, month_key, deliverable_kind, slot_index) DO NOTHING
       RETURNING *`,
      [
        dlvId, s.package_id, s.client_key, s.client_id, s.client_name,
        s.deliverable_kind, s.slot_index, legacy?.name || s.title, s.month_key, s.platform,
        initStage, validDateStr(legacy?.dueDate) || s.due_date, deliveredDate, legacy?.id || null
      ]
    );

    if (inserted.rows[0]) {
      createdDeliverables++;
      const dlv = inserted.rows[0];
      if (createWorkItems) {
        const workId = makeWorkId("PKW");
        const workTitle = dlv.title;
        const workType = s.deliverable_kind === "reel" ? "Single Reel"
          : s.deliverable_kind === "festival_post" ? "Festival Post"
          : s.deliverable_kind === "story" ? "Story"
          : "Monthly Post";
        const amount = 0; // Individual package deliverables carry package-level billing (zero duplicate payment)
        const wIns = await db.query(
          `INSERT INTO work_items
            (id, category, work_type, title, description, client_key, client_id, client_name, client_mobile,
             package_id, deliverable_id, status, priority, start_date, due_date, delivered_date,
             amount, paid_amount, payment_status, progress, created_by, created_by_name)
           VALUES ($1,'package',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Medium',$12,$13,$14,$15,0,'Package Billed',$16,$17,$18)
           ON CONFLICT (deliverable_id) WHERE deliverable_id IS NOT NULL AND deliverable_id <> '' DO NOTHING
           RETURNING *`,
          [
            workId, workType, workTitle,
            `Auto-generated deliverable for package "${cleanStr(pkg.name)}" (${s.platform})`,
            s.client_key, s.client_id, s.client_name, cleanStr(pkg.clientMobile),
            pkg.id, dlv.id, initStage,
            validDateStr(pkg.startDate), validDateStr(legacy?.dueDate) || s.due_date, deliveredDate,
            0, stageProgress(initStage), actor?.id || null, cleanStr(actor?.name, "System")
          ]
        );
        if (wIns.rows[0]) {
          await db.query("UPDATE work_deliverables SET work_item_id = $1 WHERE id = $2", [wIns.rows[0].id, dlv.id]);
          await recordWorkActivity(db, wIns.rows[0].id, actor, "deliverable_generated",
            `Generated deliverable "${workTitle}" from package ${pkg.name}`);
        }
      }
    }
  }

  const countRes = await db.query("SELECT count(*)::int AS n FROM work_deliverables WHERE package_id = $1", [pkg.id]);
  return { createdDeliverables, totalDeliverables: countRes.rows[0]?.n || 0 };
}

/* -------------------------------------------------------------------------- */
/* One-Time Job <-> Single Work Bidirectional Synchronization                 */
/* -------------------------------------------------------------------------- */

function deriveWorkPaymentStatus(amount, paidAmount, explicitStatus) {
  const amt = Math.max(0, Number(amount) || 0);
  const paid = Math.max(0, Number(paidAmount) || 0);
  if (amt <= 0) return "Free";
  if (paid >= amt) return "Paid";
  if (paid > 0) return "Partial";
  if (explicitStatus && ["Pending", "Partial", "Paid", "Free"].includes(explicitStatus)) return explicitStatus;
  return "Pending";
}

async function syncOneTimeJobToWork(db, job, data, actor = { id: null, name: "System" }) {
  if (!job || !job.id) return null;
  const clientKey = cleanStr(job.clientId || job.clientMobile || job.clientName) || null;
  const payment = (data.payments || []).find((p) => p.sourceType === "one-time-job" && p.sourceId === job.id) || null;
  const amount = Math.max(0, Number(job.totalAmount) || 0);
  const paidAmount = Math.max(0, Number(job.paidAmount) || 0);
  const payStatus = amount <= 0 ? "Free" : cleanStr(job.paymentStatus, deriveWorkPaymentStatus(amount, paidAmount));
  const stage = legacyJobStatusToWorkStage(job.status);

  const existingRes = await db.query("SELECT * FROM work_items WHERE one_time_job_id = $1", [job.id]);
  const existing = existingRes.rows[0];

  if (existing) {
    // Preserve richer workflow stages if still active (e.g., Designing / Editing, Client Review)
    let nextStatus = existing.status;
    if (job.status === "Completed" && existing.status !== "Delivered") nextStatus = "Delivered";
    else if (job.status === "Active" && existing.status === "Delivered") nextStatus = "In Progress" === existing.status ? "Assigned" : "Designing / Editing";

    const { rows } = await db.query(
      `UPDATE work_items SET
         title = $1,
         work_type = CASE WHEN work_type = '' THEN $2 ELSE work_type END,
         client_key = $3,
         client_id = $4,
         client_name = $5,
         client_mobile = $6,
         payment_id = $7,
         priority = $8,
         start_date = COALESCE($9, start_date),
         due_date = $10,
         amount = $11,
         paid_amount = $12,
         payment_status = $13,
         status = $14,
         progress = $15,
         internal_notes = CASE WHEN internal_notes = '' THEN $16 ELSE internal_notes END,
         updated_at = now()
       WHERE id = $17 RETURNING *`,
      [
        cleanStr(job.name, existing.title),
        cleanStr(job.category, "Other Custom Work"),
        clientKey,
        cleanStr(job.clientId) || null,
        cleanStr(job.clientName),
        cleanStr(job.clientMobile),
        payment?.id || existing.payment_id || null,
        WORK_PRIORITIES.includes(job.priority) ? job.priority : existing.priority,
        validDateStr(job.startDate),
        validDateStr(job.dueDate),
        amount,
        paidAmount,
        payStatus,
        nextStatus,
        stageProgress(nextStatus),
        cleanStr(job.notes),
        existing.id
      ]
    );
    return rows[0];
  }

  const workId = makeWorkId("WRK");
  const { rows } = await db.query(
    `INSERT INTO work_items
      (id, category, work_type, title, description, client_key, client_id, client_name, client_mobile,
       one_time_job_id, payment_id, status, priority, start_date, due_date, delivered_date,
       amount, paid_amount, payment_status, internal_notes, progress, created_by, created_by_name)
     VALUES ($1,'single',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
     ON CONFLICT (one_time_job_id) WHERE one_time_job_id IS NOT NULL AND one_time_job_id <> '' DO UPDATE SET
       title = EXCLUDED.title,
       amount = EXCLUDED.amount,
       paid_amount = EXCLUDED.paid_amount,
       payment_status = EXCLUDED.payment_status,
       payment_id = EXCLUDED.payment_id,
       updated_at = now()
     RETURNING *`,
    [
      workId,
      cleanStr(job.category, "Other Custom Work"),
      cleanStr(job.name, "One-Time Work"),
      cleanStr(job.notes),
      clientKey,
      cleanStr(job.clientId) || null,
      cleanStr(job.clientName),
      cleanStr(job.clientMobile),
      job.id,
      payment?.id || null,
      stage,
      WORK_PRIORITIES.includes(job.priority) ? job.priority : "Medium",
      validDateStr(job.startDate),
      validDateStr(job.dueDate),
      stage === "Delivered" ? (validDateStr(job.dueDate) || istToday()) : null,
      amount,
      paidAmount,
      payStatus,
      cleanStr(job.notes),
      stageProgress(stage),
      actor?.id || null,
      cleanStr(actor?.name, "System")
    ]
  );
  if (rows[0]) {
    await recordWorkActivity(db, rows[0].id, actor, "synced_from_job", `Linked with One-Time Job ${job.id}`);
  }
  return rows[0];
}

/* Sync Work foundation idempotently on DB boot or repair */
async function syncWorkFoundation(pool, loadDataFn, saveDataFn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: meta } = await client.query("SELECT value FROM app_meta WHERE key = 'work_foundation_v1'");
    const data = await loadDataFn();

    // Sync existing One-Time Jobs -> work_items without duplicates
    for (const job of (data.oneTimeJobs || [])) {
      await syncOneTimeJobToWork(client, job, data, { id: null, name: "Migration" });
    }

    // Sync active packages -> work_deliverables & work_items without duplicates
    for (const pkg of (data.packages || [])) {
      if (pkg.status === "Active") {
        await generateDeliverablesForPackage(client, pkg, { id: null, name: "Migration" }, true);
      }
    }

    if (!meta[0]) {
      await client.query(
        "INSERT INTO app_meta (key, value) VALUES ('work_foundation_v1', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        [new Date().toISOString()]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Work foundation sync warning:", err.message);
  } finally {
    client.release();
  }
}

/* -------------------------------------------------------------------------- */
/* Permission & Visibility Filtering                                          */
/* -------------------------------------------------------------------------- */

function userCanManageAllWork(user) {
  if (!user) return false;
  if (user.role === "owner") return true;
  if (user.permissions?.work?.manage === true) return true;
  return false;
}

async function canAccessWorkRow(db, user, workRow, clientScopeKeys) {
  if (!workRow) return false;
  if (clientScopeKeys !== null && workRow.client_key) {
    const aliases = [workRow.client_key, workRow.client_id, workRow.client_mobile, workRow.client_name].filter(Boolean);
    if (!aliases.some((k) => clientScopeKeys.has(String(k)))) return false;
  }
  if (userCanManageAllWork(user)) return true;
  // Also allow View / Edit / Sales / Finance roles that have full module visibility if not purely creative role?
  // Requirement 17: Designer -> Assigned work only; Manager -> Manage authorized work; Owner -> Full access.
  // Check assignment OR creator OR assigned task on this work
  if (Number(workRow.created_by) === Number(user.id)) return true;
  const assign = await db.query("SELECT 1 FROM work_assignments WHERE work_id = $1 AND user_id = $2", [workRow.id, user.id]);
  if (assign.rows[0]) return true;
  const taskAssign = await db.query("SELECT 1 FROM tasks WHERE work_id = $1 AND (assigned_to = $2 OR created_by = $2)", [workRow.id, user.id]);
  if (taskAssign.rows[0]) return true;
  return false;
}

function workRowOut(row, relations = {}, includeMoney = true) {
  const assignments = relations.assignments || [];
  const taskStats = relations.taskStats || { total: 0, done: 0 };
  const revisionCount = relations.revisionCount || 0;
  const fileCount = relations.fileCount || 0;
  const approvalLatest = relations.approvalLatest || null;

  const dueDate = row.due_date ? String(row.due_date).slice(0, 10) : "";
  const startDate = row.start_date ? String(row.start_date).slice(0, 10) : "";
  const reviewDate = row.review_date ? String(row.review_date).slice(0, 10) : "";
  const deliveredDate = row.delivered_date ? String(row.delivered_date).slice(0, 10) : "";
  const overdue = row.status !== "Delivered" && !!dueDate && dueDate < istToday();

  const out = {
    id: row.id,
    category: row.category,
    workType: row.work_type || "",
    title: row.title,
    description: row.description || "",
    clientKey: row.client_key || "",
    clientId: row.client_id || "",
    clientName: row.client_name || "",
    clientMobile: row.client_mobile || "",
    packageId: row.package_id || "",
    deliverableId: row.deliverable_id || "",
    oneTimeJobId: row.one_time_job_id || "",
    paymentId: row.payment_id || "",
    projectGroup: row.project_group || "",
    status: row.status,
    priority: row.priority || "Medium",
    startDate,
    dueDate,
    reviewDate,
    deliveredDate,
    overdue,
    canvaLink: row.canva_link || "",
    driveLink: row.drive_link || "",
    internalNotes: row.internal_notes || "",
    progress: stageProgress(row.status, taskStats),
    assignments,
    assignedNames: assignments.map((a) => a.userName).filter(Boolean),
    taskStats,
    revisionCount,
    fileCount,
    approvalLatest,
    createdBy: row.created_by ? String(row.created_by) : "",
    createdByName: row.created_by_name || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
  if (includeMoney) {
    out.amount = Number(row.amount) || 0;
    out.paidAmount = Number(row.paid_amount) || 0;
    out.pendingAmount = Math.max(0, out.amount - out.paidAmount);
    out.paymentStatus = row.payment_status || (out.amount <= 0 ? "Free" : "Pending");
  }
  return out;
}

module.exports = {
  WORK_CATEGORIES,
  WORK_WORKFLOW_STAGES,
  SINGLE_WORK_TYPES,
  INTERNAL_WORK_TYPES,
  WORK_PRIORITIES,
  WORK_FILE_CATEGORIES,
  REVISION_STATUSES,
  APPROVAL_STAGES,
  APPROVAL_DECISIONS,
  cleanStr,
  validDateStr,
  istToday,
  makeWorkId,
  stageProgress,
  deriveWorkPaymentStatus,
  initWorkSchema,
  recordWorkActivity,
  saveInlineUploadToAppFiles,
  generateDeliverablesForPackage,
  syncOneTimeJobToWork,
  syncWorkFoundation,
  userCanManageAllWork,
  canAccessWorkRow,
  workRowOut
};
