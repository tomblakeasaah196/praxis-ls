-- ============================================================================
-- TENANT DB — 15280 employee papers: the must-have staff documents, asking an
-- employee for one, and checking what they send.
--
-- ── THE GAP ────────────────────────────────────────────────────────────────
--
-- Clients and suppliers have a compliance engine: the tenant says which
-- documents a party must hold, the record says what is missing, and the client
-- portal asks for it. Employees had the register (12764, employee_document)
-- and nothing else. Which staff papers are compulsory was a constant in code
-- (employees.rules.REQUIRED_DOCUMENT_CODES), HR could not change it, and the
-- only way to get a CNI scan from a driver was to chase him in person.
--
-- Owner decisions of 15/12/2026:
--   1. ONE company list of must-have papers, each one asked of everyone, of
--      drivers only or of foreign staff only (`employee_scope`).
--   2. The employee is asked by a secure link (email, or copied into a chat by
--      HR), the same shape as a candidate's document link (14760).
--   3. What they send is filed in their Documents tab AT ONCE, marked
--      "awaiting check"; HR accepts it or rejects it with a reason the employee
--      reads, which asks again.
--   4. Each employee shows Complete / Missing / To check / Expiring, the roster
--      filters on it, and the employee and HR are reminded. Nothing is blocked.
--
-- ── WHY THE LIST LIVES ON party_document_type ──────────────────────────────
--
-- Same reason 12764 gave: one registry. `is_required` already means "the
-- tenant wants this on file" and the compliance rules only ever read it for
-- CLIENT/SUPPLIER/BOTH types, so on an EMPLOYEE type it is free to mean "must
-- have". What the client side does not need is the WHO, so that is the one
-- new column.
-- ============================================================================

-- ── 1. Who a must-have paper is asked of ───────────────────────────────────
-- A plain column, no CHECK: an existing table may only gain plain columns above
-- 13791 (tests/unit/migration-constraint-ordering.test.js). The three values are
-- enforced by employees.validator.js papersSettings (PAPER_SCOPES), the only
-- writer, and the rules read anything else as ALL.
ALTER TABLE party_document_type
  ADD COLUMN IF NOT EXISTS employee_scope text NOT NULL DEFAULT 'ALL';

COMMENT ON COLUMN party_document_type.employee_scope IS
  'EMPLOYEE types only: which staff a must-have (is_required) paper is asked of. ALL, DRIVERS (is_driver) or FOREIGN (nationality differs from the employer''s country; an unknown nationality is never foreign).';

-- The starting list is what the contract readiness panel already demanded
-- (the ID card, and a licence of drivers), plus the work permit of foreign
-- staff, which Cameroonian labour law requires before a foreigner may work.
-- Only the seeded system rows, and only where nobody has set them yet.
UPDATE party_document_type SET employee_scope = 'DRIVERS'
 WHERE code = 'EMP_DRIVING_LICENCE' AND applies_to = 'EMPLOYEE';
UPDATE party_document_type SET employee_scope = 'FOREIGN'
 WHERE code = 'EMP_WORK_PERMIT' AND applies_to = 'EMPLOYEE';
UPDATE party_document_type SET is_required = true
 WHERE applies_to = 'EMPLOYEE' AND code IN ('EMP_ID_CARD','EMP_DRIVING_LICENCE','EMP_WORK_PERMIT');

-- ── 2. Where a staff document came from ────────────────────────────────────
-- HR files most of them; an EMPLOYEE row arrived through a request link and
-- waits for HR's check (verification_status PENDING) before it counts as
-- checked. The column is what lets the 360 say "sent by the employee".
-- Plain, no CHECK (same rule as above): only the papers service writes
-- 'EMPLOYEE'; every other insert takes the default.
ALTER TABLE employee_document
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'HR';

