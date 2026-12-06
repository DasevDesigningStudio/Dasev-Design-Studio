-- ============================================================================
-- AgencyOS — My Finance Module (PostgreSQL / Supabase Migration 001)
-- Safe, idempotent migration. Does NOT alter or delete existing AgencyOS tables.
-- Security: Never store bank passwords, OTPs, UPI PINs, or card CVVs.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Financial Accounts (Bank Accounts, Cash Wallet, FD/RD)
CREATE TABLE IF NOT EXISTS finance_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name TEXT NOT NULL DEFAULT '',
  nickname TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'bank_savings'
    CHECK (account_type IN ('bank_savings','bank_current','cash','wallet','fd_rd','other')),
  account_holder TEXT NOT NULL DEFAULT '',
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  opening_date DATE NOT NULL DEFAULT CURRENT_DATE,
  current_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','inactive','closed')),
  notes TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_accounts_user_status_idx
  ON finance_accounts (user_id, status);

-- 2. Categories (Personal, Agency, Family — Income & Expense)
CREATE TABLE IF NOT EXISTS finance_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('personal','agency','family')),
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'fa-tag',
  color TEXT NOT NULL DEFAULT '#12756c',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_categories_uniq_idx
  ON finance_categories (COALESCE(user_id, 0), scope, kind, lower(name));

-- 3. Contacts (People for Money Given / Taken & Family Contributors)
CREATE TABLE IF NOT EXISTS finance_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  relation_type TEXT NOT NULL DEFAULT 'other'
    CHECK (relation_type IN ('family','friend','colleague','client','vendor','other')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_contacts_user_idx
  ON finance_contacts (user_id, lower(name));

-- 4. Unified Ledger Transactions Journal
CREATE TABLE IF NOT EXISTS finance_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tx_type TEXT NOT NULL CHECK (tx_type IN (
    'income','expense','transfer',
    'loan_given','loan_taken','loan_recovery','loan_repayment',
    'owner_contribution','owner_withdrawal','reconciliation','reversal'
  )),
  scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal','agency','family')),
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Other',
  source TEXT NOT NULL DEFAULT '',
  counterparty TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  tx_date DATE NOT NULL,
  account_id UUID REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  to_account_id UUID REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  payment_method TEXT NOT NULL DEFAULT 'UPI',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','reversed')),
  reversed_by_tx_id UUID REFERENCES finance_transactions(id) ON DELETE SET NULL,
  reverses_tx_id UUID REFERENCES finance_transactions(id) ON DELETE SET NULL,
  reference_code TEXT NOT NULL DEFAULT '',
  source_ref_type TEXT,
  source_ref_id TEXT,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurring_rule TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id)
);
CREATE INDEX IF NOT EXISTS fin_tx_user_date_idx
  ON finance_transactions (user_id, tx_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS fin_tx_user_scope_type_idx
  ON finance_transactions (user_id, scope, tx_type, status);
CREATE INDEX IF NOT EXISTS fin_tx_account_idx
  ON finance_transactions (user_id, account_id);
CREATE INDEX IF NOT EXISTS fin_tx_to_account_idx
  ON finance_transactions (user_id, to_account_id);
CREATE UNIQUE INDEX IF NOT EXISTS fin_tx_idempotency_uidx
  ON finance_transactions (user_id, source_ref_type, source_ref_id)
  WHERE source_ref_type IS NOT NULL AND source_ref_id IS NOT NULL AND status <> 'reversed';

-- 5. Internal Transfers / Cash Deposits / Withdrawals
CREATE TABLE IF NOT EXISTS finance_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES finance_transactions(id) ON DELETE CASCADE,
  from_account_id UUID NOT NULL REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  to_account_id UUID NOT NULL REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  transfer_kind TEXT NOT NULL DEFAULT 'bank_transfer'
    CHECK (transfer_kind IN ('bank_transfer','cash_deposit','cash_withdrawal','internal')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  transfer_date DATE NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX IF NOT EXISTS fin_transfers_user_date_idx
  ON finance_transfers (user_id, transfer_date DESC);

-- 6. Salary Management Records
CREATE TABLE IF NOT EXISTS finance_salary_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  salary_month TEXT NOT NULL CHECK (salary_month ~ '^\d{4}-\d{2}$'),
  basic_salary NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (basic_salary >= 0),
  gross_salary NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (gross_salary >= 0),
  pf_deduction NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pf_deduction >= 0),
  pt_deduction NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pt_deduction >= 0),
  other_deductions NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (other_deductions >= 0),
  bonus NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  incentives NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (incentives >= 0),
  net_salary NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (net_salary >= 0),
  expected_credit_date DATE,
  actual_credit_date DATE,
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','received','partial')),
  account_id UUID REFERENCES finance_accounts(id) ON DELETE SET NULL,
  ledger_tx_id UUID REFERENCES finance_transactions(id) ON DELETE SET NULL,
  slip_file_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_salary_user_month_idx
  ON finance_salary_records (user_id, salary_month DESC);

