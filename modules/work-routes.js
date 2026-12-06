/* ============================================================================
   AgencyOS — Unified Work Management API Routes
   Mounted under /api/work-engine (and integrated with /api/work, /api/tasks,
   /api/one-time-jobs, /api/packages, /api/calendar, /api/files)
   ============================================================================ */

const crypto = require("crypto");
const engine = require("./work-engine");

function mountWorkRoutes(app, deps) {
  const {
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
  } = deps;

  const {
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
    recordWorkActivity,
    saveInlineUploadToAppFiles,
    generateDeliverablesForPackage,
    syncOneTimeJobToWork,
    userCanManageAllWork,
    canAccessWorkRow,
    workRowOut
  } = engine;

  async function hydrateWorkRows(db, rows, includeMoney) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);

    const [assignRes, taskRes, revRes, fileRes, aprRes] = await Promise.all([
      db.query(
        `SELECT work_id, user_id, user_name, member_role FROM work_assignments
         WHERE work_id = ANY($1::text[]) ORDER BY id`,
        [ids]
      ),
      db.query(
        `SELECT work_id, count(*)::int AS total, count(*) FILTER (WHERE status = 'Done')::int AS done
         FROM tasks WHERE work_id = ANY($1::text[]) GROUP BY work_id`,
        [ids]
      ),
      db.query(
        `SELECT work_id, count(*)::int AS n FROM work_revisions
         WHERE work_id = ANY($1::text[]) GROUP BY work_id`,
        [ids]
      ),
      db.query(
        `SELECT work_id, count(*)::int AS n FROM work_files
         WHERE work_id = ANY($1::text[]) GROUP BY work_id`,
        [ids]
      ),
      db.query(
        `SELECT DISTINCT ON (work_id) work_id, stage, decision, reviewer_name, created_at
         FROM work_approvals WHERE work_id = ANY($1::text[]) ORDER BY work_id, created_at DESC`,
        [ids]
      )
    ]);

    const byWorkAssign = new Map();
    for (const a of assignRes.rows) {
      if (!byWorkAssign.has(a.work_id)) byWorkAssign.set(a.work_id, []);
      byWorkAssign.get(a.work_id).push({
        userId: String(a.user_id),
        userName: a.user_name,
        memberRole: a.member_role
      });
    }
    const byWorkTasks = new Map(taskRes.rows.map((r) => [r.work_id, { total: r.total, done: r.done }]));
    const byWorkRev = new Map(revRes.rows.map((r) => [r.work_id, r.n]));
    const byWorkFiles = new Map(fileRes.rows.map((r) => [r.work_id, r.n]));
    const byWorkApr = new Map(aprRes.rows.map((r) => [r.work_id, {
      stage: r.stage,
      decision: r.decision,
      reviewerName: r.reviewer_name,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : ""
    }]));

    return rows.map((row) => workRowOut(row, {
      assignments: byWorkAssign.get(row.id) || [],
      taskStats: byWorkTasks.get(row.id) || { total: 0, done: 0 },
      revisionCount: byWorkRev.get(row.id) || 0,
      fileCount: byWorkFiles.get(row.id) || 0,
      approvalLatest: byWorkApr.get(row.id) || null
    }, includeMoney));
  }

  async function getVisibleWorkRows(db, user, scopeKeys) {
    const isManager = userCanManageAllWork(user);
    const { rows } = await db.query(
      `SELECT w.* FROM work_items w
       WHERE (
         $1::boolean
         OR w.created_by = $2
         OR EXISTS (SELECT 1 FROM work_assignments a WHERE a.work_id = w.id AND a.user_id = $2)
         OR EXISTS (SELECT 1 FROM tasks t WHERE t.work_id = w.id AND (t.assigned_to = $2 OR t.created_by = $2))
       )
       ORDER BY
         CASE WHEN w.status = 'Delivered' THEN 1 ELSE 0 END,
         w.due_date NULLS LAST,
         w.updated_at DESC`,
      [isManager, user.id]
    );
    if (scopeKeys === null) return rows;
    return rows.filter((r) => {
      if (!r.client_key) return true;
      const aliases = [r.client_key, r.client_id, r.client_mobile, r.client_name].filter(Boolean);
      return aliases.some((k) => scopeKeys.has(String(k)));
    });
  }

  async function replaceWorkAssignments(db, workId, assigneeIds, rolesMap = {}, actorId = null) {
    const cleanIds = [...new Set((Array.isArray(assigneeIds) ? assigneeIds : []).map((x) => Number(x)).filter((n) => Number.isSafeInteger(n) && n > 0))];
    await db.query("DELETE FROM work_assignments WHERE work_id = $1", [workId]);
    if (!cleanIds.length) return [];
    const { rows: members } = await db.query("SELECT id, name, role FROM users WHERE id = ANY($1::int[]) AND active = TRUE", [cleanIds]);
    const assigned = [];
    for (const m of members) {
      const mRole = cleanStr(rolesMap?.[m.id] || rolesMap?.[String(m.id)], m.role === "designer" ? "Designer" : m.role === "editor" ? "Editor" : m.role === "manager" ? "Manager" : "Assignee");
      await db.query(
        `INSERT INTO work_assignments (work_id, user_id, user_name, member_role, assigned_by)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (work_id, user_id) DO UPDATE SET member_role = EXCLUDED.member_role, user_name = EXCLUDED.user_name`,
        [workId, m.id, m.name, mRole, actorId]
      );
      assigned.push({ userId: String(m.id), userName: m.name, memberRole: mRole });
    }
    return assigned;
  }

  /* ---------------------- Metadata & Reference Lists -------------------- */
  app.get("/api/work-engine/meta", async (req, res) => {
    try {
      const scopeKeys = await allowedClientKeys(req.user);
      const data = await loadData();
      const [membersRes, clients] = await Promise.all([
        pool.query("SELECT id, name, role FROM users WHERE active = TRUE ORDER BY name"),
        Promise.resolve(buildClients(data.payments || [], data.clientIds || {}))
      ]);
      const clientList = clients
        .filter((c) => scopeKeys === null || [c.clientKey, c.clientId, c.mobile, c.clientName].filter(Boolean).some((k) => scopeKeys.has(String(k))))
        .map((c) => ({
          clientKey: c.clientKey || c.clientId || c.mobile || c.clientName,
          clientId: c.clientId || "",
          clientName: c.clientName,
          mobile: c.mobile || "",
          businessName: c.businessName || ""
        }));

      // Include clients from packages / oneTimeJobs / festivalOrders if any don't have payments yet
      const seenKeys = new Set(clientList.map((c) => c.clientKey));
      for (const rec of [...(data.packages || []), ...(data.oneTimeJobs || [])]) {
        const key = cleanStr(rec.clientId || rec.clientMobile || rec.clientName);
        if (!key || seenKeys.has(key)) continue;
        if (scopeKeys !== null && ![rec.clientId, rec.clientMobile, rec.clientName].filter(Boolean).some((k) => scopeKeys.has(String(k)))) continue;
        seenKeys.add(key);
        clientList.push({
          clientKey: key,
          clientId: cleanStr(rec.clientId),
          clientName: cleanStr(rec.clientName, key),
          mobile: cleanStr(rec.clientMobile),
          businessName: ""
        });
      }
      clientList.sort((a, b) => a.clientName.localeCompare(b.clientName));

      res.json({
        categories: WORK_CATEGORIES,
        stages: WORK_WORKFLOW_STAGES,
        singleTypes: SINGLE_WORK_TYPES,
        internalTypes: INTERNAL_WORK_TYPES,
        priorities: WORK_PRIORITIES,
        fileCategories: WORK_FILE_CATEGORIES,
        revisionStatuses: REVISION_STATUSES,
        approvalStages: APPROVAL_STAGES,
        approvalDecisions: APPROVAL_DECISIONS,
        members: membersRes.rows.map((m) => ({ id: String(m.id), name: m.name, role: m.role })),
        clients: clientList,
        canManage: userCanManageAllWork(req.user)
      });
    } catch (err) {
      console.error("Work meta error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Dashboard Summary ----------------------------- */
  app.get("/api/work-engine/dashboard", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const includeMoney = canMoney(req.user);
      const visibleRows = await getVisibleWorkRows(db, req.user, scopeKeys);
      const hydrated = await hydrateWorkRows(db, visibleRows, includeMoney);

      const today = istToday();
      const weekEnd = (() => {
        const d = new Date(today + "T00:00:00Z");
        d.setUTCDate(d.getUTCDate() + 7);
        return d.toISOString().slice(0, 10);
      })();

      const summary = {
        total: hydrated.length,
        pending: hydrated.filter((w) => ["Brief Received", "Assigned"].includes(w.status)).length,
        inProgress: hydrated.filter((w) => w.status === "Designing / Editing").length,
        internalReview: hydrated.filter((w) => w.status === "Internal Review").length,
        clientReview: hydrated.filter((w) => w.status === "Client Review").length,
        revision: hydrated.filter((w) => w.status === "Revision").length,
        approved: hydrated.filter((w) => w.status === "Approved").length,
        delivered: hydrated.filter((w) => w.status === "Delivered").length,
        overdue: hydrated.filter((w) => w.overdue).length
      };

      const categoryStats = {};
      for (const cat of WORK_CATEGORIES) {
        const list = hydrated.filter((w) => w.category === cat);
        categoryStats[cat] = {
          total: list.length,
          active: list.filter((w) => w.status !== "Delivered").length,
          delivered: list.filter((w) => w.status === "Delivered").length,
          overdue: list.filter((w) => w.overdue).length
        };
      }

      const myWork = hydrated.filter((w) =>
        w.assignments.some((a) => String(a.userId) === String(req.user.id)) || String(w.createdBy) === String(req.user.id)
      );
      const upcomingDeadlines = hydrated
        .filter((w) => w.status !== "Delivered" && w.dueDate && w.dueDate >= today && w.dueDate <= weekEnd)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 10);
      const overdueWork = hydrated
        .filter((w) => w.overdue)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 10);
      const recentWork = hydrated.slice(0, 10);

      // Recent activity scoped to visible work IDs
      const visibleIds = visibleRows.map((r) => r.id);
      let recentActivity = [];
      if (visibleIds.length) {
        const actRes = await db.query(
          `SELECT a.*, w.title AS work_title, w.category AS work_category
           FROM work_activity a
           JOIN work_items w ON w.id = a.work_id
           WHERE a.work_id = ANY($1::text[])
           ORDER BY a.created_at DESC LIMIT 20`,
          [visibleIds]
        );
        recentActivity = actRes.rows.map((a) => ({
          id: a.id,
          workId: a.work_id,
          workTitle: a.work_title,
          workCategory: a.work_category,
          action: a.action,
          summary: a.summary,
          actorName: a.actor_name,
          createdAt: a.created_at ? new Date(a.created_at).toISOString() : ""
        }));
      }

      res.json({
        summary,
        categoryStats,
        recentWork,
        myWork: myWork.slice(0, 10),
        upcomingDeadlines,
        overdueWork,
        recentActivity
      });
    } catch (err) {
      console.error("Work dashboard failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Team Workload --------------------------------- */
  app.get("/api/work-engine/team-workload", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const includeMoney = canMoney(req.user);
      const visibleRows = await getVisibleWorkRows(db, req.user, scopeKeys);
      const hydrated = await hydrateWorkRows(db, visibleRows, includeMoney);

      const { rows: members } = await db.query("SELECT id, name, role FROM users WHERE active = TRUE ORDER BY name");
      const { rows: taskRows } = await db.query(
        `SELECT assigned_to, status, due_date FROM tasks
         WHERE ($1::boolean OR client_key IS NULL OR client_key = ANY($2::text[]))`,
        [scopeKeys === null, scopeKeys === null ? [] : [...scopeKeys]]
      );

      const today = istToday();
      const isManager = userCanManageAllWork(req.user);
      const list = members
        .filter((m) => isManager || Number(m.id) === Number(req.user.id))
        .map((m) => {
          const uid = String(m.id);
          const memberWork = hydrated.filter((w) => w.assignments.some((a) => String(a.userId) === uid));
          const memberTasks = taskRows.filter((t) => String(t.assigned_to) === uid);
          const active = memberWork.filter((w) => w.status !== "Delivered").length;
          const inReview = memberWork.filter((w) => ["Internal Review", "Client Review"].includes(w.status)).length;
          const revision = memberWork.filter((w) => w.status === "Revision").length;
          const delivered = memberWork.filter((w) => w.status === "Delivered").length;
          const overdueWork = memberWork.filter((w) => w.overdue).length;
          const openTasks = memberTasks.filter((t) => t.status !== "Done").length;
          const overdueTasks = memberTasks.filter((t) => t.status !== "Done" && t.due_date && String(t.due_date).slice(0, 10) < today).length;

          return {
            userId: uid,
            name: m.name,
            role: m.role,
            totalWork: memberWork.length,
            active,
            inReview,
            revision,
            delivered,
            overdueWork,
            openTasks,
            overdueTasks,
            items: memberWork.filter((w) => w.status !== "Delivered").slice(0, 8)
          };
        });

      res.json(list);
    } catch (err) {
      console.error("Team workload failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- List & Filter Work Items ---------------------- */
  app.get("/api/work-engine/items", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const includeMoney = canMoney(req.user);
      const visibleRows = await getVisibleWorkRows(db, req.user, scopeKeys);
      let list = await hydrateWorkRows(db, visibleRows, includeMoney);

      const cat = cleanStr(req.query.category);
      const client = cleanStr(req.query.client);
      const assignee = cleanStr(req.query.assignee);
      const status = cleanStr(req.query.status);
      const priority = cleanStr(req.query.priority);
      const projectGroup = cleanStr(req.query.projectGroup);
      const from = validDateStr(req.query.from);
      const to = validDateStr(req.query.to);
      const q = cleanStr(req.query.search).toLowerCase();
      const mine = req.query.mine === "1" || req.query.mine === "true";

      if (cat && cat !== "all") list = list.filter((w) => w.category === cat);
      if (client && client !== "all") list = list.filter((w) => [w.clientKey, w.clientId, w.clientMobile, w.clientName].includes(client));
      if (assignee && assignee !== "all") list = list.filter((w) => w.assignments.some((a) => String(a.userId) === assignee));
      if (status === "overdue") list = list.filter((w) => w.overdue);
      else if (status && status !== "all") list = list.filter((w) => w.status === status);
      if (priority && priority !== "all") list = list.filter((w) => w.priority === priority);
      if (projectGroup && projectGroup !== "all") list = list.filter((w) => w.projectGroup === projectGroup);
      if (from) list = list.filter((w) => (w.dueDate || w.startDate || "") >= from);
      if (to) list = list.filter((w) => (w.dueDate || w.startDate || "") <= to);
      if (mine) list = list.filter((w) => w.assignments.some((a) => String(a.userId) === String(req.user.id)));
      if (q) {
        list = list.filter((w) =>
          [w.id, w.clientName, w.clientId, w.title, w.workType, w.projectGroup]
            .some((v) => String(v || "").toLowerCase().includes(q))
        );
      }

      res.json(list);
    } catch (err) {
      console.error("Work list failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Create Work Item ------------------------------ */
  app.post("/api/work-engine/items", async (req, res) => {
    try {
      const db = dbq();
      const b = req.body || {};
      const category = WORK_CATEGORIES.includes(b.category) ? b.category : "single";
      const title = cleanStr(b.title);
      if (!title) return res.status(400).json({ error: "Work Title jaruri che." });

      const clientKey = cleanStr(b.clientKey || b.clientId || b.clientMobile || b.clientName) || null;
      const scopeKeys = await allowedClientKeys(req.user);
      if (clientKey && scopeKeys !== null && ![b.clientKey, b.clientId, b.clientMobile, b.clientName].filter(Boolean).some((k) => scopeKeys.has(String(k)))) {
        return res.status(404).json({ error: "Aa client mate access nathi." });
      }
      if (category === "single" && !clientKey) {
        return res.status(400).json({ error: "Single Work mate Client pasand karo." });
      }

      const assigneeIds = Array.isArray(b.assigneeIds) ? b.assigneeIds : (b.assignedTo ? [b.assignedTo] : []);
      const defaultStatus = assigneeIds.length ? "Assigned" : "Brief Received";
      const status = WORK_WORKFLOW_STAGES.includes(b.status) ? b.status : defaultStatus;
      const priority = WORK_PRIORITIES.includes(b.priority) ? b.priority : "Medium";
      const startDate = validDateStr(b.startDate) || istToday();
      const dueDate = validDateStr(b.dueDate);
      const deliveredDate = status === "Delivered" ? (validDateStr(b.deliveredDate) || istToday()) : null;

      // Money handling (0-amount allowed; free work creates NO payment record)
      const amount = Math.max(0, Number(b.amount) || 0);
      const paidAmount = Math.min(amount, Math.max(0, Number(b.paidAmount) || (b.paymentStatus === "Paid" ? amount : 0)));
      const paymentStatus = amount <= 0 ? "Free" : deriveWorkPaymentStatus(amount, paidAmount, b.paymentStatus);

      let oneTimeJobId = cleanStr(b.oneTimeJobId) || null;
      let paymentId = null;
      const workId = makeWorkId(category === "internal" ? "INT" : category === "package" ? "PKW" : "WRK");

      // Single Work <-> One-Time Job + Payment Integration (Zero Duplicates)
      if (category === "single") {
        const data = await loadData();
        let job = oneTimeJobId ? (data.oneTimeJobs || []).find((j) => j.id === oneTimeJobId) : null;
        if (!job) {
          const payHistory = paidAmount > 0
            ? [normalizePaymentHistoryEntry({ amount: paidAmount, date: startDate, mode: cleanStr(b.paymentMode, "UPI"), note: "Initial payment from Work" }, {})]
            : [];
          job = normalizeOneTimeJob({
            clientId: cleanStr(b.clientId || b.clientKey),
            clientName: cleanStr(b.clientName),
            clientMobile: cleanStr(b.clientMobile),
            name: title,
            category: cleanStr(b.workType, "Other Custom Work"),
            startDate,
            dueDate: dueDate || "",
            status: status === "Delivered" ? "Completed" : "Active",
            priority,
            totalAmount: amount,
            paymentHistory: payHistory,
            notes: cleanStr(b.internalNotes || b.description)
          }, {});
          job.id = nextId(data.oneTimeJobs, "JOB");
          job.workId = workId;
          data.oneTimeJobs.push(job);
          oneTimeJobId = job.id;
        } else {
          // Link existing One-Time Job cleanly
          job.workId = workId;
        }

        // Only sync to payments when amount > 0 or paymentHistory exists
        if (amount > 0 || (job.paymentHistory || []).length > 0) {
          syncMirroredPayment(data, job, "one-time-job");
          const linkedPay = (data.payments || []).find((p) => p.sourceType === "one-time-job" && p.sourceId === job.id);
          paymentId = linkedPay ? linkedPay.id : null;
        } else {
          removeMirroredPayment(data, "one-time-job", job.id);
        }
        await saveData(data);
      }

      const { rows } = await db.query(
        `INSERT INTO work_items
          (id, category, work_type, title, description, client_key, client_id, client_name, client_mobile,
           package_id, one_time_job_id, payment_id, project_group, status, priority, start_date, due_date, delivered_date,
           amount, paid_amount, payment_status, canva_link, drive_link, internal_notes, progress, created_by, created_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
         RETURNING *`,
        [
          workId, category, cleanStr(b.workType), title, cleanStr(b.description),
          clientKey, cleanStr(b.clientId) || null, cleanStr(b.clientName), cleanStr(b.clientMobile),
          cleanStr(b.packageId) || null, oneTimeJobId, paymentId, cleanStr(b.projectGroup),
          status, priority, startDate, dueDate, deliveredDate,
          amount, paidAmount, paymentStatus, cleanStr(b.canvaLink), cleanStr(b.driveLink),
          cleanStr(b.internalNotes), stageProgress(status), req.user.id, req.user.name
        ]
      );

      await replaceWorkAssignments(db, workId, assigneeIds, b.assigneeRoles || {}, req.user.id);

      // Handle initial Canva / Drive links or uploaded attachments
      if (cleanStr(b.canvaLink)) {
        await db.query(
          `INSERT INTO work_files (id, work_id, category, title, file_url, link_type, uploaded_by, uploaded_by_name)
           VALUES ($1,$2,'link',$3,$4,'canva',$5,$6)`,
          [makeWorkId("WF"), workId, "Canva Design Link", cleanStr(b.canvaLink), req.user.id, req.user.name]
        );
      }
      if (cleanStr(b.driveLink)) {
        await db.query(
          `INSERT INTO work_files (id, work_id, category, title, file_url, link_type, uploaded_by, uploaded_by_name)
           VALUES ($1,$2,'link',$3,$4,'drive',$5,$6)`,
          [makeWorkId("WF"), workId, "Google Drive Folder", cleanStr(b.driveLink), req.user.id, req.user.name]
        );
      }
      if (Array.isArray(b.referenceFiles)) {
        for (const rf of b.referenceFiles) {
          if (rf?.dataUrl) {
            const saved = await saveInlineUploadToAppFiles(db, rf.dataUrl, rf.fileName || "Reference File");
            if (saved) {
              await db.query(
                `INSERT INTO work_files (id, work_id, category, title, file_url, app_file_id, link_type, mime, size, uploaded_by, uploaded_by_name)
                 VALUES ($1,$2,'reference',$3,$4,$5,'upload',$6,$7,$8,$9)`,
                [makeWorkId("WF"), workId, saved.title, saved.fileUrl, saved.appFileId, saved.mime, saved.size, req.user.id, req.user.name]
              );
            }
          }
        }
      }

      await recordWorkActivity(db, workId, req.user, "work_created", `${req.user.name} created ${category} work "${title}"`, { status, workType: b.workType });
      await logActivity(db, req.user, "work_created", "work", workId, `${req.user.name} created work "${title}"`, { category, status });

      const [hydrated] = await hydrateWorkRows(db, rows, canMoney(req.user));
      res.status(201).json(hydrated);
    } catch (err) {
      console.error("Work create failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Universal Work Detail ------------------------- */
  app.get("/api/work-engine/items/:id", async (req, res) => {
    try {
      const db = dbq();
      const { rows } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const row = rows[0];
      if (!row) return res.status(404).json({ error: "Work record malyu nahi." });

      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, row, scopeKeys))) {
        return res.status(403).json({ error: "Aa work jovani permission tamne nathi." });
      }

      const includeMoney = canMoney(req.user);
      const [hydrated] = await hydrateWorkRows(db, [row], includeMoney);

      const [tasksRes, filesRes, revRes, aprRes, actRes] = await Promise.all([
        db.query("SELECT * FROM tasks WHERE work_id = $1 ORDER BY CASE status WHEN 'Done' THEN 1 ELSE 0 END, due_date NULLS LAST, created_at DESC", [row.id]),
        db.query("SELECT * FROM work_files WHERE work_id = $1 ORDER BY created_at DESC", [row.id]),
        db.query("SELECT * FROM work_revisions WHERE work_id = $1 ORDER BY revision_number DESC", [row.id]),
        db.query("SELECT * FROM work_approvals WHERE work_id = $1 ORDER BY created_at DESC", [row.id]),
        db.query("SELECT * FROM work_activity WHERE work_id = $1 ORDER BY created_at DESC LIMIT 100", [row.id])
      ]);

      let paymentInfo = null;
      if (includeMoney) {
        const data = await loadData();
        if (row.one_time_job_id) {
          const job = (data.oneTimeJobs || []).find((j) => j.id === row.one_time_job_id);
          const pay = (data.payments || []).find((p) => p.sourceType === "one-time-job" && p.sourceId === row.one_time_job_id);
          if (job || pay) {
            paymentInfo = {
              sourceType: "one-time-job",
              sourceId: row.one_time_job_id,
              paymentId: pay?.id || row.payment_id || "",
              totalAmount: Number(job?.totalAmount ?? row.amount ?? 0),
              paidAmount: Number(job?.paidAmount ?? row.paid_amount ?? 0),
              pendingAmount: Number(job?.pendingAmount ?? 0),
              paymentStatus: job?.paymentStatus || row.payment_status,
              history: job?.paymentHistory || []
            };
          }
        } else if (row.package_id) {
          const pkg = (data.packages || []).find((p) => p.id === row.package_id);
          const pay = (data.payments || []).find((p) => p.sourceType === "package" && p.sourceId === row.package_id);
          if (pkg) {
            paymentInfo = {
              sourceType: "package",
              sourceId: row.package_id,
              paymentId: pay?.id || "",
              packageName: pkg.name,
              totalAmount: Number(pkg.totalAmount || 0),
              paidAmount: Number(pkg.paidAmount || 0),
              pendingAmount: Number(pkg.pendingAmount || 0),
              paymentStatus: pkg.paymentStatus || "Pending",
              history: pkg.paymentHistory || []
            };
          }
        } else if (Number(row.amount || 0) > 0 || row.payment_id) {
          const pay = (data.payments || []).find((p) => p.id === row.payment_id || (p.sourceType === "work" && p.sourceId === row.id));
          paymentInfo = {
            sourceType: "work",
            sourceId: row.id,
            paymentId: pay?.id || row.payment_id || "",
            totalAmount: Number(pay?.totalAmount ?? row.amount ?? 0),
            paidAmount: Number(pay?.paidAmount ?? row.paid_amount ?? 0),
            pendingAmount: Number(pay?.pendingAmount ?? Math.max(0, Number(row.amount || 0) - Number(row.paid_amount || 0))),
            paymentStatus: pay?.status || row.payment_status,
            history: []
          };
        }
      }

      res.json({
        work: hydrated,
        tasks: tasksRes.rows.map((t) => ({
          id: t.id,
          title: t.title,
          notes: t.notes || "",
          assignedTo: String(t.assigned_to || ""),
          assignedToName: t.assigned_to_name || "",
          priority: t.priority,
          dueDate: t.due_date ? String(t.due_date).slice(0, 10) : "",
          status: t.status,
          workId: t.work_id || row.id,
          createdAt: t.created_at ? new Date(t.created_at).toISOString() : ""
        })),
        files: filesRes.rows.map((f) => ({
          id: f.id,
          workId: f.work_id,
          revisionId: f.revision_id || "",
          category: f.category,
          title: f.title,
          fileUrl: f.file_url,
          linkType: f.link_type,
          mime: f.mime,
          size: f.size,
          uploadedByName: f.uploaded_by_name,
          createdAt: f.created_at ? new Date(f.created_at).toISOString() : ""
        })),
        revisions: revRes.rows.map((r) => ({
          id: r.id,
          workId: r.work_id,
          revisionNumber: r.revision_number,
          description: r.description,
          attachmentUrl: r.attachment_url,
          attachmentName: r.attachment_name,
          requestedByName: r.requested_by_name,
          assignedTo: r.assigned_to ? String(r.assigned_to) : "",
          assignedToName: r.assigned_to_name,
          status: r.status,
          resolutionNote: r.resolution_note,
          resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : "",
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : ""
        })),
        approvals: aprRes.rows.map((a) => ({
          id: a.id,
          workId: a.work_id,
          stage: a.stage,
          decision: a.decision,
          comments: a.comments,
          reviewerName: a.reviewer_name,
          createdAt: a.created_at ? new Date(a.created_at).toISOString() : ""
        })),
        activity: actRes.rows.map((a) => ({
          id: a.id,
          action: a.action,
          summary: a.summary,
          actorName: a.actor_name,
          createdAt: a.created_at ? new Date(a.created_at).toISOString() : ""
        })),
        payment: paymentInfo
      });
    } catch (err) {
      console.error("Work detail failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Update Work Item ------------------------------ */
  app.put("/api/work-engine/items/:id", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) {
        return res.status(403).json({ error: "Permission denied." });
      }

      const b = req.body || {};
      const title = b.title === undefined ? current.title : cleanStr(b.title);
      if (!title) return res.status(400).json({ error: "Title khali na hoi shake." });
      const status = WORK_WORKFLOW_STAGES.includes(b.status) ? b.status : current.status;
      const priority = WORK_PRIORITIES.includes(b.priority) ? b.priority : current.priority;
      const startDate = b.startDate === undefined ? current.start_date : validDateStr(b.startDate);
      const dueDate = b.dueDate === undefined ? current.due_date : validDateStr(b.dueDate);
      const reviewDate = b.reviewDate === undefined ? current.review_date : validDateStr(b.reviewDate);
      const deliveredDate = status === "Delivered"
        ? (validDateStr(b.deliveredDate) || current.delivered_date || istToday())
        : (b.deliveredDate === "" ? null : current.delivered_date);

      const amount = b.amount === undefined ? Number(current.amount) : Math.max(0, Number(b.amount) || 0);
      const paidAmount = b.paidAmount === undefined ? Number(current.paid_amount) : Math.max(0, Number(b.paidAmount) || 0);
      const paymentStatus = amount <= 0 ? "Free" : deriveWorkPaymentStatus(amount, paidAmount, b.paymentStatus);

      let paymentId = current.payment_id;

      if (current.one_time_job_id) {
        const data = await loadData();
        const jIdx = (data.oneTimeJobs || []).findIndex((j) => j.id === current.one_time_job_id);
        if (jIdx >= 0) {
          const updatedJob = normalizeOneTimeJob({
            ...data.oneTimeJobs[jIdx],
            name: title,
            category: b.workType ?? current.work_type,
            priority,
            startDate: startDate ? String(startDate).slice(0, 10) : data.oneTimeJobs[jIdx].startDate,
            dueDate: dueDate ? String(dueDate).slice(0, 10) : "",
            status: status === "Delivered" ? "Completed" : "Active",
            totalAmount: amount,
            notes: b.internalNotes ?? current.internal_notes
          }, data.oneTimeJobs[jIdx]);
          data.oneTimeJobs[jIdx] = updatedJob;
          if (amount > 0 || (updatedJob.paymentHistory || []).length > 0) {
            syncMirroredPayment(data, updatedJob, "one-time-job");
            const pay = (data.payments || []).find((p) => p.sourceType === "one-time-job" && p.sourceId === updatedJob.id);
            paymentId = pay?.id || paymentId;
          } else {
            removeMirroredPayment(data, "one-time-job", updatedJob.id);
            paymentId = null;
          }
          await saveData(data);
        }
      }

      const { rows: updated } = await db.query(
        `UPDATE work_items SET
           work_type = $1, title = $2, description = $3, project_group = $4,
           status = $5, priority = $6, start_date = $7, due_date = $8, review_date = $9, delivered_date = $10,
           amount = $11, paid_amount = $12, payment_status = $13, payment_id = $14,
           canva_link = $15, drive_link = $16, internal_notes = $17, progress = $18, updated_at = now()
         WHERE id = $19 RETURNING *`,
        [
          b.workType ?? current.work_type, title, b.description ?? current.description, b.projectGroup ?? current.project_group,
          status, priority, startDate, dueDate, reviewDate, deliveredDate,
          amount, paidAmount, paymentStatus, paymentId,
          b.canvaLink ?? current.canva_link, b.driveLink ?? current.drive_link, b.internalNotes ?? current.internal_notes,
          stageProgress(status), req.params.id
        ]
      );

      if (Array.isArray(b.assigneeIds)) {
        await replaceWorkAssignments(db, req.params.id, b.assigneeIds, b.assigneeRoles || {}, req.user.id);
      }
      if (current.deliverable_id) {
        await db.query("UPDATE work_deliverables SET status = $1, due_date = $2, delivered_date = $3, updated_at = now() WHERE id = $4",
          [status, dueDate, deliveredDate, current.deliverable_id]);
      }

      await recordWorkActivity(db, current.id, req.user, "work_updated", `${req.user.name} updated work details`, { status });
      const [hydrated] = await hydrateWorkRows(db, updated, canMoney(req.user));
      res.json(hydrated);
    } catch (err) {
      console.error("Work update failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Change Workflow Stage ------------------------- */
  app.patch("/api/work-engine/items/:id/stage", async (req, res) => {
    try {
      const db = dbq();
      const next = cleanStr(req.body?.status || req.body?.stage);
      if (!WORK_WORKFLOW_STAGES.includes(next)) {
        return res.status(400).json({ error: "Invalid workflow stage." });
      }
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) {
        return res.status(403).json({ error: "Permission denied." });
      }
      // Only authorized manager / owner can mark Approved directly
      if (next === "Approved" && !userCanManageAllWork(req.user)) {
        return res.status(403).json({ error: "Approve karva mate Manager/Owner permission joie." });
      }

      const deliveredDate = next === "Delivered" ? (current.delivered_date || istToday()) : current.delivered_date;
      const reviewDate = (next === "Internal Review" || next === "Client Review") && !current.review_date ? istToday() : current.review_date;

      const { rows: updated } = await db.query(
        `UPDATE work_items SET status = $1, review_date = $2, delivered_date = $3, progress = $4, updated_at = now()
         WHERE id = $5 RETURNING *`,
        [next, reviewDate, deliveredDate, stageProgress(next), current.id]
      );

      if (current.deliverable_id) {
        await db.query("UPDATE work_deliverables SET status = $1, delivered_date = $2, updated_at = now() WHERE id = $3",
          [next, deliveredDate, current.deliverable_id]);
      }
      if (current.one_time_job_id) {
        const data = await loadData();
        const job = (data.oneTimeJobs || []).find((j) => j.id === current.one_time_job_id);
        if (job) {
          job.status = next === "Delivered" ? "Completed" : "Active";
          await saveData(data);
        }
      }

      await recordWorkActivity(db, current.id, req.user, "stage_changed",
        `${req.user.name} moved stage: ${current.status} → ${next}`, { from: current.status, to: next });

      const [hydrated] = await hydrateWorkRows(db, updated, canMoney(req.user));
      res.json(hydrated);
    } catch (err) {
      console.error("Stage change failed:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Assignments ----------------------------------- */
  app.put("/api/work-engine/items/:id/assignments", async (req, res) => {
    try {
      const db = dbq();
      if (!userCanManageAllWork(req.user) && !(await userCan(req.user, "work", "edit"))) {
        return res.status(403).json({ error: "Reassign karva permission nathi." });
      }
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(404).json({ error: "Not found." });

      const assigned = await replaceWorkAssignments(db, current.id, req.body?.assigneeIds || [], req.body?.assigneeRoles || {}, req.user.id);
      if (assigned.length && current.status === "Brief Received") {
        await db.query("UPDATE work_items SET status = 'Assigned', progress = $1, updated_at = now() WHERE id = $2", [stageProgress("Assigned"), current.id]);
      }
      if (current.deliverable_id && assigned[0]) {
        await db.query("UPDATE work_deliverables SET assigned_to = $1, assigned_to_name = $2, updated_at = now() WHERE id = $3",
          [Number(assigned[0].userId), assigned[0].userName, current.deliverable_id]);
      }
      await recordWorkActivity(db, current.id, req.user, "assigned",
        `${req.user.name} assigned team: ${assigned.map((a) => a.userName).join(", ") || "Unassigned"}`);
      res.json({ assignments: assigned });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Delete Work Item ------------------------------ */
  app.delete("/api/work-engine/items/:id", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(404).json({ error: "Not found." });

      await db.query("UPDATE tasks SET work_id = NULL WHERE work_id = $1", [current.id]);
      await db.query("DELETE FROM work_items WHERE id = $1", [current.id]);
      if (current.one_time_job_id) {
        const data = await loadData();
        data.oneTimeJobs = (data.oneTimeJobs || []).filter((j) => j.id !== current.one_time_job_id);
        removeMirroredPayment(data, "one-time-job", current.one_time_job_id);
        await saveData(data);
      }
      await logActivity(db, req.user, "work_deleted", "work", current.id, `${req.user.name} deleted work "${current.title}"`);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Tasks Linked to Work -------------------------- */
  app.post("/api/work-engine/items/:id/tasks", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(403).json({ error: "Access denied." });

      const b = req.body || {};
      const title = cleanStr(b.title).slice(0, 140);
      if (!title) return res.status(400).json({ error: "Task title jaruri che." });
      const assignedId = Number(b.assignedTo || req.user.id);
      const { rows: mem } = await db.query("SELECT id, name FROM users WHERE id = $1 AND active = TRUE", [assignedId]);
      if (!mem[0]) return res.status(400).json({ error: "Valid active assignee pasand karo." });

      const priority = WORK_PRIORITIES.includes(b.priority) ? b.priority : "Medium";
      const dueDate = validDateStr(b.dueDate);
      const status = ["Open", "In Progress", "Review", "Done"].includes(b.status) ? b.status : "Open";
      const taskId = "TSK-" + crypto.randomBytes(5).toString("hex");
      const completedAt = status === "Done" ? new Date() : null;

      const { rows: tRows } = await db.query(
        `INSERT INTO tasks (id, title, notes, assigned_to, assigned_to_name, priority, due_date, status, created_by, created_by_name, completed_at, client_key, work_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [taskId, title, cleanStr(b.notes || b.description), mem[0].id, mem[0].name, priority, dueDate, status, req.user.id, req.user.name, completedAt, current.client_key || null, current.id]
      );
      await db.query("INSERT INTO work_tasks (work_id, task_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [current.id, taskId]);
      await recordWorkActivity(db, current.id, req.user, "task_added", `${req.user.name} added task "${title}" for ${mem[0].name}`);
      await logActivity(db, req.user, "task_created", "task", taskId, `${req.user.name} added task "${title}" under work ${current.id}`);

      const t = tRows[0];
      res.status(201).json({
        id: t.id, title: t.title, notes: t.notes, assignedTo: String(t.assigned_to), assignedToName: t.assigned_to_name,
        priority: t.priority, dueDate: t.due_date ? String(t.due_date).slice(0, 10) : "", status: t.status, workId: t.work_id
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Files & Links --------------------------------- */
  app.post("/api/work-engine/items/:id/files", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(403).json({ error: "Access denied." });

      const b = req.body || {};
      const cat = WORK_FILE_CATEGORIES.includes(b.category) ? b.category : "reference";
      let fileUrl = cleanStr(b.fileUrl);
      let appFileId = null;
      let mime = "";
      let size = 0;
      let title = cleanStr(b.title || b.fileName);
      let linkType = cleanStr(b.linkType, cat === "link" ? "other" : "upload");

      if (b.dataUrl) {
        const saved = await saveInlineUploadToAppFiles(db, b.dataUrl, title || "Attachment");
        if (!saved) return res.status(400).json({ error: "Invalid file payload." });
        fileUrl = saved.fileUrl;
        appFileId = saved.appFileId;
        mime = saved.mime;
        size = saved.size;
        title = title || saved.title;
        linkType = "upload";
      } else {
        if (!fileUrl || !/^https?:\/\/|^\/api\/files\//i.test(fileUrl)) {
          return res.status(400).json({ error: "Valid URL ke file upload karo." });
        }
        if (/canva\.com/i.test(fileUrl)) linkType = "canva";
        else if (/drive\.google\.com/i.test(fileUrl)) linkType = "drive";
        title = title || (linkType === "canva" ? "Canva Link" : linkType === "drive" ? "Google Drive Link" : "Reference Link");
      }

      const wfId = makeWorkId("WF");
      const { rows } = await db.query(
        `INSERT INTO work_files (id, work_id, revision_id, category, title, file_url, app_file_id, link_type, mime, size, uploaded_by, uploaded_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [wfId, current.id, cleanStr(b.revisionId) || null, cat, title, fileUrl, appFileId, linkType, mime, size, req.user.id, req.user.name]
      );
      await recordWorkActivity(db, current.id, req.user, "file_added", `${req.user.name} added ${cat} file "${title}"`);
      res.status(201).json(rows[0]);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/work-engine/items/:id/files/:fileId", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      if (!found[0]) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, found[0], scopeKeys))) return res.status(403).json({ error: "Access denied." });
      await db.query("DELETE FROM work_files WHERE id = $1 AND work_id = $2", [req.params.fileId, req.params.id]);
      await recordWorkActivity(db, req.params.id, req.user, "file_deleted", `${req.user.name} removed file`);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- UNLIMITED Revisions --------------------------- */
  app.post("/api/work-engine/items/:id/revisions", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(403).json({ error: "Access denied." });

      const b = req.body || {};
      const desc = cleanStr(b.description || b.feedback);
      if (!desc) return res.status(400).json({ error: "Revision description lakho." });

      const maxRes = await db.query("SELECT COALESCE(MAX(revision_number), 0)::int AS max_num FROM work_revisions WHERE work_id = $1", [current.id]);
      const revNum = (maxRes.rows[0]?.max_num || 0) + 1; // Strictly unlimited

      let attUrl = cleanStr(b.attachmentUrl);
      let attName = cleanStr(b.attachmentName);
      let appFileId = null;
      if (b.dataUrl) {
        const saved = await saveInlineUploadToAppFiles(db, b.dataUrl, attName || `Revision-${revNum}-Ref`);
        if (saved) {
          attUrl = saved.fileUrl;
          attName = saved.title;
          appFileId = saved.appFileId;
        }
      }

      let assignedTo = b.assignedTo ? Number(b.assignedTo) : null;
      let assignedToName = "";
      if (assignedTo) {
        const m = await db.query("SELECT id, name FROM users WHERE id = $1", [assignedIdOrZero(assignedTo)]);
        if (m.rows[0]) assignedToName = m.rows[0].name;
      }

      const revId = makeWorkId("REV");
      const { rows } = await db.query(
        `INSERT INTO work_revisions
          (id, work_id, revision_number, description, attachment_url, attachment_name, app_file_id,
           requested_by, requested_by_name, assigned_to, assigned_to_name, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Open') RETURNING *`,
        [revId, current.id, revNum, desc, attUrl, attName, appFileId, req.user.id, req.user.name, assignedTo, assignedToName]
      );

      if (attUrl) {
        await db.query(
          `INSERT INTO work_files (id, work_id, revision_id, category, title, file_url, app_file_id, link_type, uploaded_by, uploaded_by_name)
           VALUES ($1,$2,$3,'revision',$4,$5,$6,$7,$8,$9)`,
          [makeWorkId("WF"), current.id, revId, attName || `Revision #${revNum} Ref`, attUrl, appFileId, appFileId ? "upload" : "other", req.user.id, req.user.name]
        );
      }

      await db.query("UPDATE work_items SET status = 'Revision', progress = $1, updated_at = now() WHERE id = $2", [stageProgress("Revision"), current.id]);
      await recordWorkActivity(db, current.id, req.user, "revision_requested", `${req.user.name} logged Revision #${revNum}: ${desc.slice(0, 80)}`);

      res.status(201).json(rows[0]);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  function assignedIdOrZero(n) { return Number.isSafeInteger(Number(n)) ? Number(n) : 0; }

  app.patch("/api/work-engine/items/:id/revisions/:revId", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      if (!found[0]) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, found[0], scopeKeys))) return res.status(403).json({ error: "Access denied." });

      const status = REVISION_STATUSES.includes(req.body?.status) ? req.body.status : "Resolved";
      const note = cleanStr(req.body?.resolutionNote);
      const resolvedAt = status === "Resolved" || status === "Closed" ? new Date() : null;
      const { rows } = await db.query(
        `UPDATE work_revisions SET status = $1, resolution_note = COALESCE(NULLIF($2,''), resolution_note), resolved_at = $3
         WHERE id = $4 AND work_id = $5 RETURNING *`,
        [status, note, resolvedAt, req.params.revId, req.params.id]
      );
      if (!rows[0]) return res.status(404).json({ error: "Revision record malyu nahi." });
      await recordWorkActivity(db, req.params.id, req.user, "revision_updated", `${req.user.name} marked Revision #${rows[0].revision_number} as ${status}`);
      res.json(rows[0]);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Approvals (Role Gated) ------------------------ */
  app.post("/api/work-engine/items/:id/approvals", async (req, res) => {
    try {
      if (!userCanManageAllWork(req.user)) {
        return res.status(403).json({ error: "Work approve/reject karva mate authorized Manager ke Owner joie." });
      }
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });
      const scopeKeys = await allowedClientKeys(req.user);
      if (!(await canAccessWorkRow(db, req.user, current, scopeKeys))) return res.status(404).json({ error: "Not found." });

      const b = req.body || {};
      const stage = APPROVAL_STAGES.includes(b.stage) ? b.stage : "Internal Review";
      const decision = APPROVAL_DECISIONS.includes(b.decision) ? b.decision : "Approved";
      const comments = cleanStr(b.comments);

      const aprId = makeWorkId("APR");
      const { rows } = await db.query(
        `INSERT INTO work_approvals (id, work_id, stage, decision, comments, reviewer_id, reviewer_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [aprId, current.id, stage, decision, comments, req.user.id, req.user.name]
      );

      let nextStage = current.status;
      if (decision === "Approved" && stage === "Internal Review") nextStage = "Client Review";
      else if (decision === "Approved" && stage === "Client Review") nextStage = "Approved";
      else if (decision === "Revision Requested" || decision === "Rejected") nextStage = "Revision";

      await db.query("UPDATE work_items SET status = $1, review_date = COALESCE(review_date, $2), progress = $3, updated_at = now() WHERE id = $4",
        [nextStage, istToday(), stageProgress(nextStage), current.id]);

      await recordWorkActivity(db, current.id, req.user, "approval_decision",
        `${req.user.name} (${stage}): ${decision}${comments ? " — " + comments.slice(0, 80) : ""}`);

      res.status(201).json({ approval: rows[0], nextStage });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Package Deliverables & Auto Generation -------- */
  app.get("/api/work-engine/deliverables", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const isManager = userCanManageAllWork(req.user);
      const { rows } = await db.query(
        `SELECT d.*, w.status AS work_status, w.priority AS work_priority
         FROM work_deliverables d
         LEFT JOIN work_items w ON w.id = d.work_item_id
         WHERE ($1::boolean OR d.assigned_to = $2 OR EXISTS (SELECT 1 FROM work_assignments a WHERE a.work_id = d.work_item_id AND a.user_id = $2))
         ORDER BY d.package_id, d.deliverable_kind, d.slot_index`,
        [isManager, req.user.id]
      );
      let list = rows.filter((r) => scopeKeys === null || !r.client_key || scopeKeys.has(String(r.client_key)));
      if (req.query.packageId) list = list.filter((r) => r.package_id === req.query.packageId);
      if (req.query.client) list = list.filter((r) => [r.client_key, r.client_id, r.client_name].includes(req.query.client));
      if (req.query.status && req.query.status !== "all") list = list.filter((r) => r.status === req.query.status);
      res.json(list);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Packages Dashboard & Renewal ------------------ */
  app.get("/api/work-engine/packages/dashboard", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const includeMoney = canMoney(req.user);
      const data = await loadData();
      const today = istToday();
      const weekAhead = (() => {
        const d = new Date(today + "T00:00:00Z");
        d.setUTCDate(d.getUTCDate() + 10);
        return d.toISOString().slice(0, 10);
      })();

      const packages = (data.packages || [])
        .filter((p) => scopeKeys === null || [p.clientId, p.clientMobile, p.clientName].filter(Boolean).some((k) => scopeKeys.has(String(k))))
        .map((p) => (enrichPackage ? enrichPackage(p) : p));

      const { rows: dlvRows } = await db.query("SELECT * FROM work_deliverables ORDER BY package_id, deliverable_kind, slot_index");
      const dlvByPkg = new Map();
      for (const d of dlvRows) {
        if (!dlvByPkg.has(d.package_id)) dlvByPkg.set(d.package_id, []);
        dlvByPkg.get(d.package_id).push(d);
      }

      const enrichItem = (p) => {
        const list = dlvByPkg.get(p.id) || [];
        const delivered = list.filter((d) => d.status === "Delivered").length;
        const out = {
          ...p,
          packageCategory: p.type === "Management" ? "social" : "post",
          deliverableTotal: list.length || (p.progress?.total ?? 0),
          deliverableDone: list.length ? delivered : (p.progress?.done ?? 0),
          expiringSoon: p.status === "Active" && !!p.endDate && p.endDate <= weekAhead
        };
        if (!includeMoney) {
          delete out.totalAmount; delete out.paidAmount; delete out.pendingAmount; delete out.paymentHistory; delete out.paymentStatus;
          delete out.clientAdBudget; delete out.agencyAdFee;
        }
        return out;
      };

      const postPackages = packages.filter((p) => p.type !== "Management").map(enrichItem);
      const socialPackages = packages.filter((p) => p.type === "Management").map(enrichItem);
      const allEnriched = [...postPackages, ...socialPackages];
      const activeAll = allEnriched.filter((p) => p.status === "Active");
      const expiringSoon = activeAll
        .filter((p) => p.endDate && p.endDate <= weekAhead)
        .sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)));

      const totalDeliverables = allEnriched.reduce((s, p) => s + (p.deliverableTotal || 0), 0);
      const deliveredCount = allEnriched.reduce((s, p) => s + (p.deliverableDone || 0), 0);

      res.json({
        summary: {
          totalPackages: allEnriched.length,
          totalActive: activeAll.length,
          postActive: postPackages.filter((p) => p.status === "Active").length,
          socialActive: socialPackages.filter((p) => p.status === "Active").length,
          renewalsDueSoon: expiringSoon.length,
          totalDeliverables,
          deliveredCount,
          overallPct: totalDeliverables ? Math.round((deliveredCount / totalDeliverables) * 100) : 0
        },
        postPackages,
        socialPackages,
        expiringSoon
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/work-engine/packages/:id/renew", async (req, res) => {
    try {
      if (!userCanManageAllWork(req.user) && !(await userCan(req.user, "payments", "create"))) {
        return res.status(403).json({ error: "Package renew karva permission nathi." });
      }
      const data = await loadData();
      const idx = (data.packages || []).findIndex((p) => p.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: "Package malyu nahi." });
      const oldPkg = data.packages[idx];
      const baseStart = validDateStr(oldPkg.endDate)
        ? (() => {
            const d = new Date(oldPkg.endDate + "T00:00:00Z");
            d.setUTCDate(d.getUTCDate() + 1);
            return d.toISOString().slice(0, 10);
          })()
        : istToday();
      const addMonths = oldPkg.billingCycle === "Quarterly" ? 3 : 1;
      const startDt = new Date(baseStart + "T00:00:00Z");
      startDt.setUTCMonth(startDt.getUTCMonth() + addMonths);
      startDt.setUTCDate(startDt.getUTCDate() - 1);
      const nextEnd = startDt.toISOString().slice(0, 10);

      const cleanInput = {
        ...oldPkg,
        status: "Active",
        startDate: validDateStr(req.body?.startDate) || baseStart,
        endDate: validDateStr(req.body?.endDate) || nextEnd,
        paymentHistory: [],
        works: [],
        uploads: [],
        ads: [],
        posts: oldPkg.posts ? { total: Number(oldPkg.posts.total) || 0, done: 0, legacyDone: 0, cycle: oldPkg.posts.cycle || "Month" } : undefined,
        reels: oldPkg.reels ? { total: Number(oldPkg.reels.total) || 0, done: 0, legacyDone: 0, cycle: oldPkg.reels.cycle || "Month" } : undefined,
        stories: oldPkg.stories ? { total: Number(oldPkg.stories.total) || 0, done: 0, legacyDone: 0, cycle: oldPkg.stories.cycle || "Month" } : undefined,
        festivalPosts: oldPkg.festivalPosts ? { total: Number(oldPkg.festivalPosts.total) || 0, done: 0, legacyDone: 0, cycle: oldPkg.festivalPosts.cycle || "Month" } : undefined
      };
      const renewed = normalizePackage(cleanInput, {});
      renewed.id = nextId(data.packages, "PKG");
      renewed.createdAt = new Date().toISOString();
      if (oldPkg.status === "Active") {
        data.packages[idx] = { ...oldPkg, status: "Completed" };
      }
      data.packages.push(renewed);
      syncMirroredPayment(data, renewed, "package");
      await saveData(data);

      let gen = { createdDeliverables: 0, totalDeliverables: 0 };
      if (renewed.autoGenerateDeliverables !== false) {
        gen = await generateDeliverablesForPackage(dbq(), renewed, req.user, true);
      }
      await logActivity(dbq(), req.user, "package_renewed", "package", renewed.id, `${req.user.name} renewed package "${renewed.name}" for ${renewed.clientName}`);
      res.status(201).json({ package: enrichPackage ? enrichPackage(renewed) : renewed, deliverables: gen });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/work-engine/packages/:id/generate-deliverables", async (req, res) => {
    try {
      if (!userCanManageAllWork(req.user) && !(await userCan(req.user, "work", "create"))) {
        return res.status(403).json({ error: "Deliverables generate karva permission nathi." });
      }
      const data = await loadData();
      const pkg = (data.packages || []).find((p) => p.id === req.params.id);
      if (!pkg) return res.status(404).json({ error: "Package malyu nahi." });
      const result = await generateDeliverablesForPackage(dbq(), pkg, req.user, true);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put("/api/work-engine/deliverables/:id", async (req, res) => {
    try {
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_deliverables WHERE id = $1", [req.params.id]);
      const dlv = found[0];
      if (!dlv) return res.status(404).json({ error: "Deliverable malyu nahi." });

      const b = req.body || {};
      const status = WORK_WORKFLOW_STAGES.includes(b.status) ? b.status : dlv.status;
      const title = b.title === undefined ? dlv.title : cleanStr(b.title, dlv.title);
      const dueDate = b.dueDate === undefined ? dlv.due_date : validDateStr(b.dueDate);
      const deliveredDate = status === "Delivered" ? (dlv.delivered_date || istToday()) : dlv.delivered_date;

      let assignedTo = dlv.assigned_to;
      let assignedName = dlv.assigned_to_name;
      if (b.assignedTo !== undefined) {
        if (!b.assignedTo) {
          assignedTo = null;
          assignedName = "";
        } else {
          const m = await db.query("SELECT id, name FROM users WHERE id = $1", [Number(b.assignedTo) || 0]);
          if (m.rows[0]) {
            assignedTo = m.rows[0].id;
            assignedName = m.rows[0].name;
          }
        }
      }

      const { rows } = await db.query(
        `UPDATE work_deliverables SET title = $1, status = $2, assigned_to = $3, assigned_to_name = $4, due_date = $5, delivered_date = $6, updated_at = now()
         WHERE id = $7 RETURNING *`,
        [title, status, assignedTo, assignedName, dueDate, deliveredDate, dlv.id]
      );

      if (dlv.work_item_id) {
        await db.query(
          "UPDATE work_items SET title = $1, status = $2, due_date = $3, delivered_date = $4, progress = $5, updated_at = now() WHERE id = $6",
          [title, status, dueDate, deliveredDate, stageProgress(status), dlv.work_item_id]
        );
        if (assignedTo) {
          await replaceWorkAssignments(db, dlv.work_item_id, [assignedTo], {}, req.user.id);
        }
        await recordWorkActivity(db, dlv.work_item_id, req.user, "deliverable_updated", `${req.user.name} updated deliverable "${title}" → ${status}`);
      }
      res.json(rows[0]);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Work Payment Entries -------------------------- */
  app.post("/api/work-engine/items/:id/payments", async (req, res) => {
    try {
      if (!canMoney(req.user) || !(await userCan(req.user, "payments", "create"))) {
        return res.status(403).json({ error: "Payment add karva Payments permission joie." });
      }
      const db = dbq();
      const { rows: found } = await db.query("SELECT * FROM work_items WHERE id = $1", [req.params.id]);
      const current = found[0];
      if (!current) return res.status(404).json({ error: "Work record malyu nahi." });

      const data = await loadData();
      if (current.one_time_job_id) {
        const idx = (data.oneTimeJobs || []).findIndex((j) => j.id === current.one_time_job_id);
        if (idx === -1) return res.status(404).json({ error: "Linked one-time job not found." });
        const entry = normalizePaymentHistoryEntry({ ...req.body, addedBy: req.user.name }, {});
        const job = data.oneTimeJobs[idx];
        job.paymentHistory = [...(job.paymentHistory || []), entry];
        data.oneTimeJobs[idx] = normalizeOneTimeJob(job, job);
        if (Number(data.oneTimeJobs[idx].totalAmount || 0) > 0 || (data.oneTimeJobs[idx].paymentHistory || []).length > 0) {
          syncMirroredPayment(data, data.oneTimeJobs[idx], "one-time-job");
        }
        await saveData(data);
        await db.query("UPDATE work_items SET paid_amount = $1, payment_status = $2, updated_at = now() WHERE id = $3",
          [data.oneTimeJobs[idx].paidAmount, data.oneTimeJobs[idx].paymentStatus, current.id]);
        await recordWorkActivity(db, current.id, req.user, "payment_added", `${req.user.name} recorded payment of ₹${entry.amount}`);
        return res.json(data.oneTimeJobs[idx]);
      }
      return res.status(400).json({ error: "Package payment Package view mathi update karo." });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ---------------------- Work Reports ---------------------------------- */
  app.get("/api/work-engine/reports", async (req, res) => {
    try {
      const db = dbq();
      const scopeKeys = await allowedClientKeys(req.user);
      const visibleRows = await getVisibleWorkRows(db, req.user, scopeKeys);
      let list = await hydrateWorkRows(db, visibleRows, canMoney(req.user));

      const from = validDateStr(req.query.from);
      const to = validDateStr(req.query.to);
      if (from) list = list.filter((w) => (w.startDate || w.createdAt.slice(0, 10)) >= from);
      if (to) list = list.filter((w) => (w.startDate || w.createdAt.slice(0, 10)) <= to);

      const groupCount = (arr, keyFn) => {
        const map = new Map();
        for (const item of arr) {
          const k = keyFn(item) || "Unassigned / None";
          if (!map.has(k)) map.set(k, { label: k, total: 0, delivered: 0, overdue: 0, active: 0 });
          const rec = map.get(k);
          rec.total++;
          if (item.status === "Delivered") rec.delivered++;
          else rec.active++;
          if (item.overdue) rec.overdue++;
        }
        return [...map.values()].sort((a, b) => b.total - a.total);
      };

      const byCategory = groupCount(list, (w) => w.category === "package" ? "Package Work" : w.category === "single" ? "Single / One-Time Work" : "Internal / Agency Work");
      const byStatus = WORK_WORKFLOW_STAGES.map((st) => {
        const items = list.filter((w) => w.status === st);
        return { label: st, total: items.length, overdue: items.filter((w) => w.overdue).length };
      });
      const byClient = groupCount(list.filter((w) => w.clientName), (w) => w.clientName);

      // By team member (assignments expanded)
      const memberMap = new Map();
      for (const w of list) {
        if (!w.assignments.length) {
          const k = "Unassigned";
          if (!memberMap.has(k)) memberMap.set(k, { label: k, total: 0, delivered: 0, active: 0, overdue: 0 });
          const rec = memberMap.get(k);
          rec.total++;
          if (w.status === "Delivered") rec.delivered++; else rec.active++;
          if (w.overdue) rec.overdue++;
          continue;
        }
        for (const a of w.assignments) {
          const k = a.userName || "Member";
          if (!memberMap.has(k)) memberMap.set(k, { label: k, total: 0, delivered: 0, active: 0, overdue: 0 });
          const rec = memberMap.get(k);
          rec.total++;
          if (w.status === "Delivered") rec.delivered++; else rec.active++;
          if (w.overdue) rec.overdue++;
        }
      }
      const byMember = [...memberMap.values()].sort((a, b) => b.total - a.total);
      const monthlyVolume = groupCount(list, (w) => (w.startDate || w.createdAt || "").slice(0, 7)).sort((a, b) => b.label.localeCompare(a.label));
      const deliveredWork = list.filter((w) => w.status === "Delivered").slice(0, 50);
      const overdueWork = list.filter((w) => w.overdue).slice(0, 50);

      res.json({
        total: list.length,
        deliveredCount: list.filter((w) => w.status === "Delivered").length,
        overdueCount: list.filter((w) => w.overdue).length,
        byCategory,
        byStatus,
        byClient,
        byMember,
        monthlyVolume,
        deliveredWork,
        overdueWork
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { mountWorkRoutes };
