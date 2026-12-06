/* ============================================================================
   AgencyOS — My Finance Engine (Schema, Ledger Accounting, Analytics, Security)
   Supports: Multi-Account Ledger, Income/Expense, Transfers, Salary (PF/PT),
   Agency Payment Idempotency Sync, Lending/Borrowing, Budgets, Goals & Reports.
   ============================================================================ */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FINANCE_SCOPES = ["personal", "agency", "family"];
const ACCOUNT_TYPES = ["bank_savings", "bank_current", "cash", "wallet", "fd_rd", "other"];
const ACCOUNT_STATUSES = ["active", "inactive", "closed"];
const TX_STATUSES = ["pending", "completed", "reversed"];
const TX_TYPES = [
  "income", "expense", "transfer",
  "loan_given", "loan_taken", "loan_recovery", "loan_repayment",
  "owner_contribution", "owner_withdrawal", "reconciliation", "reversal"
];
const INCOME_SOURCES = [
  "Monthly Salary", "Agency Income", "Freelancing", "Client Payments",
  "Bonus", "Incentives", "Family Contribution", "Other Income"
];
const PAYMENT_METHODS = ["UPI", "Bank Transfer", "NEFT/IMPS", "Cash", "Debit Card", "Cheque", "Other"];

const DEFAULT_CATEGORIES = {
  personal: {
    expense: ["Food", "Shopping", "Travel", "Petrol", "Mobile Recharge", "Entertainment", "Education", "Medical", "Other"],
    income: ["Monthly Salary", "Freelancing", "Bonus", "Incentives", "Other Income"]
  },
  agency: {
    expense: ["Software", "Advertising", "Team Payments", "Office Expenses", "Internet", "Equipment", "Client Expenses", "Other Business Expenses"],
    income: ["Agency Income", "Client Payments", "Other Income"]
  },
  family: {
    expense: ["Household Expenses", "Family Shopping", "Bills", "Medical", "Education", "Other Family Expenses"],
    income: ["Family Contribution", "Shared Expense Settlement", "Other Income"]
  }
};

function cleanStr(v, fallback = "") {
  if (v === undefined || v === null) return fallback;
  return String(v).trim();
}

function roundMoney(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function validDateStr(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : null;
}

function validMonthStr(v) {
  const s = cleanStr(v).slice(0, 7);
  return /^\d{4}-\d{2}$/.test(s) ? s : null;
}

function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || "").trim());
}

function istToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** Reject sensitive banking secrets (OTP, UPI PIN, ATM PIN, CVV, NetBanking passwords). */
function assertNoSensitiveSecrets(payload) {
  if (!payload || typeof payload !== "object") return;
  const forbiddenKeys = ["password", "pin", "upi_pin", "upipin", "otp", "cvv", "cvc", "secret", "mpin", "tpin"];
  for (const [k, v] of Object.entries(payload)) {
    const lk = String(k).toLowerCase().replace(/[\s-]/g, "");
    if (forbiddenKeys.some((fk) => lk === fk || lk.endsWith(fk))) {
      throw new Error("Security rule: Banking passwords, OTPs, PINs, or CVVs cannot be stored.");
    }
    if (typeof v === "string" && /\b(upi\s*pin|atm\s*pin|mpin|tpin|cvv|cvc|otp)\s*[:=\s-]+\d{3,8}\b/i.test(v)) {
      throw new Error("Security rule: Remove sensitive banking PIN/OTP/CVV values from text fields.");
    }
  }
}

/** Calculate exact salary totals without double counting deductions. */
function computeSalaryTotals({ grossSalary = 0, bonus = 0, incentives = 0, pfDeduction = 0, ptDeduction = 0, otherDeductions = 0 }) {
  const gross = Math.max(0, roundMoney(grossSalary));
  const addl = Math.max(0, roundMoney(bonus)) + Math.max(0, roundMoney(incentives));
  const pf = Math.max(0, roundMoney(pfDeduction));
  const pt = Math.max(0, roundMoney(ptDeduction));
  const other = Math.max(0, roundMoney(otherDeductions));
  const totalDeductions = roundMoney(pf + pt + other);
  const netSalary = Math.max(0, roundMoney(gross + addl - totalDeductions));
  return { gross, additionalEarnings: roundMoney(addl), pf, pt, other, totalDeductions, netSalary };
}

