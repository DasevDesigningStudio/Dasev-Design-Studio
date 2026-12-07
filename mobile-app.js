/* ============================================================================
   AgencyOS Mobile App UI Module (<= 768px & Android APK)
   Uses AgencyOSMobileBridge + live API endpoints cleanly without touching Desktop.
   ============================================================================ */
(() => {
  "use strict";

  const bridge = () => window.AgencyOSMobileBridge || {};
  const $ = (s) => document.querySelector(s);
  const esc = (v) => (bridge().escapeHtml ? bridge().escapeHtml(v) : String(v ?? "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])));
  const fmtMoney = (n) => (bridge().fmtMoney ? bridge().fmtMoney(n) : "₹" + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const fmtDate = (d) => (bridge().fmtDate ? bridge().fmtDate(d) : String(d || "—").slice(0, 10));
  const initials = (n) => (bridge().initials ? bridge().initials(n) : String(n || "?").slice(0, 2).toUpperCase());
  const isMobile = () => window.matchMedia("(max-width: 768px)").matches;

  const mob = {
    view: "dashboard",
    arg: "",
    projFilter: "all",
    projSearch: "",
    clientSearch: "",
    taskFilter: "mine",
    revFilter: "pending",
    workDash: null,
    workItems: null,
    activeProject: null,
    incomeChart: null,
    bound: false
  };

  function getGreeting(name) {
    const h = new Date().getHours();
    const part = h < 12 ? "Good Morning" : h < 17 ? "Good Afternoon" : "Good Evening";
    const first = String(name || "User").trim().split(/\s+/)[0] || "User";
    return `${part}, ${first}! 👋`;
  }

  function todayPretty() {
    return new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric", weekday: "long" });
  }

  function stageTone(st = "") {
    const s = String(st).toLowerCase();
    if (s.includes("deliver") || s.includes("approv") || s.includes("complet")) return "is-done";
    if (s.includes("review")) return "is-review";
    if (s.includes("revision") || s.includes("overdue")) return "is-danger";
    if (s.includes("pending") || s.includes("brief")) return "is-warn";
    return "";
  }

  function priTone(p = "") {
    const s = String(p).toLowerCase();
    if (s === "urgent" || s === "high") return "high";
    if (s === "low") return "low";
    return "medium";
  }

  function ensureHost(viewId, hostId) {
    const viewEl = document.getElementById(viewId);
    if (!viewEl) return null;
    viewEl.classList.add("mob-has-ui");
    let host = document.getElementById(hostId);
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.className = "mob-native-screen";
      viewEl.prepend(host);
    }
    return host;
  }

  function updateChrome(view) {
    const b = bridge();
    const titles = {
      dashboard: "Dashboard",
      clients: "Clients",
      work: "Projects",
      tasks: "Tasks",
      "mob-project": "Project Details",
      "mob-revisions": "Revisions",
      "mob-assets": "Assets",
      "mob-more": "More",
      "my-finance": "My Finance",
      payments: "Payments",
      expenses: "Expenses",
      packages: "Packages",
      calendar: "Calendar",
      leads: "Leads",
      reports: "Reports",
      settings: "Settings",
      backup: "Backup"
    };
    const isSub = !["dashboard", "clients", "work", "tasks", "mob-more"].includes(view);
    const leftBtn = $("#mobTopLeftBtn");
    if (leftBtn) {
      leftBtn.innerHTML = isSub ? `<i class="fa-solid fa-chevron-left"></i>` : `<i class="fa-solid fa-bars"></i>`;
      leftBtn.dataset.mode = isSub ? "back" : "menu";
    }
    const titleEl = $("#mobTopTitle");
    if (titleEl) titleEl.textContent = titles[view] || "AgencyOS";

    const fab = $("#mobTopAddBtn");
    if (fab) {
      const showFab = ["dashboard", "clients", "work", "tasks", "my-finance", "payments", "expenses"].includes(view);
      fab.hidden = !showFab;
      fab.dataset.target = view;
    }

    const notifBtn = $("#mobTopNotifBtn");
    if (notifBtn) notifBtn.hidden = view !== "dashboard";
    const deskDot = $("#notifDot");
    const mobDot = $("#mobNotifDot");
    if (mobDot && deskDot) mobDot.hidden = deskDot.hidden;

    const navMap = view === "mob-project" || view === "mob-revisions" ? "work" : (["mob-more", "mob-assets", "my-finance", "payments", "expenses", "settings", "reports", "calendar", "leads", "backup"].includes(view) ? "mob-more" : view);
    document.querySelectorAll("#mobBottomNav .mob-bnav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mobNav === navMap);
    });
    if (b.getState?.()?.me) {
      document.querySelectorAll("#mobBottomNav [data-mob-nav]").forEach((btn) => {
        const v = btn.dataset.mobNav;
        if (v === "dashboard" || v === "clients" || v === "work" || v === "tasks") {
          btn.style.display = b.can?.(v) ? "" : "none";
        }
      });
    }
  }

  async function ensureWorkData(force = false) {
    if (!force && mob.workItems && mob.workDash) return;
    if (!bridge().can?.("work")) {
      mob.workItems = [];
      mob.workDash = { summary: {} };
      return;
    }
    const [dash, items] = await Promise.all([
      bridge().api("/api/work-engine/dashboard").catch(() => ({ summary: {} })),
      bridge().api("/api/work-engine/items").catch(() => [])
    ]);
    mob.workDash = dash || { summary: {} };
    mob.workItems = Array.isArray(items) ? items : [];
  }

  /* =========================================================================
     MOBILE DASHBOARD (AgencyOS Payment Dashboard + Work Overview)
     ========================================================================= */
  async function renderMobDashboard() {
    const host = ensureHost("view-dashboard", "mobDashScreen");
    if (!host) return;
    const st = bridge().getState?.() || {};
    const me = st.me || {};
    const d = st.dashboard || {};
    const tasks = bridge().getTasks?.() || [];
    await ensureWorkData(false);
    const items = mob.workItems || [];
    const sum = mob.workDash?.summary || {};

    const todayStr = new Date().toISOString().slice(0, 10);
    const thisMonth = todayStr.slice(0, 7);
    const expenses = Array.isArray(st.expenses) ? st.expenses : [];
    const monthlyExpenses = expenses
      .filter((e) => String(e.date || "").slice(0, 7) === thisMonth)
      .reduce((n, e) => n + (Number(e.amount) || 0), 0);
    const spentToday = expenses
      .filter((e) => e.date === todayStr)
      .reduce((n, e) => n + (Number(e.amount) || 0), 0);
    const curVal = Number(d.monthlyBusiness || 0);
    const monthlyProfit = curVal - monthlyExpenses;

    const deskSel = document.getElementById("dashboardMonthFilter");
    const monthOpts = deskSel && deskSel.options.length
      ? Array.from(deskSel.options).map((o) => `<option value="${esc(o.value)}"${o.value === deskSel.value ? " selected" : ""}>${esc(o.textContent)}</option>`).join("")
      : `<option value="${esc(thisMonth)}">This Month</option>`;

    const counts = d.statusCounts || { Paid: 0, Partial: 0, Pending: 0 };
    const progPct = Math.max(0, Math.min(100, Number(d.paymentProgress || 0)));
    const recentList = Array.isArray(d.recentPayments) ? d.recentPayments.slice(0, 5) : [];
    const upcomingList = Array.isArray(d.upcomingDue) ? d.upcomingDue.slice(0, 5) : [];

    const activeProjects = items.filter((w) => w.status !== "Delivered").length;
    const todayTasks = tasks.filter((t) => t.status !== "Completed" && (!t.dueDate || String(t.dueDate).slice(0, 10) <= todayStr)).length || tasks.filter((t) => t.status !== "Completed").length;
    const revCount = items.reduce((n, w) => n + (w.revisions || []).filter((r) => r.status !== "Resolved").length, 0) || sum.revision || 0;

    const cCreated = items.filter((w) => ["Brief Received", "Assigned"].includes(w.status)).length;
    const cDesign = items.filter((w) => w.status === "Designing / Editing").length;
    const cReview = items.filter((w) => ["Internal Review", "Client Review", "Revision"].includes(w.status)).length;
    const cPending = items.filter((w) => w.paymentStatus === "Pending" || w.paymentStatus === "Partial").length;
    const cDone = items.filter((w) => ["Approved", "Delivered"].includes(w.status)).length;

    const trend = Array.isArray(d.monthlyChart) ? d.monthlyChart : [];
    const lastVal = trend.length >= 2 ? Number(trend[trend.length - 2]?.received || 0) : 0;
    const deltaPct = lastVal > 0 ? Math.round(((curVal - lastVal) / lastVal) * 100) : 0;

    host.innerHTML = `
      <div class="mob-greet">
        <h2>${esc(getGreeting(me.name))}</h2>
        <p>${esc(todayPretty())}</p>
      </div>

      <div class="mob-dash-actions">
        <select id="mobDashMonthSelect" class="mob-month-select" aria-label="Filter dashboard month">${monthOpts}</select>
        ${bridge().canAction?.("payments", "create") ? `<button type="button" class="mob-add-pay-btn" data-mob-action="add-payment"><i class="fa-solid fa-plus"></i> Add Payment</button>` : ""}
      </div>

      <div class="mob-sec-head">
        <h3>Payment Overview</h3>
        <button type="button" class="mob-sec-link" data-mob-nav="payments">All Payments ›</button>
      </div>

      <div class="mob-kpi-2x2">
        <div class="mob-kpi-box" data-mob-nav="payments">
          <div class="mob-kpi-top">
            <span class="mob-kpi-lbl">Total Business</span>
            <span class="mob-kpi-ico teal"><i class="fa-solid fa-sack-dollar"></i></span>
          </div>
          <span class="mob-kpi-val">${fmtMoney(d.totalBusiness || 0)}</span>
        </div>
        <div class="mob-kpi-box" data-mob-nav="payments">
          <div class="mob-kpi-top">
            <span class="mob-kpi-lbl">Received</span>
            <span class="mob-kpi-ico green"><i class="fa-solid fa-circle-check"></i></span>
          </div>
          <span class="mob-kpi-val">${fmtMoney(d.received || 0)}</span>
        </div>
        <div class="mob-kpi-box" data-mob-nav="payments">
          <div class="mob-kpi-top">
            <span class="mob-kpi-lbl">Pending Payments</span>
            <span class="mob-kpi-ico amber"><i class="fa-solid fa-hourglass-half"></i></span>
          </div>
          <span class="mob-kpi-val">${fmtMoney(d.pending || 0)}</span>
        </div>
        <div class="mob-kpi-box" data-mob-nav="clients">
          <div class="mob-kpi-top">
            <span class="mob-kpi-lbl">Total Clients</span>
            <span class="mob-kpi-ico teal"><i class="fa-solid fa-users"></i></span>
          </div>
          <span class="mob-kpi-val">${Number(d.totalClients || 0)}</span>
        </div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>This Month Summary</h3>
          <button type="button" class="mob-sec-link" data-mob-nav="my-finance">My Finance ›</button>
        </div>
        <div class="mob-snap-3">
          <div class="mob-snap-cell" data-mob-nav="payments">
            <span>Income</span>
            <b class="is-teal">${fmtMoney(curVal)}</b>
          </div>
          <div class="mob-snap-cell" data-mob-nav="expenses">
            <span>Expenses</span>
            <b class="is-danger">${fmtMoney(monthlyExpenses)}</b>
          </div>
          <div class="mob-snap-cell" data-mob-nav="reports">
            <span>Net Profit</span>
            <b class="${monthlyProfit >= 0 ? "is-success" : "is-danger"}">${fmtMoney(monthlyProfit)}</b>
          </div>
        </div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>Today's Snapshot</h3>
          <span style="font-size:12px;font-weight:700;color:var(--accent)">${progPct}% Collected</span>
        </div>
        <div class="mob-snap-3">
          <div class="mob-snap-cell">
            <span>Collected Today</span>
            <b class="is-success">${fmtMoney(d.todaysCollection || 0)}</b>
          </div>
          <div class="mob-snap-cell">
            <span>Pending Today</span>
            <b class="is-warn">${fmtMoney(d.todaysPending || 0)}</b>
          </div>
          <div class="mob-snap-cell">
            <span>Spent Today</span>
            <b class="is-danger">${fmtMoney(spentToday)}</b>
          </div>
        </div>
        <div class="mob-prog-bar" style="margin-top:12px"><span style="width:${progPct}%"></span></div>
        <div class="mob-split-pills">
          <span class="mob-split-tag is-done">Paid · ${Number(counts.Paid || 0)}</span>
          <span class="mob-split-tag is-warn">Partial · ${Number(counts.Partial || 0)}</span>
          <span class="mob-split-tag is-danger">Pending · ${Number(counts.Pending || 0)}</span>
        </div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>Monthly Income Trend</h3>
          <button type="button" class="mob-sec-link" data-mob-nav="payments">Payments ›</button>
        </div>
        <div class="mob-income-top">
          <div>
            <div class="mob-income-amt">${fmtMoney(curVal)}</div>
            <div class="mob-income-delta">${deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs last month</div>
          </div>
          <span class="muted">Received: ${fmtMoney(d.received || 0)}</span>
        </div>
        <div class="mob-income-chart"><canvas id="mobDashIncomeChart"></canvas></div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>Upcoming Due Payments</h3>
          <button type="button" class="mob-sec-link" data-mob-nav="payments">View All ›</button>
        </div>
        <div class="mob-pay-list">
          ${upcomingList.length ? upcomingList.map((p) => `
            <div class="mob-pay-row" data-mob-nav="payments">
              <div class="mob-item-body">
                <div class="mob-item-title">${esc(p.clientName)}</div>
                <div class="mob-item-sub">Due ${esc(fmtDate(p.dueDate))}</div>
              </div>
              <b style="color:var(--warning);font-size:13.5px;white-space:nowrap">${fmtMoney(p.pendingAmount)}</b>
            </div>
          `).join("") : `<div style="font-size:12.5px;color:var(--text-muted);padding:8px 0">No upcoming due payments.</div>`}
        </div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>Recent Payments</h3>
          <button type="button" class="mob-sec-link" data-mob-nav="payments">View All ›</button>
        </div>
        <div class="mob-pay-list">
          ${recentList.length ? recentList.map((p) => {
            const tone = p.status === "Paid" ? "is-done" : (p.status === "Partial" ? "is-warn" : "is-danger");
            return `
            <div class="mob-pay-row" data-mob-nav="payments">
              <div class="mob-item-body">
                <div class="mob-item-title">${esc(p.clientName)}</div>
                <div class="mob-item-sub">${esc(p.category || "Payment")} · ${esc(fmtDate(p.date))}</div>
              </div>
              <div style="text-align:right;flex-shrink:0">
                <div style="font-weight:700;font-size:13.5px">${fmtMoney(p.totalAmount)}</div>
                <span class="mob-stage-pill ${tone}" style="display:inline-block;margin-top:3px;font-size:10px;padding:2px 8px">${esc(p.status)}</span>
              </div>
            </div>`;
          }).join("") : `<div style="font-size:12.5px;color:var(--text-muted);padding:8px 0">No recent payments yet.</div>`}
        </div>
      </div>

      <div class="mob-card">
        <div class="mob-sec-head">
          <h3>Agency Work Overview</h3>
          <button type="button" class="mob-sec-link" data-mob-nav="work">Projects ›</button>
        </div>
        <div class="mob-snap-3" style="margin-bottom:12px">
          <div class="mob-snap-cell" data-mob-nav="work">
            <span>Active Projects</span>
            <b>${activeProjects}</b>
          </div>
          <div class="mob-snap-cell" data-mob-nav="tasks">
            <span>Today's Tasks</span>
            <b>${todayTasks}</b>
          </div>
          <div class="mob-snap-cell" data-mob-nav="mob-revisions">
            <span>Revisions</span>
            <b class="is-warn">${revCount}</b>
          </div>
        </div>
        <div class="mob-timeline-row">
          <div class="mob-tstep"><div class="mob-tnum c1">${cCreated}</div><span>Created</span></div>
          <div class="mob-tstep"><div class="mob-tnum c2">${cDesign}</div><span>Designing</span></div>
          <div class="mob-tstep"><div class="mob-tnum c3">${cReview}</div><span>Review</span></div>
          <div class="mob-tstep"><div class="mob-tnum c4">${cPending}</div><span>Pending</span></div>
          <div class="mob-tstep"><div class="mob-tnum c5">${cDone}</div><span>Completed</span></div>
        </div>
      </div>
    `;

    drawMobIncomeChart(trend);
  }

  function drawMobIncomeChart(trend) {
    if (mob.incomeChart) { mob.incomeChart.destroy(); mob.incomeChart = null; }
    const ctx = document.getElementById("mobDashIncomeChart");
    if (!ctx || typeof window.Chart === "undefined") return;
    const isDark = document.body.classList.contains("dark-mode");
    const labels = trend.length ? trend.map((x) => x.label) : ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const vals = trend.length ? trend.map((x) => Number(x.received || x.total || 0)) : [0, 0, 0, 0, 0, 0];
    mob.incomeChart = new window.Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [{
          data: vals,
          borderColor: "#17998c",
          backgroundColor: "rgba(23, 153, 140, 0.14)",
          fill: true,
          tension: 0.38,
          pointRadius: 3,
          pointBackgroundColor: "#12756c"
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: isDark ? "#8fa8a4" : "#6c8280", font: { size: 10 } } },
          y: { grid: { color: isDark ? "rgba(255,255,255,.06)" : "rgba(0,0,0,.05)" }, ticks: { color: isDark ? "#8fa8a4" : "#6c8280", font: { size: 10 } } }
        }
      }
    });
  }

  /* =========================================================================
     MOBILE CLIENTS
     ========================================================================= */
  function renderMobClients() {
    const host = ensureHost("view-clients", "mobClientsScreen");
    if (!host) return;
    const st = bridge().getState?.() || {};
    const map = new Map();
    (st.payments || []).forEach((p) => {
      const k = p.clientId || p.mobile || p.clientName;
      if (!k) return;
      if (!map.has(k)) {
        map.set(k, {
          key: k,
          clientId: p.clientId || "",
          clientName: p.businessName || p.clientName || "Client",
          contactName: p.clientName || "",
          mobile: p.mobile || "",
          projects: 0,
          due: 0
        });
      }
      const c = map.get(k);
      c.projects += 1;
      c.due += Number(p.pendingAmount) || 0;
    });
    const list = [...map.values()].filter((c) => {
      const q = mob.clientSearch.toLowerCase();
      return !q || `${c.clientName} ${c.contactName} ${c.mobile}`.toLowerCase().includes(q);
    });

    host.innerHTML = `
      <div class="mob-search-row">
        <div class="mob-search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="mobClientSearch" value="${esc(mob.clientSearch)}" placeholder="Search clients…" /></div>
      </div>
      <div class="mob-list-stack">
        ${!list.length ? `<div class="mob-card empty-state"><i class="fa-regular fa-address-book"></i><p>No clients found.</p></div>` : list.map((c) => `
          <div class="mob-item-card" data-mob-client="${esc(c.mobile || c.contactName)}">
            <div class="mob-avatar-sq">${esc(initials(c.clientName))}</div>
            <div class="mob-item-body">
              <div class="mob-item-title">${esc(c.clientName)}</div>
              <div class="mob-item-sub">${c.projects} Project(s) · ${fmtMoney(c.due)} Due</div>
            </div>
            <i class="fa-solid fa-ellipsis-vertical muted"></i>
          </div>`).join("")}
      </div>
    `;
  }

  /* =========================================================================
     MOBILE PROJECTS (WORK) & PROJECT DETAILS
     ========================================================================= */
  async function renderMobWork() {
    const viewEl = document.getElementById("view-work");
    if (mob.arg && !["all", "single", "package", "internal", "dashboard", "mine", "workload", "reports"].includes(mob.arg)) {
      viewEl?.classList.add("mob-showing-detail");
      return;
    }
    viewEl?.classList.remove("mob-showing-detail");
    const host = ensureHost("view-work", "mobWorkScreen");
    if (!host) return;
    await ensureWorkData(false);
    const items = (mob.workItems || []).filter((w) => {
      if (mob.projFilter === "active" && (w.status === "Delivered" || w.status === "Approved")) return false;
      if (mob.projFilter === "review" && !["Internal Review", "Client Review", "Revision"].includes(w.status)) return false;
      if (mob.projFilter === "completed" && !["Approved", "Delivered"].includes(w.status)) return false;
      const q = mob.projSearch.toLowerCase();
      return !q || `${w.title} ${w.clientName} ${w.workType} ${w.id}`.toLowerCase().includes(q);
    });

    const pill = (k, lbl) => `<button type="button" class="mob-pill ${mob.projFilter === k ? "active" : ""}" data-mob-proj-filter="${k}">${lbl}</button>`;

    host.innerHTML = `
      <div class="mob-search-row">
        <div class="mob-search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="mobProjSearch" value="${esc(mob.projSearch)}" placeholder="Search projects…" /></div>
      </div>
      <div class="mob-pills">
        ${pill("all", "All")}
        ${pill("active", "Active")}
        ${pill("review", "Review")}
        ${pill("completed", "Completed")}
      </div>
      <div class="mob-list-stack">
        ${!items.length ? `<div class="mob-card empty-state"><i class="fa-regular fa-folder-open"></i><p>No projects found.</p></div>` : items.map((w) => {
          const pct = Math.min(100, Math.max(0, Number(w.progress) || 0));
          return `
            <div class="mob-proj-card" data-mob-open-proj="${esc(w.id)}">
              <div class="mob-proj-top">
                <div class="mob-item-body">
                  <div class="mob-item-title">${esc(w.title)}</div>
                  <div class="mob-item-sub">${esc(w.clientName || w.projectGroup || "Internal Agency")}</div>
                </div>
                <span class="mob-stage-pill ${stageTone(w.status)}">${esc(w.status)}</span>
              </div>
              <div class="mob-prog-row">
                <div class="mob-prog-bar"><span style="width:${pct}%"></span></div>
                <span class="mob-prog-txt">${pct}%</span>
              </div>
              <div class="mob-proj-foot">
                <span><i class="fa-regular fa-calendar"></i> Deadline: ${fmtDate(w.dueDate)}</span>
                <span class="mob-pri-dot ${priTone(w.priority)}">${esc(w.priority || "Medium")}</span>
              </div>
            </div>`;
        }).join("")}
      </div>
    `;
  }

  async function renderMobProjectDetail(id) {
    const el = document.getElementById("view-mob-project");
    if (!el) return;
    el.innerHTML = `<div class="mob-card" style="text-align:center;padding:30px"><i class="fa-solid fa-spinner fa-spin"></i> Loading Project…</div>`;
    try {
      const detail = await bridge().api(`/api/work-engine/items/${encodeURIComponent(id)}`);
      const w = detail.work || {};
      const tasks = detail.tasks || [];
      const revs = detail.revisions || [];
      const files = detail.files || [];
      const pct = Math.min(100, Math.max(0, Number(w.progress) || 0));
      const stages = ["Brief Received", "Assigned", "Designing / Editing", "Internal Review", "Client Review", "Delivered"];
      const curIdx = stages.indexOf(w.status);

      el.innerHTML = `
        <div class="mob-native-screen" style="display:flex">
          <div class="mob-card">
            <div style="display:flex;align-items:center;gap:12px">
              <div class="mob-avatar-sq">${esc(initials(w.clientName || w.title))}</div>
              <div class="mob-item-body">
                <div class="mob-item-title">${esc(w.title)}</div>
                <div class="mob-item-sub">${esc(w.clientName || w.projectGroup || w.workType)}</div>
              </div>
            </div>
            <div class="mob-det-grid3">
              <div><span>Status</span><b style="color:var(--accent)">${esc(w.status)}</b></div>
              <div><span>Priority</span><b class="mob-pri-dot ${priTone(w.priority)}">${esc(w.priority || "Medium")}</b></div>
              <div><span>Deadline</span><b>${fmtDate(w.dueDate)}</b></div>
            </div>
          </div>

          <div class="mob-card">
            <div class="mob-sec-head"><h3>Work Progress</h3><button type="button" class="mob-sec-link" data-mob-desktop-work="${esc(w.id)}">Full Workspace ›</button></div>
            <div class="mob-prog-row" style="margin-top:10px">
              <div class="mob-prog-bar"><span style="width:${pct}%"></span></div>
              <span class="mob-prog-txt">${pct}%</span>
            </div>
            <div class="mob-quick-4" style="margin-top:14px">
              <div class="mob-qbox" data-mob-nav="tasks"><i class="fa-regular fa-square-check"></i><span>Tasks</span><b>${tasks.length}</b></div>
              <div class="mob-qbox" data-mob-nav="mob-revisions"><i class="fa-solid fa-pen-to-square"></i><span>Revisions</span><b>${revs.length}</b></div>
              <div class="mob-qbox" data-mob-nav="mob-assets"><i class="fa-regular fa-folder"></i><span>Assets</span><b>${files.length}</b></div>
              <div class="mob-qbox" data-mob-nav="my-finance"><i class="fa-solid fa-indian-rupee-sign"></i><span>Finance</span><b>${fmtMoney(w.amount || 0)}</b></div>
            </div>
          </div>

          <div class="mob-card">
            <div class="mob-sec-head"><h3>Project Timeline</h3></div>
            <div class="mob-vtimeline">
              ${stages.map((st, idx) => `
                <div class="mob-vt-row">
                  <span class="mob-vt-dot ${idx < curIdx ? "done" : idx === curIdx ? "cur" : ""}"></span>
                  <span style="${idx === curIdx ? "font-weight:700" : "color:var(--text-muted)"}">${esc(st)}</span>
                </div>`).join("")}
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      el.innerHTML = `<div class="mob-card"><p style="color:var(--danger)">${esc(err.message)}</p></div>`;
    }
  }

  /* =========================================================================
     MOBILE TASKS, REVISIONS, ASSETS & MORE
     ========================================================================= */
  function renderMobTasks() {
    const host = ensureHost("view-tasks", "mobTasksScreen");
    if (!host) return;
    const meId = String(bridge().getState?.()?.me?.id || "");
    const all = bridge().getTasks?.() || [];
    const list = all.filter((t) => {
      if (mob.taskFilter === "mine") return String(t.assignedTo) === meId && t.status !== "Completed";
      if (mob.taskFilter === "completed") return t.status === "Completed";
      return true;
    });
    const pill = (k, lbl) => `<button type="button" class="mob-pill ${mob.taskFilter === k ? "active" : ""}" data-mob-task-filter="${k}">${lbl}</button>`;

    host.innerHTML = `
      <div class="mob-pills">
        ${pill("mine", "My Tasks")}
        ${pill("all", "All Tasks")}
        ${pill("completed", "Completed")}
      </div>
      <div class="mob-list-stack">
        ${!list.length ? `<div class="mob-card empty-state"><i class="fa-regular fa-square-check"></i><p>No tasks here.</p></div>` : list.map((t) => `
          <div class="mob-task-row">
            <button type="button" class="mob-task-chk ${t.status === "Completed" ? "checked" : ""}" data-mob-toggle-task="${esc(t.id)}">${t.status === "Completed" ? `<i class="fa-solid fa-check"></i>` : ""}</button>
            <div class="mob-item-body">
              <div class="mob-item-title" style="${t.status === "Completed" ? "text-decoration:line-through;opacity:.6" : ""}">${esc(t.title)}</div>
              <div class="mob-item-sub">${esc(t.workId || t.assignedToName || "Task")} · Due: ${fmtDate(t.dueDate)}</div>
            </div>
            <span class="mob-stage-pill ${stageTone(t.status)}">${esc(t.status)}</span>
          </div>`).join("")}
      </div>
    `;
  }

  async function renderMobRevisions() {
    const el = document.getElementById("view-mob-revisions");
    if (!el) return;
    await ensureWorkData(false);
    const revs = (mob.workItems || []).flatMap((w) => (w.revisions || []).map((r) => ({ ...r, workTitle: w.title, workId: w.id })));
    const list = revs.filter((r) => mob.revFilter === "all" || (mob.revFilter === "pending" ? r.status !== "Resolved" : r.status === "Resolved"));
    const pill = (k, lbl) => `<button type="button" class="mob-pill ${mob.revFilter === k ? "active" : ""}" data-mob-rev-filter="${k}">${lbl}</button>`;

    el.innerHTML = `
      <div class="mob-native-screen" style="display:flex">
        <div class="mob-pills">${pill("all", "All")}${pill("pending", "Pending")}${pill("resolved", "Resolved")}</div>
        <div class="mob-list-stack">
          ${!list.length ? `<div class="mob-card empty-state"><i class="fa-solid fa-check-double"></i><p>No revisions found.</p></div>` : list.map((r) => `
            <div class="mob-item-card" data-mob-open-proj="${esc(r.workId)}">
              <div class="mob-item-body">
                <div class="mob-item-title">${esc(r.description || `Revision #${r.revisionNumber || 1}`)}</div>
                <div class="mob-item-sub">${esc(r.workTitle)} · ${fmtDate(r.createdAt)}</div>
              </div>
              <span class="mob-stage-pill ${r.status === "Resolved" ? "is-done" : "is-danger"}">${esc(r.status || "Open")}</span>
            </div>`).join("")}
        </div>
      </div>
    `;
  }

  async function renderMobAssets() {
    const el = document.getElementById("view-mob-assets");
    if (!el) return;
    await ensureWorkData(false);
    const folders = new Map();
    (mob.workItems || []).forEach((w) => {
      const k = w.clientName || w.projectGroup || "Agency Brand Assets";
      if (!folders.has(k)) folders.set(k, { name: k, files: 0, workId: w.id, updated: w.startDate });
      const f = folders.get(k);
      f.files += (w.files || []).length + (w.canvaLink ? 1 : 0) + (w.driveLink ? 1 : 0);
    });
    const list = [...folders.values()];

    el.innerHTML = `
      <div class="mob-native-screen" style="display:flex">
        <div class="mob-list-stack">
          ${!list.length ? `<div class="mob-card empty-state"><i class="fa-regular fa-folder"></i><p>No client assets linked yet.</p></div>` : list.map((f) => `
            <div class="mob-item-card" data-mob-desktop-work="${esc(f.workId)}">
              <div class="mob-asset-ico"><i class="fa-solid fa-folder"></i></div>
              <div class="mob-item-body">
                <div class="mob-item-title">${esc(f.name)}</div>
                <div class="mob-item-sub">${f.files} File(s) / Link(s) · Updated ${fmtDate(f.updated)}</div>
              </div>
              <i class="fa-solid fa-chevron-right muted"></i>
            </div>`).join("")}
        </div>
      </div>
    `;
  }

  function renderMobMore() {
    const el = document.getElementById("view-mob-more");
    if (!el) return;
    const isDark = document.body.classList.contains("dark-mode");
    const row = (view, icon, label) => `
      <button type="button" class="mob-more-item" data-mob-nav="${view}">
        <i class="lead ${icon}"></i><span>${esc(label)}</span><i class="chev fa-solid fa-chevron-right"></i>
      </button>`;
    el.innerHTML = `
      <div class="mob-native-screen" style="display:flex">
        <div class="mob-more-group">
          ${bridge().can?.("my_finance") ? row("my-finance", "fa-solid fa-vault", "My Finance") : ""}
          ${bridge().can?.("payments") ? row("payments", "fa-solid fa-money-check-dollar", "Payments Manager") : ""}
          ${bridge().can?.("expenses") ? row("expenses", "fa-solid fa-wallet", "Agency Expenses") : ""}
          ${bridge().can?.("clients") ? row("packages", "fa-solid fa-boxes-stacked", "Packages Hub") : ""}
          ${bridge().can?.("work") ? row("mob-revisions", "fa-solid fa-pen-to-square", "Revisions") : ""}
          ${bridge().can?.("work") ? row("mob-assets", "fa-regular fa-folder-open", "Client Assets") : ""}
          ${bridge().can?.("reports") ? row("reports", "fa-solid fa-chart-line", "Agency Reports") : ""}
          ${bridge().can?.("calendar") ? row("calendar", "fa-regular fa-calendar", "Agency Calendar") : ""}
          ${bridge().can?.("leads") ? row("leads", "fa-solid fa-user-plus", "Leads") : ""}
          ${bridge().can?.("settings") ? row("settings", "fa-solid fa-gear", "Settings & Team") : ""}
          ${bridge().can?.("backup") ? row("backup", "fa-solid fa-database", "Backup & Restore") : ""}
          <button type="button" class="mob-more-item" data-mob-action="dark-mode">
            <i class="lead fa-solid fa-moon"></i><span>${isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}</span><i class="chev fa-solid fa-chevron-right"></i>
          </button>
          <button type="button" class="mob-more-item" data-mob-action="logout" style="color:var(--danger)">
            <i class="lead fa-solid fa-right-from-bracket" style="color:var(--danger)"></i><span>Sign Out</span>
          </button>
        </div>
        <div class="mob-version-box">
          <i class="fa-solid fa-wave-square" style="color:var(--accent)"></i>
          <div><b>AgencyOS v1.0.0</b><div style="font-size:11px">© 2026 Dasev Design Studio</div></div>
        </div>
      </div>
    `;
  }

  /* =========================================================================
     ROUTER SYNC & EVENTS
     ========================================================================= */
  function bindEvents() {
    if (mob.bound) return;
    mob.bound = true;

    $("#mobBottomNav")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mob-nav]");
      if (!btn) return;
      navigateTo(btn.dataset.mobNav);
    });

    $("#mobTopLeftBtn")?.addEventListener("click", () => {
      if ($("#mobTopLeftBtn")?.dataset.mode === "back") window.history.back();
      else bridge().openSidebar?.();
    });

    $("#mobTopNotifBtn")?.addEventListener("click", () => bridge().openNotif?.());

    $("#mobTopAddBtn")?.addEventListener("click", () => {
      const t = $("#mobTopAddBtn")?.dataset.target;
      if (t === "dashboard" || t === "clients" || t === "payments") bridge().openPaymentModal?.();
      else if (t === "work") bridge().openAddWorkModal?.();
      else if (t === "tasks") bridge().taskOpenModal?.();
      else if (t === "expenses") $("#addExpenseBtn")?.click();
      else if (t === "my-finance") $("#mfQuickAddBtn")?.click();
    });

    document.getElementById("content")?.addEventListener("click", async (e) => {
      if (!isMobile()) return;
      const nav = e.target.closest("[data-mob-nav]");
      if (nav) { navigateTo(nav.dataset.mobNav); return; }

      const cli = e.target.closest("[data-mob-client]");
      if (cli) {
        const key = cli.dataset.mobClient;
        const st = bridge().getState?.() || {};
        const p = (st.payments || []).find((x) => (x.mobile || x.clientName) === key);
        if (p) bridge().openClientDrawer?.({ clientName: p.clientName, mobile: p.mobile, businessName: p.businessName, instagram: p.instagram });
        return;
      }

      const pf = e.target.closest("[data-mob-proj-filter]");
      if (pf) { mob.projFilter = pf.dataset.mobProjFilter; renderMobWork(); return; }

      const tf = e.target.closest("[data-mob-task-filter]");
      if (tf) { mob.taskFilter = tf.dataset.mobTaskFilter; renderMobTasks(); return; }

      const rf = e.target.closest("[data-mob-rev-filter]");
      if (rf) { mob.revFilter = rf.dataset.mobRevFilter; renderMobRevisions(); return; }

      const proj = e.target.closest("[data-mob-open-proj]");
      if (proj) {
        mob.activeProject = proj.dataset.mobOpenProj;
        window.location.hash = `mob-project/${encodeURIComponent(mob.activeProject)}`;
        return;
      }

      const deskWork = e.target.closest("[data-mob-desktop-work]");
      if (deskWork) {
        $("#view-work")?.classList.add("mob-showing-detail");
        window.location.hash = `work/${encodeURIComponent(deskWork.dataset.mobDesktopWork)}`;
        return;
      }

      const togTask = e.target.closest("[data-mob-toggle-task]");
      if (togTask) {
        const id = togTask.dataset.mobToggleTask;
        const list = bridge().getTasks?.() || [];
        const item = list.find((x) => String(x.id) === String(id));
        if (!item) return;
        const nextStatus = item.status === "Completed" ? "Open" : "Completed";
        try {
          await bridge().api(`/api/tasks/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ status: nextStatus }) });
          item.status = nextStatus;
          bridge().setTasks?.(list);
          renderMobTasks();
        } catch (err) { bridge().showToast?.(err.message, "error"); }
        return;
      }

      const act = e.target.closest("[data-mob-action]")?.dataset.mobAction;
      if (act === "dark-mode") { bridge().toggleDarkMode?.(); renderMobMore(); }
      else if (act === "add-payment") bridge().openPaymentModal?.();
      else if (act === "logout") bridge().logout?.();
    });

    document.getElementById("content")?.addEventListener("change", (e) => {
      if (!isMobile()) return;
      if (e.target.id === "mobDashMonthSelect") {
        const deskSel = document.getElementById("dashboardMonthFilter");
        if (deskSel) {
          deskSel.value = e.target.value;
          deskSel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });

    document.getElementById("content")?.addEventListener("input", (e) => {
      if (!isMobile()) return;
      if (e.target.id === "mobClientSearch") {
        mob.clientSearch = e.target.value;
        renderMobClients();
        const inp = document.getElementById("mobClientSearch");
        if (inp) { inp.focus(); inp.setSelectionRange(mob.clientSearch.length, mob.clientSearch.length); }
      } else if (e.target.id === "mobProjSearch") {
        mob.projSearch = e.target.value;
        renderMobWork();
        const inp = document.getElementById("mobProjSearch");
        if (inp) { inp.focus(); inp.setSelectionRange(mob.projSearch.length, mob.projSearch.length); }
      }
    });

    window.addEventListener("resize", () => {
      if (isMobile()) onViewChange(mob.view, mob.arg);
    });
  }

  function navigateTo(view) {
    if (view === "work") { window.location.hash = "work/all"; return; }
    if (view === "my-finance") { window.location.hash = "my-finance/overview"; return; }
    window.location.hash = view;
  }

  async function onViewChange(view, arg = "") {
    bindEvents();
    mob.view = view || "dashboard";
    mob.arg = arg || "";
    if (!isMobile()) return;
    updateChrome(mob.view);

    if (mob.view === "dashboard") await renderMobDashboard();
    else if (mob.view === "clients") renderMobClients();
    else if (mob.view === "work") await renderMobWork();
    else if (mob.view === "tasks") renderMobTasks();
    else if (mob.view === "mob-project") await renderMobProjectDetail(arg);
    else if (mob.view === "mob-revisions") await renderMobRevisions();
    else if (mob.view === "mob-assets") await renderMobAssets();
    else if (mob.view === "mob-more") renderMobMore();
  }

  function refreshIfActive(view) {
    if (!isMobile()) return;
    if (mob.view === view) onViewChange(view, mob.arg);
  }

  window.AgencyOSMobile = { onViewChange, refreshIfActive };
})();