-- 7. Salary Deduction Breakdown (PF / PT / TDS / Other)
CREATE TABLE IF NOT EXISTS finance_salary_deductions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  salary_record_id UUID NOT NULL REFERENCES finance_salary_records(id) ON DELETE CASCADE,
  deduction_type TEXT NOT NULL CHECK (deduction_type IN ('PF','PT','TDS','Other')),
  label TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_sal_ded_record_idx
  ON finance_salary_deductions (salary_record_id);

-- 8. Lending & Borrowing (Money Given = Receivable, Money Taken = Payable)
CREATE TABLE IF NOT EXISTS finance_loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES finance_contacts(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('given','taken')),
  person_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  principal_amount NUMERIC(14,2) NOT NULL CHECK (principal_amount > 0),
  settled_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (settled_amount >= 0),
  remaining_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  loan_date DATE NOT NULL,
  due_date DATE,
  account_id UUID REFERENCES finance_accounts(id) ON DELETE SET NULL,
  initial_tx_id UUID REFERENCES finance_transactions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','completed','overdue')),
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_loans_user_dir_idx
  ON finance_loans (user_id, direction, status);

-- 9. Partial / Full Loan Payments & Recoveries
CREATE TABLE IF NOT EXISTS finance_loan_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  loan_id UUID NOT NULL REFERENCES finance_loans(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,
  account_id UUID REFERENCES finance_accounts(id) ON DELETE SET NULL,
  payment_method TEXT NOT NULL DEFAULT 'UPI',
  ledger_tx_id UUID REFERENCES finance_transactions(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_loan_pay_loan_idx
  ON finance_loan_payments (loan_id, payment_date DESC);

-- 10. Monthly & Category Budgets
CREATE TABLE IF NOT EXISTS finance_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL CHECK (month_key ~ '^\d{4}-\d{2}$' OR month_key = 'recurring'),
  scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal','agency','family')),
  category TEXT NOT NULL,
  budget_amount NUMERIC(14,2) NOT NULL CHECK (budget_amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_budgets_uniq_idx
  ON finance_budgets (user_id, month_key, scope, lower(category));

-- 11. Savings Goals & Emergency / Family Funds
CREATE TABLE IF NOT EXISTS finance_savings_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  goal_type TEXT NOT NULL DEFAULT 'personal_savings'
    CHECK (goal_type IN ('monthly_goal','emergency_fund','personal_savings','family_savings')),
  scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal','family')),
  target_amount NUMERIC(14,2) NOT NULL CHECK (target_amount > 0),
  current_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  target_date DATE,
  linked_account_id UUID REFERENCES finance_accounts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','paused')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_goals_user_idx
  ON finance_savings_goals (user_id, status);

-- 12. Attachments Registry (mapped to app_files binary storage)
CREATE TABLE IF NOT EXISTS finance_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('transaction','salary','loan','goal')),
  entity_id UUID,
  app_file_id TEXT NOT NULL REFERENCES app_files(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  file_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_att_user_entity_idx
  ON finance_attachments (user_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS fin_att_file_idx
  ON finance_attachments (app_file_id);

-- 13. Immutable Finance Audit Logs
CREATE TABLE IF NOT EXISTS finance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fin_audit_user_created_idx
  ON finance_audit_logs (user_id, created_at DESC);

-- ============================================================================
-- Row Level Security (RLS)
-- Scopes every finance_* row strictly to app.current_user_id set per transaction.
-- ============================================================================
ALTER TABLE finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_salary_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_salary_deductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_loan_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_savings_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'finance_accounts','finance_contacts','finance_transactions','finance_transfers',
    'finance_salary_records','finance_salary_deductions','finance_loans','finance_loan_payments',
    'finance_budgets','finance_savings_goals','finance_attachments','finance_audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', tbl || '_owner_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::int) WITH CHECK (user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::int)',
      tbl || '_owner_isolation', tbl
    );
  END LOOP;

  DROP POLICY IF EXISTS finance_categories_isolation ON finance_categories;
  CREATE POLICY finance_categories_isolation ON finance_categories
    USING (user_id IS NULL OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::int)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::int);
END $$;
