/* ============================================================================
   PayFlow — Payment Manager
   Frontend logic (vanilla JS) — talks to the Express API in server.js
   ============================================================================ */

(() => {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* State                                                              */
  /* ------------------------------------------------------------------ */
  const state = {
    payments: [],
    categories: [],
    expenses: [],
    expenseCategories: [],
    settings: { companyName: "My Agency", currency: "₹", themeColor: "orange", darkMode: true },
    dashboard: null,
    dashboardMonth: currentMonthKey(),
    overview: null,
    overviewMonth: currentMonthKey(),
    clients: [],
    leads: [],
    paymentsFilterMonth: currentMonthKey(),   // default: current month (pick "All Months" to see everything)
    clientsFilterMonth: currentMonthKey(),
    expensesFilterMonth: currentMonthKey(),
    pickerClients: [],                        // ALL clients, used by the client picker
    editingPaymentId: null,
    editingExpenseId: null,
    editingLeadId: null,
    confirmAction: null,
    charts: { pie: null, monthly: null, category: null, expenseCategory: null },

    // One-Time Jobs / Packages (per open Client)
    oneTimeJobs: [],
    packages: [],
    platformOptions: [],
    contentProduction: [],
    clientProfiles: {},
    currentClientKey: null,     // mobile||name of the client currently open in the drawer
    currentClient: null,        // full client object currently open
    activeClientTab: "overview",
    jobFilterStatus: "",
    packageFilterStatus: "",
    editingJobId: null,
    editingPackageId: null,
    pendingPackageType: null,   // set by the type-picker before opening the right modal
    mgSelectedPlatforms: [],    // [{name, active, posts, reels, stories}] while editing a Management package

    // Global "Add" flow (from the Clients main tab, before any client is open)
    addFlowTarget: null,        // null | "onetime" | "postreel" | "management" — what to open once a client is picked
    addFlowFromGlobal: false,   // true while the package type picker was opened from the global Add flow
    workTab: "all", workRows: [], workSummary: null, workEditing: null, workCycles: [], socialPackages: [], socialDashboard: null, socialMonth: new Date().toISOString().slice(0,7), socialTab: "overview", socialPackageId: null
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  /* ------------------------------------------------------------------ */
  /* API helpers                                                        */
  /* ------------------------------------------------------------------ */
  async function api(url, options = {}) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutMs = Number(options.timeoutMs) || 25000;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        signal: ctrl ? ctrl.signal : undefined,
        ...options
      });
    } catch (err) {
      if (err?.name === "AbortError") throw new Error("Server slow che / timeout thayu — pharithi try karo.");
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.status === 401) {
      window.location.href = "/login";
      throw new Error("Session purou thayu — pharithi login karo.");
    }
    if (!res.ok) {
      let msg = "Request failed";
      try {
        const body = await res.json();
        msg = body.error || msg;
      } catch (_) {}
      throw new Error(msg);
    }
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) return res.json();
    return res;
  }

  const Api = {
    getPayments: () => api("/api/payments"),
    createPayment: (data) => api("/api/payments", { method: "POST", body: JSON.stringify(data) }),
    updatePayment: (id, data) => api(`/api/payments/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    collectPayment: (id, data) => api(`/api/payments/${id}/collect`, { method: "POST", body: JSON.stringify(data) }),
    deletePaymentHistory: (id, entryId) => api(`/api/payments/${id}/history/${entryId}`, { method: "DELETE" }),
    deletePayment: (id) => api(`/api/payments/${id}`, { method: "DELETE" }),
    duplicatePayment: (id) => api(`/api/payments/${id}/duplicate`, { method: "POST" }),

    getClients: (month) => api(`/api/clients?month=${encodeURIComponent(month || "all")}`),

    getLeads: () => api("/api/leads"),
    getMe: () => api("/api/me"),
    getUsers: () => api("/api/users"),
    getRoles: () => api("/api/roles"),
    createRole: (d) => api("/api/roles", {method:"POST", body:JSON.stringify(d)}),
    updateRole: (id,d) => api(`/api/roles/${id}`, {method:"PUT", body:JSON.stringify(d)}),
    deleteRole: (id) => api(`/api/roles/${id}`, {method:"DELETE"}),
    getUserAccess: (id) => api(`/api/users/${id}/access`),
    updateUserAccess: (id,d) => api(`/api/users/${id}/access`, {method:"PUT", body:JSON.stringify(d)}),
    createUser: (d) => api("/api/users", { method: "POST", body: JSON.stringify(d) }),
    updateUser: (id, d) => api(`/api/users/${id}`, { method: "PUT", body: JSON.stringify(d) }),
    resetUserPassword: (id) => api(`/api/users/${id}/reset-password`, { method: "POST" }),
    getCalendar: () => api("/api/calendar"),
    createCalendarEvent: (data) => api("/api/calendar-events", { method: "POST", body: JSON.stringify(data) }),
    updateCalendarEvent: (id, data) => api(`/api/calendar-events/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteCalendarEvent: (id) => api(`/api/calendar-events/${encodeURIComponent(id)}`, { method: "DELETE" }),
    createLead: (data) => api("/api/leads", { method: "POST", body: JSON.stringify(data) }),
    updateLead: (id, data) => api(`/api/leads/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteLead: (id) => api(`/api/leads/${id}`, { method: "DELETE" }),
    convertLead: (id, data) => api(`/api/leads/${id}/convert`, { method: "POST", body: JSON.stringify(data || {}) }),

    getCategories: () => api("/api/categories"),
    addCategory: (name) => api("/api/categories", { method: "POST", body: JSON.stringify({ name }) }),
    deleteCategory: (name) => api(`/api/categories/${encodeURIComponent(name)}`, { method: "DELETE" }),

    getExpenses: () => api("/api/expenses"),
    createExpense: (data) => api("/api/expenses", { method: "POST", body: JSON.stringify(data) }),
    updateExpense: (id, data) => api(`/api/expenses/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteExpense: (id) => api(`/api/expenses/${id}`, { method: "DELETE" }),
    getExpenseCategories: () => api("/api/expense-categories"),
    addExpenseCategory: (name) => api("/api/expense-categories", { method: "POST", body: JSON.stringify({ name }) }),

    getSettings: () => api("/api/settings"),
    updateSettings: (data) => api("/api/settings", { method: "PUT", body: JSON.stringify(data) }),

    getOneTimeJobs: (clientKey) => api(`/api/one-time-jobs${clientKey ? `?client=${encodeURIComponent(clientKey)}` : ""}`),
    getOneTimeJob: (id) => api(`/api/one-time-jobs/${id}`),
    createOneTimeJob: (data) => api("/api/one-time-jobs", { method: "POST", body: JSON.stringify(data) }),
    updateOneTimeJob: (id, data) => api(`/api/one-time-jobs/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    deleteOneTimeJob: (id) => api(`/api/one-time-jobs/${id}`, { method: "DELETE" }),
    addOneTimeJobPayment: (id, data) => api(`/api/one-time-jobs/${id}/payments`, { method: "POST", body: JSON.stringify(data) }),
    deleteOneTimeJobPayment: (id, entryId) => api(`/api/one-time-jobs/${id}/payments/${entryId}`, { method: "DELETE" }),

    getPackages: (clientKey) => api(`/api/packages${clientKey ? `?client=${encodeURIComponent(clientKey)}` : ""}`),
    getWorkSummary: () => api("/api/work/summary"),
    getProduction: (q="") => api(`/api/production${q ? "?"+q : ""}`),
    createProduction: (d) => api("/api/production", {method:"POST", body:JSON.stringify(d)}),
    updateProduction: (id,d) => api(`/api/production/${id}`, {method:"PUT", body:JSON.stringify(d)}),
    setProductionStage: (id,stage) => api(`/api/production/${id}/stage`, {method:"PATCH", body:JSON.stringify({stage})}),
    addProductionRevision: (id,d) => api(`/api/production/${id}/revisions`, {method:"POST", body:JSON.stringify(d)}),
    duplicateProduction: (id) => api(`/api/production/${id}/duplicate`, {method:"POST"}),
    deleteProduction: (id) => api(`/api/production/${id}`, {method:"DELETE"}),
    getShoots: () => api("/api/shoots"), createShoot: (d) => api("/api/shoots", {method:"POST",body:JSON.stringify(d)}), updateShoot: (id,d) => api(`/api/shoots/${id}`,{method:"PUT",body:JSON.stringify(d)}), setShootStatus:(id,status)=>api(`/api/shoots/${id}/status`,{method:"PATCH",body:JSON.stringify({status})}), createShootContent:(id,d)=>api(`/api/shoots/${id}/create-content-items`,{method:"POST",body:JSON.stringify(d)}), deleteShoot:(id)=>api(`/api/shoots/${id}`,{method:"DELETE"}),
    getDesigns: () => api("/api/designs"), createDesign:(d)=>api("/api/designs",{method:"POST",body:JSON.stringify(d)}), updateDesign:(id,d)=>api(`/api/designs/${id}`,{method:"PUT",body:JSON.stringify(d)}), deleteDesign:(id)=>api(`/api/designs/${id}`,{method:"DELETE"}),
    getSocialPosts:()=>api("/api/social-media/posts"), createSocialPost:(d)=>api("/api/social-media/posts",{method:"POST",body:JSON.stringify(d)}), updateSocialPost:(id,d)=>api(`/api/social-media/posts/${id}`,{method:"PUT",body:JSON.stringify(d)}), deleteSocialPost:(id)=>api(`/api/social-media/posts/${id}`,{method:"DELETE"}), getCycles:()=>api("/api/monthly-cycles"), createCycle:(d)=>api("/api/monthly-cycles",{method:"POST",body:JSON.stringify(d)}), updateCycle:(id,d)=>api(`/api/monthly-cycles/${id}`,{method:"PUT",body:JSON.stringify(d)}), getSMPackages:(month)=>api(`/api/social-management/packages?month=${encodeURIComponent(month||"")}`), getSMDashboard:(id,month)=>api(`/api/social-management/packages/${id}/dashboard?month=${encodeURIComponent(month||"")}`), createSMCycle:(id,d)=>api(`/api/social-management/packages/${id}/cycles`,{method:"POST",body:JSON.stringify(d)}), updateSMCycle:(id,d)=>api(`/api/social-management/cycles/${id}`,{method:"PUT",body:JSON.stringify(d)}), addSMContent:(id,d)=>api(`/api/social-management/cycles/${id}/content`,{method:"POST",body:JSON.stringify(d)}), updateSMContent:(id,d)=>api(`/api/social-management/content/${id}`,{method:"PUT",body:JSON.stringify(d)}), deleteSMContent:(id)=>api(`/api/social-management/content/${id}`,{method:"DELETE"}), addSMAd:(id,d)=>api(`/api/social-management/cycles/${id}/ads`,{method:"POST",body:JSON.stringify(d)}), updateSMAd:(id,d)=>api(`/api/social-management/ads/${id}`,{method:"PUT",body:JSON.stringify(d)}), deleteSMAd:(id)=>api(`/api/social-management/ads/${id}`,{method:"DELETE"}), updateSMPerformance:(id,d)=>api(`/api/social-management/cycles/${id}/performance`,{method:"PUT",body:JSON.stringify(d)}),
    getFestivalOrders:()=>api("/api/festival-orders"), createFestivalOrder:(d)=>api("/api/festival-orders",{method:"POST",body:JSON.stringify(d)}), updateFestivalOrder:(id,d)=>api(`/api/festival-orders/${id}`,{method:"PUT",body:JSON.stringify(d)}), deleteFestivalOrder:(id)=>api(`/api/festival-orders/${id}`,{method:"DELETE"}),
    setFestivalStage:(id,stage,reason)=>api(`/api/festival-orders/${id}/stage`,{method:"PATCH",body:JSON.stringify({stage,reason})}),
    addFestivalPayment:(id,d)=>api(`/api/festival-orders/${id}/payment`,{method:"POST",body:JSON.stringify(d)}),
    removeFestivalPayment:(id,entryId)=>api(`/api/festival-orders/${id}/payment/${entryId}`,{method:"DELETE"}),
    addFestivalPosts:(id,count)=>api(`/api/festival-orders/${id}/posts`,{method:"POST",body:JSON.stringify({count})}),
    getPackage: (id) => api(`/api/packages/${id}`),
    createPackage: (data) => api("/api/packages", { method: "POST", body: JSON.stringify(data) }),
    updatePackage: (id, data) => api(`/api/packages/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    deletePackage: (id) => api(`/api/packages/${id}`, { method: "DELETE" }),
    addPackagePayment: (id, data) => api(`/api/packages/${id}/payments`, { method: "POST", body: JSON.stringify(data) }),
    deletePackagePayment: (id, entryId) => api(`/api/packages/${id}/payments/${entryId}`, { method: "DELETE" }),
    addPackageWork: (id, data) => api(`/api/packages/${id}/works`, { method: "POST", body: JSON.stringify(data) }),
    updatePackageWork: (id, workId, data) => api(`/api/packages/${id}/works/${workId}`, { method: "PUT", body: JSON.stringify(data) }),
    deletePackageWork: (id, workId) => api(`/api/packages/${id}/works/${workId}`, { method: "DELETE" }),
    getPackageActivity: (id) => api(`/api/packages/${id}/activity`),
    addPackageAd: (id, data) => api(`/api/packages/${id}/ads`, { method: "POST", body: JSON.stringify(data) }),
    updatePackageAd: (id, aid, data) => api(`/api/packages/${id}/ads/${aid}`, { method: "PUT", body: JSON.stringify(data) }),
    deletePackageAd: (id, aid) => api(`/api/packages/${id}/ads/${aid}`, { method: "DELETE" }),
    addPackageUpload: (id, data) => api(`/api/packages/${id}/uploads`, { method: "POST", body: JSON.stringify(data) }),
    updatePackageUpload: (id, uid, data) => api(`/api/packages/${id}/uploads/${uid}`, { method: "PUT", body: JSON.stringify(data) }),
    deletePackageUpload: (id, uid) => api(`/api/packages/${id}/uploads/${uid}`, { method: "DELETE" }),

    getPlatformOptions: () => api("/api/platform-options"),
    getContentProduction: (params = {}) => { const q = new URLSearchParams(); Object.entries(params).forEach(([k,v]) => { if (v && v !== "all") q.set(k, v); }); return api(`/api/production${q.toString() ? `?${q.toString()}` : ""}`); },
    getContentProductionItem: (id) => api(`/api/production/${encodeURIComponent(id)}`),
    createContentProduction: (data) => api("/api/production", { method:"POST", body:JSON.stringify(data) }),
    updateContentProduction: (id, data) => api(`/api/production/${encodeURIComponent(id)}`, { method:"PUT", body:JSON.stringify(data) }),
    updateContentProductionStage: (id, stage, meta = {}) => api(`/api/production/${encodeURIComponent(id)}/stage`, { method:"PATCH", body:JSON.stringify({stage, ...meta}) }),
    duplicateContentProduction: (id) => api(`/api/production/${encodeURIComponent(id)}/duplicate`, { method:"POST" }),
    addProductionRevision: (id, data) => api(`/api/production/${encodeURIComponent(id)}/revisions`, { method:"POST", body:JSON.stringify(data) }),
    updateProductionRevision: (id, revId, data) => api(`/api/production/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}`, { method:"PATCH", body:JSON.stringify(data) }),
    deleteContentProduction: (id) => api(`/api/production/${encodeURIComponent(id)}`, { method:"DELETE" }),

    workEngineMeta: () => api("/api/work-engine/meta"),
    workEngineDashboard: () => api("/api/work-engine/dashboard"),
    workEngineItems: (params = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "" && v !== "all") q.set(k, v); });
      return api(`/api/work-engine/items${q.toString() ? `?${q.toString()}` : ""}`);
    },
    workEngineCreate: (data) => api("/api/work-engine/items", { method: "POST", body: JSON.stringify(data) }),
    workEngineDetail: (id) => api(`/api/work-engine/items/${encodeURIComponent(id)}`),
    workEngineUpdate: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    workEngineStage: (id, status) => api(`/api/work-engine/items/${encodeURIComponent(id)}/stage`, { method: "PATCH", body: JSON.stringify({ status }) }),
    workEngineAssign: (id, assigneeIds) => api(`/api/work-engine/items/${encodeURIComponent(id)}/assignments`, { method: "PUT", body: JSON.stringify({ assigneeIds }) }),
    workEngineDelete: (id) => api(`/api/work-engine/items/${encodeURIComponent(id)}`, { method: "DELETE" }),
    workEngineAddTask: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/tasks`, { method: "POST", body: JSON.stringify(data) }),
    workEngineAddFile: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/files`, { method: "POST", body: JSON.stringify(data) }),
    workEngineDeleteFile: (id, fileId) => api(`/api/work-engine/items/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }),
    workEngineAddRevision: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/revisions`, { method: "POST", body: JSON.stringify(data) }),
    workEngineUpdateRevision: (id, revId, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}`, { method: "PATCH", body: JSON.stringify(data) }),
    workEngineApprove: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/approvals`, { method: "POST", body: JSON.stringify(data) }),
    workEngineTeamWorkload: () => api("/api/work-engine/team-workload"),
    workEngineDeliverables: (params = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v && v !== "all") q.set(k, v); });
      return api(`/api/work-engine/deliverables${q.toString() ? `?${q.toString()}` : ""}`);
    },
    workEngineGenerateDeliverables: (pkgId) => api(`/api/work-engine/packages/${encodeURIComponent(pkgId)}/generate-deliverables`, { method: "POST" }),
    workEnginePackagesDashboard: () => api("/api/work-engine/packages/dashboard"),
    workEngineRenewPackage: (pkgId, data = {}) => api(`/api/work-engine/packages/${encodeURIComponent(pkgId)}/renew`, { method: "POST", body: JSON.stringify(data) }),
    workEngineUpdateDeliverable: (id, data) => api(`/api/work-engine/deliverables/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
    workEngineAddPayment: (id, data) => api(`/api/work-engine/items/${encodeURIComponent(id)}/payments`, { method: "POST", body: JSON.stringify(data) }),
    workEngineReports: (params = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v) q.set(k, v); });
      return api(`/api/work-engine/reports${q.toString() ? `?${q.toString()}` : ""}`);
    },

    getClientOverview: (key) => api(`/api/clients/${encodeURIComponent(key)}/overview`),

    getClientProfiles: () => api("/api/client-profiles"),
    updateClientDetails: (clientId, data) => api(`/api/clients/${encodeURIComponent(clientId)}/details`, { method: "PUT", body: JSON.stringify(data) }),
    updateClientProfile: (key, data) => api(`/api/client-profiles/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify(data) }),

    getDashboard: (month) => api(`/api/dashboard?month=${encodeURIComponent(month || "all")}`),
    getOverview: (month) => api(`/api/overview?month=${encodeURIComponent(month || "all")}`),

    getReport: (type, status, from = "", to = "") => api(`/api/reports?type=${encodeURIComponent(type)}&status=${encodeURIComponent(status || "")}&from=${from}&to=${to}`),
    getTopClients: (from = "", to = "") => api(`/api/reports/top-clients?from=${from}&to=${to}`)
  };

  /* ------------------------------------------------------------------ */
  /* Utilities                                                          */
  /* ------------------------------------------------------------------ */
  function fmtMoney(n) {
    const val = Number(n) || 0;
    const symbol = state.settings.currency || "₹";
    return symbol + val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  }

  function currentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }

  function monthKeyOf(dateStr) {
    return (dateStr || "").slice(0, 7);
  }

  // Short "Jul 2026" style label used for month dropdowns and chart axes.
  function monthShortLabel(key) {
    if (!key || key === "all") return "All Months";
    const [y, m] = key.split("-");
    const date = new Date(Number(y), Number(m) - 1, 1);
    if (isNaN(date)) return key;
    return date.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  }

  // Just the 3-letter month abbreviation ("Jul"), used for compact chart axes.
  function monthAbbrev(key) {
    if (!key || key === "all") return key;
    const [y, m] = key.split("-");
    const date = new Date(Number(y), Number(m) - 1, 1);
    if (isNaN(date)) return key;
    return date.toLocaleDateString("en-IN", { month: "short" });
  }

  function availableMonthsFrom(list, dateField = "date") {
    const months = new Set(list.map((item) => monthKeyOf(item[dateField])).filter(Boolean));
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }

  function populateMonthSelect(sel, months, currentValue) {
    if (!sel) return;
    // Always offer the current month, even if it has no records yet.
    const cur = currentMonthKey();
    const list = [...new Set([cur, ...months])].sort().reverse();
    sel.innerHTML = `<option value="all">All Months</option>` +
      list.map((key) => `<option value="${key}">${monthShortLabel(key)}${key === cur ? " (Current)" : ""}</option>`).join("");
    sel.value = list.includes(currentValue) || currentValue === "all" ? currentValue : cur;
  }

  // Mirrors server-side buildClients() so we can group the already-loaded
  // payments list by client without another round trip to the API.
  function buildClientsFromPayments(payments) {
    const map = new Map();
    payments.forEach((p) => {
      const key = p.mobile || p.clientName;
      if (!map.has(key)) {
        map.set(key, {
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
      if (p.businessName) c.businessName = p.businessName;
      if (p.instagram) c.instagram = p.instagram;
    });
    return Array.from(map.values()).sort((a, b) => b.totalBusiness - a.totalBusiness);
  }

  function fmtDate(d) {
    if (!d) return "—";
    const dt = new Date(d);
    if (isNaN(dt)) return d;
    return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }

  function fmtDateTime(d) {
    if (!d) return "—";
    const dt = new Date(d);
    if (isNaN(dt)) return String(d);
    return dt.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
  }

  function escapeHtml(str) {
    return (str ?? "").toString()
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initials(name) {
    const parts = (name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }

  function statusClass(status) {
    if (status === "Paid") return "Paid";
    if (status === "Partial") return "Partial";
    return "Pending";
  }

  function debounce(fn, delay = 250) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), delay);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Toasts                                                             */
  /* ------------------------------------------------------------------ */
  function showToast(message, type = "info", title = "") {
    const container = $("#toastContainer");
    if (!container) return;
    const icon = type === "success" ? "fa-circle-check" : type === "error" ? "fa-circle-exclamation" : "fa-circle-info";
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.innerHTML = `
      <div class="toast-icon"><i class="fa-solid ${icon}"></i></div>
      <div class="toast-text">
        <b>${escapeHtml(title || (type === "success" ? "Success" : type === "error" ? "Error" : "Notice"))}</b>
        <span>${escapeHtml(message)}</span>
      </div>
    `;
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add("leaving");
      setTimeout(() => el.remove(), 300);
    }, 3200);
  }

  /* ------------------------------------------------------------------ */
  /* Sidebar / navigation                                               */
  /* ------------------------------------------------------------------ */
  function parseHash() {
    const [view, arg] = (window.location.hash || "#dashboard").slice(1).split("/");
    return { view, arg: arg ? decodeURIComponent(arg) : "" };
  }

  function setActiveView(view, arg) {
    if (state.me && !viewAllowed(view)) view = firstAllowedView();
    $$(".view").forEach((v) => v.classList.remove("active"));
    const target = $(`#view-${view}`);
    if (target) target.classList.add("active");

    $$(".nav-item[data-view]").forEach((nav) => {
      if (view === "work") {
        const sub = (!arg || arg === "dashboard") ? "all" : arg;
        const href = (nav.getAttribute("href") || "").replace(/^#/, "");
        const knownSub = ["festival","all","single","package","internal","mine","workload","kanban","reports","social","production","shoots","designs"];
        const matchSub = href === `work/${sub}` || (!knownSub.includes(sub) && href === "work/all");
        nav.classList.toggle("active", nav.dataset.view === "work" && matchSub);
      } else {
        nav.classList.toggle("active", nav.dataset.view === view);
      }
    });

    // Lazy-load per-view data
    if (view === "payments") renderPaymentsView();
    if (view === "clients") renderClientsView();
    if (view === "leads") renderLeadsView();
    if (view === "reports") { populatePeriodSelect($("#reportPeriod"), "this-month"); runReport(); }
    if (view === "categories") renderCategoriesView();
    if (view === "expenses") renderExpensesView();
    if (view === "export") { populateExportClientSelect(); populateInvoiceSelect(); populatePdfMonthSelect(); }
    if (view === "settings") { renderSettingsForm(); renderTeamCard(); }
    if (view === "packages") renderPackagesView(arg);
    if (view === "management") renderManagementView(arg);
    if (view === "calendar") renderCalendarView();
    if (view === "work") renderWorkView(arg);
    if (view === "content-production") renderContentProductionView();
    if (view === "whatsapp") renderWhatsAppView();
    if (view === "tasks") renderTasksView();
    if (view === "backup") renderBackupList();
    if (view === "my-finance") window.AgencyMyFinance?.render(arg || "overview");

    window.AgencyOSMobile?.onViewChange?.(view, arg);
    closeSidebarMobile();
  }

  function initNavigation() {
    $$(".nav-item[data-view]").forEach((nav) => {
      nav.addEventListener("click", (e) => {
        e.preventDefault();
        const view = nav.dataset.view;
        const href = nav.getAttribute("href") || "";
        const arg = (view === "work" || view === "my-finance") && href.includes("/") ? href.split("/")[1] : "";
        window.location.hash = arg ? `${view}/${arg}` : view;
        setActiveView(view, arg);
      });
    });

    // Collapsible groups (Work, Finance)
    $$(".nav-parent[data-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.classList.toggle("open");
        const sub = document.getElementById(btn.dataset.toggle);
        if (sub) sub.classList.toggle("open");
      });
    });

    // Links that open a view without becoming "active" (e.g. Packages -> Clients)
    $$(".nav-item[data-goto]").forEach((nav) => {
      nav.addEventListener("click", (e) => {
        e.preventDefault();
        window.location.hash = nav.dataset.goto;
        setActiveView(nav.dataset.goto);
      });
    });

    $$('.link-btn[data-view]').forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const view = btn.dataset.view;
        window.location.hash = view;
        setActiveView(view);
      });
    });

    window.addEventListener("hashchange", () => {
      const { view, arg } = parseHash();
      setActiveView(view, arg);
    });
  }

  /* ====================== Agency Calendar ====================== */
  const CAL = { view: "month", cursor: new Date(), miniCursor: null, events: [], hidden: new Set(), editingId: null, search: "", client: "all", moreDate: null };
  const CAL_TYPE_LABEL = { payment: "Payment due", lead: "Lead follow-up", job: "Job due", package: "Package ends", manual: "My event" };
  const CAL_LINK_LABEL = { payments: "Payments", leads: "Leads", clients: "Clients" };
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const DAYS_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const DAYS_TINY = ["S","M","T","W","T","F","S"];
  const CAL_HOUR_H = 52;

  const calFmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const calParse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const calAddDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const calMinOf = (hhmm) => {
    const [h, m] = String(hhmm || "").split(":").map(Number);
    return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : 9 * 60;
  };
  const calHourLabel = (h) => h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`;
  const calFmtTime = (t) => {
    if (!t) return "";
    const [h, m] = String(t).split(":").map(Number);
    if (!Number.isFinite(h)) return t;
    const ap = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m || 0).padStart(2, "0")} ${ap}`;
  };

  function calClientDirectory() {
    const map = new Map();
    const byName = new Map();
    const upsert = (id, name, biz) => {
      const cleanId = String(id || "").trim();
      const cleanName = String(name || biz || "").trim();
      if (!cleanId && !cleanName) return;
      const nameKey = cleanName.toLowerCase();
      let key = cleanId || (byName.get(nameKey) || `name:${nameKey}`);
      if (cleanId && !map.has(cleanId) && nameKey && byName.has(nameKey)) {
        const oldKey = byName.get(nameKey);
        if (oldKey.startsWith("name:") && map.has(oldKey)) {
          const prev = map.get(oldKey);
          map.delete(oldKey);
          map.set(cleanId, { ...prev, key: cleanId, clientId: cleanId });
        }
      }
      if (!map.has(key)) map.set(key, { key, clientId: cleanId, name: cleanName || cleanId, count: 0 });
      else {
        const cur = map.get(key);
        if (cleanId && !cur.clientId) cur.clientId = cleanId;
        if (cleanName && cur.name === cur.clientId) cur.name = cleanName;
      }
      if (nameKey && (!byName.has(nameKey) || cleanId)) byName.set(nameKey, key);
    };
    (state.payments || []).forEach((p) => upsert(p.clientId, p.clientName, p.businessName));
    (state.clients || []).forEach((c) => upsert(c.clientId, c.clientName, c.businessName));
    CAL.events.forEach((e) => upsert(e.clientId, e.clientName, ""));
    const list = Array.from(map.values());
    list.forEach((c) => {
      c.count = CAL.events.filter((e) =>
        (c.clientId && String(e.clientId || "") === c.clientId) ||
        (!c.clientId && String(e.clientName || "").trim().toLowerCase() === c.name.toLowerCase()) ||
        (c.name && String(e.clientName || "").trim().toLowerCase() === c.name.toLowerCase())
      ).length;
    });
    return list.sort((a, b) => (b.count > 0) - (a.count > 0) || b.count - a.count || a.name.localeCompare(b.name));
  }

  function populateCalClientControls() {
    const clients = calClientDirectory();
    const filterSel = $("#calClientFilter");
    if (filterSel) {
      const keep = CAL.client || "all";
      filterSel.innerHTML = `<option value="all">All Clients</option>` +
        clients.map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.count ? `${c.name} (${c.count})` : c.name)}</option>`).join("");
      filterSel.value = [...filterSel.options].some((o) => o.value === keep) ? keep : "all";
      CAL.client = filterSel.value;
    }
    const modalSel = $("#calClientInput");
    if (modalSel) {
      const keep = modalSel.value || "";
      const withIds = clients.filter((c) => c.clientId);
      modalSel.innerHTML = `<option value="">General event (no client)</option>` +
        withIds.map((c) => `<option value="${escapeHtml(c.clientId)}">${escapeHtml(c.name)}</option>`).join("");
      modalSel.value = [...modalSel.options].some((o) => o.value === keep) ? keep : "";
    }
  }

  function calMatchesClient(e) {
    if (!CAL.client || CAL.client === "all") return true;
    const clients = calClientDirectory();
    const target = clients.find((c) => c.key === CAL.client);
    if (!target) return true;
    if (target.clientId && String(e.clientId || "") === target.clientId) return true;
    if (target.name && String(e.clientName || "").trim().toLowerCase() === target.name.toLowerCase()) return true;
    return false;
  }

  function calFilteredBySearch() {
    const q = CAL.search.trim().toLowerCase();
    return CAL.events.filter((e) => {
      if (!calMatchesClient(e)) return false;
      if (!q) return true;
      return [e.title, e.clientName, e.notes, CAL_TYPE_LABEL[e.type]].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }

  function calEventsByDate() {
    const map = {};
    calFilteredBySearch().filter((e) => !CAL.hidden.has(e.type)).forEach((e) => { (map[e.date] = map[e.date] || []).push(e); });
    Object.values(map).forEach((list) => list.sort((a, b) => (a.allDay === b.allDay ? (a.startTime || "").localeCompare(b.startTime || "") : (a.allDay ? -1 : 1))));
    return map;
  }

  function calChip(e) {
    const today = calFmt(new Date());
    const overdue = (e.type === "payment" || e.type === "job") && e.date < today ? " overdue" : "";
    const time = !e.allDay && e.startTime ? `<span class="gcal-chip-time">${escapeHtml(calFmtTime(e.startTime))}</span>` : "";
    return `<div class="cal-chip cal-${e.type}${overdue}" data-evid="${escapeHtml(e.id)}" title="${escapeHtml(e.title)}"><span class="gcal-chip-dot"></span>${time}<span class="gcal-chip-title">${escapeHtml(e.title)}</span></div>`;
  }

  function calLayoutTimedEvents(timed) {
    const sorted = timed.slice().sort((a, b) => calMinOf(a.startTime) - calMinOf(b.startTime));
    const lanes = [];
    const placed = sorted.map((ev) => {
      const start = calMinOf(ev.startTime);
      const rawEnd = ev.endTime ? calMinOf(ev.endTime) : start + 60;
      const end = Math.max(start + 30, rawEnd);
      let lane = lanes.findIndex((laneEnd) => laneEnd <= start);
      if (lane === -1) { lane = lanes.length; lanes.push(end); }
      else lanes[lane] = end;
      return { ev, start, end, lane };
    });
    const total = Math.max(1, lanes.length);
    return placed.map((p) => ({ ...p, total }));
  }

  function renderCalMini(byDate) {
    const host = $("#calMini");
    if (!host) return;
    const mc = CAL.miniCursor || CAL.cursor;
    const y = mc.getFullYear(), m = mc.getMonth();
    const first = new Date(y, m, 1);
    const start = calAddDays(first, -first.getDay());
    const todayKey = calFmt(new Date());
    const selKey = calFmt(CAL.cursor);
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = calAddDays(start, i);
      const key = calFmt(d);
      const hasEv = (byDate[key] || []).length > 0;
      const cls = [
        "gcal-mini-day",
        d.getMonth() !== m ? "is-other" : "",
        key === todayKey ? "is-today" : "",
        key === selKey ? "is-selected" : "",
        hasEv ? "has-events" : ""
      ].filter(Boolean).join(" ");
      cells += `<button type="button" class="${cls}" data-mini-date="${key}">${d.getDate()}</button>`;
    }
    host.innerHTML = `
      <div class="gcal-mini-head">
        <strong>${MONTHS[m]} ${y}</strong>
        <div class="gcal-mini-nav">
          <button type="button" data-mini-nav="-1" aria-label="Previous month"><i class="fa-solid fa-chevron-left"></i></button>
          <button type="button" data-mini-nav="1" aria-label="Next month"><i class="fa-solid fa-chevron-right"></i></button>
        </div>
      </div>
      <div class="gcal-mini-dows">${DAYS_TINY.map((d) => `<span>${d}</span>`).join("")}</div>
      <div class="gcal-mini-grid">${cells}</div>`;
  }

  function renderCalSidebarMeta(byDate) {
    const src = calFilteredBySearch();
    Object.keys(CAL_TYPE_LABEL).forEach((type) => {
      const el = $(`[data-cal-count="${type}"]`);
      if (el) el.textContent = String(src.filter((e) => e.type === type).length);
    });
    const host = $("#calSummaryStats");
    if (!host) return;
    const today = calFmt(new Date());
    const weekEnd = calFmt(calAddDays(new Date(), 7));
    const visible = src.filter((e) => !CAL.hidden.has(e.type));
    const todayCount = (byDate[today] || []).length;
    const overdueCount = visible.filter((e) => (e.type === "payment" || e.type === "job") && e.date < today).length;
    const upcomingCount = visible.filter((e) => e.date >= today && e.date <= weekEnd).length;
    host.innerHTML = `
      <div class="gcal-card-label">Overview</div>
      <div class="gcal-stat-list">
        <div class="gcal-stat-row"><span>Today</span><b>${todayCount}</b></div>
        <div class="gcal-stat-row"><span>Next 7 days</span><b>${upcomingCount}</b></div>
        <div class="gcal-stat-row ${overdueCount ? "is-danger" : ""}"><span>Overdue</span><b>${overdueCount}</b></div>
      </div>`;
  }

  function calDayCell(date, byDate, opts = {}) {
    const key = calFmt(date);
    const list = byDate[key] || [];
    const max = opts.max || 3;
    const shown = list.slice(0, max).map(calChip).join("");
    const more = list.length > max ? `<button type="button" class="cal-more" data-more-date="${key}">+${list.length - max} more</button>` : "";
    const isToday = key === calFmt(new Date());
    const isFirst = date.getDate() === 1;
    const dayLabel = isFirst ? `${MONTHS[date.getMonth()].slice(0, 3)} 1` : date.getDate();
    const cls = ["cal-cell", opts.other ? "other" : "", isToday ? "today" : "", date.getDay() === 0 || date.getDay() === 6 ? "is-weekend" : ""].filter(Boolean).join(" ");
    return `<div class="${cls}" data-date="${key}"><div class="cal-daynum"><span>${dayLabel}</span></div><div class="gcal-cell-events">${shown}${more}</div></div>`;
  }

  function calRenderTimeGrid(days, byDate) {
    const todayKey = calFmt(new Date());
    const now = new Date();
    const nowTop = ((now.getHours() * 60 + now.getMinutes()) / 60) * CAL_HOUR_H;
    const isDay = days.length === 1;

    const headCols = days.map((d) => {
      const key = calFmt(d);
      const isToday = key === todayKey;
      return `<div class="gcal-time-col-head ${isToday ? "is-today" : ""}" data-gotoday="${key}">
        <span>${DAYS_SHORT[d.getDay()].toUpperCase()}</span>
        <b>${d.getDate()}</b>
      </div>`;
    }).join("");

    const allDayCols = days.map((d) => {
      const key = calFmt(d);
      const allDayList = (byDate[key] || []).filter((e) => e.allDay || !e.startTime);
      return `<div class="gcal-allday-cell" data-date="${key}">${allDayList.map(calChip).join("")}</div>`;
    }).join("");

    const gutter = Array.from({ length: 24 }, (_, h) => `<div class="gcal-time-label"><span>${h === 0 ? "" : calHourLabel(h)}</span></div>`).join("");

    const cols = days.map((d) => {
      const key = calFmt(d);
      const timed = (byDate[key] || []).filter((e) => !e.allDay && e.startTime);
      const laid = calLayoutTimedEvents(timed);
      const slots = Array.from({ length: 24 }, (_, h) => `<div class="gcal-hour-slot" data-slot-date="${key}" data-slot-hour="${h}"></div>`).join("");
      const evBlocks = laid.map(({ ev, start, end, lane, total }) => {
        const top = (start / 60) * CAL_HOUR_H;
        const height = Math.max(24, ((end - start) / 60) * CAL_HOUR_H - 2);
        const leftPct = (lane / total) * 100;
        const widthPct = 100 / total;
        const overdue = (ev.type === "payment" || ev.type === "job") && ev.date < todayKey ? " overdue" : "";
        return `<div class="gcal-timed-ev cal-${ev.type}${overdue}" data-evid="${escapeHtml(ev.id)}" style="top:${top}px;height:${height}px;left:calc(${leftPct}% + 2px);width:calc(${widthPct}% - 4px)" title="${escapeHtml(ev.title)}">
          <b>${escapeHtml(ev.title)}</b>
          <span>${escapeHtml(calFmtTime(ev.startTime))}${ev.endTime ? " – " + escapeHtml(calFmtTime(ev.endTime)) : ""}</span>
        </div>`;
      }).join("");
      const nowLine = key === todayKey ? `<div class="gcal-now-line" style="top:${nowTop}px"><i></i></div>` : "";
      return `<div class="gcal-time-col" data-col-date="${key}">${slots}${evBlocks}${nowLine}</div>`;
    }).join("");

    return `<div class="gcal-time-wrap ${isDay ? "is-day" : "is-week"}">
      <div class="gcal-time-head" style="--cal-cols:${days.length}">
        <div class="gcal-time-tz">IST</div>
        ${headCols}
      </div>
      <div class="gcal-allday-row" style="--cal-cols:${days.length}">
        <div class="gcal-allday-lbl">All-day</div>
        ${allDayCols}
      </div>
      <div class="gcal-time-scroll" id="calTimeScroll">
        <div class="gcal-time-body" style="--cal-cols:${days.length};height:${24 * CAL_HOUR_H}px">
          <div class="gcal-time-gutter">${gutter}</div>
          ${cols}
        </div>
      </div>
    </div>`;
  }

  function calTitleText() {
    const c = CAL.cursor;
    if (CAL.view === "month") return `${MONTHS[c.getMonth()]} ${c.getFullYear()}`;
    if (CAL.view === "week") {
      const s = calAddDays(c, -c.getDay()), e = calAddDays(s, 6);
      if (s.getMonth() === e.getMonth()) return `${MONTHS[s.getMonth()]} ${s.getDate()} – ${e.getDate()}, ${e.getFullYear()}`;
      return `${MONTHS[s.getMonth()].slice(0, 3)} ${s.getDate()} – ${MONTHS[e.getMonth()].slice(0, 3)} ${e.getDate()}, ${e.getFullYear()}`;
    }
    if (CAL.view === "day") return `${DAYS_SHORT[c.getDay()]}, ${c.getDate()} ${MONTHS[c.getMonth()]} ${c.getFullYear()}`;
    return "Upcoming Schedule (60 days)";
  }

  function drawCalendar() {
    $("#calTitle").textContent = calTitleText();
    $$("#calViews button").forEach((b) => b.classList.toggle("active", b.dataset.calview === CAL.view));
    const byDate = calEventsByDate();
    renderCalMini(byDate);
    renderCalSidebarMeta(byDate);

    const body = $("#calBody");
    const c = CAL.cursor;
    const todayKey = calFmt(new Date());
    let html = "";

    if (CAL.view === "month") {
      const first = new Date(c.getFullYear(), c.getMonth(), 1);
      const start = calAddDays(first, -first.getDay());
      html = `<div class="cal-grid">${DAYS_SHORT.map((d) => `<div class="cal-dow">${d}</div>`).join("")}`;
      for (let i = 0; i < 42; i++) {
        const d = calAddDays(start, i);
        html += calDayCell(d, byDate, { other: d.getMonth() !== c.getMonth() });
      }
      html += "</div>";
      if (CAL.moreDate) {
        const mDate = calParse(CAL.moreDate);
        const list = byDate[CAL.moreDate] || [];
        html += `<div class="gcal-more-pop" id="calMorePop">
          <div class="gcal-more-head">
            <div><small>${DAYS_SHORT[mDate.getDay()].toUpperCase()}</small><strong>${mDate.getDate()} ${MONTHS[mDate.getMonth()]}</strong></div>
            <div class="gcal-more-actions">
              ${canAction("calendar", "create") ? `<button type="button" class="btn btn-outline btn-sm" data-add-date="${CAL.moreDate}"><i class="fa-solid fa-plus"></i> Add</button>` : ""}
              <button type="button" class="icon-btn" id="calMoreClose" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
            </div>
          </div>
          <div class="gcal-more-list">${list.length ? list.map(calChip).join("") : `<p class="muted">No events.</p>`}</div>
        </div>`;
      }
    } else if (CAL.view === "week") {
      const start = calAddDays(c, -c.getDay());
      const days = Array.from({ length: 7 }, (_, i) => calAddDays(start, i));
      html = calRenderTimeGrid(days, byDate);
    } else if (CAL.view === "day") {
      html = calRenderTimeGrid([new Date(c.getFullYear(), c.getMonth(), c.getDate())], byDate);
    } else {
      let any = false;
      const tomorrowKey = calFmt(calAddDays(new Date(), 1));
      html = `<div class="gcal-agenda-wrap">`;
      for (let i = 0; i < 60; i++) {
        const d = calAddDays(c, i), key = calFmt(d), list = byDate[key] || [];
        if (!list.length) continue;
        any = true;
        const tag = key === todayKey ? `<span class="gcal-today-tag">Today</span>` : key === tomorrowKey ? `<span class="gcal-tomorrow-tag">Tomorrow</span>` : "";
        html += `<div class="cal-agenda-day ${key === todayKey ? "is-today" : ""}">
          <div class="cal-agenda-date" data-gotoday="${key}">
            <b>${d.getDate()}</b>
            <span>${MONTHS[d.getMonth()].slice(0, 3)}, ${DAYS_SHORT[d.getDay()]}</span>
          </div>
          <div class="cal-agenda-list">
            ${tag}
            ${list.map((ev) => {
              const tLabel = ev.allDay || !ev.startTime ? "All day" : `${calFmtTime(ev.startTime)}${ev.endTime ? " – " + calFmtTime(ev.endTime) : ""}`;
              return `<div class="gcal-agenda-row" data-evid="${escapeHtml(ev.id)}">
                <span class="gcal-agenda-dot cal-${ev.type}"></span>
                <span class="gcal-agenda-time">${escapeHtml(tLabel)}</span>
                <span class="gcal-agenda-title">${escapeHtml(ev.title)}</span>
                <span class="gcal-agenda-type">${escapeHtml(CAL_TYPE_LABEL[ev.type] || ev.type)}</span>
              </div>`;
            }).join("")}
          </div>
        </div>`;
      }
      html += `</div>`;
      if (!any) html = `<div class="cal-empty"><i class="fa-regular fa-calendar"></i><p>No upcoming events in the next 60 days.</p>${canAction("calendar", "create") ? `<button type="button" class="btn btn-primary btn-sm" id="calEmptyAdd"><i class="fa-solid fa-plus"></i> Create Event</button>` : ""}</div>`;
    }
    body.innerHTML = html;
    const scroller = $("#calTimeScroll");
    if (scroller) scroller.scrollTop = 8 * CAL_HOUR_H - 16;
  }

  async function renderCalendarView() {
    try {
      const res = await Api.getCalendar();
      CAL.events = res.events || [];
    } catch (err) {
      showToast("Calendar load na thayu: " + err.message, "error");
    }
    populateCalClientControls();
    drawCalendar();
  }

  function openCalEventModal(ev = null, dateStr = "", startTime = "", endTime = "") {
    populateCalClientControls();
    CAL.editingId = ev ? ev.id : null;
    $("#calEventModalTitle").textContent = ev ? "Edit Event" : "Add Event";
    $("#calTitleInput").value = ev ? ev.title : "";
    if ($("#calClientInput")) {
      const fallbackClient = CAL.client && CAL.client !== "all" && !CAL.client.startsWith("name:") ? CAL.client : "";
      $("#calClientInput").value = ev ? (ev.clientId || "") : fallbackClient;
    }
    $("#calDateInput").value = ev ? ev.date : (dateStr || calFmt(CAL.cursor));
    $("#calAllDayInput").checked = ev ? !!ev.allDay : !startTime;
    $("#calStartInput").value = ev ? ev.startTime || "" : startTime;
    $("#calEndInput").value = ev ? ev.endTime || "" : endTime;
    $("#calNotesInput").value = ev ? ev.notes || "" : "";
    const canSave = ev ? canAction("calendar","edit") : canAction("calendar","create");
    $("#calEventDeleteBtn").hidden = !ev || !canAction("calendar","delete");
    [$("#calTitleInput"), $("#calClientInput"), $("#calDateInput"), $("#calAllDayInput"), $("#calStartInput"), $("#calEndInput"), $("#calNotesInput")].forEach(el => { if (el) el.disabled = !canSave; });
    $("#calEventForm button[type=submit]").innerHTML = canSave ? `<i class="fa-solid fa-check"></i> Save Event` : "Close";
    syncCalAllDay();
    $("#calEventOverlay").hidden = false;
    $("#calTitleInput").focus();
  }
  function closeCalEventModal() { $("#calEventOverlay").hidden = true; CAL.editingId = null; }
  function syncCalAllDay() {
    const allDay = $("#calAllDayInput").checked;
    $("#calStartWrap").style.display = allDay ? "none" : "";
    $("#calEndWrap").style.display = allDay ? "none" : "";
  }

  function openCalDetail(ev) {
    $("#calDetailTitle").textContent = ev.title;
    const timeVal = ev.allDay || !ev.startTime ? "All day" : `${calFmtTime(ev.startTime)}${ev.endTime ? " – " + calFmtTime(ev.endTime) : ""}`;
    const rows = [
      ["Type", `<span class="cal-chip cal-${ev.type}" style="display:inline-flex">${escapeHtml(CAL_TYPE_LABEL[ev.type] || ev.type)}</span>`, true],
      ["Date", fmtDate(ev.date), false],
      ["Time", timeVal, false],
      ev.clientName ? ["Client", ev.clientName + (ev.clientId ? ` (${ev.clientId})` : ""), false] : null,
      ev.notes ? ["Notes", ev.notes, false] : null
    ].filter(Boolean);
    $("#calDetailBody").innerHTML =
      rows.map(([k, v, raw]) => `<div class="cal-detail-row"><b>${k}</b><span>${raw ? v : escapeHtml(v)}</span></div>`).join("") +
      `<div class="modal-footer"><button type="button" class="btn btn-primary" id="calDetailOpen">Open ${CAL_LINK_LABEL[ev.link] || (String(ev.link || "").startsWith("work/") ? "Work Detail" : "View")}</button></div>`;
    $("#calDetailOpen").onclick = () => {
      $("#calDetailOverlay").hidden = true;
      window.location.hash = ev.link;
      const [v, a] = String(ev.link || "dashboard").split("/");
      setActiveView(v, a ? decodeURIComponent(a) : "");
    };
    $("#calDetailOverlay").hidden = false;
  }

  function initCalendar() {
    $("#calAddBtn")?.addEventListener("click", () => openCalEventModal(null));
    $("#calTodayBtn")?.addEventListener("click", () => {
      CAL.cursor = new Date();
      CAL.miniCursor = new Date(CAL.cursor.getFullYear(), CAL.cursor.getMonth(), 1);
      CAL.moreDate = null;
      drawCalendar();
    });
    const step = (dir) => {
      const c = new Date(CAL.cursor);
      if (CAL.view === "month") c.setMonth(c.getMonth() + dir, 1);
      else if (CAL.view === "week") c.setDate(c.getDate() + 7 * dir);
      else if (CAL.view === "day") c.setDate(c.getDate() + dir);
      else c.setDate(c.getDate() + 30 * dir);
      CAL.cursor = c;
      CAL.miniCursor = new Date(c.getFullYear(), c.getMonth(), 1);
      CAL.moreDate = null;
      drawCalendar();
    };
    $("#calPrevBtn")?.addEventListener("click", () => step(-1));
    $("#calNextBtn")?.addEventListener("click", () => step(1));
    $$("#calViews button").forEach((b) => b.addEventListener("click", () => {
      CAL.view = b.dataset.calview;
      CAL.moreDate = null;
      drawCalendar();
    }));
    $("#calClientFilter")?.addEventListener("change", (e) => {
      CAL.client = e.target.value || "all";
      CAL.moreDate = null;
      drawCalendar();
    });
    $("#calSearchInput")?.addEventListener("input", (e) => {
      CAL.search = e.target.value;
      CAL.moreDate = null;
      drawCalendar();
    });
    $("#calMini")?.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-mini-nav]");
      if (nav) {
        const base = CAL.miniCursor || new Date(CAL.cursor.getFullYear(), CAL.cursor.getMonth(), 1);
        CAL.miniCursor = new Date(base.getFullYear(), base.getMonth() + Number(nav.dataset.miniNav), 1);
        renderCalMini(calEventsByDate());
        return;
      }
      const dBtn = e.target.closest("[data-mini-date]");
      if (dBtn) {
        CAL.cursor = calParse(dBtn.dataset.miniDate);
        CAL.miniCursor = new Date(CAL.cursor.getFullYear(), CAL.cursor.getMonth(), 1);
        CAL.moreDate = null;
        drawCalendar();
      }
    });
    $$("#calLegend .cal-leg").forEach((b) => b.addEventListener("click", () => {
      const t = b.dataset.type;
      CAL.hidden.has(t) ? CAL.hidden.delete(t) : CAL.hidden.add(t);
      b.classList.toggle("on", !CAL.hidden.has(t));
      drawCalendar();
    }));

    $("#calBody")?.addEventListener("click", (e) => {
      if (e.target.closest("#calMoreClose")) { CAL.moreDate = null; drawCalendar(); return; }
      const addDateBtn = e.target.closest("[data-add-date]");
      if (addDateBtn && canAction("calendar", "create")) {
        const d = addDateBtn.dataset.addDate;
        CAL.moreDate = null;
        drawCalendar();
        openCalEventModal(null, d);
        return;
      }
      const chip = e.target.closest("[data-evid]");
      if (chip) {
        const ev = CAL.events.find((x) => x.id === chip.dataset.evid);
        if (!ev) return;
        ev.source === "manual" && (canAction("calendar","edit") || canAction("calendar","delete")) ? openCalEventModal(ev) : openCalDetail(ev);
        return;
      }
      const more = e.target.closest("[data-more-date]");
      if (more) { CAL.moreDate = more.dataset.moreDate; drawCalendar(); return; }
      const goDay = e.target.closest("[data-gotoday]");
      if (goDay) { CAL.cursor = calParse(goDay.dataset.gotoday); CAL.view = "day"; CAL.moreDate = null; drawCalendar(); return; }
      if (e.target.closest("#calEmptyAdd")) { e.preventDefault(); openCalEventModal(null, calFmt(CAL.cursor)); return; }
      const slot = e.target.closest("[data-slot-date]");
      if (slot && canAction("calendar", "create")) {
        const h = Number(slot.dataset.slotHour);
        const startT = `${String(h).padStart(2, "0")}:00`;
        const endT = `${String(Math.min(23, h + 1)).padStart(2, "0")}:00`;
        openCalEventModal(null, slot.dataset.slotDate, startT, endT);
        return;
      }
      if (e.target.closest("#calMorePop")) return;
      if (CAL.moreDate) { CAL.moreDate = null; drawCalendar(); return; }
      const cell = e.target.closest("[data-date]");
      if (cell && canAction("calendar","create")) openCalEventModal(null, cell.dataset.date);
    });

    $("#calAllDayInput")?.addEventListener("change", syncCalAllDay);
    $("#calEventClose")?.addEventListener("click", closeCalEventModal);
    $("#calEventCancelBtn")?.addEventListener("click", closeCalEventModal);
    $("#calDetailClose")?.addEventListener("click", () => { $("#calDetailOverlay").hidden = true; });

    $("#calEventForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const canSave = CAL.editingId ? canAction("calendar","edit") : canAction("calendar","create");
      if (!canSave) { closeCalEventModal(); return; }
      const payload = {
        title: $("#calTitleInput").value.trim(),
        clientId: $("#calClientInput")?.value || "",
        date: $("#calDateInput").value,
        allDay: $("#calAllDayInput").checked,
        startTime: $("#calStartInput").value,
        endTime: $("#calEndInput").value,
        notes: $("#calNotesInput").value.trim()
      };
      try {
        if (CAL.editingId) await Api.updateCalendarEvent(CAL.editingId, payload);
        else await Api.createCalendarEvent(payload);
        closeCalEventModal();
        showToast("Event saved", "success");
        await renderCalendarView();
      } catch (err) {
        showToast("Save na thayu: " + err.message, "error");
      }
    });

    $("#calEventDeleteBtn")?.addEventListener("click", () => {
      const id = CAL.editingId;
      if (!id) return;
      openConfirm("Delete this event?", "Aa event kayam mate delete thai jase.", async () => {
        try {
          await Api.deleteCalendarEvent(id);
          closeCalEventModal();
          showToast("Event deleted", "success");
          await renderCalendarView();
        } catch (err) {
          showToast("Delete na thayu: " + err.message, "error");
        }
      });
    });
  }

  function openSidebarMobile() {
    $("#sidebar").classList.add("open");
    $("#sidebarOverlay").classList.add("show");
  }
  function closeSidebarMobile() {
    $("#sidebar").classList.remove("open");
    $("#sidebarOverlay").classList.remove("show");
  }

  function initSidebarToggle() {
    $("#burgerBtn").addEventListener("click", openSidebarMobile);
    $("#sidebarClose").addEventListener("click", closeSidebarMobile);
    $("#sidebarOverlay").addEventListener("click", closeSidebarMobile);
  }

  /* ------------------------------------------------------------------ */
  /* Dark mode / theme                                                  */
  /* ------------------------------------------------------------------ */
  function applySettingsToUI() {
    document.body.classList.toggle("dark-mode", !!state.settings.darkMode);
    document.body.setAttribute("data-theme", state.settings.themeColor || "teal");
    $("#sidebarAgencyName").textContent = state.settings.companyName || "My Agency";

    const darkIcon = $("#darkModeToggle i");
    if (darkIcon) darkIcon.className = state.settings.darkMode ? "fa-solid fa-sun" : "fa-solid fa-moon";
  }

  async function toggleDarkMode() {
    state.settings.darkMode = !state.settings.darkMode;
    applySettingsToUI();
    try {
      await Api.updateSettings({ darkMode: state.settings.darkMode });
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function initDarkModeToggle() {
    $("#darkModeToggle").addEventListener("click", toggleDarkMode);
  }

  /* ------------------------------------------------------------------ */
  /* Greeting / topbar date                                             */
  /* ------------------------------------------------------------------ */
  function renderGreeting() {
    const hour = new Date().getHours();
    const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
    const name = (state.settings.companyName || "Jay Kodavla").split(" ")[0];
    $("#greetingText").textContent = `Good ${part}, ${name} 👋`;
    $("#topbarDate").textContent = new Date().toLocaleDateString("en-IN", {
      weekday: "long", day: "2-digit", month: "long", year: "numeric"
    });
  }

  /* ------------------------------------------------------------------ */
  /* Notifications (derived from upcoming due payments)                 */
  /* ------------------------------------------------------------------ */
  function renderNotifications() {
    const list = $("#notifList");
    const dot = $("#notifDot");
    if (!state.dashboard) return;
    const upcoming = state.dashboard.upcomingDue || [];
    if (!upcoming.length) {
      list.innerHTML = `<div class="notif-empty" style="padding:16px; font-size:12.5px; color:var(--text-muted);">No pending notifications.</div>`;
      dot.hidden = true;
      return;
    }
    dot.hidden = false;
    list.innerHTML = upcoming.map((p) => `
      <div class="notif-item" style="padding:12px 16px; border-bottom:1px solid var(--border); font-size:12.5px;">
        <b>${escapeHtml(p.clientName)}</b> has ${fmtMoney(p.pendingAmount)} pending, due ${fmtDate(p.dueDate)}.
      </div>
    `).join("");
  }

  function initNotifications() {
    $("#notifBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const panel = $("#notifPanel");
      panel.hidden = !panel.hidden;
    });
    document.addEventListener("click", (e) => {
      const panel = $("#notifPanel");
      if (!panel.hidden && !panel.contains(e.target) && e.target.id !== "notifBtn") {
        panel.hidden = true;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard                                                          */
  /* ------------------------------------------------------------------ */
  async function loadDashboard() {
    state.dashboard = await Api.getDashboard(state.dashboardMonth);
    renderDashboard();
    renderNotifications();
  }

  function monthLabel(key) {
    if (key === "all") return "All Time";
    const [y, m] = key.split("-");
    const date = new Date(Number(y), Number(m) - 1, 1);
    const label = date.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    return key === currentMonthKey() ? `${label} (Current)` : label;
  }

  function renderMonthFilter(d) {
    const sel = $("#dashboardMonthFilter");
    if (!sel) return;

    const months = new Set(d.availableMonths || []);
    months.add(currentMonthKey());
    const sorted = Array.from(months).sort((a, b) => b.localeCompare(a));
    const options = ["all", ...sorted];
    const html = options.map((key) => `<option value="${key}">${monthLabel(key)}</option>`).join("");
if (sel.innerHTML !== html) sel.innerHTML = html;
    sel.value = state.dashboardMonth;
    sel.classList.toggle("is-current", state.dashboardMonth === currentMonthKey());
  }

  function renderDashboard() {
    const d = state.dashboard;
    if (!d) return;

    renderMonthFilter(d);

    $("#statTotalBusiness").textContent = fmtMoney(d.totalBusiness);
    $("#statReceived").textContent = fmtMoney(d.received);
    $("#statPending").textContent = fmtMoney(d.pending);
    $("#statClients").textContent = d.totalClients;
    $("#statMonthlyIncome").textContent = fmtMoney(d.monthlyBusiness);
    const monthlyIncomeLabel = $("#statMonthlyIncomeLabel");
    if (monthlyIncomeLabel) monthlyIncomeLabel.textContent = `Monthly Income (${monthShortLabel(currentMonthKey())})`;

    // Expenses + profit for the current calendar month (mirrors how
    // Monthly Income always reflects the actual current month too).
    const todayStr = new Date().toISOString().slice(0, 10);
    const thisMonth = currentMonthKey();
    const monthlyExpenses = state.expenses
      .filter((e) => monthKeyOf(e.date) === thisMonth)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const spentToday = state.expenses
      .filter((e) => e.date === todayStr)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const monthlyProfit = (d.monthlyBusiness || 0) - monthlyExpenses;

    const monthlyExpensesLabel = $("#statMonthlyExpensesLabel");
    if (monthlyExpensesLabel) monthlyExpensesLabel.textContent = `This Month Expenses (${monthShortLabel(thisMonth)})`;
    $("#statMonthlyExpenses").textContent = fmtMoney(monthlyExpenses);

    const monthlyProfitLabel = $("#statMonthlyProfitLabel");
    if (monthlyProfitLabel) monthlyProfitLabel.textContent = `This Month Profit (${monthShortLabel(thisMonth)})`;
    $("#statMonthlyProfit").textContent = fmtMoney(monthlyProfit);

    const profitCard = $("#statMonthlyProfitCard");
    const profitTrend = $("#statMonthlyProfitTrend");
    if (profitCard && profitTrend) {
      profitCard.classList.remove("green", "rose");
      profitCard.classList.add(monthlyProfit >= 0 ? "green" : "rose");
      profitTrend.classList.remove("up", "down");
      profitTrend.classList.add(monthlyProfit >= 0 ? "up" : "down");
      profitTrend.innerHTML = monthlyProfit >= 0
        ? `<i class="fa-solid fa-arrow-trend-up"></i>`
        : `<i class="fa-solid fa-arrow-trend-down"></i>`;
    }

    $("#todayCollected").textContent = fmtMoney(d.todaysCollection);
    $("#todayPending").textContent = fmtMoney(d.todaysPending);
    const todaySpentEl = $("#todaySpent");
    if (todaySpentEl) todaySpentEl.textContent = fmtMoney(spentToday);
    $("#progressPercent").textContent = `${d.paymentProgress}%`;
    $("#progressFill").style.width = `${Math.min(d.paymentProgress, 100)}%`;
    window.AgencyOSMobile?.refreshIfActive?.("dashboard");

    // Recent payments table
    const recentBody = $("#recentPaymentsTable tbody");
    recentBody.innerHTML = (d.recentPayments || []).map((p) => `
      <tr>
        <td>${escapeHtml(p.clientName)}</td>
        <td>${escapeHtml(p.category)}</td>
        <td>${fmtMoney(p.totalAmount)}</td>
        <td><span class="badge ${statusClass(p.status)}">${escapeHtml(p.status)}</span></td>
        <td>${fmtDate(p.date)}${p.paidAmount > 0 && p.paidDate ? `<div class="pay-date-sub">Paid: ${fmtDate(p.paidDate)}</div>` : ""}</td>
      </tr>
    `).join("") || `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No payments yet.</td></tr>`;

    // Upcoming due table
    const upcomingBody = $("#upcomingDueTable tbody");
    upcomingBody.innerHTML = (d.upcomingDue || []).map((p) => `
      <tr>
        <td>${escapeHtml(p.clientName)}</td>
        <td>${fmtMoney(p.pendingAmount)}</td>
        <td>${fmtDate(p.dueDate)}</td>
      </tr>
    `).join("") || `<tr><td colspan="3" style="text-align:center; color:var(--text-muted);">Nothing due.</td></tr>`;

    renderCharts(d);
  }

  function renderCharts(d) {
    if (typeof Chart === "undefined") return;

    // Status pie chart
    const pieCtx = $("#statusPieChart");
    if (pieCtx) {
      const counts = d.statusCounts || { Paid: 0, Partial: 0, Pending: 0 };
      if (state.charts.pie) state.charts.pie.destroy();
      state.charts.pie = new Chart(pieCtx, {
        type: "doughnut",
        data: {
          labels: ["Paid", "Partial", "Pending"],
          datasets: [{
            data: [counts.Paid, counts.Partial, counts.Pending],
            backgroundColor: ["#1f9d75", "#e0a300", "#e2544c"],
            borderWidth: 0
          }]
        },
        options: { plugins: { legend: { position: "bottom" } }, cutout: "65%" }
      });
    }

    // Monthly income trend
    const monthlyCtx = $("#monthlyIncomeChart");
    if (monthlyCtx) {
      const entries = Object.entries(d.monthlyIncome || {}).sort(([a], [b]) => a.localeCompare(b));
      if (state.charts.monthly) state.charts.monthly.destroy();
      state.charts.monthly = new Chart(monthlyCtx, {
        type: "line",
        data: {
          labels: entries.map(([k]) => monthAbbrev(k)),
          datasets: [{
            label: "Income",
            data: entries.map(([, v]) => v),
            borderColor: "#12756c",
            backgroundColor: "rgba(18,117,108,0.12)",
            fill: true,
            tension: 0.35
          }]
        },
        options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      });
    }

    // Category chart
    const categoryCtx = $("#categoryChart");
    if (categoryCtx) {
      const entries = Object.entries(d.categoryTotals || {});
      if (state.charts.category) state.charts.category.destroy();
      state.charts.category = new Chart(categoryCtx, {
        type: "bar",
        data: {
          labels: entries.map(([k]) => k),
          datasets: [{
            label: "Business",
            data: entries.map(([, v]) => v),
            backgroundColor: "#7c6cf0"
          }]
        },
        options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Overview — computed analytics (One-Time Jobs + Packages + Leads)   */
  /* ------------------------------------------------------------------ */
  async function loadOverview() {
    state.overview = await Api.getOverview(state.overviewMonth);
    renderOverview();
  }

  function renderOverviewMonthFilter(o) {
    const sel = $("#overviewMonthFilter");
    if (!sel) return;
    const months = new Set(o.availableMonths || []);
    months.add(currentMonthKey());
    const sorted = Array.from(months).sort((a, b) => b.localeCompare(a));
    const options = ["all", ...sorted];
    sel.innerHTML = options.map((key) => `<option value="${key}">${monthLabel(key)}</option>`).join("");
    sel.value = state.overviewMonth;
  }

  function renderOverview() {
    const o = state.overview;
    if (!o) return;

    renderOverviewMonthFilter(o);
    const monthText = o.selectedMonth === "all" ? "All Time" : monthShortLabel(o.selectedMonth);

    // Top stat cards
    $("#ovTotalClients").textContent = o.clients.total;
    $("#ovNewClients").textContent = `↑ ${o.clients.newThisMonth}`;
    $("#ovOneTimeClients").textContent = o.clients.oneTimeOnly;
    $("#ovOneTimeClientsPct").textContent = `${o.clients.total ? Math.round((o.clients.oneTimeOnly / o.clients.total) * 100) : 0}% of total clients`;
    $("#ovPackageClients").textContent = o.clients.package;
    $("#ovPackageClientsPct").textContent = `${o.clients.total ? Math.round((o.clients.package / o.clients.total) * 100) : 0}% of total clients`;
    $("#ovTotalBusinessValue").textContent = fmtMoney(o.business.totalValue);

    // Income split
    $("#ovIncomeHint").textContent = monthText;
    $("#ovOneTimeIncomeVal").textContent = fmtMoney(o.business.oneTimeIncome);
    $("#ovPackageIncomeVal").textContent = fmtMoney(o.business.packageIncome);
    const incomeSum = o.business.oneTimeIncome + o.business.packageIncome;
    $("#ovOneTimeIncomeBar").style.width = `${incomeSum > 0 ? Math.round((o.business.oneTimeIncome / incomeSum) * 100) : 0}%`;
    $("#ovPackageIncomeBar").style.width = `${incomeSum > 0 ? Math.round((o.business.packageIncome / incomeSum) * 100) : 0}%`;
    $("#ovMrr").textContent = fmtMoney(o.business.mrr);
    $("#ovAvgOneTime").innerHTML = `${fmtMoney(o.business.avgRevPerOneTimeClient)} <span class="ov-faint">One-Time</span>`;
    $("#ovAvgPackage").textContent = fmtMoney(o.business.avgRevPerPackageClient);
    const multiplier = o.business.avgRevPerOneTimeClient > 0
      ? (o.business.avgRevPerPackageClient / o.business.avgRevPerOneTimeClient)
      : 0;
    $("#ovAvgMultiplier").textContent = multiplier > 0 ? `(${multiplier.toFixed(1)}x higher)` : "";

    // Completion donut
    const c = o.completion;
    const completedPct = c.totalJobs ? Math.round((c.jobsCompleted / c.totalJobs) * 100) : 0;
    $("#ovCompletionDonut").style.background =
      `conic-gradient(var(--success) 0% ${completedPct}%, var(--warning) ${completedPct}% 100%)`;
    $("#ovTotalJobs").textContent = c.totalJobs;
    $("#ovJobsCompleted").textContent = `${c.jobsCompleted} Completed`;
    $("#ovJobsCompletedPct").textContent = `${completedPct}%`;
    $("#ovJobsActive").textContent = `${c.jobsActive} Active/Running`;
    $("#ovJobsActivePct").textContent = `${100 - completedPct}%`;
    $("#ovPackagesCompleted").innerHTML = `${c.packagesCompleted} <span class="ov-faint">/ ${c.packagesTotal}</span>`;
    $("#ovPackagesRunning").textContent = c.packagesRunning;

    // Package duration
    const durationRows = $("#ovDurationRows");
    if (durationRows) {
      durationRows.innerHTML = (o.packageDuration || []).map((d) => {
        const pct = o.maxDurationCount ? Math.round((d.count / o.maxDurationCount) * 100) : 0;
        const pop = d.count === o.maxDurationCount && d.count > 0 ? `<span class="ov-dur-pop">Popular</span>` : "";
        return `
          <div class="ov-dur-row">
            <div class="ov-dur-label">${escapeHtml(d.label)}</div>
            <div class="ov-dur-track"><div class="ov-dur-fill" style="width:${Math.max(pct, 6)}%;"><span>${d.count}</span></div></div>
            <div class="ov-dur-count">${d.count} pkg${d.count === 1 ? "" : "s"} ${pop}</div>
          </div>`;
      }).join("") || `<p style="color:var(--text-muted);font-size:12.5px;">No packages yet.</p>`;
    }

    // Upsell funnel
    const u = o.upsell;
    $("#ovFunnelAll").textContent = `${u.oneTimeClients} One-Time Clients`;
    $("#ovFunnelConverted").style.width = `${Math.max(u.conversionPercent, u.convertedClients > 0 ? 4 : 0)}%`;
    $("#ovFunnelConverted").textContent = `${u.convertedClients} Converted →`;
    $("#ovFunnelPct").textContent = `${u.conversionPercent}%`;
    $("#ovRepeatRate").textContent = `${u.repeatPercent}%`;
    $("#ovRepeatNote").textContent = `${u.repeatClients} of ${u.packageClients} package clients renewed 2+ packages`;

    // Income by service
    const serviceRows = $("#ovServiceRows");
    $("#ovServiceHint").textContent = monthText;
    const palette = ["var(--violet)", "var(--blue)", "var(--teal-400)", "var(--warning)", "var(--success)", "var(--danger)"];
    if (serviceRows) {
      serviceRows.innerHTML = (o.incomeByService || []).map((s, i) => `
        <div class="ov-cat-item">
          <div class="ov-name">${escapeHtml(s.category)}</div>
          <div class="ov-bar"><i style="width:${s.percent}%;background:${palette[i % palette.length]};"></i></div>
          <div class="ov-val">${fmtMoney(s.amount)}</div>
        </div>
      `).join("") || `<p style="color:var(--text-muted);font-size:12.5px;">No income recorded yet.</p>`;
    }

    // Health signals
    const h = o.health;
    $("#ovOverdue").textContent = h.overduePayments;
    $("#ovPackagesEnding").textContent = h.packagesEndingThisMonth;
    $("#ovExpectedCollectionMonth").textContent = `(${monthShortLabel(currentMonthKey())})`;
    $("#ovExpectedCollection").textContent = fmtMoney(h.expectedCollection);
    $("#ovOutstanding").textContent = fmtMoney(h.totalOutstanding);
    $("#ovFollowups").textContent = h.followupsToday;
    $("#ovNewLeads").textContent = h.newLeadsThisWeek;
  }

  function initOverviewFilter() {
    const sel = $("#overviewMonthFilter");
    if (!sel) return;
    sel.addEventListener("change", async () => {
      state.overviewMonth = sel.value;
      try {
        await loadOverview();
      } catch (err) {
        showToast("Failed to load overview: " + err.message, "error");
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Categories (dropdowns + filters)                                   */
  /* ------------------------------------------------------------------ */
  function populateCategorySelects() {
    const targets = [$("#fCategory"), $("#filterCategory"), $("#reportStatus") ? null : null];
    // Payment form category select (no blank option, required)
    const fCat = $("#fCategory");
    if (fCat) {
      fCat.innerHTML = state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    }
    // Payments filter select (keep "All Categories" first)
    const filterCat = $("#filterCategory");
    if (filterCat) {
      filterCat.innerHTML = `<option value="">All Categories</option>` +
        state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    }
    // One-Time Job category select (same source list as payment categories)
    const jCat = $("#jCategory");
    if (jCat) {
      jCat.innerHTML = state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    }
  }

  function renderCategoriesView() {
    const grid = $("#categoryGrid");
    grid.innerHTML = state.categories.map((c) => `
      <div class="category-chip" data-category="${escapeHtml(c)}">
        <span class="cat-name"><i class="fa-solid fa-tag"></i>${escapeHtml(c)}</span>
        <button type="button" class="delete-category-btn" data-category="${escapeHtml(c)}" aria-label="Delete category">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    `).join("") || `<p style="color:var(--text-muted);">No categories yet.</p>`;

    $$(".delete-category-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.category;
        openConfirm(`Delete category "${name}"?`, "This will not delete existing payments in this category.", async () => {
          try {
            state.categories = await Api.deleteCategory(name);
            populateCategorySelects();
            renderCategoriesView();
            showToast("Category deleted", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    });
  }

  function initCategoryForm() {
    $("#addCategoryForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = $("#newCategoryInput");
      const name = input.value.trim();
      if (!name) return;
      try {
        state.categories = await Api.addCategory(name);
        input.value = "";
        populateCategorySelects();
        renderCategoriesView();
        showToast("Category added", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Payments view                                                      */
  /* ------------------------------------------------------------------ */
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
      return [{ id: "PH-legacy", date: String(p.paidDate || p.date || "").slice(0, 10), amount: paid, mode: "", note: "", addedBy: "" }];
    }
    return [];
  }

  function paymentReceivedInMonth(p, month) {
    const entries = paymentReceiptEntries(p);
    if (!month || month === "all") return entries.reduce((s, h) => s + h.amount, 0);
    return entries.filter((h) => monthKeyOf(h.date) === month).reduce((s, h) => s + h.amount, 0);
  }

  function getFilteredSortedPayments() {
    const search = ($("#paymentSearch").value || "").toLowerCase();
    const month = $("#filterMonth") ? $("#filterMonth").value : "all";
    const category = $("#filterCategory").value;
    const status = $("#filterStatus").value;
    const sort = $("#sortPayments").value;

    let list = state.payments.filter((p) => {
      const matchesSearch = !search ||
        [p.clientName, p.mobile, p.businessName, p.instagram, p.category, p.status, String(p.totalAmount)]
          .some((f) => (f || "").toString().toLowerCase().includes(search));
      const workM = monthKeyOf(p.date);
      const matchesMonth = !month || month === "all" ||
        workM === month ||
        paymentReceivedInMonth(p, month) > 0 ||
        ((Number(p.pendingAmount) || 0) > 0 && Boolean(workM) && workM < month);
      const matchesCategory = !category || p.category === category;
      const matchesStatus = !status || p.status === status;
      return matchesSearch && matchesMonth && matchesCategory && matchesStatus;
    });

    list.sort((a, b) => {
      switch (sort) {
        case "date-asc": return new Date(a.date) - new Date(b.date);
        case "amount-desc": return b.totalAmount - a.totalAmount;
        case "amount-asc": return a.totalAmount - b.totalAmount;
        case "name-asc": return (a.clientName || "").localeCompare(b.clientName || "");
        case "date-desc":
        default: return new Date(b.date) - new Date(a.date);
      }
    });

    return list;
  }

  function populatePaymentsMonthFilter() {
    const sel = $("#filterMonth");
    if (!sel) return;
    const base = availableMonthsFrom(state.payments);
    const paidMonths = state.payments.flatMap((p) => [
      monthKeyOf(p.paidDate),
      ...paymentReceiptEntries(p).map((h) => monthKeyOf(h.date))
    ]).filter(Boolean);
    const months = Array.from(new Set([...base, ...paidMonths])).sort((a, b) => b.localeCompare(a));
    populateMonthSelect(sel, months, state.paymentsFilterMonth);
  }

  function renderPaymentsView() {
    populatePaymentsMonthFilter();
    const list = getFilteredSortedPayments();
    const month = $("#filterMonth") ? $("#filterMonth").value : "all";
    const tbody = $("#paymentsTable tbody");
    const empty = $("#paymentsEmpty");

    if (!list.length) {
      tbody.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = list.map((p) => {
      const st = p.status || "Pending";
      const workM = monthKeyOf(p.date);
      const isCarry = month && month !== "all" && (Number(p.pendingAmount) || 0) > 0 && Boolean(workM) && workM < month;
      const entries = paymentReceiptEntries(p);
      const paidInfo = p.paidAmount > 0 && p.paidDate
        ? `<div class="pay-date-sub">Paid: ${fmtDate(p.paidDate)}${entries.length > 1 ? ` (${entries.length})` : ""}</div>`
        : "";
      const carryTag = isCarry ? `<span class="carry-badge" title="Previous month pending carried forward">Prev Month</span>` : "";
      const addPartialBtn = st === "Partial" && (Number(p.pendingAmount) || 0) > 0
        ? `<button type="button" class="pay-quick-add" data-id="${p.id}" title="Add remaining payment"><i class="fa-solid fa-plus"></i> Add</button>`
        : "";

      return `
      <tr>
        <td>${escapeHtml(p.clientName)}</td>
        <td>${escapeHtml(p.businessName)}</td>
        <td>${escapeHtml(p.category)}</td>
        <td>${fmtMoney(p.totalAmount)}</td>
        <td>${fmtMoney(p.paidAmount)}</td>
        <td>${fmtMoney(p.pendingAmount)}</td>
        <td>
          <div class="pay-status-cell">
            <select class="status-select ${statusClass(st)}" data-id="${p.id}" data-prev="${escapeHtml(st)}" aria-label="Payment status">
              <option value="Pending" ${st === "Pending" ? "selected" : ""}>Pending</option>
              <option value="Partial" ${st === "Partial" ? "selected" : ""}>Partial</option>
              <option value="Paid" ${st === "Paid" ? "selected" : ""}>Paid</option>
            </select>
            ${addPartialBtn}
          </div>
        </td>
        <td>
          <div class="pay-date-cell">
            <span>${fmtDate(p.date)}</span>
            ${paidInfo}
            ${carryTag}
          </div>
        </td>
        <td class="row-actions">
          <button class="icon-btn edit-payment-btn" data-id="${p.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn duplicate-payment-btn" data-id="${p.id}" title="Duplicate"><i class="fa-solid fa-copy"></i></button>
          <button class="icon-btn delete-payment-btn" data-id="${p.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>`;
    }).join("");

    $$(".status-select").forEach((sel) => {
      sel.addEventListener("change", () => {
        const id = sel.dataset.id;
        const prev = sel.dataset.prev || "Pending";
        const next = sel.value;
        const payment = state.payments.find((p) => p.id === id);
        if (!payment || next === prev) return;

        sel.value = prev;

        if (next === "Pending") {
          openConfirm(
            "Reset to Pending?",
            `${escapeHtml(payment.clientName)} nu paid amount (₹${payment.paidAmount}) clear thaine Pending = ₹${payment.totalAmount} thai jase.`,
            async () => {
              try {
                await Api.updatePayment(id, { paidAmount: 0, paymentHistory: [], paidDate: "", status: "Pending" });
                await refreshPaymentsData();
                showToast("Payment reset to Pending", "success");
              } catch (err) {
                showToast(err.message, "error");
              }
            },
            "Reset to Pending",
            false
          );
          return;
        }

        if ((Number(payment.pendingAmount) || 0) <= 0 && prev === "Paid") {
          showToast("Aa payment already full Paid che — adjust karva Edit kholo.", "info");
          openPaymentModal(id);
          return;
        }

        openCollectPaymentModal(id, next);
      });
    });

    $$(".pay-quick-add").forEach((btn) => btn.addEventListener("click", () => openCollectPaymentModal(btn.dataset.id, "Partial")));
    $$(".edit-payment-btn").forEach((btn) => btn.addEventListener("click", () => openPaymentModal(btn.dataset.id)));
    $$(".duplicate-payment-btn").forEach((btn) => btn.addEventListener("click", () => duplicatePayment(btn.dataset.id)));
    $$(".delete-payment-btn").forEach((btn) => btn.addEventListener("click", () => {
      const payment = state.payments.find((p) => p.id === btn.dataset.id);
      openConfirm(
        "Delete this payment?",
        `This will permanently delete the payment record for ${payment ? escapeHtml(payment.clientName) : "this client"}.`,
        async () => {
          try {
            await Api.deletePayment(btn.dataset.id);
            await refreshPaymentsData();
            showToast("Payment deleted", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        }
      );
    }));
  }

  async function duplicatePayment(id) {
    try {
      await Api.duplicatePayment(id);
      await refreshPaymentsData();
      showToast("Payment duplicated", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function initPaymentsToolbar() {
    $("#paymentSearch").addEventListener("input", debounce(renderPaymentsView, 200));
    $("#filterMonth").addEventListener("change", () => {
      state.paymentsFilterMonth = $("#filterMonth").value;
      renderPaymentsView();
    });
    $("#filterCategory").addEventListener("change", renderPaymentsView);
    $("#filterStatus").addEventListener("change", renderPaymentsView);
    $("#sortPayments").addEventListener("change", renderPaymentsView);
  }

  /* ------------------------------------------------------------------ */
  /* Payment modal (add/edit)                                           */
  /* ------------------------------------------------------------------ */
  function recalcPendingAmount() {
    const total = Number($("#fTotalAmount").value) || 0;
    const paid = Number($("#fPaidAmount").value) || 0;
    const pending = Math.max(total - paid, 0);
    $("#fPendingAmount").value = pending.toFixed(2);

    // Auto-suggest status based on amounts
    if (paid <= 0) {
      $("#fStatus").value = "Pending";
      if ($("#fPaidDate")) $("#fPaidDate").value = "";
    } else if (paid >= total && total > 0) {
      $("#fStatus").value = "Paid";
      if ($("#fPaidDate") && !$("#fPaidDate").value) $("#fPaidDate").value = isoLocal(new Date());
    } else {
      $("#fStatus").value = "Partial";
      if ($("#fPaidDate") && !$("#fPaidDate").value) $("#fPaidDate").value = isoLocal(new Date());
    }
  }

  function paymentClientDirectory() {
    const map = new Map();
    const put = (rec) => {
      if (!rec) return;
      const cid = String(rec.clientId || rec.clientKey || "").trim();
      const cname = String(rec.clientName || "").trim();
      const biz = String(rec.businessName || "").trim();
      const mob = String(rec.mobile || rec.clientMobile || "").trim();
      const ig = String(rec.instagram || "").trim();
      if (!cname && !biz && !mob) return;
      const key = cid || (mob ? `m:${mob}` : `n:${(biz || cname).toLowerCase()}`);
      const prev = map.get(key) || { key, clientId: cid, clientName: "", businessName: "", mobile: "", instagram: "" };
      if (cid && !prev.clientId) prev.clientId = cid;
      if (cname) prev.clientName = cname;
      if (biz) prev.businessName = biz;
      if (mob) prev.mobile = mob;
      if (ig) prev.instagram = ig;
      map.set(key, prev);
    };
    (state.payments || []).forEach(put);
    (state.clients || []).forEach(put);
    return [...map.values()].sort((a, b) => (a.businessName || a.clientName).localeCompare(b.businessName || b.clientName));
  }

  function applyPaymentClientMatch(rec) {
    if (!rec) return;
    if ($("#fClientId")) $("#fClientId").value = rec.clientId || "";
    const badge = $("#fClientIdBadge");
    if (badge) {
      badge.textContent = rec.clientId || "";
      badge.hidden = !rec.clientId;
    }
    if (rec.businessName && $("#fBusinessName")) $("#fBusinessName").value = rec.businessName;
    if (rec.clientName && $("#fClientName")) $("#fClientName").value = rec.clientName;
    if (rec.mobile && $("#fMobile")) $("#fMobile").value = rec.mobile;
    if (rec.instagram && $("#fInstagram")) $("#fInstagram").value = rec.instagram;
  }

  function populatePaymentClientAutocomplete() {
    const dir = paymentClientDirectory();
    const sel = $("#fClientQuickPick");
    if (sel) {
      sel.innerHTML = `<option value="">Search or select existing business / client…</option>` + dir.map((c) => {
        const main = c.businessName ? `${c.businessName} — ${c.clientName || c.mobile}` : (c.clientName || c.mobile);
        const sub = [c.clientId, c.mobile, c.instagram].filter(Boolean).join(" · ");
        return `<option value="${escapeHtml(c.key)}">${escapeHtml(main)}${sub ? ` (${escapeHtml(sub)})` : ""}</option>`;
      }).join("");
    }
    const bizList = $("#payBusinessList");
    if (bizList) {
      const seen = new Set();
      bizList.innerHTML = dir.filter((c) => c.businessName && !seen.has(c.businessName.toLowerCase()) && seen.add(c.businessName.toLowerCase()))
        .map((c) => `<option value="${escapeHtml(c.businessName)}">${escapeHtml([c.clientName, c.mobile, c.clientId].filter(Boolean).join(" · "))}</option>`).join("");
    }
    const clientList = $("#payClientList");
    if (clientList) {
      const seen = new Set();
      clientList.innerHTML = dir.filter((c) => c.clientName && !seen.has(c.clientName.toLowerCase()) && seen.add(c.clientName.toLowerCase()))
        .map((c) => `<option value="${escapeHtml(c.clientName)}">${escapeHtml([c.businessName, c.mobile, c.clientId].filter(Boolean).join(" · "))}</option>`).join("");
    }
  }

  async function openPaymentModal(id = null) {
    state.editingPaymentId = id;
    const overlay = $("#paymentModalOverlay");
    const title = $("#paymentModalTitle");
    const form = $("#paymentForm");
    form.reset();
    if ($("#fClientId")) $("#fClientId").value = "";
    if ($("#fClientIdBadge")) { $("#fClientIdBadge").textContent = ""; $("#fClientIdBadge").hidden = true; }

    populateCategorySelects();
    if (!state.clients?.length && can("clients")) {
      try { state.clients = await Api.getClients("all"); } catch (_) {}
    }
    populatePaymentClientAutocomplete();

    if (id) {
      const payment = state.payments.find((p) => p.id === id);
      if (!payment) return;
      title.textContent = "Edit Payment";
      $("#paymentId").value = payment.id;
      if ($("#fClientId")) $("#fClientId").value = payment.clientId || "";
      if ($("#fClientIdBadge") && payment.clientId) { $("#fClientIdBadge").textContent = payment.clientId; $("#fClientIdBadge").hidden = false; }
      $("#fClientName").value = payment.clientName || "";
      $("#fMobile").value = payment.mobile || "";
      $("#fBusinessName").value = payment.businessName || "";
      $("#fInstagram").value = payment.instagram || "";
      $("#fWorkDetails").value = payment.workDetails || "";
      $("#fCategory").value = payment.category || "";
      $("#fDate").value = payment.date || "";
      $("#fTotalAmount").value = payment.totalAmount || 0;
      $("#fPaidAmount").value = payment.paidAmount || 0;
      $("#fPendingAmount").value = payment.pendingAmount || 0;
      $("#fStatus").value = payment.status || "Pending";
      $("#fDueDate").value = payment.dueDate || "";
      if ($("#fPaidDate")) $("#fPaidDate").value = payment.paidDate || "";
      $("#fNotes").value = payment.notes || "";
      if ($("#fQuickClientGroup")) $("#fQuickClientGroup").hidden = true;
      renderModalPaymentHistory(payment);
    } else {
      title.textContent = "Add Payment";
      $("#paymentId").value = "";
      if ($("#fQuickClientGroup")) $("#fQuickClientGroup").hidden = false;
      $("#fDate").value = new Date().toISOString().slice(0, 10);
      if ($("#fPaidDate")) $("#fPaidDate").value = "";
      $("#fPaidAmount").value = 0;
      $("#fPendingAmount").value = 0;
      $("#fStatus").value = "Pending";
      if ($("#fPaymentHistorySection")) $("#fPaymentHistorySection").hidden = true;
    }

    overlay.hidden = false;
  }

  function closePaymentModal() {
    $("#paymentModalOverlay").hidden = true;
    state.editingPaymentId = null;
  }

  function renderModalPaymentHistory(payment) {
    const sec = $("#fPaymentHistorySection");
    const tbody = $("#fPaymentHistoryBody");
    const addBtn = $("#fAddInstallmentBtn");
    if (!sec || !tbody) return;
    if (!payment) { sec.hidden = true; return; }
    sec.hidden = false;
    if (addBtn) addBtn.hidden = (Number(payment.pendingAmount) || 0) <= 0;
    const entries = paymentReceiptEntries(payment).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (!entries.length) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:12px;">Haju koi payment receive nathi thayu.</td></tr>`;
      return;
    }
    tbody.innerHTML = entries.map((h) => `
      <tr>
        <td>${fmtDate(h.date)}</td>
        <td><b>${fmtMoney(h.amount)}</b></td>
        <td>${escapeHtml(h.mode || "—")}</td>
        <td>${escapeHtml(h.note || "—")}</td>
        <td>${h.id && h.id !== "PH-legacy"
          ? `<button type="button" class="icon-btn del-pay-hist-btn" data-pid="${payment.id}" data-eid="${h.id}" title="Delete entry"><i class="fa-solid fa-trash"></i></button>`
          : ""}</td>
      </tr>
    `).join("");
    $$(".del-pay-hist-btn").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        const updated = await Api.deletePaymentHistory(btn.dataset.pid, btn.dataset.eid);
        await refreshPaymentsData();
        $("#fPaidAmount").value = updated.paidAmount || 0;
        $("#fPendingAmount").value = updated.pendingAmount || 0;
        $("#fStatus").value = updated.status || "Pending";
        if ($("#fPaidDate")) $("#fPaidDate").value = updated.paidDate || "";
        renderModalPaymentHistory(updated);
        showToast("Entry removed", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    }));
  }

  function updateCollectAfterHint() {
    const id = $("#cpPaymentId")?.value;
    const p = state.payments.find((x) => x.id === id);
    const hint = $("#cpAfterHint");
    if (!p || !hint) return;
    const amt = Number($("#cpAmount").value) || 0;
    const rem = Math.max((Number(p.pendingAmount) || 0) - amt, 0);
    if (amt <= 0) hint.textContent = `Total baki: ${fmtMoney(p.pendingAmount)}`;
    else if (amt > (Number(p.pendingAmount) || 0) + 0.01) hint.textContent = `Baki rakam (${fmtMoney(p.pendingAmount)}) karta vadhare che!`;
    else if (rem <= 0.01) hint.textContent = "Aana pachi aa payment FULL PAID thai jase ✅";
    else hint.textContent = `Have baki rahese: ${fmtMoney(rem)} (Partial)`;
  }

  function setCollectMode(status) {
    const id = $("#cpPaymentId")?.value;
    const p = state.payments.find((x) => x.id === id);
    if (!p) return;
    $("#cpTargetStatus").value = status;
    $$("#collectPaymentOverlay .cp-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.cpStatus === status);
    });
    const amtEl = $("#cpAmount");
    if (status === "Paid") {
      amtEl.value = (Number(p.pendingAmount) || 0).toFixed(2);
      $("#cpAmountLabel").textContent = "Full Remaining Amount (₹) *";
      amtEl.readOnly = true;
    } else {
      amtEl.value = "";
      $("#cpAmountLabel").textContent = "Received Amount Now (₹) *";
      amtEl.readOnly = false;
      setTimeout(() => amtEl.focus(), 40);
    }
    updateCollectAfterHint();
  }

  function openCollectPaymentModal(id, status = "Partial") {
    const p = state.payments.find((x) => x.id === id);
    if (!p) return;
    $("#cpPaymentId").value = p.id;
    $("#cpTitle").textContent = status === "Paid" ? "Mark as Paid" : "Add Partial Payment";
    $("#cpClientMeta").innerHTML = `<b>${escapeHtml(p.clientName)}</b>${p.businessName ? ` · ${escapeHtml(p.businessName)}` : ""}${p.workDetails ? `<div style="margin-top:2px;font-size:12px;">${escapeHtml(p.workDetails)}</div>` : ""}`;
    $("#cpTotal").textContent = fmtMoney(p.totalAmount);
    $("#cpAlreadyPaid").textContent = fmtMoney(p.paidAmount);
    $("#cpRemaining").textContent = fmtMoney(p.pendingAmount);
    $("#cpDate").value = isoLocal(new Date());
    $("#cpMode").value = "UPI";
    $("#cpNote").value = "";
    $("#cpAmount").max = String(p.pendingAmount || "");
    setCollectMode(status);
    $("#collectPaymentOverlay").hidden = false;
  }

  function closeCollectPaymentModal() {
    $("#collectPaymentOverlay").hidden = true;
  }

  function initCollectPaymentModal() {
    $("#closeCollectModal")?.addEventListener("click", closeCollectPaymentModal);
    $("#cancelCollectBtn")?.addEventListener("click", closeCollectPaymentModal);
    $("#collectPaymentOverlay")?.addEventListener("click", (e) => {
      if (e.target.id === "collectPaymentOverlay") closeCollectPaymentModal();
    });
    $$("#collectPaymentOverlay .cp-pill").forEach((btn) => {
      btn.addEventListener("click", () => setCollectMode(btn.dataset.cpStatus));
    });
    $("#cpAmount")?.addEventListener("input", updateCollectAfterHint);
    $("#fAddInstallmentBtn")?.addEventListener("click", () => {
      const id = $("#paymentId").value;
      if (id) openCollectPaymentModal(id, "Partial");
    });
    $("#collectPaymentForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#cpPaymentId").value;
      const status = $("#cpTargetStatus").value;
      const amount = Number($("#cpAmount").value) || 0;
      const date = $("#cpDate").value;
      const mode = $("#cpMode").value;
      const note = $("#cpNote").value.trim();
      try {
        const updated = await Api.collectPayment(id, { status, amount, date, mode, note });
        closeCollectPaymentModal();
        await refreshPaymentsData();
        if (state.editingPaymentId === id) {
          $("#fPaidAmount").value = updated.paidAmount || 0;
          $("#fPendingAmount").value = updated.pendingAmount || 0;
          $("#fStatus").value = updated.status || "Pending";
          if ($("#fPaidDate")) $("#fPaidDate").value = updated.paidDate || "";
          renderModalPaymentHistory(updated);
        }
        showToast(updated.status === "Paid" ? "Payment marked as Paid ✅" : "Partial payment added ✅", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function collectPaymentFormData() {
    const cid = $("#fClientId") ? $("#fClientId").value.trim() : "";
    return {
      ...(cid ? { clientId: cid } : {}),
      clientName: $("#fClientName").value.trim(),
      mobile: $("#fMobile").value.trim(),
      businessName: $("#fBusinessName").value.trim(),
      instagram: $("#fInstagram").value.trim(),
      workDetails: $("#fWorkDetails").value.trim(),
      category: $("#fCategory").value,
      date: $("#fDate").value,
      paidDate: $("#fPaidDate") ? $("#fPaidDate").value : "",
      totalAmount: Number($("#fTotalAmount").value) || 0,
      paidAmount: Number($("#fPaidAmount").value) || 0,
      status: $("#fStatus").value,
      dueDate: $("#fDueDate").value,
      notes: $("#fNotes").value.trim()
    };
  }

  async function refreshPaymentsData() {
    state.payments = await Api.getPayments();
    renderPaymentsView();
    await loadDashboard();
  }

  function initPaymentModal() {
    $("#quickAddBtn").addEventListener("click", () => openPaymentModal());
    $("#addPaymentBtn").addEventListener("click", () => openPaymentModal());
    $("#closePaymentModal").addEventListener("click", closePaymentModal);
    $("#cancelPaymentBtn").addEventListener("click", closePaymentModal);
  $("#paymentModalOverlay .modal").addEventListener("click", (e) => {
  e.stopPropagation();
});  $("#paymentModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "paymentModalOverlay") closePaymentModal();
    });

    $("#fClientQuickPick")?.addEventListener("change", (e) => {
      const key = e.target.value;
      if (!key) return;
      const match = paymentClientDirectory().find((c) => c.key === key);
      if (match) applyPaymentClientMatch(match);
    });

    const matchByBusinessOrName = (field, value) => {
      const q = String(value || "").trim().toLowerCase();
      if (!q) return;
      const dir = paymentClientDirectory();
      const exact = dir.find((c) => String(c[field] || "").trim().toLowerCase() === q);
      if (exact) applyPaymentClientMatch(exact);
    };
    $("#fBusinessName")?.addEventListener("change", (e) => matchByBusinessOrName("businessName", e.target.value));
    $("#fBusinessName")?.addEventListener("input", (e) => matchByBusinessOrName("businessName", e.target.value));
    $("#fClientName")?.addEventListener("change", (e) => matchByBusinessOrName("clientName", e.target.value));

    $("#fTotalAmount").addEventListener("input", recalcPendingAmount);
    $("#fPaidAmount").addEventListener("input", recalcPendingAmount);

    $("#paymentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = collectPaymentFormData();
      const id = $("#paymentId").value;
      try {
        if (id) {
          await Api.updatePayment(id, data);
          showToast("Payment updated", "success");
        } else {
          await Api.createPayment(data);
          showToast("Payment added", "success");
        }
        closePaymentModal();
        await refreshPaymentsData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Confirmation dialog                                                */
  /* ------------------------------------------------------------------ */
  function openConfirm(title, message, action, okLabel = "Delete", isPrimary = false) {
    $("#confirmTitle").textContent = title;
    $("#confirmMessage").textContent = message;
    const okBtn = $("#confirmOkBtn");
    if (okBtn) {
      okBtn.textContent = okLabel || "Delete";
      okBtn.classList.toggle("btn-danger", !isPrimary);
      okBtn.classList.toggle("btn-primary", !!isPrimary);
    }
    state.confirmAction = action;
    $("#confirmOverlay").hidden = false;
  }
  function closeConfirm() {
    $("#confirmOverlay").hidden = true;
    state.confirmAction = null;
  }
  function initConfirmDialog() {
    $("#confirmCancelBtn").addEventListener("click", closeConfirm);
    $("#confirmOverlay").addEventListener("click", (e) => {
      if (e.target.id === "confirmOverlay") closeConfirm();
    });
    $("#confirmOkBtn").addEventListener("click", async () => {
      const action = state.confirmAction;
      closeConfirm();
      if (action) await action();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Clients view                                                       */
  /* ------------------------------------------------------------------ */
  function populateClientsMonthFilter() {
    const sel = $("#clientFilterMonth");
    if (!sel) return;
    const months = availableMonthsFrom(state.payments);
    populateMonthSelect(sel, months, state.clientsFilterMonth);
  }

  async function renderClientsView() {
    populateClientsMonthFilter();
    try {
      state.clients = await Api.getClients(state.clientsFilterMonth);
    } catch (err) {
      showToast(err.message, "error");
      state.clients = buildClientsFromPayments(
        state.clientsFilterMonth === "all"
          ? state.payments
          : state.payments.filter((p) => monthKeyOf(p.date) === state.clientsFilterMonth)
      );
    }
    renderClientGrid(state.clients);
  }

  function clientsLayout() {
    try { return localStorage.getItem("aos_clients_layout") === "list" ? "list" : "card"; } catch (_) { return "card"; }
  }

  function renderClientGrid(clients) {
    const grid = $("#clientGrid");
    const layout = clientsLayout();
    grid.classList.toggle("is-list", layout === "list");
    $$("#clientLayoutToggle button").forEach((b) => b.classList.toggle("active", b.dataset.layout === layout));
    if (!clients.length) {
      grid.innerHTML = `<p style="color:var(--text-muted);">No clients yet.</p>`;
      return;
    }

    if (layout === "list") {
      grid.innerHTML = `<div class="card table-card"><div class="table-scroll"><table class="data-table client-table">
        <thead><tr>
          <th>Client</th><th>Mobile</th><th>Business Name</th>
          <th class="cl-money">Total Business</th><th class="cl-money">Received</th><th class="cl-money">Pending</th><th class="cl-money">Payments</th><th></th>
        </tr></thead>
        <tbody>${clients.map((c, idx) => `
          <tr class="client-row" data-index="${idx}">
            <td><div class="client-cell">
              <div class="client-avatar sm">${initials(c.clientName)}</div>
              <div><b>${escapeHtml(c.clientName)}</b>${c.clientId ? `<div class="client-id">${escapeHtml(c.clientId)}</div>` : ""}</div>
            </div></td>
            <td>${escapeHtml(c.mobile || "—")}</td>
            <td>${escapeHtml(c.businessName || "—")}</td>
            <td class="cell-amount cl-money">${fmtMoney(c.totalBusiness)}</td>
            <td class="cell-amount amount-paid cl-money">${fmtMoney(c.totalReceived)}</td>
            <td class="cell-amount amount-pending cl-money">${fmtMoney(c.totalPending)}</td>
            <td class="cl-money">${Number(c.paymentsCount) || 0}</td>
            <td class="client-row-go"><i class="fa-solid fa-chevron-right"></i></td>
          </tr>`).join("")}
        </tbody></table></div></div>`;
      $$(".client-row").forEach((row) => {
        row.addEventListener("click", () => openClientDrawer(clients[Number(row.dataset.index)]));
      });
      return;
    }

    grid.innerHTML = clients.map((c, idx) => `
      <div class="client-card" data-index="${idx}">
        <div class="client-card-head">
          <div class="client-avatar">${initials(c.clientName)}</div>
          <div>
            <h4>${escapeHtml(c.clientName)}</h4>
            ${c.clientId ? `<span class="client-id">${escapeHtml(c.clientId)}</span>` : ""}
            <span>${escapeHtml(c.businessName || c.mobile || "")}</span>
          </div>
        </div>
        <div class="client-stats">
          <div>
            <span class="cs-label">Business</span>
            <span class="cs-value">${fmtMoney(c.totalBusiness)}</span>
          </div>
          <div>
            <span class="cs-label">Received</span>
            <span class="cs-value">${fmtMoney(c.totalReceived)}</span>
          </div>
          <div>
            <span class="cs-label">Pending</span>
            <span class="cs-value">${fmtMoney(c.totalPending)}</span>
          </div>
        </div>
      </div>
    `).join("");

    $$(".client-card").forEach((card) => {
      card.addEventListener("click", () => openClientDrawer(clients[Number(card.dataset.index)]));
    });
  }

  function currentClientFilter() {
    const search = ($("#clientSearch").value || "").toLowerCase();
    return state.clients.filter((c) =>
      [c.clientId, c.clientName, c.mobile, c.businessName, c.instagram].some((f) => (f || "").toLowerCase().includes(search))
    );
  }

  function initClientSearch() {
    $("#clientSearch").addEventListener("input", debounce(() => {
      renderClientGrid(currentClientFilter());
    }, 200));

    $("#clientLayoutToggle").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-layout]");
      if (!b) return;
      try { localStorage.setItem("aos_clients_layout", b.dataset.layout); } catch (_) {}
      renderClientGrid(currentClientFilter());
    });

    $("#clientFilterMonth").addEventListener("change", async () => {
      state.clientsFilterMonth = $("#clientFilterMonth").value;
      await renderClientsView();
    });
  }

  async function openClientDrawer(client) {
    state.currentClient = client;
    state.currentClientKey = client.clientId || client.mobile || client.clientName;
    state.activeClientTab = "overview";
    state.jobFilterStatus = "";
    state.packageFilterStatus = "";

    $("#clientDrawerTitle").textContent = client.clientName;
    renderClientDrawerHeader(client);

    $$(".client-tabs .tab-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === "overview"));
    $("#tabPanel-overview").hidden = false;
    $("#tabPanel-onetime").hidden = true;
    $("#tabPanel-packages").hidden = true;

    $("#clientDrawerOverlay").hidden = false;

    await refreshClientTabData();
  }

  function renderClientDrawerHeader(client) {
    const profileKey = client.clientId || client.mobile || client.clientName;
    const profile = state.clientProfiles[profileKey]
      || state.clientProfiles[client.mobile || client.clientName]
      || { location: "", folderPath: "" };
    $("#clientDrawerHeader").innerHTML = `
      <div class="client-stats" style="border-top:none; padding-top:0; margin-bottom:14px;">
        <div><span class="cs-label">Business</span><span class="cs-value">${fmtMoney(client.totalBusiness)}</span></div>
        <div><span class="cs-label">Received</span><span class="cs-value">${fmtMoney(client.totalReceived)}</span></div>
        <div><span class="cs-label">Pending</span><span class="cs-value">${fmtMoney(client.totalPending)}</span></div>
      </div>
      <p style="font-size:13px; color:var(--text-muted); margin-bottom:14px;">
        <b>Client ID:</b> ${escapeHtml(client.clientId || "—")} &nbsp;·&nbsp;
        <b>Mobile:</b> ${escapeHtml(client.mobile || "—")} &nbsp;·&nbsp;
        <b>Instagram:</b> ${escapeHtml(client.instagram || "—")}
      </p>
      ${can("payments") ? `<div class="client-drawer-export-bar">
        <span class="client-drawer-export-label"><i class="fa-solid fa-file-export"></i> Export Statement</span>
        <div class="client-drawer-export-actions">
          <button type="button" class="btn btn-outline btn-sm" id="cdExportPendingPdfBtn"><i class="fa-solid fa-file-pdf"></i> Pending PDF</button>
          <button type="button" class="btn btn-primary btn-sm" id="cdExportStatementPdfBtn"><i class="fa-solid fa-file-invoice"></i> Full Statement PDF</button>
        </div>
      </div>` : ""}
      <div class="drawer-section" style="margin-bottom:14px;">
        <div class="drawer-section-head"><h3>Contact Details</h3></div>
        <div class="inline-form" style="flex-direction:column; align-items:stretch;">
          <input type="text" id="cdName" placeholder="Client name" value="${escapeHtml(client.clientName || "")}" />
          <input type="text" id="cdMobile" placeholder="Mobile number" value="${escapeHtml(client.mobile || "")}" />
          <input type="text" id="cdBusiness" placeholder="Business name" value="${escapeHtml(client.businessName || "")}" />
          <input type="text" id="cdInstagram" placeholder="Instagram" value="${escapeHtml(client.instagram || "")}" />
          <button type="button" class="btn btn-primary btn-sm" id="saveClientDetailsBtn" style="align-self:flex-start;">
            <i class="fa-solid fa-check"></i> Save Contact
          </button>
          <small style="color:var(--text-muted);">Mobile badlo to pan Client ID (${escapeHtml(client.clientId || "—")}) same rehse.</small>
        </div>
      </div>
      <div class="drawer-section" style="margin-bottom:14px;">
        <div class="drawer-section-head"><h3>Location &amp; File Folder</h3></div>
        <div class="inline-form" style="flex-direction:column; align-items:stretch;">
          <input type="text" id="cpLocation" placeholder="Client location (city/area)" value="${escapeHtml(profile.location)}" />
          <input type="text" id="cpFolderPath" placeholder="e.g. D:\\Clients\\${escapeHtml(client.clientName)}\\" value="${escapeHtml(profile.folderPath)}" />
          <button type="button" class="btn btn-primary btn-sm" id="saveClientProfileBtn" style="align-self:flex-start;">
            <i class="fa-solid fa-check"></i> Save
          </button>
        </div>
      </div>
    `;
    $("#cdExportPendingPdfBtn")?.addEventListener("click", () => {
      exportClientStatementPdf({ client, payments: clientPaymentsOf(client), mode: "pending", range: { from: "", to: "", label: "All Time" } });
    });

    $("#cdExportStatementPdfBtn")?.addEventListener("click", () => {
      exportClientStatementPdf({ client, payments: clientPaymentsOf(client), mode: "all", range: { from: "", to: "", label: "All Time" } });
    });

    $("#saveClientDetailsBtn")?.addEventListener("click", async () => {
      if (!client.clientId) {
        showToast("Client ID nathi, page refresh karo", "error");
        return;
      }
      try {
        const updated = await Api.updateClientDetails(client.clientId, {
          clientName: $("#cdName").value.trim(),
          mobile: $("#cdMobile").value.trim(),
          businessName: $("#cdBusiness").value.trim(),
          instagram: $("#cdInstagram").value.trim()
        });
        state.currentClient = { ...client, ...updated };
        state.currentClientKey = updated.clientId || client.clientId;
        state.payments = await Api.getPayments();
        $("#clientDrawerTitle").textContent = state.currentClient.clientName;
        renderClientDrawerHeader(state.currentClient);
        await refreshClientTabData();
        await refreshClientsGridIfVisible();
        showToast("Contact details saved", "success");
      } catch (err) {
        showToast("Failed to save: " + err.message, "error");
      }
    });

    $("#saveClientProfileBtn")?.addEventListener("click", async () => {
      try {
        const updated = await Api.updateClientProfile(profileKey, {
          location: $("#cpLocation").value.trim(),
          folderPath: $("#cpFolderPath").value.trim()
        });
        state.clientProfiles[profileKey] = updated;
        showToast("Client profile saved", "success");
      } catch (err) {
        showToast("Failed to save: " + err.message, "error");
      }
    });
  }

  async function refreshClientsGridIfVisible() {
    const view = $("#view-clients");
    if (view && view.classList.contains("active")) {
      await renderClientsView();
    }
  }

  async function refreshClientTabData() {
    const key = state.currentClientKey;
    if (!key) return;
    const [jobs, packages, overview] = await Promise.all([
      Api.getOneTimeJobs(key),
      Api.getPackages(key),
      Api.getClientOverview(key)
    ]);
    state.oneTimeJobs = jobs;
    state.packages = packages;
    $("#cOneTimeCount").textContent = jobs.length ? `(${jobs.length})` : "";
    $("#cPackageCount").textContent = packages.length ? `(${packages.length})` : "";
    renderClientOverviewTab(overview);
    renderOneTimeTab();
    renderPackagesTab();
  }

  function renderClientOverviewTab(overview) {
    const o = overview.oneTime;
    const p = overview.packages;
    $("#tabPanel-overview").innerHTML = `
      <div class="drawer-section">
        <h3>One-Time Jobs</h3>
        <div class="stat-mini-grid">
          <div><b>${o.total}</b><span>Total</span></div>
          <div><b>${o.Active || 0}</b><span>Active</span></div>
          <div><b>${o["In Progress"] || 0}</b><span>In Progress</span></div>
          <div><b>${o["On Hold"] || 0}</b><span>On Hold</span></div>
          <div><b>${o.Completed || 0}</b><span>Completed</span></div>
          <div><b class="danger-num">${o.paymentPending}</b><span>Payment Pending</span></div>
        </div>
      </div>
      <div class="drawer-section">
        <h3>Packages</h3>
        <div class="stat-mini-grid">
          <div><b>${p.total}</b><span>Total</span></div>
          <div><b>${p.Active || 0}</b><span>Active</span></div>
          <div><b>${p["On Hold"] || 0}</b><span>On Hold</span></div>
          <div><b>${p.Completed || 0}</b><span>Completed</span></div>
          <div><b class="danger-num">${p.paymentPending}</b><span>Payment Pending</span></div>
        </div>
      </div>
    `;
  }

  // --- One-Time tab ---

  function filteredJobs() {
    return state.oneTimeJobs.filter((j) => !state.jobFilterStatus || j.status === state.jobFilterStatus);
  }

  function renderOneTimeTab() {
    const list = filteredJobs();
    const container = $("#oneTimeJobList");
    if (!list.length) {
      container.innerHTML = `<p class="muted" style="padding:20px 0;">No one-time jobs${state.jobFilterStatus ? ` with status "${escapeHtml(state.jobFilterStatus)}"` : ""} yet.</p>`;
      return;
    }
    container.innerHTML = list.map((j) => `
      <div class="mini-project-row" data-id="${j.id}">
        <div class="mini-project-main">
          <b>${escapeHtml(j.name)}</b>
          <span class="muted">${escapeHtml(j.category || "—")}${j.totalUnits ? ` · ${j.doneUnits}/${j.totalUnits} done` : ""}</span>
        </div>
        <div class="mini-project-meta">
          <span class="muted"><i class="fa-regular fa-calendar"></i> ${fmtDate(j.startDate)} → ${j.dueDate ? fmtDate(j.dueDate) : "—"}</span>
          <span class="badge ${pkgStatusClass(j.status)}">${escapeHtml(j.status)}</span>
          <span class="badge ${pkgStatusClass(j.paymentStatus)}">${escapeHtml(j.paymentStatus)}</span>
          ${j.workId ? `<button class="btn btn-ghost btn-sm open-job-work-btn" data-work-id="${escapeHtml(j.workId)}" title="Open in Work Detail"><i class="fa-solid fa-up-right-from-square"></i> Work</button>` : ""}
          <button class="icon-btn-sm edit-job-btn"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn-sm delete-job-btn"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>`).join("");

    $$(".open-job-work-btn", container).forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeClientDrawer();
      window.location.hash = `work/${btn.dataset.workId}`;
      setActiveView("work", btn.dataset.workId);
    }));
    $$(".mini-project-row", container).forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".edit-job-btn") || e.target.closest(".delete-job-btn") || e.target.closest(".open-job-work-btn")) return;
        const job = state.oneTimeJobs.find((x) => x.id === row.dataset.id);
        openOneTimeJobModal(job);
      });
    });
    $$(".edit-job-btn", container).forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const job = state.oneTimeJobs.find((x) => x.id === btn.closest(".mini-project-row").dataset.id);
      openOneTimeJobModal(job);
    }));
    $$(".delete-job-btn", container).forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.closest(".mini-project-row").dataset.id;
      openConfirm("Delete One-Time Job", "Are you sure you want to delete this job?", async () => {
        try {
          await Api.deleteOneTimeJob(id);
          showToast("Job deleted", "success");
          await refreshClientTabData();
          state.payments = await Api.getPayments();
        } catch (err) {
          showToast("Failed to delete: " + err.message, "error");
        }
      });
    }));
  }

  function initJobFilterChips() {
    $$("#jobFilterChips .chip").forEach((chip) => chip.addEventListener("click", () => {
      $$("#jobFilterChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.jobFilterStatus = chip.dataset.status;
      renderOneTimeTab();
    }));
  }

  // --- Package tab ---

  function filteredClientPackages() {
    return state.packages.filter((p) => !state.packageFilterStatus || p.status === state.packageFilterStatus);
  }

  function renderPackagesTab() {
    const list = filteredClientPackages();
    const container = $("#clientPackageList");
    if (!list.length) {
      container.innerHTML = `<p class="muted" style="padding:20px 0;">No packages${state.packageFilterStatus ? ` with status "${escapeHtml(state.packageFilterStatus)}"` : ""} yet.</p>`;
      return;
    }
    container.innerHTML = list.map((pk) => {
      const progress = pk.progress || {};
      const progressText = pk.type === "Management"
        ? `${progress.posts || 0} Posts · ${progress.reels || 0} Reels · ${progress.stories || 0} Stories`
        : `${progress.percent || 0}% (${progress.done || 0}/${progress.total || 0})`;
      return `
      <div class="mini-project-row" data-id="${pk.id}" data-type="${pk.type}">
        <div class="mini-project-main">
          <b>${escapeHtml(pk.name)}</b>
          <span class="muted">${pk.type === "Management" ? "Management" : "Post &amp; Reel"} · ${progressText}</span>
        </div>
        <div class="mini-project-meta">
          <span class="muted"><i class="fa-regular fa-calendar"></i> ${fmtDate(pk.startDate)} → ${pk.endDate ? fmtDate(pk.endDate) : "—"}</span>
          <span class="badge ${pkgStatusClass(pk.status)}">${escapeHtml(pk.status)}</span>
          <span class="badge ${pkgStatusClass(pk.paymentStatus)}">${escapeHtml(pk.paymentStatus)}</span>
          <button class="icon-btn-sm edit-pkg-btn"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn-sm delete-pkg-btn"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>`;
    }).join("");

    $$(".mini-project-row", container).forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".edit-pkg-btn") || e.target.closest(".delete-pkg-btn")) return;
        openPackageEditByType(row.dataset.id, row.dataset.type);
      });
    });
    $$(".edit-pkg-btn", container).forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = btn.closest(".mini-project-row");
      openPackageEditByType(row.dataset.id, row.dataset.type);
    }));
    $$(".delete-pkg-btn", container).forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.closest(".mini-project-row").dataset.id;
      openConfirm("Delete Package", "Are you sure you want to delete this package?", async () => {
        try {
          await Api.deletePackage(id);
          showToast("Package deleted", "success");
          await refreshClientTabData();
          state.payments = await Api.getPayments();
        } catch (err) {
          showToast("Failed to delete: " + err.message, "error");
        }
      });
    }));
  }

  function openPackageEditByType(id, type) {
    const pkg = state.packages.find((p) => p.id === id);
    if (!pkg) return;
    if (type === "Management") openManagementPackageModal(pkg);
    else openPostReelPackageModal(pkg);
  }

  function initPackageFilterChips() {
    $$("#packageFilterChips .chip").forEach((chip) => chip.addEventListener("click", () => {
      $$("#packageFilterChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.packageFilterStatus = chip.dataset.status;
      renderPackagesTab();
    }));
  }

  function initClientDrawer() {
    $("#closeClientDrawer").addEventListener("click", () => {
      $("#clientDrawerOverlay").hidden = true;
      state.currentClientKey = null;
      state.currentClient = null;
    });
    $("#clientDrawerOverlay").addEventListener("click", (e) => {
      if (e.target.id === "clientDrawerOverlay") {
        $("#clientDrawerOverlay").hidden = true;
        state.currentClientKey = null;
        state.currentClient = null;
      }
    });
    $$(".client-tabs .tab-btn").forEach((btn) => btn.addEventListener("click", () => {
      $$(".client-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.dataset.tab;
      state.activeClientTab = tab;
      $("#tabPanel-overview").hidden = tab !== "overview";
      $("#tabPanel-onetime").hidden = tab !== "onetime";
      $("#tabPanel-packages").hidden = tab !== "packages";
    }));
    initJobFilterChips();
    initPackageFilterChips();

    $("#addOneTimeJobBtn").addEventListener("click", () => openOneTimeJobModal(null));
    $("#addPackageBtn").addEventListener("click", () => openPackageTypePicker());
  }

  /* ------------------------------------------------------------------ */
  /* Leads view                                                         */
  /* ------------------------------------------------------------------ */
  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function leadSourceBadge(source) {
    return `<span class="badge-source">${escapeHtml(source || "—")}</span>`;
  }

  async function refreshLeadsData() {
    state.leads = await Api.getLeads();
    renderLeadsView();
  }

  function getFilteredSortedLeads() {
    const search = ($("#leadSearch").value || "").toLowerCase();
    const status = $("#leadFilterStatus").value;
    const source = $("#leadFilterSource").value;
    const sort = $("#sortLeads").value;

    let list = state.leads.filter((l) => {
      const matchesSearch = !search ||
        [l.name, l.mobile, l.businessName, l.instagram, l.source, l.status]
          .some((f) => (f || "").toString().toLowerCase().includes(search));
      const matchesStatus = !status || l.status === status;
      const matchesSource = !source || l.source === source;
      return matchesSearch && matchesStatus && matchesSource;
    });

    list.sort((a, b) => {
      switch (sort) {
        case "date-desc": return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        case "date-asc": return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
        case "value-desc": return (Number(b.expectedValue) || 0) - (Number(a.expectedValue) || 0);
        case "name-asc": return (a.name || "").localeCompare(b.name || "");
        case "followup-asc":
        default: {
          // Leads without a next follow-up date sort to the end.
          if (!a.nextFollowup && !b.nextFollowup) return 0;
          if (!a.nextFollowup) return 1;
          if (!b.nextFollowup) return -1;
          return new Date(a.nextFollowup) - new Date(b.nextFollowup);
        }
      }
    });

    return list;
  }

  function renderLeadStats() {
    const leads = state.leads;
    const total = leads.length;
    const inProgress = leads.filter((l) => ["Contacted", "Follow-up", "Interested"].includes(l.status)).length;
    const today = todayStr();
    const followupToday = leads.filter((l) => l.nextFollowup && l.nextFollowup <= today && !["Converted", "Lost"].includes(l.status)).length;
    const converted = leads.filter((l) => l.status === "Converted").length;
    const lost = leads.filter((l) => l.status === "Lost").length;
    const pipelineValue = leads
      .filter((l) => !["Converted", "Lost"].includes(l.status))
      .reduce((sum, l) => sum + (Number(l.expectedValue) || 0), 0);

    $("#leadStatTotal").textContent = total;
    $("#leadStatInProgress").textContent = inProgress;
    $("#leadStatFollowupToday").textContent = followupToday;
    $("#leadStatConverted").textContent = converted;
    $("#leadStatLost").textContent = lost;
    $("#leadStatPipelineValue").textContent = fmtMoney(pipelineValue);
  }

  function renderLeadsView() {
    renderLeadStats();
    const list = getFilteredSortedLeads();
    const tbody = $("#leadsTable tbody");
    const empty = $("#leadsEmpty");

    if (!list.length) {
      tbody.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    const today = todayStr();

    tbody.innerHTML = list.map((l) => {
      const overdue = l.nextFollowup && l.nextFollowup <= today && !["Converted", "Lost"].includes(l.status);
      return `
      <tr data-id="${l.id}">
        <td>${escapeHtml(l.name)}</td>
        <td>${escapeHtml(l.businessName || "—")}</td>
        <td>${escapeHtml(l.mobile)}</td>
        <td>${leadSourceBadge(l.source)}</td>
        <td><span class="badge ${escapeHtml(l.status)}">${escapeHtml(l.status)}</span></td>
        <td>${fmtMoney(l.expectedValue)}</td>
        <td style="${overdue ? "color:var(--danger); font-weight:600;" : ""}">${l.nextFollowup ? fmtDate(l.nextFollowup) : "—"}</td>
        <td class="row-actions">
          <button class="icon-btn view-lead-btn" data-id="${l.id}" title="View"><i class="fa-solid fa-eye"></i></button>
          <button class="icon-btn edit-lead-btn" data-id="${l.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
          ${!["Converted", "Lost"].includes(l.status) ? `<button class="icon-btn convert-lead-btn" data-id="${l.id}" title="Convert to Client"><i class="fa-solid fa-right-left"></i></button>` : ""}
          <button class="icon-btn delete-lead-btn" data-id="${l.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>
    `;
    }).join("");

    $$(".view-lead-btn").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lead = state.leads.find((l) => l.id === btn.dataset.id);
      if (lead) openLeadDrawer(lead);
    }));

    $$(".edit-lead-btn").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openLeadModal(btn.dataset.id);
    }));

    $$(".convert-lead-btn").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lead = state.leads.find((l) => l.id === btn.dataset.id);
      if (!lead) return;
      openConfirmConvert(lead);
    }));

    $$(".delete-lead-btn").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lead = state.leads.find((l) => l.id === btn.dataset.id);
      openConfirm(
        "Delete this lead?",
        `This will permanently delete the lead record for ${lead ? escapeHtml(lead.name) : "this contact"}.`,
        async () => {
          try {
            await Api.deleteLead(btn.dataset.id);
            await refreshLeadsData();
            showToast("Lead deleted", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        }
      );
    }));
  }

  // Re-uses the shared confirm dialog to ask before turning a lead into a
  // paying client (creates a payment record + wipes the lead from the list).
  function openConfirmConvert(lead) {
    openConfirm(
      "Convert to Client?",
      `This will move "${escapeHtml(lead.name)}" into Clients/Payments using their expected value as the opening amount, and remove them from Leads.`,
      async () => {
        try {
          await Api.convertLead(lead.id, {
            totalAmount: Number(lead.expectedValue) || 0,
            category: state.categories[0] || "Other"
          });
          await refreshLeadsData();
          await refreshPaymentsData();
          showToast(`${lead.name} converted to client`, "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      }
    );
  }

  function openLeadModal(id = null) {
    state.editingLeadId = id;
    const overlay = $("#leadModalOverlay");
    const title = $("#leadModalTitle");
    const form = $("#leadForm");
    form.reset();

    if (id) {
      const lead = state.leads.find((l) => l.id === id);
      if (!lead) return;
      title.textContent = "Edit Lead";
      $("#leadId").value = lead.id;
      $("#lName").value = lead.name || "";
      $("#lMobile").value = lead.mobile || "";
      $("#lBusinessName").value = lead.businessName || "";
      $("#lInstagram").value = lead.instagram || "";
      $("#lSource").value = lead.source || "Instagram DM";
      $("#lStatus").value = lead.status || "New";
      $("#lExpectedValue").value = lead.expectedValue || 0;
      $("#lNextFollowup").value = lead.nextFollowup || "";
      $("#lNotes").value = lead.notes || "";
    } else {
      title.textContent = "Add Lead";
      $("#leadId").value = "";
      $("#lSource").value = "Instagram DM";
      $("#lStatus").value = "New";
      $("#lExpectedValue").value = 0;
    }

    overlay.hidden = false;
  }

  function closeLeadModal() {
    $("#leadModalOverlay").hidden = true;
    state.editingLeadId = null;
  }

  function collectLeadFormData() {
    return {
      name: $("#lName").value.trim(),
      mobile: $("#lMobile").value.trim(),
      businessName: $("#lBusinessName").value.trim(),
      instagram: $("#lInstagram").value.trim(),
      source: $("#lSource").value,
      status: $("#lStatus").value,
      expectedValue: Number($("#lExpectedValue").value) || 0,
      nextFollowup: $("#lNextFollowup").value,
      notes: $("#lNotes").value.trim()
    };
  }

  function initLeadModal() {
    $("#addLeadBtn").addEventListener("click", () => openLeadModal());
    $("#closeLeadModal").addEventListener("click", closeLeadModal);
    $("#cancelLeadBtn").addEventListener("click", closeLeadModal);
    $("#leadModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "leadModalOverlay") closeLeadModal();
    });

    $("#leadForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = collectLeadFormData();
      const id = $("#leadId").value;
      try {
        if (id) {
          const saved = await Api.updateLead(id, data);
          if (saved && saved.createdPayment) {
            state.payments = await Api.getPayments();
            showToast(`Lead converted — ₹${Number(saved.createdPayment.totalAmount || 0).toLocaleString("en-IN")} pending payment ma add thayu`, "success");
          } else showToast("Lead updated", "success");
        } else {
          const created = await Api.createLead(data);
          if (created && created.createdPayment) {
            state.payments = await Api.getPayments();
            showToast("Lead added — pending payment ma add thayu", "success");
          } else showToast("Lead added", "success");
        }
        closeLeadModal();
        await refreshLeadsData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function openLeadDrawer(lead) {
    $("#leadDrawerTitle").textContent = lead.name;
    const body = $("#leadDrawerBody");
    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="client-stats" style="border-top:none; padding-top:0;">
          <div><span class="cs-label">Status</span><span class="cs-value"><span class="badge ${escapeHtml(lead.status)}">${escapeHtml(lead.status)}</span></span></div>
          <div><span class="cs-label">Expected Value</span><span class="cs-value">${fmtMoney(lead.expectedValue)}</span></div>
          <div><span class="cs-label">Next Follow-up</span><span class="cs-value">${lead.nextFollowup ? fmtDate(lead.nextFollowup) : "—"}</span></div>
        </div>
        <p style="font-size:13px; color:var(--text-muted);">
          <b>Mobile:</b> ${escapeHtml(lead.mobile || "—")}<br/>
          <b>Business:</b> ${escapeHtml(lead.businessName || "—")}<br/>
          <b>Instagram:</b> ${escapeHtml(lead.instagram || "—")}<br/>
          <b>Source:</b> ${leadSourceBadge(lead.source)}<br/>
          <b>Added:</b> ${lead.createdAt ? fmtDate(lead.createdAt) : "—"}
        </p>
        <div>
          <b style="font-size:13px;">Notes</b>
          <p style="font-size:13px; color:var(--text-muted); white-space:pre-wrap;">${escapeHtml(lead.notes || "No notes yet.")}</p>
        </div>
      </div>
    `;
    $("#leadDrawerOverlay").hidden = false;
  }

  function initLeadDrawer() {
    $("#closeLeadDrawer").addEventListener("click", () => { $("#leadDrawerOverlay").hidden = true; });
    $("#leadDrawerOverlay").addEventListener("click", (e) => {
      if (e.target.id === "leadDrawerOverlay") $("#leadDrawerOverlay").hidden = true;
    });
  }

  function initLeadsToolbar() {
    $("#leadSearch").addEventListener("input", debounce(renderLeadsView, 200));
    $("#leadFilterStatus").addEventListener("change", renderLeadsView);
    $("#leadFilterSource").addEventListener("change", renderLeadsView);
    $("#sortLeads").addEventListener("change", renderLeadsView);
  }

  /* ------------------------------------------------------------------ */
  /* Reports view                                                       */
  /* ------------------------------------------------------------------ */
  async function runReport() {
    const type = $("#reportType").value;
    const status = $("#reportStatus").value;
    const period = readPeriod($("#reportPeriod"), $("#reportFrom"), $("#reportTo"));
    if (!period) return;
    try {
      const [report, topClients] = await Promise.all([Api.getReport(type, status, period.from, period.to), Api.getTopClients(period.from, period.to)]);
      renderReportTable(report, type);
      renderReportSummary(report);
      renderTopClientsTable(topClients);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function formatReportKey(key, type) {
    switch (type) {
      case "monthly": return monthShortLabel(key);
      case "daily": return fmtDate(key);
      case "weekly": return `Week of ${fmtDate(key)}`;
      case "yearly": return key;
      default: return key || "—";
    }
  }

  function renderReportSummary(rows) {
    const totals = rows.reduce((acc, r) => {
      acc.count += r.count;
      acc.totalAmount += r.totalAmount;
      acc.paidAmount += r.paidAmount;
      acc.pendingAmount += r.pendingAmount;
      return acc;
    }, { count: 0, totalAmount: 0, paidAmount: 0, pendingAmount: 0 });

    $("#reportStatRecords").textContent = totals.count;
    $("#reportStatTotal").textContent = fmtMoney(totals.totalAmount);
    $("#reportStatPaid").textContent = fmtMoney(totals.paidAmount);
    $("#reportStatPending").textContent = fmtMoney(totals.pendingAmount);
  }

  function renderReportTable(rows, type) {
    const tbody = $("#reportTable tbody");
    tbody.innerHTML = rows.map((r) => `
      <tr>
        <td>${escapeHtml(formatReportKey(r.key, type))}</td>
        <td>${r.count}</td>
        <td>${fmtMoney(r.totalAmount)}</td>
        <td class="amount-paid">${fmtMoney(r.paidAmount)}</td>
        <td class="amount-pending">${fmtMoney(r.pendingAmount)}</td>
      </tr>
    `).join("") || `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No data for this report.</td></tr>`;

    const tfoot = $("#reportTable tfoot");
    if (tfoot) {
      if (!rows.length) {
        tfoot.innerHTML = "";
      } else {
        const totals = rows.reduce((acc, r) => {
          acc.count += r.count;
          acc.totalAmount += r.totalAmount;
          acc.paidAmount += r.paidAmount;
          acc.pendingAmount += r.pendingAmount;
          return acc;
        }, { count: 0, totalAmount: 0, paidAmount: 0, pendingAmount: 0 });
        tfoot.innerHTML = `
          <tr>
            <td>Total</td>
            <td>${totals.count}</td>
            <td>${fmtMoney(totals.totalAmount)}</td>
            <td class="amount-paid">${fmtMoney(totals.paidAmount)}</td>
            <td class="amount-pending">${fmtMoney(totals.pendingAmount)}</td>
          </tr>
        `;
      }
    }
  }

  function renderTopClientsTable(clients) {
    const tbody = $("#topClientsTable tbody");
    tbody.innerHTML = clients.map((c, idx) => `
      <tr>
        <td><span class="rank-chip">${idx + 1}</span></td>
        <td>${escapeHtml(c.clientName)}</td>
        <td>${escapeHtml(c.businessName || "—")}</td>
        <td>${fmtMoney(c.totalBusiness)}</td>
        <td class="amount-pending">${fmtMoney(c.totalPending)}</td>
      </tr>
    `).join("") || `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No clients yet.</td></tr>`;
  }

  function initReportsToolbar() {
    $("#runReportBtn").addEventListener("click", runReport);
    // Reports now refresh by themselves whenever a filter changes.
    $("#reportType").addEventListener("change", runReport);
    $("#reportStatus").addEventListener("change", runReport);
    wirePeriodSelect($("#reportPeriod"), $("#reportCustomRange"), $("#reportFrom"), $("#reportTo"), runReport);
  }

  /* ------------------------------------------------------------------ */
  /* Export (Excel / CSV / PDF / Invoice + Single-Client Statements)     */
  /* ------------------------------------------------------------------ */
  const clientKeyOfPayment = (p) => String(p?.clientId || p?.mobile || p?.clientName || "").trim();
  const slugifyFile = (s) => String(s || "client").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "client";

  function clientPaymentsOf(client) {
    if (!client) return [];
    const targetKey = String(client.clientKey || client.clientId || client.mobile || client.clientName || "").trim();
    return state.payments.filter((p) => {
      if (targetKey && clientKeyOfPayment(p) === targetKey) return true;
      if (client.clientId && p.clientId && String(p.clientId) === String(client.clientId)) return true;
      if (client.mobile && p.mobile && String(p.mobile).trim() === String(client.mobile).trim()) return true;
      return false;
    });
  }

  function getExportClients() {
    const map = new Map();
    state.payments.forEach((p) => {
      const key = clientKeyOfPayment(p);
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, {
          clientKey: key,
          clientId: p.clientId || "",
          clientName: p.clientName || p.businessName || p.mobile || key,
          businessName: p.businessName || "",
          mobile: p.mobile || "",
          totalBusiness: 0,
          totalReceived: 0,
          totalPending: 0,
          payments: []
        });
      }
      const c = map.get(key);
      c.totalBusiness += Number(p.totalAmount) || 0;
      c.totalReceived += Number(p.paidAmount) || 0;
      c.totalPending += Number(p.pendingAmount) || 0;
      c.payments.push(p);
      if (p.clientName) c.clientName = p.clientName;
      if (p.businessName) c.businessName = p.businessName;
      if (p.mobile) c.mobile = p.mobile;
    });
    const all = Array.from(map.values());
    const pending = all.filter((c) => c.totalPending > 0).sort((a, b) => b.totalPending - a.totalPending);
    const settled = all.filter((c) => c.totalPending <= 0).sort((a, b) => a.clientName.localeCompare(b.clientName));
    return { all, pending, settled };
  }

  const exportSelectedKeys = new Set();

  function selectedExportScope() {
    if (!exportSelectedKeys.size) return null;
    const { all } = getExportClients();
    const clients = all.filter((c) => exportSelectedKeys.has(c.clientKey));
    if (!clients.length) {
      exportSelectedKeys.clear();
      return null;
    }
    const payments = clients.flatMap((c) => c.payments);
    return { clients, payments };
  }

  function syncExportClientUI() {
    const { all } = getExportClients();
    const scope = selectedExportScope();
    const btnLabel = $("#exportClientBtnLabel");
    if (btnLabel) {
      if (!scope) btnLabel.textContent = `All Clients (${all.length})`;
      else if (scope.clients.length === 1) btnLabel.textContent = scope.clients[0].clientName;
      else btnLabel.textContent = `${scope.clients.length} Clients Selected`;
    }
    $$("#exportClientOptions input[data-export-client]").forEach((cb) => {
      cb.checked = exportSelectedKeys.has(cb.dataset.exportClient);
    });
    const banner = $("#exportClientBanner");
    const chipsHost = $("#exportClientChips");
    const text = $("#exportClientBannerText");
    if (banner && text && chipsHost) {
      if (!scope) {
        banner.hidden = true;
        chipsHost.innerHTML = "";
        text.textContent = "";
      } else {
        const sumB = scope.clients.reduce((s, c) => s + c.totalBusiness, 0);
        const sumR = scope.clients.reduce((s, c) => s + c.totalReceived, 0);
        const sumP = scope.clients.reduce((s, c) => s + c.totalPending, 0);
        chipsHost.innerHTML = scope.clients.map((c) =>
          `<span class="export-client-chip">${escapeHtml(c.clientName)}<button type="button" data-remove-export-client="${escapeHtml(c.clientKey)}" aria-label="Remove ${escapeHtml(c.clientName)}"><i class="fa-solid fa-xmark"></i></button></span>`
        ).join("");
        text.textContent = `Selected ${scope.clients.length} ${scope.clients.length === 1 ? "client" : "clients"} · Business: ${fmtMoney(sumB)} · Received: ${fmtMoney(sumR)} · Pending: ${fmtMoney(sumP)}`;
        banner.hidden = false;
      }
    }
    populateInvoiceSelect();
  }

  function populateExportClientSelect() {
    const host = $("#exportClientOptions");
    const searchEl = $("#exportClientSearch");
    const { all, pending, settled } = getExportClients();
    const valid = new Set(all.map((c) => c.clientKey));
    [...exportSelectedKeys].forEach((k) => { if (!valid.has(k)) exportSelectedKeys.delete(k); });
    if (host) {
      const renderOpt = (c) => {
        const sub = c.businessName && c.businessName !== c.clientName ? c.businessName : c.mobile;
        const searchStr = `${c.clientName} ${c.businessName} ${c.mobile} ${c.clientId}`.toLowerCase();
        return `<label class="export-client-opt" data-export-search="${escapeHtml(searchStr)}">
          <input type="checkbox" data-export-client="${escapeHtml(c.clientKey)}" ${exportSelectedKeys.has(c.clientKey) ? "checked" : ""} />
          <span class="export-client-opt-meta"><b>${escapeHtml(c.clientName)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ""}</span>
          ${c.totalPending > 0 ? `<span class="export-client-pending-tag">${fmtMoney(c.totalPending)}</span>` : ""}
        </label>`;
      };
      host.innerHTML =
        (pending.length ? `<div class="export-client-group">Pending Balance (${pending.length})</div>${pending.map(renderOpt).join("")}` : "") +
        (settled.length ? `<div class="export-client-group">Settled Clients (${settled.length})</div>${settled.map(renderOpt).join("")}` : "") ||
        `<p class="muted" style="padding:12px;">No client payments found.</p>`;
      if (searchEl) searchEl.value = "";
    }
    syncExportClientUI();
  }

  function exportClientStatementPdf({ client, clients, payments, mode = "all", range = { from: "", to: "", label: "All Time" } }) {
    const listClients = clients && clients.length ? clients : (client ? [client] : []);
    const isMulti = listClients.length > 1;
    const primary = listClients[0] || { clientName: "Client", businessName: "" };
    const pdfMoney = (n) => "Rs. " + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const inRange = (d, r) => {
      const day = String(d || "").slice(0, 10);
      if (!day) return !r.from && !r.to;
      return (!r.from || day >= r.from) && (!r.to || day <= r.to);
    };
    const sum = (arr, f) => arr.reduce((t, x) => t + (Number(f(x)) || 0), 0);
    const labelName = isMulti
      ? `${listClients.length} Selected Clients`
      : (primary.businessName && primary.businessName !== primary.clientName ? `${primary.clientName} (${primary.businessName})` : (primary.clientName || "Client"));
    const slug = isMulti ? `${listClients.length}-clients` : slugifyFile(primary.clientName || primary.businessName || "client");
    const fileSuffix = (!range.from && !range.to ? "all-time" : `${range.from || "start"}_to_${range.to || "today"}`);
    const today = isoLocal(new Date());

    let rows = (payments || []).filter((p) => inRange(p.date, range));
    if (mode === "pending") {
      rows = rows.filter((p) => (Number(p.pendingAmount) || 0) > 0).sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999")));
      if (!rows.length) { showToast("Selected clients mate koi pending payment nathi", "error"); return; }
      const overdue = rows.filter((p) => p.dueDate && p.dueDate < today);
      const pendingCol = isMulti ? 6 : 5;
      makeReportPdf({
        title: `Pending Statement — ${labelName}`,
        range,
        landscape: true,
        columnStyles: isMulti
          ? { 0: { cellWidth: 26, noWrap: true }, 1: { cellWidth: 44, noWrap: true }, 2: { cellWidth: 22, noWrap: true }, 3: { cellWidth: 105 }, 4: { cellWidth: 24, noWrap: true }, 5: { cellWidth: 24, noWrap: true }, 6: { cellWidth: 24, noWrap: true } }
          : { 0: { cellWidth: 28, noWrap: true }, 1: { cellWidth: 26, noWrap: true }, 2: { cellWidth: 131 }, 3: { cellWidth: 28, noWrap: true }, 4: { cellWidth: 28, noWrap: true }, 5: { cellWidth: 28, noWrap: true } },
        head: isMulti
          ? ["Date", "Client", "Category", "Work Details", "Total", "Paid", "Pending"]
          : ["Date", "Category", "Work Details", "Total", "Paid", "Pending"],
        body: rows.map((p) => isMulti
          ? [fmtDate(p.date), p.clientName || "—", p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount)]
          : [fmtDate(p.date), p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount)]),
        foot: isMulti
          ? ["", "", "", "Total", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount))]
          : ["", "", "Total", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount))],
        color: [221, 154, 46],
        footColor: [253, 243, 226],
        summary: [[isMulti ? "Clients" : "Client", labelName], ["Total Pending", pdfMoney(sum(rows, (p) => p.pendingAmount))], ["Overdue", `${overdue.length} (${pdfMoney(sum(overdue, (p) => p.pendingAmount))})`]],
        filename: `pending-${slug}-${fileSuffix}.pdf`,
        onCell: (hd) => {
          if (hd.section !== "body") return;
          const p = rows[hd.row.index];
          if (p && p.dueDate && p.dueDate < today && hd.column.index === pendingCol) {
            hd.cell.styles.textColor = [200, 60, 60];
            hd.cell.styles.fontStyle = "bold";
          }
        }
      });
      return;
    }

    if (mode === "received") {
      rows = rows.filter((p) => (Number(p.paidAmount) || 0) > 0).sort((a, b) => String(b.date).localeCompare(String(a.date)));
      if (!rows.length) { showToast("Selected clients mate koi received payment nathi", "error"); return; }
      makeReportPdf({
        title: `Received Payments — ${labelName}`,
        range,
        landscape: true,
        columnStyles: isMulti ? { 3: { cellWidth: 64 } } : { 2: { cellWidth: 72 } },
        head: isMulti
          ? ["Date", "Client", "Category", "Work Details", "Total", "Received", "Pending", "Status"]
          : ["Date", "Category", "Work Details", "Total", "Received", "Pending", "Status"],
        body: rows.map((p) => isMulti
          ? [fmtDate(p.date), p.clientName || "—", p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount), p.status || "—"]
          : [fmtDate(p.date), p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount), p.status || "—"]),
        foot: isMulti
          ? ["", "", "", "Total", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount)), ""]
          : ["", "", "Total", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount)), ""],
        color: [18, 117, 108],
        footColor: [230, 240, 239],
        summary: [[isMulti ? "Clients" : "Client", labelName], ["Total Received", pdfMoney(sum(rows, (p) => p.paidAmount))], ["Still Pending", pdfMoney(sum(rows, (p) => p.pendingAmount))]],
        filename: `received-${slug}-${fileSuffix}.pdf`
      });
      return;
    }

    rows = rows.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (!rows.length) { showToast("Selected clients mate koi payment record nathi", "error"); return; }
    const pendCol = isMulti ? 6 : 5;
    const dueColAll = isMulti ? 8 : 7;
    makeReportPdf({
      title: `Client Statement — ${labelName}`,
      range,
      landscape: true,
      columnStyles: isMulti ? { 3: { cellWidth: 60 } } : { 2: { cellWidth: 68 } },
      head: isMulti
        ? ["Date", "Client", "Category", "Work Details", "Total", "Paid", "Pending", "Status", "Due Date"]
        : ["Date", "Category", "Work Details", "Total", "Paid", "Pending", "Status", "Due Date"],
      body: rows.map((p) => isMulti
        ? [fmtDate(p.date), p.clientName || "—", p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount), p.status || "—", p.dueDate ? fmtDate(p.dueDate) : "—"]
        : [fmtDate(p.date), p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount), p.status || "—", p.dueDate ? fmtDate(p.dueDate) : "—"]),
      foot: isMulti
        ? ["", "", "", "Totals", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount)), "", ""]
        : ["", "", "Totals", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount)), "", ""],
      color: [18, 117, 108],
      footColor: [230, 240, 239],
      summary: [["Total Business", pdfMoney(sum(rows, (p) => p.totalAmount))], ["Total Received", pdfMoney(sum(rows, (p) => p.paidAmount))], ["Remaining Pending", pdfMoney(sum(rows, (p) => p.pendingAmount))]],
      filename: `statement-${slug}-${fileSuffix}.pdf`,
      onCell: (hd) => {
        if (hd.section !== "body") return;
        const p = rows[hd.row.index];
        if (p && Number(p.pendingAmount) > 0 && p.dueDate && p.dueDate < today && (hd.column.index === pendCol || hd.column.index === dueColAll)) {
          hd.cell.styles.textColor = [200, 60, 60];
          hd.cell.styles.fontStyle = "bold";
        }
      }
    });
  }

  function populateInvoiceSelect() {
    const select = $("#invoicePaymentSelect");
    const scope = selectedExportScope();
    const list = scope ? scope.payments : state.payments;
    select.innerHTML = list.map((p) =>
      `<option value="${p.id}">${escapeHtml(p.clientName)} — ${fmtMoney(p.totalAmount)} (${fmtDate(p.date)})</option>`
    ).join("") || `<option value="">No payments available</option>`;
  }

  function buildMonthlyProfitSummary() {
    const incomeByMonth = {};
    state.payments.forEach((p) => {
      const key = monthKeyOf(p.date);
      if (!key) return;
      incomeByMonth[key] = (incomeByMonth[key] || 0) + (Number(p.paidAmount) || 0);
    });
    const expensesByMonth = {};
    state.expenses.forEach((e) => {
      const key = monthKeyOf(e.date);
      if (!key) return;
      expensesByMonth[key] = (expensesByMonth[key] || 0) + (Number(e.amount) || 0);
    });
    const months = Array.from(new Set([...Object.keys(incomeByMonth), ...Object.keys(expensesByMonth)])).sort();
    return months.map((key) => {
      const income = incomeByMonth[key] || 0;
      const expenses = expensesByMonth[key] || 0;
      return { month: key, label: monthShortLabel(key), income, expenses, profit: income - expenses };
    });
  }

  /* ============ Separate PDF reports: Expenses / Pending / Received ============ */
  const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // ---- Shared period picker (used by Reports and PDF Reports) ----
  function populatePeriodSelect(sel, defaultValue) {
    if (!sel) return;
    const keep = sel.value || defaultValue;
    const now = new Date();
    const curKey = currentMonthKey();
    const prevKey = isoLocal(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7);
    const nice = (key) => monthLabel(key).replace(" (Current)", "");
    const months = new Set();
    state.payments.forEach((p) => p.date && months.add(String(p.date).slice(0, 7)));
    state.expenses.forEach((e) => e.date && months.add(String(e.date).slice(0, 7)));
    // Current and last month already have their own entries, so don't repeat them below.
    const others = [...months].filter((k) => k && k !== curKey && k !== prevKey).sort().reverse();
    sel.innerHTML =
      `<option value="all">All Time</option>` +
      `<option value="this-month">This Month (${escapeHtml(nice(curKey))})</option>` +
      `<option value="last-month">Last Month (${escapeHtml(nice(prevKey))})</option>` +
      `<option value="last-90">Last 3 Months</option>` +
      `<option value="this-fy">This Financial Year (Apr–Mar)</option>` +
      `<option value="this-year">This Calendar Year</option>` +
      (others.length ? `<optgroup label="Other months">${others.map((k) => `<option value="m:${k}">${escapeHtml(nice(k))}</option>`).join("")}</optgroup>` : "") +
      `<option value="custom">Custom Range (From – To)…</option>`;
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : defaultValue;
  }

  // Returns { from, to, label } ("" = open-ended) or null when the custom range is invalid.
  function readPeriod(sel, fromEl, toEl) {
    const v = sel?.value || "all";
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const nice = (key) => monthLabel(key).replace(" (Current)", "");
    const mk = (from, to, label) => ({ from, to, label: label || `${fmtDate(from)} – ${fmtDate(to)}` });

    if (v === "all") return { from: "", to: "", label: "All Time" };
    if (v === "this-month") return mk(isoLocal(new Date(y, m, 1)), isoLocal(new Date(y, m + 1, 0)), nice(currentMonthKey()));
    if (v === "last-month") return mk(isoLocal(new Date(y, m - 1, 1)), isoLocal(new Date(y, m, 0)), nice(isoLocal(new Date(y, m - 1, 1)).slice(0, 7)));
    if (v === "last-90") return mk(isoLocal(new Date(y, m - 2, 1)), isoLocal(new Date(y, m + 1, 0)));
    if (v === "this-year") return mk(`${y}-01-01`, `${y}-12-31`);
    if (v === "this-fy") {
      const startYear = m >= 3 ? y : y - 1;
      return mk(`${startYear}-04-01`, `${startYear + 1}-03-31`);
    }
    if (v.startsWith("m:")) {
      const [yy, mm] = v.slice(2).split("-").map(Number);
      return mk(isoLocal(new Date(yy, mm - 1, 1)), isoLocal(new Date(yy, mm, 0)), nice(v.slice(2)));
    }
    const from = fromEl?.value || "", to = toEl?.value || "";
    if (!from && !to) { showToast("From ane To date pasand karo", "error"); return null; }
    if (from && to && from > to) { showToast("From date, To date karta moti na hovi joie", "error"); return null; }
    return { from, to, label: `${from ? fmtDate(from) : "Start"} – ${to ? fmtDate(to) : "Today"}` };
  }

  // Show/hide the From/To boxes when "Custom Range" is chosen; fill sensible defaults.
  function wirePeriodSelect(sel, rangeBox, fromEl, toEl, onChange) {
    sel?.addEventListener("change", () => {
      const custom = sel.value === "custom";
      rangeBox.style.display = custom ? "flex" : "none";
      if (custom && !fromEl.value && !toEl.value) {
        const now = new Date();
        fromEl.value = isoLocal(new Date(now.getFullYear(), now.getMonth(), 1));
        toEl.value = isoLocal(now);
      }
      if (onChange) onChange();
    });
    [fromEl, toEl].forEach((el) => el?.addEventListener("change", () => { if (sel.value === "custom" && onChange) onChange(); }));
  }

  function populatePdfMonthSelect() {
    populatePeriodSelect($("#pdfMonthSelect"), "this-month");
    $("#pdfCustomRange").style.display = $("#pdfMonthSelect").value === "custom" ? "flex" : "none";
  }
  function getPdfRange() {
    return readPeriod($("#pdfMonthSelect"), $("#pdfFrom"), $("#pdfTo"));
  }

  let _pdfBusy = false;

  const PDF_FONT_STACK = "'Montserrat', 'Anek Gujarati', 'Nirmala UI', 'Shruti', 'Noto Sans Gujarati', 'Segoe UI', sans-serif";
  const GUJARATI_SAMPLE = "અઆઇઈઉઊએઐઓઔકખગઘચછજઝટઠડઢણતથદધનપફબભમયરલવશષસહળક્ષજ્ઞાિીુૂૃેૈોૌ્ંઃ૦૧૨૩૪૫૬૭૮૯";

  function pdfRgb(arr, fallback) {
    if (Array.isArray(arr) && arr.length === 3) return `rgb(${arr[0]}, ${arr[1]}, ${arr[2]})`;
    if (typeof arr === "number") return `rgb(${arr}, ${arr}, ${arr})`;
    return fallback || "rgb(20, 20, 20)";
  }

  async function ensureGujaratiPdfFonts(extraText) {
    if (!document.fonts || !document.fonts.load) return;
    const sample = GUJARATI_SAMPLE + String(extraText || "").slice(0, 300);
    const timeout = new Promise((resolve) => setTimeout(resolve, 4000));
    const loader = Promise.allSettled([
      document.fonts.load('400 12px "Montserrat"', "AgencyOS Pending Payments Rs. 1,234.56 ABC xyz"),
      document.fonts.load('700 12px "Montserrat"', "AgencyOS Pending Payments Rs. 1,234.56 ABC xyz"),
      document.fonts.load('400 12px "Anek Gujarati"', sample),
      document.fonts.load('700 12px "Anek Gujarati"', sample)
    ]).then(() => document.fonts.ready);
    await Promise.race([loader, timeout]);
  }

  function resolvePdfColWidths(colCount, tableWidthPx, columnStyles, mmToPx) {
    const fixed = [];
    let fixedTotal = 0;
    let flexCount = 0;
    for (let i = 0; i < colCount; i++) {
      const wMm = columnStyles && columnStyles[i] && Number(columnStyles[i].cellWidth);
      if (wMm > 0) {
        const wPx = wMm * mmToPx;
        fixed[i] = wPx;
        fixedTotal += wPx;
      } else {
        fixed[i] = 0;
        flexCount++;
      }
    }
    if (fixedTotal >= tableWidthPx * 0.92 || flexCount === 0) {
      const scale = fixedTotal > 0 ? tableWidthPx / fixedTotal : 1;
      return fixed.map((w) => (w > 0 ? w * scale : tableWidthPx / colCount));
    }
    const rem = (tableWidthPx - fixedTotal) / flexCount;
    return fixed.map((w) => (w > 0 ? w : rem));
  }

  function buildPdfCellStyle(onCell, section, rowIdx, colIdx) {
    if (typeof onCell !== "function") return "";
    const hd = { section, row: { index: rowIdx }, column: { index: colIdx }, cell: { styles: {} } };
    try { onCell(hd); } catch (_) { return ""; }
    const st = hd.cell.styles || {};
    let css = "";
    if (st.textColor !== undefined) css += `color:${pdfRgb(st.textColor)};`;
    if (st.fillColor !== undefined) css += `background:${pdfRgb(st.fillColor)};`;
    if (st.fontStyle === "bold") css += "font-weight:700;";
    if (st.fontStyle === "italic") css += "font-style:italic;";
    return css;
  }

  async function renderPdfSectionPages({ title, subtitle, summary, head, body, foot, color, footColor, alternateColor, onCell, columnStyles, landscape, fontSizePx, cellPadY, cellPadX }) {
    const pageWMm = landscape ? 297 : 210;
    const pageHMm = landscape ? 210 : 297;
    const mmToPx = 96 / 25.4;
    const pageWPx = Math.round(pageWMm * mmToPx);
    const pageHPx = Math.round(pageHMm * mmToPx);
    const marginX = Math.round(14 * mmToPx);
    const marginTop = Math.round(12 * mmToPx);
    const marginBottom = Math.round(14 * mmToPx);
    const contentW = pageWPx - marginX * 2;
    const colWidths = resolvePdfColWidths(head.length, contentW, columnStyles, mmToPx);

    const headBg = pdfRgb(color, "rgb(18, 117, 108)");
    const footBg = pdfRgb(footColor, "rgb(230, 240, 239)");
    const altBg = pdfRgb(alternateColor, "rgb(248, 250, 250)");
    const fs = fontSizePx || 11.5;
    const padY = cellPadY || 8;
    const padX = cellPadX || 8;

    const colWrapCss = (i) => (columnStyles && columnStyles[i] && columnStyles[i].noWrap)
      ? "white-space:nowrap;"
      : "word-break:break-word;overflow-wrap:anywhere;";
    const colgroupHtml = `<colgroup>${colWidths.map((w) => `<col style="width:${w.toFixed(1)}px;">`).join("")}</colgroup>`;
    const baseTableStyle = `width:${contentW}px;table-layout:fixed;border-collapse:collapse;font-family:${PDF_FONT_STACK};font-size:${fs}px;line-height:1.45;letter-spacing:0;word-spacing:0;font-variant-ligatures:normal;`;
    const thStyle = (i) => `background:${headBg};color:#ffffff;font-weight:700;text-align:left;padding:${padY + 1}px ${padX}px;vertical-align:middle;${colWrapCss(i)}border:0;`;
    const theadHtml = `<thead><tr>${head.map((h, i) => `<th style="${thStyle(i)}">${escapeHtml(h)}</th>`).join("")}</tr></thead>`;

    const buildRowHtml = (row, rowIdx) => {
      const bg = rowIdx % 2 === 1 ? altBg : "#ffffff";
      const cells = row.map((val, colIdx) => {
        const extra = buildPdfCellStyle(onCell, "body", rowIdx, colIdx);
        return `<td style="background:${bg};color:#1e293b;padding:${padY}px ${padX}px;vertical-align:top;${colWrapCss(colIdx)}border-bottom:1px solid #eef2f5;${extra}">${escapeHtml(val)}</td>`;
      }).join("");
      return `<tr>${cells}</tr>`;
    };

    const tfootHtml = foot && foot.length
      ? `<tfoot><tr>${foot.map((val, colIdx) => `<td style="background:${footBg};color:#141414;font-weight:700;padding:${padY + 1}px ${padX}px;vertical-align:middle;${colWrapCss(colIdx)}border:0;">${escapeHtml(val)}</td>`).join("")}</tr></tfoot>`
      : "";

    const summaryHtml = summary && summary.length
      ? `<div style="display:flex;gap:36px;flex-wrap:wrap;margin:14px 0 12px 0;font-family:${PDF_FONT_STACK};letter-spacing:0;word-spacing:0;">${
          summary.map(([k, v]) =>
            `<div style="min-width:140px;"><div style="font-size:11.5px;color:#6e6e6e;line-height:1.35;">${escapeHtml(k)}</div><div style="font-size:13.5px;font-weight:700;color:#141414;margin-top:2px;line-height:1.35;">${escapeHtml(v)}</div></div>`
          ).join("")
        }</div>`
      : "";

    const headerHtml = `<div style="font-family:${PDF_FONT_STACK};letter-spacing:0;word-spacing:0;">
      <div style="font-size:21px;font-weight:700;color:#141414;line-height:1.35;">${escapeHtml(title)}</div>
      <div style="font-size:11.5px;color:#787878;margin-top:3px;line-height:1.4;">${escapeHtml(subtitle)}</div>
      ${summaryHtml}
    </div>`;

    const host = document.createElement("div");
    host.style.cssText = `position:fixed;left:-12000px;top:0;width:${pageWPx}px;background:#ffffff;z-index:-1;pointer-events:none;font-family:${PDF_FONT_STACK};letter-spacing:0;word-spacing:0;`;
    document.body.appendChild(host);

    const canvases = [];
    try {
      host.innerHTML = `<div id="__pdfHdr" style="padding:${marginTop}px ${marginX}px 8px ${marginX}px;">${headerHtml}</div>
        <div style="padding:0 ${marginX}px;"><table style="${baseTableStyle}">${colgroupHtml}${theadHtml}<tbody>${body.map(buildRowHtml).join("")}</tbody>${tfootHtml}</table></div>`;

      const hdrEl = host.querySelector("#__pdfHdr");
      const probeTable = host.querySelector("table");
      const headerH = hdrEl ? hdrEl.getBoundingClientRect().height : marginTop;
      const theadEl = probeTable.querySelector("thead");
      const tfootEl = probeTable.querySelector("tfoot");
      const theadH = theadEl ? theadEl.getBoundingClientRect().height : 32;
      const tfootH = tfootEl ? tfootEl.getBoundingClientRect().height : 0;
      const rowEls = Array.from(probeTable.querySelectorAll("tbody > tr"));
      const rowHeights = rowEls.map((tr) => tr.getBoundingClientRect().height);

      const pageBuckets = [];
      let idx = 0;
      if (body.length === 0) {
        pageBuckets.push([]);
      } else {
        while (idx < body.length) {
          const isFirst = pageBuckets.length === 0;
          const topUsed = isFirst ? headerH : marginTop;
          const avail = Math.max(120, pageHPx - topUsed - marginBottom - theadH);
          const bucket = [];
          let used = 0;
          while (idx < body.length) {
            const rh = rowHeights[idx] || 28;
            const isLastRemaining = idx === body.length - 1;
            const needFoot = isLastRemaining ? tfootH : 0;
            if (bucket.length > 0 && used + rh + needFoot > avail) break;
            bucket.push(idx);
            used += rh;
            idx++;
          }
          pageBuckets.push(bucket);
        }
      }

      for (let pIdx = 0; pIdx < pageBuckets.length; pIdx++) {
        const isFirst = pIdx === 0;
        const isLast = pIdx === pageBuckets.length - 1;
        const bucket = pageBuckets[pIdx];
        const topHtml = isFirst
          ? `<div style="padding:${marginTop}px ${marginX}px 8px ${marginX}px;">${headerHtml}</div>`
          : `<div style="height:${marginTop}px;"></div>`;
        const rowsHtml = bucket.map((ri) => buildRowHtml(body[ri], ri)).join("");
        const pageDiv = document.createElement("div");
        pageDiv.style.cssText = `width:${pageWPx}px;height:${pageHPx}px;background:#ffffff;position:relative;box-sizing:border-box;overflow:hidden;font-family:${PDF_FONT_STACK};letter-spacing:0;word-spacing:0;`;
        pageDiv.innerHTML = `${topHtml}<div style="padding:0 ${marginX}px;"><table style="${baseTableStyle}">${colgroupHtml}${theadHtml}<tbody>${rowsHtml}</tbody>${isLast ? tfootHtml : ""}</table></div>`;
        host.innerHTML = "";
        host.appendChild(pageDiv);

        const canvas = await window.html2canvas(pageDiv, {
          scale: 2,
          backgroundColor: "#ffffff",
          useCORS: true,
          logging: false,
          width: pageWPx,
          height: pageHPx,
          windowWidth: pageWPx
        });
        canvases.push({ canvas, pageWMm, pageHMm });
      }
    } finally {
      host.remove();
    }
    return canvases;
  }

  function savePdfCanvases(pages, filename, showTotalPages) {
    const { jsPDF } = window.jspdf;
    const first = pages[0];
    const doc = new jsPDF({
      orientation: first.pageWMm > first.pageHMm ? "landscape" : "portrait",
      unit: "mm",
      format: "a4"
    });
    const total = pages.length;
    pages.forEach((pg, i) => {
      if (i > 0) doc.addPage("a4", pg.pageWMm > pg.pageHMm ? "landscape" : "portrait");
      const imgData = pg.canvas.toDataURL("image/png");
      doc.addImage(imgData, "PNG", 0, 0, pg.pageWMm, pg.pageHMm, undefined, "FAST");
      doc.setFontSize(8);
      doc.setTextColor(150);
      doc.text(showTotalPages ? `Page ${i + 1} of ${total}` : `Page ${i + 1}`, 14, pg.pageHMm - 8);
    });
    doc.save(filename);
  }

  async function makeReportPdf({ title, range, head, body, foot, color, footColor, filename, summary, onCell, landscape, columnStyles }) {
    if (typeof window.jspdf === "undefined") { showToast("PDF library load nathi thayi", "error"); return; }
    if (_pdfBusy) return;
    const company = state.settings.companyName || "PayFlow";
    const fullTitle = `${company} — ${title}`;
    const subtitle = `${range.label}  •  ${body.length} ${body.length === 1 ? "record" : "records"}  •  Generated ${new Date().toLocaleString("en-IN")}`;

    if (typeof window.html2canvas !== "undefined") {
      _pdfBusy = true;
      showToast("PDF taiyar thai rahi che…", "info");
      try {
        const sample = [fullTitle, subtitle, ...head, ...body.slice(0, 40).flat()].join(" ");
        await ensureGujaratiPdfFonts(sample);
        const pages = await renderPdfSectionPages({
          title: fullTitle,
          subtitle,
          summary,
          head,
          body,
          foot,
          color,
          footColor,
          alternateColor: [248, 250, 250],
          onCell,
          columnStyles,
          landscape: !!landscape,
          fontSizePx: 11.5,
          cellPadY: 7,
          cellPadX: 8
        });
        savePdfCanvases(pages, filename, pages.length > 1);
        showToast("PDF downloaded", "success");
        return;
      } catch (err) {
        console.error("Gujarati PDF render failed, falling back to jsPDF:", err);
      } finally {
        _pdfBusy = false;
      }
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF(landscape ? { orientation: "landscape" } : undefined);
    doc.setFontSize(16);
    doc.setTextColor(20);
    doc.text(fullTitle, 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(subtitle, 14, 22);
    doc.setTextColor(20);

    let y = 28;
    if (summary && summary.length) {
      doc.setFontSize(10);
      summary.forEach(([k, v], i) => {
        doc.setTextColor(110);
        doc.text(k, 14 + i * 62, y + 2);
        doc.setTextColor(20);
        doc.setFont(undefined, "bold");
        doc.text(v, 14 + i * 62, y + 8);
        doc.setFont(undefined, "normal");
      });
      y += 16;
    }

    doc.autoTable({
      head: [head],
      body,
      foot: foot && foot.length ? [foot] : undefined,
      startY: y,
      styles: { fontSize: 8.5, cellPadding: 3.5, overflow: "linebreak" },
      headStyles: { fillColor: color, textColor: 255, fontStyle: "bold" },
      footStyles: { fillColor: footColor, textColor: 20, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 250] },
      columnStyles: columnStyles || {},
      margin: { left: 14, right: 14 },
      showFoot: "lastPage",
      didParseCell: onCell,
      didDrawPage: () => {
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text(`Page ${doc.internal.getCurrentPageInfo().pageNumber}`, 14, doc.internal.pageSize.height - 8);
      }
    });
    doc.save(filename);
    showToast("PDF downloaded", "success");
  }

  function initPdfReports() {
    const pdfMoney = (n) => "Rs. " + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const inRange = (d, r) => {
      const day = String(d || "").slice(0, 10);
      if (!day) return !r.from && !r.to;
      return (!r.from || day >= r.from) && (!r.to || day <= r.to);
    };
    const sum = (arr, f) => arr.reduce((t, x) => t + (Number(f(x)) || 0), 0);
    const fileSuffix = (r) => (!r.from && !r.to ? "all-time" : `${r.from || "start"}_to_${r.to || "today"}`);

    wirePeriodSelect($("#pdfMonthSelect"), $("#pdfCustomRange"), $("#pdfFrom"), $("#pdfTo"));

    $("#pdfExpensesBtn")?.addEventListener("click", () => {
      const range = getPdfRange();
      if (!range) return;
      const rows = state.expenses.filter((e) => inRange(e.date, range)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
      if (!rows.length) { showToast("Aa period ma koi expense nathi", "error"); return; }
      const total = sum(rows, (e) => e.amount);
      const byCat = {};
      rows.forEach((e) => { byCat[e.category || "Other"] = (byCat[e.category || "Other"] || 0) + (Number(e.amount) || 0); });
      const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
      makeReportPdf({
        title: "Expenses", range,
        head: ["Date", "Category", "Amount", "Notes"],
        body: rows.map((e) => [fmtDate(e.date), e.category || "—", pdfMoney(e.amount), e.notes || "—"]),
        foot: ["", "Total", pdfMoney(total), ""],
        color: [200, 70, 80], footColor: [250, 232, 233],
        summary: [["Total Expenses", pdfMoney(total)], ["Entries", String(rows.length)], ["Top Category", top ? `${top[0]} (${pdfMoney(top[1])})` : "—"]],
        filename: `expenses-${fileSuffix(range)}.pdf`
      });
    });

    $("#pdfPendingBtn")?.addEventListener("click", () => {
      const range = getPdfRange();
      if (!range) return;
      const scope = selectedExportScope();
      if (scope) {
        exportClientStatementPdf({ clients: scope.clients, payments: scope.payments, mode: "pending", range });
        return;
      }
      const today = isoLocal(new Date());
      const rows = state.payments
        .filter((p) => (Number(p.pendingAmount) || 0) > 0 && (!range.to || String(p.date || "").slice(0, 10) <= range.to))
        .sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999")));
      if (!rows.length) { showToast("Aa period ma koi pending payment nathi", "error"); return; }
      const overdue = rows.filter((p) => p.dueDate && p.dueDate < today);
      makeReportPdf({
        title: "Pending Payments", range,
        landscape: true,
        columnStyles: {
          0: { cellWidth: 46, noWrap: true },
          1: { cellWidth: 36, noWrap: true },
          2: { cellWidth: 20, noWrap: true },
          3: { cellWidth: 75 },
          4: { cellWidth: 22, noWrap: true },
          5: { cellWidth: 22, noWrap: true },
          6: { cellWidth: 22, noWrap: true },
          7: { cellWidth: 26, noWrap: true }
        },
        head: ["Client", "Mobile", "Category", "Work Details", "Total", "Paid", "Pending", "Date"],
        body: rows.map((p) => [p.clientName || "—", p.mobile || "—", p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(p.paidAmount), pdfMoney(p.pendingAmount), p.date ? fmtDate(p.date) : "—"]),
        foot: ["", "", "", "Total", pdfMoney(sum(rows, (p) => p.totalAmount)), pdfMoney(sum(rows, (p) => p.paidAmount)), pdfMoney(sum(rows, (p) => p.pendingAmount)), ""],
        color: [221, 154, 46], footColor: [253, 243, 226],
        summary: [["Total Pending", pdfMoney(sum(rows, (p) => p.pendingAmount))], ["Entries", String(rows.length)], ["Overdue", `${overdue.length} (${pdfMoney(sum(overdue, (p) => p.pendingAmount))})`]],
        filename: `pending-payments-${fileSuffix(range)}.pdf`,
        onCell: (hd) => {
          if (hd.section !== "body") return;
          const p = rows[hd.row.index];
          if (p && p.dueDate && p.dueDate < today && hd.column.index === 6) {
            hd.cell.styles.textColor = [200, 60, 60];
            hd.cell.styles.fontStyle = "bold";
          }
        }
      });
    });

    $("#pdfReceivedBtn")?.addEventListener("click", () => {
      const range = getPdfRange();
      if (!range) return;
      const scope = selectedExportScope();
      if (scope) {
        exportClientStatementPdf({ clients: scope.clients, payments: scope.payments, mode: "received", range });
        return;
      }
      const receivedRows = [];
      state.payments.forEach((p) => {
        paymentReceiptEntries(p).forEach((h) => {
          if (inRange(h.date, range)) {
            receivedRows.push({ p, h });
          }
        });
      });
      receivedRows.sort((a, b) => String(b.h.date).localeCompare(String(a.h.date)));
      if (!receivedRows.length) { showToast("Aa period ma koi received payment nathi", "error"); return; }
      const seenPending = new Set();
      let stillPendingSum = 0;
      receivedRows.forEach(({ p }) => {
        if (!seenPending.has(p.id)) {
          seenPending.add(p.id);
          stillPendingSum += Number(p.pendingAmount) || 0;
        }
      });
      makeReportPdf({
        title: "Received Payments", range,
        landscape: true,
        columnStyles: {
          0: { cellWidth: 25, noWrap: true },
          1: { cellWidth: 42, noWrap: true },
          2: { cellWidth: 36 },
          3: { cellWidth: 20, noWrap: true },
          4: { cellWidth: 76 },
          5: { cellWidth: 23, noWrap: true },
          6: { cellWidth: 23, noWrap: true },
          7: { cellWidth: 24, noWrap: true }
        },
        head: ["Paid Date", "Client", "Business", "Category", "Work Details", "Total", "Received", "Status"],
        body: receivedRows.map(({ p, h }) => [fmtDate(h.date), p.clientName || "—", p.businessName || "—", p.category || "—", p.workDetails || p.notes || "—", pdfMoney(p.totalAmount), pdfMoney(h.amount), p.status || "—"]),
        foot: ["", "", "", "", "Total", "", pdfMoney(sum(receivedRows, (x) => x.h.amount)), ""],
        color: [18, 117, 108], footColor: [230, 240, 239],
        summary: [["Total Received", pdfMoney(sum(receivedRows, (x) => x.h.amount))], ["Entries", String(receivedRows.length)], ["Still Pending", pdfMoney(stillPendingSum)]],
        filename: `received-payments-${fileSuffix(range)}.pdf`
      });
    });
  }

  function initExportButtons() {
    // Export layout toggle (Cards / List — single toggle matching My Tasks).
    const exportGrid = $("#exportGrid");
    const layoutToggleBtn = $("#exportLayoutToggleBtn");
    let exportLayout = "cards";

    const setExportLayout = (layout) => {
      if (!exportGrid) return;
      exportLayout = layout === "list" ? "list" : "cards";
      const isList = exportLayout === "list";
      exportGrid.classList.toggle("is-list", isList);
      if (layoutToggleBtn) {
        layoutToggleBtn.setAttribute("aria-pressed", String(isList));
        layoutToggleBtn.setAttribute("aria-label", isList ? "List view (click for Cards)" : "Cards view (click for List)");
        layoutToggleBtn.title = isList ? "List view (click for Cards)" : "Cards view (click for List)";
        const ico = layoutToggleBtn.querySelector("i");
        if (ico) ico.className = isList ? "fa-solid fa-list" : "fa-solid fa-grip";
      }
    };

    layoutToggleBtn?.addEventListener("click", () => setExportLayout(exportLayout === "cards" ? "list" : "cards"));
    setExportLayout("cards");

    const clientPicker = $("#exportClientPicker");
    const clientBtn = $("#exportClientBtn");
    const clientPop = $("#exportClientPop");
    const clientSearch = $("#exportClientSearch");
    const setClientPopOpen = (open) => {
      if (!clientPop || !clientBtn) return;
      clientPop.hidden = !open;
      clientBtn.classList.toggle("open", open);
      clientBtn.setAttribute("aria-expanded", String(open));
      if (open && clientSearch) setTimeout(() => clientSearch.focus(), 0);
    };

    clientBtn?.addEventListener("click", () => setClientPopOpen(clientPop?.hidden));
    clientSearch?.addEventListener("input", () => {
      const q = clientSearch.value.trim().toLowerCase();
      $$("#exportClientOptions [data-export-search]").forEach((el) => {
        el.hidden = !!q && !el.dataset.exportSearch.includes(q);
      });
    });
    $("#exportClientOptions")?.addEventListener("change", (e) => {
      const cb = e.target.closest("input[data-export-client]");
      if (!cb) return;
      if (cb.checked) exportSelectedKeys.add(cb.dataset.exportClient);
      else exportSelectedKeys.delete(cb.dataset.exportClient);
      syncExportClientUI();
    });
    $("#exportClientPickPending")?.addEventListener("click", () => {
      const { pending } = getExportClients();
      exportSelectedKeys.clear();
      pending.forEach((c) => exportSelectedKeys.add(c.clientKey));
      syncExportClientUI();
    });
    const clearExportClients = () => {
      exportSelectedKeys.clear();
      syncExportClientUI();
    };
    $("#exportClientPickClear")?.addEventListener("click", clearExportClients);
    $("#exportClientClear")?.addEventListener("click", clearExportClients);
    $("#exportClientChips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-export-client]");
      if (!btn) return;
      exportSelectedKeys.delete(btn.dataset.removeExportClient);
      syncExportClientUI();
    });
    document.addEventListener("click", (e) => {
      if (clientPop && !clientPop.hidden && clientPicker && !clientPicker.contains(e.target)) setClientPopOpen(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && clientPop && !clientPop.hidden) setClientPopOpen(false);
    });

    $("#exportExcelBtn").addEventListener("click", () => {
      if (typeof XLSX === "undefined") { showToast("Excel library not loaded", "error"); return; }
      const scope = selectedExportScope();
      const sourcePayments = scope ? scope.payments : state.payments;
      const paymentRows = sourcePayments.map((p) => ({
        Client: p.clientName, Mobile: p.mobile, Business: p.businessName, Instagram: p.instagram,
        Category: p.category, Date: p.date, Total: p.totalAmount, Paid: p.paidAmount,
        Pending: p.pendingAmount, Status: p.status, "Due Date": p.dueDate, Notes: p.notes
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paymentRows), "Payments");
      if (scope) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scope.clients.map((c) => ({
          Client: c.clientName, Business: c.businessName, Mobile: c.mobile,
          "Total Business": c.totalBusiness, Received: c.totalReceived, Pending: c.totalPending
        }))), "Client Summary");
        const namePart = scope.clients.length === 1
          ? slugifyFile(scope.clients[0].clientName || scope.clients[0].businessName)
          : `${scope.clients.length}-clients`;
        XLSX.writeFile(wb, `${namePart}-export-${Date.now()}.xlsx`);
      } else {
        const expenseRows = state.expenses.map((e) => ({
          Date: e.date, Category: e.category, Amount: e.amount, Notes: e.notes
        }));
        const profitRows = buildMonthlyProfitSummary().map((r) => ({
          Month: r.label, Income: r.income, Expenses: r.expenses, Profit: r.profit
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenseRows), "Expenses");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(profitRows), "Monthly Profit");
        XLSX.writeFile(wb, `payflow-export-${Date.now()}.xlsx`);
      }
      showToast("Excel file downloaded", "success");
    });

    $("#exportCsvBtn").addEventListener("click", () => {
      const scope = selectedExportScope();
      if (!scope) {
        window.location.href = "/api/export/csv";
        return;
      }
      const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const headers = ["ID", "Date", "Client", "Mobile", "Business", "Category", "Total", "Paid", "Pending", "Status", "Due Date", "Notes"];
      const lines = [headers.join(",")].concat(
        scope.payments.map((p) => [p.id, p.date, p.clientName, p.mobile, p.businessName, p.category, p.totalAmount, p.paidAmount, p.pendingAmount, p.status, p.dueDate, p.notes].map(escCsv).join(","))
      );
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const namePart = scope.clients.length === 1
        ? slugifyFile(scope.clients[0].clientName || scope.clients[0].businessName)
        : `${scope.clients.length}-clients`;
      a.download = `${namePart}-payments.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Client CSV downloaded", "success");
    });

    $("#exportExpensesCsvBtn").addEventListener("click", () => {
      window.location.href = "/api/export/expenses-csv";
    });

    $("#exportPdfBtn").addEventListener("click", async () => {
      const scope = selectedExportScope();
      if (scope) {
        exportClientStatementPdf({ clients: scope.clients, payments: scope.payments, mode: "all", range: { from: "", to: "", label: "All Time" } });
        return;
      }
      if (typeof window.jspdf === "undefined") { showToast("PDF library not loaded", "error"); return; }
      if (_pdfBusy) return;

      const pdfMoney = (n) => "Rs. " + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
      const companyName = state.settings.companyName || "PayFlow";

      const paymentBody = state.payments.map((p) => [
        p.clientName || "—",
        p.businessName || "—",
        p.category || "—",
        pdfMoney(p.totalAmount),
        pdfMoney(p.paidAmount),
        pdfMoney(p.pendingAmount),
        p.status || "—",
        fmtDate(p.date)
      ]);
      const paymentTotals = state.payments.reduce((acc, p) => {
        acc.total += Number(p.totalAmount) || 0;
        acc.paid += Number(p.paidAmount) || 0;
        acc.pending += Number(p.pendingAmount) || 0;
        return acc;
      }, { total: 0, paid: 0, pending: 0 });

      const expenseBody = state.expenses
        .slice()
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .map((e) => [fmtDate(e.date), e.category || "—", pdfMoney(e.amount), e.notes || "—"]);
      const expenseTotal = state.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

      const profitRows = buildMonthlyProfitSummary();
      const profitBody = profitRows.map((r) => [r.label, pdfMoney(r.income), pdfMoney(r.expenses), pdfMoney(r.profit)]);

      if (typeof window.html2canvas !== "undefined") {
        _pdfBusy = true;
        showToast("PDF taiyar thai rahi che…", "info");
        try {
          const sample = [companyName, ...paymentBody.slice(0, 30).flat(), ...expenseBody.slice(0, 30).flat()].join(" ");
          await ensureGujaratiPdfFonts(sample);
          const pPages = await renderPdfSectionPages({
            title: `${companyName} — Payments Summary`,
            subtitle: `Generated on ${new Date().toLocaleString("en-IN")} • ${state.payments.length} records`,
            head: ["Client", "Business", "Category", "Total", "Paid", "Pending", "Status", "Date"],
            body: paymentBody,
            foot: ["", "", "Totals", pdfMoney(paymentTotals.total), pdfMoney(paymentTotals.paid), pdfMoney(paymentTotals.pending), "", ""],
            color: [18, 117, 108],
            footColor: [230, 240, 239],
            alternateColor: [247, 250, 250],
            columnStyles: {
              0: { cellWidth: 26 }, 1: { cellWidth: 26 }, 2: { cellWidth: 18 },
              3: { cellWidth: 20 }, 4: { cellWidth: 20 }, 5: { cellWidth: 20 },
              6: { cellWidth: 16 }, 7: { cellWidth: 20 }
            },
            landscape: false,
            fontSizePx: 10.5,
            cellPadY: 6.5,
            cellPadX: 6
          });
          const ePages = await renderPdfSectionPages({
            title: `${companyName} — Expenses Summary`,
            subtitle: `${state.expenses.length} records`,
            head: ["Date", "Category", "Amount", "Notes"],
            body: expenseBody,
            foot: ["", "Total", pdfMoney(expenseTotal), ""],
            color: [200, 70, 80],
            footColor: [250, 232, 233],
            alternateColor: [250, 248, 248],
            landscape: false,
            fontSizePx: 11,
            cellPadY: 6.5,
            cellPadX: 8
          });
          const prPages = await renderPdfSectionPages({
            title: `${companyName} — Monthly Profit`,
            subtitle: "Income minus Expenses, by month",
            head: ["Month", "Income", "Expenses", "Profit"],
            body: profitBody,
            color: [18, 117, 108],
            alternateColor: [247, 250, 250],
            landscape: false,
            fontSizePx: 11.5,
            cellPadY: 8,
            cellPadX: 9,
            onCell: (hookData) => {
              if (hookData.section === "body" && hookData.column.index === 3) {
                const profit = profitRows[hookData.row.index]?.profit ?? 0;
                hookData.cell.styles.textColor = profit >= 0 ? [20, 140, 100] : [200, 60, 60];
                hookData.cell.styles.fontStyle = "bold";
              }
            }
          });
          savePdfCanvases([...pPages, ...ePages, ...prPages], `payflow-export-${Date.now()}.pdf`, true);
          showToast("PDF downloaded", "success");
          return;
        } catch (err) {
          console.error("Gujarati export PDF failed, falling back to jsPDF:", err);
        } finally {
          _pdfBusy = false;
        }
      }

      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const addFooter = () => {
        const pageCount = doc.internal.getNumberOfPages();
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text(`Page ${doc.internal.getCurrentPageInfo().pageNumber} of ${pageCount}`, 14, doc.internal.pageSize.height - 8);
      };

      doc.setFontSize(16);
      doc.setTextColor(20);
      doc.text(`${companyName} — Payments Summary`, 14, 16);
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text(`Generated on ${new Date().toLocaleString("en-IN")} • ${state.payments.length} records`, 14, 22);
      doc.setTextColor(20);

      doc.autoTable({
        head: [["Client", "Business", "Category", "Total", "Paid", "Pending", "Status", "Date"]],
        body: paymentBody,
        foot: [["", "", "Totals", pdfMoney(paymentTotals.total), pdfMoney(paymentTotals.paid), pdfMoney(paymentTotals.pending), "", ""]],
        startY: 28,
        styles: { fontSize: 8.5, cellPadding: 4, overflow: "linebreak" },
        headStyles: { fillColor: [18, 117, 108], textColor: 255, fontStyle: "bold" },
        footStyles: { fillColor: [230, 240, 239], textColor: 20, fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 250, 250] },
        columnStyles: {
          0: { cellWidth: 26 }, 1: { cellWidth: 26 }, 2: { cellWidth: 18 },
          3: { cellWidth: 20 }, 4: { cellWidth: 20 }, 5: { cellWidth: 20 },
          6: { cellWidth: 16 }, 7: { cellWidth: 20 }
        },
        margin: { left: 14, right: 14 },
        showFoot: "lastPage",
        didDrawPage: addFooter
      });

      doc.addPage();
      doc.setFontSize(16);
      doc.setTextColor(20);
      doc.text(`${companyName} — Expenses Summary`, 14, 16);
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text(`${state.expenses.length} records`, 14, 22);
      doc.setTextColor(20);

      doc.autoTable({
        head: [["Date", "Category", "Amount", "Notes"]],
        body: expenseBody,
        foot: [["", "Total", pdfMoney(expenseTotal), ""]],
        startY: 28,
        styles: { fontSize: 8.5, cellPadding: 4, overflow: "linebreak" },
        headStyles: { fillColor: [200, 70, 80], textColor: 255, fontStyle: "bold" },
        footStyles: { fillColor: [250, 232, 233], textColor: 20, fontStyle: "bold" },
        alternateRowStyles: { fillColor: [250, 248, 248] },
        margin: { left: 14, right: 14 },
        showFoot: "lastPage",
        didDrawPage: addFooter
      });

      doc.addPage();
      doc.setFontSize(16);
      doc.setTextColor(20);
      doc.text(`${companyName} — Monthly Profit`, 14, 16);
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text(`Income minus Expenses, by month`, 14, 22);
      doc.setTextColor(20);

      doc.autoTable({
        head: [["Month", "Income", "Expenses", "Profit"]],
        body: profitBody,
        startY: 28,
        styles: { fontSize: 9, cellPadding: 5 },
        headStyles: { fillColor: [18, 117, 108], textColor: 255, fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 250, 250] },
        didParseCell: (hookData) => {
          if (hookData.section === "body" && hookData.column.index === 3) {
            const profit = profitRows[hookData.row.index]?.profit ?? 0;
            hookData.cell.styles.textColor = profit >= 0 ? [20, 140, 100] : [200, 60, 60];
            hookData.cell.styles.fontStyle = "bold";
          }
        },
        margin: { left: 14, right: 14 },
        didDrawPage: addFooter
      });

      doc.save(`payflow-export-${Date.now()}.pdf`);
      showToast("PDF downloaded", "success");
    });

    $("#printInvoiceBtn").addEventListener("click", () => {
      const id = $("#invoicePaymentSelect").value;
      const payment = state.payments.find((p) => p.id === id);
      if (!payment) { showToast("Select a payment first", "error"); return; }
      renderInvoiceAndPrint(payment);
    });
  }

  function renderInvoiceAndPrint(p) {
    const area = $("#invoicePrintArea");
    area.innerHTML = `
      <div style="font-family:sans-serif; max-width:700px; margin:0 auto;">
        <h1 style="margin-bottom:4px;">${escapeHtml(state.settings.companyName || "PayFlow")}</h1>
        <p style="color:#555; margin-bottom:24px;">Invoice — ${escapeHtml(p.id)}</p>
        <table style="width:100%; border-collapse:collapse; font-size:14px;">
          <tr><td style="padding:6px 0;"><b>Client</b></td><td>${escapeHtml(p.clientName)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Mobile</b></td><td>${escapeHtml(p.mobile)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Business</b></td><td>${escapeHtml(p.businessName)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Category</b></td><td>${escapeHtml(p.category)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Work Details</b></td><td>${escapeHtml(p.workDetails)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Date</b></td><td>${fmtDate(p.date)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Total Amount</b></td><td>${fmtMoney(p.totalAmount)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Paid Amount</b></td><td>${fmtMoney(p.paidAmount)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Pending Amount</b></td><td>${fmtMoney(p.pendingAmount)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Status</b></td><td>${escapeHtml(p.status)}</td></tr>
          <tr><td style="padding:6px 0;"><b>Notes</b></td><td>${escapeHtml(p.notes)}</td></tr>
        </table>
      </div>
    `;
    window.print();
  }

  /* ------------------------------------------------------------------ */
  /* Expenses view                                                       */
  /* ------------------------------------------------------------------ */
  function populateExpenseCategorySelect() {
    const sel = $("#eCategory");
    if (!sel) return;
    sel.innerHTML = state.expenseCategories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  }

  function populateExpensesMonthFilter() {
    const sel = $("#expenseFilterMonth");
    if (!sel) return;
    const months = availableMonthsFrom(state.expenses);
    populateMonthSelect(sel, months, state.expensesFilterMonth);
  }

  function getFilteredExpenses() {
    const month = state.expensesFilterMonth;
    let list = state.expenses.filter((e) => month === "all" || monthKeyOf(e.date) === month);
    list.sort((a, b) => new Date(b.date) - new Date(a.date));
    return list;
  }

  function renderExpenseStats() {
    const todayStr = new Date().toISOString().slice(0, 10);
    const thisMonth = currentMonthKey();

    const spentToday = state.expenses
      .filter((e) => e.date === todayStr)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const spentThisMonth = state.expenses
      .filter((e) => monthKeyOf(e.date) === thisMonth)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const spentAllTime = state.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    $("#expenseStatToday").textContent = fmtMoney(spentToday);
    $("#expenseStatMonth").textContent = fmtMoney(spentThisMonth);
    $("#expenseStatAllTime").textContent = fmtMoney(spentAllTime);
    const label = $("#expenseStatMonthLabel");
    if (label) label.textContent = `Spent in ${monthShortLabel(thisMonth)}`;
  }

  function renderExpensesTable() {
    const list = getFilteredExpenses();
    const tbody = $("#expensesTable tbody");
    const empty = $("#expensesEmpty");

    if (!list.length) {
      tbody.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = list.map((e) => `
      <tr>
        <td>${fmtDate(e.date)}</td>
        <td><span class="badge-cat">${escapeHtml(e.category)}</span></td>
        <td class="amount-pending">${fmtMoney(e.amount)}</td>
        <td>${escapeHtml(e.notes || "—")}</td>
        <td class="row-actions">
          <button class="icon-btn edit-expense-btn" data-id="${e.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn delete-expense-btn" data-id="${e.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>
    `).join("");

    $$(".edit-expense-btn").forEach((btn) => btn.addEventListener("click", () => openExpenseModal(btn.dataset.id)));
    $$(".delete-expense-btn").forEach((btn) => btn.addEventListener("click", () => {
      const expense = state.expenses.find((e) => e.id === btn.dataset.id);
      openConfirm(
        "Delete this expense?",
        `This will permanently delete the ${expense ? escapeHtml(expense.category) : "expense"} record.`,
        async () => {
          try {
            await Api.deleteExpense(btn.dataset.id);
            await refreshExpensesData();
            showToast("Expense deleted", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        }
      );
    }));
  }

  function renderExpenseChart() {
    if (typeof Chart === "undefined") return;
    const ctx = $("#expenseCategoryChart");
    if (!ctx) return;

    const totals = {};
    getFilteredExpenses().forEach((e) => {
      totals[e.category] = (totals[e.category] || 0) + (Number(e.amount) || 0);
    });
    const entries = Object.entries(totals);

    if (state.charts.expenseCategory) state.charts.expenseCategory.destroy();
    state.charts.expenseCategory = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: entries.map(([k]) => k),
        datasets: [{
          data: entries.map(([, v]) => v),
          backgroundColor: ["#e0555c", "#dd9a2e", "#7c6cf0", "#3b82f6", "#17a072", "#e15b7c", "#12756c", "#a7b7b5"],
          borderWidth: 0
        }]
      },
      options: { plugins: { legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 11 } } } }, cutout: "60%" }
    });
  }

  function renderExpensesView() {
    populateExpensesMonthFilter();
    populateExpenseCategorySelect();
    renderExpenseStats();
    renderExpensesTable();
    renderExpenseChart();
  }

  async function refreshExpensesData() {
    state.expenses = await Api.getExpenses();
    renderExpensesView();
    if (state.dashboard) renderDashboard();
  }

  function openExpenseModal(id = null) {
    state.editingExpenseId = id;
    const overlay = $("#expenseModalOverlay");
    const title = $("#expenseModalTitle");
    const form = $("#expenseForm");
    form.reset();
    populateExpenseCategorySelect();

    if (id) {
      const expense = state.expenses.find((e) => e.id === id);
      if (!expense) return;
      title.textContent = "Edit Expense";
      $("#expenseId").value = expense.id;
      $("#eDate").value = expense.date || "";
      $("#eCategory").value = expense.category || "";
      $("#eAmount").value = expense.amount || 0;
      $("#eNotes").value = expense.notes || "";
    } else {
      title.textContent = "Add Expense";
      $("#expenseId").value = "";
      $("#eDate").value = new Date().toISOString().slice(0, 10);
    }
    overlay.hidden = false;
  }

  function closeExpenseModal() {
    $("#expenseModalOverlay").hidden = true;
    state.editingExpenseId = null;
  }

  function initExpenseModal() {
    $("#addExpenseBtn").addEventListener("click", () => openExpenseModal());
    $("#closeExpenseModal").addEventListener("click", closeExpenseModal);
    $("#cancelExpenseBtn").addEventListener("click", closeExpenseModal);
    $("#expenseModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "expenseModalOverlay") closeExpenseModal();
    });

    $("#expenseForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = {
        date: $("#eDate").value,
        category: $("#eCategory").value,
        amount: Number($("#eAmount").value) || 0,
        notes: $("#eNotes").value.trim()
      };
      const id = $("#expenseId").value;
      try {
        if (id) {
          await Api.updateExpense(id, data);
          showToast("Expense updated", "success");
        } else {
          await Api.createExpense(data);
          showToast("Expense added", "success");
        }
        closeExpenseModal();
        await refreshExpensesData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function initExpensesToolbar() {
    $("#expenseFilterMonth").addEventListener("change", () => {
      state.expensesFilterMonth = $("#expenseFilterMonth").value;
      renderExpensesTable();
      renderExpenseChart();
    });
    $("#exportExpensesQuickBtn").addEventListener("click", () => {
      window.location.href = "/api/export/expenses-csv";
    });
  }

  /* ------------------------------------------------------------------ */
  /* Backup / Restore                                                    */
  /* ------------------------------------------------------------------ */
  function initBackupRestore() {
    $("#backupBtn").addEventListener("click", () => {
      window.location.href = "/api/backup";
    });

    $("#restoreBtn").addEventListener("click", () => {
      $("#restoreFileInput").click();
    });

    $("#restoreFileInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const formData = new FormData();
      formData.append("backupFile", file);
      try {
        const res = await fetch("/api/restore", { method: "POST", body: formData });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Restore failed");
        showToast(body.message || "Backup restored", "success");
        await loadInitialData();
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        e.target.value = "";
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Settings view                                                       */
  /* ------------------------------------------------------------------ */
  function renderSettingsForm() {
    $("#settingCompanyName").value = state.settings.companyName || "";
    $("#settingCurrency").value = state.settings.currency || "₹";
    $$(".swatch").forEach((s) => s.classList.toggle("active", s.dataset.theme === state.settings.themeColor));
    $("#lightModeBtn").classList.toggle("active", !state.settings.darkMode);
    $("#darkModeBtn").classList.toggle("active", !!state.settings.darkMode);
  }

  function initSettingsView() {
    $$(".swatch").forEach((swatch) => {
      swatch.addEventListener("click", async () => {
        state.settings.themeColor = swatch.dataset.theme;
        applySettingsToUI();
        renderSettingsForm();
        try { await Api.updateSettings({ themeColor: state.settings.themeColor }); }
        catch (err) { showToast(err.message, "error"); }
      });
    });

    $("#lightModeBtn").addEventListener("click", async () => {
      state.settings.darkMode = false;
      applySettingsToUI();
      renderSettingsForm();
      try { await Api.updateSettings({ darkMode: false }); } catch (err) { showToast(err.message, "error"); }
    });
    $("#darkModeBtn").addEventListener("click", async () => {
      state.settings.darkMode = true;
      applySettingsToUI();
      renderSettingsForm();
      try { await Api.updateSettings({ darkMode: true }); } catch (err) { showToast(err.message, "error"); }
    });

    $("#settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        state.settings = await Api.updateSettings({
          companyName: $("#settingCompanyName").value.trim(),
          currency: $("#settingCurrency").value.trim() || "₹"
        });
        applySettingsToUI();
        renderGreeting();
        showToast("Settings saved", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard month filter                                              */
  /* ------------------------------------------------------------------ */
  function initDashboardFilter() {
    const sel = $("#dashboardMonthFilter");
    if (!sel) return;
    sel.addEventListener("change", async () => {
      state.dashboardMonth = sel.value;
      try {
        await loadDashboard();
      } catch (err) {
        showToast("Failed to load dashboard: " + err.message, "error");
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Global search (topbar) — jumps to Payments view & filters           */
  /* ------------------------------------------------------------------ */
  function initGlobalSearch() {
    $("#globalSearch").addEventListener("input", debounce(() => {
      const value = $("#globalSearch").value;
      if (!value) return;
      window.location.hash = "payments";
      setActiveView("payments");
      $("#paymentSearch").value = value;
      renderPaymentsView();
    }, 300));
  }

  /* ------------------------------------------------------------------ */
  /* Profile chip / logout                                              */
  /* ------------------------------------------------------------------ */
  function initProfileAndLogout() {
    $("#logoutBtn").addEventListener("click", () => {
      window.location.href = "/logout";
    });
  }

  /* ------------------------------------------------------------------ */
  /* Initial data load                                                   */
  /* ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ */
  /* One-Time Jobs / Packages (inside the Client Detail Drawer)          */
  /* ------------------------------------------------------------------ */

  function pkgStatusClass(status) {
    return (status || "Pending").replace(/\s+/g, "");
  }

  function paymentSummaryHtml(entity) {
    return `
      <div><span class="cs-label">Total</span><span class="cs-value">${fmtMoney(entity.totalAmount)}</span></div>
      <div><span class="cs-label">Paid</span><span class="cs-value" style="color:var(--success);">${fmtMoney(entity.paidAmount)}</span></div>
      <div><span class="cs-label">Pending</span><span class="cs-value" style="color:var(--danger);">${fmtMoney(entity.pendingAmount)}</span></div>
      <div><span class="cs-label">Status</span><span class="cs-value"><span class="badge ${pkgStatusClass(entity.paymentStatus)}">${escapeHtml(entity.paymentStatus)}</span></span></div>
    `;
  }

  function paymentHistoryRowsHtml(entity, deleteBtnClass) {
    const history = entity.paymentHistory || [];
    if (!history.length) return `<tr><td colspan="5" class="muted">No payments recorded yet.</td></tr>`;
    return history.map((h) => `
      <tr>
        <td>${fmtDate(h.date)}</td>
        <td>${fmtMoney(h.amount)}</td>
        <td>${escapeHtml(h.type)}</td>
        <td>${escapeHtml(h.note || "—")}</td>
        <td><button type="button" class="icon-btn-sm ${deleteBtnClass}" data-id="${h.id}"><i class="fa-solid fa-trash"></i></button></td>
      </tr>`).join("");
  }

  /* ---------------- One-Time Job modal ---------------- */

  function openOneTimeJobModal(job = null) {
    state.editingJobId = job ? job.id : null;
    $("#oneTimeJobModalTitle").textContent = job ? "Edit One-Time Job" : "Add One-Time Job";
    $("#jobId").value = job ? job.id : "";
    $("#jClientName").value = state.currentClient.clientName;
    $("#jClientMobile").value = state.currentClient.mobile || "";
    $("#jName").value = job ? job.name : "";
    $("#jCategory").value = job ? job.category : (state.categories[0] || "");
    $("#jPriority").value = job ? job.priority : "Medium";
    $("#jStartDate").value = job ? job.startDate : new Date().toISOString().slice(0, 10);
    $("#jDueDate").value = job ? job.dueDate : "";
    $("#jStatus").value = job ? job.status : "Active";
    $("#jTotalUnits").value = job ? job.totalUnits : 0;
    $("#jDoneUnits").value = job ? job.doneUnits : 0;
    $("#jTotalAmount").value = job ? job.totalAmount : "";
    $("#jNotes").value = job ? job.notes : "";

    const paymentSection = $("#jPaymentSection");
    if (job) {
      paymentSection.hidden = false;
      $("#jPaymentSummary").innerHTML = paymentSummaryHtml(job);
      $("#jPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(job, "delete-job-payment-btn");
      $$(".delete-job-payment-btn").forEach((btn) => btn.addEventListener("click", async () => {
        try {
          const updated = await Api.deleteOneTimeJobPayment(job.id, btn.dataset.id);
          Object.assign(job, updated);
          $("#jPaymentSummary").innerHTML = paymentSummaryHtml(job);
          $("#jPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(job, "delete-job-payment-btn");
          state.payments = await Api.getPayments();
        } catch (err) {
          showToast("Failed to delete: " + err.message, "error");
        }
      }));
    } else {
      paymentSection.hidden = true;
    }
    $("#jPaymentAddForm").hidden = true;

    $("#oneTimeJobModalOverlay").hidden = false;
  }

  function closeOneTimeJobModal() {
    $("#oneTimeJobModalOverlay").hidden = true;
    $("#oneTimeJobForm").reset();
    state.editingJobId = null;
  }

  function initOneTimeJobModal() {
    $("#closeOneTimeJobModal").addEventListener("click", closeOneTimeJobModal);
    $("#cancelOneTimeJobBtn").addEventListener("click", closeOneTimeJobModal);
    $("#oneTimeJobModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "oneTimeJobModalOverlay") closeOneTimeJobModal();
    });

    $("#jAddPaymentBtn").addEventListener("click", () => {
      $("#jphDate").value = new Date().toISOString().slice(0, 10);
      $("#jPaymentAddForm").hidden = !$("#jPaymentAddForm").hidden;
    });
    $("#jSavePaymentBtn").addEventListener("click", async () => {
      const amount = Number($("#jphAmount").value);
      if (!amount || !state.editingJobId) { showToast("Enter a valid amount", "error"); return; }
      try {
        const updated = await Api.addOneTimeJobPayment(state.editingJobId, {
          date: $("#jphDate").value,
          amount,
          type: $("#jphType").value,
          note: $("#jphNote").value.trim()
        });
        $("#jPaymentSummary").innerHTML = paymentSummaryHtml(updated);
        $("#jPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(updated, "delete-job-payment-btn");
        $("#jPaymentAddForm").hidden = true;
        $("#jphAmount").value = "";
        $("#jphNote").value = "";
        state.payments = await Api.getPayments();
        showToast("Payment added", "success");
      } catch (err) {
        showToast("Failed to add payment: " + err.message, "error");
      }
    });

    $("#oneTimeJobForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        clientName: $("#jClientName").value,
        clientMobile: $("#jClientMobile").value,
        name: $("#jName").value.trim(),
        category: $("#jCategory").value,
        priority: $("#jPriority").value,
        startDate: $("#jStartDate").value,
        dueDate: $("#jDueDate").value,
        status: $("#jStatus").value,
        totalUnits: Number($("#jTotalUnits").value) || 0,
        doneUnits: Number($("#jDoneUnits").value) || 0,
        totalAmount: Number($("#jTotalAmount").value) || 0,
        notes: $("#jNotes").value.trim()
      };
      try {
        if (state.editingJobId) {
          await Api.updateOneTimeJob(state.editingJobId, payload);
          showToast("Job updated", "success");
        } else {
          await Api.createOneTimeJob(payload);
          showToast("One-time job added", "success");
        }
        closeOneTimeJobModal();
        await refreshClientTabData();
        await refreshClientsGridIfVisible();
        state.payments = await Api.getPayments();
      } catch (err) {
        showToast("Failed to save job: " + err.message, "error");
      }
    });
  }

  /* ---------------- Package type picker ---------------- */

  function openPackageTypePicker() {
    $("#packageTypePickerOverlay").hidden = false;
  }
  function closePackageTypePicker() {
    $("#packageTypePickerOverlay").hidden = true;
  }
  function initPackageTypePicker() {
    $("#closePackageTypePicker").addEventListener("click", () => {
      closePackageTypePicker();
      state.addFlowFromGlobal = false;
    });
    $("#packageTypePickerOverlay").addEventListener("click", (e) => {
      if (e.target.id === "packageTypePickerOverlay") {
        closePackageTypePicker();
        state.addFlowFromGlobal = false;
      }
    });
    $("#pickPostReelType").addEventListener("click", () => {
      closePackageTypePicker();
      if (state.addFlowFromGlobal) {
        state.addFlowFromGlobal = false;
        state.addFlowTarget = "postreel";
        openClientPickerModal();
      } else {
        openPostReelPackageModal(null);
      }
    });
    $("#pickManagementType").addEventListener("click", () => {
      closePackageTypePicker();
      if (state.addFlowFromGlobal) {
        state.addFlowFromGlobal = false;
        state.addFlowTarget = "management";
        openClientPickerModal();
      } else {
        openManagementPackageModal(null);
      }
    });
  }

  /* ---------------- Global "Add" flow: type picker + client picker ---------------- */

  function openAddTypePicker() {
    $("#addTypePickerOverlay").hidden = false;
  }
  function closeAddTypePicker() {
    $("#addTypePickerOverlay").hidden = true;
  }
  function initAddTypePicker() {
    $("#clientsAddBtn").addEventListener("click", openAddTypePicker);
    $("#closeAddTypePicker").addEventListener("click", closeAddTypePicker);
    $("#addTypePickerOverlay").addEventListener("click", (e) => {
      if (e.target.id === "addTypePickerOverlay") closeAddTypePicker();
    });
    $("#pickAddOneTimeType").addEventListener("click", () => {
      closeAddTypePicker();
      state.addFlowTarget = "onetime";
      openClientPickerModal();
    });
    $("#pickAddPackageType").addEventListener("click", () => {
      closeAddTypePicker();
      state.addFlowFromGlobal = true;
      openPackageTypePicker();
    });
  }

  function renderClientPickerList(filter = "") {
    const list = $("#clientPickerList");
    const search = filter.toLowerCase();
    const clients = state.pickerClients.filter((c) =>
      !search || [c.clientName, c.mobile, c.businessName].some((f) => (f || "").toLowerCase().includes(search))
    );
    if (!clients.length) {
      list.innerHTML = `<p class="client-picker-empty">No matching clients — add a new one below.</p>`;
      return;
    }
    list.innerHTML = clients.map((c, idx) => `
      <div class="client-picker-row" data-index="${idx}">
        <div class="client-avatar">${initials(c.clientName)}</div>
        <div class="client-picker-row-info">
          <b>${escapeHtml(c.clientName)}</b>
          <span>${escapeHtml(c.businessName || c.mobile || "")}</span>
        </div>
      </div>`).join("");
    $$(".client-picker-row", list).forEach((row) => {
      row.addEventListener("click", () => {
        selectClientForAddFlow(clients[Number(row.dataset.index)]);
      });
    });
  }

  function selectClientForAddFlow(client) {
    state.currentClient = client;
    state.currentClientKey = client.clientId || client.mobile || client.clientName;
    closeClientPickerModal();

    const target = state.addFlowTarget;
    state.addFlowTarget = null;
    if (target === "onetime") openOneTimeJobModal(null);
    else if (target === "postreel") openPostReelPackageModal(null);
    else if (target === "management") openManagementPackageModal(null);
  }

  async function openClientPickerModal() {
    const titleMap = { onetime: "Select Client — One-Time Job", postreel: "Select Client — Post & Reel Package", management: "Select Client — Management Package" };
    $("#clientPickerTitle").textContent = titleMap[state.addFlowTarget] || "Select Client";
    $("#clientPickerSearch").value = "";
    $("#clientPickerNewName").value = "";
    $("#clientPickerNewMobile").value = "";
    try {
      state.pickerClients = await Api.getClients("all");
    } catch (err) {
      state.pickerClients = buildClientsFromPayments(state.payments);
    }
    renderClientPickerList("");
    $("#clientPickerOverlay").hidden = false;
  }
  function closeClientPickerModal() {
    $("#clientPickerOverlay").hidden = true;
  }
  function initClientPickerModal() {
    $("#closeClientPicker").addEventListener("click", () => {
      closeClientPickerModal();
      state.addFlowTarget = null;
    });
    $("#clientPickerOverlay").addEventListener("click", (e) => {
      if (e.target.id === "clientPickerOverlay") {
        closeClientPickerModal();
        state.addFlowTarget = null;
      }
    });
    $("#clientPickerSearch").addEventListener("input", debounce(() => {
      renderClientPickerList($("#clientPickerSearch").value);
    }, 150));
    $("#clientPickerUseNewBtn").addEventListener("click", () => {
      const name = $("#clientPickerNewName").value.trim();
      if (!name) {
        showToast("Client name is required", "error");
        return;
      }
      const mobile = $("#clientPickerNewMobile").value.trim();
      selectClientForAddFlow({ clientName: name, mobile, businessName: "", totalBusiness: 0, totalReceived: 0, totalPending: 0 });
    });
  }

  /* ---------------- Post & Reel Package modal ---------------- */

  function updatePrPendingCells() {
    const pairs = [["prPostsTotal", "prPostsDone", "prPostsPending"], ["prReelsTotal", "prReelsDone", "prReelsPending"], ["prStoriesTotal", "prStoriesDone", "prStoriesPending"]];
    let totalAll = 0, doneAll = 0;
    pairs.forEach(([totalId, doneId, pendingId]) => {
      const total = Number($(`#${totalId}`).value) || 0;
      const done = Number($(`#${doneId}`).value) || 0;
      $(`#${pendingId}`).textContent = Math.max(total - done, 0);
      totalAll += total;
      doneAll += done;
    });
    const percent = totalAll > 0 ? Math.round((doneAll / totalAll) * 100) : 0;
    $("#prProgressFill").style.width = percent + "%";
    $("#prProgressLabel").textContent = percent + "%";
  }

  function openPostReelPackageModal(pkg = null) {
    state.editingPackageId = pkg ? pkg.id : null;
    $("#postReelPackageModalTitle").textContent = pkg ? "Edit Post & Reel Package" : "Add Post & Reel Package";
    $("#prPackageId").value = pkg ? pkg.id : "";
    $("#prClientName").value = state.currentClient.clientName;
    $("#prClientMobile").value = state.currentClient.mobile || "";
    $("#prName").value = pkg ? pkg.name : "";
    $("#prStartDate").value = pkg ? pkg.startDate : new Date().toISOString().slice(0, 10);
    $("#prEndDate").value = pkg ? pkg.endDate : "";
    $("#prStatus").value = pkg ? pkg.status : "Active";
    $("#prTotalAmount").value = pkg ? pkg.totalAmount : "";
    $("#prNotes").value = pkg ? pkg.notes : "";

    const posts = (pkg && pkg.posts) || { total: 0, done: 0 };
    const reels = (pkg && pkg.reels) || { total: 0, done: 0 };
    const stories = (pkg && pkg.stories) || { total: 0, done: 0 };
    $("#prPostsTotal").value = posts.total; $("#prPostsDone").value = posts.done;
    $("#prReelsTotal").value = reels.total; $("#prReelsDone").value = reels.done;
    $("#prStoriesTotal").value = stories.total; $("#prStoriesDone").value = stories.done;
    updatePrPendingCells();

    const paymentSection = $("#prPaymentSection");
    if (pkg) {
      paymentSection.hidden = false;
      $("#prPaymentSummary").innerHTML = paymentSummaryHtml(pkg);
      $("#prPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(pkg, "delete-pr-payment-btn");
      $$(".delete-pr-payment-btn").forEach((btn) => btn.addEventListener("click", async () => {
        try {
          const updated = await Api.deletePackagePayment(pkg.id, btn.dataset.id);
          Object.assign(pkg, updated);
          $("#prPaymentSummary").innerHTML = paymentSummaryHtml(pkg);
          $("#prPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(pkg, "delete-pr-payment-btn");
          state.payments = await Api.getPayments();
        } catch (err) {
          showToast("Failed to delete: " + err.message, "error");
        }
      }));
    } else {
      paymentSection.hidden = true;
    }
    $("#prPaymentAddForm").hidden = true;

    $("#postReelPackageModalOverlay").hidden = false;
  }

  function closePostReelPackageModal() {
    $("#postReelPackageModalOverlay").hidden = true;
    $("#postReelPackageForm").reset();
    state.editingPackageId = null;
  }

  function initPostReelPackageModal() {
    $("#closePostReelPackageModal").addEventListener("click", closePostReelPackageModal);
    $("#cancelPostReelPackageBtn").addEventListener("click", closePostReelPackageModal);
    $("#postReelPackageModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "postReelPackageModalOverlay") closePostReelPackageModal();
    });
    ["prPostsTotal", "prPostsDone", "prReelsTotal", "prReelsDone", "prStoriesTotal", "prStoriesDone"].forEach((id) => {
      $(`#${id}`).addEventListener("input", updatePrPendingCells);
    });

    $("#prAddPaymentBtn").addEventListener("click", () => {
      $("#prphDate").value = new Date().toISOString().slice(0, 10);
      $("#prPaymentAddForm").hidden = !$("#prPaymentAddForm").hidden;
    });
    $("#prSavePaymentBtn").addEventListener("click", async () => {
      const amount = Number($("#prphAmount").value);
      if (!amount || !state.editingPackageId) { showToast("Enter a valid amount", "error"); return; }
      try {
        const updated = await Api.addPackagePayment(state.editingPackageId, {
          date: $("#prphDate").value,
          amount,
          type: $("#prphType").value,
          note: $("#prphNote").value.trim()
        });
        $("#prPaymentSummary").innerHTML = paymentSummaryHtml(updated);
        $("#prPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(updated, "delete-pr-payment-btn");
        $("#prPaymentAddForm").hidden = true;
        $("#prphAmount").value = "";
        $("#prphNote").value = "";
        state.payments = await Api.getPayments();
        showToast("Payment added", "success");
      } catch (err) {
        showToast("Failed to add payment: " + err.message, "error");
      }
    });

    $("#postReelPackageForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        clientName: $("#prClientName").value,
        clientMobile: $("#prClientMobile").value,
        type: "PostReel",
        name: $("#prName").value.trim(),
        startDate: $("#prStartDate").value,
        endDate: $("#prEndDate").value,
        status: $("#prStatus").value,
        totalAmount: Number($("#prTotalAmount").value) || 0,
        notes: $("#prNotes").value.trim(),
        posts: { total: Number($("#prPostsTotal").value) || 0, done: Number($("#prPostsDone").value) || 0 },
        reels: { total: Number($("#prReelsTotal").value) || 0, done: Number($("#prReelsDone").value) || 0 },
        stories: { total: Number($("#prStoriesTotal").value) || 0, done: Number($("#prStoriesDone").value) || 0 }
      };
      try {
        if (state.editingPackageId) {
          await Api.updatePackage(state.editingPackageId, payload);
          showToast("Package updated", "success");
        } else {
          await Api.createPackage(payload);
          showToast("Package added", "success");
        }
        closePostReelPackageModal();
        await refreshClientTabData();
        await refreshClientsGridIfVisible();
        state.payments = await Api.getPayments();
      } catch (err) {
        showToast("Failed to save package: " + err.message, "error");
      }
    });
  }

  /* ---------------- Management Package modal ---------------- */

  function renderPlatformChips() {
    $("#platformChipRow").innerHTML = state.platformOptions.map((name) => {
      const selected = state.mgSelectedPlatforms.some((p) => p.name === name);
      return `<button type="button" class="platform-chip ${selected ? "selected" : ""}" data-name="${escapeHtml(name)}">${escapeHtml(name)}</button>`;
    }).join("");

    $$("#platformChipRow .platform-chip").forEach((chip) => chip.addEventListener("click", () => {
      const name = chip.dataset.name;
      const idx = state.mgSelectedPlatforms.findIndex((p) => p.name === name);
      if (idx >= 0) {
        state.mgSelectedPlatforms.splice(idx, 1);
      } else {
        state.mgSelectedPlatforms.push({ name, active: true, posts: 0, reels: 0, stories: 0 });
      }
      renderPlatformChips();
      renderPlatformCounters();
    }));
  }

  function renderPlatformCounters() {
    const area = $("#platformCountersArea");
    if (!state.mgSelectedPlatforms.length) {
      area.innerHTML = `<p class="muted" style="margin-top:10px;">Upar thi platform select karo.</p>`;
      updateMgTotalsRollup();
      return;
    }
    area.innerHTML = `
      <table class="mini-table" style="margin-top:10px;">
        <thead><tr><th>Platform</th><th>Posts</th><th>Reels</th><th>Stories</th></tr></thead>
        <tbody>
          ${state.mgSelectedPlatforms.map((p, idx) => `
            <tr data-idx="${idx}">
              <td>${escapeHtml(p.name)}</td>
              <td><input type="number" min="0" class="mini-input plat-posts" value="${p.posts}" /></td>
              <td><input type="number" min="0" class="mini-input plat-reels" value="${p.reels}" /></td>
              <td><input type="number" min="0" class="mini-input plat-stories" value="${p.stories}" /></td>
            </tr>`).join("")}
        </tbody>
      </table>`;
    $$(".plat-posts, .plat-reels, .plat-stories", area).forEach((input) => input.addEventListener("input", () => {
      const row = input.closest("tr");
      const idx = Number(row.dataset.idx);
      state.mgSelectedPlatforms[idx].posts = Number(row.querySelector(".plat-posts").value) || 0;
      state.mgSelectedPlatforms[idx].reels = Number(row.querySelector(".plat-reels").value) || 0;
      state.mgSelectedPlatforms[idx].stories = Number(row.querySelector(".plat-stories").value) || 0;
      updateMgTotalsRollup();
    }));
    updateMgTotalsRollup();
  }

  function updateMgTotalsRollup() {
    const totals = state.mgSelectedPlatforms.reduce((acc, p) => {
      acc.posts += Number(p.posts) || 0;
      acc.reels += Number(p.reels) || 0;
      acc.stories += Number(p.stories) || 0;
      return acc;
    }, { posts: 0, reels: 0, stories: 0 });
    $("#mgTotalsRollup").innerHTML = `
      <div><span class="cs-label">Posts</span><span class="cs-value">${totals.posts}</span></div>
      <div><span class="cs-label">Reels</span><span class="cs-value">${totals.reels}</span></div>
      <div><span class="cs-label">Stories</span><span class="cs-value">${totals.stories}</span></div>
      <div><span class="cs-label">Total Content</span><span class="cs-value">${totals.posts + totals.reels + totals.stories}</span></div>
    `;
  }

  function openManagementPackageModal(pkg = null) {
    state.editingPackageId = pkg ? pkg.id : null;
    $("#managementPackageModalTitle").textContent = pkg ? "Edit Management Package" : "Add Management Package";
    $("#mgPackageId").value = pkg ? pkg.id : "";
    const socialContext = state.workTab === "social";
    const currentClient = state.currentClient || {};
    $("#mgClientName").value = pkg ? (pkg.clientName || "") : (currentClient.clientName || "");
    $("#mgClientMobile").value = pkg ? (pkg.clientMobile || "") : (currentClient.mobile || "");
    $("#mgName").value = pkg ? pkg.name : "";
    $("#mgStartDate").value = pkg ? pkg.startDate : new Date().toISOString().slice(0, 10);
    $("#mgEndDate").value = pkg ? pkg.endDate : "";
    $("#mgStatus").value = pkg ? pkg.status : "Active";
    $("#mgTotalAmount").value = pkg ? pkg.totalAmount : "";
    $("#mgNotes").value = pkg ? pkg.notes : "";

    state.mgSelectedPlatforms = pkg && Array.isArray(pkg.platforms) ? pkg.platforms.map((p) => ({ ...p })) : [];
    renderPlatformChips();
    renderPlatformCounters();

    const paymentSection = $("#mgPaymentSection");
    if (pkg) {
      paymentSection.hidden = false;
      $("#mgPaymentSummary").innerHTML = paymentSummaryHtml(pkg);
      $("#mgPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(pkg, "delete-mg-payment-btn");
      $$(".delete-mg-payment-btn").forEach((btn) => btn.addEventListener("click", async () => {
        try {
          const updated = await Api.deletePackagePayment(pkg.id, btn.dataset.id);
          Object.assign(pkg, updated);
          $("#mgPaymentSummary").innerHTML = paymentSummaryHtml(pkg);
          $("#mgPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(pkg, "delete-mg-payment-btn");
          state.payments = await Api.getPayments();
        } catch (err) {
          showToast("Failed to delete: " + err.message, "error");
        }
      }));
    } else {
      paymentSection.hidden = true;
    }
    $("#mgPaymentAddForm").hidden = true;

    $("#managementPackageModalOverlay").hidden = false;
  }

  function closeManagementPackageModal() {
    $("#managementPackageModalOverlay").hidden = true;
    $("#managementPackageForm").reset();
    state.editingPackageId = null;
    state.mgSelectedPlatforms = [];
  }

  function initManagementPackageModal() {
    $("#closeManagementPackageModal").addEventListener("click", closeManagementPackageModal);
    $("#cancelManagementPackageBtn").addEventListener("click", closeManagementPackageModal);
    $("#managementPackageModalOverlay").addEventListener("click", (e) => {
      if (e.target.id === "managementPackageModalOverlay") closeManagementPackageModal();
    });

    $("#mgAddPaymentBtn").addEventListener("click", () => {
      $("#mgphDate").value = new Date().toISOString().slice(0, 10);
      $("#mgPaymentAddForm").hidden = !$("#mgPaymentAddForm").hidden;
    });
    $("#mgSavePaymentBtn").addEventListener("click", async () => {
      const amount = Number($("#mgphAmount").value);
      if (!amount || !state.editingPackageId) { showToast("Enter a valid amount", "error"); return; }
      try {
        const updated = await Api.addPackagePayment(state.editingPackageId, {
          date: $("#mgphDate").value,
          amount,
          type: $("#mgphType").value,
          note: $("#mgphNote").value.trim()
        });
        $("#mgPaymentSummary").innerHTML = paymentSummaryHtml(updated);
        $("#mgPaymentHistoryBody").innerHTML = paymentHistoryRowsHtml(updated, "delete-mg-payment-btn");
        $("#mgPaymentAddForm").hidden = true;
        $("#mgphAmount").value = "";
        $("#mgphNote").value = "";
        state.payments = await Api.getPayments();
        showToast("Payment added", "success");
      } catch (err) {
        showToast("Failed to add payment: " + err.message, "error");
      }
    });

    $("#managementPackageForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        clientName: $("#mgClientName").value,
        clientMobile: $("#mgClientMobile").value,
        type: "Management",
        name: $("#mgName").value.trim(),
        startDate: $("#mgStartDate").value,
        endDate: $("#mgEndDate").value,
        status: $("#mgStatus").value,
        totalAmount: Number($("#mgTotalAmount").value) || 0,
        notes: $("#mgNotes").value.trim(),
        platforms: state.mgSelectedPlatforms
      };
      try {
        if (state.editingPackageId) {
          await Api.updatePackage(state.editingPackageId, payload);
          showToast("Package updated", "success");
        } else {
          await Api.createPackage(payload);
          showToast("Package added", "success");
        }
        closeManagementPackageModal();
        state.payments = await Api.getPayments();
        if (socialContext || state.workTab === "social") {
          state.socialPackageId = null;
          state.socialDashboard = null;
          await renderSocialManagement();
        } else {
          await refreshClientTabData();
          await refreshClientsGridIfVisible();
        }
        await refreshManagementIfVisible();
      } catch (err) {
        showToast("Failed to save package: " + err.message, "error");
      }
    });
  }

  /* ================================================================== */
  /* Packages → Design & Reel                                           */
  /* Page 1: package list.  Page 2: package detail with 6 tabs.         */
  /* Package = what the client bought. Work = what the team produces.   */
  /* ================================================================== */
  const PK_STATUSES = ["Upcoming", "Active", "On Hold", "Completed", "Expired", "Cancelled"];
  const PK_CYCLES = ["Monthly", "Quarterly", "Half-Yearly", "Yearly", "One-time"];
  const PK_PER = { Monthly: "Month", Quarterly: "Quarter", "Half-Yearly": "6 Months", Yearly: "Year", "One-time": "" };
  const PK_DELIV_CYCLES = ["Month", "Week", "Quarter", "Year", "Total"];
  const PK_WORK_STATUSES = ["Pending", "In Progress", "Completed"];
  const PK_KINDS = {
    post: { key: "posts", label: "Post", plural: "Posts", assignLabel: "Assigned To", dateKey: "plannedDate", dateLabel: "Planned Date" },
    reel: { key: "reels", label: "Reel", plural: "Reels", assignLabel: "Assigned Editor", dateKey: "shootDate", dateLabel: "Shoot Date" },
    story: { key: "stories", label: "Story", plural: "Stories", assignLabel: "Assigned To", dateKey: null, dateLabel: "" }
  };
  const PK_ACTION_LABEL = {
    create: "Created", update: "Updated", delete: "Deleted",
    work_post: "Work added", work_put: "Work updated", work_delete: "Work removed",
    payment_added: "Payment", payment_removed: "Payment"
  };

  const PK = {
    list: [], clients: [], current: null, tab: "overview",
    filters: { q: "", client: "", status: "", type: "", manager: "", from: "", to: "" },
    editingId: null, workKind: "post", editingWorkId: null
  };

  const pkStatusClass = (s) => "pk-st-" + String(s || "").toLowerCase().replace(/\s+/g, "-");
  const pkTodayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const pkAmountLabel = (p) => {
    if (!can("payments")) return "—";
    const per = PK_PER[p.billingCycle || "Monthly"];
    return fmtMoney(p.totalAmount) + (per ? ` / ${per}` : "");
  };
  const pkOpts = (list, selected, blank) =>
    (blank !== undefined ? `<option value="">${escapeHtml(blank)}</option>` : "") +
    list.map((v) => `<option value="${escapeHtml(v)}" ${v === selected ? "selected" : ""}>${escapeHtml(v)}</option>`).join("");

  async function renderPackagesView(arg) {
    const listPage = $("#pkListPage");
    const detail = $("#pkDetailPage");
    if (!listPage || !detail) return;
    try {
      PK.list = (await Api.getPackages()).filter((p) => p.type !== "Management");
    } catch (err) {
      PK.list = [];
      showToast("Packages load na thaya: " + err.message, "error");
    }
    if (arg) {
      const pkg = PK.list.find((p) => p.id === arg);
      if (!pkg) {
        showToast("Package malyu nahi", "error");
        window.location.hash = "packages";
        return;
      }
      PK.current = pkg;
      listPage.hidden = true;
      detail.hidden = false;
      renderPkDetail();
      return;
    }
    PK.current = null;
    detail.hidden = true;
    listPage.hidden = false;
    $("#pkAddBtn").style.display = canAction("payments","create") ? "" : "none";
    if (can("clients")) {
      try { PK.clients = await Api.getClients("all"); } catch (_) { PK.clients = []; }
    }
    renderPkFilters();
    renderPkList();
  }

  /* ------------------------- Page 1: list -------------------------- */
  function pkFiltered() {
    const f = PK.filters;
    const q = f.q.trim().toLowerCase();
    return PK.list.filter((p) => {
      if (q && ![p.clientName, p.clientId, p.name, p.id].some((v) => (v || "").toLowerCase().includes(q))) return false;
      if (f.client && (p.clientId || p.clientName) !== f.client) return false;
      if (f.status && p.status !== f.status) return false;
      if (f.type && (p.billingCycle || "Monthly") !== f.type) return false;
      if (f.manager && (p.accountManager || "") !== f.manager) return false;
      if (f.from && (p.startDate || "") < f.from) return false;
      if (f.to && (p.startDate || "") > f.to) return false;
      return true;
    });
  }

  function renderPkFilters() {
    const f = PK.filters;
    const clients = new Map();
    PK.list.forEach((p) => clients.set(p.clientId || p.clientName, p.clientName));
    $("#pkFilterClient").innerHTML = `<option value="">All Clients</option>` +
      [...clients.entries()].map(([k, n]) => `<option value="${escapeHtml(k)}" ${k === f.client ? "selected" : ""}>${escapeHtml(n)}</option>`).join("");
    $("#pkStatusChips").innerHTML = ["", ...PK_STATUSES].map((st) =>
      `<button type="button" class="chip ${st === f.status ? "active" : ""}" data-pk-status="${escapeHtml(st)}">${st || "All"}</button>`).join("");
    $("#pkFilterType").innerHTML = pkOpts(PK_CYCLES, f.type, "All Types");
    const managers = [...new Set(PK.list.map((p) => p.accountManager).filter(Boolean))];
    $("#pkFilterManager").innerHTML = pkOpts(managers, f.manager, "All Managers");
    $("#pkSearch").value = f.q;
    $("#pkFilterFrom").value = f.from;
    $("#pkFilterTo").value = f.to;
  }

  // Per-type progress (Posts / Reels / Stories) + one-click "log 1 done today"
  function pkMiniBars(p) {
    const pr = p.progress || {};
    const quick = canAction("calendar","edit") && p.status !== "Cancelled";
    return `<div class="pk-mini">${["post", "reel", "story"].map((k) => {
      const kk = PK_KINDS[k];
      const c = pr[kk.key] || { total: 0, done: 0, percent: 0 };
      if (!c.total) return "";
      return `<div class="pk-mini-row">
        <span class="pk-mini-label">${kk.plural}</span>
        <div class="progress-bar"><div class="progress-fill" style="width:${c.percent}%"></div></div>
        <span class="pk-mini-count">${c.done}/${c.total}</span>
        ${quick ? `<button type="button" class="pk-log-btn" title="Log 1 ${kk.label.toLowerCase()} done today" data-pk-log="${escapeHtml(p.id)}" data-kind="${k}"><i class="fa-solid fa-plus"></i></button>` : ""}
      </div>`;
    }).join("")}</div>`;
  }

  // One click = 1 completed work item dated today.
  async function pkQuickLog(pkgId, kind) {
    const kk = PK_KINDS[kind];
    try {
      const updated = await Api.addPackageWork(pkgId, { kind, status: "Completed" });
      const i = PK.list.findIndex((x) => x.id === updated.id);
      if (i > -1) PK.list[i] = updated;
      if (PK.current && PK.current.id === updated.id) PK.current = updated;
      const c = updated.progress[kk.key];
      showToast(`${kk.label} logged for ${updated.clientName} — ${c.done}/${c.total}`, "success");
      if (PK.current) renderPkDetail(); else renderPkList();
    } catch (err) {
      showToast("Log na thayu: " + err.message, "error");
    }
  }

  function renderPkList() {
    const rows = pkFiltered();
    $("#pkEmpty").hidden = rows.length > 0;
    $("#pkTableBody").innerHTML = rows.map((p) => {
      const pr = p.progress || { percent: 0 };
      return `<tr>
        <td><b>${escapeHtml(p.clientName)}</b><div class="pk-sub">${escapeHtml(p.clientId || "")}</div></td>
        <td><b>${escapeHtml(p.name)}</b><div class="pk-sub">${escapeHtml(p.id)}</div></td>
        <td>${pkMiniBars(p)}</td>
        <td><div>${escapeHtml(fmtDate(p.startDate))}</div><div class="pk-sub">${p.endDate ? escapeHtml(fmtDate(p.endDate)) : "No end date"}</div></td>
        <td class="cell-amount">${escapeHtml(pkAmountLabel(p))}</td>
        <td><div class="pk-prog"><div class="progress-bar"><div class="progress-fill" style="width:${pr.percent}%"></div></div><span>${pr.percent}%</span></div></td>
        <td><span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span></td>
        <td><button class="btn btn-outline btn-sm" data-pk-view="${escapeHtml(p.id)}">View</button></td>
      </tr>`;
    }).join("");
  }

  /* ------------------------ Page 2: detail ------------------------- */
  function pkPkgTabs() {
    const tabs = [["overview", "Overview"], ["posts", "Posts"], ["reels", "Reels"], ["stories", "Stories"]];
    if (can("payments")) tabs.push(["finance", "Finance"]);
    if (can("activity")) tabs.push(["activity", "Activity"]);
    return tabs;
  }

  function renderPkDetail() {
    const p = PK.current;
    const tabs = pkPkgTabs();
    if (!tabs.some((t) => t[0] === PK.tab)) PK.tab = "overview";
    const editable = canAction("payments","edit");
    $("#pkDetailPage").innerHTML = `
      <a href="#packages" class="pk-back"><i class="fa-solid fa-arrow-left"></i> Design &amp; Reel Packages</a>
      <div class="view-header pk-detail-head">
        <div>
          <h1>Design &amp; Reel Package</h1>
          <p class="view-subtitle"><b>${escapeHtml(p.clientName)}</b></p>
          <div class="pk-meta">
            <span class="pk-id">${escapeHtml(p.id)}</span>
            <span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span>
            <span class="pk-sub">Package Type: ${escapeHtml(p.billingCycle || "Monthly")}</span>
          </div>
        </div>
        ${editable ? `<div class="pk-actions">
          <button class="btn btn-primary" data-pk-act="edit"><i class="fa-solid fa-pen"></i> Edit Package</button>
          <details class="pk-more"><summary class="btn btn-ghost">More <i class="fa-solid fa-chevron-down"></i></summary>
            <div class="pk-more-menu"><button type="button" data-pk-act="delete-pkg"><i class="fa-solid fa-trash"></i> Delete Package</button></div>
          </details></div>` : ""}
      </div>
      <div class="tabs pk-tabs">
        ${tabs.map(([k, l]) => `<button class="tab-btn ${k === PK.tab ? "active" : ""}" data-pk-tab="${k}">${l}</button>`).join("")}
      </div>
      <div id="pkTabBody"></div>`;
    renderPkTab();
  }

  function renderPkTab() {
    const body = $("#pkTabBody");
    if (!body) return;
    $$("#pkDetailPage [data-pk-tab]").forEach((b) => b.classList.toggle("active", b.dataset.pkTab === PK.tab));
    const p = PK.current;
    if (PK.tab === "overview") body.innerHTML = pkOverviewHtml(p);
    else if (PK.tab === "finance") body.innerHTML = pkFinanceHtml(p);
    else if (PK.tab === "activity") { body.innerHTML = `<p class="muted">Loading…</p>`; pkLoadActivity(p); }
    else body.innerHTML = pkWorkTabHtml(p, PK.tab === "posts" ? "post" : PK.tab === "reels" ? "reel" : "story");
  }

  function pkDl(rows) {
    return `<dl class="pk-dl">${rows.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${v === "" || v == null ? "—" : v}</dd></div>`).join("")}</dl>`;
  }

  function pkOverviewHtml(p) {
    const pr = p.progress || { total: 0, done: 0, pending: 0, percent: 0 };
    const info = [
      ["Package Name", escapeHtml(p.name)],
      ["Client", escapeHtml(p.clientName)],
      ["Client ID", escapeHtml(p.clientId)],
      ["Package ID", escapeHtml(p.id)],
      ["Start Date", escapeHtml(fmtDate(p.startDate))],
      ["End Date", p.endDate ? escapeHtml(fmtDate(p.endDate)) : ""],
      ["Billing Cycle", escapeHtml(p.billingCycle || "Monthly")]
    ];
    if (can("payments")) info.push(["Package Amount", escapeHtml(pkAmountLabel(p))]);
    info.push(["Status", `<span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span>`],
      ["Account Manager", escapeHtml(p.accountManager)], ["Notes", escapeHtml(p.notes)]);

    const cards = ["post", "reel", "story"].map((k) => {
      const kk = PK_KINDS[k];
      const c = (pr[kk.key]) || { total: 0, done: 0, pending: 0, percent: 0 };
      return `<div class="card pk-deliv-card">
        <span class="pk-deliv-title">${kk.plural.toUpperCase()}</span>
        <b class="pk-deliv-total">${c.total} Total</b>
        <div class="pk-deliv-line"><span>${c.done} Done</span><span>${c.pending} Pending</span></div>
        <div class="progress-bar"><div class="progress-fill" style="width:${c.percent}%"></div></div>
        <span class="pk-sub">${c.percent}% Complete</span>
        ${canAction("calendar","create") ? `<button type="button" class="btn btn-outline btn-sm pk-log-big" data-pk-act="log-done" data-kind="${k}"><i class="fa-solid fa-plus"></i> Log 1 ${kk.label} done today</button>` : ""}
      </div>`;
    }).join("");

    return `<div class="pk-grid">
        <div class="card pk-card"><h3>Package Information</h3>${pkDl(info)}</div>
        <div class="card pk-card"><h3>Progress Overview</h3>
          <div class="pk-big">${pr.percent}%</div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pr.percent}%"></div></div>
          <div class="pk-trio">
            <div><b>${pr.done}</b><span>Completed</span></div>
            <div><b>${pr.pending}</b><span>Pending</span></div>
            <div><b>${pr.total}</b><span>Total</span></div>
          </div>
        </div>
      </div>
      <h3 class="pk-sec">Deliverables Overview</h3>
      <div class="pk-deliv">${cards}</div>`;
  }

  function pkWorkTabHtml(p, kind) {
    const kk = PK_KINDS[kind];
    const c = (p.progress && p.progress[kk.key]) || { total: 0, done: 0, pending: 0 };
    const works = (p.works || []).filter((w) => w.kind === kind);
    const editable = canAction("calendar","edit");
    const cols = [`${kk.label} Name`, kk.assignLabel, "Status"];
    if (kk.dateKey) cols.push(kk.dateLabel);
    cols.push("Due Date", "Completed Date");
    if (editable) cols.push("");
    const rows = works.map((w) => `<tr>
      <td><b>${escapeHtml(w.name)}</b></td>
      <td>${escapeHtml(w.assignedTo) || "—"}</td>
      <td><span class="pk-work ${pkStatusClass(w.status)}">${escapeHtml(w.status)}</span></td>
      ${kk.dateKey ? `<td>${escapeHtml(fmtDate(w[kk.dateKey]))}</td>` : ""}
      <td>${escapeHtml(fmtDate(w.dueDate))}</td>
      <td>${escapeHtml(fmtDate(w.completedDate))}</td>
      ${editable ? `<td class="pk-row-actions">
        ${w.status !== "Completed" ? `<button class="icon-btn-sm" title="Mark completed" data-pk-act="complete-work" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-check"></i></button>` : ""}
        <button class="icon-btn-sm" title="Edit" data-pk-act="edit-work" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-pen"></i></button>
        <button class="icon-btn-sm" title="Delete" data-pk-act="delete-work" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-trash"></i></button>
      </td>` : ""}
    </tr>`).join("");
    return `<div class="card table-card">
      <div class="pk-tab-head">
        <div><h3>${kk.plural}</h3>
          <div class="pk-summary"><span>Total: <b>${c.total}</b></span><span>Completed: <b>${c.done}</b></span><span>Pending: <b>${c.pending}</b></span></div>
        </div>
        ${editable ? `<button class="btn btn-primary btn-sm" data-pk-act="add-work" data-kind="${kind}"><i class="fa-solid fa-plus"></i> Add ${kk.label}</button>` : ""}
      </div>
      <div class="table-scroll"><table class="data-table"><thead><tr>${cols.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody></table></div>
      ${works.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No ${kk.plural.toLowerCase()} added yet. Add each ${kk.label.toLowerCase()} here to track progress.</p>`}
      ${(c.total && works.length < c.total) ? `<p class="muted pk-hint">${works.length} of ${c.total} ${kk.plural.toLowerCase()} are listed in the tracker.</p>` : ""}
    </div>`;
  }

  function pkFinanceHtml(p) {
    const today = pkTodayStr();
    const overdue = p.pendingAmount > 0 && p.endDate && p.endDate < today && p.status !== "Cancelled";
    const hist = (p.paymentHistory || []).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const rows = hist.map((h) => `<tr>
      <td>${escapeHtml(fmtDate(h.date))}</td>
      <td class="cell-amount amount-paid">${escapeHtml(fmtMoney(h.amount))}</td>
      <td>${escapeHtml(h.method) || "—"}</td>
      <td>${escapeHtml(h.reference) || "—"}</td>
      <td>${escapeHtml(h.addedBy) || "—"}</td>
      <td><span class="pk-work pk-st-completed">Received</span></td>
      ${canAction("payments","delete") ? `<td class="pk-row-actions"><button class="icon-btn-sm" title="Delete" data-pk-act="delete-payment" data-id="${escapeHtml(h.id)}"><i class="fa-solid fa-trash"></i></button></td>` : ""}
    </tr>`).join("");
    return `<div class="pk-fin">
        <div class="card pk-fin-card"><span>Package Amount</span><b>${escapeHtml(pkAmountLabel(p))}</b></div>
        <div class="card pk-fin-card"><span>Paid</span><b class="pk-green">${escapeHtml(fmtMoney(p.paidAmount))}</b></div>
        <div class="card pk-fin-card"><span>Pending</span><b class="pk-red">${escapeHtml(fmtMoney(p.pendingAmount))}</b></div>
        <div class="card pk-fin-card"><span>Payment Status</span><b><span class="badge ${escapeHtml(p.paymentStatus)}">${escapeHtml(p.paymentStatus)}</span></b>
          ${overdue ? `<em class="pk-overdue"><i class="fa-solid fa-triangle-exclamation"></i> Overdue since ${escapeHtml(fmtDate(p.endDate))}</em>` : ""}</div>
      </div>
      <div class="card table-card">
        <div class="pk-tab-head"><h3>Payment Transactions</h3>
          ${canAction("payments","create") ? `<button class="btn btn-primary btn-sm" data-pk-act="add-payment"><i class="fa-solid fa-plus"></i> Add Payment</button>` : ""}
        </div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Reference</th><th>Added By</th><th>Status</th>${canAction("payments","delete") ? "<th></th>" : ""}</tr></thead>
          <tbody>${rows}</tbody></table></div>
        ${hist.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No payments recorded yet.</p>`}
      </div>`;
  }

  function pkActivityText(a) {
    let text = a.summary || "";
    if (a.user_name && text.startsWith(a.user_name + ": ")) text = text.slice(a.user_name.length + 2);
    const ch = a.details && a.details.changes;
    const extra = ch ? Object.entries(ch).map(([k, [o, n]]) =>
      `<div class="pk-sub">${escapeHtml(k)}: ${escapeHtml(o == null || o === "" ? "—" : o)} → ${escapeHtml(n == null || n === "" ? "—" : n)}</div>`).join("") : "";
    return `${escapeHtml(text)}${extra}`;
  }

  async function pkLoadActivity(p) {
    const body = $("#pkTabBody");
    try {
      const rows = await Api.getPackageActivity(p.id);
      if (PK.tab !== "activity" || !PK.current || PK.current.id !== p.id) return;
      body.innerHTML = `<div class="card table-card"><div class="pk-tab-head"><h3>Activity</h3></div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Activity</th><th>User</th><th>Date / Time</th><th>Action</th></tr></thead><tbody>
        ${rows.map((a) => `<tr><td>${pkActivityText(a)}</td><td>${escapeHtml(a.user_name || "—")}</td>
          <td>${escapeHtml(new Date(a.at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</td>
          <td>${escapeHtml(PK_ACTION_LABEL[a.action] || a.action)}</td></tr>`).join("")}
        </tbody></table></div>
        ${rows.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No activity recorded for this package yet.</p>`}</div>`;
    } catch (err) {
      body.innerHTML = `<p class="muted">Activity load na thayu: ${escapeHtml(err.message)}</p>`;
    }
  }

  function pkApply(updated) {
    const i = PK.list.findIndex((x) => x.id === updated.id);
    if (i > -1) PK.list[i] = updated;
    PK.current = updated;
    renderPkDetail();
  }

  /* ----------------------- Add / Edit package ---------------------- */
  function openPkModal(pkg = null) {
    if (pkg ? !canAction("payments","edit") : !canAction("payments","create")) { showToast("Aa action mate permission nathi.","error"); return; }
    PK.editingId = pkg ? pkg.id : null;
    $("#pkModalTitle").textContent = pkg ? "Edit Package" : "Add Package";
    $("#pkModalSaveText").textContent = pkg ? "Save Changes" : "Create Package";
    $("#pkfId").value = pkg ? pkg.id : "Auto-generated";
    const sel = $("#pkfClient");
    const clients = PK.clients.length ? PK.clients : [];
    if (pkg) {
      sel.innerHTML = `<option value="existing">${escapeHtml(pkg.clientName)}</option>`;
      sel.disabled = true;
      $("#pkfClientId").value = pkg.clientId || "";
    } else {
      sel.disabled = false;
      sel.innerHTML = `<option value="">Select client…</option>` +
        clients.map((c, i) => `<option value="${i}">${escapeHtml(c.clientName)}${c.clientId ? ` (${escapeHtml(c.clientId)})` : ""}</option>`).join("") +
        `<option value="__new__">＋ New client…</option>`;
      $("#pkfClientId").value = "";
    }
    $("#pkfNewClientName").hidden = true;
    $("#pkfNewClientMobile").hidden = true;
    $("#pkfNewName").value = ""; $("#pkfNewMobile").value = "";
    $("#pkfName").value = pkg ? pkg.name : "";
    $("#pkfCycle").innerHTML = pkOpts(PK_CYCLES, pkg ? pkg.billingCycle : "Monthly");
    $("#pkfAmount").value = pkg ? pkg.totalAmount : "";
    $("#pkfAmount").disabled = !(pkg ? canAction("payments","edit") : canAction("payments","create"));
    $("#pkfStart").value = pkg ? pkg.startDate : pkTodayStr();
    $("#pkfEnd").value = pkg ? pkg.endDate : "";
    $("#pkfManager").value = pkg ? (pkg.accountManager || "") : "";
    $("#pkfStatus").innerHTML = pkOpts(PK_STATUSES, pkg ? pkg.status : "Active");
    $("#pkfNotes").value = pkg ? pkg.notes : "";
    [["Posts", "posts"], ["Reels", "reels"], ["Stories", "stories"]].forEach(([id, key]) => {
      const d = (pkg && pkg[key]) || { total: 0, cycle: "Month" };
      $(`#pkf${id}`).value = d.total || 0;
      $(`#pkf${id}Cycle`).innerHTML = pkOpts(PK_DELIV_CYCLES, d.cycle || "Month");
    });
    $("#pkModalOverlay").hidden = false;
  }
  const closePkModal = () => { $("#pkModalOverlay").hidden = true; PK.editingId = null; };

  async function submitPkForm(e) {
    e.preventDefault();
    const editing = PK.editingId ? (PK.list.find((p) => p.id === PK.editingId) || PK.current) : null;
    const payload = {
      type: "PostReel",
      name: $("#pkfName").value.trim(),
      billingCycle: $("#pkfCycle").value,
      startDate: $("#pkfStart").value,
      endDate: $("#pkfEnd").value,
      accountManager: $("#pkfManager").value.trim(),
      status: $("#pkfStatus").value,
      notes: $("#pkfNotes").value.trim(),
      posts: { total: Number($("#pkfPosts").value) || 0, cycle: $("#pkfPostsCycle").value },
      reels: { total: Number($("#pkfReels").value) || 0, cycle: $("#pkfReelsCycle").value },
      stories: { total: Number($("#pkfStories").value) || 0, cycle: $("#pkfStoriesCycle").value }
    };
    if (canAction("payments",editing ? "edit" : "create")) payload.totalAmount = Number($("#pkfAmount").value) || 0;

    if (editing) {
      payload.clientId = editing.clientId;
      payload.clientName = editing.clientName;
      payload.clientMobile = editing.clientMobile;
    } else {
      const v = $("#pkfClient").value;
      if (v === "__new__") {
        payload.clientName = $("#pkfNewName").value.trim();
        payload.clientMobile = $("#pkfNewMobile").value.trim();
        if (!payload.clientName || !payload.clientMobile) { showToast("New client nu naam ane mobile jaruri che", "error"); return; }
      } else if (v === "") {
        showToast("Client pasand karo", "error"); return;
      } else {
        const c = PK.clients[Number(v)];
        payload.clientId = c.clientId || "";
        payload.clientName = c.clientName;
        payload.clientMobile = c.mobile || "";
      }
    }
    try {
      if (editing) {
        const updated = await Api.updatePackage(editing.id, payload);
        showToast("Package updated", "success");
        closePkModal();
        pkApply(updated);
      } else {
        await Api.createPackage(payload);
        showToast("Package created", "success");
        closePkModal();
        await renderPackagesView();
      }
      if (can("payments")) state.payments = await Api.getPayments();
    } catch (err) {
      showToast("Package save na thayu: " + err.message, "error");
    }
  }

  /* ------------------------ Work add / edit ------------------------ */
  function openPkWorkModal(kind, work = null) {
    const kk = PK_KINDS[kind];
    PK.workKind = kind;
    PK.editingWorkId = work ? work.id : null;
    $("#pkWorkTitle").textContent = `${work ? "Edit" : "Add"} ${kk.label}`;
    $("#pkwNameLabel").textContent = `${kk.label} Name *`;
    $("#pkwAssignedLabel").textContent = kk.assignLabel;
    $("#pkwName").value = work ? work.name : "";
    $("#pkwAssigned").value = work ? work.assignedTo : "";
    $("#pkwStatus").innerHTML = pkOpts(PK_WORK_STATUSES, work ? work.status : "Pending");
    $("#pkwPlannedGroup").hidden = !kk.dateKey;
    $("#pkwPlannedLabel").textContent = kk.dateLabel;
    $("#pkwPlanned").value = work && kk.dateKey ? (work[kk.dateKey] || "") : "";
    $("#pkwDue").value = work ? work.dueDate : "";
    $("#pkWorkOverlay").hidden = false;
  }
  const closePkWorkModal = () => { $("#pkWorkOverlay").hidden = true; PK.editingWorkId = null; };

  async function submitPkWork(e) {
    e.preventDefault();
    const kind = PK.workKind;
    const kk = PK_KINDS[kind];
    const payload = {
      kind,
      name: $("#pkwName").value.trim(),
      assignedTo: $("#pkwAssigned").value.trim(),
      status: $("#pkwStatus").value,
      dueDate: $("#pkwDue").value
    };
    if (kk.dateKey) payload[kk.dateKey] = $("#pkwPlanned").value;
    try {
      const updated = PK.editingWorkId
        ? await Api.updatePackageWork(PK.current.id, PK.editingWorkId, payload)
        : await Api.addPackageWork(PK.current.id, payload);
      showToast(`${kk.label} saved`, "success");
      closePkWorkModal();
      pkApply(updated);
    } catch (err) {
      showToast("Save na thayu: " + err.message, "error");
    }
  }

  /* --------------------------- Init / events ------------------------ */
  function initPackagesModule() {
    if (!$("#view-packages")) return;
    const f = PK.filters;
    const bind = (sel, key, ev = "input") => $(sel).addEventListener(ev, (e) => { f[key] = e.target.value; renderPkList(); });
    bind("#pkSearch", "q");
    bind("#pkFilterClient", "client", "change");
    $("#pkStatusChips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-pk-status]");
      if (!b) return;
      f.status = b.dataset.pkStatus;
      $$("#pkStatusChips .chip").forEach((x) => x.classList.toggle("active", x === b));
      renderPkList();
    });
    $("#pkMoreToggle").addEventListener("click", () => { $("#pkMoreFilters").hidden = !$("#pkMoreFilters").hidden; });
    bind("#pkFilterType", "type", "change");
    bind("#pkFilterManager", "manager", "change");
    bind("#pkFilterFrom", "from", "change");
    bind("#pkFilterTo", "to", "change");
    $("#pkFilterReset").addEventListener("click", () => {
      Object.keys(f).forEach((k) => { f[k] = ""; });
      renderPkFilters();
      renderPkList();
    });
    $("#pkAddBtn").addEventListener("click", () => openPkModal());
    $("#pkTableBody").addEventListener("click", (e) => {
      const lg = e.target.closest("[data-pk-log]");
      if (lg) { pkQuickLog(lg.dataset.pkLog, lg.dataset.kind); return; }
      const b = e.target.closest("[data-pk-view]");
      if (b) { PK.tab = "overview"; window.location.hash = "packages/" + b.dataset.pkView; }
    });

    // package modal
    $("#pkModalClose").addEventListener("click", closePkModal);
    $("#pkModalCancel").addEventListener("click", closePkModal);
    $("#pkForm").addEventListener("submit", submitPkForm);
    $("#pkfClient").addEventListener("change", (e) => {
      const v = e.target.value;
      const isNew = v === "__new__";
      $("#pkfNewClientName").hidden = !isNew;
      $("#pkfNewClientMobile").hidden = !isNew;
      $("#pkfClientId").value = !isNew && v !== "" && PK.clients[Number(v)] ? (PK.clients[Number(v)].clientId || "") : "";
      $("#pkfClientId").placeholder = isNew ? "Assigned automatically" : "Select a client";
    });

    // work + payment modals
    $("#pkWorkClose").addEventListener("click", closePkWorkModal);
    $("#pkWorkCancel").addEventListener("click", closePkWorkModal);
    $("#pkWorkForm").addEventListener("submit", submitPkWork);
    const closePay = () => { $("#pkPayOverlay").hidden = true; };
    $("#pkPayClose").addEventListener("click", closePay);
    $("#pkPayCancel").addEventListener("click", closePay);
    $("#pkPayForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const updated = await Api.addPackagePayment(PK.current.id, {
          date: $("#pkpDate").value,
          amount: Number($("#pkpAmount").value) || 0,
          method: $("#pkpMethod").value,
          reference: $("#pkpRef").value.trim(),
          note: $("#pkpNote").value.trim(),
          type: "Payment"
        });
        closePay();
        showToast("Payment added", "success");
        pkApply(updated);
        state.payments = await Api.getPayments();
      } catch (err) {
        showToast("Payment add na thayu: " + err.message, "error");
      }
    });

    // detail page (event delegation)
    $("#pkDetailPage").addEventListener("click", async (e) => {
      const tab = e.target.closest("[data-pk-tab]");
      if (tab) { PK.tab = tab.dataset.pkTab; renderPkTab(); return; }
      const btn = e.target.closest("[data-pk-act]");
      if (!btn || !PK.current) return;
      const p = PK.current;
      const act = btn.dataset.pkAct;
      const workOf = () => (p.works || []).find((w) => w.id === btn.dataset.id);
      if (act === "edit") openPkModal(p);
      else if (act === "log-done") pkQuickLog(p.id, btn.dataset.kind);
      else if (act === "add-work") openPkWorkModal(btn.dataset.kind);
      else if (act === "edit-work") { const w = workOf(); if (w) openPkWorkModal(w.kind, w); }
      else if (act === "complete-work") {
        try { pkApply(await Api.updatePackageWork(p.id, btn.dataset.id, { status: "Completed" })); showToast("Marked completed", "success"); }
        catch (err) { showToast("Update na thayu: " + err.message, "error"); }
      } else if (act === "delete-work") {
        const w = workOf();
        openConfirm("Delete " + (w ? PK_KINDS[w.kind].label : "item"), "Aa record delete karvo che?", async () => {
          try { pkApply(await Api.deletePackageWork(p.id, btn.dataset.id)); showToast("Deleted", "success"); }
          catch (err) { showToast("Delete na thayu: " + err.message, "error"); }
        });
      } else if (act === "add-payment") {
        $("#pkPayForm").reset();
        $("#pkpDate").value = pkTodayStr();
        $("#pkPayOverlay").hidden = false;
      } else if (act === "delete-payment") {
        openConfirm("Delete Payment", "Aa payment entry delete karvi che?", async () => {
          try {
            pkApply(await Api.deletePackagePayment(p.id, btn.dataset.id));
            state.payments = await Api.getPayments();
            showToast("Payment deleted", "success");
          } catch (err) { showToast("Delete na thayu: " + err.message, "error"); }
        });
      } else if (act === "delete-pkg") {
        openConfirm("Delete Package", "Aa package ane tena badha records delete karvu che?", async () => {
          try {
            await Api.deletePackage(p.id);
            showToast("Package deleted", "success");
            if (can("payments")) state.payments = await Api.getPayments();
            window.location.hash = "packages";
          } catch (err) { showToast("Delete na thayu: " + err.message, "error"); }
        });
      }
    });
  }


  /* ====================== Work module (migrated legacy) ====================== */
  const CP_STAGES = ["Shoot Planned", "Assigned to Editor", "Upload", "Completed"];
  const CP_STAGE_NEXT = { "Shoot Planned": "Assigned to Editor", "Assigned to Editor": "Upload", "Upload": "Completed" };
  let cpItems = [];
  let cpLoaded = false;
  let cpEditingId = null;

  function cpToday(offset = 0) { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
  function cpStageClass(stage) { return ({"Shoot Planned":"cp-stage-shoot","Assigned to Editor":"cp-stage-editor","Upload":"cp-stage-upload","Completed":"cp-stage-done"}[stage] || "cp-stage-default"); }
  function cpPriorityClass(p) { return ({Urgent:"cp-priority-urgent",High:"cp-priority-high",Normal:"cp-priority-normal",Low:"cp-priority-low"}[p] || "cp-priority-normal"); }
  function cpFiltered() {
    const q = (($("#cpSearch")?.value || "").trim().toLowerCase());
    const stage = $("#cpStageFilter")?.value || "all";
    const type = $("#cpTypeFilter")?.value || "all";
    const platform = $("#cpPlatformFilter")?.value || "all";
    const priority = $("#cpPriorityFilter")?.value || "all";
    return cpItems.filter(x => (!q || [x.id,x.clientName,x.clientMobile,x.contentTitle,x.editor,x.shootBy,x.shootCategory,x.notes].some(v => String(v||"").toLowerCase().includes(q))) && (stage === "all" || x.stage === stage) && (type === "all" || x.type === type) && (platform === "all" || x.platform === platform) && (priority === "all" || x.priority === priority));
  }
  function renderContentProductionView() {
    if (!$("#view-content-production")) return;
    if (!cpLoaded) { loadContentProduction(); return; }
    const rows = cpFiltered();
    $("#cpStatTotal").textContent = cpItems.length;
    $("#cpStatShoot").textContent = cpItems.filter(x=>x.stage === "Shoot Planned").length;
    $("#cpStatEditor").textContent = cpItems.filter(x=>x.stage === "Assigned to Editor").length;
    $("#cpStatCompleted").textContent = cpItems.filter(x=>x.stage === "Completed").length;
    $("#cpResultCount").textContent = `${rows.length} record${rows.length===1?"":"s"}`;
    const tbody = $("#cpTable tbody"), empty = $("#cpEmpty");
    empty.hidden = rows.length !== 0;
    tbody.innerHTML = rows.map(x => {
      const overdue = x.stage !== "Completed" && x.dueDate && x.dueDate < cpToday();
      const next = CP_STAGE_NEXT[x.stage];
      return `<tr>
        <td><span class="cp-id">${escapeHtml(x.id)}</span></td>
        <td><b>${escapeHtml(x.clientName || "—")}</b><br><small>${escapeHtml(x.clientMobile || "")}</small></td>
        <td><button class="link-btn cp-content-link" data-cp-action="detail" data-id="${escapeHtml(x.id)}"><b>${escapeHtml(x.contentTitle)}</b></button><br><small>${escapeHtml(x.shootCategory || "")}</small></td>
        <td>${escapeHtml(x.type)}<br><small>${escapeHtml(x.platform)}</small></td>
        <td><span class="cp-stage ${cpStageClass(x.stage)}">${escapeHtml(x.stage)}</span></td>
        <td>${fmtDate(x.shootPlannedDate)}</td>
        <td class="${overdue ? "cp-overdue" : ""}">${fmtDate(x.dueDate)}</td>
        <td>${escapeHtml(x.editor || "Unassigned")}</td>
        <td><span class="cp-priority ${cpPriorityClass(x.priority)}">${escapeHtml(x.priority || "Normal")}</span></td>
        <td><div class="cp-actions">
          ${next ? `<button class="icon-btn-sm" title="Move to ${escapeHtml(next)}" data-cp-action="next" data-id="${escapeHtml(x.id)}"><i class="fa-solid fa-arrow-right"></i></button>` : ""}
          <button class="icon-btn-sm" title="Edit" data-cp-action="edit" data-id="${escapeHtml(x.id)}"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn-sm" title="Duplicate" data-cp-action="duplicate" data-id="${escapeHtml(x.id)}"><i class="fa-regular fa-copy"></i></button>
          <button class="icon-btn-sm danger" title="Delete" data-cp-action="delete" data-id="${escapeHtml(x.id)}"><i class="fa-solid fa-trash"></i></button>
        </div></td>
      </tr>`;
    }).join("");
  }
  async function loadContentProduction() {
    try { cpItems = await Api.getContentProduction(); state.contentProduction = cpItems; cpLoaded = true; renderContentProductionView(); }
    catch (err) { showToast("Content Production load na thayu: " + err.message, "error"); }
  }
  function openCpModal(item = null) {
    cpEditingId = item?.id || null;
    $("#cpModalTitle").textContent = item ? "Edit Content Production" : "Add Content Production";
    $("#cpId").value = item?.id || "";
    $("#cpClientName").value = item?.clientName || "";
    $("#cpClientMobile").value = item?.clientMobile || "";
    $("#cpContentTitle").value = item?.contentTitle || "";
    $("#cpType").value = item?.type || "Reel";
    $("#cpPlatform").value = item?.platform || "Instagram";
    $("#cpShootCategory").value = item?.shootCategory || "Informative Reel";
    $("#cpPriority").value = item?.priority || "Normal";
    $("#cpShootDate").value = item?.shootPlannedDate || cpToday();
    $("#cpShootBy").value = item?.shootBy || "Dasev";
    $("#cpEditor").value = item?.editor || "";
    $("#cpDueDate").value = item?.dueDate || cpToday(7);
    $("#cpAspect").value = item?.aspectRatio || "9:16";
    $("#cpFinalLink").value = item?.driveLinks?.finalDeliverable || "";
    $("#cpNotes").value = item?.notes || "";
    $("#cpModalOverlay").hidden = false;
  }
  function closeCpModal() { $("#cpModalOverlay").hidden = true; cpEditingId = null; }
  function cpDetailHtml(item) {
    const revs = item.revisionHistory || [];
    const next = CP_STAGE_NEXT[item.stage];
    return `<div class="cp-detail-grid">
      <div><span class="cp-detail-label">Client</span><b>${escapeHtml(item.clientName)}</b><small>${escapeHtml(item.clientMobile || "")}</small></div>
      <div><span class="cp-detail-label">Stage</span><span class="cp-stage ${cpStageClass(item.stage)}">${escapeHtml(item.stage)}</span></div>
      <div><span class="cp-detail-label">Shoot</span><b>${fmtDate(item.shootPlannedDate)}</b><small>By ${escapeHtml(item.shootBy || "—")}</small></div>
      <div><span class="cp-detail-label">Due</span><b>${fmtDate(item.dueDate)}</b><small>${escapeHtml(item.editor || "Unassigned")}</small></div>
    </div>
    <div class="cp-detail-section"><h3>Workflow</h3><div class="cp-workflow">${CP_STAGES.map((st,i)=>`<span class="${st===item.stage?"active":""} ${CP_STAGES.indexOf(item.stage)>i?"done":""}">${i+1}. ${escapeHtml(st)}</span>`).join("<i class='fa-solid fa-chevron-right'></i>")}</div></div>
    <div class="cp-detail-section"><h3>Content Details</h3><div class="cp-detail-meta"><span><b>Type</b>${escapeHtml(item.type)}</span><span><b>Platform</b>${escapeHtml(item.platform)}</span><span><b>Category</b>${escapeHtml(item.shootCategory || "—")}</span><span><b>Priority</b>${escapeHtml(item.priority || "Normal")}</span><span><b>Aspect</b>${escapeHtml(item.aspectRatio || "—")}</span><span><b>Editor</b>${escapeHtml(item.editor || "Unassigned")}</span></div><p class="cp-detail-notes">${escapeHtml(item.notes || "No notes")}</p>${item.driveLinks?.finalDeliverable ? `<a href="${escapeHtml(item.driveLinks.finalDeliverable)}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Open Final Deliverable</a>` : ""}</div>
    <div class="cp-detail-section"><div class="cp-section-head"><h3>Revision History (${revs.length})</h3></div><div class="cp-revision-form"><input id="cpRevBy" placeholder="Requested by" value="Client"/><input id="cpRevFeedback" placeholder="Revision feedback"/><button class="btn btn-primary btn-sm" data-cp-detail="add-revision" data-id="${escapeHtml(item.id)}">Add Revision</button></div><div class="cp-revisions">${revs.length ? revs.map(r=>`<div class="cp-revision"><div><b>#${r.revisionNumber} · ${escapeHtml(r.requestedBy)}</b><small>${fmtDate(r.requestedAt)} · ${escapeHtml(r.status)}</small></div><p>${escapeHtml(r.feedback)}</p>${r.status !== "Resolved" ? `<button class="btn btn-ghost btn-sm" data-cp-detail="resolve-revision" data-id="${escapeHtml(item.id)}" data-rev="${escapeHtml(r.id)}">Resolve</button>` : ""}</div>`).join("") : `<p class="muted">No revisions recorded.</p>`}</div></div>
    <div class="modal-footer"><button class="btn btn-ghost" data-cp-detail="edit" data-id="${escapeHtml(item.id)}">Edit</button>${next ? `<button class="btn btn-primary" data-cp-detail="next" data-id="${escapeHtml(item.id)}"><i class="fa-solid fa-arrow-right"></i> ${escapeHtml(next)}</button>` : `<span class="cp-done-label"><i class="fa-solid fa-circle-check"></i> Completed</span>`}</div>`;
  }
  async function openCpDetail(id) { try { const item = await Api.getContentProductionItem(id); $("#cpDetailTitle").textContent = `${item.id} · ${item.contentTitle}`; $("#cpDetailBody").innerHTML = cpDetailHtml(item); $("#cpDetailOverlay").hidden = false; } catch(err) { showToast(err.message,"error"); } }
  function closeCpDetail() { $("#cpDetailOverlay").hidden = true; }
  function initContentProduction() {
    if (!$("#view-content-production")) return;
    $("#cpAddBtn").onclick = () => openCpModal();
    $("#cpEmptyAdd").onclick = () => openCpModal();
    $("#cpRefreshBtn").onclick = loadContentProduction;
    ["#cpSearch","#cpStageFilter","#cpTypeFilter","#cpPlatformFilter","#cpPriorityFilter"].forEach(sel => $(sel).addEventListener("input", renderContentProductionView));
    $("#cpModalClose").onclick = closeCpModal; $("#cpCancel").onclick = closeCpModal;
    $("#cpForm").addEventListener("submit", async e => { e.preventDefault(); const payload={clientName:$("#cpClientName").value.trim(),clientMobile:$("#cpClientMobile").value.trim(),contentTitle:$("#cpContentTitle").value.trim(),type:$("#cpType").value,platform:$("#cpPlatform").value,shootCategory:$("#cpShootCategory").value,priority:$("#cpPriority").value,shootPlannedDate:$("#cpShootDate").value,shootBy:$("#cpShootBy").value.trim(),editor:$("#cpEditor").value.trim(),dueDate:$("#cpDueDate").value,aspectRatio:$("#cpAspect").value,finalDeliverableLink:$("#cpFinalLink").value.trim(),notes:$("#cpNotes").value.trim()}; try { if(cpEditingId){ await Api.updateContentProduction(cpEditingId,payload); showToast("Content updated","success"); } else { await Api.createContentProduction(payload); showToast("Content added to Shoot Planned","success"); } closeCpModal(); await loadContentProduction(); } catch(err){ showToast(err.message,"error"); } });
    $("#cpTable").addEventListener("click", async e => { const b=e.target.closest("[data-cp-action]"); if(!b)return; const id=b.dataset.id, action=b.dataset.cpAction; try { if(action==="detail") return openCpDetail(id); const item=cpItems.find(x=>x.id===id); if(!item)return; if(action==="edit") return openCpModal(item); if(action==="duplicate"){ await Api.duplicateContentProduction(id); showToast("Content duplicated","success"); await loadContentProduction(); } else if(action==="delete"){ openConfirm("Delete Content", `Delete ${item.contentTitle}?`, async()=>{ try{await Api.deleteContentProduction(id); showToast("Content deleted","success"); await loadContentProduction();}catch(err){showToast(err.message,"error");} }); } else if(action==="next"){ const next=CP_STAGE_NEXT[item.stage]; if(!next)return; const meta=next==="Assigned to Editor"?{editor:item.editor||prompt("Editor name:")||"Unassigned"}:next==="Upload"?{uploadedBy:state.me?.name}: {completedBy:state.me?.name}; await Api.updateContentProductionStage(id,next,meta); showToast(`Moved to ${next}`,"success"); await loadContentProduction(); } } catch(err){ showToast(err.message,"error"); } });
    $("#cpDetailClose").onclick=closeCpDetail;
    $("#cpDetailBody").addEventListener("click", async e => { const b=e.target.closest("[data-cp-detail]"); if(!b)return; const id=b.dataset.id; const action=b.dataset.cpDetail; try { if(action==="edit"){ const item=await Api.getContentProductionItem(id); closeCpDetail(); openCpModal(item); } else if(action==="next"){ const item=await Api.getContentProductionItem(id); const next=CP_STAGE_NEXT[item.stage]; if(next){ await Api.updateContentProductionStage(id,next,next==="Upload"?{uploadedBy:state.me?.name}:next==="Completed"?{completedBy:state.me?.name}:{editor:item.editor||"Unassigned"}); showToast(`Moved to ${next}`,"success"); await openCpDetail(id); await loadContentProduction(); } } else if(action==="add-revision"){ const by=$("#cpRevBy").value.trim()||"Client", feedback=$("#cpRevFeedback").value.trim(); if(!feedback)return showToast("Revision feedback lakho","error"); await Api.addProductionRevision(id,{requestedBy:by,feedback}); showToast("Revision recorded","success"); await openCpDetail(id); await loadContentProduction(); } else if(action==="resolve-revision"){ await Api.updateProductionRevision(id,b.dataset.rev,{status:"Resolved"}); showToast("Revision resolved","success"); await openCpDetail(id); } } catch(err){showToast(err.message,"error");} });
  }


  const WORK_TAB_LABELS = {production:"Content Production", social:"Social Media", shoots:"Shoots", designs:"Design Projects", festival:"64 Festival Posts"};
  const escW = (v) => escapeHtml(v == null ? "" : String(v));
  const workToday = () => new Date().toISOString().slice(0,10);

  function smFmt(n){ return `₹${Number(n||0).toLocaleString("en-IN")}`; }
  function smPct(done,total){return total?Math.min(100,Math.round(done/total*100)):0;}
  function smProgress(label,done,total,cls="teal"){return `<div class="sm-progress-row"><div><span>${escW(label)}</span><b>${done} / ${total}</b></div><div class="sm-progress"><i class="${cls}" style="width:${smPct(done,total)}%"></i></div></div>`;}
  function smStatusClass(s){return String(s||"").toLowerCase().replace(/[^a-z]+/g,"-");}
  async function loadSocialPackages(){ state.socialPackages=await Api.getSMPackages(state.socialMonth); }
  async function openSocialPackage(id){ state.socialPackageId=id; state.socialTab="overview"; state.socialDashboard=await Api.getSMDashboard(id,state.socialMonth); renderSocialManagement(); }
  async function renderSocialManagement(){
    const box=$("#workList"); if(!box)return;
    const view=$("#view-work"); view?.classList.add("social-mode");
    const head=view?.querySelector(".view-header, .page-head");
    if(head){ head.querySelector("h1").textContent="Social Media Management"; head.querySelector("p").textContent="Client-wise package tracking, content, publishing, ads & performance"; }
    const addBtn=$("#workAddBtn"); if(addBtn){ addBtn.innerHTML='<i class="fa-solid fa-plus"></i> Add Package'; addBtn.onclick=()=>openManagementPackageModal(null); }
    $("#workTabs")?.classList.add("social-hidden");
    try{ if(!state.socialPackageId){ await loadSocialPackages(); renderSocialPackageList(); } else { if(!state.socialDashboard) state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth); renderSocialPackageDashboard(); } }catch(e){box.innerHTML=`<div class="work-empty">${escW(e.message)}</div>`;}
  }
  function smPackageSidebar(list){
    return `<aside class="sm-client-sidebar"><div class="sm-client-sidebar-head"><div><h3>Clients & Packages</h3><p>${list.length} management packages</p></div><button class="sm-icon-btn" id="smRefreshPackages" title="Refresh"><i class="fa-solid fa-rotate"></i></button></div><div class="sm-client-search"><i class="fa-solid fa-magnifying-glass"></i><input id="smClientSearch" placeholder="Search client..."></div><div class="sm-client-filters"><button class="active" data-sm-filter="all">All (${list.length})</button><button data-sm-filter="active">Active (${list.filter(x=>x.status==="Active").length})</button><button data-sm-filter="paused">Paused (${list.filter(x=>x.status!=="Active").length})</button></div><div class="sm-client-list">${list.map(p=>{const s=p.stats||{};return `<button class="sm-client-item ${state.socialPackageId===p.id?'selected':''}" data-sm-package="${escW(p.id)}"><div class="sm-avatar">${escW((p.clientName||"C").slice(0,1).toUpperCase())}</div><div class="sm-client-item-main"><strong>${escW(p.clientName)}</strong><small>${escW(p.name)}</small><div class="sm-client-mini"><span>${s.reels?.published||0} Reels</span><span>${s.posts?.published||0} Posts</span><span>${s.stories?.published||0} Stories</span></div></div><span class="sm-pill ${smStatusClass(p.status)}">${escW(p.status)}</span></button>`}).join("") || `<div class="sm-empty">No management packages found.<br><button class="btn btn-primary btn-sm" id="smCreateFirst">+ Create Management Package</button></div>`}</div></aside>`;
  }
  function bindSocialPackageList(){
    $$('[data-sm-package]').forEach(b=>b.addEventListener('click',()=>openSocialPackage(b.dataset.smPackage)));
    $("#smRefreshPackages")?.addEventListener("click",()=>renderSocialManagement());
    $("#smCreateFirst")?.addEventListener("click",()=>openManagementPackageModal(null));
    $("#smClientSearch")?.addEventListener("input",e=>{const q=e.target.value.toLowerCase();$$('.sm-client-item').forEach(b=>b.style.display=b.textContent.toLowerCase().includes(q)?'flex':'none');});
    $$('[data-sm-filter]').forEach(b=>b.addEventListener('click',()=>{ $$('[data-sm-filter]').forEach(x=>x.classList.remove('active')); b.classList.add('active'); const f=b.dataset.smFilter; $$('.sm-client-item').forEach(x=>{const status=x.querySelector('.sm-pill')?.textContent?.toLowerCase()||''; x.style.display=(f==='all'||(f==='active'&&status==='active')||(f==='paused'&&status!=='active'))?'flex':'none';}); }));
  }
  function renderSocialPackageList(){
    const box=$("#workList"); if(!box)return;
    const list=state.socialPackages||[]; const active=list.filter(x=>x.status==="Active").length; const reels=list.reduce((n,x)=>n+(x.stats?.reels?.published||0),0),posts=list.reduce((n,x)=>n+(x.stats?.posts?.published||0),0),stories=list.reduce((n,x)=>n+(x.stats?.stories?.published||0),0),boosts=list.reduce((n,x)=>n+(x.stats?.boosted||0),0),spend=list.reduce((n,x)=>n+(x.stats?.adSpend||0),0);
    ($("#workLegacySummary") || $("#workSummary")).innerHTML=`<div class="work-summary-card smc"><div class="lbl">Active Clients</div><div class="num">${active}</div><div class="work-sub">${list.length} management packages</div></div><div class="work-summary-card smc"><div class="lbl">Total Reels</div><div class="num">${reels}</div><div class="work-sub">Published this month</div></div><div class="work-summary-card smc"><div class="lbl">Total Posts</div><div class="num">${posts}</div><div class="work-sub">Published this month</div></div><div class="work-summary-card smc"><div class="lbl">Total Stories</div><div class="num">${stories}</div><div class="work-sub">Published this month</div></div><div class="work-summary-card smc"><div class="lbl">Boosts & Ad Spend</div><div class="num">${boosts}</div><div class="work-sub">${smFmt(spend)} spent</div></div>`;
    if ($("#workStageFilter")) $("#workStageFilter").innerHTML=`<option value="all">All Status</option><option value="Active">Active</option><option value="Paused">Paused</option>`;
    if ($("#workSearch")) $("#workSearch").placeholder="Search client, package, content...";
    box.innerHTML=`<div class="sm-package-toolbar"><div><h2>Clients & Packages</h2><p>Select a management package to open complete monthly tracking.</p></div><div class="sm-month"><label>Month</label><input id="smMonthPicker" type="month" value="${state.socialMonth}"></div></div><div class="sm-empty-workspace"><div class="sm-list-only">${smPackageSidebar(list)}</div><div class="sm-no-selection"><div class="sm-no-selection-icon"><i class="fa-solid fa-share-nodes"></i></div><h2>Select a Client Package</h2><p>Choose a management package from the left to track reels, posts, stories, shoots, ads and performance.</p></div></div>`;
    $("#smMonthPicker")?.addEventListener("change",async e=>{state.socialMonth=e.target.value;state.socialPackageId=null;state.socialDashboard=null;await renderSocialManagement();});
    bindSocialPackageList();
  }

  function renderSocialPackageDashboard(){
    const d=state.socialDashboard||{},p=d.package||{},c=d.cycle||{},s=d.stats||{},tab=state.socialTab; const items=c.contentItems||[], ads=c.adCampaigns||[];
    ($("#workLegacySummary") || $("#workSummary")).innerHTML=`<div class="work-summary-card"><div class="lbl">Total Reels</div><div class="num">${s.reels?.created||0} / ${s.reels?.total||0}</div><div class="work-sub">${s.reels?.published||0} published</div></div><div class="work-summary-card"><div class="lbl">Total Posts</div><div class="num">${s.posts?.created||0} / ${s.posts?.total||0}</div><div class="work-sub">${s.posts?.published||0} published</div></div><div class="work-summary-card"><div class="lbl">Total Stories</div><div class="num">${s.stories?.created||0} / ${s.stories?.total||0}</div><div class="work-sub">${s.stories?.published||0} published</div></div><div class="work-summary-card"><div class="lbl">Total Boosts</div><div class="num">${s.boosted||0}</div><div class="work-sub">${smFmt(s.adSpend||0)} spent</div></div>`;
    $("#workSearch").placeholder="Search content, campaign…"; $("#workStageFilter").innerHTML=`<option value="all">All Status</option><option>Planned</option><option>Editing</option><option>Approval</option><option>Scheduled</option><option>Published</option><option>Boosted</option>`;
    const perf=c.performance||{};
    const list=state.socialPackages||[];
    $("#workList").innerHTML=`<div class="sm-workspace"><div class="sm-workspace-sidebar">${smPackageSidebar(list)}</div><main class="sm-workspace-main"><div class="sm-detail-head"><button class="btn btn-ghost" id="smBack">← All Packages</button><div class="sm-client-title"><div class="sm-avatar big">${escW((p.clientName||"C").slice(0,1).toUpperCase())}</div><div><h2>${escW(p.clientName)}</h2><p>${escW(p.name)} · ${escW(c.month)}</p><div class="sm-platforms">${(p.platforms||[]).map(x=>`<span>${escW(x.name)}</span>`).join("")}</div></div></div><div class="sm-head-actions"><button class="btn btn-ghost" id="smPrevMonth">← Month</button><button class="btn btn-primary" data-sm-action="add-content">+ Add Content</button></div></div><div class="sm-tabs">${[["overview","Overview"],["reels","Reels"],["posts","Posts"],["stories","Stories"],["shoots","Shoots"],["ads","Ads & Boosts"],["performance","Performance"],["history","Monthly History"],["activity","Activity"]].map(x=>`<button class="sm-tab ${tab===x[0]?'active':''}" data-sm-tab="${x[0]}">${x[1]}</button>`).join("")}</div>${smTabHtml(tab,d,items,ads,perf)}</main></div>`;
    $("#smBack").onclick=()=>{state.socialPackageId=null;state.socialDashboard=null;renderSocialManagement();};
    $("#smPrevMonth").onclick=()=>{state.socialMonth=prevMonth(state.socialMonth);state.socialDashboard=null;renderSocialManagement();};
    $$("[data-sm-tab]").forEach(b=>b.onclick=()=>{state.socialTab=b.dataset.smTab;renderSocialPackageDashboard();});
    bindSocialPackageList();
    $$("[data-sm-action]").forEach(b=>b.onclick=()=>smAction(b.dataset.smAction,b.dataset.id));
    $$("[data-sm-content-id]").forEach(b=>b.onclick=()=>smContentAction(b.dataset.smAction,b.dataset.smContentId));
    $$("[data-sm-ad-id]").forEach(b=>b.onclick=()=>smAdAction(b.dataset.smAction,b.dataset.smAdId));
    $("#smAddAd")?.addEventListener("click",()=>smOpenAdForm()); $("#smSavePerf")?.addEventListener("click",smSavePerformance); $("#smAddCycle")?.addEventListener("click",smAddCycle);
  }
  function prevMonth(k){const [y,m]=k.split("-").map(Number);const d=new Date(y,m-2,1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;}
  function smContentRows(items,kind){const arr=items.filter(x=>!kind||x.contentType.toLowerCase()===kind);return arr.length?`<div class="sm-table-wrap"><table class="sm-table"><thead><tr><th>Content</th><th>Platform</th><th>Status</th><th>Schedule</th><th>Assigned</th><th>Boost</th><th></th></tr></thead><tbody>${arr.map(x=>`<tr><td><b>${escW(x.title)}</b><small>${escW(x.contentType)}</small></td><td>${escW(x.platform)}</td><td><span class="sm-pill ${smStatusClass(x.status)}">${escW(x.status)}</span></td><td>${escW(x.scheduledDate||"—")} ${escW(x.scheduledTime||"")}</td><td>${escW(x.assignedTo||x.editor||"—")}</td><td>${x.boosted?smFmt(x.boostSpend):"—"}</td><td><button class="btn btn-ghost btn-sm" data-sm-action="edit-content" data-sm-content-id="${escW(x.id)}">Edit</button><button class="btn btn-ghost btn-sm" data-sm-action="delete-content" data-sm-content-id="${escW(x.id)}">Delete</button></td></tr>`).join("")}</tbody></table></div>`:`<div class="sm-empty">No ${kind||"content"} yet.</div>`;}
  function smTabHtml(tab,d,items,ads,perf){const s=d.stats||{},c=d.cycle||{}; if(tab==="overview")return `<div class="sm-overview-grid"><div class="sm-main-card"><div class="sm-card-title"><h3>This Month Progress</h3><span>${escW(c.month)}</span></div>${smProgress("Reels",s.reels?.published||0,s.reels?.total||0,"pink")}${smProgress("Posts",s.posts?.published||0,s.posts?.total||0,"blue")}${smProgress("Stories",s.stories?.published||0,s.stories?.total||0,"purple")}${smProgress("Shoots",s.shoots?.done||0,s.shoots?.total||0,"orange")}<div class="sm-stat-row"><div><b>${items.filter(x=>x.status==="Published").length}</b><span>Published</span></div><div><b>${items.filter(x=>x.status==="Scheduled").length}</b><span>Scheduled</span></div><div><b>${items.filter(x=>x.status==="Approval").length}</b><span>Approval</span></div><div><b>${items.filter(x=>["Planned","Editing"].includes(x.status)).length}</b><span>In Progress</span></div><div><b>${s.boosted||0}</b><span>Boosted</span></div></div></div><div class="sm-side-card"><h3>Ad Budget & Spend</h3><div class="sm-budget"><div class="sm-ring"><b>${smFmt(s.adSpend||0)}</b><span>Spent</span></div><div><p>Planned Budget <b>${smFmt(c.clientAdBudget)}</b></p><p>Actual Spend <b>${smFmt(s.adSpend)}</b></p><p>Remaining <b>${smFmt(s.remainingAdBudget)}</b></p><p>Agency Ad Fee <b>${smFmt(c.agencyAdFee)}</b></p></div></div></div><div class="sm-main-card"><div class="sm-card-title"><h3>Recent Reels</h3><button class="btn btn-ghost btn-sm" data-sm-tab="reels">View All</button></div>${smContentRows(items,"reel")}</div><div class="sm-main-card"><div class="sm-card-title"><h3>Recent Posts</h3><button class="btn btn-ghost btn-sm" data-sm-tab="posts">View All</button></div>${smContentRows(items,"post")}</div></div>`; if(["reels","posts","stories"].includes(tab))return `<div class="sm-section-card"><div class="sm-card-title"><h3>${tab[0].toUpperCase()+tab.slice(1)} Tracking</h3><button class="btn btn-primary btn-sm" data-sm-action="add-content">+ Add ${tab.slice(0,-1)}</button></div>${smContentRows(items,tab.slice(0,-1))}</div>`; if(tab==="shoots")return `<div class="sm-section-card"><div class="sm-card-title"><h3>Shoot Tracking</h3><button class="btn btn-primary btn-sm" data-sm-action="add-shoot">+ Add Shoot</button></div><div class="sm-stat-row"><div><b>${s.shoots?.done||0}</b><span>Completed</span></div><div><b>${s.shoots?.total||0}</b><span>Target</span></div></div><p class="muted">Shoot tracking is linked to this monthly package cycle. Use Content Production to create and complete individual shoot records.</p></div>`; if(tab==="ads")return `<div class="sm-section-card"><div class="sm-card-title"><h3>Ads & Boosts</h3><button class="btn btn-primary btn-sm" id="smAddAd">+ Add Campaign</button></div><div class="sm-ad-summary"><div><b>${ads.length}</b><span>Campaigns</span></div><div><b>${smFmt(s.adSpend)}</b><span>Actual Spend</span></div><div><b>${smFmt(c.clientAdBudget)}</b><span>Client Budget</span></div><div><b>${smFmt(s.remainingAdBudget)}</b><span>Remaining</span></div></div><div class="sm-table-wrap"><table class="sm-table"><thead><tr><th>Campaign</th><th>Platform</th><th>Objective</th><th>Budget</th><th>Spend</th><th>Results</th><th>Status</th><th></th></tr></thead><tbody>${ads.map(a=>`<tr><td><b>${escW(a.campaign)}</b><small>${escW(a.startDate||"")} → ${escW(a.endDate||"")}</small></td><td>${escW(a.platform)}</td><td>${escW(a.objective)}</td><td>${smFmt(a.plannedBudget)}</td><td>${smFmt(a.actualSpend)}</td><td>${Number(a.leads)||0} leads · ${Number(a.messages)||0} msg</td><td><span class="sm-pill ${smStatusClass(a.status)}">${escW(a.status)}</span></td><td><button class="btn btn-ghost btn-sm" data-sm-ad-id="${escW(a.id)}" data-sm-action="delete-ad">Delete</button></td></tr>`).join("")||`<tr><td colspan="8">No campaigns yet.</td></tr>`}</tbody></table></div></div>`; if(tab==="performance")return `<div class="sm-performance-grid">${[["Reach","reach"],["Impressions","impressions"],["Messages","messages"],["Leads","leads"],["Profile Visits","profileVisits"],["Engagements","engagements"]].map(x=>`<label><span>${x[0]}</span><input type="number" id="perf_${x[1]}" value="${Number(perf[x[1]])||0}"></label>`).join("")}<button class="btn btn-primary" id="smSavePerf">Save Performance</button><div class="sm-performance-results"><div><b>${Number(perf.reach)||0}</b><span>Reach</span></div><div><b>${Number(perf.impressions)||0}</b><span>Impressions</span></div><div><b>${Number(perf.messages)||0}</b><span>Messages</span></div><div><b>${Number(perf.leads)||0}</b><span>Leads</span></div><div><b>${smFmt((Number(perf.leads)||0)?Number(s.adSpend||0)/(Number(perf.leads)||1):0)}</b><span>Cost / Lead</span></div><div><b>${Number(perf.engagements)||0}</b><span>Engagements</span></div></div></div>`; if(tab==="history")return `<div class="sm-section-card"><div class="sm-card-title"><h3>Monthly History</h3><button class="btn btn-primary btn-sm" id="smAddCycle">+ Add Month</button></div><div class="sm-table-wrap"><table class="sm-table"><thead><tr><th>Month</th><th>Stage</th><th>Reels</th><th>Posts</th><th>Stories</th><th>Ad Spend</th></tr></thead><tbody>${(d.history||[]).map(h=>`<tr><td><b>${escW(h.month)}</b></td><td>${escW(h.stage)}</td><td>${h.stats?.reels?.published||0} / ${h.stats?.reels?.total||0}</td><td>${h.stats?.posts?.published||0} / ${h.stats?.posts?.total||0}</td><td>${h.stats?.stories?.published||0} / ${h.stats?.stories?.total||0}</td><td>${smFmt(h.stats?.adSpend||0)}</td></tr>`).join("")}</tbody></table></div></div>`; return `<div class="sm-section-card"><div class="sm-card-title"><h3>Activity</h3></div>${(c.activity||[]).map(a=>`<div class="sm-activity"><b>${escW(a.action)}</b><span>${escW(a.summary)}</span><small>${new Date(a.at).toLocaleString("en-IN")}</small></div>`).join("")||`<div class="sm-empty">No activity yet.</div>`}</div>`;}
  async function smAction(action,id){try{if(action==="add-content"){smOpenContentForm();return;}if(action==="add-shoot"){smOpenContentForm("Shoot");return;}}catch(e){showToast(e.message,"error");}}
  function smOpenContentForm(kind){const c=state.socialDashboard?.cycle||{}; const type=kind&&["Post","Reel","Story"].includes(kind)?kind:"Reel"; const title=prompt(`${type} title`);if(!title)return;const date=prompt("Scheduled date (YYYY-MM-DD)",new Date().toISOString().slice(0,10));if(!date)return; const status=prompt("Status: Planned / Editing / Approval / Scheduled / Published / Boosted","Planned")||"Planned"; Api.addSMContent(c.id,{title,contentType:type,platform:"Instagram",scheduledDate:date,status}).then(async()=>{state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();showToast(`${type} added`,`success`);}).catch(e=>showToast(e.message,"error"));}
  async function smContentAction(action,id){try{if(action==="delete-content"){openConfirm("Delete Content","Aa social content delete karvu che?",async()=>{await Api.deleteSMContent(id);state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();});}else if(action==="edit-content"){const x=(state.socialDashboard?.cycle?.contentItems||[]).find(x=>x.id===id);if(!x)return;const status=prompt("Status",x.status)||x.status;await Api.updateSMContent(id,{status});state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();}}catch(e){showToast(e.message,"error");}}
  async function smAdAction(action,id){if(action==="delete-ad"){openConfirm("Delete Campaign","Aa ad campaign delete karvi che?",async()=>{await Api.deleteSMAd(id);state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();});}}
  async function smOpenAdForm(){const c=state.socialDashboard?.cycle;if(!c)return;const campaign=prompt("Campaign name");if(!campaign)return;const platform=prompt("Platform","Instagram")||"Instagram";const objective=prompt("Objective","Engagement")||"Engagement";const budget=Number(prompt("Planned budget", "5000"))||0;const spend=Number(prompt("Actual spend", "0"))||0;await Api.addSMAd(c.id,{campaign,platform,objective,plannedBudget:budget,actualSpend:spend,status:"Running"});state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();showToast("Campaign added","success");}
  async function smSavePerformance(){const c=state.socialDashboard?.cycle;if(!c)return;const d={};["reach","impressions","messages","leads","profileVisits","engagements"].forEach(k=>d[k]=Number($("#perf_"+k)?.value)||0);await Api.updateSMPerformance(c.id,d);state.socialDashboard=await Api.getSMDashboard(state.socialPackageId,state.socialMonth);renderSocialPackageDashboard();showToast("Performance updated","success");}
  async function smAddCycle(){const d=prompt("Month (YYYY-MM)");if(!d)return;const p=state.socialDashboard?.package||{};try{await Api.createSMCycle(p.id,{monthKey:d,targets:p.platforms?.reduce((a,x)=>({posts:a.posts+Number(x.posts)||0,reels:a.reels+Number(x.reels)||0,stories:a.stories+Number(x.stories)||0,shoots:0}),{posts:0,reels:0,stories:0,shoots:0})||{posts:0,reels:0,stories:0,shoots:0},clientAdBudget:0,agencyAdFee:0});state.socialMonth=d;state.socialDashboard=await Api.getSMDashboard(p.id,d);renderSocialPackageDashboard();showToast("Monthly cycle created","success");}catch(e){showToast(e.message,"error");}}

  const WE_ENGINE_TABS = new Set(["all", "package", "single", "internal", "mine", "workload", "kanban", "reports"]);
  const WE_LEGACY_TABS = new Set(["production", "social", "shoots", "designs", "festival"]);

  async function renderWorkView(arg = "") {
    if (!can("work")) return;
    if (/^(WRK|PKW|INT)-/i.test(arg)) {
      $("#workHubPage").hidden = true;
      $("#workDetailPage").hidden = false;
      await renderWorkDetailPage(arg);
      return;
    }
    $("#workDetailPage").hidden = true;
    $("#workHubPage").hidden = false;

    const chosen = arg && arg !== "dashboard" ? arg : "all";
    state.workTab = chosen === "kanban" ? "all" : chosen;
    if (chosen === "kanban") WE.layout = "kanban";

    const isLegacy = WE_LEGACY_TABS.has(state.workTab);
    const hideHubTabs = isLegacy || ["single", "package", "internal"].includes(state.workTab);
    $("#workTabs").hidden = hideHubTabs;
    $$(".work-tab").forEach((b) => b.classList.toggle("active", b.dataset.worktab === state.workTab));

    const isPkgTab = state.workTab === "package";
    const canCreatePkg = canAction("payments", "create") || canAction("work", "create");
    $("#workEngineContainer").hidden = isLegacy;
    $("#workLegacyContainer").hidden = !isLegacy;
    $("#workAddSingleBtn").hidden = isLegacy || (isPkgTab ? !canCreatePkg : !canAction("work", "create"));
    if ($("#workPkgAddSmBtn")) $("#workPkgAddSmBtn").hidden = true;
    if ($("#workPkgAddPostBtn")) $("#workPkgAddPostBtn").hidden = true;
    $("#workAddBtn").hidden = !isLegacy;

    if (!isLegacy) {
      $("#workViewTitle").textContent = ({
        all: "All Work", package: "Packages",
        single: "Single / One-Time Work", internal: "Internal / Agency Work",
        mine: "My Work", workload: "Team Workload", reports: "Work Reports"
      })[state.workTab] || "All Work";
      $("#workViewSubtitle").textContent = ({
        all: "Manage all work items across every category and workflow stage.",
        package: "Packages Dashboard · Post Packages · Social Media Handling.",
        single: "One-time client posts, reels, banners, logos, and edits.",
        internal: "Internal agency branding, website, portfolio, and SOP projects.",
        mine: "Tasks and work items assigned directly to you.",
        workload: "Active workload and deadlines across your team.",
        reports: "Work volume, completion, and overdue analytics."
      })[state.workTab] || "Package Work · Single Work · Internal Work";
      if (isPkgTab) syncPkgHeaderAction();
      else if ($("#workAddSingleBtn")) {
        $("#workAddSingleBtn").innerHTML = `<i class="fa-solid fa-plus"></i> ${state.workTab === "internal" ? "Add Internal Work" : "Add Work"}`;
      }
      await renderWorkEngineView(state.workTab);
      return;
    }

    const view = $("#view-work");
    view?.classList.toggle("social-mode", state.workTab === "social");
    if (state.workTab !== "social") {
      $("#workViewTitle").textContent = "Work";
      $("#workViewSubtitle").textContent = "Content Production · Social Media · Shoots · Designs · Festival Orders";
      $("#workTabs")?.classList.remove("social-hidden");
      const addBtn = $("#workAddBtn");
      if (addBtn) addBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Add Work';
    }
    festPrepareToolbar();
    try {
      if (state.workTab === "social") { await renderSocialManagement(); return; }
      state.workSummary = await Api.getWorkSummary();
      renderWorkSummary();
      await loadWorkRows();
    } catch (e) { showToast("Work load na thayu: " + e.message, "error"); }
  }
  function renderWorkSummary() {
    if (state.workTab === "festival") return;
    const target = $("#workLegacySummary") || $("#workSummary");
    if (!target) return;
    const s = state.workSummary || {};
    const cards = [
      ["Content Production", s.production?.active || 0, `${s.production?.completed || 0} completed`],
      ["Shoots", s.shoots?.planned || 0, `${s.shoots?.completed || 0} completed`],
      ["Social Media", s.social?.pending || 0, `${s.social?.published || 0} published`],
      ["Festival Orders", s.festival?.pending || 0, `${s.festival?.completed || 0} completed`]
    ];
    target.innerHTML = cards.map((x) => `<div class="work-summary-card"><div class="lbl">${escW(x[0])}</div><div class="num">${x[1]}</div><div class="work-sub">${escW(x[2])}</div></div>`).join("");
  }
  async function loadWorkRows(){
    const q=encodeURIComponent($("#workSearch")?.value||"");
    if(state.workTab==="production") state.workRows=await Api.getProduction(`search=${q}&stage=${encodeURIComponent($("#workStageFilter")?.value||"all")}`);
    else if(state.workTab==="social") { await renderSocialManagement(); return; }
    else if(state.workTab==="shoots") state.workRows=await Api.getShoots();
    else if(state.workTab==="designs") state.workRows=await Api.getDesigns();
    else state.workRows=await Api.getFestivalOrders();
    renderWorkRows();
  }
  function workBtn(action,id,label,icon="fa-pen"){
    const permission = ({edit:["work","edit"],delete:["work","delete"],duplicate:["work","create"],stage:["work","edit"],revision:["work","create"],makecontent:["work","create"],cycleNext:["work","edit"],cyclePost:["work","create"],cycleReel:["work","create"]})[action];
    if (permission && !canAction(permission[0],permission[1])) return "";
    return `<button class="btn btn-ghost btn-sm" data-work-action="${action}" data-id="${escW(id)}"><i class="fa-solid ${icon}"></i>${label}</button>`;
  }
  function renderWorkRows(){
    const rows=state.workRows||[], box=$("#workList"); if(!box)return;
    if(state.workTab==="festival"){ renderFestivalBoard(rows); return; }
    if(!rows.length){box.innerHTML='<div class="work-empty"><i class="fa-regular fa-folder-open"></i><br>No work records found.</div>';return;}
    if(state.workTab==="production") box.innerHTML=`<div style="overflow:auto"><table class="work-table"><thead><tr><th>Content</th><th>Client</th><th>Stage</th><th>Editor</th><th>Due</th><th>Priority</th><th>Actions</th></tr></thead><tbody>${rows.map(x=>`<tr><td><div class="work-title">${escW(x.contentTitle)}</div><div class="work-sub">${escW(x.type)} · ${escW(x.platform)}</div></td><td>${escW(x.clientName)}<div class="work-sub">${escW(x.clientMobile)}</div></td><td><span class="work-badge">${escW(x.stage)}</span></td><td>${escW(x.editor||"Unassigned")}</td><td>${escW(x.dueDate||"—")}</td><td>${escW(x.priority||"Medium")}</td><td class="work-actions">${workBtn("edit",x.id,"Edit")} ${workBtn("stage",x.id,"Next","fa-forward")} ${workBtn("revision",x.id,"Revision","fa-message")} ${workBtn("duplicate",x.id,"Copy","fa-copy")} ${workBtn("delete",x.id,"Delete","fa-trash")}</td></tr>`).join("")}</tbody></table></div>`;
    else if(state.workTab==="social") box.innerHTML=`<div style="overflow:auto"><table class="work-table"><thead><tr><th>Post</th><th>Client</th><th>Platform</th><th>Schedule</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(x=>`<tr><td><div class="work-title">${escW(x.title)}</div><div class="work-sub">${escW(x.contentType)}</div></td><td>${escW(x.clientName)}</td><td>${escW(x.platform)}</td><td>${escW(x.scheduledDate||"—")} ${escW(x.scheduledTime||"")}</td><td><span class="work-badge">${escW(x.status)}</span></td><td class="work-actions">${workBtn("edit",x.id,"Edit")} ${workBtn("delete",x.id,"Delete","fa-trash")}</td></tr>`).join("")}</tbody></table></div><div style="padding:18px;border-top:1px solid var(--border)"><div class="drawer-section-head"><h3>Monthly Execution Cycles</h3>${canAction("work","create") ? '<button class="btn btn-primary btn-sm" data-work-action="addcycle">+ Add Cycle</button>' : ""}</div><div style="overflow:auto"><table class="work-table"><thead><tr><th>Client</th><th>Month</th><th>Stage</th><th>Delivery</th><th>Targets</th><th>Actions</th></tr></thead><tbody>${(state.workCycles||[]).map(c=>`<tr><td>${escW(c.clientName||"—")}</td><td>${escW(c.month)}</td><td><span class="work-badge">${escW(c.stage)}</span></td><td>${Number(c.completed?.posts||0)}P · ${Number(c.completed?.reels||0)}R · ${Number(c.completed?.stories||0)}S · ${Number(c.completed?.shoots||0)} Sh</td><td>${Number(c.targets?.posts||0)}P · ${Number(c.targets?.reels||0)}R · ${Number(c.targets?.stories||0)}S · ${Number(c.targets?.shoots||0)} Sh</td><td class="work-actions">${workBtn("cycleNext",c.id,"Next","fa-forward")}${workBtn("cyclePost",c.id,"+ Post","fa-plus")}${workBtn("cycleReel",c.id,"+ Reel","fa-plus")}</td></tr>`).join("")||'<tr><td colspan="6">No monthly cycles yet.</td></tr>'}</tbody></table></div></div>`;
    else if(state.workTab==="shoots") box.innerHTML=`<div style="overflow:auto"><table class="work-table"><thead><tr><th>Shoot</th><th>Client</th><th>Date</th><th>Location</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(x=>`<tr><td><div class="work-title">${escW(x.title)}</div><div class="work-sub">${escW(x.shootType)}</div></td><td>${escW(x.clientName)}</td><td>${escW(x.shootDate||"—")}</td><td>${escW(x.location||"—")}</td><td><span class="work-badge">${escW(x.status)}</span></td><td class="work-actions">${workBtn("edit",x.id,"Edit")} ${workBtn("makecontent",x.id,"Create Content","fa-film")} ${workBtn("delete",x.id,"Delete","fa-trash")}</td></tr>`).join("")}</tbody></table></div>`;
    else if(state.workTab==="designs") box.innerHTML=`<div style="overflow:auto"><table class="work-table"><thead><tr><th>Design</th><th>Client</th><th>Designer</th><th>Stage</th><th>Priority</th><th>Actions</th></tr></thead><tbody>${rows.map(x=>`<tr><td><div class="work-title">${escW(x.title)}</div><div class="work-sub">${escW(x.category)} · ${escW(x.aspectRatio)}</div></td><td>${escW(x.clientName)}</td><td>${escW(x.designer)}</td><td><span class="work-badge">${escW(x.stage)}</span></td><td>${escW(x.priority)}</td><td class="work-actions">${workBtn("edit",x.id,"Edit")} ${workBtn("delete",x.id,"Delete","fa-trash")}</td></tr>`).join("")}</tbody></table></div>`;
    else box.innerHTML=`<div style="overflow:auto"><table class="work-table"><thead><tr><th>Business</th><th>Client</th><th>Plan</th><th>Payment</th><th>Delivery</th><th>Stage</th><th>Actions</th></tr></thead><tbody>${rows.map(x=>`<tr><td><div class="work-title">${escW(x.businessName)}</div><div class="work-sub">${escW(x.instagram||"")}</div></td><td>${escW(x.clientName)}<div class="work-sub">${escW(x.clientMobile)}</div></td><td>${escW(x.plan)} · ₹${Number(x.amount||0).toLocaleString("en-IN")}</td><td><span class="work-badge">${escW(x.paymentStatus)}</span></td><td>${escW(x.deliveryStatus)}</td><td>${escW(x.stage)}</td><td class="work-actions">${workBtn("edit",x.id,"Edit")} ${workBtn("delete",x.id,"Delete","fa-trash")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  /* =====================================================================
     64 Festival Posts — sales pipeline board
     Lead → Interested → Details Done → Demo Done → Payment Done →
     Posts Sending (64) → Completed.  Payment aavta Payments ma auto jaay.
     ===================================================================== */
  const FEST_STAGES = ["Lead","Interested","Details Done","Demo Done","Payment Done","Posts Sending","Completed"];
  const FEST_META = {
    "Lead":          { icon:"fa-user-plus",           sub:"Navo lead aavyo" },
    "Interested":    { icon:"fa-thumbs-up",           sub:"Process samjavi · interested" },
    "Details Done":  { icon:"fa-clipboard-check",     sub:"Business details malya" },
    "Demo Done":     { icon:"fa-circle-play",         sub:"Demo batavyo · payment baki" },
    "Payment Done":  { icon:"fa-indian-rupee-sign",   sub:"Payment aavi gayu" },
    "Posts Sending": { icon:"fa-paper-plane",         sub:"64 posts mokalay che" },
    "Completed":     { icon:"fa-flag-checkered",      sub:"Badha 64 moklya" },
    "Lost":          { icon:"fa-circle-xmark",        sub:"Na thayu" }
  };
  const FEST_NEXT_LABEL = { "Lead":"Interested ✓", "Interested":"Details Done ✓", "Details Done":"Demo Done ✓" };
  const WORK_STAGE_DEFAULT_OPTIONS = '<option value="all">All Status</option><option>Shoot Planned</option><option>Assigned to Editor</option><option>Upload</option><option>Revision</option><option>Completed</option>';

  function festPrepareToolbar(){
    const sel=$("#workStageFilter"), search=$("#workSearch");
    if(state.workTab!=="social"){ const ab=$("#workAddBtn"); if(ab) ab.onclick=null; }
    if(state.workTab==="festival"){
      const head=$("#view-work")?.querySelector(".view-header, .page-head");
      if(head){ head.querySelector("h1").textContent="64 Festival Posts"; head.querySelector("p").textContent="Lead → Interested → Details → Demo → Payment → 64 Posts"; }
      const ab=$("#workAddBtn"); if(ab) ab.innerHTML='<i class="fa-solid fa-plus"></i> New Order';
      if(sel && !sel.dataset.fest){ sel.innerHTML='<option value="all">All Stages</option>'+FEST_STAGES.concat(["Lost"]).map(s=>`<option>${s}</option>`).join(""); sel.dataset.fest="1"; }
      if(search) search.placeholder="Search business, client, mobile, Instagram…";
    } else if(sel && sel.dataset.fest){
      sel.innerHTML=WORK_STAGE_DEFAULT_OPTIONS; delete sel.dataset.fest;
      if(search) search.placeholder="Search client, title, status…";
    }
  }

  function festBtn(action,id,label,icon,kind="ghost"){
    const needed = action === "pay" ? ["payments","create"] : ["work", action === "detail" ? "view" : (["posts","postsall"].includes(action) ? "create" : "edit")];
    if (!canAction(needed[0],needed[1])) return "";
    return `<button class="btn btn-${kind} btn-sm" data-fest-action="${action}" data-id="${escW(id)}"><i class="fa-solid ${icon}"></i> ${label}</button>`;
  }

  function festCard(o){
    const idx=FEST_STAGES.indexOf(o.stage), pre=idx>=0 && idx<=3, lost=o.stage==="Lost";
    const hasMoney=o.amount!==undefined, canPay=canAction("payments","create");
    const sent=Number(o.postsSent)||0, total=Number(o.postsTotal)||64, remaining=total-sent;
    let main="";
    if(lost) main=festBtn("reopen",o.id,"Pacho Kholo","fa-rotate-left");
    else if(o.stage==="Demo Done") main=canPay?festBtn("pay",o.id,(o.paidAmount>0?`Baki Lo ${smFmt(o.pendingAmount)}`:"Payment Lo"),"fa-indian-rupee-sign","primary"):'<span class="fest-wait"><i class="fa-regular fa-clock"></i> Payment baki</span>';
    else if(pre) main=festBtn("next",o.id,FEST_NEXT_LABEL[o.stage],"fa-check","primary");
    else if(o.stage==="Payment Done"||o.stage==="Posts Sending") main=festBtn("posts",o.id,"+ Posts","fa-paper-plane","primary")+festBtn("postsall",o.id,`Badha (${remaining})`,"fa-check-double");
    else main='<span class="fest-wait ok"><i class="fa-solid fa-circle-check"></i> Delivered</span>';
    const sec=[];
    if(pre && idx>0 && !(o.paidAmount>0)) sec.push(festBtn("back",o.id,"Pachi","fa-arrow-left"));
    if(pre && !(o.paidAmount>0)) sec.push(festBtn("lost",o.id,"Lost","fa-ban"));
    const money=hasMoney?`<div class="fest-money"><b>${smFmt(o.amount)}</b>${o.paidAmount>0?` <span>· Paid ${smFmt(o.paidAmount)}${o.pendingAmount>0?` · Baki ${smFmt(o.pendingAmount)}`:""}</span>`:""}</div>`:"";
    const prog=idx>=4?`<div class="fest-prog"><div class="sm-progress"><i class="teal" style="width:${smPct(sent,total)}%"></i></div><small>${sent} / ${total} posts moklya</small></div>`:"";
    return `<div class="fest-card ${lost?"lost":""}">
      <div class="fest-card-top"><div><b>${escW(o.businessName||o.clientName||"—")}</b><small>${escW(o.clientName||"")}${o.clientMobile?" · "+escW(o.clientMobile):""}</small></div>${o.leadId?`<span class="fest-chip" title="${escW(o.leadId)}">Lead</span>`:""}</div>
      ${money}${prog}${o.stage==="Lost"&&o.lostReason?`<small class="fest-reason">${escW(o.lostReason)}</small>`:""}
      <div class="fest-actions">${main}</div>
      <div class="fest-actions sec">${sec.join("")}${festBtn("detail",o.id,"Details","fa-list-check")}${workBtn("edit",o.id,"","fa-pen")}${workBtn("delete",o.id,"","fa-trash")}</div>
    </div>`;
  }

  function renderFestivalBoard(all){
    const box=$("#workList"); if(!box) return;
    const q=($("#workSearch")?.value||"").trim().toLowerCase(), sf=$("#workStageFilter")?.value||"all";
    const rows=all.filter(o=>(sf==="all"||o.stage===sf) && (!q||[o.businessName,o.clientName,o.clientMobile,o.instagram,o.stage].some(v=>String(v||"").toLowerCase().includes(q))));
    const count=(st)=>all.filter(o=>st.includes(o.stage));
    const active=all.filter(o=>!["Completed","Lost"].includes(o.stage));
    const demo=count(["Demo Done"]), toSend=count(["Payment Done","Posts Sending"]);
    const pendingAmt=demo.reduce((n,o)=>n+(Number(o.pendingAmount)||0),0);
    const postsLeft=toSend.reduce((n,o)=>n+((Number(o.postsTotal)||64)-(Number(o.postsSent)||0)),0);
    const card=(l,n,s)=>`<div class="work-summary-card"><div class="lbl">${l}</div><div class="num">${n}</div><div class="work-sub">${s}</div></div>`;
    $("#workSummary").innerHTML=card("Active Orders",active.length,`${count(["Lead"]).length} navi lead · ${count(["Interested","Details Done"]).length} process ma`)
      +card("Payment Baki",demo.length,all.some(o=>o.amount===undefined)?"Demo pachi payment":`${smFmt(pendingAmt)} aavvana baki`)
      +card("Posts Moklva Na",toSend.length,`${postsLeft} posts baki`)
      +card("Completed",count(["Completed"]).length,"64 / 64 delivered");
    const cols=FEST_STAGES.concat(all.some(o=>o.stage==="Lost")?["Lost"]:[]);
    box.innerHTML=`<div class="fest-board">${cols.map(st=>{
      const list=rows.filter(o=>o.stage===st), m=FEST_META[st];
      return `<div class="fest-col ${st==="Lost"?"lost":""}"><div class="fest-col-head"><i class="fa-solid ${m.icon}"></i><div><b>${st}</b><small>${m.sub}</small></div><span class="fest-count">${list.length}</span></div><div class="fest-col-body">${list.map(festCard).join("")||'<div class="fest-empty">—</div>'}</div></div>`;
    }).join("")}</div>`;
    box.onclick=(e)=>{ const b=e.target.closest("[data-fest-action]"); if(b) festAction(b.dataset.festAction,b.dataset.id); };
  }

  async function festAction(action,id){
    const o=(state.workRows||[]).find(x=>x.id===id); if(!o) return;
    const remaining=(Number(o.postsTotal)||64)-(Number(o.postsSent)||0);
    try{
      if(action==="detail") return openFestDetail(id);
      if(action==="next"){ await Api.setFestivalStage(id,FEST_STAGES[FEST_STAGES.indexOf(o.stage)+1]); }
      else if(action==="back"){ await Api.setFestivalStage(id,FEST_STAGES[FEST_STAGES.indexOf(o.stage)-1]); }
      else if(action==="reopen"){ await Api.setFestivalStage(id,"Lead"); }
      else if(action==="lost"){ const reason=prompt("Kem na thayu? (optional)",""); if(reason===null) return; await Api.setFestivalStage(id,"Lost",reason); }
      else if(action==="pay"){
        if(!(Number(o.amount)>0)) return showToast("Pehla Edit ma order ni amount nakho","error");
        const v=prompt(`Payment amount (baki ${smFmt(o.pendingAmount)})`,o.pendingAmount); if(v===null) return;
        const amount=Number(v); if(!(amount>0)) return showToast("Sachi amount nakho","error");
        const method=prompt("Payment method (UPI / Cash / Bank)","UPI"); if(method===null) return;
        await Api.addFestivalPayment(id,{amount,method,date:workToday()});
        showToast("Payment Payments tab ma add thai gayu ✓","success");
      }
      else if(action==="posts"){
        const v=prompt(`Ketla posts moklya? (baki ${remaining})`,Math.min(5,remaining)); if(v===null) return;
        const count=parseInt(v,10); if(!count) return showToast("Sacho number nakho","error");
        await Api.addFestivalPosts(id,count);
      }
      else if(action==="postsall"){ if(remaining>0) await Api.addFestivalPosts(id,remaining); }
      const ov=$("#festDetailOverlay"); if(ov) ov.hidden=true;
      await loadWorkRows();
    }catch(e){ showToast(e.message,"error"); }
  }

  function openFestDetail(id){
    const o=(state.workRows||[]).find(x=>x.id===id); if(!o) return;
    let ov=$("#festDetailOverlay");
    if(!ov){
      ov=document.createElement("div"); ov.id="festDetailOverlay"; ov.className="modal-overlay"; ov.hidden=true; document.body.appendChild(ov);
      ov.addEventListener("click",(e)=>{
        if(e.target===ov||e.target.closest("[data-fest-close]")){ ov.hidden=true; return; }
        const rm=e.target.closest("[data-fest-rmpay]"); if(!rm) return;
        openConfirm("Payment entry kadhvi?","Aa payment entry kadhi nakhvi che? Payments tab ma pan update thase.",async()=>{
          try{ await Api.removeFestivalPayment(rm.dataset.id,rm.dataset.entry); ov.hidden=true; await loadWorkRows(); showToast("Payment entry kadhi","success"); }catch(err){ showToast(err.message,"error"); }
        });
      });
    }
    const idx=FEST_STAGES.indexOf(o.stage);
    const steps=FEST_STAGES.map((s,i)=>`<div class="fest-step ${i<idx?"done":i===idx?"now":""}"><i class="fa-solid ${i<idx?"fa-check":FEST_META[s].icon}"></i><b>${s}</b><small>${escW((o.stageDates||{})[s]||"")}</small></div>`).join("");
    const pays=(o.paymentHistory||[]).map(h=>`<div class="fest-row"><span>${escW(h.date)}</span><b>${smFmt(h.amount)}</b><span>${escW(h.method||"")}</span><span>${escW(h.addedBy||"")}</span>${canAction("payments","delete")&&!(o.postsSent>0)?`<button class="btn btn-ghost btn-sm" data-fest-rmpay data-id="${escW(o.id)}" data-entry="${escW(h.id)}"><i class="fa-solid fa-trash"></i></button>`:""}</div>`).join("")||'<div class="fest-empty">Haju payment nathi aavyu.</div>';
    const act=(o.activity||[]).slice().reverse().slice(0,15).map(a=>`<div class="fest-row"><span>${escW(String(a.at||"").slice(0,10))}</span><span class="grow">${escW(a.text)}</span><span>${escW(a.by||"")}</span></div>`).join("")||'<div class="fest-empty">—</div>';
    ov.innerHTML=`<div class="modal modal-lg"><div class="modal-head"><h2>${escW(o.businessName||o.clientName)} <small class="fest-chip">${escW(o.stage)}</small></h2><button class="icon-btn" data-fest-close><i class="fa-solid fa-xmark"></i></button></div>
      <div class="modal-body fest-detail"><div class="fest-steps">${steps}</div>
      <div class="fest-info"><div><label>Client</label>${escW(o.clientName||"—")}</div><div><label>Mobile</label>${escW(o.clientMobile||"—")}</div><div><label>Instagram</label>${escW(o.instagram||"—")}</div><div><label>Plan</label>${escW(o.plan||"—")}${o.amount!==undefined?" · "+smFmt(o.amount):""}</div><div><label>Posts</label>${o.postsSent||0} / ${o.postsTotal||64}</div><div><label>Drive</label>${o.driveLink?`<a href="${escW(o.driveLink)}" target="_blank" rel="noopener">Open</a>`:"—"}</div></div>
      ${o.amount!==undefined?`<h4>Payments</h4>${pays}`:""}<h4>History</h4>${act}</div></div>`;
    ov.hidden=false;
  }

  async function festLoadLeadOptions(){
    const sel=$("#wfLead"); if(!sel) return;
    try{
      const leads=await Api.getLeads(); const used=new Set((state.workRows||[]).map(x=>x.leadId).filter(Boolean));
      const open=leads.filter(l=>!["Converted","Lost"].includes(l.status)&&!used.has(l.id));
      sel.innerHTML='<option value="">— Lead vagar (navo client) —</option>'+open.map(l=>`<option value="${escW(l.id)}">${escW(l.name)}${l.businessName?" · "+escW(l.businessName):""}${l.mobile?" · "+escW(l.mobile):""}</option>`).join("");
      sel.onchange=()=>{ const l=open.find(x=>x.id===sel.value); if(!l) return; const set=(i,v)=>{ const el=$("#"+i); if(el&&!el.value) el.value=v||""; }; set("wfClient",l.name); set("wfBusiness",l.businessName); set("wfMobile",l.mobile); set("wfInsta",l.instagram); if(l.expectedValue){ const a=$("#wfAmount"); if(a&&(!a.value||a.value==="299")) a.value=l.expectedValue; } };
    }catch(_){ sel.closest("div").remove(); }
  }

  function workField(label,id,type="text",value="",full=false,extra=""){ return `<div class="${full?'full':''}"><label>${escW(label)}</label>${type==="textarea"?`<textarea id="${id}" ${extra}>${escW(value)}</textarea>`:`<input id="${id}" type="${type}" value="${escW(value)}" ${extra}>`}</div>`; }
  function openWorkModal(type="production",item=null){
    if (item ? !canAction("work","edit") : !canAction("work","create")) { showToast("Aa action mate permission nathi.","error"); return; }
    state.workEditing=item?{type,item}:null; $("#workEditId").value=item?.id||""; $("#workEditType").value=type; $("#workModalTitle").textContent=(item?"Edit ":"Add ")+WORK_TAB_LABELS[type];
    let f="";
    if(type==="production") f=`<div class="work-form-grid">${workField("Client Name","wfClient", "text",item?.clientName||"")}${workField("Client Mobile","wfMobile","text",item?.clientMobile||"")}${workField("Content Title *","wfTitle","text",item?.contentTitle||"",true,"required")}${workField("Type","wfType","text",item?.type||"Reel")}${workField("Shoot Category","wfShootCat","text",item?.shootCategory||"Other")}${workField("Platform","wfPlatform","text",item?.platform||"Instagram")}${workField("Shoot Planned Date","wfShootDate","date",item?.shootPlannedDate||"")}${workField("Shoot By","wfShootBy","text",item?.shootBy||"Dasev")}${workField("Editor","wfEditor","text",item?.editor||"")}${workField("Due Date","wfDue","date",item?.dueDate||"")}${workField("Priority","wfPriority","text",item?.priority||"Medium")}${workField("Aspect Ratio","wfRatio","text",item?.aspectRatio||"9:16")}${workField("Notes","wfNotes","textarea",item?.notes||"",true)}</div>`;
    else if(type==="shoots") f=`<div class="work-form-grid">${workField("Client Name","wfClient","text",item?.clientName||"")}${workField("Client Mobile","wfMobile","text",item?.clientMobile||"")}${workField("Shoot Title *","wfTitle","text",item?.title||"",true,"required")}${workField("Shoot Type","wfType","text",item?.shootType||"Reels Batch")}${workField("Shoot Date","wfDate","date",item?.shootDate||"")}${workField("Call Time","wfCall","text",item?.callTime||"")}${workField("Wrap Time","wfWrap","text",item?.wrapTime||"")}${workField("Location","wfLocation","text",item?.location||"",true)}${workField("Reels Count","wfCount","number",item?.plannedDeliverables?.reelsCount||0)}${workField("Shot List / Notes","wfNotes","textarea",item?.plannedDeliverables?.shotListNotes||item?.notes||"",true)}</div>`;
    else if(type==="social") f=`<div class="work-form-grid">${workField("Client Name","wfClient","text",item?.clientName||"")}${workField("Title *","wfTitle","text",item?.title||"",true,"required")}${workField("Platform","wfPlatform","text",item?.platform||"Instagram")}${workField("Content Type","wfType","text",item?.contentType||"Post")}${workField("Scheduled Date","wfDate","date",item?.scheduledDate||"")}${workField("Scheduled Time","wfTime","time",item?.scheduledTime||"")}${workField("Status","wfStatus","text",item?.status||"Draft")}${workField("Media URL","wfMedia","url",item?.mediaAssetUrl||"")}${workField("Caption","wfCaption","textarea",item?.caption||"",true)}${workField("Hashtags","wfHash","text",item?.hashtags||"",true)}</div>`;
    else if(type==="designs") f=`<div class="work-form-grid">${workField("Client Name","wfClient","text",item?.clientName||"")}${workField("Design Title *","wfTitle","text",item?.title||"",true,"required")}${workField("Category","wfType","text",item?.category||"Post")}${workField("Aspect Ratio","wfRatio","text",item?.aspectRatio||"4:5")}${workField("Designer","wfDesigner","text",item?.designer||"Unassigned")}${workField("Stage","wfStatus","text",item?.stage||"Brief")}${workField("Priority","wfPriority","text",item?.priority||"Medium")}${workField("Canva/Figma URL","wfMedia","url",item?.driveLinks?.figmaCanva||"")}${workField("Notes","wfNotes","textarea",item?.notes||"",true)}</div>`;
    else f=`<div class="work-form-grid">${!item&&can("leads")?'<div class="full"><label>Lead mathi lo (optional)</label><select id="wfLead"><option value="">Loading…</option></select></div>':""}${workField("Business Name","wfBusiness","text",item?.businessName||"")}${workField("Client Name","wfClient","text",item?.clientName||"")}${workField("Mobile","wfMobile","text",item?.clientMobile||"")}${workField("Instagram","wfInsta","text",item?.instagram||"")}${workField("Plan","wfPlan","text",item?.plan||"₹299")}${canAction("payments",item?"edit":"create")?workField("Amount (₹)","wfAmount","number",item?item.amount:299):""}${workField("Drive Link (posts)","wfMedia","url",item?.driveLink||"",true)}${workField("Notes","wfNotes","textarea",item?.notes||"",true)}</div>`;
    $("#workFormFields").innerHTML=f; $("#workModalOverlay").hidden=false; if(type==="festival") festLoadLeadOptions();
  }
  function closeWorkModal(){ $("#workModalOverlay").hidden=true; state.workEditing=null; }
  async function submitWorkForm(e){ e.preventDefault(); const type=$("#workEditType").value,id=$("#workEditId").value; const val=id=>$("#"+id)?.value||""; let d={};
    if(type==="production") d={clientName:val("wfClient"),clientMobile:val("wfMobile"),contentTitle:val("wfTitle"),type:val("wfType"),shootCategory:val("wfShootCat"),platform:val("wfPlatform"),shootPlannedDate:val("wfShootDate"),shootBy:val("wfShootBy"),editor:val("wfEditor"),dueDate:val("wfDue"),priority:val("wfPriority"),aspectRatio:val("wfRatio"),notes:val("wfNotes")};
    else if(type==="shoots") d={clientName:val("wfClient"),clientMobile:val("wfMobile"),title:val("wfTitle"),shootType:val("wfType"),shootDate:val("wfDate"),callTime:val("wfCall"),wrapTime:val("wfWrap"),location:val("wfLocation"),plannedDeliverables:{reelsCount:Number(val("wfCount"))||0,photosCount:0,longVideosCount:0,shotListNotes:val("wfNotes")},notes:val("wfNotes")};
    else if(type==="social") d={clientName:val("wfClient"),title:val("wfTitle"),platform:val("wfPlatform"),contentType:val("wfType"),scheduledDate:val("wfDate"),scheduledTime:val("wfTime"),status:val("wfStatus"),mediaAssetUrl:val("wfMedia"),caption:val("wfCaption"),hashtags:val("wfHash")};
    else if(type==="designs") d={clientName:val("wfClient"),title:val("wfTitle"),category:val("wfType"),aspectRatio:val("wfRatio"),designer:val("wfDesigner"),stage:val("wfStatus"),priority:val("wfPriority"),driveLinks:{figmaCanva:val("wfMedia")},notes:val("wfNotes")};
    else { d={leadId:val("wfLead"),businessName:val("wfBusiness"),clientName:val("wfClient"),clientMobile:val("wfMobile"),instagram:val("wfInsta"),plan:val("wfPlan"),driveLink:val("wfMedia"),notes:val("wfNotes")}; if($("#wfAmount")) d.amount=Number(val("wfAmount"))||0; }
    try { if(type==="production") id?await Api.updateProduction(id,d):await Api.createProduction(d); else if(type==="shoots") id?await Api.updateShoot(id,d):await Api.createShoot(d); else if(type==="social") id?await Api.updateSocialPost(id,d):await Api.createSocialPost(d); else if(type==="designs") id?await Api.updateDesign(id,d):await Api.createDesign(d); else id?await Api.updateFestivalOrder(id,d):await Api.createFestivalOrder(d); closeWorkModal(); await renderWorkView(); showToast("Work saved successfully","success"); } catch(err){showToast(err.message,"error");}
  }
  async function workAction(action,id){ const item=state.workRows.find(x=>x.id===id); if(["addcycle"].includes(action)){} else if(["cycleNext","cyclePost","cycleReel"].includes(action)){ /* cycle action */ } else if(!item)return; try{
    if(action==="addcycle"){ const client=prompt("Client name:"); if(client){ await Api.createCycle({clientName:client,month:new Date().toLocaleString("en-IN",{month:"long",year:"numeric"})}); await renderWorkView("social"); } return; }
    if(action==="cycleNext"){ const c=(state.workCycles||[]).find(x=>x.id===id); const stages=["Plan","Create","Approval","Schedule","Publish","Report"]; const i=stages.indexOf(c?.stage); if(c){ await Api.updateCycle(id,{stage:stages[Math.min(stages.length-1,i+1)],status:i>=stages.length-2?"Completed":"Active"}); await renderWorkView("social"); } return; }
    if(action==="cyclePost" || action==="cycleReel"){ const c=(state.workCycles||[]).find(x=>x.id===id); if(c){ const completed={...(c.completed||{})}; const k=action==="cyclePost"?"posts":"reels"; completed[k]=(completed[k]||0)+1; await Api.updateCycle(id,{completed}); await renderWorkView("social"); } return; }
    if(action==="edit") openWorkModal(state.workTab,item);
    else if(action==="delete"){openConfirm("Delete work?","Aa record delete karvu che?",async()=>{ if(state.workTab==="production")await Api.deleteProduction(id); else if(state.workTab==="shoots")await Api.deleteShoot(id); else if(state.workTab==="designs")await Api.deleteDesign(id); else if(state.workTab==="social")await Api.deleteSocialPost(id); else await Api.deleteFestivalOrder(id); await renderWorkView(); });}
    else if(action==="duplicate"){await Api.duplicateProduction(id);await renderWorkView();showToast("Content duplicated","success");}
    else if(action==="stage"){const stages=["Shoot Planned","Assigned to Editor","Upload","Revision","Completed"],i=stages.indexOf(item.stage);await Api.setProductionStage(id,stages[(i+1)%stages.length]);await renderWorkView();}
    else if(action==="revision"){const feedback=prompt("Revision feedback:");if(feedback)await Api.addProductionRevision(id,{requestedBy:"Client",feedback});await renderWorkView();}
    else if(action==="makecontent"){const count=Number(item.plannedDeliverables?.reelsCount)||1;await Api.createShootContent(id,{count});await renderWorkView();showToast(`${count} content item(s) created`,`success`);}
  }catch(e){showToast(e.message,"error");} }
  function initWorkModule(){
    $("#workTabs")?.addEventListener("click",e=>{const b=e.target.closest("[data-worktab]");if(!b)return;state.workTab=b.dataset.worktab;state.socialPackageId=null;state.socialDashboard=null;window.location.hash=`work/${state.workTab}`;renderWorkView(state.workTab);});
    $("#workRefreshBtn")?.addEventListener("click",()=>renderWorkView()); $("#workSearch")?.addEventListener("input",debounce(()=>loadWorkRows(),300)); $("#workStageFilter")?.addEventListener("change",()=>loadWorkRows());
    $("#workAddBtn")?.addEventListener("click",()=>{if(state.workTab==="social"){openManagementPackageModal(null);}else openWorkModal(state.workTab);}); $("#closeWorkModal")?.addEventListener("click",closeWorkModal); $("#cancelWorkModal")?.addEventListener("click",closeWorkModal); $("#workModalOverlay")?.addEventListener("click",e=>{if(e.target.id==="workModalOverlay")closeWorkModal();}); $("#workForm")?.addEventListener("submit",submitWorkForm);
    $("#workList")?.addEventListener("click",e=>{const b=e.target.closest("[data-work-action]");if(b)workAction(b.dataset.workAction,b.dataset.id);});
    initWorkEngineUI();
  }

  /* ================================================================== */
  /* Unified Work Management Engine UI                                  */
  /* Dashboard · Categories · Kanban · Team Workload · Detail · Reports */
  /* ================================================================== */
  const WE = {
    meta: null,
    items: [],
    dashboard: null,
    deliverables: [],
    packages: [],
    pkgType: "all",
    pkgSubTab: "dashboard",
    pkgDash: null,
    pksPlatforms: [],
    pksScopes: [],
    workload: [],
    reports: null,
    detail: null,
    detailTab: "overview",
    layout: "list",
    pendingFiles: [],
    filters: { search: "", category: "all", client: "all", assignee: "all", status: "all", priority: "all", from: "", to: "" }
  };

  const WE_STAGES = [
    "Brief Received", "Assigned", "Designing / Editing", "Internal Review",
    "Client Review", "Revision", "Approved", "Delivered"
  ];
  const WE_CAT_LABEL = { package: "Package Work", single: "Single Work", internal: "Internal Work" };

  function weStageClass(stage) {
    const map = {
      "Brief Received": "we-st-brief",
      "Assigned": "we-st-assigned",
      "Designing / Editing": "we-st-progress",
      "Internal Review": "we-st-review",
      "Client Review": "we-st-client",
      "Revision": "we-st-revision",
      "Approved": "we-st-approved",
      "Delivered": "we-st-delivered"
    };
    return map[stage] || "we-st-brief";
  }

  function wePriClass(p) {
    return ({ Urgent: "we-pri-urgent", High: "we-pri-high", Medium: "we-pri-med", Low: "we-pri-low" })[p] || "we-pri-med";
  }

  function weOpenDetail(workId) {
    if (!workId) return;
    window.location.hash = `work/${workId}`;
    setActiveView("work", workId);
  }

  async function weEnsureMeta() {
    if (!WE.meta) WE.meta = await Api.workEngineMeta();
    const cf = $("#weClientFilter");
    if (cf) {
      const keep = WE.filters.client || "all";
      cf.innerHTML = `<option value="all">All Clients</option>` + (WE.meta.clients || []).map((c) => `<option value="${escapeHtml(c.clientKey)}">${escapeHtml(c.clientName)}</option>`).join("");
      cf.value = keep;
    }
    const af = $("#weAssigneeFilter");
    if (af) {
      const keep = WE.filters.assignee || "all";
      af.innerHTML = `<option value="all">All Members</option>` + (WE.meta.members || []).map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} (${escapeHtml(m.role)})</option>`).join("");
      af.value = keep;
    }
    return WE.meta;
  }

  function weCurrentParams(tab) {
    const f = WE.filters;
    const p = {
      search: f.search,
      client: f.client,
      assignee: f.assignee,
      status: f.status,
      priority: f.priority,
      from: f.from,
      to: f.to
    };
    if (tab === "package" || tab === "single" || tab === "internal") p.category = tab;
    else p.category = f.category;
    if (tab === "mine") p.mine = "1";
    return p;
  }

  function syncPkgHeaderAction() {
    const btn = $("#workAddSingleBtn");
    if (!btn || state.workTab !== "package") return;
    const labels = {
      dashboard: "Add Package",
      post: "Add Post Package",
      social: "Add Social Media Package"
    };
    btn.innerHTML = `<i class="fa-solid fa-plus"></i> ${labels[WE.pkgSubTab] || "Add Package"}`;
  }

  function weSyncFilterControls(tab) {
    const showFilters = ["all", "single", "internal", "mine"].includes(tab) || (tab === "package" && WE.pkgSubTab !== "dashboard");
    $("#workEngineFilterCard").hidden = !showFilters;
    const catWrap = $("#weCategoryFilter");
    if (catWrap) {
      const locked = ["package", "single", "internal"].includes(tab);
      catWrap.value = locked ? tab : (WE.filters.category || "all");
      catWrap.disabled = locked;
      const cs = catWrap.closest(".cs-wrap");
      if (cs) cs.style.display = locked ? "none" : "";
      else catWrap.hidden = locked;
    }
    const tog = $("#weViewToggleBtn");
    if (tog) {
      tog.hidden = tab === "package";
      const isKanban = WE.layout === "kanban";
      tog.dataset.weView = WE.layout;
      tog.setAttribute("aria-pressed", isKanban ? "true" : "false");
      tog.title = isKanban ? "Kanban view (click for List)" : "List view (click for Kanban)";
      const ico = tog.querySelector("i");
      if (ico) ico.className = isKanban ? "fa-solid fa-table-columns" : "fa-solid fa-list";
    }
  }

  async function renderWorkEngineView(tab) {
    const sumEl = $("#workSummary");
    const bodyEl = $("#workEngineBody");
    if (!bodyEl) return;
    weSyncFilterControls(tab);
    bodyEl.innerHTML = `<div class="we-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading ${escapeHtml(tab)}…</div>`;
    try {
      await weEnsureMeta();
      if (tab === "package") {
        const [items, deliverables, dash, pkgs] = await Promise.all([
          Api.workEngineItems(weCurrentParams(tab)),
          Api.workEngineDeliverables(),
          Api.workEnginePackagesDashboard().catch(() => null),
          can("clients") ? Api.getPackages().catch(() => []) : Promise.resolve([])
        ]);
        WE.items = items;
        WE.deliverables = deliverables;
        WE.pkgDash = dash;
        WE.packages = (pkgs && pkgs.length) ? pkgs : [...(dash?.postPackages || []), ...(dash?.socialPackages || [])];
        renderWePackageView(sumEl, bodyEl, WE.packages);
      } else if (tab === "workload") {
        WE.workload = await Api.workEngineTeamWorkload();
        renderWeTeamWorkload(sumEl, bodyEl);
      } else if (tab === "reports") {
        WE.reports = await Api.workEngineReports();
        renderWeReports(sumEl, bodyEl);
      } else {
        WE.items = await Api.workEngineItems(weCurrentParams(tab));
        if (WE.layout === "kanban") renderWeKanban(sumEl, bodyEl);
        else renderWeListTable(sumEl, bodyEl, tab);
      }
    } catch (e) {
      bodyEl.innerHTML = `<div class="work-empty"><i class="fa-solid fa-triangle-exclamation"></i><p>${escapeHtml(e.message)}</p></div>`;
    }
  }

  const WE_KPI_ICONS = {
    "Total Work": "fa-layer-group", "Pending": "fa-hourglass-half", "In Progress": "fa-spinner",
    "Internal Review": "fa-magnifying-glass", "Client Review": "fa-user-check", "Revision": "fa-code-branch",
    "Delivered": "fa-circle-check", "Overdue": "fa-clock", "Matching Items": "fa-list",
    "Active": "fa-bolt", "In Revision": "fa-code-branch", "Active Packages": "fa-cube",
    "Post Packages": "fa-pen-ruler", "Social Media Packages": "fa-share-nodes", "Renewals Due Soon": "fa-rotate",
    "Total Deliverables": "fa-boxes-stacked", "Work Items": "fa-briefcase",
    "Team Members": "fa-users", "Active Assigned Work": "fa-briefcase", "Open Linked Tasks": "fa-list-check",
    "Total Board Items": "fa-table-columns", "Designing / Editing": "fa-pen-nib", "In Review": "fa-eye",
    "Total Work Volume": "fa-chart-column", "Delivered Work": "fa-circle-check", "Overdue Work": "fa-clock", "Active Clients": "fa-address-book"
  };

  function weSummaryCardsHtml(cards) {
    const toneMap = { teal: "teal", amber: "amber", blue: "blue", purple: "violet", violet: "violet", green: "green", red: "rose", rose: "rose" };
    return cards.map(([label, value, sub, filterSt, tone]) => {
      const icon = WE_KPI_ICONS[label] || "fa-briefcase";
      const cls = toneMap[tone] || "teal";
      return `<button type="button" class="stat-card ${cls} we-stat-btn" ${filterSt ? `data-we-jump-status="${escapeHtml(filterSt)}"` : ""} title="${escapeHtml(sub || label)}">
        <div class="stat-icon"><i class="fa-solid ${icon}"></i></div>
        <div class="stat-info">
          <span class="stat-label">${escapeHtml(label)}</span>
          <span class="stat-value">${Number(value) || 0}</span>
          ${sub ? `<span class="we-kpi-sub">${escapeHtml(sub)}</span>` : ""}
        </div>
      </button>`;
    }).join("");
  }

  function weMiniWorkRow(w) {
    const due = w.dueDate ? fmtDate(w.dueDate) : "No due date";
    const client = w.clientName || (w.category === "internal" ? "Internal Agency" : "—");
    return `<div class="we-mini-row" data-we-open="${escapeHtml(w.id)}">
      <div class="we-mini-main">
        <div class="we-mini-title"><span class="we-id-tag">${escapeHtml(w.id)}</span> <b>${escapeHtml(w.title)}</b></div>
        <div class="work-sub">${escapeHtml(client)} · ${escapeHtml(w.workType || WE_CAT_LABEL[w.category])}</div>
      </div>
      <div class="we-mini-meta">
        <span class="we-badge ${weStageClass(w.status)}">${escapeHtml(w.status)}</span>
        <span class="we-due ${w.overdue ? "late" : ""}">${escapeHtml(due)}</span>
      </div>
    </div>`;
  }

  function renderWeListTable(sumEl, bodyEl, tab) {
    const list = WE.items || [];
    const active = list.filter((w) => w.status !== "Delivered").length;
    const delivered = list.filter((w) => w.status === "Delivered").length;
    const overdue = list.filter((w) => w.overdue).length;
    const revCount = list.filter((w) => w.status === "Revision").length;
    sumEl.innerHTML = weSummaryCardsHtml([
      ["Matching Items", list.length, WE_CAT_LABEL[tab] || "Filtered list", "", ""],
      ["Active", active, "In workflow", "", "teal"],
      ["In Revision", revCount, "Needs update", "Revision", "purple"],
      ["Overdue", overdue, `${delivered} delivered`, "overdue", "red"]
    ]);

    if (!list.length) {
      bodyEl.innerHTML = `<div class="card work-empty"><i class="fa-regular fa-folder-open"></i><p>No work items found for this view.</p>${canAction("work", "create") ? `<button type="button" class="btn btn-primary btn-sm" id="weEmptyAddBtn"><i class="fa-solid fa-plus"></i> Add ${tab === "internal" ? "Internal" : "Single"} Work</button>` : ""}</div>`;
      $("#weEmptyAddBtn")?.addEventListener("click", () => openWorkEngineModal(tab === "internal" ? "internal" : "single"));
      return;
    }

    const showMoney = can("payments");
    const canEdit = canAction("work", "edit");
    const canDel = canAction("work", "delete");
    bodyEl.innerHTML = `<div class="card table-card"><div class="table-scroll"><table class="work-table we-table">
      <thead><tr><th>Work ID &amp; Title</th><th>Category</th><th>Client</th><th>Assigned Team</th><th>Stage</th><th>Priority</th><th>Due Date</th><th>Progress</th>${showMoney ? "<th>Amount / Pay</th>" : ""}<th>Actions</th></tr></thead>
      <tbody>${list.map((w) => {
        const assignees = w.assignedNames?.length ? w.assignedNames.join(", ") : "Unassigned";
        return `<tr>
          <td>
            <button type="button" class="we-title-btn" data-we-open="${escapeHtml(w.id)}">
              <span class="we-id-tag">${escapeHtml(w.id)}</span> <b>${escapeHtml(w.title)}</b>
            </button>
            <div class="work-sub">${escapeHtml(w.workType || "—")}${w.projectGroup ? " · " + escapeHtml(w.projectGroup) : ""}</div>
          </td>
          <td><span class="we-cat-badge cat-${w.category}">${escapeHtml(WE_CAT_LABEL[w.category] || w.category)}</span></td>
          <td>${w.clientName ? escapeHtml(w.clientName) : `<span class="muted">${w.category === "internal" ? "Agency Internal" : "—"}</span>`}</td>
          <td><span class="we-assignees">${escapeHtml(assignees)}</span></td>
          <td>
            ${canEdit ? `<select class="we-inline-stage" data-we-stage="${escapeHtml(w.id)}">${WE_STAGES.map((st) => `<option value="${st}" ${st === w.status ? "selected" : ""}>${st}</option>`).join("")}</select>` : `<span class="we-badge ${weStageClass(w.status)}">${escapeHtml(w.status)}</span>`}
          </td>
          <td><span class="we-pri ${wePriClass(w.priority)}">${escapeHtml(w.priority)}</span></td>
          <td class="${w.overdue ? "text-red" : ""}">${w.dueDate ? fmtDate(w.dueDate) : "—"}${w.overdue ? `<div class="we-overdue-pill">Overdue</div>` : ""}</td>
          <td><div class="we-prog"><div class="we-prog-bar"><span style="width:${w.progress}%"></span></div><small>${w.progress}%</small></div></td>
          ${showMoney ? `<td>${w.amount > 0 ? `<b>${fmtMoney(w.amount)}</b><div class="work-sub">${escapeHtml(w.paymentStatus)}</div>` : `<span class="muted">${w.category === "package" ? "Package" : w.category === "internal" ? "Internal" : "Free (₹0)"}</span>`}</td>` : ""}
          <td class="work-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-we-open="${escapeHtml(w.id)}" title="Open Work Detail"><i class="fa-regular fa-eye"></i></button>
            ${canEdit ? `<button type="button" class="btn btn-ghost btn-sm" data-we-edit="${escapeHtml(w.id)}" title="Edit"><i class="fa-solid fa-pen"></i></button>` : ""}
            ${canDel ? `<button type="button" class="btn btn-ghost btn-sm" data-we-del="${escapeHtml(w.id)}" title="Delete"><i class="fa-solid fa-trash"></i></button>` : ""}
          </td>
        </tr>`;
      }).join("")}</tbody></table></div></div>`;
  }

  function pkhPkgKindCounts(pkg, dlvsAll) {
    const pDlvs = dlvsAll.filter((d) => d.package_id === pkg.id);
    const kindRow = (label, kinds, fallbackObj) => {
      const matched = pDlvs.filter((d) => kinds.includes(String(d.deliverable_kind || "").toLowerCase()));
      if (matched.length) {
        return { label, done: matched.filter((d) => d.status === "Delivered").length, total: matched.length };
      }
      const total = Number(fallbackObj?.total) || 0;
      const done = Number(fallbackObj?.done) || 0;
      return { label, done, total };
    };
    const rows = [
      kindRow("Posts", ["post"], pkg.posts),
      kindRow("Reels", ["reel"], pkg.reels),
      kindRow("Stories", ["story"], pkg.stories)
    ];
    if (pkg.type !== "Management") {
      const fest = kindRow("Festival", ["festival post", "festival"], pkg.festivalPosts);
      if (fest.total > 0) rows.push(fest);
    }
    return rows.filter((r) => r.total > 0);
  }

  function pkhPkgCardHtml(p, dlvsAll) {
    const isSM = p.type === "Management";
    const rows = pkhPkgKindCounts(p, dlvsAll);
    const pDlvs = dlvsAll.filter((d) => d.package_id === p.id);
    const total = pDlvs.length || rows.reduce((s, r) => s + r.total, 0) || (p.progress?.total ?? 0);
    const done = pDlvs.length ? pDlvs.filter((d) => d.status === "Delivered").length : (rows.reduce((s, r) => s + r.done, 0) || (p.progress?.done ?? 0));
    const canManage = canAction("payments", "edit") || canAction("work", "create");
    const canMoney = can("payments");
    const plats = Array.isArray(p.platforms) ? p.platforms.filter((x) => x.active !== false) : [];
    const scopes = Array.isArray(p.handlingScopes) ? p.handlingScopes : [];

    const toneClass = (label) => {
      const k = String(label || "").toLowerCase();
      if (k.includes("reel")) return "tone-reels";
      if (k.includes("stor")) return "tone-stories";
      if (k.includes("fest")) return "tone-festival";
      return "";
    };
    const barsHtml = rows.length
      ? `<div class="pkh-bars">${rows.map((r) => {
          const pct = r.total ? Math.min(100, Math.round((r.done / r.total) * 100)) : 0;
          return `<div class="pkh-bar-row"><span>${escapeHtml(r.label)}</span><div class="we-prog-bar"><span class="${toneClass(r.label)}" style="width:${pct}%"></span></div><b>${r.done}/${r.total}</b></div>`;
        }).join("")}</div>`
      : `<div class="work-sub">Click "Sync" to generate tracked deliverables (${done}/${total} done).</div>`;

    const smPills = isSM ? `
      ${plats.length ? `<div class="pkh-type-tags" style="margin-top:0">${plats.map((pl) => `<span>${escapeHtml(pl.name)}${pl.handle ? ` · ${escapeHtml(pl.handle)}` : ""}</span>`).join("")}${p.adsIncluded ? `<span style="background:rgba(18,117,108,.12);color:#0f766e">Ads: ${fmtMoney(p.clientAdBudget || 0)}</span>` : ""}</div>` : ""}
      ${scopes.length ? `<div class="work-sub">${scopes.map((sc) => escapeHtml(sc)).join(" · ")}</div>` : ""}
    ` : "";

    return `<div class="pkh-pkg-card ${isSM ? "is-social" : "is-post"}">
      <div class="pkh-card-head">
        <div class="pkh-client-row">
          <div class="client-avatar sm">${escapeHtml(initials(p.businessName || p.clientName || "PK"))}</div>
          <div style="min-width:0">
            <h3 title="${escapeHtml(p.businessName || p.clientName)}">${escapeHtml(p.businessName || p.clientName)}</h3>
            <div class="work-sub">${escapeHtml(p.name)}${p.clientName && p.businessName ? ` · ${escapeHtml(p.clientName)}` : ""}</div>
          </div>
        </div>
        <div class="pkh-badges">
          ${p.billingCycle ? `<span class="we-cat-badge ${isSM ? "cat-single" : "cat-package"}">${escapeHtml(p.billingCycle)}</span>` : ""}
          ${p.expiringSoon ? `<span class="pkh-expiring"><i class="fa-regular fa-clock"></i> Expiring</span>` : `<span class="badge ${p.status === "Active" ? "status-active" : "status-hold"}">${escapeHtml(p.status || "Active")}</span>`}
        </div>
      </div>
      ${smPills}
      ${barsHtml}
      <div class="pkh-meta-row">
        <span><i class="fa-regular fa-calendar"></i> ${p.startDate ? fmtDate(p.startDate) : "—"} → ${p.endDate ? fmtDate(p.endDate) : "Ongoing"}</span>
        ${canMoney ? `<span>${Number(p.totalAmount) > 0 ? `<b>${fmtMoney(p.totalAmount)}</b> · ${escapeHtml(p.paymentStatus || "Pending")}` : "Free (₹0)"}</span>` : ""}
      </div>
      <div class="pkh-card-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-we-open-pkg="${escapeHtml(p.id)}" data-we-pkg-kind="${isSM ? "management" : "packages"}"><i class="fa-solid fa-up-right-from-square"></i> Open</button>
        <button type="button" class="btn btn-outline btn-sm" data-we-gen-pkg="${escapeHtml(p.id)}" title="Sync missing deliverables"><i class="fa-solid fa-wand-sparkles"></i> Sync</button>
        ${canManage ? `<button type="button" class="btn btn-ghost btn-sm" data-we-edit-pkg="${escapeHtml(p.id)}" title="Edit Package"><i class="fa-solid fa-pen"></i></button>` : ""}
        ${canManage ? `<button type="button" class="btn btn-outline btn-sm" data-we-renew-pkg="${escapeHtml(p.id)}" title="Renew for next cycle"><i class="fa-solid fa-rotate"></i> Renew</button>` : ""}
      </div>
    </div>`;
  }

  function pkhDeliverablesQueueHtml(dlvs, pkgTypeMap, label) {
    const members = WE.meta?.members || [];
    const canEdit = canAction("work", "edit");
    return dlvs.length ? `<div class="card table-card" style="margin-top:16px">
      <div class="card-head"><h3>${escapeHtml(label)} Deliverables Queue (${dlvs.length})</h3></div>
      <div class="table-scroll"><table class="work-table we-table we-dlv-table">
        <thead><tr><th>Deliverable</th><th>Client / Channel</th><th>Stage</th><th>Assignee</th><th>Due</th><th>Action</th></tr></thead>
        <tbody>${dlvs.map((d) => {
          const isSM = (pkgTypeMap.get(d.package_id) || "") === "Management";
          return `<tr>
            <td><b>${escapeHtml(d.title)}</b><div class="work-sub">${escapeHtml(d.deliverable_kind)} #${d.slot_index} · ${escapeHtml(d.month_key || "")} <span class="we-cat-badge ${isSM ? "cat-single" : "cat-package"}" style="margin-left:4px">${isSM ? "Social" : "Post"}</span></div></td>
            <td>${escapeHtml(d.client_name || "—")}<div class="work-sub">${escapeHtml(d.platform || "Instagram")}</div></td>
            <td>${canEdit ? `<select class="we-dlv-stage" data-we-dlv-stage="${escapeHtml(d.id)}">${WE_STAGES.map((st) => `<option value="${st}" ${st === d.status ? "selected" : ""}>${st}</option>`).join("")}</select>` : `<span class="we-badge ${weStageClass(d.status)}">${escapeHtml(d.status)}</span>`}</td>
            <td>${canEdit ? `<select class="we-dlv-assign" data-we-dlv-assign="${escapeHtml(d.id)}"><option value="">Unassigned</option>${members.map((m) => `<option value="${m.id}" ${String(d.assigned_to || "") === String(m.id) ? "selected" : ""}>${escapeHtml(m.name)}</option>`).join("")}</select>` : escapeHtml(d.assigned_to_name || "Unassigned")}</td>
            <td>${d.due_date ? fmtDate(String(d.due_date).slice(0, 10)) : "—"}</td>
            <td>${d.work_item_id ? `<button type="button" class="btn btn-ghost btn-sm" data-we-open="${escapeHtml(d.work_item_id)}"><i class="fa-regular fa-eye"></i> Open</button>` : "—"}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>` : `<div class="card work-empty" style="margin-top:16px"><i class="fa-solid fa-boxes-stacked"></i><p>No deliverables synced yet for this category. Click "Sync" on any package card above.</p></div>`;
  }

  function renderWePackageView(sumEl, bodyEl, pkgs) {
    const sub = ["dashboard", "post", "social"].includes(WE.pkgSubTab) ? WE.pkgSubTab : "dashboard";
    WE.pkgSubTab = sub;
    syncPkgHeaderAction();
    weSyncFilterControls("package");

    const dash = WE.pkgDash || {};
    const postAll = dash.postPackages?.length ? dash.postPackages : (pkgs || WE.packages || []).filter((p) => p.type !== "Management");
    const socialAll = dash.socialPackages?.length ? dash.socialPackages : (pkgs || WE.packages || []).filter((p) => p.type === "Management");
    const allPkgs = [...postAll, ...socialAll];
    const dlvsAll = WE.deliverables || [];
    const pkgTypeMap = new Map(allPkgs.map((p) => [p.id, p.type === "Management" ? "Management" : "PostReel"]));

    const activePost = postAll.filter((p) => p.status === "Active");
    const activeSocial = socialAll.filter((p) => p.status === "Active");
    const activeAll = [...activePost, ...activeSocial];
    const today = todayStr();
    const soonDate = (() => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 10); return d.toISOString().slice(0, 10); })();
    const expiringList = dash.expiringSoon?.length ? dash.expiringSoon : activeAll.filter((p) => p.endDate && p.endDate <= soonDate);
    const totalDlv = dash.summary?.totalDeliverables ?? dlvsAll.length;
    const totalDone = dash.summary?.deliveredCount ?? dlvsAll.filter((d) => d.status === "Delivered").length;
    const overallPct = totalDlv ? Math.round((totalDone / totalDlv) * 100) : 0;

    const filterPkgList = (list) => list.filter((p) => {
      if (WE.filters.client && WE.filters.client !== "all") {
        const key = String(WE.filters.client);
        if (![p.clientId, p.clientMobile, p.clientName].filter(Boolean).some((v) => String(v) === key)) return false;
      }
      if (WE.filters.search) {
        const q = WE.filters.search.toLowerCase();
        if (![p.id, p.name, p.clientName, p.businessName, p.instagram].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      }
      return true;
    });

    const filterDlvs = (pkgType) => dlvsAll.filter((d) => {
      if ((pkgTypeMap.get(d.package_id) || "PostReel") !== pkgType) return false;
      if (WE.filters.client && WE.filters.client !== "all" && d.client_key !== WE.filters.client && d.client_id !== WE.filters.client && d.client_name !== WE.filters.client) return false;
      if (WE.filters.assignee && WE.filters.assignee !== "all" && String(d.assigned_to || "") !== String(WE.filters.assignee)) return false;
      if (WE.filters.status && WE.filters.status !== "all") {
        if (WE.filters.status === "overdue") {
          if (!d.due_date || String(d.due_date).slice(0, 10) >= today || d.status === "Delivered") return false;
        } else if (d.status !== WE.filters.status) return false;
      }
      if (WE.filters.search) {
        const q = WE.filters.search.toLowerCase();
        if (![d.title, d.client_name, d.platform, d.deliverable_kind].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      }
      return true;
    });

    if (sub === "dashboard") {
      sumEl.innerHTML = weSummaryCardsHtml([
        ["Active Packages", activeAll.length, `${activePost.length} Post · ${activeSocial.length} Social`, "", "teal"],
        ["Post Packages", activePost.length, `${postAll.length} total packages`, "", "blue"],
        ["Social Media Packages", activeSocial.length, `${socialAll.length} total retainers`, "", "purple"],
        ["Renewals Due Soon", expiringList.length, expiringList.length ? "Expiring in 10 days" : "All cycles healthy", "", expiringList.length ? "amber" : "green"]
      ]);
    } else if (sub === "post") {
      const postDlvs = filterDlvs("PostReel");
      const done = postDlvs.filter((d) => d.status === "Delivered").length;
      const exp = activePost.filter((p) => p.expiringSoon || (p.endDate && p.endDate <= soonDate)).length;
      sumEl.innerHTML = weSummaryCardsHtml([
        ["Active Packages", activePost.length, "Post Packages", "", "blue"],
        ["Total Deliverables", postDlvs.length, "Posts · Reels · Stories", "", "teal"],
        ["Delivered", done, `${postDlvs.length - done} pending`, "", "green"],
        ["Renewals Due Soon", exp, "Next 10 days", "", exp ? "amber" : "teal"]
      ]);
    } else {
      const smDlvs = filterDlvs("Management");
      const done = smDlvs.filter((d) => d.status === "Delivered").length;
      const exp = activeSocial.filter((p) => p.expiringSoon || (p.endDate && p.endDate <= soonDate)).length;
      sumEl.innerHTML = weSummaryCardsHtml([
        ["Active Packages", activeSocial.length, "Social Media Handling", "", "purple"],
        ["Total Deliverables", smDlvs.length, "Monthly retainer items", "", "teal"],
        ["Delivered", done, `${smDlvs.length - done} pending`, "", "green"],
        ["Renewals Due Soon", exp, "Next 10 days", "", exp ? "amber" : "teal"]
      ]);
    }

    const tabsHtml = `<div class="pkh-tabs-bar">
      <div class="we-pkg-tabs">
        <button type="button" class="we-pkg-tab ${sub === "dashboard" ? "active" : ""}" data-we-pkg-sub="dashboard"><i class="fa-solid fa-gauge-high"></i> Dashboard</button>
        <button type="button" class="we-pkg-tab ${sub === "post" ? "active" : ""}" data-we-pkg-sub="post"><i class="fa-solid fa-pen-ruler"></i> Post Package <span>${postAll.length}</span></button>
        <button type="button" class="we-pkg-tab ${sub === "social" ? "active" : ""}" data-we-pkg-sub="social"><i class="fa-solid fa-share-nodes"></i> Social Media Package <span>${socialAll.length}</span></button>
      </div>
      <span class="pkh-tabs-meta"><i class="fa-solid fa-layer-group"></i> <b>${activeAll.length}</b> Active Cycles · <b>${totalDlv}</b> Deliverables</span>
    </div>`;

    const canCreate = canAction("payments", "create") || canAction("work", "create");
    const canManage = canAction("payments", "edit") || canAction("work", "create");

    if (sub === "dashboard") {
      const pkgStats = (list) => {
        let tot = 0; let dn = 0;
        list.forEach((p) => {
          const pd = dlvsAll.filter((d) => d.package_id === p.id);
          if (pd.length) {
            tot += pd.length;
            dn += pd.filter((d) => d.status === "Delivered").length;
          } else {
            const rows = pkhPkgKindCounts(p, dlvsAll);
            tot += rows.reduce((s, r) => s + r.total, 0);
            dn += rows.reduce((s, r) => s + r.done, 0);
          }
        });
        return { tot, dn, pct: tot ? Math.round((dn / tot) * 100) : 0 };
      };
      const postSt = pkgStats(activePost);
      const socialSt = pkgStats(activeSocial);

      const launcherHtml = `<div class="pkh-launcher-grid">
        <div class="pkh-launch-card is-post" data-we-pkg-sub="post">
          <div class="pkh-launch-top">
            <div class="pkh-launch-left">
              <div class="pkh-type-ico post"><i class="fa-solid fa-pen-ruler"></i></div>
              <div>
                <h3>Post Package <span class="we-cat-badge cat-package">${activePost.length} Active</span></h3>
                <p>Fixed bundle for Posts, Reels, Stories &amp; Festival Posts with slot tracking.</p>
              </div>
            </div>
            ${canCreate ? `<button type="button" class="btn btn-primary btn-sm" data-pkh-open-form="PostReel"><i class="fa-solid fa-plus"></i> Add</button>` : ""}
          </div>
          <div class="pkh-launch-foot">
            <div class="pkh-launch-stats">
              <span><b>${postSt.dn}/${postSt.tot}</b> Deliverables</span>
              <span><b>${postAll.length}</b> Total Packs</span>
            </div>
            <span class="pkh-launch-cta">View Post Packages <i class="fa-solid fa-arrow-right"></i></span>
          </div>
        </div>

        <div class="pkh-launch-card is-social" data-we-pkg-sub="social">
          <div class="pkh-launch-top">
            <div class="pkh-launch-left">
              <div class="pkh-type-ico social"><i class="fa-solid fa-share-nodes"></i></div>
              <div>
                <h3>Social Media Handling <span class="we-cat-badge cat-single">${activeSocial.length} Active</span></h3>
                <p>Multi-platform monthly retainers, content calendar, shoots &amp; Meta Ads.</p>
              </div>
            </div>
            ${canCreate ? `<button type="button" class="btn btn-primary btn-sm" data-pkh-open-form="Management"><i class="fa-solid fa-plus"></i> Add</button>` : ""}
          </div>
          <div class="pkh-launch-foot">
            <div class="pkh-launch-stats">
              <span><b>${socialSt.dn}/${socialSt.tot}</b> Monthly Items</span>
              <span><b>${socialAll.length}</b> Total Retainers</span>
            </div>
            <span class="pkh-launch-cta">View Social Handling <i class="fa-solid fa-arrow-right"></i></span>
          </div>
        </div>
      </div>`;

      const daysLeft = (endStr) => {
        if (!endStr) return null;
        const diff = Math.round((new Date(endStr + "T00:00:00Z") - new Date(today + "T00:00:00Z")) / 86400000);
        return Number.isFinite(diff) ? diff : null;
      };
      const upcomingAll = activeAll
        .filter((p) => p.endDate)
        .sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)));

      const renewalRows = (list) => list.slice(0, 4).map((p) => {
        const isSM = p.type === "Management";
        const dLeft = daysLeft(p.endDate);
        const dayLabel = dLeft === null ? "Ongoing" : (dLeft < 0 ? `${Math.abs(dLeft)}d overdue` : dLeft === 0 ? "Ends today" : `${dLeft}d left`);
        const isUrgent = dLeft !== null && dLeft <= 10;
        return `<div class="we-mini-row">
          <div class="we-mini-main">
            <div class="we-mini-title"><b>${escapeHtml(p.businessName || p.clientName)}</b> <span class="we-cat-badge ${isSM ? "cat-single" : "cat-package"}">${isSM ? "Social" : "Post"}</span></div>
            <div class="work-sub">${escapeHtml(p.name)} · Ends ${p.endDate ? fmtDate(p.endDate) : "Soon"}</div>
          </div>
          <div class="we-mini-meta">
            <span class="pkh-days-pill ${isUrgent ? "warn" : ""}">${escapeHtml(dayLabel)}</span>
            ${canManage ? `<button type="button" class="btn ${isUrgent ? "btn-primary" : "btn-outline"} btn-sm" data-we-renew-pkg="${escapeHtml(p.id)}"><i class="fa-solid fa-rotate"></i> Renew</button>` : ""}
            <button type="button" class="btn btn-ghost btn-sm" data-we-open-pkg="${escapeHtml(p.id)}" data-we-pkg-kind="${isSM ? "management" : "packages"}">Open</button>
          </div>
        </div>`;
      }).join("");

      const renewalsHtml = `<div class="card we-dash-panel pkh-dash-panel">
        <div class="we-panel-head"><h3><i class="fa-regular fa-bell"></i> Renewals &amp; Attention Needed</h3><span class="we-id-tag">${expiringList.length} Due Soon</span></div>
        ${expiringList.length
          ? `<div class="we-mini-list">${renewalRows(expiringList)}</div>`
          : `<div class="pkh-healthy-banner">
              <div class="pkh-healthy-ico"><i class="fa-solid fa-circle-check"></i></div>
              <div><strong>All Active Cycles Healthy</strong><small>Koi package next 10 days ma expire nathi thayu.</small></div>
            </div>
            ${upcomingAll.length ? `<div class="pkh-subsec-title">Upcoming Renewal Schedule</div><div class="we-mini-list">${renewalRows(upcomingAll)}</div>` : `<div class="we-panel-empty">No upcoming renewal dates scheduled yet.</div>`}`}
      </div>`;

      const completionHtml = `<div class="card we-dash-panel pkh-dash-panel">
        <div class="we-panel-head"><h3><i class="fa-solid fa-chart-line"></i> Deliverable Completion</h3><span class="we-id-tag">${activeAll.length} Active</span></div>
        <div class="pkh-comp-hero">
          <div class="pkh-comp-hero-top">
            <span>Overall Progress · <b>${totalDone}</b> of <b>${totalDlv}</b> delivered</span>
            <strong>${overallPct}%</strong>
          </div>
          <div class="we-prog-bar pkh-prog-lg"><span style="width:${overallPct}%"></span></div>
        </div>
        ${activeAll.length ? `<div class="we-mini-list">${activeAll.slice(0, 5).map((p) => {
          const isSM = p.type === "Management";
          const rows = pkhPkgKindCounts(p, dlvsAll);
          const tot = dlvsAll.filter((d) => d.package_id === p.id).length || rows.reduce((s, r) => s + r.total, 0);
          const dn = dlvsAll.filter((d) => d.package_id === p.id).length
            ? dlvsAll.filter((d) => d.package_id === p.id && d.status === "Delivered").length
            : rows.reduce((s, r) => s + r.done, 0);
          const pct = tot ? Math.round((dn / tot) * 100) : 0;
          return `<div class="pkh-comp-row" data-we-open-pkg="${escapeHtml(p.id)}" data-we-pkg-kind="${isSM ? "management" : "packages"}">
            <div class="client-avatar sm">${escapeHtml(initials(p.businessName || p.clientName || "PK"))}</div>
            <div class="pkh-comp-body">
              <div class="pkh-comp-title">
                <div style="display:flex;align-items:center;gap:6px;min-width:0">
                  <b>${escapeHtml(p.businessName || p.clientName)}</b>
                  <span class="we-cat-badge ${isSM ? "cat-single" : "cat-package"}">${isSM ? "Social" : "Post"}</span>
                </div>
                <span class="pkh-comp-pct">${dn}/${tot} · ${pct}%</span>
              </div>
              <div class="we-prog-bar"><span style="width:${pct}%"></span></div>
            </div>
          </div>`;
        }).join("")}</div>` : `<div class="we-panel-empty">No active packages yet. Use "+ Add Package" to start.</div>`}
      </div>`;

      bodyEl.innerHTML = tabsHtml + launcherHtml + `<div class="we-dash-grid">${renewalsHtml}${completionHtml}</div>`;
      return;
    }

    if (sub === "post") {
      const visiblePost = filterPkgList(postAll);
      const gridHtml = visiblePost.length
        ? `<div class="pkh-cards-grid">${visiblePost.map((p) => pkhPkgCardHtml(p, dlvsAll)).join("")}</div>`
        : `<div class="card work-empty"><i class="fa-solid fa-pen-ruler"></i><p>No Post Packages match these filters. Click "+ Add Post Package" above to create one.</p></div>`;
      bodyEl.innerHTML = tabsHtml + gridHtml + pkhDeliverablesQueueHtml(filterDlvs("PostReel"), pkgTypeMap, "Post Package");
      return;
    }

    const visibleSocial = filterPkgList(socialAll);
    const smGridHtml = visibleSocial.length
      ? `<div class="pkh-cards-grid">${visibleSocial.map((p) => pkhPkgCardHtml(p, dlvsAll)).join("")}</div>`
      : `<div class="card work-empty"><i class="fa-solid fa-share-nodes"></i><p>No Social Media Handling Packages match these filters. Click "+ Add Social Media Package" above to create one.</p></div>`;
    bodyEl.innerHTML = tabsHtml + smGridHtml + pkhDeliverablesQueueHtml(filterDlvs("Management"), pkgTypeMap, "Social Media");
  }

  function renderWeTeamWorkload(sumEl, bodyEl) {
    const wl = WE.workload || [];
    const totalActive = wl.reduce((s, m) => s + (m.active || 0), 0);
    const totalOverdue = wl.reduce((s, m) => s + (m.overdueWork || 0), 0);
    const totalTasks = wl.reduce((s, m) => s + (m.openTasks || 0), 0);
    sumEl.innerHTML = weSummaryCardsHtml([
      ["Team Members", wl.length, "Active workspace team", "", ""],
      ["Active Assigned Work", totalActive, "In progress + review", "", "teal"],
      ["Overdue Work", totalOverdue, "Needs attention", "overdue", "red"],
      ["Open Linked Tasks", totalTasks, "Tasks across team", "", "blue"]
    ]);

    bodyEl.innerHTML = `<div class="we-wl-grid">${wl.map((m) => {
      const capPct = Math.min(100, Math.round((m.active / 10) * 100));
      return `<div class="card we-wl-card">
        <div class="we-wl-head">
          <div class="we-avatar">${escapeHtml((m.name || "U").slice(0, 2).toUpperCase())}</div>
          <div><h3>${escapeHtml(m.name)}</h3><span class="muted">${escapeHtml(m.role)}</span></div>
          <div class="we-wl-badge">${m.active} active</div>
        </div>
        <div class="we-prog" style="margin:10px 0"><div class="we-prog-bar"><span style="width:${capPct}%"></span></div><small>${m.delivered} delivered</small></div>
        <div class="we-wl-stats">
          <span>In Review: <b>${m.inReview}</b></span>
          <span>Revision: <b>${m.revision}</b></span>
          <span class="${m.overdueWork ? "text-red" : ""}">Overdue: <b>${m.overdueWork}</b></span>
          <span>Open Tasks: <b>${m.openTasks}</b></span>
        </div>
        <div class="we-mini-list" style="margin-top:10px">
          ${(m.items || []).length ? m.items.map(weMiniWorkRow).join("") : `<div class="we-panel-empty">No active work assigned</div>`}
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  function renderWeKanban(sumEl, bodyEl) {
    const list = WE.items || [];
    sumEl.innerHTML = weSummaryCardsHtml([
      ["Total Board Items", list.length, "Across 8 stages", "", ""],
      ["Designing / Editing", list.filter((w) => w.status === "Designing / Editing").length, "Active production", "Designing / Editing", "teal"],
      ["In Review", list.filter((w) => ["Internal Review", "Client Review"].includes(w.status)).length, "QA + Client approval", "Client Review", "blue"],
      ["Delivered", list.filter((w) => w.status === "Delivered").length, "Completed", "Delivered", "green"]
    ]);

    const canEdit = canAction("work", "edit");
    bodyEl.innerHTML = `<div class="we-kanban">${WE_STAGES.map((stage) => {
      const cards = list.filter((w) => w.status === stage);
      return `<section class="we-kanban-col">
        <div class="we-kanban-head"><h4>${escapeHtml(stage)}</h4><span>${cards.length}</span></div>
        <div class="we-kanban-cards">${cards.length ? cards.map((w) => `
          <article class="we-k-card ${w.overdue ? "is-overdue" : ""}">
            <div class="we-k-top">
              <span class="we-id-tag">${escapeHtml(w.id)}</span>
              <span class="we-pri ${wePriClass(w.priority)}">${escapeHtml(w.priority)}</span>
            </div>
            <button type="button" class="we-k-title" data-we-open="${escapeHtml(w.id)}">${escapeHtml(w.title)}</button>
            <div class="work-sub">${escapeHtml(w.clientName || (w.category === "internal" ? "Internal Work" : "—"))} · ${escapeHtml(w.workType || w.category)}</div>
            <div class="we-k-foot">
              <span>${w.dueDate ? fmtDate(w.dueDate) : "No due"}</span>
              ${canEdit ? `<select class="we-inline-stage" data-we-stage="${escapeHtml(w.id)}" title="Move stage">${WE_STAGES.map((st) => `<option value="${st}" ${st === w.status ? "selected" : ""}>${st}</option>`).join("")}</select>` : ""}
            </div>
          </article>`).join("") : `<div class="we-panel-empty">Empty</div>`}</div>
      </section>`;
    }).join("")}</div>`;
  }

  function renderWeReports(sumEl, bodyEl) {
    const r = WE.reports || {};
    sumEl.innerHTML = weSummaryCardsHtml([
      ["Total Work Volume", r.total || 0, "Visible to role", "", ""],
      ["Delivered Work", r.deliveredCount || 0, "Completed", "", "green"],
      ["Overdue Work", r.overdueCount || 0, "Past due date", "", "red"],
      ["Active Clients", (r.byClient || []).length, "Clients served", "", "teal"]
    ]);

    const barCard = (title, rows) => `<div class="card we-report-card">
      <h3>${escapeHtml(title)}</h3>
      ${(rows || []).length ? rows.slice(0, 10).map((x) => {
        const pct = r.total ? Math.round((x.total / r.total) * 100) : 0;
        return `<div class="we-rep-row">
          <div class="we-rep-lbl"><span>${escapeHtml(x.label)}</span><b>${x.total}</b></div>
          <div class="we-prog-bar"><span style="width:${pct}%"></span></div>
          ${x.delivered !== undefined ? `<small class="muted">${x.delivered} delivered · ${x.overdue || 0} overdue</small>` : ""}
        </div>`;
      }).join("") : `<p class="muted">No records yet.</p>`}
    </div>`;

    bodyEl.innerHTML = `<div class="we-report-grid">
      ${barCard("Work by Category", r.byCategory)}
      ${barCard("Work by Status", r.byStatus)}
      ${barCard("Work by Client", r.byClient)}
      ${barCard("Work by Team Member", r.byMember)}
      ${barCard("Monthly Work Volume", r.monthlyVolume)}
    </div>
    <div class="we-dash-grid" style="margin-top:16px">
      <div class="card we-dash-panel"><div class="we-panel-head"><h3>Delivered Work (${(r.deliveredWork || []).length})</h3></div><div class="we-mini-list">${(r.deliveredWork || []).slice(0, 12).map(weMiniWorkRow).join("") || `<div class="we-panel-empty">No delivered work yet.</div>`}</div></div>
      <div class="card we-dash-panel"><div class="we-panel-head"><h3>Overdue Work (${(r.overdueWork || []).length})</h3></div><div class="we-mini-list">${(r.overdueWork || []).slice(0, 12).map(weMiniWorkRow).join("") || `<div class="we-panel-empty">No overdue work.</div>`}</div></div>
    </div>`;
  }

  /* ---------------- Universal Work Detail Page ------------------------- */
  async function renderWorkDetailPage(workId) {
    const page = $("#workDetailPage");
    if (!page) return;
    page.innerHTML = `<div class="we-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading ${escapeHtml(workId)}…</div>`;
    try {
      await weEnsureMeta();
      WE.detail = await Api.workEngineDetail(workId);
      drawWorkDetail();
    } catch (e) {
      page.innerHTML = `<div class="card work-empty"><i class="fa-solid fa-lock"></i><p>${escapeHtml(e.message)}</p><button type="button" class="btn btn-primary btn-sm" id="weBackFromErr">Back to Work Hub</button></div>`;
      $("#weBackFromErr")?.addEventListener("click", () => { window.location.hash = "work/all"; setActiveView("work", "all"); });
    }
  }

  function drawWorkDetail() {
    const page = $("#workDetailPage");
    const d = WE.detail;
    if (!page || !d?.work) return;
    const w = d.work;
    const canEdit = canAction("work", "edit");
    const canManage = WE.meta?.canManage || canAction("work", "manage");
    const showMoney = can("payments");
    const tab = WE.detailTab || "overview";

    const stepper = `<div class="we-stepper">${WE_STAGES.map((st, idx) => {
      const curIdx = WE_STAGES.indexOf(w.status);
      const cls = st === w.status ? "current" : (idx < curIdx ? "done" : "");
      return `<button type="button" class="we-step ${cls}" ${canEdit ? `data-wd-stage="${st}"` : "disabled"}><span>${idx + 1}</span>${escapeHtml(st)}</button>`;
    }).join("")}</div>`;

    let tabBody = "";
    if (tab === "overview") {
      const members = WE.meta?.members || [];
      const assignedIds = new Set((w.assignments || []).map((a) => String(a.userId)));
      tabBody = `<div class="we-detail-grid">
        <div class="card we-dash-panel">
          <h3>Brief &amp; Specifications</h3>
          <p class="we-prose">${escapeHtml(w.description || "No description provided.")}</p>
          ${w.internalNotes ? `<h4 style="margin-top:14px">Internal Notes</h4><p class="we-prose muted">${escapeHtml(w.internalNotes)}</p>` : ""}
          <div class="we-links-row">
            ${w.canvaLink ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(w.canvaLink)}" target="_blank" rel="noopener"><i class="fa-solid fa-palette"></i> Open Canva</a>` : ""}
            ${w.driveLink ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(w.driveLink)}" target="_blank" rel="noopener"><i class="fa-brands fa-google-drive"></i> Open Drive</a>` : ""}
            ${w.oneTimeJobId ? `<span class="badge badge-info">Linked Job: ${escapeHtml(w.oneTimeJobId)}</span>` : ""}
            ${w.packageId ? `<span class="badge badge-info">Package: ${escapeHtml(w.packageId)}</span>` : ""}
          </div>
        </div>
        <div class="card we-dash-panel">
          <h3>Assigned Team Members</h3>
          <div class="we-assignee-picker">${members.map((m) => `
            <label class="we-chk-pill"><input type="checkbox" name="wdAssignee" value="${escapeHtml(m.id)}" ${assignedIds.has(String(m.id)) ? "checked" : ""} ${canEdit ? "" : "disabled"}><span>${escapeHtml(m.name)} <small>(${escapeHtml(m.role)})</small></span></label>`).join("")}
          </div>
          ${canEdit ? `<button type="button" class="btn btn-primary btn-sm" style="margin-top:12px" id="wdSaveAssignBtn"><i class="fa-solid fa-users"></i> Save Assignments</button>` : ""}
        </div>
      </div>`;
    } else if (tab === "tasks") {
      const members = WE.meta?.members || [];
      tabBody = `<div class="card we-dash-panel">
        <div class="we-panel-head"><h3>Linked Tasks (${(d.tasks || []).length})</h3><span class="muted">Synced with My Tasks &amp; Calendar — no duplicates</span></div>
        ${canAction("tasks", "create") ? `<form id="wdAddTaskForm" class="we-inline-form">
          <input type="text" id="wdTaskTitle" required placeholder="Task title (appears in My Tasks & Calendar)…" />
          <select id="wdTaskAssignee">${members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join("")}</select>
          <select id="wdTaskPriority"><option>Medium</option><option>Urgent</option><option>High</option><option>Low</option></select>
          <input type="date" id="wdTaskDue" />
          <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> Add Task</button>
        </form>` : ""}
        <div class="table-scroll" style="margin-top:12px"><table class="work-table">
          <thead><tr><th>Task</th><th>Assignee</th><th>Priority</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>${(d.tasks || []).length ? d.tasks.map((t) => `<tr>
            <td><b>${escapeHtml(t.title)}</b></td>
            <td>${escapeHtml(t.assignedToName || "—")}</td>
            <td>${escapeHtml(t.priority)}</td>
            <td>${t.dueDate ? fmtDate(t.dueDate) : "—"}</td>
            <td><select class="we-inline-stage" data-wd-task-status="${escapeHtml(t.id)}">${["Open", "In Progress", "Review", "Done"].map((s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
          </tr>`).join("") : `<tr><td colspan="5" class="muted">No tasks added to this work yet.</td></tr>`}</tbody>
        </table></div>
      </div>`;
    } else if (tab === "files") {
      tabBody = `<div class="card we-dash-panel">
        <div class="we-panel-head"><h3>Files &amp; Links (${(d.files || []).length})</h3></div>
        ${canEdit ? `<form id="wdAddFileForm" class="we-inline-form">
          <select id="wdFileCat"><option value="reference">Reference File</option><option value="working">Working File</option><option value="final">Final Deliverable</option><option value="link">Canva / Drive Link</option></select>
          <input type="text" id="wdFileTitle" placeholder="Title (e.g., Final Reel v2)" />
          <input type="url" id="wdFileUrl" placeholder="Paste URL (Canva / Drive) OR choose file →" />
          <input type="file" id="wdFileUpload" accept="image/*,.pdf,.mp4,.mov,.zip,.docx,.xlsx,.txt" />
          <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-upload"></i> Add</button>
        </form>` : ""}
        <div class="we-files-grid">${(d.files || []).length ? d.files.map((f) => {
          const isImg = (f.mime || "").startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(f.fileUrl);
          return `<div class="we-file-card">
            ${isImg ? `<a href="${escapeHtml(f.fileUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(f.fileUrl)}" alt="${escapeHtml(f.title)}" class="we-file-thumb"></a>` : `<div class="we-file-icon"><i class="fa-solid ${f.linkType === "canva" ? "fa-palette" : f.linkType === "drive" ? "fa-brands fa-google-drive" : "fa-file-lines"}"></i></div>`}
            <div class="we-file-meta">
              <span class="badge">${escapeHtml(f.category)}</span>
              <a href="${escapeHtml(f.fileUrl)}" target="_blank" rel="noopener"><b>${escapeHtml(f.title)}</b></a>
              <small class="muted">${escapeHtml(f.uploadedByName || "Team")} · ${fmtDateTime(f.createdAt)}</small>
            </div>
            ${canAction("work", "delete") ? `<button type="button" class="icon-btn-sm" data-wd-del-file="${escapeHtml(f.id)}"><i class="fa-solid fa-trash"></i></button>` : ""}
          </div>`;
        }).join("") : `<div class="we-panel-empty">No files or links uploaded yet.</div>`}</div>
      </div>`;
    } else if (tab === "revisions") {
      const members = WE.meta?.members || [];
      tabBody = `<div class="card we-dash-panel">
        <div class="we-panel-head"><h3>Revisions History (${(d.revisions || []).length})</h3><span class="badge badge-success">Unlimited Revisions Policy</span></div>
        ${canEdit ? `<form id="wdAddRevForm" class="we-rev-form">
          <textarea id="wdRevDesc" rows="2" required placeholder="Describe what needs revision (no limit on revision rounds)…"></textarea>
          <div class="we-inline-form">
            <select id="wdRevAssignee"><option value="">Assign to member (optional)</option>${members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join("")}</select>
            <input type="file" id="wdRevFile" accept="image/*,.pdf,.mp4,.zip" />
            <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-code-branch"></i> Log Revision</button>
          </div>
        </form>` : ""}
        <div class="we-rev-list">${(d.revisions || []).length ? d.revisions.map((r) => `
          <div class="we-rev-card">
            <div class="we-rev-top">
              <b>Revision #${r.revisionNumber}</b>
              <span class="badge ${r.status === "Resolved" || r.status === "Closed" ? "badge-success" : "badge-warning"}">${escapeHtml(r.status)}</span>
              <small class="muted">By ${escapeHtml(r.requestedByName || "Team")}${r.assignedToName ? ` · Assigned: ${escapeHtml(r.assignedToName)}` : ""} · ${fmtDateTime(r.createdAt)}</small>
            </div>
            <p>${escapeHtml(r.description)}</p>
            ${r.attachmentUrl ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(r.attachmentUrl)}" target="_blank" rel="noopener"><i class="fa-solid fa-paperclip"></i> ${escapeHtml(r.attachmentName || "Attachment")}</a>` : ""}
            ${canEdit && r.status !== "Resolved" ? `<button type="button" class="btn btn-outline btn-sm" data-wd-resolve-rev="${escapeHtml(r.id)}"><i class="fa-solid fa-check"></i> Mark Resolved</button>` : ""}
          </div>`).join("") : `<div class="we-panel-empty">No revisions logged yet.</div>`}</div>
      </div>`;
    } else if (tab === "approvals") {
      tabBody = `<div class="card we-dash-panel">
        <div class="we-panel-head"><h3>Approvals (${(d.approvals || []).length})</h3><span class="muted">Authorized Managers / Owners only</span></div>
        ${canManage ? `<form id="wdApproveForm" class="we-inline-form">
          <select id="wdAprStage"><option>Internal Review</option><option>Client Review</option></select>
          <select id="wdAprDecision"><option>Approved</option><option>Revision Requested</option><option>Rejected</option></select>
          <input type="text" id="wdAprComment" placeholder="Reviewer comments / client feedback…" />
          <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-stamp"></i> Submit Decision</button>
        </form>` : `<p class="muted">Only authorized Managers or Owners can submit final approval decisions.</p>`}
        <div class="we-rev-list" style="margin-top:12px">${(d.approvals || []).length ? d.approvals.map((a) => `
          <div class="we-rev-card">
            <div class="we-rev-top">
              <b>${escapeHtml(a.stage)}</b>
              <span class="badge ${a.decision === "Approved" ? "badge-success" : "badge-danger"}">${escapeHtml(a.decision)}</span>
              <small class="muted">By ${escapeHtml(a.reviewerName)} · ${fmtDateTime(a.createdAt)}</small>
            </div>
            ${a.comments ? `<p>${escapeHtml(a.comments)}</p>` : ""}
          </div>`).join("") : `<div class="we-panel-empty">No approval decisions recorded yet.</div>`}</div>
      </div>`;
    } else if (tab === "activity") {
      tabBody = `<div class="card we-dash-panel"><h3>Activity Timeline</h3>
        <div class="we-act-feed">${(d.activity || []).map((a) => `
          <div class="we-act-row"><div class="we-act-dot"></div><div><div><b>${escapeHtml(a.actorName || "System")}</b> — ${escapeHtml(a.summary)}</div><small class="muted">${fmtDateTime(a.createdAt)}</small></div></div>`).join("") || `<div class="we-panel-empty">No activity yet.</div>`}</div>
      </div>`;
    } else if (tab === "payments") {
      const p = d.payment;
      if (!showMoney) {
        tabBody = `<div class="card work-empty"><i class="fa-solid fa-eye-slash"></i><p>You do not have Payments view permission.</p></div>`;
      } else if (!p) {
        tabBody = `<div class="card work-empty"><i class="fa-solid fa-indian-rupee-sign"></i><p>${w.category === "internal" ? "Internal agency work does not create client payment records." : "Free Work (₹0) — no unnecessary payment record created."}</p></div>`;
      } else {
        tabBody = `<div class="card we-dash-panel">
          <div class="we-panel-head"><h3>Linked Payment (${escapeHtml(p.paymentId || p.sourceId)})</h3><span class="badge">${escapeHtml(p.paymentStatus)}</span></div>
          <div class="we-pay-stats">
            <div><span>Total Amount</span><b>${fmtMoney(p.totalAmount)}</b></div>
            <div><span>Paid</span><b class="text-green">${fmtMoney(p.paidAmount)}</b></div>
            <div><span>Pending</span><b class="${p.pendingAmount > 0 ? "text-red" : ""}">${fmtMoney(p.pendingAmount)}</b></div>
          </div>
          ${p.sourceType === "one-time-job" && canAction("payments", "create") ? `<form id="wdAddPayForm" class="we-inline-form" style="margin-top:12px">
            <input type="number" id="wdPayAmt" min="1" step="0.01" required placeholder="Amount (₹)" />
            <input type="date" id="wdPayDate" value="${new Date().toISOString().slice(0, 10)}" />
            <input type="text" id="wdPayType" value="UPI" placeholder="Mode (UPI/Cash/Bank)" />
            <input type="text" id="wdPayNote" placeholder="Payment note" />
            <button type="submit" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> Record Payment</button>
          </form>` : ""}
          <div class="table-scroll" style="margin-top:12px"><table class="work-table">
            <thead><tr><th>Date</th><th>Amount</th><th>Mode</th><th>Note</th></tr></thead>
            <tbody>${(p.history || []).length ? p.history.map((h) => `<tr><td>${fmtDate(h.date)}</td><td><b>${fmtMoney(h.amount)}</b></td><td>${escapeHtml(h.type || "UPI")}</td><td>${escapeHtml(h.note || "—")}</td></tr>`).join("") : `<tr><td colspan="4" class="muted">No installments recorded yet.</td></tr>`}</tbody>
          </table></div>
        </div>`;
      }
    }

    const tabsList = [
      ["overview", "Overview", "fa-circle-info"],
      ["tasks", `Tasks (${(d.tasks || []).length})`, "fa-list-check"],
      ["files", `Files (${(d.files || []).length})`, "fa-folder-open"],
      ["revisions", `Revisions (${(d.revisions || []).length})`, "fa-code-branch"],
      ["approvals", `Approvals (${(d.approvals || []).length})`, "fa-stamp"],
      ["activity", "Activity", "fa-clock-rotate-left"],
      ["payments", "Payments", "fa-indian-rupee-sign"]
    ];

    page.innerHTML = `
      <div class="we-detail-head card">
        <div class="we-detail-top">
          <button type="button" class="btn btn-ghost btn-sm" id="wdBackBtn"><i class="fa-solid fa-arrow-left"></i> Back to Work</button>
          <div class="we-detail-actions">
            ${canEdit ? `<button type="button" class="btn btn-outline btn-sm" data-we-edit="${escapeHtml(w.id)}"><i class="fa-solid fa-pen"></i> Edit Work</button>` : ""}
          </div>
        </div>
        <div class="we-detail-title-row">
          <div>
            <div class="we-detail-badges">
              <span class="we-id-tag">${escapeHtml(w.id)}</span>
              <span class="we-cat-badge cat-${w.category}">${escapeHtml(WE_CAT_LABEL[w.category] || w.category)}</span>
              <span class="we-badge ${weStageClass(w.status)}">${escapeHtml(w.status)}</span>
              <span class="we-pri ${wePriClass(w.priority)}">${escapeHtml(w.priority)}</span>
            </div>
            <h1>${escapeHtml(w.title)}</h1>
            <p class="muted">${w.clientName ? `Client: <b>${escapeHtml(w.clientName)}</b>` : "Agency Internal"} · Type: ${escapeHtml(w.workType || "—")} · Start: ${w.startDate ? fmtDate(w.startDate) : "—"} · Due: ${w.dueDate ? fmtDate(w.dueDate) : "—"} · Progress: <b>${w.progress}%</b></p>
          </div>
          ${showMoney ? `<div class="we-detail-price">${w.amount > 0 ? `<small>Value / Payment</small><strong>${fmtMoney(w.amount)}</strong><span>${escapeHtml(w.paymentStatus)}</span>` : `<small>Billing</small><strong>₹0</strong><span>${w.category === "package" ? "Package Included" : "Free / No Charge"}</span>`}</div>` : ""}
        </div>
        ${stepper}
        <div class="we-detail-tabs">${tabsList.map(([id, label, icon]) => `<button type="button" class="we-dtab ${tab === id ? "active" : ""}" data-wd-tab="${id}"><i class="fa-solid ${icon}"></i> ${escapeHtml(label)}</button>`).join("")}</div>
      </div>
      <div class="we-detail-body">${tabBody}</div>`;
  }

  /* ---------------- Add / Edit Single & Internal Work Modal ----------- */
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve({ fileName: file.name, dataUrl: fr.result });
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  async function openWorkEngineModal(defaultCat = "single", existing = null) {
    await weEnsureMeta();
    WE.pendingFiles = [];
    const cat = existing ? existing.category : (defaultCat === "internal" ? "internal" : "single");
    $("#weEditId").value = existing ? existing.id : "";
    $("#weOneTimeJobId").value = existing?.oneTimeJobId || "";
    $("#weModalTitle").textContent = existing ? `Edit ${WE_CAT_LABEL[cat]}` : (cat === "internal" ? "Add Internal Work" : "Add Single Work");
    $("#weCatSwitch").hidden = !!existing;
    setWeModalCategory(cat, existing);

    const clients = WE.meta?.clients || [];
    $("#weClientSelect").innerHTML = `<option value="">${cat === "internal" ? "Optional Client (Agency-wide)…" : "Select Client…"}</option>` +
      clients.map((c) => `<option value="${escapeHtml(c.clientKey)}">${escapeHtml(c.clientName)}${c.businessName ? ` (${escapeHtml(c.businessName)})` : ""}</option>`).join("");
    $("#weClientSelect").value = existing?.clientKey || existing?.clientId || "";

    const assignedSet = new Set((existing?.assignments || []).map((a) => String(a.userId)));
    const members = WE.meta?.members || [];
    $("#weAssigneePicker").innerHTML = members.map((m) => `
      <label class="we-chk-pill"><input type="checkbox" name="weAssignee" value="${escapeHtml(m.id)}" ${assignedSet.has(String(m.id)) ? "checked" : ""}><span>${escapeHtml(m.name)} <small>(${escapeHtml(m.role)})</small></span></label>`).join("") || `<span class="muted">No active team members</span>`;

    $("#weTitle").value = existing?.title || "";
    $("#weProjectGroup").value = existing?.projectGroup || "";
    $("#weStatus").value = existing?.status || "Brief Received";
    $("#wePriority").value = existing?.priority || "Medium";
    $("#weStartDate").value = existing?.startDate || new Date().toISOString().slice(0, 10);
    $("#weDueDate").value = existing?.dueDate || "";
    $("#weDescription").value = existing?.description || "";
    $("#weCanvaLink").value = existing?.canvaLink || "";
    $("#weDriveLink").value = existing?.driveLink || "";
    $("#weInternalNotes").value = existing?.internalNotes || "";
    $("#weRefFilesInput").value = "";
    $("#weRefFilesPreview").innerHTML = "";

    const showMoney = can("payments") && cat !== "internal";
    $("#weAmountGroup").hidden = !showMoney;
    $("#wePayStatusGroup").hidden = !showMoney;
    $("#weAmount").value = existing?.amount ?? 0;
    $("#wePaymentStatus").value = existing?.paymentStatus || (Number($("#weAmount").value) > 0 ? "Pending" : "Free");

    const isEditMode = !!existing;
    ["#weCanvaWrap", "#weDriveWrap", "#weRefUploadWrap", "#weInternalNotesWrap"].forEach((sel) => {
      if ($(sel)) $(sel).hidden = !isEditMode;
    });

    $("#workEngineModalOverlay").hidden = false;
  }

  function setWeModalCategory(cat, existing = null) {
    $("#weCategory").value = cat;
    $$("#weCatSwitch .we-cat-pill").forEach((b) => b.classList.toggle("active", b.dataset.wecat === cat));
    const types = cat === "internal" ? (WE.meta?.internalTypes || []) : (WE.meta?.singleTypes || []);
    $("#weWorkType").innerHTML = types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
    if (existing?.workType && types.includes(existing.workType)) $("#weWorkType").value = existing.workType;
    $("#weProjectGroupWrap").hidden = cat !== "internal";
    $("#weClientReq").textContent = cat === "single" ? "*" : "(Optional)";
    const showMoney = can("payments") && cat !== "internal";
    $("#weAmountGroup").hidden = !showMoney;
    $("#wePayStatusGroup").hidden = !showMoney;
  }

  /* ---------------- Packages Hub: Type Chooser & Adaptive Smart Modal -------- */
  const PKS_SCOPE_OPTIONS = [
    "Content Creation", "Publishing & Scheduling", "Story Updates",
    "Reel Editing", "Shoot Planning", "Monthly Reporting"
  ];
  const PKS_PLATFORMS = ["Instagram", "Facebook", "YouTube Shorts", "LinkedIn", "Google Business"];

  function pksCalcEndDate(startStr, cycle) {
    if (!startStr) return "";
    const d = new Date(startStr + "T00:00:00Z");
    if (Number.isNaN(d.getTime())) return "";
    const months = cycle === "Quarterly" ? 3 : 1;
    d.setUTCMonth(d.getUTCMonth() + months);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  function pksApplyClientMatch(rec) {
    if (!rec) return;
    if ($("#pksClientId")) $("#pksClientId").value = rec.clientId || "";
    const badge = $("#pksClientIdBadge");
    if (badge) {
      badge.textContent = rec.clientId || "";
      badge.hidden = !rec.clientId;
    }
    if (rec.businessName && $("#pksBusinessName")) $("#pksBusinessName").value = rec.businessName;
    if (rec.clientName && $("#pksClientName")) $("#pksClientName").value = rec.clientName;
    if (rec.mobile && $("#pksMobile")) $("#pksMobile").value = rec.mobile;
    if (rec.instagram && $("#pksInstagram")) $("#pksInstagram").value = rec.instagram;
  }

  function pksPopulateClientDirectory() {
    const dir = paymentClientDirectory();
    const sel = $("#pksClientQuick");
    if (sel) {
      sel.innerHTML = `<option value="">Search or choose client… (or enter new below)</option>` + dir.map((c) => {
        const main = c.businessName ? `${c.businessName} — ${c.clientName || c.mobile}` : (c.clientName || c.mobile);
        const sub = [c.clientId, c.mobile, c.instagram].filter(Boolean).join(" · ");
        return `<option value="${escapeHtml(c.key)}">${escapeHtml(main)}${sub ? ` (${escapeHtml(sub)})` : ""}</option>`;
      }).join("");
    }
    const dl = $("#pksBusinessList");
    if (dl) {
      const seen = new Set();
      dl.innerHTML = dir.filter((c) => c.businessName && !seen.has(c.businessName.toLowerCase()) && seen.add(c.businessName.toLowerCase()))
        .map((c) => `<option value="${escapeHtml(c.businessName)}">${escapeHtml([c.clientName, c.mobile, c.clientId].filter(Boolean).join(" · "))}</option>`).join("");
    }
  }

  function pksUpdatePostTotalPill() {
    const total = (Number($("#pksPostsCount")?.value) || 0)
      + (Number($("#pksReelsCount")?.value) || 0)
      + (Number($("#pksStoriesCount")?.value) || 0)
      + (Number($("#pksFestCount")?.value) || 0);
    if ($("#pksPostTotalPill")) $("#pksPostTotalPill").textContent = `Total: ${total} Deliverables`;
  }

  function pksUpdateSocialRollupPill() {
    const active = WE.pksPlatforms || [];
    const p = active.reduce((s, x) => s + (Number(x.posts) || 0), 0);
    const r = active.reduce((s, x) => s + (Number(x.reels) || 0), 0);
    const st = active.reduce((s, x) => s + (Number(x.stories) || 0), 0);
    if ($("#pksSmTotalPill")) $("#pksSmTotalPill").textContent = `${p} Posts · ${r} Reels · ${st} Stories / mo`;
  }

  function pksRenderScopes() {
    const row = $("#pksScopeRow");
    if (!row) return;
    row.innerHTML = PKS_SCOPE_OPTIONS.map((sc) => {
      const active = (WE.pksScopes || []).includes(sc);
      return `<button type="button" class="pkh-chip ${active ? "active" : ""}" data-pks-scope="${escapeHtml(sc)}"><i class="fa-solid ${active ? "fa-check" : "fa-plus"}"></i> ${escapeHtml(sc)}</button>`;
    }).join("");
  }

  function pksRenderPlatformMatrix() {
    const chips = $("#pksPlatChips");
    const box = $("#pksPlatMatrix");
    if (chips) {
      chips.innerHTML = PKS_PLATFORMS.map((name) => {
        const active = (WE.pksPlatforms || []).some((x) => x.name === name);
        return `<button type="button" class="pkh-chip ${active ? "active" : ""}" data-pks-plat="${escapeHtml(name)}"><i class="fa-solid ${active ? "fa-check" : "fa-plus"}"></i> ${escapeHtml(name)}</button>`;
      }).join("");
    }
    if (!box) return;
    const plats = WE.pksPlatforms || [];
    if (!plats.length) {
      box.innerHTML = `<p class="muted" style="margin:8px 0">Select at least one platform chip above to set monthly targets.</p>`;
      pksUpdateSocialRollupPill();
      return;
    }
    box.innerHTML = `<div class="table-scroll"><table class="pkh-plat-table">
      <thead><tr><th>Platform</th><th>Handle / URL</th><th style="width:72px">Posts</th><th style="width:72px">Reels</th><th style="width:72px">Stories</th></tr></thead>
      <tbody>${plats.map((p, idx) => `<tr data-pks-pidx="${idx}">
        <td><b>${escapeHtml(p.name)}</b></td>
        <td><input type="text" class="pks-phandle" value="${escapeHtml(p.handle || "")}" placeholder="@handle" /></td>
        <td><input type="number" min="0" class="pks-pposts" value="${Number(p.posts) || 0}" /></td>
        <td><input type="number" min="0" class="pks-preels" value="${Number(p.reels) || 0}" /></td>
        <td><input type="number" min="0" class="pks-pstories" value="${Number(p.stories) || 0}" /></td>
      </tr>`).join("")}</tbody>
    </table></div>`;
    pksUpdateSocialRollupPill();
  }

  function setPksModalType(type) {
    const norm = type === "Management" ? "Management" : "PostReel";
    const isSM = norm === "Management";
    if ($("#pksType")) $("#pksType").value = norm;
    $$("#pksTypeSwitch .we-cat-pill").forEach((b) => b.classList.toggle("active", b.dataset.pksType === norm));
    if ($("#pksPostBuilder")) $("#pksPostBuilder").hidden = isSM;
    if ($("#pksSocialBuilder")) $("#pksSocialBuilder").hidden = !isSM;
    const isEdit = !!$("#pksEditId")?.value;
    if ($("#pksModalTitle")) {
      $("#pksModalTitle").textContent = isEdit
        ? (isSM ? "Edit Social Media Handling" : "Edit Post Package")
        : (isSM ? "Add Social Media Handling" : "Add Post Package");
    }
    if ($("#pksModalSubtitle")) {
      $("#pksModalSubtitle").textContent = isSM
        ? "Configure platforms, monthly publishing targets & ad management."
        : "Configure Posts, Reels, Stories & Festival Posts deliverables.";
    }
    if ($("#pksName")) {
      $("#pksName").placeholder = isSM ? "e.g. Full Instagram & YouTube Handling" : "e.g. Monthly 12 Posts + 4 Reels Pack";
    }
  }

  function openPkgTypePicker() {
    if ($("#pkgTypePickerOverlay")) $("#pkgTypePickerOverlay").hidden = false;
  }

  async function openPkgSmartModal(type = "PostReel", existing = null) {
    if (can("clients") && (!state.clients || !state.clients.length)) {
      try { state.clients = await Api.getClients("all"); } catch (_) {}
    }
    if (can("payments") && (!state.payments || !state.payments.length)) {
      try { state.payments = await Api.getPayments(); } catch (_) {}
    }
    pksPopulateClientDirectory();

    const pkgType = existing ? (existing.type === "Management" ? "Management" : "PostReel") : (type === "Management" ? "Management" : "PostReel");
    $("#pksForm")?.reset();
    $("#pksEditId").value = existing?.id || "";
    $("#pksTypeSwitch").hidden = !!existing;
    $("#pksClientId").value = existing?.clientId || "";
    if ($("#pksClientIdBadge")) {
      $("#pksClientIdBadge").textContent = existing?.clientId || "";
      $("#pksClientIdBadge").hidden = !existing?.clientId;
    }
    $("#pksBusinessName").value = existing?.businessName || "";
    $("#pksClientName").value = existing?.clientName || "";
    $("#pksMobile").value = existing?.clientMobile || "";
    $("#pksInstagram").value = existing?.instagram || "";
    $("#pksName").value = existing?.name || "";
    $("#pksCycle").value = existing?.billingCycle || "Monthly";
    $("#pksStatus").value = existing?.status || "Active";
    const startVal = existing?.startDate || todayStr();
    $("#pksStart").value = startVal;
    $("#pksEnd").value = existing?.endDate || pksCalcEndDate(startVal, $("#pksCycle").value);
    $("#pksEnd").dataset.manual = existing?.endDate ? "1" : "";
    const showMoney = can("payments");
    if ($("#pksAmountGroup")) $("#pksAmountGroup").hidden = !showMoney;
    if ($("#pksAmount")) $("#pksAmount").value = existing ? (Number(existing.totalAmount) || 0) : 0;
    $("#pksManager").value = existing?.accountManager || state.user?.name || "";
    $("#pksNotes").value = existing?.notes || "";

    // Post builder values
    $("#pksPostsCount").value = existing ? (Number(existing.posts?.total) || 0) : 12;
    $("#pksPostsCycle").value = existing?.posts?.cycle || "Month";
    $("#pksReelsCount").value = existing ? (Number(existing.reels?.total) || 0) : 4;
    $("#pksReelsCycle").value = existing?.reels?.cycle || "Month";
    $("#pksStoriesCount").value = existing ? (Number(existing.stories?.total) || 0) : 4;
    $("#pksStoriesCycle").value = existing?.stories?.cycle || "Month";
    $("#pksFestCount").value = existing ? (Number(existing.festivalPosts?.total) || 0) : 0;
    $("#pksFestCycle").value = existing?.festivalPosts?.cycle || "Month";
    $("#pksAutoGen").checked = existing ? existing.autoGenerateDeliverables !== false : true;
    pksUpdatePostTotalPill();

    // Social handling builder values
    WE.pksScopes = existing && Array.isArray(existing.handlingScopes) && existing.handlingScopes.length
      ? [...existing.handlingScopes]
      : ["Content Creation", "Publishing & Scheduling"];
    WE.pksPlatforms = existing && Array.isArray(existing.platforms) && existing.platforms.length
      ? existing.platforms.map((pl) => ({
          name: pl.name,
          active: pl.active !== false,
          handle: pl.handle || "",
          posts: Number(pl.posts) || 0,
          reels: Number(pl.reels) || 0,
          stories: Number(pl.stories) || 0
        }))
      : [{ name: "Instagram", active: true, handle: existing?.instagram || "", posts: 12, reels: 4, stories: 15 }];
    pksRenderScopes();
    pksRenderPlatformMatrix();

    const adsOn = !!existing?.adsIncluded;
    $("#pksAdsIncluded").checked = adsOn;
    $("#pksAdsFields").hidden = !adsOn;
    $("#pksClientAdBudget").value = Number(existing?.clientAdBudget) || 0;
    $("#pksAgencyAdFee").value = Number(existing?.agencyAdFee) || 0;

    setPksModalType(pkgType);
    if ($("#pkgTypePickerOverlay")) $("#pkgTypePickerOverlay").hidden = true;
    if ($("#pkgSmartModalOverlay")) $("#pkgSmartModalOverlay").hidden = false;
  }

  function initWorkEngineUI() {
    $("#workAddSingleBtn")?.addEventListener("click", () => {
      if (state.workTab === "package") {
        if (WE.pkgSubTab === "post") openPkgSmartModal("PostReel");
        else if (WE.pkgSubTab === "social") openPkgSmartModal("Management");
        else openPkgTypePicker();
        return;
      }
      openWorkEngineModal(state.workTab === "internal" ? "internal" : "single");
    });
    $("#workPkgAddSmBtn")?.addEventListener("click", () => openPkgSmartModal("Management"));
    $("#workPkgAddPostBtn")?.addEventListener("click", () => openPkgSmartModal("PostReel"));
    $("#closePkgTypePicker")?.addEventListener("click", () => { $("#pkgTypePickerOverlay").hidden = true; });
    $("#pkgTypePickerOverlay")?.addEventListener("click", (e) => {
      if (e.target.id === "pkgTypePickerOverlay") { $("#pkgTypePickerOverlay").hidden = true; return; }
      const pick = e.target.closest("[data-pkh-choose]");
      if (pick) openPkgSmartModal(pick.dataset.pkhChoose);
    });
    $("#closePksModal")?.addEventListener("click", () => { $("#pkgSmartModalOverlay").hidden = true; });
    $("#cancelPksModal")?.addEventListener("click", () => { $("#pkgSmartModalOverlay").hidden = true; });
    $("#pkgSmartModalOverlay")?.addEventListener("click", (e) => { if (e.target.id === "pkgSmartModalOverlay") $("#pkgSmartModalOverlay").hidden = true; });
    $$("#pksTypeSwitch .we-cat-pill").forEach((b) => b.addEventListener("click", () => setPksModalType(b.dataset.pksType)));

    $("#pksClientQuick")?.addEventListener("change", () => {
      const rec = paymentClientDirectory().find((c) => c.key === $("#pksClientQuick").value);
      if (rec) pksApplyClientMatch(rec);
    });
    $("#pksBusinessName")?.addEventListener("input", () => {
      const q = $("#pksBusinessName").value.trim().toLowerCase();
      if (!q) return;
      const rec = paymentClientDirectory().find((c) => (c.businessName || "").toLowerCase() === q);
      if (rec) pksApplyClientMatch(rec);
    });
    const autoEndUpdate = () => {
      if ($("#pksEnd") && !$("#pksEnd").dataset.manual) {
        $("#pksEnd").value = pksCalcEndDate($("#pksStart").value, $("#pksCycle").value);
      }
    };
    $("#pksStart")?.addEventListener("change", autoEndUpdate);
    $("#pksCycle")?.addEventListener("change", autoEndUpdate);
    $("#pksEnd")?.addEventListener("input", () => { if ($("#pksEnd")) $("#pksEnd").dataset.manual = $("#pksEnd").value ? "1" : ""; });

    ["#pksPostsCount", "#pksReelsCount", "#pksStoriesCount", "#pksFestCount"].forEach((sel) => {
      $(sel)?.addEventListener("input", pksUpdatePostTotalPill);
    });
    $("#pksScopeRow")?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-pks-scope]");
      if (!chip) return;
      const sc = chip.dataset.pksScope;
      const idx = WE.pksScopes.indexOf(sc);
      if (idx >= 0) WE.pksScopes.splice(idx, 1);
      else WE.pksScopes.push(sc);
      pksRenderScopes();
    });
    $("#pksPlatChips")?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-pks-plat]");
      if (!chip) return;
      const name = chip.dataset.pksPlat;
      const idx = WE.pksPlatforms.findIndex((x) => x.name === name);
      if (idx >= 0) WE.pksPlatforms.splice(idx, 1);
      else WE.pksPlatforms.push({ name, active: true, handle: name === "Instagram" ? ($("#pksInstagram")?.value.trim() || "") : "", posts: 0, reels: 0, stories: 0 });
      pksRenderPlatformMatrix();
    });
    $("#pksPlatMatrix")?.addEventListener("input", (e) => {
      const row = e.target.closest("tr[data-pks-pidx]");
      if (!row) return;
      const item = WE.pksPlatforms[Number(row.dataset.pksPidx)];
      if (!item) return;
      item.handle = row.querySelector(".pks-phandle")?.value.trim() || "";
      item.posts = Number(row.querySelector(".pks-pposts")?.value) || 0;
      item.reels = Number(row.querySelector(".pks-preels")?.value) || 0;
      item.stories = Number(row.querySelector(".pks-pstories")?.value) || 0;
      pksUpdateSocialRollupPill();
    });
    $("#pksAdsIncluded")?.addEventListener("change", () => {
      if ($("#pksAdsFields")) $("#pksAdsFields").hidden = !$("#pksAdsIncluded").checked;
    });

    $("#pksForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const saveBtn = $("#savePksBtn");
      const editId = $("#pksEditId").value;
      const type = $("#pksType").value === "Management" ? "Management" : "PostReel";
      const isSM = type === "Management";
      if (isSM && !WE.pksPlatforms.length) {
        showToast("At least one social platform select karo", "error");
        return;
      }
      const existing = editId ? WE.packages.find((x) => x.id === editId) : null;
      const payload = {
        type,
        clientId: $("#pksClientId").value.trim(),
        businessName: $("#pksBusinessName").value.trim(),
        clientName: $("#pksClientName").value.trim(),
        clientMobile: $("#pksMobile").value.trim(),
        instagram: $("#pksInstagram").value.trim(),
        name: $("#pksName").value.trim(),
        billingCycle: $("#pksCycle").value,
        status: $("#pksStatus").value,
        startDate: $("#pksStart").value,
        endDate: $("#pksEnd").value,
        accountManager: $("#pksManager").value.trim(),
        notes: $("#pksNotes").value.trim(),
        autoGenerateDeliverables: isSM ? true : $("#pksAutoGen").checked
      };
      if (can("payments")) payload.totalAmount = Number($("#pksAmount").value) || 0;

      if (isSM) {
        const plats = WE.pksPlatforms.map((pl) => ({ ...pl, active: true }));
        const sumPosts = plats.reduce((s, x) => s + (Number(x.posts) || 0), 0);
        const sumReels = plats.reduce((s, x) => s + (Number(x.reels) || 0), 0);
        const sumStories = plats.reduce((s, x) => s + (Number(x.stories) || 0), 0);
        payload.handlingScopes = [...WE.pksScopes];
        payload.platforms = plats;
        payload.posts = { total: sumPosts, done: existing?.posts?.done || 0, cycle: "Month" };
        payload.reels = { total: sumReels, done: existing?.reels?.done || 0, cycle: "Month" };
        payload.stories = { total: sumStories, done: existing?.stories?.done || 0, cycle: "Month" };
        payload.adsIncluded = $("#pksAdsIncluded").checked;
        if (payload.adsIncluded) {
          payload.clientAdBudget = Number($("#pksClientAdBudget").value) || 0;
          payload.agencyAdFee = Number($("#pksAgencyAdFee").value) || 0;
        }
      } else {
        payload.posts = { total: Number($("#pksPostsCount").value) || 0, done: existing?.posts?.done || 0, cycle: $("#pksPostsCycle").value };
        payload.reels = { total: Number($("#pksReelsCount").value) || 0, done: existing?.reels?.done || 0, cycle: $("#pksReelsCycle").value };
        payload.stories = { total: Number($("#pksStoriesCount").value) || 0, done: existing?.stories?.done || 0, cycle: $("#pksStoriesCycle").value };
        payload.festivalPosts = { total: Number($("#pksFestCount").value) || 0, done: existing?.festivalPosts?.done || 0, cycle: $("#pksFestCycle").value };
      }

      if (saveBtn) saveBtn.disabled = true;
      try {
        if (editId) {
          await Api.updatePackage(editId, payload);
          showToast("Package updated", "success");
        } else {
          await Api.createPackage(payload);
          showToast("Package created & deliverables synced", "success");
          WE.pkgSubTab = isSM ? "social" : "post";
        }
        $("#pkgSmartModalOverlay").hidden = true;
        if (can("payments")) { try { state.payments = await Api.getPayments(); } catch (_) {} }
        if (can("clients")) { try { state.clients = await Api.getClients("all"); } catch (_) {} }
        await renderWorkEngineView("package");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });

    $("#weViewToggleBtn")?.addEventListener("click", () => {
      WE.layout = WE.layout === "kanban" ? "list" : "kanban";
      renderWorkEngineView(state.workTab);
    });
    $("#closeWeModal")?.addEventListener("click", () => { $("#workEngineModalOverlay").hidden = true; });
    $("#cancelWeModal")?.addEventListener("click", () => { $("#workEngineModalOverlay").hidden = true; });
    $("#workEngineModalOverlay")?.addEventListener("click", (e) => { if (e.target.id === "workEngineModalOverlay") $("#workEngineModalOverlay").hidden = true; });

    $$("#weCatSwitch .we-cat-pill").forEach((b) => b.addEventListener("click", () => setWeModalCategory(b.dataset.wecat)));

    $("#weAmount")?.addEventListener("input", () => {
      const val = Number($("#weAmount").value) || 0;
      if (val <= 0) $("#wePaymentStatus").value = "Free";
      else if ($("#wePaymentStatus").value === "Free") $("#wePaymentStatus").value = "Pending";
    });

    $("#weRefFilesInput")?.addEventListener("change", async (e) => {
      const files = [...(e.target.files || [])];
      WE.pendingFiles = await Promise.all(files.map(readFileAsDataUrl));
      $("#weRefFilesPreview").innerHTML = WE.pendingFiles.map((f) => `<span class="badge">${escapeHtml(f.fileName)}</span>`).join(" ");
    });

    $("#weWorkForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const cat = $("#weCategory").value;
      const clientKey = $("#weClientSelect").value;
      if (cat === "single" && !clientKey) { showToast("Single Work mate Client pasand karo", "error"); return; }
      const clientObj = (WE.meta?.clients || []).find((c) => c.clientKey === clientKey);
      const assigneeIds = $$("input[name='weAssignee']:checked").map((c) => c.value);
      const amountVal = can("payments") && cat !== "internal" ? (Number($("#weAmount").value) || 0) : 0;

      const payload = {
        category: cat,
        workType: $("#weWorkType").value,
        title: $("#weTitle").value.trim(),
        projectGroup: $("#weProjectGroup").value.trim(),
        clientKey: clientKey || "",
        clientId: clientObj?.clientId || clientKey || "",
        clientName: clientObj?.clientName || "",
        clientMobile: clientObj?.mobile || "",
        status: $("#weStatus").value,
        priority: $("#wePriority").value,
        startDate: $("#weStartDate").value,
        dueDate: $("#weDueDate").value,
        description: $("#weDescription").value.trim(),
        canvaLink: $("#weCanvaLink").value.trim(),
        driveLink: $("#weDriveLink").value.trim(),
        internalNotes: $("#weInternalNotes").value.trim(),
        assigneeIds
      };
      if (can("payments") && cat !== "internal") {
        payload.amount = amountVal;
        payload.paymentStatus = amountVal <= 0 ? "Free" : ($("#wePaymentStatus").value === "Free" ? "Pending" : $("#wePaymentStatus").value);
      }
      if (!$("#weEditId").value && WE.pendingFiles.length) payload.referenceFiles = WE.pendingFiles;

      try {
        const editId = $("#weEditId").value;
        if (editId) {
          await Api.workEngineUpdate(editId, payload);
          showToast("Work updated", "success");
        } else {
          await Api.workEngineCreate(payload);
          showToast("Work created", "success");
        }
        $("#workEngineModalOverlay").hidden = true;
        if (!$("#workDetailPage").hidden && editId) await renderWorkDetailPage(editId);
        else await renderWorkEngineView(state.workTab);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Filters binding
    const refilter = () => {
      WE.filters = {
        search: $("#weSearch")?.value || "",
        category: $("#weCategoryFilter")?.value || "all",
        client: $("#weClientFilter")?.value || "all",
        assignee: $("#weAssigneeFilter")?.value || "all",
        status: $("#weStatusFilter")?.value || "all",
        priority: "all",
        from: "",
        to: ""
      };
      renderWorkEngineView(state.workTab);
    };
    $("#weSearch")?.addEventListener("input", debounce(refilter, 250));
    ["#weCategoryFilter", "#weClientFilter", "#weAssigneeFilter", "#weStatusFilter"].forEach((s) => {
      $(s)?.addEventListener("change", refilter);
    });
    $("#weResetFilters")?.addEventListener("click", () => {
      WE.filters = { search: "", category: "all", client: "all", assignee: "all", status: "all", priority: "all", from: "", to: "" };
      if ($("#weSearch")) $("#weSearch").value = "";
      ["#weCategoryFilter", "#weClientFilter", "#weAssigneeFilter", "#weStatusFilter"].forEach((s) => { if ($(s)) $(s).value = "all"; });
      renderWorkEngineView(state.workTab);
    });

    // Delegated clicks inside Work Engine container & summary KPIs
    $("#workEngineContainer")?.addEventListener("click", async (e) => {
      const openBtn = e.target.closest("[data-we-open]");
      if (openBtn) { weOpenDetail(openBtn.dataset.weOpen); return; }

      const jumpTab = e.target.closest("[data-we-jump-tab]");
      if (jumpTab) { window.location.hash = `work/${jumpTab.dataset.weJumpTab}`; setActiveView("work", jumpTab.dataset.weJumpTab); return; }

      const jumpSt = e.target.closest("[data-we-jump-status]");
      if (jumpSt && jumpSt.dataset.weJumpStatus) {
        WE.filters.status = jumpSt.dataset.weJumpStatus;
        if ($("#weStatusFilter")) $("#weStatusFilter").value = WE.filters.status;
        window.location.hash = "work/all";
        setActiveView("work", "all");
        return;
      }

      const editBtn = e.target.closest("[data-we-edit]");
      if (editBtn) {
        const eid = editBtn.dataset.weEdit;
        const dash = WE.dashboard || {};
        const pool = [...(WE.items || []), ...(dash.myWork || []), ...(dash.recentWork || []), ...(dash.upcomingDeadlines || []), ...(dash.overdueWork || [])];
        let w = pool.find((x) => x.id === eid);
        if (!w) { try { w = (await Api.workEngineDetail(eid)).work; } catch (_) {} }
        if (w) openWorkEngineModal(w.category, w);
        return;
      }

      const delBtn = e.target.closest("[data-we-del]");
      if (delBtn) {
        const id = delBtn.dataset.weDel;
        openConfirm("Delete Work", "Delete this work item and its linked history?", async () => {
          await Api.workEngineDelete(id);
          showToast("Work deleted", "success");
          await renderWorkEngineView(state.workTab);
        });
        return;
      }

      const openFormBtn = e.target.closest("[data-pkh-open-form]");
      if (openFormBtn) {
        openPkgSmartModal(openFormBtn.dataset.pkhOpenForm);
        return;
      }

      const subTabBtn = e.target.closest("[data-we-pkg-sub]");
      if (subTabBtn) {
        WE.pkgSubTab = subTabBtn.dataset.wePkgSub || "dashboard";
        renderWePackageView($("#workSummary"), $("#workEngineBody"), WE.packages);
        return;
      }

      const editPkgBtn = e.target.closest("[data-we-edit-pkg]");
      if (editPkgBtn) {
        const pkg = WE.packages.find((x) => x.id === editPkgBtn.dataset.weEditPkg);
        if (pkg) openPkgSmartModal(pkg.type === "Management" ? "Management" : "PostReel", pkg);
        return;
      }

      const renewPkgBtn = e.target.closest("[data-we-renew-pkg]");
      if (renewPkgBtn) {
        const pid = renewPkgBtn.dataset.weRenewPkg;
        const pkg = WE.packages.find((x) => x.id === pid);
        openConfirm("Renew Package", `Renew "${pkg?.name || pid}" for next billing cycle? New package cycle + deliverables will be created cleanly.`, async () => {
          await Api.workEngineRenewPackage(pid);
          if (can("payments")) { try { state.payments = await Api.getPayments(); } catch (_) {} }
          showToast("Package renewed for next cycle", "success");
          await renderWorkEngineView("package");
        }, "Renew Cycle", true);
        return;
      }

      const openPkgBtn = e.target.closest("[data-we-open-pkg]");
      if (openPkgBtn) {
        const viewKind = openPkgBtn.dataset.wePkgKind || "packages";
        const pkgId = openPkgBtn.dataset.weOpenPkg;
        window.location.hash = `${viewKind}/${pkgId}`;
        setActiveView(viewKind, pkgId);
        return;
      }

      const genPkg = e.target.closest("[data-we-gen-pkg]");
      if (genPkg) {
        try {
          const res = await Api.workEngineGenerateDeliverables(genPkg.dataset.weGenPkg);
          showToast(`${res.createdDeliverables} new deliverables generated (${res.totalDeliverables} total)`, "success");
          await renderWorkEngineView("package");
        } catch (err) { showToast(err.message, "error"); }
      }
    });

    $("#workEngineContainer")?.addEventListener("change", async (e) => {
      const stageSel = e.target.closest("[data-we-stage]");
      if (stageSel) {
        try {
          await Api.workEngineStage(stageSel.dataset.weStage, stageSel.value);
          showToast(`Moved to ${stageSel.value}`, "success");
          await renderWorkEngineView(state.workTab);
        } catch (err) { showToast(err.message, "error"); await renderWorkEngineView(state.workTab); }
        return;
      }
      const dlvStage = e.target.closest("[data-we-dlv-stage]");
      if (dlvStage) {
        await Api.workEngineUpdateDeliverable(dlvStage.dataset.weDlvStage, { status: dlvStage.value });
        showToast("Deliverable stage updated", "success");
        return;
      }
      const dlvAssign = e.target.closest("[data-we-dlv-assign]");
      if (dlvAssign) {
        await Api.workEngineUpdateDeliverable(dlvAssign.dataset.weDlvAssign, { assignedTo: dlvAssign.value });
        showToast("Deliverable assigned", "success");
      }
    });

    // Delegated clicks & submits inside Universal Work Detail Page
    const dp = $("#workDetailPage");
    dp?.addEventListener("click", async (e) => {
      if (e.target.closest("#wdBackBtn")) { window.location.hash = "work/all"; setActiveView("work", "all"); return; }
      const tabBtn = e.target.closest("[data-wd-tab]");
      if (tabBtn) { WE.detailTab = tabBtn.dataset.wdTab; drawWorkDetail(); return; }
      const stageBtn = e.target.closest("[data-wd-stage]");
      if (stageBtn) {
        try {
          await Api.workEngineStage(WE.detail.work.id, stageBtn.dataset.wdStage);
          await renderWorkDetailPage(WE.detail.work.id);
          showToast(`Stage updated: ${stageBtn.dataset.wdStage}`, "success");
        } catch (err) { showToast(err.message, "error"); }
        return;
      }
      const editBtn = e.target.closest("[data-we-edit]");
      if (editBtn) { openWorkEngineModal(WE.detail.work.category, WE.detail.work); return; }
      if (e.target.closest("#wdSaveAssignBtn")) {
        const ids = $$("input[name='wdAssignee']:checked", dp).map((c) => c.value);
        await Api.workEngineAssign(WE.detail.work.id, ids);
        await renderWorkDetailPage(WE.detail.work.id);
        showToast("Team assignments saved", "success");
        return;
      }
      const delFile = e.target.closest("[data-wd-del-file]");
      if (delFile) {
        await Api.workEngineDeleteFile(WE.detail.work.id, delFile.dataset.wdDelFile);
        await renderWorkDetailPage(WE.detail.work.id);
        showToast("File removed", "success");
        return;
      }
      const resRev = e.target.closest("[data-wd-resolve-rev]");
      if (resRev) {
        await Api.workEngineUpdateRevision(WE.detail.work.id, resRev.dataset.wdResolveRev, { status: "Resolved" });
        await renderWorkDetailPage(WE.detail.work.id);
        showToast("Revision marked Resolved", "success");
      }
    });

    dp?.addEventListener("change", async (e) => {
      const taskSel = e.target.closest("[data-wd-task-status]");
      if (taskSel) {
        await api(`/api/tasks/${encodeURIComponent(taskSel.dataset.wdTaskStatus)}`, { method: "PUT", body: JSON.stringify({ status: taskSel.value }) });
        await renderWorkDetailPage(WE.detail.work.id);
        showToast("Task updated", "success");
      }
    });

    dp?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const wid = WE.detail?.work?.id;
      if (!wid) return;
      try {
        if (e.target.id === "wdAddTaskForm") {
          await Api.workEngineAddTask(wid, {
            title: $("#wdTaskTitle").value.trim(),
            assignedTo: $("#wdTaskAssignee").value,
            priority: $("#wdTaskPriority").value,
            dueDate: $("#wdTaskDue").value
          });
          showToast("Task added & synced to My Tasks", "success");
        } else if (e.target.id === "wdAddFileForm") {
          const f = $("#wdFileUpload")?.files?.[0];
          const payload = { category: $("#wdFileCat").value, title: $("#wdFileTitle").value.trim(), fileUrl: $("#wdFileUrl").value.trim() };
          if (f) Object.assign(payload, await readFileAsDataUrl(f));
          await Api.workEngineAddFile(wid, payload);
          showToast("File / link added", "success");
        } else if (e.target.id === "wdAddRevForm") {
          const f = $("#wdRevFile")?.files?.[0];
          const payload = { description: $("#wdRevDesc").value.trim(), assignedTo: $("#wdRevAssignee").value || "" };
          if (f) {
            const read = await readFileAsDataUrl(f);
            payload.dataUrl = read.dataUrl;
            payload.attachmentName = read.fileName;
          }
          await Api.workEngineAddRevision(wid, payload);
          showToast("Revision logged", "success");
        } else if (e.target.id === "wdApproveForm") {
          await Api.workEngineApprove(wid, {
            stage: $("#wdAprStage").value,
            decision: $("#wdAprDecision").value,
            comments: $("#wdAprComment").value.trim()
          });
          showToast("Approval decision saved", "success");
        } else if (e.target.id === "wdAddPayForm") {
          await Api.workEngineAddPayment(wid, {
            amount: Number($("#wdPayAmt").value),
            date: $("#wdPayDate").value,
            type: $("#wdPayType").value.trim(),
            note: $("#wdPayNote").value.trim()
          });
          showToast("Payment recorded", "success");
        }
        await renderWorkDetailPage(wid);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  /* ================================================================== */
  /* Packages → Management                                              */
  /* List → View → Overview | Platforms | Monthly Work | Finance |      */
  /* Activity. A Management package is an ongoing monthly service.      */
  /* ================================================================== */
  Object.assign(PK_ACTION_LABEL, { upload_post: "Upload logged", upload_put: "Upload updated", upload_delete: "Upload removed", ad_post: "Ad added", ad_put: "Ad updated", ad_delete: "Ad removed" });
  const MP_AD_TYPES = ["Reel Boost", "Post Boost", "Ad Campaign"];
  const MP_AD_PLATFORMS = ["Meta (Instagram & Facebook)", "Instagram", "Facebook", "YouTube", "Google"];
  const MP_AD_STATUSES = ["Scheduled", "Running", "Paused", "Completed"];

  const MP = {
    list: [], current: null, tab: "overview", month: "",
    filters: { q: "", status: "" },
    editingUploadId: null, editingPlatform: null
  };
  const MP_KINDS = [["post", "Post", "posts"], ["reel", "Reel", "reels"], ["story", "Story", "stories"]];

  const mpMonthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const mpMonthLabel = (key) => {
    const [y, m] = String(key).split("-").map(Number);
    return y ? new Date(y, m - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" }) : "";
  };
  const mpMonthsBetween = (startKey, endKey) => {
    const out = [];
    let [y, m] = startKey.split("-").map(Number);
    const [ey, em] = endKey.split("-").map(Number);
    while ((y < ey || (y === ey && m <= em)) && out.length < 36) {
      out.push(`${y}-${String(m).padStart(2, "0")}`);
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  };
  const mpIcon = (name) => {
    const n = String(name).toLowerCase();
    const map = [["instagram", "fa-brands fa-instagram"], ["facebook", "fa-brands fa-facebook"], ["youtube", "fa-brands fa-youtube"],
      ["linkedin", "fa-brands fa-linkedin"], ["twitter", "fa-brands fa-x-twitter"], ["x", "fa-brands fa-x-twitter"], ["whatsapp", "fa-brands fa-whatsapp"]];
    const hit = map.find(([k]) => n.includes(k));
    return `<i class="${hit ? hit[1] : "fa-solid fa-globe"}"></i>`;
  };
  const mpPlatformChips = (p) => (p.platforms || []).length
    ? `<div class="mp-plats">${p.platforms.map((x) => `<span class="mp-plat ${x.active ? "" : "off"}" title="${escapeHtml(x.handle || x.name)}">${mpIcon(x.name)} ${escapeHtml(x.name)}</span>`).join("")}</div>`
    : `<span class="pk-sub">No platforms</span>`;

  // "Posts 4 / 12" with a bar only where a monthly target exists
  function mpTargetRows(p, compact) {
    const pr = p.progress || {};
    const tm = pr.thisMonth || { posts: 0, reels: 0, stories: 0 };
    const tg = pr.targets || { posts: 0, reels: 0, stories: 0 };
    return `<div class="pk-mini">${MP_KINDS.map(([, label, key]) => {
      const done = tm[key] || 0, target = tg[key] || 0;
      const pct = target ? Math.min(100, Math.floor((done / target) * 100)) : 0;
      if (compact && !target && !done) return "";
      return `<div class="mp-row"><span class="pk-mini-label">${label}s</span>
        ${target ? `<div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>` : `<div class="mp-nobar"></div>`}
        <span class="pk-mini-count">${done}${target ? ` / ${target}` : ""}</span></div>`;
    }).join("")}</div>`;
  }

  async function renderManagementView(arg) {
    const listPage = $("#mpListPage"), detail = $("#mpDetailPage");
    if (!listPage || !detail) return;
    try {
      MP.list = (await Api.getPackages()).filter((p) => p.type === "Management");
    } catch (err) {
      MP.list = [];
      showToast("Packages load na thaya: " + err.message, "error");
    }
    if (arg) {
      const pkg = MP.list.find((p) => p.id === arg);
      if (!pkg) { showToast("Package malyu nahi", "error"); window.location.hash = "management"; return; }
      MP.current = pkg;
      if (!MP.month) MP.month = mpMonthKey();
      listPage.hidden = true; detail.hidden = false;
      renderMpDetail();
      return;
    }
    MP.current = null;
    detail.hidden = true; listPage.hidden = false;
    $("#mpAddBtn").style.display = canAction("payments","create") ? "" : "none";
    renderMpChips();
    renderMpList();
  }
  const refreshManagementIfVisible = async () => {
    const v = $("#view-management");
    if (v && v.classList.contains("active")) await renderManagementView(parseHash().arg);
  };

  function renderMpChips() {
    $("#mpStatusChips").innerHTML = ["", ...PK_STATUSES].map((st) =>
      `<button type="button" class="chip ${st === MP.filters.status ? "active" : ""}" data-mp-status="${escapeHtml(st)}">${st || "All"}</button>`).join("");
    $("#mpSearch").value = MP.filters.q;
  }

  function renderMpList() {
    const q = MP.filters.q.trim().toLowerCase();
    const rows = MP.list.filter((p) =>
      (!q || [p.clientName, p.clientId, p.name, p.id].some((v) => (v || "").toLowerCase().includes(q))) &&
      (!MP.filters.status || p.status === MP.filters.status));
    $("#mpEmpty").hidden = rows.length > 0;
    $("#mpTableBody").innerHTML = rows.map((p) => `<tr>
      <td><b>${escapeHtml(p.clientName)}</b><div class="pk-sub">${escapeHtml(p.clientId || "")}</div></td>
      <td><b>${escapeHtml(p.name)}</b><div class="pk-sub">${escapeHtml(p.id)}</div></td>
      <td>${mpPlatformChips(p)}</td>
      <td><div>${escapeHtml(fmtDate(p.startDate))}</div><div class="pk-sub">${p.endDate ? "Renews / ends " + escapeHtml(fmtDate(p.endDate)) : "Ongoing"}</div></td>
      <td class="cell-amount">${escapeHtml(pkAmountLabel(p))}</td>
      <td>${mpTargetRows(p, true) || ""}</td>
      <td><span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span></td>
      <td><button class="btn btn-outline btn-sm" data-mp-view="${escapeHtml(p.id)}">View</button></td>
    </tr>`).join("");
  }

  /* ------------------------------ detail ---------------------------- */
  function renderMpDetail() {
    const p = MP.current;
    const tabs = [["overview", "Overview"], ["platforms", "Platforms"], ["work", "Monthly Work"], ["ads", "Ads"]];
    if (can("payments")) tabs.push(["finance", "Finance"]);
    if (can("activity")) tabs.push(["activity", "Activity"]);
    if (!tabs.some((t) => t[0] === MP.tab)) MP.tab = "overview";
    const editable = canAction("payments","edit");
    $("#mpDetailPage").innerHTML = `
      <a href="#management" class="pk-back"><i class="fa-solid fa-arrow-left"></i> Management Packages</a>
      <div class="view-header pk-detail-head">
        <div>
          <h1>Management Package</h1>
          <p class="view-subtitle"><b>${escapeHtml(p.clientName)}</b></p>
          <div class="pk-meta"><span class="pk-id">${escapeHtml(p.id)}</span>
            <span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span>
            <span class="pk-sub">${escapeHtml(p.name)}</span></div>
        </div>
        ${editable ? `<div class="pk-actions">
          <button class="btn btn-primary" data-mp-act="edit"><i class="fa-solid fa-pen"></i> Edit Package</button>
          <details class="pk-more"><summary class="btn btn-ghost">More <i class="fa-solid fa-chevron-down"></i></summary>
            <div class="pk-more-menu"><button type="button" data-mp-act="delete-pkg"><i class="fa-solid fa-trash"></i> Delete Package</button></div>
          </details></div>` : ""}
      </div>
      <div class="tabs pk-tabs">${tabs.map(([k, l]) => `<button class="tab-btn ${k === MP.tab ? "active" : ""}" data-mp-tab="${k}">${l}</button>`).join("")}</div>
      <div id="mpTabBody"></div>`;
    renderMpTab();
  }

  function renderMpTab() {
    const body = $("#mpTabBody");
    if (!body) return;
    $$("#mpDetailPage [data-mp-tab]").forEach((b) => b.classList.toggle("active", b.dataset.mpTab === MP.tab));
    const p = MP.current;
    if (MP.tab === "overview") body.innerHTML = mpOverviewHtml(p);
    else if (MP.tab === "platforms") body.innerHTML = mpPlatformsHtml(p);
    else if (MP.tab === "work") body.innerHTML = mpWorkHtml(p);
    else if (MP.tab === "ads") body.innerHTML = mpAdsHtml(p);
    else if (MP.tab === "finance") body.innerHTML = mpFinanceHtml(p);
    else { body.innerHTML = `<p class="muted">Loading…</p>`; mpLoadActivity(p); }
  }

  function mpOverviewHtml(p) {
    const info = [["Package Name", escapeHtml(p.name)], ["Client", escapeHtml(p.clientName)], ["Client ID", escapeHtml(p.clientId)],
      ["Package ID", escapeHtml(p.id)], ["Start Date", escapeHtml(fmtDate(p.startDate))],
      ["Renewal / End Date", p.endDate ? escapeHtml(fmtDate(p.endDate)) : "Ongoing"], ["Billing Cycle", escapeHtml(p.billingCycle || "Monthly")]];
    if (can("payments")) info.push(["Amount", escapeHtml(pkAmountLabel(p))]);
    info.push(["Status", `<span class="pk-status ${pkStatusClass(p.status)}">${escapeHtml(p.status)}</span>`],
      ["Account Manager", escapeHtml(p.accountManager)], ["Notes", escapeHtml(p.notes)]);
    const quick = canAction("calendar","edit") && p.status !== "Cancelled";
    return `<div class="pk-grid">
      <div class="card pk-card"><h3>Package Information</h3>${pkDl(info)}</div>
      <div class="card pk-card"><h3>This Month · ${escapeHtml(mpMonthLabel(mpMonthKey()))}</h3>
        ${mpTargetRows(p, false)}
        ${quick ? `<div class="mp-quick">${MP_KINDS.map(([k, label]) => `<button type="button" class="btn btn-outline btn-sm" data-mp-act="quick" data-kind="${k}"><i class="fa-solid fa-plus"></i> ${label}</button>`).join("")}</div>
          <p class="pk-sub" style="margin-top:8px;">One click logs 1 upload for today.</p>` : ""}
      </div></div>
      <h3 class="pk-sec">Platforms</h3>
      <div class="card pk-card">${mpPlatformChips(p)}</div>`;
  }

  function mpPlatformsHtml(p) {
    const editable = canAction("payments","edit");
    const rows = (p.platforms || []).map((x) => `<tr>
      <td><b>${mpIcon(x.name)} ${escapeHtml(x.name)}</b></td>
      <td>${x.handle ? escapeHtml(x.handle) : "—"}</td>
      <td><span class="pk-work ${x.active ? "pk-st-active" : "pk-st-on-hold"}">${x.active ? "Active" : "Paused"}</span></td>
      <td>${x.posts || 0}</td><td>${x.reels || 0}</td><td>${x.stories || 0}</td>
      ${editable ? `<td class="pk-row-actions">
        <button class="icon-btn-sm" title="Edit" data-mp-act="edit-platform" data-name="${escapeHtml(x.name)}"><i class="fa-solid fa-pen"></i></button>
        <button class="icon-btn-sm" title="Remove" data-mp-act="remove-platform" data-name="${escapeHtml(x.name)}"><i class="fa-solid fa-trash"></i></button></td>` : ""}
    </tr>`).join("");
    return `<div class="card table-card">
      <div class="pk-tab-head"><div><h3>Platforms</h3><div class="pk-summary"><span>Pages handled for this client. Counts are all-time uploads.</span></div></div>
        ${editable ? `<button class="btn btn-primary btn-sm" data-mp-act="add-platform"><i class="fa-solid fa-plus"></i> Add Platform</button>` : ""}</div>
      <div class="table-scroll"><table class="data-table"><thead><tr><th>Platform</th><th>Page link / handle</th><th>Status</th><th>Posts</th><th>Reels</th><th>Stories</th>${editable ? "<th></th>" : ""}</tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${(p.platforms || []).length ? "" : `<p class="muted" style="padding:16px 0 2px;">No platforms added yet.</p>`}
    </div>`;
  }

  function mpWorkHtml(p) {
    const pr = p.progress || {};
    const tg = pr.targets || {};
    const nowKey = mpMonthKey();
    const monthsMap = new Map((pr.months || []).map((m) => [m.month, m]));
    if (!monthsMap.has(nowKey)) monthsMap.set(nowKey, { month: nowKey, posts: 0, reels: 0, stories: 0, total: 0 });
    const months = [...monthsMap.values()].sort((a, b) => b.month.localeCompare(a.month));
    if (!months.some((m) => m.month === MP.month)) MP.month = nowKey;
    const editable = canAction("calendar","edit");
    const cell = (v, t) => `${v}${t ? ` <span class="pk-sub">/ ${t}</span>` : ""}`;
    const hit = (m) => (tg.posts || tg.reels || tg.stories)
      ? ((!tg.posts || m.posts >= tg.posts) && (!tg.reels || m.reels >= tg.reels) && (!tg.stories || m.stories >= tg.stories)
        ? `<span class="pk-work pk-st-completed">Target met</span>` : `<span class="pk-work pk-st-pending">In progress</span>`) : "—";
    const uploads = (p.uploads || []).filter((u) => (u.date || "").startsWith(MP.month)).sort((a, b) => b.date.localeCompare(a.date));
    return `<div class="card table-card">
        <div class="pk-tab-head"><div><h3>Month by month</h3><div class="pk-summary">
          <span>Target / month: <b>${tg.posts || 0}</b> posts · <b>${tg.reels || 0}</b> reels · <b>${tg.stories || 0}</b> stories</span></div></div>
          ${canAction("payments","edit") ? `<button class="btn btn-outline btn-sm" data-mp-act="targets"><i class="fa-solid fa-bullseye"></i> Set Targets</button>` : ""}</div>
        <div class="table-scroll"><table class="data-table mp-months"><thead><tr><th>Month</th><th>Posts</th><th>Reels</th><th>Stories</th><th>Total</th><th>Target</th></tr></thead><tbody>
        ${months.map((m) => `<tr class="mp-month-row ${m.month === MP.month ? "active" : ""}" data-mp-month="${m.month}">
          <td><b>${escapeHtml(mpMonthLabel(m.month))}</b></td><td>${cell(m.posts, tg.posts)}</td><td>${cell(m.reels, tg.reels)}</td><td>${cell(m.stories, tg.stories)}</td>
          <td><b>${m.total}</b></td><td>${hit(m)}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card table-card" style="margin-top:18px;">
        <div class="pk-tab-head"><div><h3>Uploads · ${escapeHtml(mpMonthLabel(MP.month))}</h3></div>
          ${editable ? `<button class="btn btn-primary btn-sm" data-mp-act="add-upload"><i class="fa-solid fa-plus"></i> Add Upload</button>` : ""}</div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>Platform</th><th>Type</th><th>Count</th><th>Note</th><th>Added By</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>
        ${uploads.map((u) => `<tr><td>${escapeHtml(fmtDate(u.date))}</td><td>${u.platform ? mpIcon(u.platform) + " " + escapeHtml(u.platform) : "—"}</td>
          <td>${escapeHtml(u.kind[0].toUpperCase() + u.kind.slice(1))}</td><td><b>${u.count || 1}</b></td><td>${escapeHtml(u.note) || "—"}</td><td>${escapeHtml(u.addedBy) || "—"}</td>
          ${editable ? `<td class="pk-row-actions">
            <button class="icon-btn-sm" title="Edit" data-mp-act="edit-upload" data-id="${escapeHtml(u.id)}"><i class="fa-solid fa-pen"></i></button>
            <button class="icon-btn-sm" title="Delete" data-mp-act="delete-upload" data-id="${escapeHtml(u.id)}"><i class="fa-solid fa-trash"></i></button></td>` : ""}</tr>`).join("")}
        </tbody></table></div>
        ${uploads.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No uploads logged for this month.</p>`}
      </div>`;
  }

  function mpAdsHtml(p) {
    const ads = (p.ads || []).slice().sort((a, b) => (b.startDate || b.createdAt || "").localeCompare(a.startDate || a.createdAt || ""));
    const money = can("payments");
    const editable = canAction("calendar","edit");
    const sm = (p.progress && p.progress.ads) || { total: 0, running: 0, budget: 0, spent: 0, leads: 0 };
    const stCls = (s) => ({ Running: "pk-st-active", Scheduled: "pk-st-upcoming", Paused: "pk-st-on-hold", Completed: "pk-st-completed" }[s] || "");
    const num = (n) => Number(n || 0).toLocaleString("en-IN");
    const rows = ads.map((a) => {
      const cpl = money && a.leads > 0 && a.spent > 0 ? `<div class="pk-sub">₹${num(Math.round(a.spent / a.leads))} / lead</div>` : "";
      return `<tr>
        <td><b>${escapeHtml(a.title)}</b><div class="pk-sub">${escapeHtml(a.type)}${a.linkedTo ? " · " + escapeHtml(a.linkedTo) : ""}</div></td>
        <td>${escapeHtml(a.platform)}</td>
        <td><div>${a.startDate ? escapeHtml(fmtDate(a.startDate)) : "—"}</div><div class="pk-sub">${a.endDate ? "to " + escapeHtml(fmtDate(a.endDate)) : ""}</div></td>
        ${money ? `<td class="cell-amount">${escapeHtml(fmtMoney(a.budget))}</td><td class="cell-amount">${escapeHtml(fmtMoney(a.spent))}</td>` : ""}
        <td><div class="pk-ad-res"><span>${num(a.reach)} reach</span><span>${num(a.clicks)} clicks</span><span><b>${num(a.leads)}</b> leads</span></div>${cpl}</td>
        <td><span class="pk-work ${stCls(a.status)}">${escapeHtml(a.status)}</span></td>
        ${editable ? `<td class="pk-row-actions">
          <button class="icon-btn-sm" title="Edit" data-mp-act="edit-ad" data-id="${escapeHtml(a.id)}"><i class="fa-solid fa-pen"></i></button>
          <button class="icon-btn-sm" title="Delete" data-mp-act="delete-ad" data-id="${escapeHtml(a.id)}"><i class="fa-solid fa-trash"></i></button></td>` : ""}
      </tr>`;
    }).join("");
    return `<div class="pk-fin">
        <div class="card pk-fin-card"><span>Running ads</span><b>${sm.running}</b></div>
        <div class="card pk-fin-card"><span>Total ads</span><b>${sm.total}</b></div>
        ${money ? `<div class="card pk-fin-card"><span>Total spent</span><b>${escapeHtml(fmtMoney(sm.spent))}</b></div>` : ""}
        <div class="card pk-fin-card"><span>Leads from ads</span><b class="pk-green">${num(sm.leads)}</b></div>
      </div>
      <div class="card table-card">
        <div class="pk-tab-head"><div><h3>Ads &amp; Boosts</h3><div class="pk-summary"><span>Reel boosts and Meta ads run for this client.</span></div></div>
          ${editable ? `<button class="btn btn-primary btn-sm" data-mp-act="add-ad"><i class="fa-solid fa-plus"></i> Add Ad</button>` : ""}</div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Ad</th><th>Platform</th><th>Dates</th>${money ? "<th>Budget</th><th>Spent</th>" : ""}<th>Results</th><th>Status</th>${editable ? "<th></th>" : ""}</tr></thead>
        <tbody>${rows}</tbody></table></div>
        ${ads.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No ads added yet. Add each reel boost or Meta ad you run for this client.</p>`}
      </div>`;
  }

  function openMpAd(ad = null) {
    MP.editingAdId = ad ? ad.id : null;
    $("#mpAdTitle").textContent = ad ? "Edit Ad" : "Add Ad";
    $("#mpaType").innerHTML = pkOpts(MP_AD_TYPES, ad ? ad.type : "Reel Boost");
    $("#mpaPlatform").innerHTML = pkOpts(MP_AD_PLATFORMS, ad ? ad.platform : MP_AD_PLATFORMS[0]);
    $("#mpaStatus").innerHTML = pkOpts(MP_AD_STATUSES, ad ? ad.status : "Running");
    $("#mpaTitle").value = ad ? ad.title : "";
    $("#mpaLinked").value = ad ? ad.linkedTo : "";
    $("#mpaStart").value = ad ? ad.startDate : pkTodayStr();
    $("#mpaEnd").value = ad ? ad.endDate : "";
    const money = can("payments");
    $("#mpaBudget").value = ad ? ad.budget || 0 : 0;
    $("#mpaSpent").value = ad ? ad.spent || 0 : 0;
    $("#mpaBudget").disabled = !money; $("#mpaSpent").disabled = !money;
    $("#mpaReach").value = ad ? ad.reach || 0 : 0;
    $("#mpaClicks").value = ad ? ad.clicks || 0 : 0;
    $("#mpaLeads").value = ad ? ad.leads || 0 : 0;
    $("#mpaNote").value = ad ? ad.note : "";
    $("#mpAdOverlay").hidden = false;
  }

  // Payments are grouped by the month they are FOR (falls back to the date received)
  function mpMonthlyFinance(p) {
    const startKey = (p.startDate || "").slice(0, 7) || mpMonthKey();
    const endKey = mpMonthKey();
    const keys = mpMonthsBetween(startKey <= endKey ? startKey : endKey, endKey);
    const fee = Number(p.totalAmount) || 0;
    const paidBy = {};
    (p.paymentHistory || []).forEach((h) => {
      const k = h.forMonth || (h.date || "").slice(0, 7);
      paidBy[k] = (paidBy[k] || 0) + (Number(h.amount) || 0);
    });
    return keys.map((k) => {
      const paid = paidBy[k] || 0;
      return { month: k, fee, paid, pending: Math.max(fee - paid, 0), status: paid <= 0 ? "Pending" : paid >= fee ? "Paid" : "Partial" };
    }).reverse();
  }

  function mpFinanceHtml(p) {
    const monthly = p.billingCycle === "Monthly" ? mpMonthlyFinance(p) : [];
    const totalPaid = Number(p.paidAmount) || 0;
    const pendingMonths = monthly.reduce((n, m) => n + m.pending, 0);
    const cur = monthly[0];
    const hist = (p.paymentHistory || []).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const editable = canAction("payments","edit");
    const st = (s) => `<span class="pk-work ${s === "Paid" ? "pk-st-completed" : s === "Partial" ? "pk-st-in-progress" : "pk-st-pending"}">${s}</span>`;
    return `<div class="pk-fin">
        <div class="card pk-fin-card"><span>Fee</span><b>${escapeHtml(pkAmountLabel(p))}</b></div>
        <div class="card pk-fin-card"><span>Total Paid</span><b class="pk-green">${escapeHtml(fmtMoney(totalPaid))}</b></div>
        <div class="card pk-fin-card"><span>${monthly.length ? "Pending (all months)" : "Pending"}</span><b class="pk-red">${escapeHtml(fmtMoney(monthly.length ? pendingMonths : p.pendingAmount))}</b></div>
        <div class="card pk-fin-card"><span>${monthly.length ? "This Month" : "Payment Status"}</span><b>${monthly.length && cur ? st(cur.status) : `<span class="badge ${escapeHtml(p.paymentStatus)}">${escapeHtml(p.paymentStatus)}</span>`}</b></div>
      </div>
      ${monthly.length ? `<div class="card table-card" style="margin-bottom:18px;"><div class="pk-tab-head"><h3>Monthly Payments</h3></div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Month</th><th>Fee</th><th>Paid</th><th>Pending</th><th>Status</th></tr></thead><tbody>
        ${monthly.map((m) => `<tr><td><b>${escapeHtml(mpMonthLabel(m.month))}</b></td><td>${escapeHtml(fmtMoney(m.fee))}</td>
          <td class="amount-paid">${escapeHtml(fmtMoney(m.paid))}</td><td class="amount-pending">${escapeHtml(fmtMoney(m.pending))}</td><td>${st(m.status)}</td></tr>`).join("")}
        </tbody></table></div></div>` : ""}
      <div class="card table-card">
        <div class="pk-tab-head"><h3>Payment Transactions</h3>
          ${editable ? `<button class="btn btn-primary btn-sm" data-mp-act="add-payment"><i class="fa-solid fa-plus"></i> Add Payment</button>` : ""}</div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>For Month</th><th>Amount</th><th>Method</th><th>Reference</th><th>Added By</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>
        ${hist.map((h) => `<tr><td>${escapeHtml(fmtDate(h.date))}</td><td>${escapeHtml(mpMonthLabel(h.forMonth || (h.date || "").slice(0, 7)) || "—")}</td>
          <td class="cell-amount amount-paid">${escapeHtml(fmtMoney(h.amount))}</td><td>${escapeHtml(h.method) || "—"}</td><td>${escapeHtml(h.reference) || "—"}</td><td>${escapeHtml(h.addedBy) || "—"}</td>
          ${editable ? `<td class="pk-row-actions"><button class="icon-btn-sm" title="Delete" data-mp-act="delete-payment" data-id="${escapeHtml(h.id)}"><i class="fa-solid fa-trash"></i></button></td>` : ""}</tr>`).join("")}
        </tbody></table></div>
        ${hist.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No payments recorded yet.</p>`}
      </div>`;
  }

  async function mpLoadActivity(p) {
    const body = $("#mpTabBody");
    try {
      const rows = await Api.getPackageActivity(p.id);
      if (MP.tab !== "activity" || !MP.current || MP.current.id !== p.id) return;
      body.innerHTML = `<div class="card table-card"><div class="pk-tab-head"><h3>Activity</h3></div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>Activity</th><th>User</th><th>Date / Time</th><th>Action</th></tr></thead><tbody>
        ${rows.map((a) => `<tr><td>${pkActivityText(a)}</td><td>${escapeHtml(a.user_name || "—")}</td>
          <td>${escapeHtml(new Date(a.at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</td>
          <td>${escapeHtml(PK_ACTION_LABEL[a.action] || a.action)}</td></tr>`).join("")}</tbody></table></div>
        ${rows.length ? "" : `<p class="muted" style="padding:16px 0 2px;">No activity recorded for this package yet.</p>`}</div>`;
    } catch (err) {
      body.innerHTML = `<p class="muted">Activity load na thayu: ${escapeHtml(err.message)}</p>`;
    }
  }

  function mpApply(updated) {
    const i = MP.list.findIndex((x) => x.id === updated.id);
    if (i > -1) MP.list[i] = updated;
    MP.current = updated;
    renderMpDetail();
  }
  const mpSave = (pkg, patch) => Api.updatePackage(pkg.id, { ...pkg, ...patch });

  /* ------------------------------ modals ---------------------------- */
  function openMpUpload(upload = null, kind = "post") {
    const p = MP.current;
    MP.editingUploadId = upload ? upload.id : null;
    $("#mpUploadTitle").textContent = upload ? "Edit Upload" : "Log Upload";
    $("#mpuKind").value = upload ? upload.kind : kind;
    const names = (p.platforms || []).map((x) => x.name);
    $("#mpuPlatform").innerHTML = pkOpts(names, upload ? upload.platform : (names.length === 1 ? names[0] : ""), "— Not specified —");
    $("#mpuDate").value = upload ? upload.date : (MP.month === mpMonthKey() ? pkTodayStr() : MP.month + "-01");
    $("#mpuCount").value = upload ? upload.count : 1;
    $("#mpuNote").value = upload ? upload.note : "";
    $("#mpUploadOverlay").hidden = false;
  }

  function openMpPlatform(name = null) {
    const p = MP.current;
    MP.editingPlatform = name;
    const row = name ? (p.platforms || []).find((x) => x.name === name) : null;
    const taken = (p.platforms || []).map((x) => x.name);
    const options = name ? [name] : (state.platformOptions || []).filter((n) => !taken.includes(n));
    $("#mpPlatformTitle").textContent = name ? "Edit Platform" : "Add Platform";
    $("#mppName").innerHTML = pkOpts(options.length ? options : ["Other"], name || options[0]);
    $("#mppName").disabled = !!name;
    $("#mppHandle").value = row ? row.handle || "" : "";
    $("#mppActive").value = row && !row.active ? "0" : "1";
    $("#mpPlatformOverlay").hidden = false;
  }

  function initManagementModule() {
    if (!$("#view-management")) return;
    $("#mpSearch").addEventListener("input", (e) => { MP.filters.q = e.target.value; renderMpList(); });
    $("#mpStatusChips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mp-status]");
      if (!b) return;
      MP.filters.status = b.dataset.mpStatus;
      $$("#mpStatusChips .chip").forEach((x) => x.classList.toggle("active", x === b));
      renderMpList();
    });
    $("#mpAddBtn").addEventListener("click", () => { state.addFlowTarget = "management"; openClientPickerModal(); });
    $("#mpTableBody").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mp-view]");
      if (b) { MP.tab = "overview"; MP.month = ""; window.location.hash = "management/" + b.dataset.mpView; }
    });

    const closeAll = (id) => () => { $(id).hidden = true; };
    [["#mpUploadClose", "#mpUploadOverlay"], ["#mpUploadCancel", "#mpUploadOverlay"], ["#mpPlatformClose", "#mpPlatformOverlay"],
      ["#mpPlatformCancel", "#mpPlatformOverlay"], ["#mpTargetClose", "#mpTargetOverlay"], ["#mpTargetCancel", "#mpTargetOverlay"],
      ["#mpPayClose", "#mpPayOverlay"], ["#mpPayCancel", "#mpPayOverlay"]].forEach(([b, o]) => $(b).addEventListener("click", closeAll(o)));

    $("#mpAdClose").addEventListener("click", () => { $("#mpAdOverlay").hidden = true; });
    $("#mpAdCancel").addEventListener("click", () => { $("#mpAdOverlay").hidden = true; });
    $("#mpAdForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = { type: $("#mpaType").value, platform: $("#mpaPlatform").value, title: $("#mpaTitle").value.trim(),
        linkedTo: $("#mpaLinked").value.trim(), startDate: $("#mpaStart").value, endDate: $("#mpaEnd").value,
        reach: Number($("#mpaReach").value) || 0, clicks: Number($("#mpaClicks").value) || 0, leads: Number($("#mpaLeads").value) || 0,
        status: $("#mpaStatus").value, note: $("#mpaNote").value.trim() };
      if (canAction("payments",MP.editingAdId?"edit":"create")) { body.budget = Number($("#mpaBudget").value) || 0; body.spent = Number($("#mpaSpent").value) || 0; }
      try {
        const p = MP.current;
        const updated = MP.editingAdId ? await Api.updatePackageAd(p.id, MP.editingAdId, body) : await Api.addPackageAd(p.id, body);
        $("#mpAdOverlay").hidden = true;
        showToast("Ad saved", "success");
        mpApply(updated);
      } catch (err) { showToast("Save na thayu: " + err.message, "error"); }
    });

    $("#mpUploadForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = { kind: $("#mpuKind").value, platform: $("#mpuPlatform").value, date: $("#mpuDate").value,
        count: Number($("#mpuCount").value) || 1, note: $("#mpuNote").value.trim() };
      try {
        const p = MP.current;
        const updated = MP.editingUploadId ? await Api.updatePackageUpload(p.id, MP.editingUploadId, body) : await Api.addPackageUpload(p.id, body);
        $("#mpUploadOverlay").hidden = true;
        showToast("Upload saved", "success");
        mpApply(updated);
      } catch (err) { showToast("Save na thayu: " + err.message, "error"); }
    });

    $("#mpPlatformForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const p = MP.current;
      const row = { name: $("#mppName").value, handle: $("#mppHandle").value.trim(), active: $("#mppActive").value === "1" };
      const rows = (p.platforms || []).map((x) => ({ ...x }));
      const i = rows.findIndex((x) => x.name === row.name);
      if (i > -1) rows[i] = { ...rows[i], ...row }; else rows.push({ ...row, posts: 0, reels: 0, stories: 0 });
      try {
        mpApply(await mpSave(p, { platforms: rows }));
        $("#mpPlatformOverlay").hidden = true;
        showToast("Platform saved", "success");
      } catch (err) { showToast("Save na thayu: " + err.message, "error"); }
    });

    $("#mpTargetForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        mpApply(await mpSave(MP.current, { targets: { posts: Number($("#mptPosts").value) || 0, reels: Number($("#mptReels").value) || 0, stories: Number($("#mptStories").value) || 0 } }));
        $("#mpTargetOverlay").hidden = true;
        showToast("Targets saved", "success");
      } catch (err) { showToast("Save na thayu: " + err.message, "error"); }
    });

    $("#mpPayForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const updated = await Api.addPackagePayment(MP.current.id, { date: $("#mppmDate").value, amount: Number($("#mppmAmount").value) || 0,
          method: $("#mppmMethod").value, reference: $("#mppmRef").value.trim(), forMonth: $("#mppmMonth").value, type: "Payment" });
        $("#mpPayOverlay").hidden = true;
        showToast("Payment added", "success");
        mpApply(updated);
        state.payments = await Api.getPayments();
      } catch (err) { showToast("Payment add na thayu: " + err.message, "error"); }
    });

    $("#mpDetailPage").addEventListener("click", async (e) => {
      const tab = e.target.closest("[data-mp-tab]");
      if (tab) { MP.tab = tab.dataset.mpTab; renderMpTab(); return; }
      const row = e.target.closest("[data-mp-month]");
      if (row) { MP.month = row.dataset.mpMonth; renderMpTab(); return; }
      const btn = e.target.closest("[data-mp-act]");
      if (!btn || !MP.current) return;
      const p = MP.current;
      const act = btn.dataset.mpAct;
      const fail = (msg) => (err) => showToast(msg + err.message, "error");
      if (act === "edit") {
        state.currentClient = { clientName: p.clientName, mobile: p.clientMobile, clientId: p.clientId };
        state.currentClientKey = p.clientId || p.clientMobile || p.clientName;
        openManagementPackageModal(p);
      } else if (act === "quick") {
        const active = (p.platforms || []).filter((x) => x.active);
        try {
          mpApply(await Api.addPackageUpload(p.id, { kind: btn.dataset.kind, platform: active.length === 1 ? active[0].name : "", date: pkTodayStr() }));
          showToast(`${btn.dataset.kind[0].toUpperCase() + btn.dataset.kind.slice(1)} logged for today`, "success");
        } catch (err) { fail("Log na thayu: ")(err); }
      } else if (act === "add-ad") openMpAd(null);
      else if (act === "edit-ad") { const a = (p.ads || []).find((x) => x.id === btn.dataset.id); if (a) openMpAd(a); }
      else if (act === "delete-ad") {
        openConfirm("Delete Ad", "Aa ad record delete karvo che?", async () => {
          try { mpApply(await Api.deletePackageAd(p.id, btn.dataset.id)); showToast("Deleted", "success"); } catch (err) { fail("Delete na thayu: ")(err); }
        });
      } else if (act === "add-upload") openMpUpload(null);
      else if (act === "edit-upload") { const u = (p.uploads || []).find((x) => x.id === btn.dataset.id); if (u) openMpUpload(u); }
      else if (act === "delete-upload") {
        openConfirm("Delete Upload", "Aa upload record delete karvo che?", async () => {
          try { mpApply(await Api.deletePackageUpload(p.id, btn.dataset.id)); showToast("Deleted", "success"); } catch (err) { fail("Delete na thayu: ")(err); }
        });
      } else if (act === "add-platform") openMpPlatform(null);
      else if (act === "edit-platform") openMpPlatform(btn.dataset.name);
      else if (act === "remove-platform") {
        openConfirm("Remove Platform", `${btn.dataset.name} ne aa package mathi kadhvu che?`, async () => {
          try { mpApply(await mpSave(p, { platforms: (p.platforms || []).filter((x) => x.name !== btn.dataset.name) })); showToast("Removed", "success"); } catch (err) { fail("Remove na thayu: ")(err); }
        });
      } else if (act === "targets") {
        const t = (p.progress && p.progress.targets) || {};
        $("#mptPosts").value = t.posts || 0; $("#mptReels").value = t.reels || 0; $("#mptStories").value = t.stories || 0;
        $("#mpTargetOverlay").hidden = false;
      } else if (act === "add-payment") {
        const startKey = (p.startDate || "").slice(0, 7) || mpMonthKey();
        const keys = mpMonthsBetween(startKey <= mpMonthKey() ? startKey : mpMonthKey(), mpMonthKey()).reverse();
        $("#mppmMonth").innerHTML = keys.map((k) => `<option value="${k}">${escapeHtml(mpMonthLabel(k))}</option>`).join("");
        $("#mpPayForm").reset();
        $("#mppmMonth").value = mpMonthKey();
        $("#mppmDate").value = pkTodayStr();
        $("#mppmAmount").value = p.totalAmount || "";
        $("#mpPayOverlay").hidden = false;
      } else if (act === "delete-payment") {
        openConfirm("Delete Payment", "Aa payment entry delete karvi che?", async () => {
          try { mpApply(await Api.deletePackagePayment(p.id, btn.dataset.id)); state.payments = await Api.getPayments(); showToast("Payment deleted", "success"); } catch (err) { fail("Delete na thayu: ")(err); }
        });
      } else if (act === "delete-pkg") {
        openConfirm("Delete Package", "Aa package ane tena badha records delete karvu che?", async () => {
          try { await Api.deletePackage(p.id); state.payments = await Api.getPayments(); showToast("Package deleted", "success"); window.location.hash = "management"; } catch (err) { fail("Delete na thayu: ")(err); }
        });
      }
    });
  }

  /* ====================== WhatsApp Bulk (wa.me) ====================== */
  // Free semi-bulk: client select karo -> darek mate WhatsApp pre-filled message sathe khule -> tame Send dabavo.
  const WA = {
    templates: [], log: [], loaded: false, bound: false,
    tplId: "", filter: "pending", search: "", selected: new Set(),
    all: [], queue: [], qi: 0
  };
  const WA_DEFAULTS = [
    { id: "WAT-pay", name: "Payment reminder", text: "Namaste {naam}, {company} taraf thi yaad apavu chu ke tamaro {amount} no payment baki che (due: {due date}). Kripa kari ne clear karjo. Aabhar!" },
    { id: "WAT-overdue", name: "Overdue reminder", text: "Namaste {naam}, tamaro {amount} no payment {due date} thi baki che. Kripa kari ne jaldi clear karjo ane payment thay etle amne janavjo. Aabhar! - {company}" },
    { id: "WAT-festival", name: "Festival wishes", text: "Namaste {naam}, {company} taraf thi tamne ane parivar ne tahevar ni khub khub shubhechchhao!" },
    { id: "WAT-offer", name: "New offer", text: "Namaste {naam}, {company} ma navi offer chalu che. Vadhare vigat mate aa message no reply karo." }
  ];

  const waTpl = () => WA.templates.find((t) => t.id === WA.tplId) || WA.templates[0] || { id: "", name: "Message", text: "" };
  const waToday = () => new Date().toISOString().slice(0, 10);
  const waSameDay = (iso) => new Date(iso).toDateString() === new Date().toDateString();

  // Any Indian-style number -> 91XXXXXXXXXX (wa.me format). Invalid -> "".
  function waPhone(raw) {
    let d = String(raw || "").replace(/\D/g, "");
    if (d.startsWith("00")) d = d.slice(2);
    if (d.length === 11 && d[0] === "0") d = d.slice(1);
    if (d.length === 10) return /^[6-9]/.test(d) ? "91" + d : "";
    if (d.length === 12 && d.startsWith("91")) return /^91[6-9]/.test(d) ? d : "";
    if (d.length >= 11 && d.length <= 15 && d[0] !== "0") return d;
    return "";
  }

  function waFill(text, c) {
    const map = {
      "naam": c.name || "",
      "business": c.business || c.name || "",
      "amount": fmtMoney(c.pending),
      "due date": c.due ? fmtDate(c.due) : "—",
      "company": (state.settings && state.settings.companyName) || ""
    };
    return String(text || "").replace(/\{\s*([a-z ]+?)\s*\}/gi, (m, k) => {
      const v = map[k.trim().toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  // Clients are derived from payments (same key as the Clients page).
  function waClients() {
    const today = waToday();
    const map = new Map();
    (state.payments || []).forEach((p) => {
      const key = p.clientId || p.mobile || p.clientName;
      if (!key) return;
      let c = map.get(key);
      if (!c) { c = { key, name: "", business: "", mobile: "", pending: 0, due: "" }; map.set(key, c); }
      if (p.clientName) c.name = p.clientName;
      if (p.businessName) c.business = p.businessName;
      if (p.mobile) c.mobile = p.mobile;
      const pend = Number(p.pendingAmount) || 0;
      if (pend > 0) {
        c.pending += pend;
        if (p.dueDate && (!c.due || p.dueDate < c.due)) c.due = p.dueDate;
      }
    });
    const out = Array.from(map.values());
    out.forEach((c) => { c.phone = waPhone(c.mobile); c.overdue = c.pending > 0 && !!c.due && c.due < today; });
    return out.sort((a, b) => b.pending - a.pending || (a.name || "").localeCompare(b.name || ""));
  }

  const waLogMatch = (e, c) => e.clientKey === c.key || (c.phone && e.mobile === c.phone);
  function waLastSent(c) {
    let last = null;
    for (const e of WA.log) if (waLogMatch(e, c) && (!last || e.at > last.at)) last = e;
    return last;
  }
  const waSentToday = (c) => WA.log.some((e) => waLogMatch(e, c) && e.templateId === WA.tplId && waSameDay(e.at));

  function waVisible(all) {
    const q = WA.search.trim().toLowerCase();
    return all.filter((c) => {
      if (WA.filter === "pending" && !(c.pending > 0)) return false;
      if (WA.filter === "overdue" && !c.overdue) return false;
      if (WA.filter === "paid" && c.pending > 0) return false;
      if (q && !`${c.name} ${c.business} ${c.mobile}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderWhatsAppView() {
    if (!WA.loaded) { waLoad(); return; }
    waRenderAll();
  }

  async function waLoad() {
    try {
      const r = await api("/api/whatsapp");
      WA.templates = r.templates && r.templates.length ? r.templates : WA_DEFAULTS.map((t) => ({ ...t }));
      WA.log = r.log || [];
      WA.loaded = true;
      if (!WA.templates.some((t) => t.id === WA.tplId)) WA.tplId = WA.templates[0].id;
      waBind();
      $("#waText").value = waTpl().text;
      waRenderAll();
    } catch (e) {
      showToast(e.message, "error");
    }
  }

  function waRenderAll() {
    waRenderTemplateSelect();
    waRenderClients();
    waRenderPreview();
  }

  function waRenderTemplateSelect() {
    $("#waTemplateSelect").innerHTML = WA.templates
      .map((t) => `<option value="${escapeHtml(t.id)}"${t.id === WA.tplId ? " selected" : ""}>${escapeHtml(t.name)}</option>`)
      .join("");
  }

  function waRenderClients() {
    const all = waClients();
    WA.all = all;
    const count = {
      pending: all.filter((c) => c.pending > 0).length,
      overdue: all.filter((c) => c.overdue).length,
      all: all.length,
      paid: all.filter((c) => !(c.pending > 0)).length
    };
    $$("#waFilters .chip").forEach((b) => {
      b.classList.toggle("active", b.dataset.f === WA.filter);
      const em = b.querySelector("em");
      if (em) em.textContent = count[b.dataset.f];
    });

    const rows = waVisible(all).map((c) => {
      const last = waLastSent(c);
      const today = last && waSentToday(c);
      const canPick = !!c.phone;
      const checked = canPick && WA.selected.has(c.key) ? " checked" : "";
      return `<tr>
        <td><input type="checkbox" class="wa-chk" data-key="${escapeHtml(c.key)}"${checked}${canPick ? "" : " disabled"} /></td>
        <td><strong>${escapeHtml(c.name || "—")}</strong>${c.business ? `<small>${escapeHtml(c.business)}</small>` : ""}</td>
        <td class="wa-num">${canPick ? "+" + c.phone : `<span class="wa-tag wa-tag-warn">Valid number nathi</span>`}</td>
        <td class="wa-num">${c.pending > 0 ? fmtMoney(c.pending) : "—"}</td>
        <td>${c.due ? fmtDate(c.due) : "—"}${c.overdue ? `<span class="wa-tag wa-tag-late">Overdue</span>` : ""}</td>
        <td>${last ? fmtDate(last.at) : "—"}${today ? `<span class="wa-tag wa-tag-ok">Aaje mokalyu</span>` : ""}</td>
      </tr>`;
    }).join("");
    $("#waRows").innerHTML = rows || `<tr><td colspan="6" class="wa-empty">Aa filter ma koi client nathi.</td></tr>`;

    const pickable = waVisible(all).filter((c) => c.phone && !waSentToday(c));
    $("#waSelectAll").checked = pickable.length > 0 && pickable.every((c) => WA.selected.has(c.key));
    waUpdateSendBtn();
  }

  const waSendable = () => (WA.all || []).filter((c) => c.phone && WA.selected.has(c.key));

  function waUpdateSendBtn() {
    const n = waSendable().length;
    $("#waStartLabel").textContent = `Send (${n})`;
    $("#waStartBtn").disabled = n === 0;
  }

  function waRenderPreview() {
    const all = WA.all || [];
    const c = all.find((x) => WA.selected.has(x.key)) || waVisible(all)[0]
      || { name: "Rahul Shah", business: "Shah Traders", pending: 5000, due: waToday() };
    $("#waPreview").textContent = waFill($("#waText").value, c);
    $("#waPreviewFor").textContent = c.name ? `(${c.name})` : "";
  }

  async function waPersist(okMsg) {
    const saved = await api("/api/whatsapp/templates", { method: "PUT", body: JSON.stringify({ templates: WA.templates }) });
    WA.templates = saved;
    if (!WA.templates.some((t) => t.id === WA.tplId)) WA.tplId = WA.templates[0] ? WA.templates[0].id : "";
    waRenderTemplateSelect();
    if (okMsg) showToast(okMsg, "success");
  }

  function waBind() {
    if (WA.bound) return;
    WA.bound = true;

    $("#waTemplateSelect").addEventListener("change", (e) => {
      WA.tplId = e.target.value;
      $("#waText").value = waTpl().text;
      waRenderAll();
    });
    $("#waText").addEventListener("input", waRenderPreview);

    $("#waVars").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]");
      if (!b) return;
      const ta = $("#waText");
      const tok = `{${b.dataset.v}}`;
      const s = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
      const en = ta.selectionEnd != null ? ta.selectionEnd : s;
      ta.value = ta.value.slice(0, s) + tok + ta.value.slice(en);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = s + tok.length;
      waRenderPreview();
    });

    $("#waSaveTpl").addEventListener("click", async () => {
      try {
        waTpl().text = $("#waText").value;
        await waPersist("Template save thayu.");
      } catch (e) { showToast(e.message, "error"); }
    });

    $("#waNewTpl").addEventListener("click", async () => {
      const name = $("#waNewName").value.trim();
      if (!name) { showToast("Navo template naam lakho.", "error"); return; }
      const t = { id: "WAT-" + Date.now().toString(36), name, text: $("#waText").value };
      WA.templates.push(t);
      const prev = WA.tplId;
      WA.tplId = t.id;
      try {
        await waPersist("Navo template save thayu.");
        $("#waNewName").value = "";
        waRenderAll();
      } catch (e) {
        WA.templates = WA.templates.filter((x) => x.id !== t.id);
        WA.tplId = prev;
        waRenderTemplateSelect();
        showToast(e.message, "error");
      }
    });

    $("#waDelTpl").addEventListener("click", () => {
      if (WA.templates.length <= 1) { showToast("Ochha ma ochho ek template rakhvo padse.", "error"); return; }
      const t = waTpl();
      openConfirm("Template delete karvu?", `"${t.name}" delete thase.`, async () => {
        try {
          WA.templates = WA.templates.filter((x) => x.id !== t.id);
          WA.tplId = WA.templates[0].id;
          await waPersist("Template delete thayu.");
          $("#waText").value = waTpl().text;
          waRenderAll();
        } catch (e) {
          showToast(e.message, "error");
          WA.loaded = false;
          waLoad();
        }
      });
    });

    $("#waSearch").addEventListener("input", (e) => { WA.search = e.target.value; waRenderClients(); });
    $("#waFilters").addEventListener("click", (e) => {
      const b = e.target.closest(".chip[data-f]");
      if (!b) return;
      WA.filter = b.dataset.f;
      waRenderClients();
      waRenderPreview();
    });

    $("#waSelectAll").addEventListener("change", (e) => {
      const pickable = waVisible(WA.all).filter((c) => c.phone && !waSentToday(c));
      pickable.forEach((c) => (e.target.checked ? WA.selected.add(c.key) : WA.selected.delete(c.key)));
      waRenderClients();
      waRenderPreview();
    });
    $("#waRows").addEventListener("change", (e) => {
      const chk = e.target.closest(".wa-chk");
      if (!chk) return;
      if (chk.checked) WA.selected.add(chk.dataset.key); else WA.selected.delete(chk.dataset.key);
      waRenderClients();
      waRenderPreview();
    });

    $("#waStartBtn").addEventListener("click", waOpenQueue);
    $("#waQueueClose").addEventListener("click", () => waCloseQueue(false));
    $("#waQueueSkip").addEventListener("click", () => { WA.qi += 1; waShowQueueItem(); });
    $("#waQueueOpen").addEventListener("click", waOnOpenClick);
  }

  /* ---- Send queue: ek-ek client, ek tap ma WhatsApp ---- */
  function waOpenQueue() {
    const list = waSendable();
    if (!list.length) { showToast("Koi valid number valo client select nathi.", "error"); return; }
    // Ek j number ne ek var j (duplicate number skip).
    const seen = new Set();
    WA.queue = list.filter((c) => (seen.has(c.phone) ? false : (seen.add(c.phone), true)));
    WA.qi = 0;
    $("#waQueueOverlay").hidden = false;
    waShowQueueItem();
  }

  function waShowQueueItem() {
    const total = WA.queue.length;
    if (WA.qi >= total) { waCloseQueue(true); return; }
    const c = WA.queue[WA.qi];
    const msg = waFill($("#waText").value, c);
    $("#waQueueCount").textContent = `${WA.qi + 1} / ${total}`;
    $("#waQueueBar").style.width = `${Math.round((WA.qi / total) * 100)}%`;
    $("#waQueueName").textContent = c.name || c.business || "Client";
    $("#waQueueMobile").textContent = "+" + c.phone;
    $("#waQueueMsg").textContent = msg;
    $("#waQueueOpen").href = `https://wa.me/${c.phone}?text=${encodeURIComponent(msg)}`;
  }

  function waOnOpenClick() {
    const c = WA.queue[WA.qi];
    if (!c) return;
    const t = waTpl();
    const entry = { clientKey: c.key, name: c.name, mobile: c.phone, templateId: t.id, templateName: t.name };
    WA.log.push({ ...entry, at: new Date().toISOString() });
    WA.selected.delete(c.key);
    api("/api/whatsapp/log", { method: "POST", body: JSON.stringify({ entries: [entry] }) })
      .catch((e) => showToast("Log save na thayu: " + e.message, "error"));
    WA.qi += 1;
    // Link khulva do (default action), pachi navo client batavo.
    setTimeout(waShowQueueItem, 400);
  }

  function waCloseQueue(done) {
    $("#waQueueOverlay").hidden = true;
    WA.queue = [];
    WA.qi = 0;
    if (done) showToast("Badha selected clients mate WhatsApp khuli gayu.", "success");
    waRenderClients();
    waRenderPreview();
  }

  /* ====================== Auto backups list ====================== */
  const bkSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  const BK_LABEL = { auto: "Auto (roj)", manual: "Manual", "pre-migration": "Safety copy (images move thata pehla)" };

  async function renderBackupList() {
    if (!can("backup")) return;
    const btn = $("#backupNowBtn");
    if (btn) btn.style.display = canAction("backup","create") ? "" : "none";
    if (btn && !btn.dataset.bound && canAction("backup","create")) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", async () => {
        try {
          await api("/api/backups/run", { method: "POST" });
          showToast("Backup save thayu.", "success");
          renderBackupList();
        } catch (e) { showToast(e.message, "error"); }
      });
    }
    try {
      const r = await api("/api/backups");
      $("#backupMeta").textContent = `Database size: ${bkSize(r.dbBytes)} · Files: ${r.files.count} (${bkSize(r.files.bytes)}) · chhella 30 divas na auto backups rahe che.`;
      $("#backupRows").innerHTML = r.backups.map((b) => `<tr>
        <td>${escapeHtml(fmtDate(b.day))}</td>
        <td>${escapeHtml(BK_LABEL[b.kind] || b.kind)}</td>
        <td>${bkSize(b.size)}</td>
        <td><a class="btn btn-outline btn-sm" href="/api/backups/${b.id}/download"><i class="fa-solid fa-download"></i> Download</a></td>
      </tr>`).join("") || `<tr><td colspan="4" class="wa-empty">Haju koi backup nathi.</td></tr>`;
    } catch (e) {
      showToast(e.message, "error");
    }
  }

  /* ====================== My Tasks — upgraded views ====================== */
  const TASK_STATUS = ["Open", "In Progress", "Review", "Done"];
  const TASK_PRIORITY = ["Urgent", "High", "Medium", "Low"];
  const TASKS = { list: [], loaded: false, bound: false, filter: "all", status: "all", editingId: null, view: "list", search: "", priority: "all", assignee: "all", calendarCursor: new Date(new Date().getFullYear(), new Date().getMonth(), 1) };

  const taskToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const taskPriClass = (p) => "task-pri-" + String(p || "medium").toLowerCase();
  const taskStatusClass = (s) => "task-status-" + String(s || "open").toLowerCase().replace(/[^a-z]+/g, "-");

  function taskBaseList() {
    const me = state.me;
    let list = TASKS.list;
    if (TASKS.filter === "createdByMe") list = list.filter((t) => String(t.createdBy) === String(me.id));
    else if (TASKS.filter === "mine") list = list.filter((t) => String(t.assignedTo) === String(me.id));
    if (TASKS.priority !== "all") list = list.filter((t) => t.priority === TASKS.priority);
    if (TASKS.assignee !== "all") list = list.filter((t) => String(t.assignedTo) === String(TASKS.assignee));
    if (TASKS.search) {
      const q = TASKS.search.toLowerCase();
      list = list.filter((t) => [t.title,t.notes,t.assignedToName,t.createdByName].some(v => String(v || "").toLowerCase().includes(q)));
    }
    return list;
  }

  function taskVisibleList() {
    let list = taskBaseList();
    if (TASKS.status && TASKS.status !== "all") list = list.filter((t) => t.status === TASKS.status);
    return list;
  }

  function taskCounts() {
    const me = state.me;
    return {
      mine: TASKS.list.filter((t) => String(t.assignedTo) === String(me.id)).length,
      createdByMe: TASKS.list.filter((t) => String(t.createdBy) === String(me.id)).length,
      all: TASKS.list.length
    };
  }

  function taskStatusCounts(baseList) {
    const src = baseList || taskBaseList();
    const counts = { all: src.length };
    TASK_STATUS.forEach(s => { counts[s] = src.filter(t => t.status === s).length; });
    return counts;
  }

  function updateTaskBadge() {
    const badge = $("#taskBadge");
    if (!badge) return;
    const n = TASKS.list.filter((t) => String(t.assignedTo) === String(state.me.id) && t.overdue).length;
    badge.hidden = n === 0;
    badge.textContent = n;
  }

  async function renderTasksView() {
    if (!TASKS.loaded) await taskLoad();
    try { await taskLoadAssignees(); } catch (_) { /* task list remains usable if team lookup fails */ }
    taskBind();
    taskRenderAll();
  }

  async function taskLoad() {
    try {
      TASKS.list = await api("/api/tasks");
      TASKS.loaded = true;
      updateTaskBadge();
    } catch (e) { showToast(e.message, "error"); }
  }

  function taskStatusSelect(t) {
    const canChange = canAction("tasks","edit") && (String(t.assignedTo) === String(state.me.id) || String(t.createdBy) === String(state.me.id) || canAction("tasks","manage"));
    return `<select class="task-status-select" data-task-status="${escapeHtml(t.id)}" aria-label="Change status" ${canChange ? "" : "disabled"}>${TASK_STATUS.map(s => `<option value="${s}" ${t.status===s?"selected":""}>${s}</option>`).join("")}</select>`;
  }

  function taskCard(t) {
    return `<article class="task-card ${t.overdue ? "is-overdue" : ""}" data-id="${escapeHtml(t.id)}" tabindex="0" role="button" aria-label="Open task ${escapeHtml(t.title)}">
      <div class="task-card-top"><span class="task-pri ${taskPriClass(t.priority)}">${escapeHtml(t.priority)}</span>${t.workId ? `<span class="task-work-chip" data-open-work="${escapeHtml(t.workId)}" title="Open Work Detail"><i class="fa-solid fa-briefcase"></i> ${escapeHtml(t.workId)}</span>` : ""}${t.overdue ? `<span class="task-overdue-tag">Overdue</span>` : ""}</div>
      <div class="t-title">${escapeHtml(t.title)}</div>
      ${t.notes ? `<p class="task-card-notes">${escapeHtml(t.notes)}</p>` : ""}
      <div class="t-meta"><span><i class="fa-regular fa-user"></i> ${escapeHtml(t.assignedToName || "Unassigned")}</span>${t.dueDate ? `<span class="${t.overdue ? "task-due-late" : ""}"><i class="fa-regular fa-calendar"></i> ${escapeHtml(fmtDate(t.dueDate))}</span>` : ""}</div>
      <div class="task-card-bottom">${taskStatusSelect(t)}<small>By ${escapeHtml(t.createdByName || "—")}</small></div>
    </article>`;
  }

  function taskRenderList(list) {
    if (!list.length) {
      return `<div class="task-table-empty"><i class="fa-solid fa-clipboard-check"></i><strong>No tasks found</strong><span>Try changing the filters or create a new task.</span></div>`;
    }
    const rows = list.map(t => `<tr class="${t.overdue ? "is-overdue" : ""}" data-task-row="${escapeHtml(t.id)}">
      <td class="task-table-title">
        <button type="button" class="task-title-open" data-task-open="${escapeHtml(t.id)}">${escapeHtml(t.title)}</button>
        ${t.workId ? `<button type="button" class="task-work-chip" data-open-work="${escapeHtml(t.workId)}"><i class="fa-solid fa-briefcase"></i> ${escapeHtml(t.workId)}</button>` : ""}
        ${t.notes ? `<small>${escapeHtml(t.notes)}</small>` : ""}
        ${t.overdue ? `<span class="task-overdue-tag">Overdue</span>` : ""}
      </td>
      <td><span class="task-pri ${taskPriClass(t.priority)}">${escapeHtml(t.priority || "Medium")}</span></td>
      <td>${taskStatusSelect(t)}</td>
      <td>${escapeHtml(t.createdByName || "—")}</td>
      <td><span class="task-assignee-cell"><i class="fa-regular fa-user"></i>${escapeHtml(t.assignedToName || "Unassigned")}</span></td>
      <td class="${t.overdue ? "task-due-late" : ""}">${t.dueDate ? escapeHtml(fmtDate(t.dueDate)) : "—"}</td>
      <td><button type="button" class="task-row-view" data-task-open="${escapeHtml(t.id)}" aria-label="View ${escapeHtml(t.title)}" title="View task"><i class="fa-regular fa-eye"></i></button></td>
    </tr>`).join("");
    return `<div class="task-table-wrap">
      <table class="task-data-table">
        <thead><tr><th>Title</th><th>Priority</th><th>Status</th><th>Requested by</th><th>Assigned to</th><th>Due date</th><th aria-label="Actions"></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  function taskRenderKanban(list) {
    return `<div class="task-kanban">${TASK_STATUS.map(status => {
      const items = list.filter(t => t.status === status);
      return `<section class="task-kanban-col"><div class="task-col-head"><h3>${status}</h3><span>${items.length}</span></div><div class="task-list">${items.map(taskCard).join("") || `<div class="task-empty">No tasks in this status.</div>`}</div></section>`;
    }).join("")}</div>`;
  }

  function taskRenderCalendar(list) {
    const cursor = TASKS.calendarCursor;
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthLabel = first.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    const byDate = {};
    list.filter(t => t.dueDate).forEach(t => { (byDate[t.dueDate] ||= []).push(t); });
    const datedInMonth = list.filter(t => {
      if (!t.dueDate) return false;
      const d = new Date(`${t.dueDate}T00:00:00`);
      return d.getFullYear() === year && d.getMonth() === month;
    });
    const noDate = list.filter(t => !t.dueDate);
    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push(`<div class="task-cal-cell is-empty" aria-hidden="true"></div>`);
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const items = byDate[key] || [];
      const isToday = key === taskToday();
      cells.push(`<div class="task-cal-cell ${isToday ? "is-today" : ""} ${key < taskToday() ? "is-past" : ""}">
        <div class="task-cal-date"><b>${day}</b>${isToday ? `<span>Today</span>` : ""}<small>${items.length || ""}</small></div>
        <div class="task-cal-events">${items.slice(0, 3).map(t => `<button type="button" class="task-cal-event pri-${String(t.priority).toLowerCase()}" data-task-open="${escapeHtml(t.id)}" title="${escapeHtml(t.title)} · ${escapeHtml(t.status)}"><span>${escapeHtml(t.title)}</span></button>`).join("")}${items.length > 3 ? `<small class="task-cal-more">+${items.length - 3} more</small>` : ""}</div>
      </div>`);
    }
    return `<div class="task-calendar-view">
      <div class="task-calendar-head"><div><h2>Deadline calendar</h2><p>${datedInMonth.length} task(s) due this month</p></div>
        <div class="task-calendar-nav"><button type="button" class="btn btn-outline btn-sm" data-task-calendar="-1" aria-label="Previous month"><i class="fa-solid fa-chevron-left"></i></button><strong>${escapeHtml(monthLabel)}</strong><button type="button" class="btn btn-outline btn-sm" data-task-calendar="1" aria-label="Next month"><i class="fa-solid fa-chevron-right"></i></button></div>
      </div>
      <div class="task-calendar-scroll"><div class="task-calendar-grid">
        ${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d => `<div class="task-cal-weekday">${d}</div>`).join("")}
        ${cells.join("")}
      </div></div>
      ${noDate.length ? `<section class="task-no-date"><div><strong>No due date</strong><small>${noDate.length} task(s)</small></div><div class="task-calendar-items">${noDate.map(taskCard).join("")}</div></section>` : ""}
    </div>`;
  }

  function taskRenderReports(list) {
    const total = list.length;
    const counts = Object.fromEntries(TASK_STATUS.map(s => [s, list.filter(t => t.status === s).length]));
    const done = counts.Done || 0;
    const pct = total ? Math.round(done / total * 100) : 0;
    const overdue = list.filter(t => t.overdue).length;
    const urgent = list.filter(t => t.priority === "Urgent" && t.status !== "Done").length;
    const priorities = Object.fromEntries(TASK_PRIORITY.map(p => [p, list.filter(t => t.priority === p).length]));
    const team = {};
    list.forEach(t => {
      const id = String(t.assignedTo || "unassigned");
      if (!team[id]) team[id] = { name: t.assignedToName || "Unassigned", total: 0, done: 0 };
      team[id].total++;
      if (t.status === "Done") team[id].done++;
    });
    const teamRows = Object.values(team).sort((a,b) => b.total-a.total).map(m => `<div class="task-team-row"><span>${escapeHtml(m.name)}</span><div class="task-report-track"><i style="width:${m.total ? m.done/m.total*100 : 0}%"></i></div><b>${m.done}/${m.total}</b></div>`).join("");
    return `<div class="task-reports"><div class="task-report-grid">
      <div class="task-report-card"><small>Total tasks</small><strong>${total}</strong></div>
      <div class="task-report-card"><small>Completed</small><strong>${done}</strong></div>
      <div class="task-report-card"><small>Overdue</small><strong>${overdue}</strong></div>
      <div class="task-report-card"><small>Urgent open</small><strong>${urgent}</strong></div>
    </div>
    <section class="task-report-panel"><div class="task-report-panel-head"><div><h2>Completion rate</h2><p>${done} of ${total} tasks completed</p></div><strong>${pct}%</strong></div><div class="task-progress"><span style="width:${pct}%"></span></div></section>
    <div class="task-report-columns"><section class="task-report-panel"><h2>Status breakdown</h2>${TASK_STATUS.map(status => `<div class="task-report-row"><span>${status}</span><div class="task-report-track"><i style="width:${total ? counts[status]/total*100 : 0}%"></i></div><b>${counts[status]}</b></div>`).join("")}</section>
    <section class="task-report-panel"><h2>Priority breakdown</h2>${TASK_PRIORITY.map(priority => `<div class="task-report-row"><span>${priority}</span><div class="task-report-track"><i style="width:${total ? priorities[priority]/total*100 : 0}%"></i></div><b>${priorities[priority]}</b></div>`).join("")}</section></div>
    <section class="task-report-panel"><h2>Team workload · completed / assigned</h2>${teamRows || `<div class="task-empty">No task data available.</div>`}</section></div>`;
  }

  function taskRenderOverview(list) {
    const metrics = [
      ["Total tasks", list.length, "fa-list-check"],
      ["Open", list.filter(t => t.status === "Open").length, "fa-circle-dot"],
      ["In progress", list.filter(t => t.status === "In Progress").length, "fa-spinner"],
      ["In review", list.filter(t => t.status === "Review").length, "fa-eye"],
      ["Completed", list.filter(t => t.status === "Done").length, "fa-circle-check"],
      ["Overdue", list.filter(t => t.overdue).length, "fa-clock"]
    ];
    const host = $("#taskOverview");
    if (host) host.innerHTML = metrics.map(([label,value,icon]) => `<article class="task-kpi"><span><i class="fa-solid ${icon}"></i></span><div><small>${label}</small><strong>${value}</strong></div></article>`).join("");
  }

  function taskRenderAll() {
    const baseList = taskBaseList();
    const list = taskVisibleList();
    taskRenderOverview(baseList);
    const host = $("#taskCols");
    if (!host) return;
    if (TASKS.view !== "kanban") TASKS.view = "list";
    host.innerHTML = TASKS.view === "kanban" ? taskRenderKanban(list) : taskRenderList(list);

    const c = taskCounts();
    $$("#taskFilters .chip").forEach(b => {
      b.classList.toggle("active", b.dataset.f === TASKS.filter);
      const em = b.querySelector("em");
      if (em) em.textContent = c[b.dataset.f];
    });
    const sc = taskStatusCounts(baseList);
    const statusSel = $("#taskStatusFilter");
    if (statusSel) {
      const labels = [
        ["all", "All statuses", false],
        ["Open", "Open", true],
        ["In Progress", "In Progress", true],
        ["Review", "In Review", true],
        ["Done", "Done", true]
      ];
      labels.forEach(([val, text, withCount]) => {
        const opt = statusSel.querySelector(`option[value="${val}"]`);
        if (opt) opt.textContent = withCount ? `${text} (${sc[val] ?? 0})` : text;
      });
      if (statusSel.value !== TASKS.status) statusSel.value = TASKS.status;
    }
    const toggleBtn = $("#taskViewToggleBtn");
    if (toggleBtn) {
      const isKanban = TASKS.view === "kanban";
      toggleBtn.dataset.taskView = TASKS.view;
      toggleBtn.setAttribute("aria-pressed", isKanban ? "true" : "false");
      toggleBtn.setAttribute("aria-label", isKanban ? "Kanban view (click for List view)" : "List view (click for Kanban view)");
      toggleBtn.title = isKanban ? "Kanban view (click for List)" : "List view (click for Kanban)";
      const ico = toggleBtn.querySelector("i");
      if (ico) ico.className = isKanban ? "fa-solid fa-table-columns" : "fa-solid fa-list";
    }
    const assigneeFilter = $("#taskAssigneeFilter");
    if (assigneeFilter && assigneeFilter.value !== TASKS.assignee) assigneeFilter.value = TASKS.assignee;
    updateTaskBadge();
  }

  async function taskLoadAssignees() {
    if (TASKS.assigneesLoaded) return;
    try {
      const users = await api("/api/task-assignees");
      state.taskAssignees = users;
      const sel = $("#taskAssignee");
      if (sel) {
        sel.innerHTML = users.map(u => `<option value="${u.id}">${escapeHtml(u.name)} (${escapeHtml(u.role)})</option>`).join("");
        sel.dataset.loaded = "1";
      }
      const filter = $("#taskAssigneeFilter");
      if (filter) {
        filter.innerHTML = `<option value="all">All assignees</option>` + users.map(u => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join("");
        filter.value = TASKS.assignee;
      }
      TASKS.assigneesLoaded = true;
    } catch (e) { showToast(e.message, "error"); throw e; }
  }

  async function taskOpenModal(task) {
    TASKS.editingId = task ? task.id : null;
    $("#taskModalTitle").textContent = task ? "Edit Task" : "New Task";
    $("#taskDeleteBtn").hidden = !task;
    $("#taskTitle").value = task ? task.title : "";
    $("#taskNotes").value = task ? task.notes : "";
    $("#taskDue").value = task ? task.dueDate : "";
    $("#taskPriority").value = task ? task.priority : "Medium";
    $("#taskStatus").value = task ? task.status : "Open";
    try { await taskLoadAssignees(); } catch (_) { return; }
    $("#taskAssignee").value = task ? task.assignedTo : String(state.me.id);

    const isMineOrAssigned = !task || String(task.assignedTo) === String(state.me.id) || String(task.createdBy) === String(state.me.id) || canAction("tasks","manage");
    const canEdit = !task ? canAction("tasks","create") : isMineOrAssigned && canAction("tasks","edit");
    const canChangeStatus = !task || (isMineOrAssigned && canAction("tasks","edit"));
    const canDelete = !!task && isMineOrAssigned && canAction("tasks","delete");
    const clientPicker = $("#taskClient");
    if (clientPicker) {
      if (can("clients")) {
        const taskClients = await Api.getClients("all").catch(() => []);
        clientPicker.innerHTML = `<option value="">General task (no client)</option>` + taskClients.map(c => {
          const key = String(c.clientKey || c.clientId || c.mobile || "");
          const label = c.businessName || c.clientName || c.mobile || key;
          return key ? `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>` : "";
        }).join("");
        clientPicker.closest("label")?.removeAttribute("hidden");
      } else {
        clientPicker.innerHTML = `<option value="">General task (no client)</option>`;
        clientPicker.closest("label")?.setAttribute("hidden", "");
      }
      clientPicker.value = task ? (task.clientKey || "") : "";
      clientPicker.disabled = !canEdit || !can("clients");
    }
    $("#taskDeleteBtn").hidden = !canDelete;
    [$("#taskTitle"), $("#taskAssignee"), $("#taskPriority"), $("#taskDue"), $("#taskNotes")].forEach(el => el.disabled = !canEdit);
    $("#taskStatus").disabled = !canChangeStatus;
    $("#taskForm button[type=submit]").textContent = (canEdit || canChangeStatus) ? "Save" : "Close";
    const activityWrap = $("#taskActivityWrap");
    if (task) {
      activityWrap.hidden = false;
      $("#taskActivityList").innerHTML = `<div class="task-empty">Loading activity...</div>`;
      api(`/api/tasks/${encodeURIComponent(task.id)}/activity`).then(rows => {
        if (TASKS.editingId !== task.id) return;
        $("#taskActivityList").innerHTML = rows.length ? rows.map(a => `<div class="task-activity-item"><span class="task-activity-dot"></span><div><b>${escapeHtml(a.user_name || "Team member")}</b><p>${escapeHtml(a.summary || a.action)}</p><small>${escapeHtml(new Date(a.at).toLocaleString("en-IN"))}</small></div></div>`).join("") : `<div class="task-empty">No activity recorded yet.</div>`;
      }).catch(() => { $("#taskActivityList").innerHTML = `<div class="task-empty">Activity could not be loaded.</div>`; });
    } else activityWrap.hidden = true;
    $("#taskOverlay").hidden = false;
  }
  const taskCloseModal = () => { $("#taskOverlay").hidden = true; TASKS.editingId = null; };

  async function taskSetStatus(id, status) {
    try {
      const updated = await api(`/api/tasks/${id}`, { method: "PUT", body: JSON.stringify({ status }) });
      TASKS.list = TASKS.list.map(t => t.id === updated.id ? updated : t);
      taskRenderAll();
    } catch (err) { showToast(err.message, "error"); taskRenderAll(); }
  }

  async function taskSubmit(e) {
    e.preventDefault();
    let payload = {
      title: $("#taskTitle").value.trim(), assignedTo: $("#taskAssignee").value,
      priority: $("#taskPriority").value, dueDate: $("#taskDue").value,
      notes: $("#taskNotes").value.trim(), status: $("#taskStatus").value
    };
    if (can("clients") && $("#taskClient")) payload.clientKey = $("#taskClient").value;
    if (TASKS.editingId) {
      const existing = TASKS.list.find(t => t.id === TASKS.editingId);
      const canEditDetails = existing && canAction("tasks","edit") && (String(existing.assignedTo) === String(state.me.id) || String(existing.createdBy) === String(state.me.id) || canAction("tasks","manage"));
      const canChangeStatus = !!existing && canAction("tasks","edit") && (String(existing.assignedTo) === String(state.me.id) || String(existing.createdBy) === String(state.me.id) || canAction("tasks","manage"));
      if (!canEditDetails && !canChangeStatus) { taskCloseModal(); return; }
      if (!canEditDetails) payload = { status: $("#taskStatus").value };
    } else if (!canAction("tasks","create")) { taskCloseModal(); return; }
    try {
      if (TASKS.editingId) {
        const updated = await api(`/api/tasks/${TASKS.editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        TASKS.list = TASKS.list.map(t => t.id === updated.id ? updated : t);
        showToast("Task save thayu.", "success");
      } else {
        const created = await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
        TASKS.list.unshift(created);
        showToast("Task banyu.", "success");
      }
      taskCloseModal(); taskRenderAll();
    } catch (e) { showToast(e.message, "error"); }
  }

  function taskBind() {
    if (TASKS.bound) return;
    TASKS.bound = true;
    $("#taskAddBtn").addEventListener("click", () => taskOpenModal(null));
    $("#taskModalClose").addEventListener("click", taskCloseModal);
    $("#taskForm").addEventListener("submit", taskSubmit);
    $("#taskSearch").addEventListener("input", e => { TASKS.search = e.target.value.trim(); taskRenderAll(); });
    $("#taskStatusFilter")?.addEventListener("change", e => { TASKS.status = e.target.value; taskRenderAll(); });
    $("#taskPriorityFilter").addEventListener("change", e => { TASKS.priority = e.target.value; taskRenderAll(); });
    $("#taskAssigneeFilter").addEventListener("change", e => { TASKS.assignee = e.target.value; taskRenderAll(); });
    $("#taskViewSwitch").addEventListener("click", e => {
      const toggle = e.target.closest("#taskViewToggleBtn");
      if (toggle) {
        TASKS.view = TASKS.view === "kanban" ? "list" : "kanban";
        taskRenderAll();
        return;
      }
      const b = e.target.closest("[data-task-view]"); if (!b) return;
      TASKS.view = b.dataset.taskView; taskRenderAll();
    });
    $("#taskDeleteBtn").addEventListener("click", () => {
      const id = TASKS.editingId; if (!id) return;
      const t = TASKS.list.find(x => x.id === id);
      openConfirm("Task delete karvu?", `"${t ? t.title : ""}" delete thase.`, async () => {
        try {
          await api(`/api/tasks/${id}`, { method: "DELETE" });
          TASKS.list = TASKS.list.filter(x => x.id !== id); taskCloseModal(); taskRenderAll();
          showToast("Task delete thayu.", "success");
        } catch (e) { showToast(e.message, "error"); }
      });
    });
    $("#taskFilters")?.addEventListener("click", e => {
      const b = e.target.closest(".chip[data-f]"); if (!b) return;
      TASKS.filter = b.dataset.f; taskRenderAll();
    });
    $("#taskCols").addEventListener("change", e => {
      const sel = e.target.closest("[data-task-status]");
      if (sel) { e.stopPropagation(); taskSetStatus(sel.dataset.taskStatus, sel.value); }
    });
    $("#taskCols").addEventListener("click", e => {
      const workChip = e.target.closest("[data-open-work]");
      if (workChip) {
        e.stopPropagation();
        const wid = workChip.dataset.openWork;
        window.location.hash = `work/${wid}`;
        setActiveView("work", wid);
        return;
      }
      const calendarNav = e.target.closest("[data-task-calendar]");
      if (calendarNav) {
        TASKS.calendarCursor = new Date(TASKS.calendarCursor.getFullYear(), TASKS.calendarCursor.getMonth() + Number(calendarNav.dataset.taskCalendar), 1);
        taskRenderAll();
        return;
      }
      const openTarget = e.target.closest("[data-task-open]");
      if (openTarget) {
        const t = TASKS.list.find(x => x.id === openTarget.dataset.taskOpen); if (t) taskOpenModal(t);
        return;
      }
      if (e.target.closest("select,button,a,input")) return;
      const card = e.target.closest(".task-card"); if (!card) return;
      const t = TASKS.list.find(x => x.id === card.dataset.id); if (t) taskOpenModal(t);
    });
    $("#taskCols").addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target.classList.contains("task-card")) {
        e.preventDefault(); const t = TASKS.list.find(x => x.id === e.target.dataset.id); if (t) taskOpenModal(t);
      }
    });
  }

  /* ---- Roles: what this logged-in user may see ---- */
  const ROLE_LABEL = { owner: "Owner", manager: "Manager", sales: "Sales", finance: "Finance", editor: "Editor", designer: "Designer", shooter: "Shooter", sm: "Social media", viewer: "Viewer" };
  const TEAM_ROLES = ["manager", "sales", "finance", "editor", "designer", "shooter", "sm", "viewer"];
  const VIEW_MODULE = { tasks: "tasks", dashboard: "dashboard", calendar: "calendar", clients: "clients", leads: "leads", payments: "payments", expenses: "expenses", "my-finance": "my_finance", reports: "reports", categories: "payments", export: "reports", backup: "backup", settings: "settings", packages: "clients", management: "clients", work: "work", "content-production": "work", whatsapp: "payments", "mob-project": "work", "mob-revisions": "work", "mob-assets": "work" };
  const can = (m) => {
    if (!state.me) return false;
    if (state.me.roleId) return state.me.permissions?.[m]?.view === true || state.me.permissions?.[m]?.manage === true;
    const p=state.me.permissions && state.me.permissions[m];
    if (p && typeof p === "object") return p.view === true || p.manage === true;
    const legacy=state.me.access && state.me.access[m];
    return legacy === "full" || legacy === "view";
  };
  const canAction = (m, a) => {
    if (!state.me) return false;
    if (state.me.roleId) return state.me.permissions?.[m]?.[a] === true || (a === "view" && state.me.permissions?.[m]?.manage === true);
    const p=state.me.permissions && state.me.permissions[m];
    if (p && typeof p === "object") return p[a] === true || (a === "view" && p.manage === true);
    const legacy=state.me.access && state.me.access[m];
    return legacy === "full" || (a === "view" && legacy === "view");
  };
  const viewAllowed = (v) => !VIEW_MODULE[v] || can(VIEW_MODULE[v]);
  const firstAllowedView = () => ["dashboard", "tasks", "calendar", "clients", "leads", "payments", "expenses", "my-finance", "reports", "content-production", "work", "packages", "management", "settings"].find(viewAllowed) || "no-access";

  function applyRoleToUI() {
    const me = state.me;
    document.body.classList.toggle("no-money", !can("payments"));
    const gate = (selector, module, action, hide=true) => $$(selector).forEach(el => { const allowed=canAction(module,action); el.disabled=!allowed; if(hide) el.style.display=allowed?"":"none"; });
    gate("#taskAddBtn", "tasks", "create");
    gate("#addPaymentBtn", "payments", "create");
    gate("#calAddBtn", "calendar", "create");
    gate("#addLeadBtn", "leads", "create");
    gate("#addExpenseBtn", "expenses", "create");
    gate("#mfQuickAddBtn, #mfTransferQuickBtn", "my_finance", "create");
    gate("#mfAgencySyncQuickBtn", "payments", "view");
    gate("#clientsAddBtn", "payments", "create");
    gate("#pkAddBtn, #addOneTimeJobBtn, #addPackageBtn", "payments", "create");
    gate("#workAddBtn, #cpAddBtn, #cpEmptyAdd, #mpAddBtn", "work", "create");
    gate("#waSaveTpl", "payments", "edit");
    gate("#exportCsvBtn", "payments", "view");
    gate("#exportExpensesCsvBtn", "expenses", "view");
    gate("#restoreBtn", "backup", "manage");
    $$(".nav-item[data-view]").forEach((n) => { n.style.display = viewAllowed(n.dataset.view) ? "" : "none"; });
    $$(".nav-item[data-goto]").forEach((n) => { n.style.display = can("clients") ? "" : "none"; });
    $$(".nav-parent[data-toggle]").forEach((n) => {
      const sub = document.getElementById(n.dataset.toggle);
      const anyShown = sub && [...sub.querySelectorAll(".nav-item")].some((x) => x.style.display !== "none" && !x.classList.contains("nav-soon"));
      n.style.display = anyShown ? "" : "none";
      if (sub && !anyShown) sub.style.display = "none";
    });
    const nav = $(".sidebar-nav");
    if (nav) {
      let label = null, shown = false;
      const flush = () => { if (label) label.style.display = shown ? "" : "none"; };
      [...nav.children].forEach((el) => {
        if (el.classList.contains("nav-group-label")) { flush(); label = el; shown = false; }
        else if (el.style.display !== "none" && !el.classList.contains("nav-soon")) shown = true;
      });
      flush();
    }
    const nm = $("#sidebarAgencyName"); if (nm) nm.textContent = me.name;
    const rl = $(".user-meta span"); if (rl) rl.textContent = ROLE_LABEL[me.role] || me.role;
    const pn = $(".profile-name"); if (pn) pn.textContent = me.name;
  }

  async function loadInitialData() {
    let boot = null;
    try {
      boot = await api(`/api/bootstrap?month=${encodeURIComponent(state.dashboardMonth || currentMonthKey())}`);
    } catch (_) {
      boot = null;
    }

    if (boot && boot.me) {
      state.me = boot.me;
      state.payments = Array.isArray(boot.payments) ? boot.payments : [];
      state.categories = Array.isArray(boot.categories) ? boot.categories : [];
      state.settings = { ...state.settings, ...(boot.settings || {}) };
      state.expenses = Array.isArray(boot.expenses) ? boot.expenses : [];
      state.expenseCategories = Array.isArray(boot.expenseCategories) ? boot.expenseCategories : [];
      state.leads = Array.isArray(boot.leads) ? boot.leads : [];
      state.platformOptions = Array.isArray(boot.platformOptions) ? boot.platformOptions : [];
      state.clientProfiles = boot.clientProfiles && typeof boot.clientProfiles === "object" ? boot.clientProfiles : {};

      applySettingsToUI();
      applyRoleToUI();
      renderGreeting();
      populateCategorySelects();

      if (can("dashboard") && boot.dashboard) {
        state.dashboard = boot.dashboard;
        renderDashboard();
        renderNotifications();
      } else if (can("dashboard")) {
        await loadDashboard();
      }
      if (can("tasks")) {
        TASKS.list = Array.isArray(boot.tasks) ? boot.tasks : [];
        TASKS.loaded = true;
        updateTaskBadge();
      }
    } else {
      state.me = await Api.getMe();
      // Load only what this role may read, so one 403 can't break the whole app.
      const part = (ok, fn, empty) => (ok ? fn().catch(() => empty) : Promise.resolve(empty));
      const [payments, categories, settings, expenses, expenseCategories, leads, platformOptions, clientProfiles] = await Promise.all([
        part(can("payments"), Api.getPayments, []),
        part(true, Api.getCategories, []),
        part(true, Api.getSettings, {}),
        part(can("expenses"), Api.getExpenses, []),
        part(true, Api.getExpenseCategories, []),
        part(can("leads"), Api.getLeads, []),
        part(true, Api.getPlatformOptions, []),
        part(can("clients"), Api.getClientProfiles, {})
      ]);
      state.payments = payments;
      state.categories = categories;
      state.settings = { ...state.settings, ...settings };
      state.expenses = expenses;
      state.expenseCategories = expenseCategories;
      state.leads = leads;
      state.platformOptions = platformOptions;
      state.clientProfiles = clientProfiles;

      applySettingsToUI();
      applyRoleToUI();
      renderGreeting();
      populateCategorySelects();

      if (can("dashboard")) await loadDashboard();
      if (can("tasks")) taskLoad().catch(() => {});
    }

    let { view, arg } = parseHash();
    if (!document.getElementById("view-" + view) || !viewAllowed(view)) { view = firstAllowedView(); arg = ""; }
    setActiveView(view, arg);
  }

  /* ---- Team management (Owner only, inside Settings) ---- */
  async function renderTeamCard() {
    if (!state.me || state.me.role !== "owner") return;
    const settingsHost = $("#view-settings .settings-shell") || $("#view-settings");
    let card = $("#teamCard");
    if (!card) {
      card = document.createElement("div");
      card.id = "teamCard";
      card.className = "settings-admin-stack";
      settingsHost.appendChild(card);
    }
    let users = [];
    try { users = await Api.getUsers(); }
    catch (err) {
      card.innerHTML = `<section class="card settings-panel"><h3>Team Management</h3><p class="view-subtitle">Could not load team members: ${escapeHtml(err.message)}</p></section>`;
      return;
    }

    const getInitials = (name) => {
      const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return "?";
      return parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    };
    const opts = (sel) => TEAM_ROLES.map((r) => `<option value="${r}" ${r === sel ? "selected" : ""}>${ROLE_LABEL[r]}</option>`).join("");

    const rows = users.map((u) => {
      const locked = u.role === "owner" || u.id === state.me.id;
      const roleName = u.assigned_role_name || ROLE_LABEL[u.role] || u.role;
      const roleSource = u.role === "owner" ? "Workspace owner" : u.role_id ? "Assigned role" : "Legacy role";
      const roleBadgeClass = u.role === "owner" ? "is-owner" : u.role_id ? "is-custom" : "is-legacy";
      const statusHtml = u.active
        ? `<span class="status-pill is-active"><span class="status-dot"></span>Active</span>`
        : `<span class="status-pill is-disabled"><span class="status-dot"></span>Disabled</span>`;
      const pwPendingHtml = u.must_change_password
        ? `<span class="status-sub-badge"><i class="fa-solid fa-key"></i> Password reset pending</span>`
        : "";
      const actionsHtml = locked
        ? `<span class="team-locked-pill"><i class="fa-solid fa-lock"></i> Protected</span>`
        : `<div class="team-actions-group">
            <button type="button" class="btn btn-sm team-action-btn team-access" title="Configure role and client scope"><i class="fa-solid fa-shield-halved"></i><span>Access Setup</span></button>
            <button type="button" class="btn btn-sm team-action-btn ${u.active ? "is-disable" : "is-enable"} team-toggle"><i class="fa-solid ${u.active ? "fa-user-slash" : "fa-user-check"}"></i><span>${u.active ? "Disable" : "Enable"}</span></button>
            <button type="button" class="btn btn-sm team-action-btn team-reset"><i class="fa-solid fa-key"></i><span>Reset Password</span></button>
          </div>`;
      return `<tr data-uid="${u.id}">
        <td>
          <div class="team-member-cell">
            <span class="team-avatar">${escapeHtml(getInitials(u.name))}</span>
            <div class="team-member-info">
              <div class="team-member-name">${escapeHtml(u.name)}${u.id === state.me.id ? ' <span class="team-you-tag">You</span>' : ""}</div>
            </div>
          </div>
        </td>
        <td><span class="team-email">${escapeHtml(u.email)}</span></td>
        <td>
          <div class="team-role-cell">
            <span class="role-badge ${roleBadgeClass}">${escapeHtml(roleName)}</span>
            <small>${roleSource}</small>
          </div>
        </td>
        <td><div class="team-status-cell">${statusHtml}${pwPendingHtml}</div></td>
        <td class="team-actions-col">${actionsHtml}</td>
      </tr>`;
    }).join("");

    card.innerHTML = `
      <section class="card settings-panel" id="teamDirectoryCard">
        <div class="settings-card-header">
          <div class="settings-card-title-group">
            <div class="settings-card-icon"><i class="fa-solid fa-users"></i></div>
            <div>
              <div class="settings-title-row">
                <h3>Team Management</h3>
                <span class="count-pill">${users.length} ${users.length === 1 ? "Member" : "Members"}</span>
              </div>
              <p>Manage team logins, assigned roles, and account status across your agency.</p>
            </div>
          </div>
          <a href="/activity" target="_blank" class="btn btn-outline btn-sm"><i class="fa-solid fa-clock-rotate-left"></i> Activity Log</a>
        </div>

        <div id="teamNotice"></div>

        <div class="team-add-panel">
          <div class="team-add-heading"><i class="fa-solid fa-user-plus"></i> Add Team Member</div>
          <div class="team-add-grid">
            <div class="form-group">
              <label for="tmName">Full Name</label>
              <input id="tmName" placeholder="e.g. Riya Patel" />
            </div>
            <div class="form-group">
              <label for="tmEmail">Email Address</label>
              <input id="tmEmail" type="email" placeholder="member@agency.com" />
            </div>
            <div class="form-group">
              <label for="tmRole">Base Role</label>
              <select id="tmRole">${opts("sales")}</select>
            </div>
            <div class="team-add-submit">
              <button type="button" class="btn btn-primary" id="tmAdd"><i class="fa-solid fa-plus"></i> Add Member</button>
            </div>
          </div>
        </div>

        <div class="table-scroll team-table-wrap">
          <table class="data-table team-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Email</th>
                <th>Assigned Role</th>
                <th>Account Status</th>
                <th class="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>

      <section class="card settings-panel" id="aosRoleManager">
        <div class="settings-card-header">
          <div class="settings-card-title-group">
            <div class="settings-card-icon"><i class="fa-solid fa-user-shield"></i></div>
            <div>
              <h3>Custom Roles &amp; Permissions</h3>
              <p>Select a role template or create a custom role to configure View, Create, Edit, Delete, and Manage access per module.</p>
            </div>
          </div>
        </div>

        <div class="role-create-bar">
          <div class="role-create-input-wrap">
            <i class="fa-solid fa-tag"></i>
            <input id="aosRoleName" placeholder="Enter new custom role name (e.g. Senior Editor)" />
          </div>
          <button type="button" class="btn btn-primary" id="aosRoleCreate"><i class="fa-solid fa-plus"></i> Create Custom Role</button>
        </div>

        <div class="role-section-label">Role Templates &amp; Custom Roles</div>
        <div id="aosRoleList" class="role-cards-grid"></div>
        <div id="aosRoleEditor" class="role-editor-host"></div>
      </section>

      <section class="card settings-panel" id="aosMemberAccess">
        <div class="settings-card-header">
          <div class="settings-card-title-group">
            <div class="settings-card-icon"><i class="fa-solid fa-key"></i></div>
            <div>
              <h3>Member Access Assignment</h3>
              <p>Assign a role template or custom role to a team member and restrict visibility to all clients or selected clients.</p>
            </div>
          </div>
        </div>

        <div class="access-form-grid">
          <div class="form-group">
            <label for="aosAccessMember">Team Member</label>
            <select id="aosAccessMember">
              <option value="">Select member</option>
              ${users.filter(u => u.role !== "owner").map(u => `<option value="${u.id}">${escapeHtml(u.name)} · ${escapeHtml(u.email)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label for="aosAccessRole">Role Template / Custom Role</label>
            <select id="aosAccessRole">
              <option value="">Use legacy role permissions</option>
            </select>
          </div>
          <div class="form-group">
            <label for="aosClientScopeMode">Client Scope</label>
            <select id="aosClientScopeMode">
              <option value="all">All Clients</option>
              <option value="selected">Selected Clients Only</option>
            </select>
          </div>
        </div>

        <div id="aosClientScopeList" class="client-scope-panel" style="display:none"></div>

        <div class="access-form-footer">
          <div class="access-hint-wrap">
            <i class="fa-solid fa-circle-info"></i>
            <small id="aosMemberAccessHint">Select a member to configure access.</small>
          </div>
          <button type="button" class="btn btn-primary" id="aosSaveMemberAccess" disabled><i class="fa-solid fa-check"></i> Save Member Access</button>
        </div>
      </section>`;

    let roleRows = [];
    let editingRole = null;
    const modules = ["dashboard", "tasks", "calendar", "clients", "leads", "payments", "expenses", "my_finance", "reports", "backup", "settings", "team", "activity", "work"];
    const actions = ["view", "create", "edit", "delete", "manage"];
    const MODULE_META = {
      dashboard: { label: "Dashboard", icon: "fa-solid fa-grip" },
      tasks: { label: "Tasks", icon: "fa-solid fa-list-check" },
      calendar: { label: "Calendar", icon: "fa-regular fa-calendar" },
      clients: { label: "Clients", icon: "fa-solid fa-address-book" },
      leads: { label: "Leads", icon: "fa-solid fa-user-plus" },
      payments: { label: "Payments", icon: "fa-solid fa-money-check-dollar" },
      expenses: { label: "Expenses", icon: "fa-solid fa-wallet" },
      my_finance: { label: "My Finance", icon: "fa-solid fa-vault" },
      reports: { label: "Reports", icon: "fa-solid fa-chart-line" },
      backup: { label: "Backup", icon: "fa-solid fa-database" },
      settings: { label: "Settings", icon: "fa-solid fa-gear" },
      team: { label: "Team", icon: "fa-solid fa-users" },
      activity: { label: "Activity", icon: "fa-solid fa-clock-rotate-left" },
      work: { label: "Work", icon: "fa-solid fa-film" }
    };
    const ACTION_LABEL = { view: "View", create: "Create", edit: "Edit", delete: "Delete", manage: "Manage" };

    const countRolePerms = (role) => {
      const perms = role?.permissions || {};
      let enabledModules = 0;
      let enabledChecks = 0;
      modules.forEach((m) => {
        let modHas = false;
        actions.forEach((a) => {
          if (perms[m]?.[a] === true) { enabledChecks++; modHas = true; }
        });
        if (modHas) enabledModules++;
      });
      return { enabledModules, enabledChecks };
    };

    const syncSelectedRoleCard = () => {
      const activeId = editingRole ? String(editingRole.id) : "";
      card.querySelectorAll("#aosRoleList .aos-role-pick").forEach((el) => {
        el.classList.toggle("is-selected", el.dataset.roleId === activeId);
      });
    };

    const syncAccessRoleDropdown = () => {
      const accessRoleSel = $("#aosAccessRole");
      if (!accessRoleSel) return;
      const prev = accessRoleSel.value;
      accessRoleSel.innerHTML = `<option value="">Use legacy role permissions</option>` +
        roleRows.filter(r => r.slug !== "owner").map(r => `<option value="${r.id}">${escapeHtml(r.name)}${r.is_system ? " · Template" : " · Custom"}</option>`).join("");
      if (prev && [...accessRoleSel.options].some(o => o.value === prev)) accessRoleSel.value = prev;
    };

    const renderRoleEditor = (role) => {
      editingRole = role;
      syncSelectedRoleCard();
      const host = $("#aosRoleEditor");
      if (!role) {
        host.innerHTML = `<div class="role-editor-empty"><i class="fa-solid fa-shield-halved"></i><span>Select a role card above to inspect or edit its module permissions.</span></div>`;
        return;
      }
      const perms = role.permissions || {};
      const { enabledModules, enabledChecks } = countRolePerms(role);
      const isSys = !!role.is_system;
      host.innerHTML = `
        <div class="role-editor-card ${isSys ? "is-system-role" : "is-custom-role"}">
          <div class="role-editor-head">
            <div>
              <div class="role-editor-title-row">
                <h4>${escapeHtml(role.name)}</h4>
                <span class="role-badge ${isSys ? "is-legacy" : "is-custom"}">${isSys ? "System Template" : "Custom Role"}</span>
                <span class="role-perm-summary">${enabledModules}/${modules.length} modules · ${enabledChecks} permissions</span>
              </div>
              <p class="role-editor-sub">Permission Matrix</p>
            </div>
          </div>
          ${isSys ? `<div class="role-system-notice"><i class="fa-solid fa-lock"></i><span>System templates are protected and read-only. Create a custom role above to customize permissions.</span></div>` : ""}
          <div class="table-scroll perm-matrix-scroll">
            <table class="data-table perm-matrix-table">
              <thead>
                <tr>
                  <th>Module</th>
                  ${actions.map(a => `<th class="perm-col-head">${ACTION_LABEL[a]}</th>`).join("")}
                </tr>
              </thead>
              <tbody>
                ${modules.map(m => {
                  const meta = MODULE_META[m] || { label: m, icon: "fa-solid fa-cube" };
                  const rowActive = actions.some(a => perms[m]?.[a] === true);
                  return `<tr class="${rowActive ? "has-perms" : ""} ${isSys ? "is-locked" : ""}">
                    <td class="perm-module-cell"><span class="perm-module-name"><i class="${meta.icon}"></i><span>${escapeHtml(meta.label)}</span></span></td>
                    ${actions.map(a => `<td class="perm-cell"><label class="perm-check-label" title="${escapeHtml(meta.label)} — ${ACTION_LABEL[a]}"><input type="checkbox" class="perm-checkbox" data-perm-module="${m}" data-perm-action="${a}" ${perms[m]?.[a] === true ? "checked" : ""} ${isSys ? "disabled" : ""} aria-label="${escapeHtml(meta.label)} ${ACTION_LABEL[a]}"></label></td>`).join("")}
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
          <div class="role-editor-footer">
            <small class="role-editor-note"><i class="fa-solid fa-circle-info"></i> Manage unlocks module overview/oversight without granting Create, Edit, or Delete.</small>
            <div class="role-editor-actions">
              ${isSys ? "" : `<button type="button" class="btn btn-outline btn-danger-outline" id="aosRoleDelete"><i class="fa-regular fa-trash-can"></i> Delete Role</button>`}
              <button type="button" class="btn btn-primary" id="aosRoleSave" ${isSys ? "disabled" : ""}><i class="fa-solid fa-check"></i> Save Permissions</button>
            </div>
          </div>
        </div>`;
    };

    const loadRoleManager = async () => {
      try {
        roleRows = await Api.getRoles();
        $("#aosRoleList").innerHTML = roleRows.map((r) => {
          const { enabledModules } = countRolePerms(r);
          const isSys = !!r.is_system;
          return `<button type="button" class="role-select-card aos-role-pick ${isSys ? "is-system" : "is-custom"}" data-role-id="${r.id}">
            <div class="role-card-top">
              <span class="role-card-icon"><i class="fa-solid ${isSys ? "fa-lock" : "fa-sliders"}"></i></span>
              <span class="role-card-check"><i class="fa-solid fa-circle-check"></i></span>
            </div>
            <div class="role-card-name">${escapeHtml(r.name)}</div>
            <div class="role-card-meta">
              <span class="role-card-type">${isSys ? "System Template" : "Custom Role"}</span>
              <span class="role-card-count">${enabledModules}/${modules.length} modules</span>
            </div>
          </button>`;
        }).join("");
        syncAccessRoleDropdown();
        const target = editingRole
          ? roleRows.find(r => String(r.id) === String(editingRole.id)) || null
          : (roleRows.find(r => !r.is_system) || roleRows[0] || null);
        renderRoleEditor(target);
      } catch (e) {
        $("#aosRoleList").innerHTML = `<p class="view-subtitle">${escapeHtml(e.message)}</p>`;
      }
    };
    await loadRoleManager();

    $("#aosRoleList").onclick = (e) => {
      const b = e.target.closest("[data-role-id]");
      if (b) renderRoleEditor(roleRows.find(r => String(r.id) === b.dataset.roleId) || null);
    };
    $("#aosRoleCreate").onclick = async () => {
      const name = $("#aosRoleName").value.trim();
      if (!name) return showToast("Please enter a role name", "error");
      const permissions = {};
      modules.forEach(m => { permissions[m] = { view: false, create: false, edit: false, delete: false, manage: false }; });
      try {
        const r = await Api.createRole({ name, permissions });
        $("#aosRoleName").value = "";
        editingRole = r;
        await loadRoleManager();
        renderRoleEditor(r);
        showToast("Custom role created", "success");
      } catch (e) { showToast(e.message, "error"); }
    };
    $("#aosRoleName").onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); $("#aosRoleCreate").click(); }
    };
    $("#aosRoleEditor").onchange = (e) => {
      const cb = e.target.closest(".perm-checkbox");
      if (!cb) return;
      const tr = cb.closest("tr");
      if (tr) tr.classList.toggle("has-perms", [...tr.querySelectorAll(".perm-checkbox")].some(x => x.checked));
    };
    $("#aosRoleEditor").onclick = async (e) => {
      const saveBtn = e.target.closest("#aosRoleSave");
      if (saveBtn && editingRole) {
        const permissions = {};
        modules.forEach(m => {
          permissions[m] = {};
          actions.forEach(a => {
            const el = $(`#aosRoleEditor [data-perm-module="${m}"][data-perm-action="${a}"]`);
            permissions[m][a] = !!el?.checked;
          });
        });
        try {
          await Api.updateRole(editingRole.id, { name: editingRole.name, permissions });
          await loadRoleManager();
          showToast("Permissions saved", "success");
        } catch (err) { showToast(err.message, "error"); }
      }
      const delBtn = e.target.closest("#aosRoleDelete");
      if (delBtn && editingRole) {
        if (!confirm(`Delete role ${editingRole.name}?`)) return;
        try {
          await Api.deleteRole(editingRole.id);
          editingRole = null;
          await loadRoleManager();
          showToast("Role deleted", "success");
        } catch (err) { showToast(err.message, "error"); }
      }
    };

    // Owner-only member role + client-scope assignment.
    let accessClients = [];
    try { accessClients = await Api.getClients("all"); } catch (_) { accessClients = []; }
    syncAccessRoleDropdown();

    const drawScopeClients = (selected = []) => {
      const host = $("#aosClientScopeList");
      if (!host) return;
      const optionRows = accessClients.map(c => {
        const key = String(c.clientKey || c.clientId || c.mobile || c.clientName || "");
        if (!key) return "";
        const label = c.businessName || c.clientName || c.mobile || key;
        const isChecked = selected.includes(key);
        return `<label class="scope-client-item" data-client-search="${escapeHtml((label + " " + (c.mobile || "")).toLowerCase())}">
          <input type="checkbox" class="perm-checkbox" data-scope-client="${escapeHtml(key)}" ${isChecked ? "checked" : ""}>
          <span class="scope-client-meta">
            <b>${escapeHtml(label)}</b>
            ${c.mobile ? `<small>${escapeHtml(c.mobile)}</small>` : ""}
          </span>
        </label>`;
      }).join("");
      host.innerHTML = optionRows
        ? `<div class="scope-panel-head">
            <span class="scope-panel-title">Selected Clients <span class="count-pill" id="aosScopeSelectedCount">0 selected</span></span>
            <div class="scope-search-wrap"><i class="fa-solid fa-magnifying-glass"></i><input id="aosClientScopeSearch" type="search" placeholder="Search clients by name or phone..." /></div>
          </div>
          <div id="aosClientScopeOptions" class="scope-clients-grid">${optionRows}</div>`
        : `<p class="view-subtitle">No clients found. Add client records first.</p>`;

      const updateCount = () => {
        const badge = $("#aosScopeSelectedCount");
        if (badge) badge.textContent = `${host.querySelectorAll("[data-scope-client]:checked").length} selected`;
      };
      updateCount();
      host.onchange = (e) => { if (e.target.matches("[data-scope-client]")) updateCount(); };
      const search = $("#aosClientScopeSearch");
      if (search) {
        search.oninput = () => {
          const q = search.value.trim().toLowerCase();
          host.querySelectorAll("[data-client-search]").forEach(el => {
            el.style.display = el.dataset.clientSearch.includes(q) ? "" : "none";
          });
        };
      }
    };

    const scopeModeSel = $("#aosClientScopeMode");
    scopeModeSel.onchange = () => {
      const host = $("#aosClientScopeList");
      host.style.display = scopeModeSel.value === "selected" ? "block" : "none";
    };

    $("#aosAccessMember").onchange = async () => {
      const id = $("#aosAccessMember").value;
      const btn = $("#aosSaveMemberAccess");
      btn.disabled = !id;
      if (!id) {
        $("#aosMemberAccessHint").textContent = "Select a member to configure access.";
        $("#aosClientScopeList").style.display = "none";
        return;
      }
      try {
        const a = await Api.getUserAccess(id);
        $("#aosAccessRole").value = a.user.role_id ? String(a.user.role_id) : "";
        scopeModeSel.value = a.clientScope || "all";
        scopeModeSel.onchange();
        drawScopeClients(a.clientKeys || []);
        $("#aosMemberAccessHint").textContent = `Current scope: ${a.clientScope === "selected" ? (a.clientKeys.length + " selected client keys") : "All clients"}. Member must log in again for changes to take effect.`;
      } catch (err) { showToast(err.message, "error"); }
    };

    $("#aosSaveMemberAccess").onclick = async () => {
      const id = $("#aosAccessMember").value;
      if (!id) return;
      const mode = scopeModeSel.value;
      const clientKeys = mode === "selected" ? [...$("#aosClientScopeList").querySelectorAll("[data-scope-client]:checked")].map(x => x.dataset.scopeClient) : [];
      const roleId = $("#aosAccessRole").value ? Number($("#aosAccessRole").value) : null;
      try {
        await Api.updateUserAccess(id, { roleId, clientScopeMode: mode, clientKeys });
        showToast("Member access saved. Member must log in again.", "success");
        await renderTeamCard();
      } catch (err) { showToast(err.message, "error"); }
    };

    card.querySelectorAll(".team-access").forEach(btn => btn.addEventListener("click", () => {
      const id = btn.closest("tr")?.dataset.uid;
      $("#aosAccessMember").value = id || "";
      $("#aosAccessMember").dispatchEvent(new Event("change"));
      $("#aosMemberAccess").scrollIntoView({ behavior: "smooth", block: "center" });
    }));

    const notice = (title, pw) => {
      $("#teamNotice").innerHTML = `<div class="team-notice-banner">
        <div class="team-notice-head"><i class="fa-solid fa-key"></i> <b>${escapeHtml(title)}</b></div>
        <div class="team-notice-pw">Temporary password: <code>${escapeHtml(pw)}</code></div>
        <small>This is shown only once. Share it with the member; they will set a new password on first login.</small>
      </div>`;
    };

    $("#tmAdd").onclick = async () => {
      try {
        const r = await Api.createUser({ name: $("#tmName").value, email: $("#tmEmail").value, role: $("#tmRole").value });
        await renderTeamCard();
        notice(`${r.user.name} added to team`, r.tempPassword);
      } catch (err) { showToast(err.message, "error"); }
    };

    card.onchange = async (e) => {
      const sel = e.target.closest(".team-role");
      if (!sel) return;
      try {
        await Api.updateUser(sel.closest("tr").dataset.uid, { role: sel.value });
        showToast("Role updated", "success");
      } catch (err) {
        showToast(err.message, "error");
        await renderTeamCard();
      }
    };

    card.onclick = async (e) => {
      const tr = e.target.closest("tr[data-uid]");
      if (!tr) return;
      const uid = tr.dataset.uid;
      const u = users.find((x) => String(x.id) === uid);
      if (e.target.closest(".team-toggle")) {
        try { await Api.updateUser(uid, { active: !u.active }); await renderTeamCard(); }
        catch (err) { showToast(err.message, "error"); }
      } else if (e.target.closest(".team-reset")) {
        openConfirm("Reset member password?", `${u.name} will receive a new temporary password and be signed out from all devices.`, async () => {
          try {
            const r = await Api.resetUserPassword(uid);
            await renderTeamCard();
            notice(`Password reset for ${u.name}`, r.tempPassword);
          } catch (err) { showToast(err.message, "error"); }
        });
      }
    };
  }

  /* Expose safe internal helpers to modular My Finance & Mobile UI scripts (same origin) */
  window.AgencyOSMyFinanceBridge = {
    api,
    fmtMoney,
    fmtDate,
    fmtDateTime,
    showToast,
    escapeHtml,
    makeReportPdf,
    initials,
    can,
    canAction,
    openConfirm,
    getMe: () => state.me,
    getSettings: () => state.settings,
    refreshPayments: async () => { if (can("payments")) state.payments = await Api.getPayments(); }
  };

  window.AgencyOSMobileBridge = {
    api,
    fmtMoney,
    fmtDate,
    showToast,
    escapeHtml,
    initials,
    can,
    canAction,
    setActiveView,
    getState: () => state,
    getTasks: () => TASKS.list,
    setTasks: (list) => { TASKS.list = Array.isArray(list) ? list : []; TASKS.loaded = true; updateTaskBadge(); },
    loadDashboard,
    openPaymentModal,
    openClientDrawer,
    taskOpenModal,
    openAddWorkModal: () => { $("#workAddSingleBtn")?.click(); },
    openWeDetail: (id) => {
      if (id) {
        window.location.hash = `work/${encodeURIComponent(id)}`;
      }
    },
    toggleDarkMode: () => $("#darkModeToggle")?.click(),
    openNotif: () => $("#notifBtn")?.click(),
    openSidebar: () => $("#burgerBtn")?.click(),
    logout: () => $("#logoutBtn")?.click()
  };

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  document.addEventListener("DOMContentLoaded", async () => {
    initNavigation();
    initContentProduction();
    initSidebarToggle();
    initDarkModeToggle();
    initNotifications();
    initPaymentsToolbar();
    initPaymentModal();
    initCollectPaymentModal();
    initConfirmDialog();
    initClientSearch();
    initClientDrawer();
    initLeadModal();
    initLeadDrawer();
    initLeadsToolbar();
    initCategoryForm();
    initReportsToolbar();
    initExpenseModal();
    initExpensesToolbar();
    initExportButtons();
    initBackupRestore();
    initCalendar();
    initPdfReports();
    initSettingsView();
    initGlobalSearch();
    initProfileAndLogout();
    initDashboardFilter();
    initOneTimeJobModal();
    initPackageTypePicker();
    initPostReelPackageModal();
    initManagementPackageModal();
    initAddTypePicker();
    initClientPickerModal();
    initPackagesModule();
    initManagementModule();
    initWorkModule();

    try {
      await loadInitialData();
    } catch (err) {
      showToast("Failed to load data: " + err.message, "error");
    } finally {
      const loader = $("#appLoader");
      if (loader) loader.style.display = "none";
    }
  });
})();

/* ====================================================================== */
/* Custom dropdowns: every <select> gets a styled, searchable popup.      */
/* The real <select> stays in the DOM (hidden), so all existing code that */
/* reads/sets .value, .options or listens to "change" keeps working.      */
/* Opt out with data-native on a <select>.                                */
/* ====================================================================== */
(function () {
  "use strict";
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const indexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
  let open = null; // { sel, btn, pop, items, hl }

  const labelOf = (sel) => {
    const o = sel.options[sel.selectedIndex];
    return o ? o.textContent.trim() : "";
  };

  function closeList() {
    if (!open) return;
    open.pop.remove();
    open.btn.classList.remove("open");
    open.btn.setAttribute("aria-expanded", "false");
    open = null;
  }

  function choose(sel, btn, index) {
    const opt = sel.options[index];
    if (!opt || opt.disabled) return;
    const changed = sel.selectedIndex !== index;
    sel.selectedIndex = index; // our override refreshes the label
    closeList();
    btn.focus();
    if (changed) {
      sel.dispatchEvent(new Event("input", { bubbles: true }));
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function highlight(i, scroll) {
    if (!open) return;
    open.items.forEach((it, n) => it.el.classList.toggle("hl", n === i));
    open.hl = i;
    if (scroll && open.items[i]) open.items[i].el.scrollIntoView({ block: "nearest" });
  }

  function visibleItems() {
    return open.items.map((it, n) => ({ it, n })).filter((x) => !x.it.el.hidden && !x.it.disabled);
  }

  function openList(sel, btn) {
    closeList();
    if (!sel.isConnected || sel.disabled) return;
    const pop = document.createElement("div");
    pop.className = "cs-pop";
    pop.setAttribute("role", "listbox");
    const list = document.createElement("div");
    list.className = "cs-list";
    const items = [];
    const addOption = (opt, index) => {
      const el = document.createElement("div");
      el.className = "cs-opt" + (index === sel.selectedIndex ? " sel" : "") + (opt.disabled ? " dis" : "");
      el.textContent = opt.textContent.trim() || "\u00A0";
      el.setAttribute("role", "option");
      el.addEventListener("mousedown", (e) => e.preventDefault());
      el.addEventListener("click", () => choose(sel, btn, index));
      list.appendChild(el);
      items.push({ el, index, disabled: opt.disabled, text: el.textContent.toLowerCase() });
    };
    let idx = 0;
    [...sel.children].forEach((child) => {
      if (child.tagName === "OPTGROUP") {
        const g = document.createElement("div");
        g.className = "cs-group";
        g.textContent = child.label;
        list.appendChild(g);
        [...child.children].forEach((o) => addOption(o, idx++));
      } else if (child.tagName === "OPTION") addOption(child, idx++);
    });
    let search = null;
    if (items.length >= 8) {
      search = document.createElement("input");
      search.type = "text";
      search.className = "cs-search";
      search.placeholder = "Search…";
      search.autocomplete = "off";
      search.addEventListener("input", () => {
        const q = search.value.trim().toLowerCase();
        items.forEach((it) => { it.el.hidden = !!q && !it.text.includes(q); });
        const first = visibleItems()[0];
        highlight(first ? first.n : -1, true);
      });
      pop.appendChild(search);
    }
    pop.appendChild(list);
    document.body.appendChild(pop);
    btn.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    open = { sel, btn, pop, items, hl: -1, search };

    // position (fixed, flips upward when there is no room below)
    const r = btn.getBoundingClientRect();
    pop.style.minWidth = Math.max(r.width, 160) + "px";
    pop.style.maxHeight = Math.min(320, Math.floor(window.innerHeight * 0.55)) + "px";
    const ph = pop.offsetHeight;
    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8 && r.top > ph + 14) top = r.top - ph - 6;
    let left = r.left;
    if (left + pop.offsetWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = Math.max(8, top) + "px";
    pop.style.left = left + "px";

    const cur = items.findIndex((it) => it.index === sel.selectedIndex);
    highlight(cur, true);
    if (search && !window.matchMedia("(pointer: coarse)").matches) search.focus();
  }

  function enhance(sel) {
    if (sel.dataset.cs || sel.multiple || sel.size > 1 || sel.hasAttribute("data-native")) return;
    sel.dataset.cs = "1";

    const wrap = document.createElement("span");
    wrap.className = "cs-wrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    const label = document.createElement("span");
    label.className = "cs-label";
    const caret = document.createElement("span");
    caret.className = "cs-caret";
    caret.innerHTML = '<svg width="10" height="6" viewBox="0 0 10 6" fill="none"><path d="M1 1L5 5L9 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.append(label, caret);

    sel.parentNode.insertBefore(wrap, sel);
    wrap.append(btn, sel);
    sel.classList.add("cs-native");
    sel.tabIndex = -1;

    const refresh = () => { label.textContent = labelOf(sel) || "\u00A0"; };
    const syncAttrs = () => {
      const cls = [...sel.classList].filter((c) => c !== "cs-native").join(" ");
      btn.className = "cs-btn " + cls + (open && open.btn === btn ? " open" : "") + (btn.classList.contains("cs-invalid") ? " cs-invalid" : "");
      btn.disabled = sel.disabled;
      btn.title = sel.title || "";
      btn.style.display = sel.hidden || sel.style.display === "none" ? "none" : "";
    };

    // keep working when code sets sel.value / sel.selectedIndex directly
    Object.defineProperty(sel, "value", {
      configurable: true,
      get() { return valueDesc.get.call(sel); },
      set(v) { valueDesc.set.call(sel, v); refresh(); }
    });
    Object.defineProperty(sel, "selectedIndex", {
      configurable: true,
      get() { return indexDesc.get.call(sel); },
      set(v) { indexDesc.set.call(sel, v); refresh(); }
    });

    new MutationObserver(refresh).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["selected", "label", "value"] });
    new MutationObserver(syncAttrs).observe(sel, { attributes: true, attributeFilter: ["class", "disabled", "hidden", "style", "title"] });
    sel.addEventListener("change", () => { btn.classList.remove("cs-invalid"); refresh(); });
    sel.addEventListener("invalid", () => { btn.classList.add("cs-invalid"); btn.focus(); });
    if (sel.form) sel.form.addEventListener("reset", () => setTimeout(refresh, 0));

    btn.addEventListener("click", () => { open && open.btn === btn ? closeList() : openList(sel, btn); });
    btn.addEventListener("keydown", (e) => {
      if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); openList(sel, btn); }
    });

    refresh();
    syncAttrs();
  }

  // keyboard control while the list is open
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    const vis = visibleItems();
    const pos = vis.findIndex((x) => x.n === open.hl);
    if (e.key === "Escape") { e.preventDefault(); const b = open.btn; closeList(); b.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); const nx = vis[Math.min(pos + 1, vis.length - 1)]; if (nx) highlight(nx.n, true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); const pv = vis[Math.max(pos - 1, 0)]; if (pv) highlight(pv.n, true); }
    else if (e.key === "Enter") { e.preventDefault(); const it = open.items[open.hl]; if (it) choose(open.sel, open.btn, it.index); }
    else if (e.key === "Tab") closeList();
  }, true);
  document.addEventListener("mousedown", (e) => {
    if (open && !open.pop.contains(e.target) && !open.btn.contains(e.target)) closeList();
  }, true);
  window.addEventListener("scroll", (e) => { if (open && !open.pop.contains(e.target) && document.activeElement !== open.search) closeList(); }, true);
  let csLastW = window.innerWidth; window.addEventListener("resize", () => { if (window.innerWidth !== csLastW) { csLastW = window.innerWidth; closeList(); } });

  const scan = (root) => {
    if (root.matches && root.matches("select")) enhance(root);
    if (root.querySelectorAll) root.querySelectorAll("select").forEach(enhance);
  };
  const start = () => {
    scan(document);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); })))
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

/* ====================================================================== */
/* Custom date picker: every <input type="date"> gets a styled calendar.  */
/* The real input stays in the DOM (hidden): .value is still YYYY-MM-DD,  */
/* and "input"/"change" events still fire. Opt out with data-native.      */
/* ====================================================================== */
(function () {
  "use strict";
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const SHORT = MONTHS.map((m) => m.slice(0, 3));
  const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const isoMonth = (y, m) => `${y}-${pad(m + 1)}`;
  const parse = (s, isMonth = false) => {
    if (isMonth) {
      const m = /^(\d{4})-(\d{2})$/.exec(s || "");
      return m ? { y: +m[1], m: +m[2] - 1, d: 1 } : null;
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
  };
  const fmt = (s, isMonth = false) => {
    const p = parse(s, isMonth);
    if (!p) return "";
    return isMonth ? `${MONTHS[p.m]} ${p.y}` : `${pad(p.d)} ${SHORT[p.m]} ${p.y}`;
  };
  const todayIso = () => { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()); };
  const thisMonthIso = () => { const t = new Date(); return isoMonth(t.getFullYear(), t.getMonth()); };
  const CAL_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

  let cur = null; // { inp, btn, pop, view, y, m, isMonth }

  function closePicker() {
    if (!cur) return;
    cur.pop.remove();
    cur.btn.classList.remove("open");
    cur = null;
  }

  function inRange(inp, s) {
    if (inp.min && s < inp.min) return false;
    if (inp.max && s > inp.max) return false;
    return true;
  }

  function choose(s) {
    const { inp, btn } = cur;
    const changed = inp.value !== s;
    inp.value = s; // our override refreshes the label
    closePicker();
    btn.focus();
    if (changed) {
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function render() {
    const { inp, pop, view, y, m, isMonth } = cur;
    const sel = inp.value;
    const today = isMonth ? thisMonthIso() : todayIso();
    let html = "";
    if (view === "days" && !isMonth) {
      html += `<div class="dp-head">
        <button type="button" class="dp-nav" data-dp="prev" aria-label="Previous month">‹</button>
        <button type="button" class="dp-title" data-dp="months">${MONTHS[m]} ${y} <span>▾</span></button>
        <button type="button" class="dp-nav" data-dp="next" aria-label="Next month">›</button></div>`;
      html += `<div class="dp-week">${WEEK.map((w) => `<span>${w}</span>`).join("")}</div><div class="dp-grid">`;
      const lead = (new Date(y, m, 1).getDay() + 6) % 7;
      const start = new Date(y, m, 1 - lead);
      for (let i = 0; i < 42; i++) {
        const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const s = iso(dt.getFullYear(), dt.getMonth(), dt.getDate());
        const cls = ["dp-day"];
        if (dt.getMonth() !== m) cls.push("out");
        if (s === sel) cls.push("sel");
        if (s === today) cls.push("today");
        const ok = inRange(inp, s);
        if (!ok) cls.push("dis");
        html += `<button type="button" class="${cls.join(" ")}" data-dp-day="${s}" ${ok ? "" : "disabled"}>${dt.getDate()}</button>`;
      }
      html += "</div>";
    } else {
      html += `<div class="dp-head">
        <button type="button" class="dp-nav" data-dp="prev-year" aria-label="Previous year">‹</button>
        <span class="dp-title static">${y}</span>
        <button type="button" class="dp-nav" data-dp="next-year" aria-label="Next year">›</button></div><div class="dp-months">`;
      const sp = parse(sel, isMonth);
      html += MONTHS.map((n, i) => {
        const monIso = isoMonth(y, i);
        const ok = !isMonth || inRange(inp, monIso);
        return `<button type="button" class="dp-mon ${sp && sp.y === y && sp.m === i ? "sel" : ""}" data-dp-month="${i}" ${ok ? "" : "disabled"}>${SHORT[i]}</button>`;
      }).join("");
      html += "</div>";
    }
    html += `<div class="dp-foot">${inp.required ? "<span></span>" : `<button type="button" class="dp-link" data-dp="clear">Clear</button>`}
      <button type="button" class="dp-link" data-dp="today" ${inRange(inp, today) ? "" : "disabled"}>${isMonth ? "This month" : "Today"}</button></div>`;
    pop.innerHTML = html;
  }

  function openPicker(inp, btn) {
    closePicker();
    if (!inp.isConnected || inp.disabled) return;
    const isMonth = inp.dataset.dpMode === "month";
    const fallback = isMonth ? thisMonthIso() : todayIso();
    const p = parse(inp.value, isMonth) || parse(fallback, isMonth);
    const pop = document.createElement("div");
    pop.className = "dp-pop";
    pop.addEventListener("mousedown", (e) => e.preventDefault());
    pop.addEventListener("click", (e) => {
      const day = e.target.closest("[data-dp-day]");
      if (day) { choose(day.dataset.dpDay); return; }
      const mon = e.target.closest("[data-dp-month]");
      if (mon) {
        if (cur.isMonth) { choose(isoMonth(cur.y, +mon.dataset.dpMonth)); return; }
        cur.m = +mon.dataset.dpMonth; cur.view = "days"; render(); return;
      }
      const a = e.target.closest("[data-dp]");
      if (!a) return;
      const act = a.dataset.dp;
      if (act === "prev") { cur.m--; if (cur.m < 0) { cur.m = 11; cur.y--; } render(); }
      else if (act === "next") { cur.m++; if (cur.m > 11) { cur.m = 0; cur.y++; } render(); }
      else if (act === "prev-year") { cur.y--; render(); }
      else if (act === "next-year") { cur.y++; render(); }
      else if (act === "months") { cur.view = "months"; render(); }
      else if (act === "today") choose(cur.isMonth ? thisMonthIso() : todayIso());
      else if (act === "clear") choose("");
    });
    document.body.appendChild(pop);
    btn.classList.add("open");
    cur = { inp, btn, pop, view: isMonth ? "months" : "days", y: p.y, m: p.m, isMonth };
    render();

    const r = btn.getBoundingClientRect();
    const ph = pop.offsetHeight;
    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8 && r.top > ph + 14) top = r.top - ph - 6;
    let left = r.left;
    if (left + pop.offsetWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = Math.max(8, top) + "px";
    pop.style.left = left + "px";
  }

  function enhance(inp) {
    if (inp.dataset.dp || (inp.type !== "date" && inp.type !== "month") || inp.hasAttribute("data-native")) return;
    const isMonth = inp.type === "month";
    inp.dataset.dp = "1";
    inp.dataset.dpMode = isMonth ? "month" : "date";
    const wrap = document.createElement("span");
    wrap.className = "cs-wrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "dialog");
    const label = document.createElement("span");
    label.className = "cs-label";
    const icon = document.createElement("span");
    icon.className = "cs-caret dp-icon";
    icon.innerHTML = CAL_ICON;
    btn.append(label, icon);

    inp.parentNode.insertBefore(wrap, inp);
    wrap.append(btn, inp);
    inp.classList.add("cs-native");
    inp.tabIndex = -1;

    const refresh = () => {
      const t = fmt(inp.value, isMonth);
      label.textContent = t || inp.getAttribute("placeholder") || (isMonth ? "Select month" : "Select date");
      label.classList.toggle("dp-empty", !t);
    };
    const syncAttrs = () => {
      const cls = [...inp.classList].filter((c) => c !== "cs-native").join(" ");
      btn.className = "cs-btn dp-btn " + cls + (cur && cur.btn === btn ? " open" : "") + (btn.classList.contains("cs-invalid") ? " cs-invalid" : "");
      btn.disabled = inp.disabled;
      btn.title = inp.title || "";
      btn.style.display = inp.hidden || inp.style.display === "none" ? "none" : "";
    };
    Object.defineProperty(inp, "value", {
      configurable: true,
      get() { return valueDesc.get.call(inp); },
      set(v) { valueDesc.set.call(inp, v); refresh(); }
    });
    new MutationObserver(syncAttrs).observe(inp, { attributes: true, attributeFilter: ["class", "disabled", "hidden", "style", "title"] });
    inp.addEventListener("change", () => { btn.classList.remove("cs-invalid"); refresh(); });
    inp.addEventListener("invalid", () => { btn.classList.add("cs-invalid"); btn.focus(); });
    if (inp.form) inp.form.addEventListener("reset", () => setTimeout(refresh, 0));
    btn.addEventListener("click", () => { cur && cur.btn === btn ? closePicker() : openPicker(inp, btn); });
    btn.addEventListener("keydown", (e) => {
      if (!cur && ["ArrowDown", "Enter", " "].includes(e.key)) { e.preventDefault(); openPicker(inp, btn); }
    });
    refresh();
    syncAttrs();
  }

  document.addEventListener("keydown", (e) => {
    if (cur && e.key === "Escape") { e.preventDefault(); const b = cur.btn; closePicker(); b.focus(); }
  }, true);
  document.addEventListener("mousedown", (e) => {
    if (cur && !cur.pop.contains(e.target) && !cur.btn.contains(e.target)) closePicker();
  }, true);
  window.addEventListener("scroll", (e) => { if (cur && !cur.pop.contains(e.target)) closePicker(); }, true);
  window.addEventListener("resize", closePicker);

  const scan = (root) => {
    if (root.matches && root.matches('input[type="date"], input[type="month"]')) enhance(root);
    if (root.querySelectorAll) root.querySelectorAll('input[type="date"], input[type="month"]').forEach(enhance);
  };
  const start = () => {
    scan(document);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); })))
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
