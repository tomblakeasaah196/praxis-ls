-- ============================================================================
-- TENANT — 14810 An employee asks for a salary advance, and signs for it.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0300   employee
-- 0698   salary_advance (the plan an approved request becomes)
-- 10771  document_signature (the employee's drawn signature)
-- 10772  signature_preset, signature_reason
-- 14790  salary_advance.kind / legal_basis / legal_ref / evidence_document_id
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner, 3 Dec 2026: "Can an employee make a request for advance on his
-- end and HR just validates? At request level it comes from him with his
-- signature at once." Until now an advance existed only once HR typed it in,
-- and nothing the employee signed stood behind it.
--
-- Code du travail art. 75(1)(c) lets an employer take an advance back from pay
-- only under the employee's own voluntary assignment. So the request IS that
-- assignment: the employee states the amount and the schedule, reads the
-- agreement, and signs it with their drawn signature, confirmed by their
-- fingerprint or face (document_signature, doc type SALARY_ADVANCE_AGREEMENT).
-- HR then only validates. Approving creates the deduction plan with the signed
-- agreement as its legal basis and its evidence; declining voids the signature.
--
-- ── A NEW TABLE, NOT NEW STATUSES ON salary_advance ─────────────────────────
-- `salary_advance.status` is a CHECK (ACTIVE, SETTLED, SUSPENDED, WRITTEN_OFF)
-- created before 13791, so it cannot gain REQUESTED or DECLINED
-- (tests/unit/migration-constraint-ordering.test.js). It should not anyway: a
-- request that is declined never was a deduction, and payroll reads every row
-- of that table as one. A new table may carry its own constraints.
--
-- ── THE STATUSES ────────────────────────────────────────────────────────────
--   AWAITING_SIGNATURE  created; the employee has not signed yet
--   REQUESTED           signed; waiting for HR
--   APPROVED            HR approved; `salary_advance_id` is the plan it made
--   DECLINED            HR declined; the signature is revoked with the reason
--   CANCELLED           the employee withdrew it before HR decided
--
-- ── SNAPSHOTS, ON PURPOSE ───────────────────────────────────────────────────
-- `employee_name`, `staff_no` and `employer_name` are copied at request time.
-- They are hashed into the signed agreement (canonical.js), so reading them
-- live would turn a later rename into "this document was changed after it
-- was signed" on every agreement that person ever signed.
--
-- The actor columns carry no foreign key to app_user: identity lives in the
-- live schema while this row may be in sandbox (DATA 2.4). The service writes
-- them through resolveActorId.
-- ============================================================================

CREATE TABLE IF NOT EXISTS salary_advance_request (
  salary_advance_request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_number         text,
  employee_id        uuid NOT NULL REFERENCES employee(employee_id),
  entity_id          uuid,
  employee_name      text NOT NULL,
  staff_no           text,
  employer_name      text,
  requested_on       date NOT NULL DEFAULT current_date,
  currency           text NOT NULL DEFAULT 'XAF',
  amount             numeric(18,2) NOT NULL CHECK (amount > 0),
  instalments        integer NOT NULL DEFAULT 1 CHECK (instalments BETWEEN 1 AND 60),
  instalment_amount  numeric(18,2) NOT NULL CHECK (instalment_amount > 0),
  first_period_code  text NOT NULL CHECK (first_period_code ~ '^[0-9]{4}-[0-9]{2}$'),
  status             text NOT NULL DEFAULT 'AWAITING_SIGNATURE'
                       CHECK (status IN ('AWAITING_SIGNATURE', 'REQUESTED', 'APPROVED', 'DECLINED', 'CANCELLED')),
  signed_at          timestamptz,
  salary_advance_id  uuid REFERENCES salary_advance(salary_advance_id),
  decided_by         uuid,
  decided_at         timestamptz,
  decline_reason     text,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS salary_advance_request_employee_idx
  ON salary_advance_request (employee_id, created_at DESC);
-- HR's queue: what is waiting for a decision.
CREATE INDEX IF NOT EXISTS salary_advance_request_status_idx
  ON salary_advance_request (status, created_at DESC);
-- One request in flight per employee: a second one while the first is
-- unsigned or undecided is a duplicate, not a second advance.
CREATE UNIQUE INDEX IF NOT EXISTS salary_advance_request_one_open_idx
  ON salary_advance_request (employee_id)
  WHERE status IN ('AWAITING_SIGNATURE', 'REQUESTED');

COMMENT ON TABLE salary_advance_request IS
  'An advance the employee asked for and signed for (Code du travail art. 75(1)(c)). Approving creates the salary_advance plan; declining revokes the signature. 14810.';

-- ── The signature: who may sign this document, and in what words ────────────
--
-- DRAWN only. The agreement is the employee's own assignment, so the mark on
-- it is their own hand (signature_preset 'DRAWN', confirmed by passkey or
-- emailed code). A company stamp would say the employer signed it, which is
-- the opposite of what the law asks for.
INSERT INTO signature_reason (reason_code, label_en, label_fr, sort_order, kind) VALUES
  ('REPAYMENT_AGREED', 'Repayment agreed', 'Remboursement accepté', 27, 'SIGN')
ON CONFLICT (reason_code) DO UPDATE SET
  label_en = EXCLUDED.label_en, label_fr = EXCLUDED.label_fr,
  sort_order = EXCLUDED.sort_order;

INSERT INTO setting (section, key, value) VALUES
  ('signature_policy', 'SALARY_ADVANCE_AGREEMENT',
   jsonb_build_object('allowed', jsonb_build_array('DRAWN'), 'default', 'DRAWN'))
ON CONFLICT (section, key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM salary_advance_request;   -- 0 on a fresh tenant
--   SELECT value FROM setting
--    WHERE section = 'signature_policy' AND key = 'SALARY_ADVANCE_AGREEMENT';
--     -- expect {"allowed": ["DRAWN"], "default": "DRAWN"}
--
-- DOWN
--   -- Loses every advance request and its link to the plan it created. The
--   -- plans themselves (salary_advance) and the signatures survive.
--   DELETE FROM setting WHERE section = 'signature_policy' AND key = 'SALARY_ADVANCE_AGREEMENT';
--   DELETE FROM signature_reason WHERE reason_code = 'REPAYMENT_AGREED';
--   DROP TABLE IF EXISTS salary_advance_request;
-- ============================================================================
