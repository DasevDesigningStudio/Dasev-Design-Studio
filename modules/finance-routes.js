/* ============================================================================
   AgencyOS — My Finance API Routes (/api/my-finance/*)
   User-isolated relational financial ledger with PostgreSQL RLS + audit trail.
   ============================================================================ */

const fe = require("./finance-engine");

function mountFinanceRoutes(app, deps) {
  const { pool, loadData, saveInlineUploadToAppFiles, canMoney, logActivity } = deps;

  const {
    FINANCE_SCOPES,
    ACCOUNT_TYPES,
    ACCOUNT_STATUSES,
    TX_STATUSES,
    INCOME_SOURCES,
    PAYMENT_METHODS,
    cleanStr,
    roundMoney,
    validDateStr,
    validMonthStr,
    isUuid,
    istToday,
    assertNoSensitiveSecrets,
    computeSalaryTotals,
    computeLoanState,
    withFinanceTx,
    seedUserFinanceCategories,
    auditFinance,
    recomputeAccountBalances,
    resolvePeriodRange,
    computeDashboardMetrics,
    buildFinanceReport,
    collectAgencySyncCandidates
  } = fe;

  async function saveAttachment(db, userId, entityType, entityId, attachment) {
    if (!attachment || !attachment.dataUrl || !saveInlineUploadToAppFiles) return null;
    const saved = await saveInlineUploadToAppFiles(db, attachment.dataUrl, attachment.fileName || "receipt");
    if (!saved) return null;
    const { rows } = await db.query(
      `INSERT INTO finance_attachments (user_id, entity_type, entity_id, app_file_id, file_name, mime, size, file_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [userId, entityType, entityId || null, saved.appFileId, saved.title, saved.mime, saved.size, saved.fileUrl]
    );
    return rows[0];
  }

  /* ----------------------------- Meta & Dashboard --------------------------- */
  app.get("/api/my-finance/meta", async (req, res) => {
    try {
      const result = await withFinanceTx(pool, req.user, async (db, uid) => {
        await seedUserFinanceCategories(db, uid);
        const [cats, accts, contacts] = await Promise.all([
          db.query(`SELECT * FROM finance_categories WHERE user_id = $1 OR user_id IS NULL ORDER BY scope, kind, name`, [uid]),
          db.query(`SELECT * FROM finance_accounts WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC`, [uid]),
          db.query(`SELECT * FROM finance_contacts WHERE user_id = $1 ORDER BY lower(name)`, [uid])
        ]);
        return {
          scopes: FINANCE_SCOPES,
          accountTypes: ACCOUNT_TYPES,
          accountStatuses: ACCOUNT_STATUSES,
          incomeSources: INCOME_SOURCES,
          paymentMethods: PAYMENT_METHODS,
          categories: cats.rows,
          accounts: accts.rows,
          contacts: contacts.rows,
          canAgencySync: canMoney(req.user)
        };
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/my-finance/dashboard", async (req, res) => {
    try {
      const range = resolvePeriodRange(cleanStr(req.query.period, "month"), cleanStr(req.query.from), cleanStr(req.query.to));
      const scopeFilter = FINANCE_SCOPES.includes(req.query.scope) ? req.query.scope : "all";
      const includeMeta = req.query.includeMeta === "1";
      const data = await withFinanceTx(pool, req.user, async (db, uid) => {
        if (includeMeta) await seedUserFinanceCategories(db, uid);
        const queries = [
          db.query(`SELECT * FROM finance_accounts WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC`, [uid]),
          db.query(
            `SELECT t.*, fa.nickname AS account_name, ta.nickname AS to_account_name,
              (SELECT att.file_url FROM finance_attachments att WHERE att.entity_id = t.id AND att.entity_type = 'transaction' ORDER BY att.created_at DESC LIMIT 1) AS attachment_url
             FROM finance_transactions t
             LEFT JOIN finance_accounts fa ON fa.id = t.account_id
             LEFT JOIN finance_accounts ta ON ta.id = t.to_account_id
             WHERE t.user_id = $1 ${scopeFilter !== "all" ? "AND t.scope = $2" : ""}
             ORDER BY t.tx_date DESC, t.created_at DESC`,
            scopeFilter !== "all" ? [uid, scopeFilter] : [uid]
          ),
          db.query(`SELECT * FROM finance_salary_records WHERE user_id = $1 ORDER BY salary_month DESC`, [uid]),
          db.query(`SELECT * FROM finance_loans WHERE user_id = $1 ORDER BY loan_date DESC`, [uid]),
          db.query(`SELECT * FROM finance_savings_goals WHERE user_id = $1 ORDER BY created_at DESC`, [uid]),
          db.query(`SELECT * FROM finance_budgets WHERE user_id = $1`, [uid])
        ];
        if (includeMeta) {
          queries.push(
            db.query(`SELECT * FROM finance_categories WHERE user_id = $1 OR user_id IS NULL ORDER BY scope, kind, name`, [uid]),
            db.query(`SELECT * FROM finance_contacts WHERE user_id = $1 ORDER BY lower(name)`, [uid])
          );
        }
        const results = await Promise.all(queries);
        const [accts, txs, salaries, loans, goals, budgets, cats, contacts] = results;
        const today = istToday();
        const normalizedLoans = loans.rows.map((l) => {
          const st = computeLoanState(l.principal_amount, [{ amount: l.settled_amount }], l.due_date ? String(l.due_date).slice(0, 10) : null, today);
          return { ...l, status: st.status, remaining_amount: st.remaining };
        });
        const out = computeDashboardMetrics({
          accounts: accts.rows,
          transactions: txs.rows,
          salaries: salaries.rows,
          loans: normalizedLoans,
          goals: goals.rows,
          budgets: budgets.rows,
          range
        });
        if (includeMeta) {
          out.meta = {
            scopes: FINANCE_SCOPES,
            accountTypes: ACCOUNT_TYPES,
            accountStatuses: ACCOUNT_STATUSES,
            incomeSources: INCOME_SOURCES,
            paymentMethods: PAYMENT_METHODS,
            categories: cats.rows,
            accounts: accts.rows,
            contacts: contacts.rows,
            canAgencySync: canMoney(req.user)
          };
        }
        return out;
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ----------------------------- Accounts & Reconciliation ------------------ */
  app.get("/api/my-finance/accounts", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        return (await db.query(`SELECT * FROM finance_accounts WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC`, [uid])).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/accounts", async (req, res) => {
    try {
      assertNoSensitiveSecrets(req.body);
      const nickname = cleanStr(req.body.nickname || req.body.bankName);
      if (!nickname) return res.status(400).json({ error: "Account nickname jaruri che." });
      const accountType = ACCOUNT_TYPES.includes(req.body.accountType) ? req.body.accountType : "bank_savings";
      const bankName = cleanStr(req.body.bankName, accountType === "cash" ? "Cash Wallet" : "");
      const accountHolder = cleanStr(req.body.accountHolder, req.user.name || "");
      const openingBalance = roundMoney(req.body.openingBalance);
      const openingDate = validDateStr(req.body.openingDate) || istToday();
      const status = ACCOUNT_STATUSES.includes(req.body.status) ? req.body.status : "active";
      const notes = cleanStr(req.body.notes);
      const isDefault = !!req.body.isDefault;

      const created = await withFinanceTx(pool, req.user, async (db, uid) => {
        if (isDefault) {
          await db.query(`UPDATE finance_accounts SET is_default = FALSE WHERE user_id = $1`, [uid]);
        }
        const { rows } = await db.query(
          `INSERT INTO finance_accounts
             (user_id, bank_name, nickname, account_type, account_holder, opening_balance, opening_date, current_balance, status, notes, is_default)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$6,$8,$9,$10) RETURNING *`,
          [uid, bankName, nickname, accountType, accountHolder, openingBalance, openingDate, status, notes, isDefault]
        );
        await auditFinance(db, req.user, "account_created", "account", rows[0].id, `Added account ${nickname} (Opening ₹${openingBalance})`, null, rows[0]);
        return rows[0];
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put("/api/my-finance/accounts/:id", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid account ID." });
      assertNoSensitiveSecrets(req.body);
      const updated = await withFinanceTx(pool, req.user, async (db, uid) => {
        const cur = (await db.query(`SELECT * FROM finance_accounts WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!cur) return null;
        const nickname = cleanStr(req.body.nickname, cur.nickname);
        if (!nickname) throw new Error("Account nickname khali nathi rakhi shakat.");
        const accountType = ACCOUNT_TYPES.includes(req.body.accountType) ? req.body.accountType : cur.account_type;
        const bankName = req.body.bankName !== undefined ? cleanStr(req.body.bankName) : cur.bank_name;
        const accountHolder = req.body.accountHolder !== undefined ? cleanStr(req.body.accountHolder) : cur.account_holder;
        const openingBalance = req.body.openingBalance !== undefined ? roundMoney(req.body.openingBalance) : roundMoney(cur.opening_balance);
        const openingDate = req.body.openingDate ? (validDateStr(req.body.openingDate) || cur.opening_date) : cur.opening_date;
        const status = ACCOUNT_STATUSES.includes(req.body.status) ? req.body.status : cur.status;
        const notes = req.body.notes !== undefined ? cleanStr(req.body.notes) : cur.notes;
        const isDefault = req.body.isDefault !== undefined ? !!req.body.isDefault : cur.is_default;
        if (isDefault) await db.query(`UPDATE finance_accounts SET is_default = FALSE WHERE user_id = $1 AND id <> $2`, [uid, cur.id]);
        await db.query(
          `UPDATE finance_accounts
           SET bank_name=$3, nickname=$4, account_type=$5, account_holder=$6, opening_balance=$7, opening_date=$8, status=$9, notes=$10, is_default=$11, updated_at=now()
           WHERE id = $1 AND user_id = $2`,
          [cur.id, uid, bankName, nickname, accountType, accountHolder, openingBalance, openingDate, status, notes, isDefault]
        );
        const recomputed = await recomputeAccountBalances(db, uid, [cur.id]);
        await auditFinance(db, req.user, "account_updated", "account", cur.id, `Updated account ${nickname}`, cur, recomputed[0]);
        return recomputed[0];
      });
      if (!updated) return res.status(404).json({ error: "Account malyu nahi." });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get("/api/my-finance/accounts/:id/transactions", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid account ID." });
      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const acc = (await db.query(`SELECT * FROM finance_accounts WHERE id = $1 AND user_id = $2`, [req.params.id, uid])).rows[0];
        if (!acc) return null;
        const txs = (await db.query(
          `SELECT t.*, fa.nickname AS account_name, ta.nickname AS to_account_name
           FROM finance_transactions t
           LEFT JOIN finance_accounts fa ON fa.id = t.account_id
           LEFT JOIN finance_accounts ta ON ta.id = t.to_account_id
           WHERE t.user_id = $1 AND (t.account_id = $2 OR t.to_account_id = $2)
           ORDER BY t.tx_date DESC, t.created_at DESC`,
          [uid, acc.id]
        )).rows;
        return { account: acc, transactions: txs };
      });
      if (!out) return res.status(404).json({ error: "Account malyu nahi." });
      res.json(out);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/accounts/:id/reconcile", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid account ID." });
      assertNoSensitiveSecrets(req.body);
      const actualBalance = Number(req.body.actualBalance);
      if (!Number.isFinite(actualBalance)) return res.status(400).json({ error: "Valid statement balance nakho." });
      const recDate = validDateStr(req.body.date) || istToday();
      const notes = cleanStr(req.body.notes, "Manual bank/cash balance reconciliation");

      const result = await withFinanceTx(pool, req.user, async (db, uid) => {
        const acc = (await db.query(`SELECT * FROM finance_accounts WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!acc) return null;
        const recomputed = await recomputeAccountBalances(db, uid, [acc.id]);
        const curBal = roundMoney(recomputed[0].current_balance);
        const diff = roundMoney(roundMoney(actualBalance) - curBal);
        if (diff === 0) {
          return { account: recomputed[0], adjusted: false, diff: 0, transaction: null };
        }
        const direction = diff > 0 ? "credit" : "debit";
        const tx = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, amount, tx_date, account_id, payment_method, status, description, notes, metadata)
           VALUES ($1,'reconciliation','personal',$2,'Reconciliation','Manual Adjustment',$3,$4,$5,'Adjustment','completed',$6,$7,$8::jsonb)
           RETURNING *`,
          [
            uid,
            `Balance Reconciliation (${acc.nickname})`,
            Math.abs(diff),
            recDate,
            acc.id,
            `Adjusted ledger ₹${curBal} -> ₹${roundMoney(actualBalance)}`,
            notes,
            JSON.stringify({ direction, previousBalance: curBal, reconciledTo: roundMoney(actualBalance) })
          ]
        )).rows[0];
        const finalAcc = (await recomputeAccountBalances(db, uid, [acc.id]))[0];
        await auditFinance(db, req.user, "account_reconciled", "account", acc.id, `Reconciled ${acc.nickname}: ₹${curBal} -> ₹${finalAcc.current_balance}`, { balance: curBal }, { balance: finalAcc.current_balance, txId: tx.id });
        return { account: finalAcc, adjusted: true, diff, transaction: tx };
      });
      if (!result) return res.status(404).json({ error: "Account malyu nahi." });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Categories --------------------------------- */
  app.get("/api/my-finance/categories", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        await seedUserFinanceCategories(db, uid);
        return (await db.query(`SELECT * FROM finance_categories WHERE user_id = $1 OR user_id IS NULL ORDER BY scope, kind, name`, [uid])).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/categories", async (req, res) => {
    try {
      const scope = FINANCE_SCOPES.includes(req.body.scope) ? req.body.scope : "personal";
      const kind = req.body.kind === "income" ? "income" : "expense";
      const name = cleanStr(req.body.name).slice(0, 60);
      if (!name) return res.status(400).json({ error: "Category name jaruri che." });
      const created = await withFinanceTx(pool, req.user, async (db, uid) => {
        const { rows } = await db.query(
          `INSERT INTO finance_categories (user_id, scope, kind, name, icon, color, is_system)
           VALUES ($1, $2, $3, $4, $5, $6, FALSE) RETURNING *`,
          [uid, scope, kind, name, cleanStr(req.body.icon, "fa-tag"), cleanStr(req.body.color, "#12756c")]
        );
        return rows[0];
      });
      res.status(201).json(created);
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "Aa category pehla thi che." });
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Transactions & Transfers ------------------- */
  app.get("/api/my-finance/transactions", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        const cond = [`t.user_id = $1`];
        const vals = [uid];
        const pushCond = (sql, v) => { vals.push(v); cond.push(sql.replace("$?", `$${vals.length}`)); };
        if (req.query.txType && req.query.txType !== "all") pushCond(`t.tx_type = $?`, cleanStr(req.query.txType));
        if (req.query.scope && req.query.scope !== "all") pushCond(`t.scope = $?`, cleanStr(req.query.scope));
        if (req.query.status && req.query.status !== "all") pushCond(`t.status = $?`, cleanStr(req.query.status));
        if (req.query.category && req.query.category !== "all") pushCond(`lower(t.category) = lower($?)`, cleanStr(req.query.category));
        if (isUuid(req.query.accountId)) {
          vals.push(req.query.accountId);
          cond.push(`(t.account_id = $${vals.length} OR t.to_account_id = $${vals.length})`);
        }
        if (validDateStr(req.query.from)) pushCond(`t.tx_date >= $?`, validDateStr(req.query.from));
        if (validDateStr(req.query.to)) pushCond(`t.tx_date <= $?`, validDateStr(req.query.to));
        if (cleanStr(req.query.search)) {
          const q = `%${cleanStr(req.query.search)}%`;
          vals.push(q);
          const p = `$${vals.length}`;
          cond.push(`(t.title ILIKE ${p} OR t.category ILIKE ${p} OR t.counterparty ILIKE ${p} OR t.source ILIKE ${p} OR t.notes ILIKE ${p})`);
        }
        return (await db.query(
          `SELECT t.*, fa.nickname AS account_name, ta.nickname AS to_account_name,
             (SELECT att.file_url FROM finance_attachments att WHERE att.entity_id = t.id AND att.entity_type = 'transaction' ORDER BY att.created_at DESC LIMIT 1) AS attachment_url
           FROM finance_transactions t
           LEFT JOIN finance_accounts fa ON fa.id = t.account_id
           LEFT JOIN finance_accounts ta ON ta.id = t.to_account_id
           WHERE ${cond.join(" AND ")}
           ORDER BY t.tx_date DESC, t.created_at DESC
           LIMIT 500`,
          vals
        )).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/transactions", async (req, res) => {
    try {
      assertNoSensitiveSecrets(req.body);
      const allowedCreate = ["income", "expense", "owner_contribution", "owner_withdrawal"];
      const txType = allowedCreate.includes(req.body.txType) ? req.body.txType : "expense";
      const scope = FINANCE_SCOPES.includes(req.body.scope) ? req.body.scope : "personal";
      const title = cleanStr(req.body.title);
      const amount = roundMoney(req.body.amount);
      if (!title) return res.status(400).json({ error: "Transaction title jaruri che." });
      if (!(amount > 0)) return res.status(400).json({ error: "Amount 0 karta vadhare hovi joie." });
      const accountId = req.body.accountId;
      if (!isUuid(accountId)) return res.status(400).json({ error: "Account select karvu jaruri che." });
      const txDate = validDateStr(req.body.txDate) || istToday();
      const status = TX_STATUSES.includes(req.body.status) && req.body.status !== "reversed" ? req.body.status : "completed";
      const category = cleanStr(req.body.category, txType === "income" ? "Other Income" : "Other");
      const source = cleanStr(req.body.source);
      const counterparty = cleanStr(req.body.counterparty || req.body.paidTo);
      const paymentMethod = cleanStr(req.body.paymentMethod, "UPI");
      const refCode = cleanStr(req.body.referenceCode);
      const sourceRefType = cleanStr(req.body.sourceRefType) || null;
      const sourceRefId = cleanStr(req.body.sourceRefId) || null;

      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const acc = (await db.query(`SELECT id, nickname FROM finance_accounts WHERE id = $1 AND user_id = $2`, [accountId, uid])).rows[0];
        if (!acc) throw new Error("Selected account malyu nahi.");

        const { rows } = await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, reference_code, source_ref_type, source_ref_id, is_recurring, recurring_rule, description, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           RETURNING *`,
          [
            uid, txType, scope, title, category, source, counterparty, amount, txDate, accountId,
            paymentMethod, status, refCode, sourceRefType, sourceRefId,
            !!req.body.isRecurring, cleanStr(req.body.recurringRule),
            cleanStr(req.body.description), cleanStr(req.body.notes)
          ]
        );
        const created = rows[0];
        const att = req.body.attachment ? await saveAttachment(db, uid, "transaction", created.id, req.body.attachment) : null;
        await recomputeAccountBalances(db, uid, [accountId]);
        await auditFinance(db, req.user, "tx_created", "transaction", created.id, `${txType} ₹${amount} — ${title} (${acc.nickname})`, null, created);
        return { ...created, account_name: acc.nickname, attachment_url: att?.file_url || "" };
      });
      res.status(201).json(out);
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "Duplicate transaction reference blocked." });
      res.status(400).json({ error: err.message });
    }
  });

  app.put("/api/my-finance/transactions/:id", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid transaction ID." });
      assertNoSensitiveSecrets(req.body);
      const updated = await withFinanceTx(pool, req.user, async (db, uid) => {
        const cur = (await db.query(`SELECT * FROM finance_transactions WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!cur) return null;
        if (cur.status === "reversed" || cur.tx_type === "reversal") {
          throw new Error("Reversed or audit reversal transactions cannot be edited.");
        }
        const newAccountId = req.body.accountId && isUuid(req.body.accountId) ? req.body.accountId : cur.account_id;
        if (newAccountId) {
          const okAcc = (await db.query(`SELECT 1 FROM finance_accounts WHERE id = $1 AND user_id = $2`, [newAccountId, uid])).rows[0];
          if (!okAcc) throw new Error("Selected account malyu nahi.");
        }
        const amount = req.body.amount !== undefined ? roundMoney(req.body.amount) : roundMoney(cur.amount);
        if (!(amount > 0)) throw new Error("Amount 0 karta vadhare hovi joie.");
        const status = TX_STATUSES.includes(req.body.status) && req.body.status !== "reversed" ? req.body.status : cur.status;
        const { rows } = await db.query(
          `UPDATE finance_transactions
           SET scope=$3, title=$4, category=$5, source=$6, counterparty=$7, amount=$8, tx_date=$9, account_id=$10, payment_method=$11, status=$12, description=$13, notes=$14, updated_at=now()
           WHERE id = $1 AND user_id = $2 RETURNING *`,
          [
            cur.id, uid,
            FINANCE_SCOPES.includes(req.body.scope) ? req.body.scope : cur.scope,
            cleanStr(req.body.title, cur.title),
            cleanStr(req.body.category, cur.category),
            req.body.source !== undefined ? cleanStr(req.body.source) : cur.source,
            req.body.counterparty !== undefined ? cleanStr(req.body.counterparty) : cur.counterparty,
            amount,
            validDateStr(req.body.txDate) || cur.tx_date,
            newAccountId,
            cleanStr(req.body.paymentMethod, cur.payment_method),
            status,
            req.body.description !== undefined ? cleanStr(req.body.description) : cur.description,
            req.body.notes !== undefined ? cleanStr(req.body.notes) : cur.notes
          ]
        );
        if (req.body.attachment) await saveAttachment(db, uid, "transaction", cur.id, req.body.attachment);
        await recomputeAccountBalances(db, uid, [cur.account_id, cur.to_account_id, newAccountId]);
        await auditFinance(db, req.user, "tx_updated", "transaction", cur.id, `Updated ${rows[0].title} (₹${amount})`, cur, rows[0]);
        return rows[0];
      });
      if (!updated) return res.status(404).json({ error: "Transaction malyu nahi." });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/transactions/:id/reverse", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid transaction ID." });
      const reason = cleanStr(req.body.reason, "Reversed by user");
      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const cur = (await db.query(`SELECT * FROM finance_transactions WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!cur) return null;
        if (cur.status === "reversed") throw new Error("Aa transaction pehla thi j reversed che.");
        if (cur.tx_type === "reversal") throw new Error("Reversal entry ne phari reverse nathi kari shakat.");

        const revRow = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, to_account_id, payment_method, status, reverses_tx_id, description, notes)
           VALUES ($1,'reversal',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'completed',$12,$13,$14) RETURNING *`,
          [
            uid, cur.scope, `REVERSAL: ${cur.title}`, cur.category, cur.source, cur.counterparty,
            cur.amount, istToday(), cur.account_id, cur.to_account_id, cur.payment_method,
            cur.id, `Reverses transaction ${cur.id}`, reason
          ]
        )).rows[0];

        const origUpdated = (await db.query(
          `UPDATE finance_transactions SET status = 'reversed', reversed_by_tx_id = $3, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *`,
          [cur.id, uid, revRow.id]
        )).rows[0];

        // If this reversed tx was linked to a salary record, revert salary payment status to pending cleanly.
        if (cur.source_ref_type === "salary_record" && isUuid(cur.source_ref_id)) {
          await db.query(
            `UPDATE finance_salary_records SET payment_status = 'pending', ledger_tx_id = NULL, actual_credit_date = NULL, updated_at = now()
             WHERE user_id = $1 AND id = $2`,
            [uid, cur.source_ref_id]
          );
        }
        // If linked to a loan payment, remove that settlement payment effect & recompute loan balance cleanly.
        if (cur.source_ref_type === "loan_payment" && isUuid(cur.source_ref_id)) {
          const lp = (await db.query(`DELETE FROM finance_loan_payments WHERE user_id = $1 AND id = $2 RETURNING loan_id`, [uid, cur.source_ref_id])).rows[0];
          if (lp) {
            const loan = (await db.query(`SELECT * FROM finance_loans WHERE id = $1 AND user_id = $2 FOR UPDATE`, [lp.loan_id, uid])).rows[0];
            if (loan) {
              const allPays = (await db.query(`SELECT amount FROM finance_loan_payments WHERE loan_id = $1`, [loan.id])).rows;
              const st = computeLoanState(loan.principal_amount, allPays, loan.due_date ? String(loan.due_date).slice(0, 10) : null, istToday());
              await db.query(
                `UPDATE finance_loans SET settled_amount=$2, remaining_amount=$3, status=$4, updated_at=now() WHERE id=$1`,
                [loan.id, st.settled, st.remaining, st.status]
              );
            }
          }
        }

        await recomputeAccountBalances(db, uid, [cur.account_id, cur.to_account_id]);
        await auditFinance(db, req.user, "tx_reversed", "transaction", cur.id, `Reversed ${cur.title} (₹${cur.amount}) — ${reason}`, cur, { reversedOriginal: origUpdated, reversalEntry: revRow });
        return { original: origUpdated, reversal: revRow };
      });
      if (!out) return res.status(404).json({ error: "Transaction malyu nahi." });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/transfers", async (req, res) => {
    try {
      assertNoSensitiveSecrets(req.body);
      const fromAccountId = req.body.fromAccountId;
      const toAccountId = req.body.toAccountId;
      const amount = roundMoney(req.body.amount);
      if (!isUuid(fromAccountId) || !isUuid(toAccountId)) return res.status(400).json({ error: "Both Source ane Destination accounts select karo." });
      if (fromAccountId === toAccountId) return res.status(400).json({ error: "Same account ma transfer na thay." });
      if (!(amount > 0)) return res.status(400).json({ error: "Transfer amount 0 karta vadhare hovi joie." });
      const transferDate = validDateStr(req.body.date || req.body.txDate) || istToday();
      const kind = ["bank_transfer", "cash_deposit", "cash_withdrawal", "internal"].includes(req.body.transferKind) ? req.body.transferKind : "bank_transfer";
      const notes = cleanStr(req.body.notes);

      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const accts = (await db.query(`SELECT id, nickname FROM finance_accounts WHERE user_id = $1 AND id = ANY($2::uuid[])`, [uid, [fromAccountId, toAccountId]])).rows;
        const fromAcc = accts.find((a) => a.id === fromAccountId);
        const toAcc = accts.find((a) => a.id === toAccountId);
        if (!fromAcc || !toAcc) throw new Error("Account not found.");

        const tx = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, to_account_id, payment_method, status, description, notes)
           VALUES ($1,'transfer','personal',$2,'Internal Transfer',$3,$4,$5,$6,$7,$8,'Transfer','completed',$9,$10)
           RETURNING *`,
          [
            uid,
            cleanStr(req.body.title, `Transfer: ${fromAcc.nickname} → ${toAcc.nickname}`),
            fromAcc.nickname,
            toAcc.nickname,
            amount,
            transferDate,
            fromAccountId,
            toAccountId,
            `Internal transfer (${kind.replace("_", " ")})`,
            notes
          ]
        )).rows[0];

        const transfer = (await db.query(
          `INSERT INTO finance_transfers (user_id, transaction_id, from_account_id, to_account_id, transfer_kind, amount, transfer_date, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [uid, tx.id, fromAccountId, toAccountId, kind, amount, transferDate, notes]
        )).rows[0];

        const updatedAccounts = await recomputeAccountBalances(db, uid, [fromAccountId, toAccountId]);
        await auditFinance(db, req.user, "transfer_created", "transfer", transfer.id, `Transferred ₹${amount}: ${fromAcc.nickname} -> ${toAcc.nickname}`, null, transfer);
        return { transfer, transaction: tx, accounts: updatedAccounts };
      });
      res.status(201).json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Salary Management -------------------------- */
  app.get("/api/my-finance/salaries", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        const sals = (await db.query(
          `SELECT s.*, a.nickname AS account_name
           FROM finance_salary_records s
           LEFT JOIN finance_accounts a ON a.id = s.account_id
           WHERE s.user_id = $1
           ORDER BY s.salary_month DESC, s.created_at DESC`,
          [uid]
        )).rows;
        const deds = (await db.query(`SELECT * FROM finance_salary_deductions WHERE user_id = $1`, [uid])).rows;
        return sals.map((s) => ({ ...s, deductions: deds.filter((d) => d.salary_record_id === s.id) }));
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/salaries", async (req, res) => {
    try {
      assertNoSensitiveSecrets(req.body);
      const companyName = cleanStr(req.body.companyName);
      const employeeName = cleanStr(req.body.employeeName, req.user.name || "");
      const salaryMonth = validMonthStr(req.body.salaryMonth);
      if (!companyName || !salaryMonth) return res.status(400).json({ error: "Company Name ane Salary Month (YYYY-MM) jaruri che." });

      const calc = computeSalaryTotals({
        grossSalary: req.body.grossSalary,
        bonus: req.body.bonus,
        incentives: req.body.incentives,
        pfDeduction: req.body.pfDeduction,
        ptDeduction: req.body.ptDeduction,
        otherDeductions: req.body.otherDeductions
      });
      const paymentStatus = ["pending", "received", "partial"].includes(req.body.paymentStatus) ? req.body.paymentStatus : "pending";
      const accountId = isUuid(req.body.accountId) ? req.body.accountId : null;
      if (paymentStatus === "received" && !accountId) {
        return res.status(400).json({ error: "Received salary mate Credit Bank Account select karo." });
      }

      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        let slipUrl = "";
        if (req.body.slipAttachment) {
          const att = await saveAttachment(db, uid, "salary", null, req.body.slipAttachment);
          slipUrl = att?.file_url || "";
        }
        const sal = (await db.query(
          `INSERT INTO finance_salary_records
             (user_id, company_name, employee_name, salary_month, basic_salary, gross_salary, pf_deduction, pt_deduction, other_deductions, bonus, incentives, net_salary, expected_credit_date, actual_credit_date, payment_status, account_id, slip_file_url, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
          [
            uid, companyName, employeeName, salaryMonth,
            roundMoney(req.body.basicSalary), calc.gross, calc.pf, calc.pt, calc.other,
            roundMoney(req.body.bonus), roundMoney(req.body.incentives), calc.netSalary,
            validDateStr(req.body.expectedCreditDate),
            paymentStatus === "received" ? (validDateStr(req.body.actualCreditDate) || istToday()) : validDateStr(req.body.actualCreditDate),
            paymentStatus, accountId, slipUrl, cleanStr(req.body.notes)
          ]
        )).rows[0];

        const dedLines = [
          ["PF", "Provident Fund", calc.pf],
          ["PT", "Professional Tax", calc.pt],
          ["Other", "Other Deductions", calc.other]
        ].filter(([, , amt]) => amt > 0);
        for (const [dType, label, amt] of dedLines) {
          await db.query(
            `INSERT INTO finance_salary_deductions (user_id, salary_record_id, deduction_type, label, amount) VALUES ($1,$2,$3,$4,$5)`,
            [uid, sal.id, dType, label, amt]
          );
        }

        // Only received salaries post cash/bank inflow to prevent counting earned salary twice.
        if (paymentStatus === "received" && accountId && calc.netSalary > 0) {
          const tx = (await db.query(
            `INSERT INTO finance_transactions
               (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, source_ref_type, source_ref_id, description, notes)
             VALUES ($1,'income','personal',$2,'Monthly Salary','Monthly Salary',$3,$4,$5,$6,'Bank Transfer','completed','salary_record',$7,$8,$9)
             RETURNING *`,
            [
              uid,
              `Salary — ${companyName} (${salaryMonth})`,
              companyName,
              calc.netSalary,
              sal.actual_credit_date || istToday(),
              accountId,
              sal.id,
              `Net salary credited (Gross ₹${calc.gross} - Ded ₹${calc.totalDeductions})`,
              sal.notes
            ]
          )).rows[0];
          await db.query(`UPDATE finance_salary_records SET ledger_tx_id = $2 WHERE id = $1`, [sal.id, tx.id]);
          sal.ledger_tx_id = tx.id;
          await recomputeAccountBalances(db, uid, [accountId]);
        }

        await auditFinance(db, req.user, "salary_created", "salary", sal.id, `Added salary ${salaryMonth} (${companyName}) Net ₹${calc.netSalary} [${paymentStatus}]`, null, sal);
        return sal;
      });
      res.status(201).json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put("/api/my-finance/salaries/:id", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid salary ID." });
      assertNoSensitiveSecrets(req.body);
      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const cur = (await db.query(`SELECT * FROM finance_salary_records WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!cur) return null;
        const companyName = cleanStr(req.body.companyName, cur.company_name);
        const employeeName = cleanStr(req.body.employeeName, cur.employee_name);
        const salaryMonth = req.body.salaryMonth ? (validMonthStr(req.body.salaryMonth) || cur.salary_month) : cur.salary_month;
        if (!companyName || !salaryMonth) throw new Error("Company Name ane Salary Month (YYYY-MM) jaruri che.");

        const calc = computeSalaryTotals({
          grossSalary: req.body.grossSalary !== undefined ? req.body.grossSalary : cur.gross_salary,
          bonus: req.body.bonus !== undefined ? req.body.bonus : cur.bonus,
          incentives: req.body.incentives !== undefined ? req.body.incentives : cur.incentives,
          pfDeduction: req.body.pfDeduction !== undefined ? req.body.pfDeduction : cur.pf_deduction,
          ptDeduction: req.body.ptDeduction !== undefined ? req.body.ptDeduction : cur.pt_deduction,
          otherDeductions: req.body.otherDeductions !== undefined ? req.body.otherDeductions : cur.other_deductions
        });

        let paymentStatus = ["pending", "received", "partial"].includes(req.body.paymentStatus) ? req.body.paymentStatus : cur.payment_status;
        if (cur.ledger_tx_id && paymentStatus !== "received") {
          throw new Error("Already received salary cannot be switched back to pending directly — reverse its ledger transaction instead.");
        }
        const accountId = req.body.accountId && isUuid(req.body.accountId) ? req.body.accountId : cur.account_id;
        if (paymentStatus === "received" && !accountId) {
          throw new Error("Received salary mate Credit Bank Account select karo.");
        }

        let slipUrl = cur.slip_file_url || "";
        if (req.body.slipAttachment) {
          const att = await saveAttachment(db, uid, "salary", cur.id, req.body.slipAttachment);
          slipUrl = att?.file_url || slipUrl;
        }

        const actualCreditDate = paymentStatus === "received"
          ? (validDateStr(req.body.actualCreditDate) || (cur.actual_credit_date ? String(cur.actual_credit_date).slice(0, 10) : istToday()))
          : validDateStr(req.body.actualCreditDate);

        const updated = (await db.query(
          `UPDATE finance_salary_records
           SET company_name=$3, employee_name=$4, salary_month=$5, basic_salary=$6, gross_salary=$7,
               pf_deduction=$8, pt_deduction=$9, other_deductions=$10, bonus=$11, incentives=$12,
               net_salary=$13, expected_credit_date=$14, actual_credit_date=$15, payment_status=$16,
               account_id=$17, slip_file_url=$18, notes=$19, updated_at=now()
           WHERE id=$1 AND user_id=$2 RETURNING *`,
          [
            cur.id, uid, companyName, employeeName, salaryMonth,
            req.body.basicSalary !== undefined ? roundMoney(req.body.basicSalary) : cur.basic_salary,
            calc.gross, calc.pf, calc.pt, calc.other,
            roundMoney(req.body.bonus !== undefined ? req.body.bonus : cur.bonus),
            roundMoney(req.body.incentives !== undefined ? req.body.incentives : cur.incentives),
            calc.netSalary,
            req.body.expectedCreditDate !== undefined ? validDateStr(req.body.expectedCreditDate) : cur.expected_credit_date,
            actualCreditDate, paymentStatus, accountId, slipUrl,
            req.body.notes !== undefined ? cleanStr(req.body.notes) : cur.notes
          ]
        )).rows[0];

        await db.query(`DELETE FROM finance_salary_deductions WHERE user_id = $1 AND salary_record_id = $2`, [uid, cur.id]);
        const dedLines = [
          ["PF", "Provident Fund", calc.pf],
          ["PT", "Professional Tax", calc.pt],
          ["Other", "Other Deductions", calc.other]
        ].filter(([, , amt]) => amt > 0);
        for (const [dType, label, amt] of dedLines) {
          await db.query(
            `INSERT INTO finance_salary_deductions (user_id, salary_record_id, deduction_type, label, amount) VALUES ($1,$2,$3,$4,$5)`,
            [uid, cur.id, dType, label, amt]
          );
        }

        if (cur.ledger_tx_id && paymentStatus === "received") {
          await db.query(
            `UPDATE finance_transactions
             SET title=$3, counterparty=$4, amount=$5, tx_date=$6, account_id=$7, description=$8, notes=$9, updated_at=now()
             WHERE id=$1 AND user_id=$2 AND status <> 'reversed'`,
            [
              cur.ledger_tx_id, uid,
              `Salary — ${companyName} (${salaryMonth})`,
              companyName,
              calc.netSalary,
              actualCreditDate || istToday(),
              accountId,
              `Net salary credited (Gross ₹${calc.gross} - Ded ₹${calc.totalDeductions})`,
              updated.notes
            ]
          );
          await recomputeAccountBalances(db, uid, [cur.account_id, accountId]);
        } else if (!cur.ledger_tx_id && paymentStatus === "received" && accountId && calc.netSalary > 0) {
          const tx = (await db.query(
            `INSERT INTO finance_transactions
               (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, source_ref_type, source_ref_id, description, notes)
             VALUES ($1,'income','personal',$2,'Monthly Salary','Monthly Salary',$3,$4,$5,$6,'Bank Transfer','completed','salary_record',$7,$8,$9)
             RETURNING *`,
            [
              uid, `Salary — ${companyName} (${salaryMonth})`, companyName, calc.netSalary,
              actualCreditDate || istToday(), accountId, cur.id,
              `Net salary credited (Gross ₹${calc.gross} - Ded ₹${calc.totalDeductions})`, updated.notes
            ]
          )).rows[0];
          await db.query(`UPDATE finance_salary_records SET ledger_tx_id = $2 WHERE id = $1`, [cur.id, tx.id]);
          updated.ledger_tx_id = tx.id;
          await recomputeAccountBalances(db, uid, [accountId]);
        }

        await auditFinance(db, req.user, "salary_updated", "salary", cur.id, `Updated salary ${salaryMonth} (${companyName}) Net ₹${calc.netSalary}`, cur, updated);
        return updated;
      });
      if (!out) return res.status(404).json({ error: "Salary record malyo nahi." });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/salaries/:id/mark-received", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid salary ID." });
      const accountId = req.body.accountId;
      if (!isUuid(accountId)) return res.status(400).json({ error: "Credit Bank Account select karo." });
      const creditDate = validDateStr(req.body.actualCreditDate) || istToday();

      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const sal = (await db.query(`SELECT * FROM finance_salary_records WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!sal) return null;
        if (sal.ledger_tx_id || sal.payment_status === "received") {
          throw new Error("Aa salary pehla thi j received tarike record thai gayi che.");
        }
        const okAcc = (await db.query(`SELECT 1 FROM finance_accounts WHERE id = $1 AND user_id = $2`, [accountId, uid])).rows[0];
        if (!okAcc) throw new Error("Selected account malyu nahi.");

        const tx = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, source_ref_type, source_ref_id, description)
           VALUES ($1,'income','personal',$2,'Monthly Salary','Monthly Salary',$3,$4,$5,$6,'Bank Transfer','completed','salary_record',$7,$8)
           RETURNING *`,
          [
            uid,
            `Salary — ${sal.company_name} (${sal.salary_month})`,
            sal.company_name,
            sal.net_salary,
            creditDate,
            accountId,
            sal.id,
            `Salary credited for ${sal.salary_month}`
          ]
        )).rows[0];

        const updated = (await db.query(
          `UPDATE finance_salary_records
           SET payment_status='received', actual_credit_date=$2, account_id=$3, ledger_tx_id=$4, updated_at=now()
           WHERE id=$1 RETURNING *`,
          [sal.id, creditDate, accountId, tx.id]
        )).rows[0];
        await recomputeAccountBalances(db, uid, [accountId]);
        await auditFinance(db, req.user, "salary_received", "salary", sal.id, `Marked salary received ${sal.salary_month}: ₹${sal.net_salary}`, sal, updated);
        return updated;
      });
      if (!out) return res.status(404).json({ error: "Salary record malyo nahi." });
      res.json(out);
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "Salary already synced to ledger." });
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Agency Income Idempotent Sync ------------- */
  app.get("/api/my-finance/agency-sync/candidates", async (req, res) => {
    try {
      if (!canMoney(req.user)) return res.status(403).json({ error: "Agency payments access mate Payments permission jaruri che." });
      const data = await loadData();
      const candidates = collectAgencySyncCandidates(data);
      const synced = await withFinanceTx(pool, req.user, async (db, uid) => {
        const rows = (await db.query(
          `SELECT source_ref_type, source_ref_id, id, tx_date, amount
           FROM finance_transactions
           WHERE user_id = $1 AND status <> 'reversed' AND source_ref_type IN ('agency_payment','agency_job','agency_package','agency_festival')`,
          [uid]
        )).rows;
        return new Map(rows.map((r) => [`${r.source_ref_type}:${r.source_ref_id}`, r]));
      });
      const enriched = candidates.map((c) => {
        const hit = synced.get(`${c.sourceRefType}:${c.sourceRefId}`);
        return { ...c, alreadySynced: !!hit, ledgerTxId: hit?.id || null };
      });
      res.json({
        pendingCount: enriched.filter((x) => !x.alreadySynced).length,
        syncedCount: enriched.filter((x) => x.alreadySynced).length,
        items: enriched
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/agency-sync", async (req, res) => {
    try {
      if (!canMoney(req.user)) return res.status(403).json({ error: "Agency payments sync mate Payments permission jaruri che." });
      const accountId = req.body.accountId;
      if (!isUuid(accountId)) return res.status(400).json({ error: "Agency receiving bank/cash account select karo." });
      const data = await loadData();
      const allCandidates = collectAgencySyncCandidates(data);
      const requestedKeys = Array.isArray(req.body.refs) && req.body.refs.length
        ? new Set(req.body.refs.map((r) => `${r.sourceRefType}:${r.sourceRefId}`))
        : null;
      const toSync = requestedKeys ? allCandidates.filter((c) => requestedKeys.has(`${c.sourceRefType}:${c.sourceRefId}`)) : allCandidates;

      const result = await withFinanceTx(pool, req.user, async (db, uid) => {
        const acc = (await db.query(`SELECT * FROM finance_accounts WHERE id = $1 AND user_id = $2`, [accountId, uid])).rows[0];
        if (!acc) throw new Error("Selected account malyu nahi.");
        let syncedCount = 0;
        let skippedDuplicates = 0;
        let syncedAmount = 0;
        for (const c of toSync) {
          const ins = await db.query(
            `INSERT INTO finance_transactions
               (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, reference_code, source_ref_type, source_ref_id, notes)
             VALUES ($1,'income','agency',$2,$3,'Agency Income',$4,$5,$6,$7,'Bank Transfer','completed',$8,$9,$10,$11)
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [uid, c.title, c.category, c.counterparty, c.amount, c.txDate, accountId, c.sourceRefId, c.sourceRefType, c.sourceRefId, c.notes]
          );
          if (ins.rowCount > 0) {
            syncedCount++;
            syncedAmount = roundMoney(syncedAmount + c.amount);
          } else {
            skippedDuplicates++;
          }
        }
        const updatedAcc = (await recomputeAccountBalances(db, uid, [accountId]))[0];
        if (syncedCount > 0) {
          await auditFinance(db, req.user, "agency_synced", "transaction", accountId, `Synced ${syncedCount} Agency payment(s) total ₹${syncedAmount} -> ${acc.nickname}`, null, { syncedCount, skippedDuplicates, syncedAmount });
        }
        return { syncedCount, skippedDuplicates, syncedAmount, account: updatedAcc };
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Lending & Borrowing ------------------------ */
  app.get("/api/my-finance/loans", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        const loans = (await db.query(`SELECT l.*, a.nickname AS account_name FROM finance_loans l LEFT JOIN finance_accounts a ON a.id = l.account_id WHERE l.user_id = $1 ORDER BY l.loan_date DESC, l.created_at DESC`, [uid])).rows;
        const pays = (await db.query(`SELECT lp.*, a.nickname AS account_name FROM finance_loan_payments lp LEFT JOIN finance_accounts a ON a.id = lp.account_id WHERE lp.user_id = $1 ORDER BY lp.payment_date DESC`, [uid])).rows;
        const today = istToday();
        return loans.map((l) => {
          const pList = pays.filter((p) => p.loan_id === l.id);
          const st = computeLoanState(l.principal_amount, pList, l.due_date ? String(l.due_date).slice(0, 10) : null, today);
          return { ...l, settled_amount: st.settled, remaining_amount: st.remaining, status: st.status, payments: pList };
        });
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/loans", async (req, res) => {
    try {
      assertNoSensitiveSecrets(req.body);
      const direction = req.body.direction === "taken" ? "taken" : "given";
      const personName = cleanStr(req.body.personName);
      const principalAmount = roundMoney(req.body.principalAmount || req.body.amount);
      if (!personName) return res.status(400).json({ error: "Person Name jaruri che." });
      if (!(principalAmount > 0)) return res.status(400).json({ error: "Amount 0 karta vadhare hovi joie." });
      const accountId = req.body.accountId;
      if (!isUuid(accountId)) return res.status(400).json({ error: "Payment Account select karo." });
      const loanDate = validDateStr(req.body.loanDate) || istToday();
      const dueDate = validDateStr(req.body.dueDate);
      const txType = direction === "given" ? "loan_given" : "loan_taken";

      const created = await withFinanceTx(pool, req.user, async (db, uid) => {
        const acc = (await db.query(`SELECT id, nickname FROM finance_accounts WHERE id = $1 AND user_id = $2`, [accountId, uid])).rows[0];
        if (!acc) throw new Error("Selected account malyu nahi.");
        const st = computeLoanState(principalAmount, [], dueDate, istToday());

        const loan = (await db.query(
          `INSERT INTO finance_loans
             (user_id, direction, person_name, phone, principal_amount, settled_amount, remaining_amount, loan_date, due_date, account_id, status, description, notes)
           VALUES ($1,$2,$3,$4,$5,0,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [uid, direction, personName, cleanStr(req.body.phone), principalAmount, loanDate, dueDate, accountId, st.status, cleanStr(req.body.description), cleanStr(req.body.notes)]
        )).rows[0];

        const tx = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, source_ref_type, source_ref_id, description, notes)
           VALUES ($1,$2,'personal',$3,$4,$5,$6,$7,$8,$9,$10,'completed','loan',$11,$12,$13) RETURNING *`,
          [
            uid, txType,
            direction === "given" ? `Money Given — ${personName}` : `Money Taken — ${personName}`,
            direction === "given" ? "Receivable (Loan Given)" : "Payable (Loan Taken)",
            direction === "given" ? "Lending" : "Borrowing",
            personName,
            principalAmount,
            loanDate,
            accountId,
            cleanStr(req.body.paymentMethod, "UPI"),
            loan.id,
            loan.description,
            loan.notes
          ]
        )).rows[0];

        await db.query(`UPDATE finance_loans SET initial_tx_id = $2 WHERE id = $1`, [loan.id, tx.id]);
        loan.initial_tx_id = tx.id;
        await recomputeAccountBalances(db, uid, [accountId]);
        await auditFinance(db, req.user, "loan_created", "loan", loan.id, `${direction === "given" ? "Money Given" : "Money Taken"} ₹${principalAmount} (${personName})`, null, loan);
        return loan;
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/loans/:id/payments", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid loan ID." });
      assertNoSensitiveSecrets(req.body);
      const amount = roundMoney(req.body.amount);
      if (!(amount > 0)) return res.status(400).json({ error: "Payment amount 0 karta vadhare hovi joie." });
      const accountId = req.body.accountId;
      if (!isUuid(accountId)) return res.status(400).json({ error: "Account select karo." });
      const paymentDate = validDateStr(req.body.paymentDate) || istToday();

      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const loan = (await db.query(`SELECT * FROM finance_loans WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!loan) return null;
        const curPays = (await db.query(`SELECT * FROM finance_loan_payments WHERE loan_id = $1`, [loan.id])).rows;
        const beforeSt = computeLoanState(loan.principal_amount, curPays, loan.due_date ? String(loan.due_date).slice(0, 10) : null, istToday());
        if (beforeSt.remaining <= 0) throw new Error("Aa loan pehla thi j completely settled che.");
        if (amount > beforeSt.remaining) throw new Error(`Baki fakt ₹${beforeSt.remaining} che.`);
        const okAcc = (await db.query(`SELECT id, nickname FROM finance_accounts WHERE id = $1 AND user_id = $2`, [accountId, uid])).rows[0];
        if (!okAcc) throw new Error("Selected account malyu nahi.");

        const lp = (await db.query(
          `INSERT INTO finance_loan_payments (user_id, loan_id, amount, payment_date, account_id, payment_method, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [uid, loan.id, amount, paymentDate, accountId, cleanStr(req.body.paymentMethod, "UPI"), cleanStr(req.body.notes)]
        )).rows[0];

        const txType = loan.direction === "given" ? "loan_recovery" : "loan_repayment";
        const tx = (await db.query(
          `INSERT INTO finance_transactions
             (user_id, tx_type, scope, title, category, source, counterparty, amount, tx_date, account_id, payment_method, status, source_ref_type, source_ref_id, notes)
           VALUES ($1,$2,'personal',$3,$4,$5,$6,$7,$8,$9,$10,'completed','loan_payment',$11,$12) RETURNING *`,
          [
            uid, txType,
            loan.direction === "given" ? `Recovery from ${loan.person_name}` : `Repayment to ${loan.person_name}`,
            loan.direction === "given" ? "Receivable Recovery" : "Payable Repayment",
            loan.direction === "given" ? "Receivable Recovery" : "Payable Repayment",
            loan.person_name,
            amount,
            paymentDate,
            accountId,
            lp.payment_method,
            lp.id,
            lp.notes
          ]
        )).rows[0];

        await db.query(`UPDATE finance_loan_payments SET ledger_tx_id = $2 WHERE id = $1`, [lp.id, tx.id]);
        const afterSt = computeLoanState(loan.principal_amount, [...curPays, lp], loan.due_date ? String(loan.due_date).slice(0, 10) : null, istToday());
        const updatedLoan = (await db.query(
          `UPDATE finance_loans SET settled_amount=$2, remaining_amount=$3, status=$4, updated_at=now() WHERE id=$1 RETURNING *`,
          [loan.id, afterSt.settled, afterSt.remaining, afterSt.status]
        )).rows[0];

        await recomputeAccountBalances(db, uid, [accountId]);
        await auditFinance(db, req.user, "loan_payment", "loan", loan.id, `${loan.direction === "given" ? "Recovered" : "Repaid"} ₹${amount} (${loan.person_name})`, loan, updatedLoan);
        return { loan: updatedLoan, payment: lp };
      });
      if (!out) return res.status(404).json({ error: "Loan record malyo nahi." });
      res.status(201).json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Contacts ----------------------------------- */
  app.get("/api/my-finance/contacts", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        return (await db.query(`SELECT * FROM finance_contacts WHERE user_id = $1 ORDER BY lower(name)`, [uid])).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/contacts", async (req, res) => {
    try {
      const name = cleanStr(req.body.name);
      if (!name) return res.status(400).json({ error: "Contact name jaruri che." });
      const phone = cleanStr(req.body.phone);
      const relation = cleanStr(req.body.relation, "Family");
      const notes = cleanStr(req.body.notes);
      const saved = await withFinanceTx(pool, req.user, async (db, uid) => {
        const { rows } = await db.query(
          `INSERT INTO finance_contacts (user_id, name, phone, relation, notes)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (user_id, lower(name))
           DO UPDATE SET phone = CASE WHEN EXCLUDED.phone <> '' THEN EXCLUDED.phone ELSE finance_contacts.phone END,
                         relation = EXCLUDED.relation, notes = EXCLUDED.notes, updated_at = now()
           RETURNING *`,
          [uid, name, phone, relation, notes]
        );
        return rows[0];
      });
      res.status(201).json(saved);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ----------------------------- Budgets, Goals & Contacts ------------------ */
  app.get("/api/my-finance/budgets", async (req, res) => {
    try {
      const monthKey = validMonthStr(req.query.month) || istToday().slice(0, 7);
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        const budgets = (await db.query(`SELECT * FROM finance_budgets WHERE user_id = $1 ORDER BY month_key DESC, scope, category`, [uid])).rows;
        const expenses = (await db.query(`SELECT scope, category, amount, tx_date FROM finance_transactions WHERE user_id = $1 AND status='completed' AND tx_type='expense'`, [uid])).rows;
        return budgets.map((b) => {
          const m = b.month_key === "recurring" ? monthKey : b.month_key;
          const spent = roundMoney(expenses.filter((e) => e.scope === b.scope && String(e.tx_date).slice(0, 7) === m && String(e.category).toLowerCase() === String(b.category).toLowerCase()).reduce((s, e) => s + (Number(e.amount) || 0), 0));
          const limit = Number(b.budget_amount) || 0;
          return { ...b, activeMonth: m, spent, remaining: roundMoney(limit - spent), pct: limit ? Math.round((spent / limit) * 100) : 0 };
        });
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/budgets", async (req, res) => {
    try {
      const monthKey = req.body.monthKey === "recurring" ? "recurring" : (validMonthStr(req.body.monthKey) || istToday().slice(0, 7));
      const scope = FINANCE_SCOPES.includes(req.body.scope) ? req.body.scope : "personal";
      const category = cleanStr(req.body.category);
      const budgetAmount = roundMoney(req.body.budgetAmount);
      if (!category || !(budgetAmount > 0)) return res.status(400).json({ error: "Category ane Budget amount jaruri che." });
      const saved = await withFinanceTx(pool, req.user, async (db, uid) => {
        const { rows } = await db.query(
          `INSERT INTO finance_budgets (user_id, month_key, scope, category, budget_amount, notes)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (user_id, month_key, scope, lower(category))
           DO UPDATE SET budget_amount = EXCLUDED.budget_amount, notes = EXCLUDED.notes, updated_at = now()
           RETURNING *`,
          [uid, monthKey, scope, category, budgetAmount, cleanStr(req.body.notes)]
        );
        return rows[0];
      });
      res.status(201).json(saved);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/my-finance/budgets/:id", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid budget ID." });
      await withFinanceTx(pool, req.user, async (db, uid) => {
        await db.query(`DELETE FROM finance_budgets WHERE id = $1 AND user_id = $2`, [req.params.id, uid]);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/my-finance/goals", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        return (await db.query(`SELECT g.*, a.nickname AS account_name FROM finance_savings_goals g LEFT JOIN finance_accounts a ON a.id = g.linked_account_id WHERE g.user_id = $1 ORDER BY g.created_at DESC`, [uid])).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/goals", async (req, res) => {
    try {
      const title = cleanStr(req.body.title);
      const targetAmount = roundMoney(req.body.targetAmount);
      if (!title || !(targetAmount > 0)) return res.status(400).json({ error: "Goal title ane Target amount jaruri che." });
      const goalType = ["monthly_goal", "emergency_fund", "personal_savings", "family_savings"].includes(req.body.goalType) ? req.body.goalType : "personal_savings";
      const scope = req.body.scope === "family" || goalType === "family_savings" ? "family" : "personal";
      const currentAmount = Math.max(0, roundMoney(req.body.currentAmount));
      const status = currentAmount >= targetAmount ? "completed" : "active";

      const created = await withFinanceTx(pool, req.user, async (db, uid) => {
        const { rows } = await db.query(
          `INSERT INTO finance_savings_goals (user_id, title, goal_type, scope, target_amount, current_amount, target_date, linked_account_id, status, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [uid, title, goalType, scope, targetAmount, currentAmount, validDateStr(req.body.targetDate), isUuid(req.body.linkedAccountId) ? req.body.linkedAccountId : null, status, cleanStr(req.body.notes)]
        );
        return rows[0];
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/my-finance/goals/:id/contribute", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid goal ID." });
      const amount = roundMoney(req.body.amount);
      if (!(amount > 0)) return res.status(400).json({ error: "Contribution amount 0 karta vadhare hovi joie." });
      const out = await withFinanceTx(pool, req.user, async (db, uid) => {
        const goal = (await db.query(`SELECT * FROM finance_savings_goals WHERE id = $1 AND user_id = $2 FOR UPDATE`, [req.params.id, uid])).rows[0];
        if (!goal) return null;
        const nextAmt = roundMoney((Number(goal.current_amount) || 0) + amount);
        const status = nextAmt >= Number(goal.target_amount) ? "completed" : "active";
        const updated = (await db.query(
          `UPDATE finance_savings_goals SET current_amount = $2, status = $3, updated_at = now() WHERE id = $1 RETURNING *`,
          [goal.id, nextAmt, status]
        )).rows[0];
        await auditFinance(db, req.user, "goal_contribution", "goal", goal.id, `Added ₹${amount} to savings goal "${goal.title}"`, goal, updated);
        return updated;
      });
      if (!out) return res.status(404).json({ error: "Goal malyo nahi." });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/my-finance/goals/:id", async (req, res) => {
    try {
      if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid goal ID." });
      await withFinanceTx(pool, req.user, async (db, uid) => {
        await db.query(`DELETE FROM finance_savings_goals WHERE id = $1 AND user_id = $2`, [req.params.id, uid]);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /* ----------------------------- Reports, CSV & Audit Logs ------------------ */
  app.get("/api/my-finance/reports", async (req, res) => {
    try {
      const reportType = cleanStr(req.query.type, "yearly_summary");
      const range = resolvePeriodRange(cleanStr(req.query.period, "year"), cleanStr(req.query.from), cleanStr(req.query.to));
      const report = await withFinanceTx(pool, req.user, async (db, uid) => {
        const [accts, txs, salaries, loans, goals] = await Promise.all([
          db.query(`SELECT * FROM finance_accounts WHERE user_id = $1`, [uid]),
          db.query(`SELECT * FROM finance_transactions WHERE user_id = $1 ORDER BY tx_date DESC`, [uid]),
          db.query(`SELECT * FROM finance_salary_records WHERE user_id = $1 ORDER BY salary_month DESC`, [uid]),
          db.query(`SELECT * FROM finance_loans WHERE user_id = $1 ORDER BY loan_date DESC`, [uid]),
          db.query(`SELECT * FROM finance_savings_goals WHERE user_id = $1`, [uid])
        ]);
        return buildFinanceReport(reportType, { accounts: accts.rows, transactions: txs.rows, salaries: salaries.rows, loans: loans.rows, goals: goals.rows }, range);
      });
      res.json({ ...report, reportType, range });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/my-finance/audit-logs", async (req, res) => {
    try {
      const rows = await withFinanceTx(pool, req.user, async (db, uid) => {
        return (await db.query(`SELECT * FROM finance_audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [uid])).rows;
      });
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { mountFinanceRoutes };