/** Compute loan settled/remaining amounts and status from payments list. */
function computeLoanState(principal, payments = [], dueDate = null, today = istToday()) {
  const prin = Math.max(0, roundMoney(principal));
  const settled = roundMoney(payments.reduce((s, p) => s + Math.max(0, roundMoney(p.amount)), 0));
  const remaining = Math.max(0, roundMoney(prin - settled));
  let status = "pending";
  if (remaining <= 0) status = "completed";
  else if (dueDate && dueDate < today) status = "overdue";
  else if (settled > 0) status = "partial";
  return { principal: prin, settled, remaining, status };
}

/**
 * Signed balance delta of a single transaction on accountId.
 * Reversal rows are audit markers while reversed original rows carry status='reversed' and contribute 0.
 */
function txAccountDelta(tx, accountId) {
  if (!tx || tx.status !== "completed") return 0;
  const amt = roundMoney(tx.amount);
  const aid = String(accountId || "");
  if (!aid) return 0;

  if (tx.tx_type === "transfer") {
    if (String(tx.account_id || "") === aid) return -amt;
    if (String(tx.to_account_id || "") === aid) return amt;
    return 0;
  }
  if (String(tx.account_id || "") !== aid) return 0;

  if (["income", "loan_taken", "loan_recovery", "owner_contribution"].includes(tx.tx_type)) return amt;
  if (["expense", "loan_given", "loan_repayment", "owner_withdrawal"].includes(tx.tx_type)) return -amt;
  if (tx.tx_type === "reconciliation") {
    const dir = tx.metadata?.direction || "credit";
    return dir === "debit" ? -amt : amt;
  }
  return 0;
}