-- ── 3. The link an employee opens ──────────────────────────────────────────
-- One live link per employee, shown once. Only the SHA-256 of the token is
-- kept, exactly as 14760 keeps a candidate's. A new request mints a new link
-- and retires the old one, so a link forwarded months ago stops working.
CREATE TABLE IF NOT EXISTS employee_document_link (
  link_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  uuid NOT NULL REFERENCES employee(employee_id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_by   uuid REFERENCES app_user(user_id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_employee_doc_link_employee
  ON employee_document_link(employee_id) WHERE revoked_at IS NULL;

-- ── 4. One request per paper asked for ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS employee_document_request (
  request_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id          uuid NOT NULL REFERENCES employee(employee_id) ON DELETE CASCADE,
  document_type_id     uuid NOT NULL REFERENCES party_document_type(document_type_id),
  note                 text,
  due_on               date,
  status               text NOT NULL DEFAULT 'OPEN'
      CHECK (status IN ('OPEN','SUBMITTED','ACCEPTED','REJECTED','CANCELLED')),
  employee_document_id uuid REFERENCES employee_document(document_id),
  review_note          text,
  reviewed_by          uuid REFERENCES app_user(user_id),
  reviewed_at          timestamptz,
  submitted_at         timestamptz,
  reminder_count       int NOT NULL DEFAULT 0,
  last_reminded_at     timestamptz,
  created_by           uuid REFERENCES app_user(user_id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- One open ask per paper per person: asking twice sends two emails for one
-- missing ID card, and the second answer would race the first.
CREATE UNIQUE INDEX IF NOT EXISTS ux_employee_doc_request_open
  ON employee_document_request(employee_id, document_type_id)
  WHERE status IN ('OPEN','SUBMITTED','REJECTED');
CREATE INDEX IF NOT EXISTS ix_employee_doc_request_status
  ON employee_document_request(status, created_at);

CREATE OR REPLACE TRIGGER trg_employee_document_request_updated
  BEFORE UPDATE ON employee_document_request
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE employee_document_request IS
  'A staff paper HR asked an employee for (15280). OPEN until they send it, SUBMITTED while HR checks, ACCEPTED or REJECTED (rejected asks again), CANCELLED.';

-- ── 5. The rolled-up state the roster filters on ───────────────────────────
-- Stored, like client_master.compliance_state, so the roster can filter and
-- count without evaluating every person's papers on every page. Recomputed on
-- every change to a person's papers and each morning (an expiry date passes
-- without anybody touching the record).
-- Plain, no CHECK (same rule as above): written only by papers.sync from
-- rules.rollUp, which returns one of COMPLETE, MISSING, TO_CHECK, EXPIRING or
-- null.
ALTER TABLE employee
  ADD COLUMN IF NOT EXISTS papers_state text;

CREATE INDEX IF NOT EXISTS ix_employee_papers_state ON employee(papers_state) WHERE papers_state IS NOT NULL;

-- ── 6. The email the employee receives ─────────────────────────────────────
-- A send point so the tenant can choose which mailbox it leaves from, like the
-- payslip (10726, 14820).
INSERT INTO mail_send_point (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr, legacy_purpose, default_catalogue_key, is_wired, is_system, sort_order)
VALUES ('employee.documents_requested', 'MOD-02', 'HR', 'Staff documents request', 'Demande de documents au personnel',
        'Asks an employee to send the staff documents HR needs.', 'Demande à un employé d''envoyer les documents dont les RH ont besoin.',
        'NOTIFICATIONS', 'HR', true, true, 205)
ON CONFLICT (send_point_key) DO NOTHING;

-- DOWN
--   DELETE FROM mail_send_point WHERE send_point_key = 'employee.documents_requested';
--   DROP INDEX IF EXISTS ix_employee_papers_state;
--   ALTER TABLE employee DROP COLUMN IF EXISTS papers_state;
--   DROP TABLE IF EXISTS employee_document_request;
--   DROP TABLE IF EXISTS employee_document_link;
--   ALTER TABLE employee_document DROP COLUMN IF EXISTS source;
--   UPDATE party_document_type SET is_required = false WHERE applies_to = 'EMPLOYEE';
--   ALTER TABLE party_document_type DROP COLUMN IF EXISTS employee_scope;
