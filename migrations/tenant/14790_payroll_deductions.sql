-- ============================================================================
-- TENANT — 14790 A salary advance becomes one kind of payroll deduction.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0698   salary_advance, salary_advance_repayment
-- 12763  employee.terminated_on (payroll now pays a leaver's last month)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner asked on 2 Dec 2026 for one place on Payroll that holds every
-- amount taken from net pay, with its reason and its evidence: "someone
-- destroys office material and there is a deduction we can put there and put
-- the reason and all". An advance is already exactly that shape (an amount, a
-- schedule of instalments, PENDING until the run is validated, a balance
-- derived from what was APPLIED), so the plan table grows a `kind` rather than
-- a second table that payroll would have to read the same way.
--
-- ── WHAT THE LAW ALLOWS, WHICH IS WHY THE COLUMNS ARE THESE ────────────────
-- Code du travail art. 75: the deductions an employer may make from pay are a
-- closed list. Art. 30: fines are forbidden outright, so there is no FINE kind
-- and there never will be. Damage to the employer's property may be recovered
-- only under a voluntary assignment (« cession volontaire ») signed before the
-- court president, or a court attachment (« saisie-arrêt »); an advance under
-- an assignment notified to the labour inspector. Décret 94/197 art. 2 caps
-- what all of them together may take each month (payroll.rules seizableCap),
-- and art. 3 voids any set-off outside that procedure.
--
-- The owner's decision (2 Dec 2026) is to WARN and not block: a deduction with
-- no instrument on file still runs, within the cap, and the run page and the
-- payslip line say so. So the instrument is recorded, never required:
--
--   kind            ADVANCE | ACOMPTE | LOAN | DAMAGE | GARNISHMENT |
--                   OVERPAYMENT | OTHER. ACOMPTE is pay already earned and
--                   paid early (art. 75(2)): it is settled in full, outside the
--                   cap. Every other kind is inside it.
--   reason          what happened, in the operator's words.
--   incident_on     when it happened (the day the laptop was broken).
--   legal_basis     NONE | ASSIGNMENT | COURT_ORDER.
--   legal_ref       the instrument's reference (the court's number, the
--                   inspector's receipt).
--   legal_verified_on  the day somebody checked the instrument.
--   evidence_document_id  the scan, in the vault (document_vault).
--
-- ── PLAIN COLUMNS, ON PURPOSE ───────────────────────────────────────────────
-- `salary_advance` existed before 13791, so it may only gain plain columns
-- (tests/unit/migration-constraint-ordering.test.js). The value lists above
-- are enforced by payroll.validator and salary_advance.service instead.
-- `evidence_document_id` is intent-only: REFERENCES document_vault(doc_id).
-- ============================================================================

ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'ADVANCE';
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS incident_on date;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS legal_basis text NOT NULL DEFAULT 'NONE';
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS legal_ref text;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS legal_verified_on date;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS evidence_document_id uuid;

COMMENT ON COLUMN salary_advance.kind IS
  'ADVANCE | ACOMPTE | LOAN | DAMAGE | GARNISHMENT | OVERPAYMENT | OTHER. Enforced by the validator (plain column, 13791 rule). ACOMPTE is settled outside the décret 94/197 cap; every other kind is inside it. There is no FINE: Code du travail art. 30. 14790.';
COMMENT ON COLUMN salary_advance.legal_basis IS
  'NONE | ASSIGNMENT (cession volontaire) | COURT_ORDER (saisie-arrêt). Recorded, not required: a deduction with NONE still runs and is flagged on the run (owner decision, 2 Dec 2026). 14790.';
COMMENT ON COLUMN salary_advance.evidence_document_id IS
  'The scan behind the deduction, in the vault. Intent: REFERENCES document_vault(doc_id), plain column per the 13791 rule. 14790.';

-- VERIFY
--   SELECT kind, legal_basis, count(*) FROM salary_advance GROUP BY 1, 2;
--   -- Every pre-existing plan reads ADVANCE / NONE.
--
-- DOWN
--   -- Loses the reason, the instrument and the evidence link of every
--   -- deduction recorded since; the plans themselves survive as advances.
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS evidence_document_id;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS legal_verified_on;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS legal_ref;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS legal_basis;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS incident_on;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS reason;
--   ALTER TABLE salary_advance DROP COLUMN IF EXISTS kind;
-- ============================================================================
