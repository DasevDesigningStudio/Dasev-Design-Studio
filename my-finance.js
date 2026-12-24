/* ============================================================================
   AgencyOS — My Finance Frontend Module (Personal · Family · Agency Ledger)
   Vanilla JS, CSP-safe (no inline handlers), uses AgencyOSMyFinanceBridge.
   ============================================================================ */
(() => {
  "use strict";

  const bridge = () => window.AgencyOSMyFinanceBridge || {};
  const $ = (sel) => document.querySelector(sel);
  const esc = (v) => (bridge().escapeHtml ? bridge().escapeHtml(v) : String(v ?? "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])));
  const fmtMoney = (n) => (bridge().fmtMoney ? bridge().fmtMoney(n) : "₹" + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const fmtDate = (d) => (bridge().fmtDate ? bridge().fmtDate(d) : String(d || "—").slice(0, 10));
  const toast = (msg, type = "info") => (bridge().showToast ? bridge().showToast(msg, type) : null);
  const api = (url, opts) => bridge().api(url, opts);

  const todayIso = () => {
    const now = new Date();
    const ist = new Date(now.getTime() + 330 * 60000);
    return ist.toISOString().slice(0, 10);
  };
  const currentMonthIso = () => todayIso().slice(0, 7);

  const ACCOUNT_TYPE_LABELS = {
    bank_savings: "Bank Savings",
    bank_current: "Bank Current",
    cash: "Cash Wallet",
    wallet: "Digital Wallet",
    fd_rd: "FD / RD",
    other: "Other"
  };

  const TX_TYPE_LABELS = {
    income: "Income",
    expense: "Expense",
    transfer: "Transfer",
    loan_given: "Money Given",
    loan_taken: "Money Taken",
    loan_recovery: "Recovery",
    loan_repayment: "Repayment",
    owner_contribution: "Owner Contribution",
    owner_withdrawal: "Owner Withdrawal",
    reconciliation: "Reconciliation",
    reversal: "Reversal"
  };

  const REPORT_OPTIONS = [
    ["daily_cash_flow", "Daily Cash Flow"],
    ["monthly_income", "Monthly Income Report"],
    ["monthly_expense", "Monthly Expense Report"],
    ["salary", "Salary & Deductions Report"],
    ["agency_income", "Agency Finance Report"],
    ["personal_finance", "Personal Finance Report"],
    ["family_finance", "Family Finance Report"],
    ["bank_balances", "Bank & Cash Balances"],
    ["category_expenses", "Category-wise Expenses"],
    ["money_given", "Money Given Report"],
    ["money_taken", "Money Taken Report"],
    ["receivables_payables", "Receivables & Payables"],
    ["savings", "Savings Goals Report"],
    ["net_worth", "Net Worth Report"],
    ["yearly_summary", "Yearly Financial Summary"]
  ];

  const mf = {
    tab: "overview",
    period: "month",
    from: "",
    to: "",
    scopeFilter: "all",
    expScopeFilter: "all",
    lendingTab: "all",
    reportType: "yearly_summary",
    reportPeriod: "year",
    reportFrom: "",
    reportTo: "",
    budgetMonth: currentMonthIso(),
    txFilters: { search: "", scope: "all", txType: "all", accountId: "all", status: "all", from: "", to: "" },
    meta: null,
    dashboard: null,
    accounts: [],
    transactions: [],
    salaries: [],
    loans: [],
    budgets: [],
    goals: [],
    contacts: [],
    auditLogs: [],
    reportData: null,
    charts: { trend: null, cat: null },
    modalContext: null,
    pendingAttachment: null,
    bundleLoaded: false,
    bundleAt: 0,
    dashKey: "",
    reportKey: "",
    initialized: false
  };

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      if (file.size > 25 * 1024 * 1024) return reject(new Error("File size 25MB karta vadhare nathi rakhi shakat."));
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: reader.result, fileName: file.name });
      reader.onerror = () => reject(new Error("File read error."));
      reader.readAsDataURL(file);
    });
  }

  function csvCell(v) {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function activeAccountOptions(selectedId = "", includeClosed = false) {
    const list = (mf.accounts || []).filter((a) => includeClosed || a.status !== "closed");
    if (!list.length) return `<option value="">No accounts — add a bank/cash account first</option>`;
    return `<option value="">Select Account…</option>` + list.map((a) =>
      `<option value="${esc(a.id)}" ${String(a.id) === String(selectedId) ? "selected" : ""}>${esc(a.nickname)}${a.bank_name ? ` (${esc(a.bank_name)})` : ""} — ${fmtMoney(a.current_balance)}</option>`
    ).join("");
  }

  function categoryOptions(kind, scope, selected = "") {
    const cats = (mf.meta?.categories || []).filter((c) => c.kind === kind && (!scope || scope === "all" || c.scope === scope));
    const seen = new Set();
    const list = [];
    cats.forEach((c) => {
      if (!seen.has(c.name)) {
        seen.add(c.name);
        list.push(c.name);
      }
    });
    if (selected && !seen.has(selected)) list.unshift(selected);
    return list.map((n) => `<option value="${esc(n)}" ${n === selected ? "selected" : ""}>${esc(n)}</option>`).join("");
  }

  function destroyCharts() {
    if (mf.charts.trend) { mf.charts.trend.destroy(); mf.charts.trend = null; }
    if (mf.charts.cat) { mf.charts.cat.destroy(); mf.charts.cat = null; }
  }

  function setActiveSubTab(tab) {
    mf.tab = tab || "overview";
    document.querySelectorAll("#mfSubNav .mf-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.mfTab === mf.tab);
    });
  }

  let bundleInflight = null;
  function applyMeta(m) {
    if (!m) return null;
    mf.meta = m;
    mf.accounts = m.accounts || [];
    mf.contacts = m.contacts || [];
    const syncBtn = $("#mfAgencySyncQuickBtn");
    if (syncBtn) syncBtn.hidden = !m.canAgencySync;
    return mf.meta;
  }

  async function ensureMeta(force = false) {
    if (mf.meta && !force) return mf.meta;
    await loadBundle(force);
    return mf.meta;
  }

  async function loadBundle(force = false) {
    if (!force && mf.bundleLoaded && (Date.now() - mf.bundleAt < 60000)) return mf;
    if (bundleInflight && !force) return bundleInflight;

    const q = new URLSearchParams({
      period: mf.period,
      scope: mf.scopeFilter,
      budgetMonth: mf.budgetMonth,
      reportType: mf.reportType,
      reportPeriod: mf.reportPeriod
    });
    if (mf.period === "custom" && mf.from && mf.to) { q.set("from", mf.from); q.set("to", mf.to); }
    if (mf.reportPeriod === "custom" && mf.reportFrom && mf.reportTo) { q.set("reportFrom", mf.reportFrom); q.set("reportTo", mf.reportTo); }

    bundleInflight = api(`/api/my-finance/bundle?${q.toString()}`)
      .then((b) => {
        if (b.meta) applyMeta(b.meta);
        mf.accounts = b.accounts || [];
        if (mf.meta) mf.meta.accounts = mf.accounts;
        mf.transactions = b.transactions || [];
        mf.salaries = b.salaries || [];
        mf.loans = b.loans || [];
        mf.budgets = b.budgets || [];
        mf.goals = b.goals || [];
        mf.auditLogs = b.auditLogs || [];
        mf.dashboard = b.dashboard || null;
        mf.reportData = b.reportData || null;
        mf.dashKey = `${mf.period}|${mf.scopeFilter}|${mf.from}|${mf.to}`;
        mf.reportKey = `${mf.reportType}|${mf.reportPeriod}|${mf.reportFrom}|${mf.reportTo}`;
        mf.bundleLoaded = true;
        mf.bundleAt = Date.now();
        return mf;
      })
      .finally(() => { bundleInflight = null; });

    return bundleInflight;
  }

  function bindGlobalListeners() {
    if (mf.initialized) return;
    mf.initialized = true;

    $("#mfSubNav")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".mf-tab[data-mf-tab]");
      if (!btn) return;
      const tab = btn.dataset.mfTab;
      const nextHash = `#my-finance/${tab}`;
      if (window.location.hash === nextHash) render(tab);
      else window.location.hash = nextHash;
    });

    $("#mfRefreshBtn")?.addEventListener("click", async () => {
      try {
        await loadBundle(true);
        await render(mf.tab);
        toast("My Finance synced!", "success");
      } catch (err) { toast(err.message, "error"); }
    });

    $("#mfQuickAddBtn")?.addEventListener("click", () => openTxModal({ txType: mf.tab === "income" ? "income" : "expense", scope: mf.tab === "expenses" && mf.expScopeFilter !== "all" ? mf.expScopeFilter : "personal" }));
    $("#mfTransferQuickBtn")?.addEventListener("click", () => openTransferModal());
    $("#mfAgencySyncQuickBtn")?.addEventListener("click", () => openAgencySyncModal());

    $("#closeMfModal")?.addEventListener("click", closeMfModal);
    $("#cancelMfModal")?.addEventListener("click", closeMfModal);
    $("#mfModalOverlay")?.addEventListener("click", (e) => { if (e.target.id === "mfModalOverlay") closeMfModal(); });

    $("#closeMfDrawer")?.addEventListener("click", () => { $("#mfDrawerOverlay").hidden = true; });
    $("#mfDrawerOverlay")?.addEventListener("click", (e) => { if (e.target.id === "mfDrawerOverlay") $("#mfDrawerOverlay").hidden = true; });

    $("#mfModalForm")?.addEventListener("submit", handleModalSubmit);

    // Event delegation inside #mfBody for dynamic views
    $("#mfBody")?.addEventListener("click", handleBodyClick);
    $("#mfBody")?.addEventListener("change", handleBodyChange);
    $("#mfBody")?.addEventListener("input", handleBodyInput);
  }

  async function render(tab) {
    bindGlobalListeners();
    const validTabs = ["overview", "accounts", "transactions", "income", "expenses", "salary", "lending", "savings", "reports", "settings"];
    const target = validTabs.includes(tab) ? tab : "overview";
    setActiveSubTab(target);

    const body = $("#mfBody");
    if (!body) return;

    if (!mf.bundleLoaded) {
      body.innerHTML = `<div class="card" style="padding:36px;text-align:center;color:var(--text-muted)"><i class="fa-solid fa-spinner fa-spin"></i> Loading My Finance…</div>`;
    }

    try {
      await loadBundle(false);
      if (target === "overview") await renderOverview();
      else if (target === "accounts") renderAccounts();
      else if (target === "transactions") renderTransactions();
      else if (target === "income") renderIncome();
      else if (target === "expenses") renderExpenses();
      else if (target === "salary") renderSalary();
      else if (target === "lending") renderLending();
      else if (target === "savings") renderSavings();
      else if (target === "reports") await renderReports();
      else renderSettings();
    } catch (err) {
      body.innerHTML = `<div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap"><p style="color:var(--danger);font-weight:600;margin:0">${esc(err.message)}</p><button type="button" class="btn btn-outline btn-sm" data-mf-action="retry-tab"><i class="fa-solid fa-rotate"></i> Retry</button></div>`;
    }
  }

  /* =========================================================================
     1. OVERVIEW DASHBOARD
     ========================================================================= */
  async function renderOverview() {
    destroyCharts();
    const wantKey = `${mf.period}|${mf.scopeFilter}|${mf.from}|${mf.to}`;
    if (!mf.dashboard || mf.dashKey !== wantKey) {
      const q = new URLSearchParams({ period: mf.period, scope: mf.scopeFilter });
      if (mf.period === "custom" && mf.from && mf.to) { q.set("from", mf.from); q.set("to", mf.to); }
      mf.dashboard = await api(`/api/my-finance/dashboard?${q.toString()}`);
      mf.dashKey = wantKey;
    }
    const data = mf.dashboard;
    if (Array.isArray(data.accounts)) {
      mf.accounts = data.accounts;
      if (mf.meta) mf.meta.accounts = mf.accounts;
    }
    const k = data.kpis;
    const accts = data.accounts || [];

    const periodBtn = (key, label) => `<button type="button" class="mf-pill ${mf.period === key ? "active" : ""}" data-mf-period="${key}">${label}</button>`;
    const scopeBtn = (key, label) => `<button type="button" class="mf-pill ${mf.scopeFilter === key ? "active" : ""}" data-mf-scope="${key}">${label}</button>`;

    $("#mfBody").innerHTML = `
      ${accts.length === 0 ? `
        <div class="mf-inline-alert" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <span><i class="fa-solid fa-circle-info"></i> Shuru karva mate tamaru pehlu <b>Bank Account</b> athva <b>Cash Wallet</b> add karo (manual balance tracking).</span>
          <button type="button" class="btn btn-primary btn-sm" data-mf-action="new-account"><i class="fa-solid fa-plus"></i> Add First Account</button>
        </div>` : ""}

      <div class="card mf-filter-bar">
        <div class="mf-pill-group">
          ${periodBtn("today", "Today")}
          ${periodBtn("week", "This Week")}
          ${periodBtn("month", "This Month")}
          ${periodBtn("year", "This Year")}
          ${periodBtn("custom", "Custom Range")}
          ${mf.period === "custom" ? `
            <span class="mf-custom-dates">
              <input type="date" id="mfDashFrom" value="${esc(mf.from || data.range?.from || todayIso())}" />
              <input type="date" id="mfDashTo" value="${esc(mf.to || data.range?.to || todayIso())}" />
              <button type="button" class="btn btn-outline btn-sm" data-mf-action="apply-custom-range">Apply</button>
            </span>` : ""}
        </div>
        <div class="mf-pill-group">
          ${scopeBtn("all", "All Scopes")}
          ${scopeBtn("personal", "Personal")}
          ${scopeBtn("family", "Family")}
          ${scopeBtn("agency", "Agency")}
        </div>
      </div>

      <div class="mf-kpi-grid">
        <div class="stat-card mf-kpi-card is-hero" data-mf-goto="accounts">
          <div class="stat-icon"><i class="fa-solid fa-vault"></i></div>
          <div class="stat-info">
            <span class="stat-label">Total Available Balance</span>
            <span class="stat-value">${fmtMoney(k.totalAvailableBalance)}</span>
            <span class="mf-kpi-sub">${accts.length} active account(s)</span>
          </div>
        </div>
        <div class="stat-card teal mf-kpi-card" data-mf-goto="accounts">
          <div class="stat-icon"><i class="fa-solid fa-building-columns"></i></div>
          <div class="stat-info">
            <span class="stat-label">Total Bank Balance</span>
            <span class="stat-value">${fmtMoney(k.totalBankBalance)}</span>
            <span class="mf-kpi-sub">Banks, Wallets &amp; FDs</span>
          </div>
        </div>
        <div class="stat-card amber mf-kpi-card" data-mf-goto="accounts">
          <div class="stat-icon"><i class="fa-solid fa-money-bill-wave"></i></div>
          <div class="stat-info">
            <span class="stat-label">Total Cash Balance</span>
            <span class="stat-value">${fmtMoney(k.totalCashBalance)}</span>
            <span class="mf-kpi-sub">Cash in Hand</span>
          </div>
        </div>
        <div class="stat-card green mf-kpi-card" data-mf-goto="income">
          <div class="stat-icon"><i class="fa-solid fa-arrow-trend-up"></i></div>
          <div class="stat-info">
            <span class="stat-label">Period Income</span>
            <span class="stat-value">${fmtMoney(k.totalIncome)}</span>
            <span class="mf-kpi-sub">${esc(data.range?.from || "All")} – ${esc(data.range?.to || "")}</span>
          </div>
        </div>
        <div class="stat-card rose mf-kpi-card" data-mf-goto="expenses">
          <div class="stat-icon"><i class="fa-solid fa-receipt"></i></div>
          <div class="stat-info">
            <span class="stat-label">Period Expenses</span>
            <span class="stat-value">${fmtMoney(k.totalExpenses)}</span>
            <span class="mf-kpi-sub">P: ${fmtMoney(k.personalExpense)} · F: ${fmtMoney(k.familyExpense)} · A: ${fmtMoney(k.agencyExpense)}</span>
          </div>
        </div>
        <div class="stat-card ${k.netSavings >= 0 ? "green" : "rose"} mf-kpi-card" data-mf-goto="savings">
          <div class="stat-icon"><i class="fa-solid fa-piggy-bank"></i></div>
          <div class="stat-info">
            <span class="stat-label">Net Savings</span>
            <span class="stat-value">${fmtMoney(k.netSavings)}</span>
            <span class="mf-kpi-sub">Income − Expenses</span>
          </div>
        </div>
        <div class="stat-card blue mf-kpi-card" data-mf-goto="salary">
          <div class="stat-icon"><i class="fa-solid fa-sack-dollar"></i></div>
          <div class="stat-info">
            <span class="stat-label">Salary Received</span>
            <span class="stat-value">${fmtMoney(k.salaryReceived)}</span>
            <span class="mf-kpi-sub">${k.salaryPendingCount} pending payout(s)</span>
          </div>
        </div>
        <div class="stat-card teal mf-kpi-card" data-mf-goto="income">
          <div class="stat-icon"><i class="fa-solid fa-briefcase"></i></div>
          <div class="stat-info">
            <span class="stat-label">Agency Income</span>
            <span class="stat-value">${fmtMoney(k.agencyIncome)}</span>
            <span class="mf-kpi-sub">Personal: ${fmtMoney(k.personalIncome)}</span>
          </div>
        </div>
        <div class="stat-card amber mf-kpi-card" data-mf-goto="lending">
          <div class="stat-icon"><i class="fa-solid fa-hand-holding-dollar"></i></div>
          <div class="stat-info">
            <span class="stat-label">Money Given (Total)</span>
            <span class="stat-value">${fmtMoney(k.moneyGivenTotal)}</span>
            <span class="mf-kpi-sub">Outstanding: ${fmtMoney(k.outstandingReceivables)}</span>
          </div>
        </div>
        <div class="stat-card violet mf-kpi-card" data-mf-goto="lending">
          <div class="stat-icon"><i class="fa-solid fa-handshake-angle"></i></div>
          <div class="stat-info">
            <span class="stat-label">Money Taken (Total)</span>
            <span class="stat-value">${fmtMoney(k.moneyTakenTotal)}</span>
            <span class="mf-kpi-sub">Outstanding: ${fmtMoney(k.outstandingPayables)}</span>
          </div>
        </div>
        <div class="stat-card green mf-kpi-card" data-mf-goto="lending">
          <div class="stat-icon"><i class="fa-solid fa-file-invoice-dollar"></i></div>
          <div class="stat-info">
            <span class="stat-label">Outstanding Receivables</span>
            <span class="stat-value">${fmtMoney(k.outstandingReceivables)}</span>
            <span class="mf-kpi-sub">Expected back</span>
          </div>
        </div>
        <div class="stat-card rose mf-kpi-card" data-mf-goto="lending">
          <div class="stat-icon"><i class="fa-solid fa-scale-unbalanced"></i></div>
          <div class="stat-info">
            <span class="stat-label">Outstanding Payables</span>
            <span class="stat-value">${fmtMoney(k.outstandingPayables)}</span>
            <span class="mf-kpi-sub">To repay</span>
          </div>
        </div>
        <div class="stat-card blue mf-kpi-card" data-mf-goto="reports">
          <div class="stat-icon"><i class="fa-solid fa-gem"></i></div>
          <div class="stat-info">
            <span class="stat-label">Total Net Worth</span>
            <span class="stat-value">${fmtMoney(k.totalNetWorth)}</span>
            <span class="mf-kpi-sub">Cash + Bank + Recv − Pay</span>
          </div>
        </div>
      </div>

      ${accts.length ? `
        <div class="mf-acct-strip">
          ${accts.map((a) => `
            <div class="mf-mini-acct" data-mf-ledger="${esc(a.id)}">
              <span>${a.account_type === "cash" ? "💵" : "🏦"} ${esc(a.nickname)}</span>
              <b>${fmtMoney(a.current_balance)}</b>
            </div>`).join("")}
        </div>` : ""}

      <div class="mf-chart-grid">
        <div class="card">
          <div class="card-head"><h3>Income vs Expenses</h3><span class="muted">${esc(data.range?.from || "")} → ${esc(data.range?.to || "")}</span></div>
          <div class="mf-chart-box"><canvas id="mfChartTrend"></canvas></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>Expense Breakdown</h3><span class="muted">By Category</span></div>
          <div class="mf-chart-box"><canvas id="mfChartCategory"></canvas></div>
        </div>
      </div>

      <div class="card table-card">
        <div class="card-head">
          <h3>Recent Ledger Transactions</h3>
          <button type="button" class="link-btn" data-mf-goto="transactions">View Full Ledger →</button>
        </div>
        ${renderTxTableHtml(data.recentTransactions || [], { compact: true })}
      </div>
    `;

    drawOverviewCharts(data.charts || {});
  }

  function drawOverviewCharts(charts) {
    if (typeof window.Chart === "undefined") return;
    const isDark = document.body.classList.contains("dark-mode");
    const gridCol = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)";
    const textCol = isDark ? "#a7c0bc" : "#516663";

    const tCtx = document.getElementById("mfChartTrend");
    if (tCtx) {
      const series = charts.incomeVsExpenseSeries || [];
      mf.charts.trend = new window.Chart(tCtx, {
        type: "bar",
        data: {
          labels: series.length ? series.map((s) => s.label) : ["No data"],
          datasets: [
            { label: "Income", data: series.length ? series.map((s) => s.income) : [0], backgroundColor: "#17a072", borderRadius: 6 },
            { label: "Expense", data: series.length ? series.map((s) => s.expense) : [0], backgroundColor: "#e0555c", borderRadius: 6 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: textCol } } },
          scales: {
            x: { ticks: { color: textCol }, grid: { display: false } },
            y: { ticks: { color: textCol }, grid: { color: gridCol } }
          }
        }
      });
    }

    const cCtx = document.getElementById("mfChartCategory");
    if (cCtx) {
      const cats = (charts.expenseByCategory || []).slice(0, 8);
      const palette = ["#12756c", "#ea6a1f", "#3b82f6", "#7c6cf0", "#dd9a2e", "#e0555c", "#17a072", "#0ea5e9"];
      mf.charts.cat = new window.Chart(cCtx, {
        type: "doughnut",
        data: {
          labels: cats.length ? cats.map((c) => `${c.category} (${c.scope})`) : ["No expenses yet"],
          datasets: [{ data: cats.length ? cats.map((c) => c.total) : [1], backgroundColor: cats.length ? palette : ["#cbd5e1"], borderWidth: 0 }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "62%",
          plugins: { legend: { position: "bottom", labels: { color: textCol, boxWidth: 12 } } }
        }
      });
    }
  }

  /* =========================================================================
     2. MULTIPLE BANK & CASH ACCOUNTS
     ========================================================================= */
  function renderAccounts() {
    if (mf.meta) mf.meta.accounts = mf.accounts;
    const active = mf.accounts.filter((a) => a.status !== "closed");
    const bankBal = active.filter((a) => a.account_type !== "cash").reduce((s, a) => s + (Number(a.current_balance) || 0), 0);
    const cashBal = active.filter((a) => a.account_type === "cash").reduce((s, a) => s + (Number(a.current_balance) || 0), 0);

    $("#mfBody").innerHTML = `
      <div class="mf-toolbar">
        <button type="button" class="btn btn-primary" data-mf-action="new-account"><i class="fa-solid fa-plus"></i> Add Bank Account</button>
        <button type="button" class="btn btn-outline" data-mf-action="new-cash-account"><i class="fa-solid fa-wallet"></i> Add Cash Account</button>
        <button type="button" class="btn btn-outline" data-mf-action="open-transfer"><i class="fa-solid fa-right-left"></i> Transfer / Deposit / Withdraw</button>
      </div>

      <div class="mf-kpi-grid">
        <div class="stat-card teal"><div class="stat-icon"><i class="fa-solid fa-vault"></i></div><div class="stat-info"><span class="stat-label">Total Balance</span><span class="stat-value">${fmtMoney(bankBal + cashBal)}</span></div></div>
        <div class="stat-card blue"><div class="stat-icon"><i class="fa-solid fa-building-columns"></i></div><div class="stat-info"><span class="stat-label">Bank &amp; Wallets</span><span class="stat-value">${fmtMoney(bankBal)}</span></div></div>
        <div class="stat-card amber"><div class="stat-icon"><i class="fa-solid fa-money-bill-wave"></i></div><div class="stat-info"><span class="stat-label">Cash Balance</span><span class="stat-value">${fmtMoney(cashBal)}</span></div></div>
        <div class="stat-card green"><div class="stat-icon"><i class="fa-solid fa-layer-group"></i></div><div class="stat-info"><span class="stat-label">Active Accounts</span><span class="stat-value">${active.length}</span></div></div>
      </div>

      ${!mf.accounts.length ? `
        <div class="card empty-state">
          <i class="fa-solid fa-building-columns"></i>
          <p>No bank or cash accounts yet. Add HDFC, SBI, Kotak, Business Bank or Cash Wallet to start tracking manually.</p>
          <button type="button" class="btn btn-primary btn-sm" style="margin-top:12px" data-mf-action="new-account">+ Add First Account</button>
        </div>` : `
        <div class="mf-acct-grid">
          ${mf.accounts.map((a) => `
            <div class="mf-acct-card ${a.account_type === "cash" ? "is-cash" : ""}">
              <div class="mf-acct-head">
                <div>
                  <div class="mf-acct-title">${esc(a.nickname)} ${a.is_default ? `<span class="mf-chip scope-personal">Default</span>` : ""}</div>
                  <div class="mf-acct-sub">${esc(a.bank_name || ACCOUNT_TYPE_LABELS[a.account_type] || a.account_type)} · ${esc(ACCOUNT_TYPE_LABELS[a.account_type] || a.account_type)}</div>
                </div>
                <span class="mf-chip ${a.status === "active" ? "status-completed" : "status-pending"}">${esc(a.status)}</span>
              </div>
              <div class="mf-acct-bal">${fmtMoney(a.current_balance)}</div>
              <div class="mf-acct-meta">
                <span>Holder: <b>${esc(a.account_holder || "—")}</b></span>
                <span>Opening: ${fmtMoney(a.opening_balance)}</span>
              </div>
              ${a.notes ? `<div class="muted">${esc(a.notes)}</div>` : ""}
              <div class="mf-acct-actions">
                <button type="button" class="btn btn-outline btn-sm" data-mf-ledger="${esc(a.id)}"><i class="fa-solid fa-clock-rotate-left"></i> History</button>
                <button type="button" class="btn btn-outline btn-sm" data-mf-reconcile="${esc(a.id)}"><i class="fa-solid fa-scale-balanced"></i> Reconcile</button>
                <button type="button" class="btn btn-ghost btn-sm" data-mf-edit-account="${esc(a.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
              </div>
            </div>`).join("")}
        </div>`}
    `;
  }

  /* =========================================================================
     3. FULL TRANSACTIONS LEDGER
     ========================================================================= */
  async function fetchFilteredTransactions(extra = {}) {
    const f = { ...mf.txFilters, ...extra };
    const q = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => { if (v && v !== "all") q.set(k, v); });
    return api(`/api/my-finance/transactions?${q.toString()}`);
  }

  function renderTxTableHtml(rows, { compact = false } = {}) {
    if (!rows.length) {
      return `<div class="empty-state"><i class="fa-solid fa-receipt"></i><p>Koi transaction records malya nathi.</p></div>`;
    }
    return `
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Title / Details</th>
              <th>Scope</th>
              <th>Type</th>
              <th>Category</th>
              <th>Account</th>
              <th>Amount</th>
              <th>Status</th>
              ${compact ? "" : "<th>Actions</th>"}
            </tr>
          </thead>
          <tbody>
            ${rows.map((t) => {
              const isCredit = ["income", "loan_taken", "loan_recovery", "owner_contribution"].includes(t.tx_type)
                || (t.tx_type === "reconciliation" && t.metadata?.direction === "credit");
              const isTransfer = t.tx_type === "transfer";
              const amtCls = t.status === "reversed" ? "mf-amt-neu" : (isTransfer ? "mf-amt-neu" : isCredit ? "mf-amt-pos" : "mf-amt-neg");
              const sign = isTransfer ? "⇄ " : (isCredit ? "+" : "-");
              const canMutate = t.status !== "reversed" && t.tx_type !== "reversal" && !["loan_given", "loan_taken", "loan_recovery", "loan_repayment"].includes(t.tx_type);
              return `
                <tr>
                  <td>${fmtDate(t.tx_date)}</td>
                  <td>
                    <div class="cell-name">${esc(t.title)}</div>
                    <div class="cell-sub">${esc(t.counterparty || t.source || t.description || "")}${t.attachment_url ? ` · <a href="${esc(t.attachment_url)}" target="_blank" style="color:var(--accent)">Attachment ↗</a>` : ""}</div>
                  </td>
                  <td><span class="mf-chip scope-${esc(t.scope)}">${esc(t.scope)}</span></td>
                  <td><span class="mf-chip type-${esc(t.tx_type)}">${esc(TX_TYPE_LABELS[t.tx_type] || t.tx_type)}</span></td>
                  <td>${esc(t.category || "—")}</td>
                  <td>${esc(t.account_name || "—")}${t.to_account_name ? ` → ${esc(t.to_account_name)}` : ""}</td>
                  <td class="${amtCls}">${sign}${fmtMoney(t.amount)}</td>
                  <td><span class="mf-chip status-${esc(t.status)}">${esc(t.status)}</span></td>
                  ${compact ? "" : `
                    <td>
                      <div class="row-actions">
                        ${canMutate ? `<button type="button" title="Edit" data-mf-edit-tx="${esc(t.id)}"><i class="fa-solid fa-pen"></i></button>` : ""}
                        ${t.status !== "reversed" && t.tx_type !== "reversal" ? `<button type="button" class="danger" title="Reverse Transaction" data-mf-reverse-tx="${esc(t.id)}"><i class="fa-solid fa-rotate-left"></i></button>` : ""}
                      </div>
                    </td>`}
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`;
  }

  function getFilteredTransactions() {
    const f = mf.txFilters;
    let rows = mf.transactions || [];
    if (f.txType && f.txType !== "all") rows = rows.filter((t) => t.tx_type === f.txType);
    if (f.scope && f.scope !== "all") rows = rows.filter((t) => t.scope === f.scope);
    if (f.status && f.status !== "all") rows = rows.filter((t) => t.status === f.status);
    if (f.accountId && f.accountId !== "all") rows = rows.filter((t) => t.account_id === f.accountId || t.to_account_id === f.accountId);
    if (f.from) rows = rows.filter((t) => String(t.tx_date).slice(0, 10) >= f.from);
    if (f.to) rows = rows.filter((t) => String(t.tx_date).slice(0, 10) <= f.to);
    if (f.search) {
      const q = f.search.toLowerCase();
      rows = rows.filter((t) => `${t.title || ""} ${t.category || ""} ${t.counterparty || ""} ${t.source || ""} ${t.notes || ""}`.toLowerCase().includes(q));
    }
    return rows;
  }

  function renderTransactions() {
    const rows = getFilteredTransactions();
    const f = mf.txFilters;
    $("#mfBody").innerHTML = `
      <div class="card mf-toolbar">
        <div class="toolbar-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="mfTxSearch" value="${esc(f.search)}" placeholder="Search title, category, person, notes…" /></div>
        <select id="mfTxScope">
          <option value="all" ${f.scope === "all" ? "selected" : ""}>All Scopes</option>
          <option value="personal" ${f.scope === "personal" ? "selected" : ""}>Personal</option>
          <option value="family" ${f.scope === "family" ? "selected" : ""}>Family</option>
          <option value="agency" ${f.scope === "agency" ? "selected" : ""}>Agency</option>
        </select>
        <select id="mfTxType">
          <option value="all" ${f.txType === "all" ? "selected" : ""}>All Types</option>
          ${Object.entries(TX_TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${f.txType === k ? "selected" : ""}>${v}</option>`).join("")}
        </select>
        <select id="mfTxAccount">
          <option value="all">All Accounts</option>
          ${mf.accounts.map((a) => `<option value="${esc(a.id)}" ${f.accountId === a.id ? "selected" : ""}>${esc(a.nickname)}</option>`).join("")}
        </select>
        <select id="mfTxStatus">
          <option value="all" ${f.status === "all" ? "selected" : ""}>All Status</option>
          <option value="completed" ${f.status === "completed" ? "selected" : ""}>Completed</option>
          <option value="pending" ${f.status === "pending" ? "selected" : ""}>Pending</option>
          <option value="reversed" ${f.status === "reversed" ? "selected" : ""}>Reversed</option>
        </select>
        <input type="date" id="mfTxFrom" value="${esc(f.from)}" title="From Date" />
        <input type="date" id="mfTxTo" value="${esc(f.to)}" title="To Date" />
        <button type="button" class="btn btn-ghost btn-sm" data-mf-action="reset-tx-filters"><i class="fa-solid fa-rotate"></i></button>
      </div>
      <div class="card table-card" id="mfTxTableCard">
        <div class="card-head"><h3>Complete Financial Ledger (${rows.length})</h3><button type="button" class="btn btn-primary btn-sm" data-mf-action="quick-add">+ Add Entry</button></div>
        ${renderTxTableHtml(rows)}
      </div>
    `;
  }

  /* =========================================================================
     4. INCOME MANAGEMENT + AGENCY SYNC
     ========================================================================= */
  function renderIncome() {
    const rows = (mf.transactions || []).filter((t) => t.tx_type === "income");
    const completed = rows.filter((r) => r.status === "completed");
    const total = completed.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const salTotal = completed.filter((r) => r.source === "Monthly Salary" || r.category === "Monthly Salary").reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const agTotal = completed.filter((r) => r.scope === "agency").reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const otherTotal = Math.max(0, total - salTotal - agTotal);

    $("#mfBody").innerHTML = `
      <div class="mf-toolbar">
        <button type="button" class="btn btn-primary" data-mf-action="new-income"><i class="fa-solid fa-plus"></i> Add Income</button>
        ${mf.meta?.canAgencySync ? `<button type="button" class="btn btn-outline" data-mf-action="open-agency-sync"><i class="fa-solid fa-arrows-rotate"></i> Sync Agency Payments</button>` : ""}
      </div>
      <div class="mf-kpi-grid">
        <div class="stat-card green"><div class="stat-icon"><i class="fa-solid fa-arrow-trend-up"></i></div><div class="stat-info"><span class="stat-label">Total Income</span><span class="stat-value">${fmtMoney(total)}</span></div></div>
        <div class="stat-card blue"><div class="stat-icon"><i class="fa-solid fa-sack-dollar"></i></div><div class="stat-info"><span class="stat-label">Salary Income</span><span class="stat-value">${fmtMoney(salTotal)}</span></div></div>
        <div class="stat-card teal"><div class="stat-icon"><i class="fa-solid fa-briefcase"></i></div><div class="stat-info"><span class="stat-label">Agency Income</span><span class="stat-value">${fmtMoney(agTotal)}</span></div></div>
        <div class="stat-card amber"><div class="stat-icon"><i class="fa-solid fa-coins"></i></div><div class="stat-info"><span class="stat-label">Freelance / Other</span><span class="stat-value">${fmtMoney(otherTotal)}</span></div></div>
      </div>
      <div class="card table-card">
        <div class="card-head"><h3>Income History (${rows.length})</h3><span class="muted">Personal Salary &amp; Agency Income remain cleanly tagged by scope</span></div>
        ${renderTxTableHtml(rows)}
      </div>
    `;
  }

  /* =========================================================================
     5. EXPENSE MANAGEMENT (Personal / Family / Agency)
     ========================================================================= */
  function renderExpenses() {
    const rows = (mf.transactions || []).filter((t) => t.tx_type === "expense");
    const completed = rows.filter((r) => r.status === "completed");
    const sumScope = (sc) => completed.filter((r) => r.scope === sc).reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const filtered = mf.expScopeFilter === "all" ? rows : rows.filter((r) => r.scope === mf.expScopeFilter);

    $("#mfBody").innerHTML = `
      <div class="card mf-filter-bar">
        <div class="mf-pill-group">
          ${["all", "personal", "family", "agency"].map((sc) =>
            `<button type="button" class="mf-pill ${mf.expScopeFilter === sc ? "active" : ""}" data-mf-expscope="${sc}">${sc === "all" ? "All Expenses" : sc.charAt(0).toUpperCase() + sc.slice(1)}</button>`
          ).join("")}
        </div>
        <button type="button" class="btn btn-primary" data-mf-action="new-expense"><i class="fa-solid fa-plus"></i> Add Expense</button>
      </div>
      <div class="mf-kpi-grid">
        <div class="stat-card rose"><div class="stat-icon"><i class="fa-solid fa-receipt"></i></div><div class="stat-info"><span class="stat-label">Total Expenses</span><span class="stat-value">${fmtMoney(sumScope("personal") + sumScope("family") + sumScope("agency"))}</span></div></div>
        <div class="stat-card teal"><div class="stat-icon"><i class="fa-solid fa-user"></i></div><div class="stat-info"><span class="stat-label">Personal Spend</span><span class="stat-value">${fmtMoney(sumScope("personal"))}</span></div></div>
        <div class="stat-card violet"><div class="stat-icon"><i class="fa-solid fa-house-user"></i></div><div class="stat-info"><span class="stat-label">Family Spend</span><span class="stat-value">${fmtMoney(sumScope("family"))}</span></div></div>
        <div class="stat-card blue"><div class="stat-icon"><i class="fa-solid fa-building"></i></div><div class="stat-info"><span class="stat-label">Agency Spend</span><span class="stat-value">${fmtMoney(sumScope("agency"))}</span></div></div>
      </div>
      <div class="card table-card">
        <div class="card-head"><h3>Expense Ledger (${filtered.length})</h3></div>
        ${renderTxTableHtml(filtered)}
      </div>
    `;
  }

  /* =========================================================================
     6. SALARY MANAGEMENT
     ========================================================================= */
  function renderSalary() {
    const rows = mf.salaries || [];
    const totalNet = rows.filter((s) => s.payment_status === "received").reduce((a, b) => a + (Number(b.net_salary) || 0), 0);
    const pendingAmt = rows.filter((s) => s.payment_status !== "received").reduce((a, b) => a + (Number(b.net_salary) || 0), 0);
    const pfTotal = rows.reduce((a, b) => a + (Number(b.pf_deduction) || 0), 0);
    const ptTotal = rows.reduce((a, b) => a + (Number(b.pt_deduction) || 0), 0);

    $("#mfBody").innerHTML = `
      <div class="mf-toolbar">
        <button type="button" class="btn btn-primary" data-mf-action="new-salary"><i class="fa-solid fa-plus"></i> Add Salary Record</button>
        <span class="muted">Earned / Pending salary only enters Bank Balance once marked <b>Received</b> — zero double counting.</span>
      </div>

      <div class="mf-kpi-grid">
        <div class="stat-card green"><div class="stat-icon"><i class="fa-solid fa-sack-dollar"></i></div><div class="stat-info"><span class="stat-label">Net Salary Received</span><span class="stat-value">${fmtMoney(totalNet)}</span></div></div>
        <div class="stat-card amber"><div class="stat-icon"><i class="fa-solid fa-hourglass-half"></i></div><div class="stat-info"><span class="stat-label">Pending Salary</span><span class="stat-value">${fmtMoney(pendingAmt)}</span></div></div>
        <div class="stat-card blue"><div class="stat-icon"><i class="fa-solid fa-shield-halved"></i></div><div class="stat-info"><span class="stat-label">Total PF Deducted</span><span class="stat-value">${fmtMoney(pfTotal)}</span></div></div>
        <div class="stat-card violet"><div class="stat-icon"><i class="fa-solid fa-percent"></i></div><div class="stat-info"><span class="stat-label">Total PT Deducted</span><span class="stat-value">${fmtMoney(ptTotal)}</span></div></div>
      </div>

      <div class="card table-card">
        <div class="card-head"><h3>Monthly Salary Records (${rows.length})</h3></div>
        ${!rows.length ? `<div class="empty-state"><i class="fa-solid fa-sack-dollar"></i><p>No salary records yet. Click "+ Add Salary Record" to track salary, PF, PT &amp; slips.</p></div>` : `
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>Month</th><th>Company / Employee</th><th>Gross + Bonus/Inc</th><th>PF / PT / Other</th><th>Net Salary</th><th>Credit Account / Date</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${rows.map((s) => `
                  <tr>
                    <td><b>${esc(s.salary_month)}</b></td>
                    <td><div class="cell-name">${esc(s.company_name)}</div><div class="cell-sub">${esc(s.employee_name || "—")}${s.slip_file_url ? ` · <a href="${esc(s.slip_file_url)}" target="_blank" style="color:var(--accent)">Salary Slip ↗</a>` : ""}</div></td>
                    <td>${fmtMoney(s.gross_salary)} + ${fmtMoney((Number(s.bonus) || 0) + (Number(s.incentives) || 0))}</td>
                    <td>PF ${fmtMoney(s.pf_deduction)} · PT ${fmtMoney(s.pt_deduction)} · Oth ${fmtMoney(s.other_deductions)}</td>
                    <td class="mf-amt-pos">${fmtMoney(s.net_salary)}</td>
                    <td>${esc(s.account_name || "—")}<div class="cell-sub">${s.actual_credit_date ? `Credited ${fmtDate(s.actual_credit_date)}` : (s.expected_credit_date ? `Exp ${fmtDate(s.expected_credit_date)}` : "")}</div></td>
                    <td><span class="mf-chip status-${esc(s.payment_status)}">${esc(s.payment_status)}</span></td>
                    <td>
                      <div class="row-actions">
                        ${s.payment_status !== "received" ? `<button type="button" class="convert" title="Mark Salary Received" data-mf-sal-recv="${esc(s.id)}"><i class="fa-solid fa-check"></i></button>` : ""}
                        <button type="button" title="Edit Salary" data-mf-sal-edit="${esc(s.id)}"><i class="fa-solid fa-pen"></i></button>
                      </div>
                    </td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>`}
      </div>
    `;
  }

  /* =========================================================================
     7. LENDING & BORROWING (Money Given / Money Taken)
     ========================================================================= */
  function renderLending() {
    const given = (mf.loans || []).filter((l) => l.direction === "given");
    const taken = mf.loans.filter((l) => l.direction === "taken");
    const recvOut = given.filter((l) => l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0);
    const payOut = taken.filter((l) => l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0);
    const overdueCnt = mf.loans.filter((l) => l.status === "overdue").length;

    const list = mf.lendingTab === "given" ? given : mf.lendingTab === "taken" ? taken : mf.loans;

    $("#mfBody").innerHTML = `
      <div class="card mf-filter-bar">
        <div class="mf-pill-group">
          <button type="button" class="mf-pill ${mf.lendingTab === "all" ? "active" : ""}" data-mf-lendtab="all">All (${mf.loans.length})</button>
          <button type="button" class="mf-pill ${mf.lendingTab === "given" ? "active" : ""}" data-mf-lendtab="given">Money Given (${given.length})</button>
          <button type="button" class="mf-pill ${mf.lendingTab === "taken" ? "active" : ""}" data-mf-lendtab="taken">Money Taken (${taken.length})</button>
        </div>
        <div class="mf-pill-group">
          <button type="button" class="btn btn-outline btn-sm" data-mf-action="new-loan-taken"><i class="fa-solid fa-arrow-down"></i> Money Taken</button>
          <button type="button" class="btn btn-primary btn-sm" data-mf-action="new-loan-given"><i class="fa-solid fa-arrow-up"></i> Money Given</button>
        </div>
      </div>

      <div class="mf-kpi-grid">
        <div class="stat-card green"><div class="stat-icon"><i class="fa-solid fa-hand-holding-dollar"></i></div><div class="stat-info"><span class="stat-label">Outstanding Receivables</span><span class="stat-value">${fmtMoney(recvOut)}</span><span class="mf-kpi-sub">Asset — Not Expense</span></div></div>
        <div class="stat-card rose"><div class="stat-icon"><i class="fa-solid fa-scale-unbalanced"></i></div><div class="stat-info"><span class="stat-label">Outstanding Payables</span><span class="stat-value">${fmtMoney(payOut)}</span><span class="mf-kpi-sub">Liability — Not Income</span></div></div>
        <div class="stat-card ${overdueCnt ? "rose" : "teal"}"><div class="stat-icon"><i class="fa-solid fa-bell"></i></div><div class="stat-info"><span class="stat-label">Overdue Entries</span><span class="stat-value">${overdueCnt}</span></div></div>
      </div>

      ${!list.length ? `<div class="card empty-state"><i class="fa-solid fa-handshake"></i><p>No Money Given or Money Taken records found.</p></div>` : `
        <div class="mf-loan-grid">
          ${list.map((l) => {
            const prin = Number(l.principal_amount) || 0;
            const settled = Number(l.settled_amount) || 0;
            const pct = prin ? Math.min(100, Math.round((settled / prin) * 100)) : 0;
            return `
              <div class="mf-loan-card ${l.status === "overdue" ? "is-overdue" : ""}">
                <div class="mf-loan-head">
                  <div>
                    <div class="cell-name">${esc(l.person_name)} ${l.phone ? `<span class="muted">(${esc(l.phone)})</span>` : ""}</div>
                    <div class="cell-sub">${l.direction === "given" ? "Money Given (Receivable)" : "Money Taken (Payable)"} · ${fmtDate(l.loan_date)}${l.due_date ? ` · Due ${fmtDate(l.due_date)}` : ""}</div>
                  </div>
                  <span class="mf-chip status-${esc(l.status)}">${esc(l.status)}</span>
                </div>
                <div class="mf-loan-nums">
                  <div><span>Principal</span><b>${fmtMoney(prin)}</b></div>
                  <div><span>Settled</span><b>${fmtMoney(settled)}</b></div>
                  <div><span>Remaining</span><b>${fmtMoney(l.remaining_amount)}</b></div>
                </div>
                <div class="mf-prog-track"><div class="mf-prog-fill ${l.status === "overdue" ? "is-danger" : ""}" style="width:${pct}%"></div></div>
                ${(l.payments || []).length ? `
                  <div class="cell-sub">Installments: ${(l.payments || []).map((p) => `${fmtMoney(p.amount)} (${fmtDate(p.payment_date)})`).join(" · ")}</div>` : ""}
                <div class="mf-acct-actions">
                  ${Number(l.remaining_amount) > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-mf-loan-pay="${esc(l.id)}"><i class="fa-solid fa-indian-rupee-sign"></i> ${l.direction === "given" ? "Record Recovery" : "Record Repayment"}</button>` : `<span class="muted"><i class="fa-solid fa-circle-check" style="color:var(--success)"></i> Fully Settled</span>`}
                </div>
              </div>`;
          }).join("")}
        </div>`}
    `;
  }

  /* =========================================================================
     8. SAVINGS, BUDGETS & FAMILY FINANCE
     ========================================================================= */
  function renderSavings() {
    const allExpenses = (mf.transactions || []).filter((t) => t.status === "completed" && t.tx_type === "expense");
    const budgets = (mf.budgets || []).map((b) => {
      const m = b.month_key === "recurring" ? mf.budgetMonth : b.month_key;
      const spent = allExpenses
        .filter((e) => e.scope === b.scope && String(e.tx_date).slice(0, 7) === m && String(e.category || "").toLowerCase() === String(b.category || "").toLowerCase())
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const limit = Number(b.budget_amount) || 0;
      return { ...b, activeMonth: m, spent, remaining: limit - spent, pct: limit ? Math.round((spent / limit) * 100) : 0 };
    });
    const goals = mf.goals || [];
    const txs = (mf.transactions || []).filter((t) => t.scope === "family");
    const familyCompleted = txs.filter((t) => t.status === "completed");
    const famInc = familyCompleted.filter((t) => t.tx_type === "income").reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const famExp = familyCompleted.filter((t) => t.tx_type === "expense").reduce((s, t) => s + (Number(t.amount) || 0), 0);

    $("#mfBody").innerHTML = `
      <div class="mf-two-col">
        <div class="card">
          <div class="card-head">
            <h3>Monthly &amp; Category Budgets</h3>
            <div style="display:flex;gap:8px;align-items:center">
              <input type="month" id="mfBudgetMonthInput" value="${esc(mf.budgetMonth)}" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border)" />
              <button type="button" class="btn btn-primary btn-sm" data-mf-action="new-budget"><i class="fa-solid fa-plus"></i> Budget</button>
            </div>
          </div>
          ${!budgets.length ? `<div class="empty-state" style="padding:26px"><i class="fa-solid fa-sliders"></i><p>No budgets defined yet.</p></div>` : `
            <div class="mf-budget-list">
              ${budgets.map((b) => {
                const cls = b.pct >= 100 ? "is-danger" : b.pct >= 80 ? "is-warn" : "";
                return `
                  <div class="mf-budget-row">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><b>${esc(b.category)}</b> <span class="mf-chip scope-${esc(b.scope)}">${esc(b.scope)}</span> <span class="muted" style="white-space:nowrap">(${esc(b.month_key)})</span></div>
                      <div style="display:flex;align-items:center;gap:8px;white-space:nowrap">
                        <span class="cell-amount">${fmtMoney(b.spent)} / ${fmtMoney(b.budget_amount)} (${b.pct}%)</span>
                        <button type="button" class="btn btn-ghost btn-sm" data-mf-del-budget="${esc(b.id)}"><i class="fa-solid fa-trash"></i></button>
                      </div>
                    </div>
                    <div class="mf-prog-track"><div class="mf-prog-fill ${cls}" style="width:${Math.min(100, b.pct)}%"></div></div>
                  </div>`;
              }).join("")}
            </div>`}
        </div>

        <div class="card">
          <div class="card-head">
            <h3>Family Finance Summary</h3>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-outline btn-sm" data-mf-action="family-income">+ Contribution</button>
              <button type="button" class="btn btn-primary btn-sm" data-mf-action="family-expense">+ Family Expense</button>
            </div>
          </div>
          <div class="mf-loan-nums" style="margin-bottom:14px">
            <div><span>Contributions</span><b class="mf-amt-pos">${fmtMoney(famInc)}</b></div>
            <div><span>Family Spend</span><b class="mf-amt-neg">${fmtMoney(famExp)}</b></div>
            <div><span>Net Family Pool</span><b>${fmtMoney(famInc - famExp)}</b></div>
          </div>
          ${renderTxTableHtml(txs.slice(0, 6), { compact: true })}
        </div>
      </div>

      <div class="card" style="margin-top:18px">
        <div class="card-head">
          <h3>Savings Goals &amp; Emergency Fund</h3>
          <button type="button" class="btn btn-primary btn-sm" data-mf-action="new-goal"><i class="fa-solid fa-plus"></i> Add Savings Goal</button>
        </div>
        ${!goals.length ? `<div class="empty-state" style="padding:26px"><i class="fa-solid fa-piggy-bank"></i><p>No savings goals yet. Set an Emergency Fund, Personal or Family Savings goal.</p></div>` : `
          <div class="mf-goal-grid">
            ${goals.map((g) => {
              const target = Number(g.target_amount) || 0;
              const cur = Number(g.current_amount) || 0;
              const pct = target ? Math.min(100, Math.round((cur / target) * 100)) : 0;
              return `
                <div class="mf-loan-card">
                  <div class="mf-loan-head">
                    <div>
                      <div class="cell-name">${esc(g.title)}</div>
                      <div class="cell-sub">${esc(g.goal_type.replace("_", " "))} · <span class="mf-chip scope-${esc(g.scope)}">${esc(g.scope)}</span></div>
                    </div>
                    <b>${pct}%</b>
                  </div>
                  <div class="mf-loan-nums">
                    <div><span>Saved</span><b>${fmtMoney(cur)}</b></div>
                    <div><span>Target</span><b>${fmtMoney(target)}</b></div>
                    <div><span>Due Date</span><b>${g.target_date ? fmtDate(g.target_date) : "—"}</b></div>
                  </div>
                  <div class="mf-prog-track"><div class="mf-prog-fill" style="width:${pct}%"></div></div>
                  <div class="mf-acct-actions">
                    <button type="button" class="btn btn-outline btn-sm" data-mf-goal-add="${esc(g.id)}"><i class="fa-solid fa-plus"></i> Contribute</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-mf-del-goal="${esc(g.id)}"><i class="fa-solid fa-trash"></i></button>
                  </div>
                </div>`;
            }).join("")}
          </div>`}
      </div>
    `;
  }

  /* =========================================================================
     9. FINANCIAL REPORTS (15 Reports + CSV & PDF Export)
     ========================================================================= */
  async function renderReports() {
    const wantRepKey = `${mf.reportType}|${mf.reportPeriod}|${mf.reportFrom}|${mf.reportTo}`;
    if (!mf.reportData || mf.reportKey !== wantRepKey) {
      const q = new URLSearchParams({ type: mf.reportType, period: mf.reportPeriod });
      if (mf.reportPeriod === "custom" && mf.reportFrom && mf.reportTo) { q.set("from", mf.reportFrom); q.set("to", mf.reportTo); }
      mf.reportData = await api(`/api/my-finance/reports?${q.toString()}`);
      mf.reportKey = wantRepKey;
    }
    const rep = mf.reportData;

    $("#mfBody").innerHTML = `
      <div class="card mf-toolbar">
        <select id="mfReportSelect">
          ${REPORT_OPTIONS.map(([k, lbl]) => `<option value="${k}" ${mf.reportType === k ? "selected" : ""}>${lbl}</option>`).join("")}
        </select>
        <select id="mfReportPeriodSelect">
          <option value="today" ${mf.reportPeriod === "today" ? "selected" : ""}>Today</option>
          <option value="week" ${mf.reportPeriod === "week" ? "selected" : ""}>This Week</option>
          <option value="month" ${mf.reportPeriod === "month" ? "selected" : ""}>This Month</option>
          <option value="year" ${mf.reportPeriod === "year" ? "selected" : ""}>This Year</option>
          <option value="all" ${mf.reportPeriod === "all" ? "selected" : ""}>All Time</option>
          <option value="custom" ${mf.reportPeriod === "custom" ? "selected" : ""}>Custom Date Range</option>
        </select>
        ${mf.reportPeriod === "custom" ? `
          <input type="date" id="mfReportFrom" value="${esc(mf.reportFrom || todayIso())}" />
          <input type="date" id="mfReportTo" value="${esc(mf.reportTo || todayIso())}" />
          <button type="button" class="btn btn-outline btn-sm" data-mf-action="run-report">Run</button>` : ""}
        <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" data-mf-action="export-csv"><i class="fa-solid fa-file-csv"></i> Export CSV</button>
          <button type="button" class="btn btn-primary btn-sm" data-mf-action="export-pdf"><i class="fa-solid fa-file-pdf"></i> Export PDF</button>
        </div>
      </div>

      <div class="card table-card">
        <div class="card-head">
          <h3>${esc(rep.title)}</h3>
          <span class="muted">${(rep.rows || []).length} row(s)</span>
        </div>
        ${!(rep.rows || []).length ? `<div class="empty-state"><i class="fa-solid fa-chart-column"></i><p>Selected report mate data nathi.</p></div>` : `
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr>${(rep.columns || []).map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
              <tbody>${(rep.rows || []).map((r) => `<tr>${r.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
            </table>
          </div>`}
      </div>
    `;
  }

  function exportCurrentReportCsv() {
    const rep = mf.reportData;
    if (!rep) return;
    const lines = [rep.columns.map(csvCell).join(",")];
    (rep.rows || []).forEach((r) => lines.push(r.map(csvCell).join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `AgencyOS_${mf.reportType}_${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("CSV report exported!", "success");
  }

  function exportCurrentReportPdf() {
    const rep = mf.reportData;
    if (!rep) return;
    if (typeof bridge().makeReportPdf === "function") {
      const cols = rep.columns || [];
      bridge().makeReportPdf({
        title: `My Finance — ${rep.title}`,
        range: { label: `Generated: ${todayIso()}` },
        head: cols,
        body: (rep.rows || []).map((r) => r.map((v) => String(v ?? ""))),
        foot: [],
        color: [18, 117, 108],
        footColor: [230, 240, 239],
        landscape: cols.length > 6,
        filename: `AgencyOS_${mf.reportType}_${todayIso()}.pdf`
      });
      return;
    }
    const jspdf = window.jspdf;
    if (!jspdf?.jsPDF) { toast("PDF library loading — thodi var ma try karo.", "error"); return; }
    const doc = new jspdf.jsPDF({ orientation: (rep.columns || []).length > 6 ? "landscape" : "portrait" });
    doc.setFontSize(15);
    doc.setTextColor(10, 46, 44);
    doc.text(`AgencyOS My Finance — ${rep.title}`, 14, 16);
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(`Generated: ${todayIso()}`, 14, 22);
    if (typeof doc.autoTable === "function") {
      doc.autoTable({
        startY: 28,
        head: [rep.columns || []],
        body: (rep.rows || []).map((r) => r.map((v) => String(v ?? ""))),
        styles: { fontSize: 8.5 },
        headStyles: { fillColor: [18, 117, 108] }
      });
    }
    doc.save(`AgencyOS_${mf.reportType}_${todayIso()}.pdf`);
    toast("PDF report exported!", "success");
  }

  /* =========================================================================
     10. FINANCE SETTINGS, OWNER TRANSFERS & AUDIT LOGS
     ========================================================================= */
  function renderSettings() {
    const cats = mf.meta?.categories || [];

    $("#mfBody").innerHTML = `
      <div class="mf-sec-banner">
        <i class="fa-solid fa-shield-halved"></i>
        <div>
          <b>Manual Ledger &amp; Privacy Guard Active</b>
          <div style="font-size:12.5px;margin-top:2px">User-isolated PostgreSQL Row Level Security · Zero bank passwords/OTPs/UPI PINs stored · Immutable reversal &amp; audit logs enabled.</div>
        </div>
      </div>

      <div class="mf-two-col">
        <div class="card">
          <div class="card-head"><h3>Custom Finance Categories</h3></div>
          <form id="mfAddCatForm" class="inline-form" style="flex-wrap:wrap;margin-bottom:14px">
            <select id="mfNewCatScope">
              <option value="personal">Personal</option>
              <option value="family">Family</option>
              <option value="agency">Agency</option>
            </select>
            <select id="mfNewCatKind">
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
            <input type="text" id="mfNewCatName" placeholder="New category name" required />
            <button type="submit" class="btn btn-primary btn-sm">Add</button>
          </form>
          <div style="display:flex;flex-wrap:wrap;gap:6px;max-height:240px;overflow-y:auto">
            ${cats.map((c) => `<span class="mf-chip scope-${esc(c.scope)}">${esc(c.scope)} · ${esc(c.kind)}: ${esc(c.name)}</span>`).join("")}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>Owner Equity &amp; Accounting Shortcuts</h3></div>
          <p class="muted" style="margin-bottom:14px">Record Owner Contributions or Owner Withdrawals separately from normal business Revenue/Expense.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button type="button" class="btn btn-outline" data-mf-action="owner-contrib"><i class="fa-solid fa-circle-plus"></i> Owner Contribution</button>
            <button type="button" class="btn btn-outline" data-mf-action="owner-withdraw"><i class="fa-solid fa-circle-minus"></i> Owner Withdrawal</button>
          </div>
        </div>
      </div>

      <div class="card table-card" style="margin-top:18px">
        <div class="card-head"><h3>Immutable Finance Audit Trail (${mf.auditLogs.length})</h3></div>
        ${!mf.auditLogs.length ? `<div class="empty-state"><i class="fa-solid fa-clipboard-list"></i><p>No audit log events yet.</p></div>` : `
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>Timestamp</th><th>Action</th><th>Entity</th><th>Summary</th></tr></thead>
              <tbody>
                ${mf.auditLogs.map((l) => `
                  <tr>
                    <td>${fmtDate(l.created_at)}</td>
                    <td><span class="mf-chip scope-agency">${esc(l.action)}</span></td>
                    <td>${esc(l.entity_type)}</td>
                    <td>${esc(l.summary)}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>`}
      </div>
    `;

    $("#mfAddCatForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/my-finance/categories", {
          method: "POST",
          body: JSON.stringify({
            scope: $("#mfNewCatScope").value,
            kind: $("#mfNewCatKind").value,
            name: $("#mfNewCatName").value
          })
        });
        toast("Category added!", "success");
        await loadBundle(true);
        renderSettings();
      } catch (err) { toast(err.message, "error"); }
    });
  }

  /* =========================================================================
     MODALS & FORMS
     ========================================================================= */
  function openMfModal({ title, subtitle = "", saveLabel = "Save", context, html }) {
    mf.modalContext = context;
    mf.pendingAttachment = null;
    $("#mfModalTitle").textContent = title;
    $("#mfModalSubtitle").textContent = subtitle;
    const saveBtn = $("#saveMfModalBtn");
    if (saveLabel === false) {
      saveBtn.hidden = true;
      saveBtn.innerHTML = "";
    } else {
      saveBtn.hidden = false;
      saveBtn.innerHTML = `<i class="fa-solid fa-check"></i> ${esc(saveLabel)}`;
    }
    $("#mfModalFields").innerHTML = html;
    $("#mfModalOverlay").hidden = false;
  }

  function closeMfModal() {
    $("#mfModalOverlay").hidden = true;
    $("#mfModalFields").innerHTML = "";
    mf.modalContext = null;
    mf.pendingAttachment = null;
  }

  function openAccountModal(acct = null, defaultType = "bank_savings") {
    const a = acct || {};
    const isEdit = Boolean(a.id);
    openMfModal({
      title: isEdit ? "Edit Financial Account" : "Add Bank / Cash Account",
      subtitle: "Manual balance tracking only — never enter banking passwords, OTPs, or UPI PINs.",
      saveLabel: isEdit ? "Update Account" : "Create Account",
      context: { kind: isEdit ? "edit_account" : "new_account", id: a.id || null },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Bank / Institution Name</label><input id="mfAccBank" value="${esc(a.bank_name || "")}" placeholder="e.g. HDFC Bank / Cash Wallet" /></div>
          <div class="form-group"><label>Account Nickname *</label><input id="mfAccNick" required value="${esc(a.nickname || "")}" placeholder="e.g. HDFC Primary" /></div>
          <div class="form-group">
            <label>Account Type</label>
            <select id="mfAccType">
              ${Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${(a.account_type || defaultType) === k ? "selected" : ""}>${v}</option>`).join("")}
            </select>
          </div>
          <div class="form-group"><label>Account Holder</label><input id="mfAccHolder" value="${esc(a.account_holder || bridge().getMe?.()?.name || "")}" /></div>
          <div class="form-group"><label>Opening Balance (₹)</label><input type="number" step="0.01" id="mfAccBal" value="${esc(a.opening_balance ?? 0)}" /></div>
          <div class="form-group"><label>Opening Date</label><input type="date" id="mfAccDate" value="${esc(a.opening_date ? String(a.opening_date).slice(0, 10) : todayIso())}" /></div>
          <div class="form-group">
            <label>Status</label>
            <select id="mfAccStatus">
              <option value="active" ${(a.status || "active") === "active" ? "selected" : ""}>Active</option>
              <option value="inactive" ${a.status === "inactive" ? "selected" : ""}>Inactive</option>
              <option value="closed" ${a.status === "closed" ? "selected" : ""}>Closed</option>
            </select>
          </div>
          <div class="form-group" style="justify-content:end"><label><input type="checkbox" id="mfAccDefault" ${a.is_default ? "checked" : ""} /> Default Account</label></div>
          <div class="form-group full"><label>Notes</label><textarea id="mfAccNotes" rows="2">${esc(a.notes || "")}</textarea></div>
        </div>`
    });
  }

  function openReconcileModal(accountId) {
    const acc = (mf.accounts || []).find((a) => a.id === accountId);
    if (!acc) return;
    openMfModal({
      title: `Reconcile ${acc.nickname}`,
      subtitle: `Current ledger balance: ${fmtMoney(acc.current_balance)}. Enter actual statement / cash count.`,
      saveLabel: "Reconcile Balance",
      context: { kind: "reconcile", id: acc.id },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Actual Statement / Cash Balance (₹) *</label><input type="number" step="0.01" id="mfRecActual" required value="${esc(acc.current_balance)}" /></div>
          <div class="form-group"><label>Reconciliation Date</label><input type="date" id="mfRecDate" value="${todayIso()}" /></div>
          <div class="form-group full"><label>Notes</label><input id="mfRecNotes" value="Manual balance reconciliation" /></div>
        </div>`
    });
  }

  function openTransferModal() {
    if ((mf.accounts || []).filter((a) => a.status !== "closed").length < 2) {
      toast("Transfer mate ochha ma ochha 2 active accounts (e.g. Bank + Cash) create karo.", "error");
      return;
    }
    openMfModal({
      title: "Internal Transfer / Cash Deposit / Withdrawal",
      subtitle: "Internal transfers update both accounts without inflating income or expenses.",
      saveLabel: "Complete Transfer",
      context: { kind: "transfer" },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>From Account *</label><select id="mfTrFrom" required>${activeAccountOptions()}</select></div>
          <div class="form-group"><label>To Account *</label><select id="mfTrTo" required>${activeAccountOptions()}</select></div>
          <div class="form-group"><label>Amount (₹) *</label><input type="number" min="0.01" step="0.01" id="mfTrAmt" required /></div>
          <div class="form-group">
            <label>Transfer Kind</label>
            <select id="mfTrKind">
              <option value="bank_transfer">Bank-to-Bank Transfer</option>
              <option value="cash_withdrawal">Cash Withdrawal (ATM / Self)</option>
              <option value="cash_deposit">Cash Deposit to Bank</option>
              <option value="internal">Internal Adjustment</option>
            </select>
          </div>
          <div class="form-group"><label>Date</label><input type="date" id="mfTrDate" value="${todayIso()}" /></div>
          <div class="form-group"><label>Notes</label><input id="mfTrNotes" placeholder="Optional note…" /></div>
        </div>`
    });
  }

  function openTxModal(opts = {}) {
    const editing = opts.tx || null;
    const txType = editing ? editing.tx_type : (opts.txType || "expense");
    const scope = editing ? editing.scope : (opts.scope || "personal");
    const kind = txType === "income" || txType === "owner_contribution" ? "income" : "expense";
    const defAcc = mf.accounts.find((a) => a.is_default)?.id || mf.accounts[0]?.id || "";
    const accId = editing ? editing.account_id : defAcc;

    openMfModal({
      title: editing ? "Edit Transaction" : "Add Financial Transaction",
      subtitle: "Completed entries automatically update the selected account balance.",
      saveLabel: editing ? "Update Transaction" : "Save Transaction",
      context: { kind: editing ? "edit_tx" : "new_tx", id: editing?.id || null },
      html: `
        <div class="form-grid">
          <div class="form-group">
            <label>Transaction Type</label>
            <select id="mfTxMType" ${editing ? "disabled" : ""}>
              <option value="expense" ${txType === "expense" ? "selected" : ""}>Expense</option>
              <option value="income" ${txType === "income" ? "selected" : ""}>Income</option>
              <option value="owner_contribution" ${txType === "owner_contribution" ? "selected" : ""}>Owner Contribution</option>
              <option value="owner_withdrawal" ${txType === "owner_withdrawal" ? "selected" : ""}>Owner Withdrawal</option>
            </select>
          </div>
          <div class="form-group">
            <label>Scope *</label>
            <select id="mfTxMScope">
              <option value="personal" ${scope === "personal" ? "selected" : ""}>Personal</option>
              <option value="family" ${scope === "family" ? "selected" : ""}>Family</option>
              <option value="agency" ${scope === "agency" ? "selected" : ""}>Agency</option>
            </select>
          </div>
          <div class="form-group full"><label>Title *</label><input id="mfTxMTitle" required value="${esc(editing?.title || "")}" placeholder="e.g. Lunch, Petrol, Freelance Project, Monthly Salary" /></div>
          <div class="form-group"><label>Amount (₹) *</label><input type="number" min="0.01" step="0.01" id="mfTxMAmt" required value="${esc(editing?.amount ?? "")}" /></div>
          <div class="form-group"><label>Account *</label><select id="mfTxMAcc" required>${activeAccountOptions(accId)}</select></div>
          <div class="form-group"><label>Category *</label><select id="mfTxMCat">${categoryOptions(kind, scope, editing?.category || "")}</select></div>
          <div class="form-group"><label>Date *</label><input type="date" id="mfTxMDate" required value="${esc(editing?.tx_date ? String(editing.tx_date).slice(0, 10) : todayIso())}" /></div>
          <div class="form-group"><label>Paid To / Received From</label><input id="mfTxMParty" value="${esc(editing?.counterparty || "")}" placeholder="Person / Vendor / Client" /></div>
          <div class="form-group">
            <label>Income Source</label>
            <select id="mfTxMSource">
              <option value="">—</option>
              ${(mf.meta?.incomeSources || []).map((s) => `<option value="${esc(s)}" ${(editing?.source || "") === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label>Payment Method</label>
            <select id="mfTxMMethod">
              ${(mf.meta?.paymentMethods || ["UPI", "Bank Transfer", "Cash", "Card", "Cheque"]).map((m) => `<option value="${esc(m)}" ${(editing?.payment_method || "UPI") === m ? "selected" : ""}>${esc(m)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label>Status</label>
            <select id="mfTxMStatus">
              <option value="completed" ${(editing?.status || "completed") === "completed" ? "selected" : ""}>Completed</option>
              <option value="pending" ${editing?.status === "pending" ? "selected" : ""}>Pending</option>
            </select>
          </div>
          <div class="form-group">
            <label><input type="checkbox" id="mfTxMRec" ${editing?.is_recurring ? "checked" : ""} /> Recurring Monthly Entry</label>
            <select id="mfTxMRule">
              <option value="monthly" ${(editing?.recurring_rule || "monthly") === "monthly" ? "selected" : ""}>Monthly</option>
              <option value="weekly" ${editing?.recurring_rule === "weekly" ? "selected" : ""}>Weekly</option>
              <option value="yearly" ${editing?.recurring_rule === "yearly" ? "selected" : ""}>Yearly</option>
            </select>
          </div>
          <div class="form-group full"><label>Description</label><input id="mfTxMDesc" value="${esc(editing?.description || "")}" /></div>
          <div class="form-group full"><label>Bill / Receipt Attachment</label><input type="file" id="mfTxMFile" accept="image/*,.pdf" /></div>
          <div class="form-group full"><label>Notes</label><textarea id="mfTxMNotes" rows="2">${esc(editing?.notes || "")}</textarea></div>
        </div>`
    });

    const refreshCats = () => {
      const tp = $("#mfTxMType")?.value || "expense";
      const k = tp === "income" || tp === "owner_contribution" ? "income" : "expense";
      const sc = $("#mfTxMScope")?.value || "personal";
      const catSel = $("#mfTxMCat");
      if (catSel) catSel.innerHTML = categoryOptions(k, sc);
    };
    $("#mfTxMType")?.addEventListener("change", refreshCats);
    $("#mfTxMScope")?.addEventListener("change", refreshCats);
    $("#mfTxMFile")?.addEventListener("change", async (e) => {
      try { mf.pendingAttachment = await readFileAsDataUrl(e.target.files?.[0]); }
      catch (err) { toast(err.message, "error"); e.target.value = ""; }
    });
  }

  function openSalaryModal(sal = null) {
    const s = sal || {};
    const defAcc = s.account_id || mf.accounts.find((a) => a.account_type !== "cash")?.id || mf.accounts[0]?.id || "";
    openMfModal({
      title: sal ? "Edit Salary Record" : "Add Monthly Salary Record",
      subtitle: "Net Salary = Gross Salary + Bonus + Incentives − (PF + PT + Other Deductions)",
      saveLabel: sal ? "Update Salary" : "Save Salary",
      context: { kind: sal ? "edit_salary" : "new_salary", id: s.id || null },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Company Name *</label><input id="mfSalComp" required value="${esc(s.company_name || "")}" placeholder="e.g. Dasev / Tech Corp" /></div>
          <div class="form-group"><label>Employee Name</label><input id="mfSalEmp" value="${esc(s.employee_name || bridge().getMe?.()?.name || "")}" /></div>
          <div class="form-group"><label>Salary Month *</label><input type="month" id="mfSalMonth" required value="${esc(s.salary_month || currentMonthIso())}" /></div>
          <div class="form-group"><label>Basic Salary (₹)</label><input type="number" step="0.01" id="mfSalBasic" value="${esc(s.basic_salary ?? 0)}" /></div>
          <div class="form-group"><label>Gross Salary (₹) *</label><input type="number" step="0.01" id="mfSalGross" required value="${esc(s.gross_salary ?? 0)}" /></div>
          <div class="form-group"><label>Bonus (₹)</label><input type="number" step="0.01" id="mfSalBonus" value="${esc(s.bonus ?? 0)}" /></div>
          <div class="form-group"><label>Incentives (₹)</label><input type="number" step="0.01" id="mfSalInc" value="${esc(s.incentives ?? 0)}" /></div>
          <div class="form-group"><label>PF Deduction (₹)</label><input type="number" step="0.01" id="mfSalPf" value="${esc(s.pf_deduction ?? 0)}" /></div>
          <div class="form-group"><label>PT Deduction (₹)</label><input type="number" step="0.01" id="mfSalPt" value="${esc(s.pt_deduction ?? 0)}" /></div>
          <div class="form-group"><label>Other Deductions (₹)</label><input type="number" step="0.01" id="mfSalOther" value="${esc(s.other_deductions ?? 0)}" /></div>
          <div class="form-group">
            <label>Payment Status</label>
            <select id="mfSalStatus">
              <option value="pending" ${(s.payment_status || "pending") === "pending" ? "selected" : ""}>Pending (Earned)</option>
              <option value="received" ${s.payment_status === "received" ? "selected" : ""}>Received (Credited to Bank)</option>
            </select>
          </div>
          <div class="form-group"><label>Credit Bank Account</label><select id="mfSalAcc">${activeAccountOptions(defAcc)}</select></div>
          <div class="form-group"><label>Expected Credit Date</label><input type="date" id="mfSalExpDate" value="${esc(s.expected_credit_date ? String(s.expected_credit_date).slice(0, 10) : "")}" /></div>
          <div class="form-group"><label>Actual Credit Date</label><input type="date" id="mfSalActDate" value="${esc(s.actual_credit_date ? String(s.actual_credit_date).slice(0, 10) : "")}" /></div>
          <div class="form-group full"><label>Salary Slip Upload</label><input type="file" id="mfSalFile" accept="image/*,.pdf" /></div>
          <div class="form-group full"><label>Notes</label><textarea id="mfSalNotes" rows="2">${esc(s.notes || "")}</textarea></div>
        </div>
        <div class="mf-salary-preview"><span>Calculated Net Salary</span><b id="mfSalNetPreview">₹0</b></div>`
    });

    const recalc = () => {
      const n = (id) => Number(document.getElementById(id)?.value) || 0;
      const net = n("mfSalGross") + n("mfSalBonus") + n("mfSalInc") - n("mfSalPf") - n("mfSalPt") - n("mfSalOther");
      const el = document.getElementById("mfSalNetPreview");
      if (el) el.textContent = fmtMoney(Math.max(0, net));
    };
    ["mfSalGross", "mfSalBonus", "mfSalInc", "mfSalPf", "mfSalPt", "mfSalOther"].forEach((id) => document.getElementById(id)?.addEventListener("input", recalc));
    recalc();
    $("#mfSalFile")?.addEventListener("change", async (e) => {
      try { mf.pendingAttachment = await readFileAsDataUrl(e.target.files?.[0]); }
      catch (err) { toast(err.message, "error"); e.target.value = ""; }
    });
  }

  function openMarkSalaryReceivedModal(salId) {
    const defAcc = mf.accounts.find((a) => a.account_type !== "cash")?.id || mf.accounts[0]?.id || "";
    openMfModal({
      title: "Mark Salary Received",
      subtitle: "Crediting net salary into your selected bank account.",
      saveLabel: "Credit Salary",
      context: { kind: "mark_salary_received", id: salId },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Credit Bank Account *</label><select id="mfSalRecvAcc" required>${activeAccountOptions(defAcc)}</select></div>
          <div class="form-group"><label>Actual Credit Date *</label><input type="date" id="mfSalRecvDate" required value="${todayIso()}" /></div>
        </div>`
    });
  }

  function openLoanModal(direction = "given") {
    const defAcc = mf.accounts[0]?.id || "";
    openMfModal({
      title: direction === "given" ? "Record Money Given (Receivable)" : "Record Money Taken (Payable)",
      subtitle: direction === "given" ? "Decreases account balance and creates a Receivable (NOT an expense)." : "Increases account balance and creates a Payable (NOT income).",
      saveLabel: "Save Record",
      context: { kind: "new_loan", direction },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Person Name *</label><input id="mfLoanPerson" required placeholder="e.g. Rohan Bhai" /></div>
          <div class="form-group"><label>Phone Number</label><input id="mfLoanPhone" type="tel" /></div>
          <div class="form-group"><label>Principal Amount (₹) *</label><input type="number" min="0.01" step="0.01" id="mfLoanAmt" required /></div>
          <div class="form-group"><label>Payment Account *</label><select id="mfLoanAcc" required>${activeAccountOptions(defAcc)}</select></div>
          <div class="form-group"><label>Transaction Date *</label><input type="date" id="mfLoanDate" required value="${todayIso()}" /></div>
          <div class="form-group"><label>Due Date</label><input type="date" id="mfLoanDue" /></div>
          <div class="form-group full"><label>Notes</label><textarea id="mfLoanNotes" rows="2"></textarea></div>
        </div>`
    });
  }

  function openLoanPaymentModal(loanId) {
    const loan = (mf.loans || []).find((l) => l.id === loanId);
    if (!loan) return;
    const defAcc = loan.account_id || mf.accounts[0]?.id || "";
    openMfModal({
      title: loan.direction === "given" ? `Recover Money from ${loan.person_name}` : `Repay Money to ${loan.person_name}`,
      subtitle: `Remaining balance: ${fmtMoney(loan.remaining_amount)}. Partial or full settlement supported.`,
      saveLabel: loan.direction === "given" ? "Record Recovery" : "Record Repayment",
      context: { kind: "loan_payment", id: loan.id },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Amount (₹) *</label><input type="number" min="0.01" step="0.01" max="${esc(loan.remaining_amount)}" id="mfLpAmt" required value="${esc(loan.remaining_amount)}" /></div>
          <div class="form-group"><label>Account *</label><select id="mfLpAcc" required>${activeAccountOptions(defAcc)}</select></div>
          <div class="form-group"><label>Date *</label><input type="date" id="mfLpDate" required value="${todayIso()}" /></div>
          <div class="form-group"><label>Method</label><select id="mfLpMethod"><option>UPI</option><option>Bank Transfer</option><option>Cash</option></select></div>
          <div class="form-group full"><label>Notes</label><input id="mfLpNotes" placeholder="Installment / Settlement note…" /></div>
        </div>`
    });
  }

  function openBudgetModal() {
    openMfModal({
      title: "Set Monthly / Category Budget",
      subtitle: "Track actual spending vs planned budget automatically.",
      saveLabel: "Save Budget",
      context: { kind: "new_budget" },
      html: `
        <div class="form-grid">
          <div class="form-group"><label>Scope</label><select id="mfBudScope"><option value="personal">Personal</option><option value="family">Family</option><option value="agency">Agency</option></select></div>
          <div class="form-group"><label>Category *</label><select id="mfBudCat">${categoryOptions("expense", "personal")}</select></div>
          <div class="form-group"><label>Month (or "recurring")</label><input id="mfBudMonth" value="${esc(mf.budgetMonth)}" /></div>
          <div class="form-group"><label>Budget Limit (₹) *</label><input type="number" min="1" step="1" id="mfBudAmt" required /></div>
          <div class="form-group full"><label>Notes</label><input id="mfBudNotes" /></div>
        </div>`
    });
    $("#mfBudScope")?.addEventListener("change", () => {
      $("#mfBudCat").innerHTML = categoryOptions("expense", $("#mfBudScope").value);
    });
  }

  function openGoalModal() {
    openMfModal({
      title: "Create Savings Goal",
      subtitle: "Track Monthly Savings, Emergency Fund, Personal or Family goals.",
      saveLabel: "Save Goal",
      context: { kind: "new_goal" },
      html: `
        <div class="form-grid">
          <div class="form-group full"><label>Goal Title *</label><input id="mfGoalTitle" required placeholder="e.g. Emergency Fund 6 Months" /></div>
          <div class="form-group">
            <label>Goal Type</label>
            <select id="mfGoalType">
              <option value="emergency_fund">Emergency Fund</option>
              <option value="monthly_goal">Monthly Savings Goal</option>
              <option value="personal_savings">Personal Savings</option>
              <option value="family_savings">Family Savings</option>
            </select>
          </div>
          <div class="form-group"><label>Target Amount (₹) *</label><input type="number" min="1" step="1" id="mfGoalTarget" required /></div>
          <div class="form-group"><label>Already Saved (₹)</label><input type="number" min="0" step="1" id="mfGoalCur" value="0" /></div>
          <div class="form-group"><label>Target Date</label><input type="date" id="mfGoalDate" /></div>
          <div class="form-group full"><label>Linked Account</label><select id="mfGoalAcc">${activeAccountOptions()}</select></div>
        </div>`
    });
  }

  function openGoalContributeModal(goalId) {
    openMfModal({
      title: "Add Savings Contribution",
      subtitle: "Increases goal progress immediately.",
      saveLabel: "Add Contribution",
      context: { kind: "goal_contribute", id: goalId },
      html: `<div class="form-group"><label>Amount (₹) *</label><input type="number" min="1" step="1" id="mfGoalAddAmt" required /></div>`
    });
  }

  async function openAgencySyncModal() {
    if (!mf.meta?.canAgencySync) { toast("Agency Payments permission jaruri che.", "error"); return; }
    try {
      const res = await api("/api/my-finance/agency-sync/candidates");
      const items = res.items || [];
      const pending = items.filter((i) => !i.alreadySynced);
      const defAcc = mf.accounts.find((a) => a.account_type !== "cash")?.id || mf.accounts[0]?.id || "";
      openMfModal({
        title: "Sync AgencyOS Payments → My Finance",
        subtitle: `${pending.length} pending · ${res.syncedCount} already synced (idempotent protection blocks duplicates)`,
        saveLabel: pending.length ? `Sync Selected (${pending.length})` : false,
        context: { kind: "agency_sync" },
        html: `
          <div class="form-group"><label>Receive Into Agency / Bank Account *</label><select id="mfSyncAcc" required>${activeAccountOptions(defAcc)}</select></div>
          <div class="mf-sync-list">
            ${!items.length ? `<div class="muted">No AgencyOS payments, packages or job receipts found.</div>` : items.map((it) => `
              <div class="mf-sync-row ${it.alreadySynced ? "is-synced" : ""}">
                <label>
                  <input type="checkbox" class="mf-sync-chk" data-reftype="${esc(it.sourceRefType)}" data-refid="${esc(it.sourceRefId)}" ${it.alreadySynced ? "disabled" : "checked"} />
                  <span><b>${esc(it.title)}</b><div class="cell-sub">${fmtDate(it.txDate)} · ${esc(it.category)} · ${esc(it.sourceRefType)}</div></span>
                </label>
                <div><b>${fmtMoney(it.amount)}</b><div class="cell-sub">${it.alreadySynced ? "Synced ✓" : "Pending"}</div></div>
              </div>`).join("")}
          </div>`
      });
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function openAccountLedgerDrawer(accountId) {
    try {
      const data = await api(`/api/my-finance/accounts/${encodeURIComponent(accountId)}/transactions`);
      $("#mfDrawerTitle").textContent = `${data.account.nickname} — Account Ledger`;
      $("#mfDrawerSubtitle").textContent = `${data.account.bank_name || ""} · Balance: ${fmtMoney(data.account.current_balance)}`;
      $("#mfDrawerBody").innerHTML = renderTxTableHtml(data.transactions || []);
      $("#mfDrawerOverlay").hidden = false;
    } catch (err) {
      toast(err.message, "error");
    }
  }

  /* =========================================================================
     FORM SUBMIT HANDLERS & EVENT DELEGATION
     ========================================================================= */
  async function handleModalSubmit(e) {
    e.preventDefault();
    const ctx = mf.modalContext;
    if (!ctx) return;
    try {
      if (ctx.kind === "new_account" || ctx.kind === "edit_account") {
        const payload = {
          bankName: $("#mfAccBank").value,
          nickname: $("#mfAccNick").value,
          accountType: $("#mfAccType").value,
          accountHolder: $("#mfAccHolder").value,
          openingBalance: Number($("#mfAccBal").value || 0),
          openingDate: $("#mfAccDate").value,
          status: $("#mfAccStatus").value,
          isDefault: $("#mfAccDefault").checked,
          notes: $("#mfAccNotes").value
        };
        if (ctx.kind === "new_account") await api("/api/my-finance/accounts", { method: "POST", body: JSON.stringify(payload) });
        else await api(`/api/my-finance/accounts/${ctx.id}`, { method: "PUT", body: JSON.stringify(payload) });
        toast("Account saved!", "success");
      } else if (ctx.kind === "reconcile") {
        const res = await api(`/api/my-finance/accounts/${ctx.id}/reconcile`, {
          method: "POST",
          body: JSON.stringify({ actualBalance: Number($("#mfRecActual").value), date: $("#mfRecDate").value, notes: $("#mfRecNotes").value })
        });
        toast(res.adjusted ? `Reconciled balance by ${fmtMoney(res.diff)}` : "Balance already matches statement!", "success");
      } else if (ctx.kind === "transfer") {
        await api("/api/my-finance/transfers", {
          method: "POST",
          body: JSON.stringify({
            fromAccountId: $("#mfTrFrom").value,
            toAccountId: $("#mfTrTo").value,
            amount: Number($("#mfTrAmt").value),
            transferKind: $("#mfTrKind").value,
            date: $("#mfTrDate").value,
            notes: $("#mfTrNotes").value
          })
        });
        toast("Transfer completed!", "success");
      } else if (ctx.kind === "new_tx" || ctx.kind === "edit_tx") {
        const payload = {
          txType: $("#mfTxMType").value,
          scope: $("#mfTxMScope").value,
          title: $("#mfTxMTitle").value,
          amount: Number($("#mfTxMAmt").value),
          accountId: $("#mfTxMAcc").value,
          category: $("#mfTxMCat").value,
          txDate: $("#mfTxMDate").value,
          counterparty: $("#mfTxMParty").value,
          source: $("#mfTxMSource").value,
          paymentMethod: $("#mfTxMMethod").value,
          status: $("#mfTxMStatus").value,
          isRecurring: $("#mfTxMRec")?.checked || false,
          recurringRule: $("#mfTxMRec")?.checked ? ($("#mfTxMRule")?.value || "monthly") : "",
          description: $("#mfTxMDesc").value,
          notes: $("#mfTxMNotes").value,
          attachment: mf.pendingAttachment
        };
        if (ctx.kind === "new_tx") await api("/api/my-finance/transactions", { method: "POST", body: JSON.stringify(payload) });
        else await api(`/api/my-finance/transactions/${ctx.id}`, { method: "PUT", body: JSON.stringify(payload) });
        toast("Transaction saved!", "success");
      } else if (ctx.kind === "new_salary" || ctx.kind === "edit_salary") {
        const payload = {
          companyName: $("#mfSalComp").value,
          employeeName: $("#mfSalEmp").value,
          salaryMonth: $("#mfSalMonth").value,
          basicSalary: Number($("#mfSalBasic").value || 0),
          grossSalary: Number($("#mfSalGross").value || 0),
          bonus: Number($("#mfSalBonus").value || 0),
          incentives: Number($("#mfSalInc").value || 0),
          pfDeduction: Number($("#mfSalPf").value || 0),
          ptDeduction: Number($("#mfSalPt").value || 0),
          otherDeductions: Number($("#mfSalOther").value || 0),
          paymentStatus: $("#mfSalStatus").value,
          accountId: $("#mfSalAcc").value || null,
          expectedCreditDate: $("#mfSalExpDate").value || null,
          actualCreditDate: $("#mfSalActDate").value || null,
          slipAttachment: mf.pendingAttachment,
          notes: $("#mfSalNotes").value
        };
        if (ctx.kind === "new_salary") await api("/api/my-finance/salaries", { method: "POST", body: JSON.stringify(payload) });
        else await api(`/api/my-finance/salaries/${ctx.id}`, { method: "PUT", body: JSON.stringify(payload) });
        toast("Salary record saved!", "success");
      } else if (ctx.kind === "mark_salary_received") {
        await api(`/api/my-finance/salaries/${ctx.id}/mark-received`, {
          method: "POST",
          body: JSON.stringify({ accountId: $("#mfSalRecvAcc").value, actualCreditDate: $("#mfSalRecvDate").value })
        });
        toast("Salary marked received & credited!", "success");
      } else if (ctx.kind === "new_loan") {
        await api("/api/my-finance/loans", {
          method: "POST",
          body: JSON.stringify({
            direction: ctx.direction,
            personName: $("#mfLoanPerson").value,
            phone: $("#mfLoanPhone").value,
            principalAmount: Number($("#mfLoanAmt").value),
            accountId: $("#mfLoanAcc").value,
            loanDate: $("#mfLoanDate").value,
            dueDate: $("#mfLoanDue").value || null,
            notes: $("#mfLoanNotes").value
          })
        });
        toast("Lending / borrowing record saved!", "success");
      } else if (ctx.kind === "loan_payment") {
        await api(`/api/my-finance/loans/${ctx.id}/payments`, {
          method: "POST",
          body: JSON.stringify({
            amount: Number($("#mfLpAmt").value),
            accountId: $("#mfLpAcc").value,
            paymentDate: $("#mfLpDate").value,
            paymentMethod: $("#mfLpMethod").value,
            notes: $("#mfLpNotes").value
          })
        });
        toast("Settlement payment recorded!", "success");
      } else if (ctx.kind === "new_budget") {
        await api("/api/my-finance/budgets", {
          method: "POST",
          body: JSON.stringify({
            scope: $("#mfBudScope").value,
            category: $("#mfBudCat").value,
            monthKey: $("#mfBudMonth").value,
            budgetAmount: Number($("#mfBudAmt").value),
            notes: $("#mfBudNotes").value
          })
        });
        toast("Budget saved!", "success");
      } else if (ctx.kind === "new_goal") {
        await api("/api/my-finance/goals", {
          method: "POST",
          body: JSON.stringify({
            title: $("#mfGoalTitle").value,
            goalType: $("#mfGoalType").value,
            targetAmount: Number($("#mfGoalTarget").value),
            currentAmount: Number($("#mfGoalCur").value || 0),
            targetDate: $("#mfGoalDate").value || null,
            linkedAccountId: $("#mfGoalAcc").value || null
          })
        });
        toast("Savings goal created!", "success");
      } else if (ctx.kind === "goal_contribute") {
        await api(`/api/my-finance/goals/${ctx.id}/contribute`, {
          method: "POST",
          body: JSON.stringify({ amount: Number($("#mfGoalAddAmt").value) })
        });
        toast("Goal contribution added!", "success");
      } else if (ctx.kind === "agency_sync") {
        const refs = [...document.querySelectorAll(".mf-sync-chk:checked")].map((c) => ({ sourceRefType: c.dataset.reftype, sourceRefId: c.dataset.refid }));
        const out = await api("/api/my-finance/agency-sync", {
          method: "POST",
          body: JSON.stringify({ accountId: $("#mfSyncAcc").value, refs })
        });
        toast(`Synced ${out.syncedCount} payment(s) (${fmtMoney(out.syncedAmount)})${out.skippedDuplicates ? `, ${out.skippedDuplicates} duplicates skipped` : ""}.`, "success");
      }

      closeMfModal();
      await loadBundle(true);
      await render(mf.tab);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function handleBodyClick(e) {
    const goEl = e.target.closest("[data-mf-goto]");
    if (goEl) {
      const t = goEl.dataset.mfGoto;
      const nextHash = `#my-finance/${t}`;
      if (window.location.hash === nextHash) render(t);
      else window.location.hash = nextHash;
      return;
    }

    const periodBtn = e.target.closest("[data-mf-period]");
    if (periodBtn) { mf.period = periodBtn.dataset.mfPeriod; render("overview"); return; }

    const scopeBtn = e.target.closest("[data-mf-scope]");
    if (scopeBtn) { mf.scopeFilter = scopeBtn.dataset.mfScope; render("overview"); return; }

    const expScopeBtn = e.target.closest("[data-mf-expscope]");
    if (expScopeBtn) { mf.expScopeFilter = expScopeBtn.dataset.mfExpscope; render("expenses"); return; }

    const lendTab = e.target.closest("[data-mf-lendtab]");
    if (lendTab) { mf.lendingTab = lendTab.dataset.mfLendtab; render("lending"); return; }

    const ledgerCard = e.target.closest("[data-mf-ledger]");
    if (ledgerCard) { openAccountLedgerDrawer(ledgerCard.dataset.mfLedger); return; }

    const recBtn = e.target.closest("[data-mf-reconcile]");
    if (recBtn) { openReconcileModal(recBtn.dataset.mfReconcile); return; }

    const editAcctBtn = e.target.closest("[data-mf-edit-account]");
    if (editAcctBtn) {
      const a = mf.accounts.find((x) => x.id === editAcctBtn.dataset.mfEditAccount);
      if (a) openAccountModal(a);
      return;
    }

    const editTxBtn = e.target.closest("[data-mf-edit-tx]");
    if (editTxBtn) {
      const t = (mf.transactions || mf.dashboard?.recentTransactions || []).find((x) => x.id === editTxBtn.dataset.mfEditTx);
      if (t) openTxModal({ tx: t });
      return;
    }

    const revTxBtn = e.target.closest("[data-mf-reverse-tx]");
    if (revTxBtn) {
      const id = revTxBtn.dataset.mfReverseTx;
      const act = async () => {
        try {
          await api(`/api/my-finance/transactions/${encodeURIComponent(id)}/reverse`, { method: "POST", body: JSON.stringify({ reason: "Reversed from ledger" }) });
          toast("Transaction reversed cleanly & audit entry saved.", "success");
          await loadBundle(true);
          await render(mf.tab);
        } catch (err) { toast(err.message, "error"); }
      };
      if (bridge().openConfirm) bridge().openConfirm("Reverse transaction?", "Aa transaction reverse thashe, original entry audit history sathe 'reversed' mark thashe ane account balance update thashe.", act, "Reverse", false);
      else await act();
      return;
    }

    const salRecvBtn = e.target.closest("[data-mf-sal-recv]");
    if (salRecvBtn) { openMarkSalaryReceivedModal(salRecvBtn.dataset.mfSalRecv); return; }

    const salEditBtn = e.target.closest("[data-mf-sal-edit]");
    if (salEditBtn) {
      const s = mf.salaries.find((x) => x.id === salEditBtn.dataset.mfSalEdit);
      if (s) openSalaryModal(s);
      return;
    }

    const loanPayBtn = e.target.closest("[data-mf-loan-pay]");
    if (loanPayBtn) { openLoanPaymentModal(loanPayBtn.dataset.mfLoanPay); return; }

    const delBudgetBtn = e.target.closest("[data-mf-del-budget]");
    if (delBudgetBtn) {
      try { await api(`/api/my-finance/budgets/${delBudgetBtn.dataset.mfDelBudget}`, { method: "DELETE" }); toast("Budget removed.", "success"); await loadBundle(true); render("savings"); }
      catch (err) { toast(err.message, "error"); }
      return;
    }

    const goalAddBtn = e.target.closest("[data-mf-goal-add]");
    if (goalAddBtn) { openGoalContributeModal(goalAddBtn.dataset.mfGoalAdd); return; }

    const delGoalBtn = e.target.closest("[data-mf-del-goal]");
    if (delGoalBtn) {
      try { await api(`/api/my-finance/goals/${delGoalBtn.dataset.mfDelGoal}`, { method: "DELETE" }); toast("Goal removed.", "success"); await loadBundle(true); render("savings"); }
      catch (err) { toast(err.message, "error"); }
      return;
    }

    const actionEl = e.target.closest("[data-mf-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.mfAction;
    if (action === "apply-custom-range") {
      mf.from = $("#mfDashFrom")?.value || "";
      mf.to = $("#mfDashTo")?.value || "";
      render("overview");
    } else if (action === "new-account") openAccountModal(null, "bank_savings");
    else if (action === "new-cash-account") openAccountModal({ nickname: "Cash Wallet", bank_name: "Cash in Hand" }, "cash");
    else if (action === "open-transfer") openTransferModal();
    else if (action === "quick-add") openTxModal({ txType: "expense", scope: "personal" });
    else if (action === "new-income") openTxModal({ txType: "income", scope: "personal" });
    else if (action === "new-expense") openTxModal({ txType: "expense", scope: mf.expScopeFilter !== "all" ? mf.expScopeFilter : "personal" });
    else if (action === "family-income") openTxModal({ txType: "income", scope: "family" });
    else if (action === "family-expense") openTxModal({ txType: "expense", scope: "family" });
    else if (action === "owner-contrib") openTxModal({ txType: "owner_contribution", scope: "agency" });
    else if (action === "owner-withdraw") openTxModal({ txType: "owner_withdrawal", scope: "agency" });
    else if (action === "open-agency-sync") openAgencySyncModal();
    else if (action === "new-salary") openSalaryModal(null);
    else if (action === "new-loan-given") openLoanModal("given");
    else if (action === "new-loan-taken") openLoanModal("taken");
    else if (action === "new-budget") openBudgetModal();
    else if (action === "new-goal") openGoalModal();
    else if (action === "run-report") { mf.reportFrom = $("#mfReportFrom")?.value || ""; mf.reportTo = $("#mfReportTo")?.value || ""; render("reports"); }
    else if (action === "export-csv") exportCurrentReportCsv();
    else if (action === "export-pdf") exportCurrentReportPdf();
    else if (action === "retry-tab") { mf.bundleLoaded = false; render(mf.tab); }
    else if (action === "reset-tx-filters") {
      mf.txFilters = { search: "", scope: "all", txType: "all", accountId: "all", status: "all", from: "", to: "" };
      render("transactions");
    }
  }

  function handleBodyChange(e) {
    const id = e.target.id;
    if (id === "mfTxScope") { mf.txFilters.scope = e.target.value; render("transactions"); }
    else if (id === "mfTxType") { mf.txFilters.txType = e.target.value; render("transactions"); }
    else if (id === "mfTxAccount") { mf.txFilters.accountId = e.target.value; render("transactions"); }
    else if (id === "mfTxStatus") { mf.txFilters.status = e.target.value; render("transactions"); }
    else if (id === "mfTxFrom") { mf.txFilters.from = e.target.value; render("transactions"); }
    else if (id === "mfTxTo") { mf.txFilters.to = e.target.value; render("transactions"); }
    else if (id === "mfBudgetMonthInput") { mf.budgetMonth = e.target.value || currentMonthIso(); render("savings"); }
    else if (id === "mfReportSelect") { mf.reportType = e.target.value; render("reports"); }
    else if (id === "mfReportPeriodSelect") { mf.reportPeriod = e.target.value; render("reports"); }
  }

  let searchTimer = null;
  function handleBodyInput(e) {
    if (e.target.id === "mfTxSearch") {
      mf.txFilters.search = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const card = $("#mfTxTableCard");
        if (!card) return render("transactions");
        const rows = getFilteredTransactions();
        card.innerHTML = `<div class="card-head"><h3>Complete Financial Ledger (${rows.length})</h3><button type="button" class="btn btn-primary btn-sm" data-mf-action="quick-add">+ Add Entry</button></div>${renderTxTableHtml(rows)}`;
      }, 150);
    }
  }

  window.AgencyMyFinance = { render };
})();