/** Run the idempotent My Finance SQL migration safely without touching existing tables. */
async function initFinanceSchema(pool) {
  const sqlPath = path.join(__dirname, "..", "migrations", "001_my_finance_schema.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  await pool.query(sql);
}

/** Run a callback inside a PostgreSQL transaction with RLS user_id configured via SET LOCAL. */
async function withFinanceTx(pool, user, fn) {
  const uid = Number(user?.id);
  if (!Number.isInteger(uid) || uid <= 0) throw new Error("Valid authenticated user required.");
  const client = await pool.connect();
  try {
    await Promise.all([
      client.query("BEGIN"),
      client.query("SELECT set_config('app.current_user_id', $1, true)", [String(uid)])
    ]);
    const res = await fn(client, uid);
    await client.query("COMMIT");
    return res;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Seed default personal/agency/family categories for a user in 1 batch query, cached in RAM. */
const seededFinanceUsers = new Set();
const FLAT_DEFAULT_CATEGORIES = (() => {
  const scopes = [], kinds = [], names = [];
  for (const [scope, kindMap] of Object.entries(DEFAULT_CATEGORIES)) {
    for (const [kind, list] of Object.entries(kindMap)) {
      for (const name of list) {
        scopes.push(scope);
        kinds.push(kind);
        names.push(name);
      }
    }
  }
  return { scopes, kinds, names };
})();

async function seedUserFinanceCategories(db, userId) {
  const uid = Number(userId);
  if (!uid || seededFinanceUsers.has(uid)) return;
  const check = await db.query(
    `SELECT 1 FROM finance_categories WHERE user_id = $1 AND is_system = TRUE LIMIT 1`,
    [uid]
  );
  if (check.rowCount > 0) {
    seededFinanceUsers.add(uid);
    return;
  }
  await db.query(
    `INSERT INTO finance_categories (user_id, scope, kind, name, is_system)
     SELECT $1, x.scope, x.kind, x.name, TRUE
     FROM UNNEST($2::text[], $3::text[], $4::text[]) AS x(scope, kind, name)
     ON CONFLICT DO NOTHING`,
    [uid, FLAT_DEFAULT_CATEGORIES.scopes, FLAT_DEFAULT_CATEGORIES.kinds, FLAT_DEFAULT_CATEGORIES.names]
  );
  seededFinanceUsers.add(uid);
}

/** Write an immutable audit entry to finance_audit_logs. */
async function auditFinance(db, user, action, entityType, entityId, summary, beforeData = null, afterData = null) {
  await db.query(
    `INSERT INTO finance_audit_logs (user_id, user_name, action, entity_type, entity_id, summary, before_data, after_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [
      Number(user.id),
      cleanStr(user.name, "User"),
      cleanStr(action),
      cleanStr(entityType),
      String(entityId || ""),
      cleanStr(summary),
      beforeData ? JSON.stringify(beforeData) : null,
      afterData ? JSON.stringify(afterData) : null
    ]
  );
}

/**
 * Recompute exact account balances from opening_balance + all completed ledger entries inside DB tx.
 * Locks account rows FOR UPDATE to prevent race-condition drift.
 */
async function recomputeAccountBalances(db, userId, accountIds = null) {
  const targets = Array.isArray(accountIds)
    ? [...new Set(accountIds.filter(Boolean).map(String))]
    : null;
  if (targets && !targets.length) return [];

  const acctRes = targets
    ? await db.query(
        `SELECT * FROM finance_accounts WHERE user_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
        [userId, targets]
      )
    : await db.query(
        `SELECT * FROM finance_accounts WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );

  const updated = [];
  for (const acc of acctRes.rows) {
    const txRes = await db.query(
      `SELECT COALESCE(SUM(
        CASE
          WHEN tx_type IN ('income','loan_taken','loan_recovery','owner_contribution') AND account_id = $2 THEN amount
          WHEN tx_type IN ('expense','loan_given','loan_repayment','owner_withdrawal') AND account_id = $2 THEN -amount
          WHEN tx_type = 'transfer' AND account_id = $2 THEN -amount
          WHEN tx_type = 'transfer' AND to_account_id = $2 THEN amount
          WHEN tx_type = 'reconciliation' AND account_id = $2 AND COALESCE(metadata->>'direction','credit') = 'debit' THEN -amount
          WHEN tx_type = 'reconciliation' AND account_id = $2 THEN amount
          ELSE 0
        END
      ), 0) AS ledger_net
      FROM finance_transactions
      WHERE user_id = $1 AND status = 'completed' AND (account_id = $2 OR to_account_id = $2)`,
      [userId, acc.id]
    );
    const bal = roundMoney((Number(acc.opening_balance) || 0) + (Number(txRes.rows[0]?.ledger_net) || 0));
    const u = await db.query(
      `UPDATE finance_accounts SET current_balance = $3, updated_at = now()
       WHERE user_id = $1 AND id = $2 RETURNING *`,
      [userId, acc.id, bal]
    );
    if (u.rows[0]) updated.push(u.rows[0]);
  }
  return updated;
}

/** Resolve date range presets (today, week, month, year, custom, all). */
function resolvePeriodRange(period = "month", from = "", to = "", today = istToday()) {
  if (period === "today") return { period: "today", from: today, to: today };
  if (period === "week") {
    const d = new Date(today + "T00:00:00Z");
    const day = d.getUTCDay();
    const diffToMon = (day + 6) % 7;
    d.setUTCDate(d.getUTCDate() - diffToMon);
    return { period: "week", from: d.toISOString().slice(0, 10), to: today };
  }
  if (period === "year") {
    return { period: "year", from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  }
  if (period === "custom" && validDateStr(from) && validDateStr(to)) {
    const f = validDateStr(from);
    const t = validDateStr(to);
    return f <= t ? { period: "custom", from: f, to: t } : { period: "custom", from: t, to: f };
  }
  if (period === "all") return { period: "all", from: "", to: "" };
  const monthStart = `${today.slice(0, 7)}-01`;
  const [y, m] = today.slice(0, 7).split("-").map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { period: "month", from: monthStart, to: monthEnd };
}

/**
 * Compute full My Finance dashboard & analytics strictly from DB rows.
 * Follows all accounting rules:
 * - Transfers do NOT inflate income or expenses.
 * - Money Given/Taken are Receivables/Payables, NOT income/expense.
 * - Personal, Agency, and Family scopes remain cleanly separable.
 */
function computeDashboardMetrics({ accounts = [], transactions = [], salaries = [], loans = [], goals = [], budgets = [], range }) {
  const activeAccounts = accounts.filter((a) => a.status !== "closed");
  const totalCashBalance = roundMoney(activeAccounts.filter((a) => a.account_type === "cash").reduce((s, a) => s + (Number(a.current_balance) || 0), 0));
  const totalBankBalance = roundMoney(activeAccounts.filter((a) => a.account_type !== "cash").reduce((s, a) => s + (Number(a.current_balance) || 0), 0));
  const totalAvailableBalance = roundMoney(totalBankBalance + totalCashBalance);

  const outstandingReceivables = roundMoney(
    loans.filter((l) => l.direction === "given" && l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0)
  );
  const outstandingPayables = roundMoney(
    loans.filter((l) => l.direction === "taken" && l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0)
  );
  const moneyGivenTotal = roundMoney(loans.filter((l) => l.direction === "given").reduce((s, l) => s + (Number(l.principal_amount) || 0), 0));
  const moneyTakenTotal = roundMoney(loans.filter((l) => l.direction === "taken").reduce((s, l) => s + (Number(l.principal_amount) || 0), 0));
  const totalNetWorth = roundMoney(totalAvailableBalance + outstandingReceivables - outstandingPayables);

  const completed = transactions.filter((t) => t.status === "completed");
  const inRange = completed.filter((t) => {
    const d = String(t.tx_date || "").slice(0, 10);
    if (!d) return false;
    if (range.from && d < range.from) return false;
    if (range.to && d > range.to) return false;
    return true;
  });

  const sumTx = (list, fn) => roundMoney(list.filter(fn).reduce((s, t) => s + (Number(t.amount) || 0), 0));
  const totalIncome = sumTx(inRange, (t) => t.tx_type === "income");
  const totalExpenses = sumTx(inRange, (t) => t.tx_type === "expense");
  const netSavings = roundMoney(totalIncome - totalExpenses);

  const salaryReceived = sumTx(
    inRange,
    (t) => t.tx_type === "income" && (t.source === "Monthly Salary" || t.source_ref_type === "salary_record" || t.category === "Monthly Salary")
  );
  const agencyIncome = sumTx(inRange, (t) => t.tx_type === "income" && t.scope === "agency");
  const personalIncome = sumTx(inRange, (t) => t.tx_type === "income" && t.scope === "personal");
  const familyIncome = sumTx(inRange, (t) => t.tx_type === "income" && t.scope === "family");

  const personalExpense = sumTx(inRange, (t) => t.tx_type === "expense" && t.scope === "personal");
  const agencyExpense = sumTx(inRange, (t) => t.tx_type === "expense" && t.scope === "agency");
  const familyExpense = sumTx(inRange, (t) => t.tx_type === "expense" && t.scope === "family");

  // Income vs Expense trend by month (or day if within 31 days)
  const dailyMode = range.period === "today" || range.period === "week" || (range.from && range.to && (new Date(range.to) - new Date(range.from)) <= 35 * 86400000 && range.period === "custom");
  const trendMap = new Map();
  inRange.forEach((t) => {
    if (t.tx_type !== "income" && t.tx_type !== "expense") return;
    const bucket = dailyMode ? String(t.tx_date).slice(0, 10) : String(t.tx_date).slice(0, 7);
    if (!trendMap.has(bucket)) trendMap.set(bucket, { label: bucket, income: 0, expense: 0 });
    const row = trendMap.get(bucket);
    if (t.tx_type === "income") row.income = roundMoney(row.income + (Number(t.amount) || 0));
    else row.expense = roundMoney(row.expense + (Number(t.amount) || 0));
  });
  const incomeVsExpenseSeries = [...trendMap.values()].sort((a, b) => a.label.localeCompare(b.label));

  // Category breakdown (Expenses)
  const expCatMap = new Map();
  inRange.filter((t) => t.tx_type === "expense").forEach((t) => {
    const key = `${t.scope}:${t.category || "Other"}`;
    const cur = expCatMap.get(key) || { scope: t.scope, category: t.category || "Other", total: 0 };
    cur.total = roundMoney(cur.total + (Number(t.amount) || 0));
    expCatMap.set(key, cur);
  });
  const expenseByCategory = [...expCatMap.values()].sort((a, b) => b.total - a.total);

  // Recent 12 transactions (all statuses excluding pure audit reversal noise? show reversed clearly too!)
  const recentTransactions = transactions.slice(0, 12);

  // Active monthly budgets vs actual
  const monthKey = (range.from || istToday()).slice(0, 7);
  const monthExpenses = completed.filter((t) => t.tx_type === "expense" && String(t.tx_date || "").slice(0, 7) === monthKey);
  const budgetProgress = budgets
    .filter((b) => b.month_key === monthKey || b.month_key === "recurring")
    .map((b) => {
      const spent = roundMoney(
        monthExpenses
          .filter((e) => e.scope === b.scope && String(e.category || "").toLowerCase() === String(b.category || "").toLowerCase())
          .reduce((s, e) => s + (Number(e.amount) || 0), 0)
      );
      const limit = Number(b.budget_amount) || 0;
      return { ...b, spent, remaining: roundMoney(limit - spent), pct: limit ? Math.round((spent / limit) * 100) : 0 };
    });

  return {
    range,
    kpis: {
      totalAvailableBalance,
      totalBankBalance,
      totalCashBalance,
      totalIncome,
      totalExpenses,
      netSavings,
      salaryReceived,
      agencyIncome,
      personalIncome,
      familyIncome,
      personalExpense,
      agencyExpense,
      familyExpense,
      moneyGivenTotal,
      moneyTakenTotal,
      outstandingReceivables,
      outstandingPayables,
      totalNetWorth,
      salaryPendingCount: salaries.filter((s) => s.payment_status !== "received").length,
      goalsSavedTotal: roundMoney(goals.reduce((s, g) => s + (Number(g.current_amount) || 0), 0))
    },
    charts: {
      incomeVsExpenseSeries,
      expenseByCategory,
      scopeSplit: [
        { scope: "personal", income: personalIncome, expense: personalExpense },
        { scope: "agency", income: agencyIncome, expense: agencyExpense },
        { scope: "family", income: familyIncome, expense: familyExpense }
      ]
    },
    accounts: activeAccounts,
    budgetProgress,
    recentTransactions
  };
}

/** Build detailed report dataset by reportType strictly from DB records + existing range filter. */
function buildFinanceReport(reportType, { accounts = [], transactions = [], salaries = [], loans = [], goals = [] }, range = { from: "", to: "" }) {
  const completed = transactions.filter((t) => t.status === "completed");
  const inRange = completed.filter((t) => {
    const d = String(t.tx_date || "").slice(0, 10);
    if (!d) return false;
    if (range.from && d < range.from) return false;
    if (range.to && d > range.to) return false;
    return true;
  });

  switch (reportType) {
    case "daily_cash_flow": {
      const byDay = new Map();
      inRange.forEach((t) => {
        if (!["income", "expense", "loan_given", "loan_taken", "loan_recovery", "loan_repayment"].includes(t.tx_type)) return;
        const day = String(t.tx_date).slice(0, 10);
        const cur = byDay.get(day) || { date: day, inflow: 0, outflow: 0, net: 0, count: 0 };
        const amt = Number(t.amount) || 0;
        if (["income", "loan_taken", "loan_recovery"].includes(t.tx_type)) cur.inflow = roundMoney(cur.inflow + amt);
        else cur.outflow = roundMoney(cur.outflow + amt);
        cur.net = roundMoney(cur.inflow - cur.outflow);
        cur.count += 1;
        byDay.set(day, cur);
      });
      return {
        title: "Daily Cash Flow Report",
        columns: ["Date", "Total Inflow (INR)", "Total Outflow (INR)", "Net Cash Flow (INR)", "Entries"],
        rows: [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date)).map((r) => [r.date, r.inflow, r.outflow, r.net, r.count])
      };
    }
    case "monthly_income": {
      const list = inRange.filter((t) => t.tx_type === "income");
      return {
        title: "Monthly Income Report",
        columns: ["Date", "Title", "Scope", "Source", "Category", "Method", "Amount (INR)"],
        rows: list.map((t) => [String(t.tx_date).slice(0, 10), t.title, t.scope, t.source || "-", t.category, t.payment_method, roundMoney(t.amount)])
      };
    }
    case "monthly_expense": {
      const list = inRange.filter((t) => t.tx_type === "expense");
      return {
        title: "Monthly Expense Report",
        columns: ["Date", "Title", "Scope", "Category", "Paid To", "Method", "Amount (INR)"],
        rows: list.map((t) => [String(t.tx_date).slice(0, 10), t.title, t.scope, t.category, t.counterparty || "-", t.payment_method, roundMoney(t.amount)])
      };
    }
    case "salary": {
      const list = salaries.filter((s) => {
        if (range.from && `${s.salary_month}-01` < `${range.from.slice(0, 7)}-01`) return false;
        if (range.to && `${s.salary_month}-01` > `${range.to.slice(0, 7)}-31`) return false;
        return true;
      });
      return {
        title: "Salary & Deductions Report",
        columns: ["Month", "Company", "Employee", "Gross", "Bonus/Inc", "PF", "PT", "Other Ded", "Net Salary", "Status"],
        rows: list.map((s) => [
          s.salary_month, s.company_name, s.employee_name,
          roundMoney(s.gross_salary), roundMoney((Number(s.bonus) || 0) + (Number(s.incentives) || 0)),
          roundMoney(s.pf_deduction), roundMoney(s.pt_deduction), roundMoney(s.other_deductions),
          roundMoney(s.net_salary), s.payment_status
        ])
      };
    }
    case "agency_income": {
      const list = inRange.filter((t) => t.scope === "agency" && (t.tx_type === "income" || t.tx_type === "expense"));
      return {
        title: "Agency Finance Report",
        columns: ["Date", "Type", "Title", "Category", "Counterparty", "Reference", "Amount (INR)"],
        rows: list.map((t) => [String(t.tx_date).slice(0, 10), t.tx_type, t.title, t.category, t.counterparty || "-", t.reference_code || "-", roundMoney(t.amount)])
      };
    }
    case "personal_finance":
    case "family_finance": {
      const sc = reportType === "family_finance" ? "family" : "personal";
      const list = inRange.filter((t) => t.scope === sc);
      return {
        title: sc === "family" ? "Family Finance Report" : "Personal Finance Report",
        columns: ["Date", "Type", "Title", "Category", "Counterparty", "Method", "Amount (INR)"],
        rows: list.map((t) => [String(t.tx_date).slice(0, 10), t.tx_type, t.title, t.category, t.counterparty || "-", t.payment_method, roundMoney(t.amount)])
      };
    }
    case "bank_balances": {
      return {
        title: "Bank & Cash Balances Report",
        columns: ["Account", "Bank", "Type", "Holder", "Opening Bal (INR)", "Current Bal (INR)", "Status"],
        rows: accounts.map((a) => [a.nickname, a.bank_name || "-", a.account_type, a.account_holder || "-", roundMoney(a.opening_balance), roundMoney(a.current_balance), a.status])
      };
    }
    case "category_expenses": {
      const map = new Map();
      inRange.filter((t) => t.tx_type === "expense").forEach((t) => {
        const k = `${t.scope}|${t.category}`;
        const cur = map.get(k) || { scope: t.scope, category: t.category, count: 0, total: 0 };
        cur.count += 1;
        cur.total = roundMoney(cur.total + (Number(t.amount) || 0));
        map.set(k, cur);
      });
      return {
        title: "Category-wise Expenses Report",
        columns: ["Scope", "Category", "Transactions", "Total Spent (INR)"],
        rows: [...map.values()].sort((a, b) => b.total - a.total).map((r) => [r.scope, r.category, r.count, r.total])
      };
    }
    case "money_given":
    case "money_taken":
    case "receivables_payables": {
      const filtered = reportType === "money_given"
        ? loans.filter((l) => l.direction === "given")
        : reportType === "money_taken"
          ? loans.filter((l) => l.direction === "taken")
          : loans;
      return {
        title: reportType === "money_given" ? "Money Given (Receivables)" : reportType === "money_taken" ? "Money Taken (Payables)" : "Receivables & Payables Summary",
        columns: ["Direction", "Person", "Phone", "Principal", "Settled", "Remaining", "Loan Date", "Due Date", "Status"],
        rows: filtered.map((l) => [l.direction === "given" ? "Receivable (Given)" : "Payable (Taken)", l.person_name, l.phone || "-", roundMoney(l.principal_amount), roundMoney(l.settled_amount), roundMoney(l.remaining_amount), String(l.loan_date).slice(0, 10), l.due_date ? String(l.due_date).slice(0, 10) : "-", l.status])
      };
    }
    case "savings": {
      return {
        title: "Savings Goals Report",
        columns: ["Goal", "Type", "Scope", "Target (INR)", "Saved (INR)", "Progress %", "Target Date", "Status"],
        rows: goals.map((g) => {
          const t = Number(g.target_amount) || 0;
          const c = Number(g.current_amount) || 0;
          return [g.title, g.goal_type, g.scope, roundMoney(t), roundMoney(c), t ? `${Math.round((c / t) * 100)}%` : "0%", g.target_date ? String(g.target_date).slice(0, 10) : "-", g.status];
        })
      };
    }
    case "net_worth": {
      const assets = roundMoney(accounts.filter((a) => a.status !== "closed").reduce((s, a) => s + (Number(a.current_balance) || 0), 0));
      const rec = roundMoney(loans.filter((l) => l.direction === "given" && l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0));
      const pay = roundMoney(loans.filter((l) => l.direction === "taken" && l.status !== "completed").reduce((s, l) => s + (Number(l.remaining_amount) || 0), 0));
      return {
        title: "Net Worth Report",
        columns: ["Component", "Classification", "Amount (INR)"],
        rows: [
          ["Bank & Cash Accounts", "Liquid Asset", assets],
          ["Money Given (Receivables)", "Current Asset", rec],
          ["Money Taken (Payables)", "Liability (-)", -pay],
          ["Total Net Worth", "Net Worth", roundMoney(assets + rec - pay)]
        ]
      };
    }
    case "yearly_summary":
    default: {
      const byMonth = new Map();
      completed.forEach((t) => {
        if (t.tx_type !== "income" && t.tx_type !== "expense") return;
        const m = String(t.tx_date).slice(0, 7);
        const cur = byMonth.get(m) || { month: m, income: 0, expense: 0, personalInc: 0, agencyInc: 0, net: 0 };
        const amt = Number(t.amount) || 0;
        if (t.tx_type === "income") {
          cur.income = roundMoney(cur.income + amt);
          if (t.scope === "agency") cur.agencyInc = roundMoney(cur.agencyInc + amt);
          else cur.personalInc = roundMoney(cur.personalInc + amt);
        } else {
          cur.expense = roundMoney(cur.expense + amt);
        }
        cur.net = roundMoney(cur.income - cur.expense);
        byMonth.set(m, cur);
      });
      return {
        title: "Yearly Financial Summary",
        columns: ["Month", "Total Income", "Agency Income", "Personal/Salary", "Total Expenses", "Net Savings"],
        rows: [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)).map((r) => [r.month, r.income, r.agencyInc, r.personalInc, r.expense, r.net])
      };
    }
  }
}

/**
 * Extract all received AgencyOS payments eligible for idempotent sync into My Finance
 * (Direct payments, One-Time Jobs installments, Package installments, Festival Order installments).
 */
function collectAgencySyncCandidates(data = {}) {
  const candidates = [];
  const push = (refType, refId, amount, txDate, title, clientName, category, notes = "") => {
    const amt = roundMoney(amount);
    if (!(amt > 0)) return;
    candidates.push({
      sourceRefType: refType,
      sourceRefId: String(refId),
      amount: amt,
      txDate: validDateStr(txDate) || istToday(),
      title: cleanStr(title, "Agency Payment"),
      counterparty: cleanStr(clientName, "Client"),
      category: cleanStr(category, "Client Payments"),
      notes: cleanStr(notes)
    });
  };

  (data.payments || []).forEach((p) => {
    if (p.sourceType) return; // jobs, packages & festival orders use individual paymentHistory entries below
    if ((Number(p.paidAmount) || 0) > 0) {
      push("agency_payment", p.id, p.paidAmount, p.date, `${p.clientName || p.businessName || "Client"} — ${p.workDetails || p.category || "Payment"}`, p.businessName || p.clientName, p.category || "Client Payments", p.notes);
    }
  });
  (data.oneTimeJobs || []).forEach((j) => {
    (j.paymentHistory || []).forEach((h) => {
      push("agency_job", `${j.id}:${h.id}`, h.amount, h.date, `${j.clientName || "Client"} — ${j.name || "Job"}`, j.businessName || j.clientName, "Client Payments", h.note || h.method);
    });
  });
  (data.packages || []).forEach((k) => {
    (k.paymentHistory || []).forEach((h) => {
      push("agency_package", `${k.id}:${h.id}`, h.amount, h.date, `${k.clientName || "Client"} — ${k.name || "Package"}`, k.businessName || k.clientName, "Agency Income", h.note || h.method);
    });
  });
  (data.festivalOrders || []).forEach((f) => {
    (f.paymentHistory || []).forEach((h) => {
      push("agency_festival", `${f.id}:${h.id}`, h.amount, h.date, `${f.businessName || f.clientName || "Client"} — Festival Pack`, f.businessName || f.clientName, "Client Payments", h.method);
    });
  });
  return candidates;
}

module.exports = {
  FINANCE_SCOPES,
  ACCOUNT_TYPES,
  ACCOUNT_STATUSES,
  TX_STATUSES,
  TX_TYPES,
  INCOME_SOURCES,
  PAYMENT_METHODS,
  DEFAULT_CATEGORIES,
  cleanStr,
  roundMoney,
  validDateStr,
  validMonthStr,
  isUuid,
  istToday,
  assertNoSensitiveSecrets,
  computeSalaryTotals,
  computeLoanState,
  txAccountDelta,
  initFinanceSchema,
  withFinanceTx,
  seedUserFinanceCategories,
  auditFinance,
  recomputeAccountBalances,
  resolvePeriodRange,
  computeDashboardMetrics,
  buildFinanceReport,
  collectAgencySyncCandidates
};
