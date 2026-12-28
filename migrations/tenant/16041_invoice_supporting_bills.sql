-- ============================================================================
-- TENANT DB 16041: a final invoice and its supporting bills, checked, approved
-- and sent to the client as one package (BIL-05, owner decision, 28/12/2026).
--
-- ── WHAT CHANGES ────────────────────────────────────────────────────────────
--   1. `invoice_bill`: which documents prove a charge of an invoice, for how
--      much, with the note the client reads. A document may prove two charges,
--      and a charge may have several documents: together they come to what the
--      invoice bills for it.
--   2. `invoice_bill_reason`: why a charge the client pays back has no bill.
--   3. `invoice_package`: where the package stands. It is approved with its
--      invoice; one changed afterwards is approved again, on its own chain.
--      `submitted_print` and `approved_print` are fingerprints of what the
--      client would receive, so a change is seen without anybody reporting it.
--   4. `invoice_package_send`: what was sent. When, by whom, to whom, which
--      documents, and the exact file (`package_doc_id`).
--   5. The amount a document proves, on the reconciliation line it is on
--      (`dossier_reconciliation_document.amount`), and the package file beside
--      the documents shared on the client's portal.
--   6. The event `invoice_package.submitted` (MOD-51) with a chain of one step,
--      CEO / Executive, by role, edited in Control, Approval Chains.
--
-- ── THE 13791 RULE ──────────────────────────────────────────────────────────
-- Tables that exist gain plain columns only. The four tables here are new, so
-- their constraints are free of that hazard. The vocabulary of `approval_state`
-- and `source` is held by finance/invoice_package.
--
-- ── DATA ────────────────────────────────────────────────────────────────────
-- None of a company's own. LIVE gets the chain when it has a CEO role and none
-- on the event yet; a NEW company has no role while the migrations run, so seed
-- 909999992 calls the same function after. TEST takes LIVE's chains (WF-07).
--
-- Rerunnable: every DDL is guarded, every data step checks before it writes.
-- ============================================================================

CREATE TABLE IF NOT EXISTS invoice_bill (
  invoice_bill_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id         uuid NOT NULL REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  -- The charge and not the line: a draft's lines are written again at every save.
  dictionary_item_id uuid NOT NULL REFERENCES dictionary_item(dictionary_item_id),
  doc_id             uuid NOT NULL REFERENCES document_vault(doc_id),
  amount             numeric(18,2) CHECK (amount IS NULL OR amount >= 0),
  note               text,
  included           boolean NOT NULL DEFAULT true,
  source             text NOT NULL DEFAULT 'FILE',
  added_by           uuid,
  added_at           timestamptz NOT NULL DEFAULT now(),
  updated_by         uuid,
  updated_at         timestamptz,
  CONSTRAINT uq_invoice_bill UNIQUE (invoice_id, dictionary_item_id, doc_id)
);
CREATE INDEX IF NOT EXISTS ix_invoice_bill_doc ON invoice_bill(doc_id);
CREATE INDEX IF NOT EXISTS ix_invoice_bill_charge ON invoice_bill(dictionary_item_id);

CREATE TABLE IF NOT EXISTS invoice_bill_reason (
  invoice_id         uuid NOT NULL REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  dictionary_item_id uuid NOT NULL REFERENCES dictionary_item(dictionary_item_id),
  reason             text NOT NULL,
  given_by           uuid,
  given_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_invoice_bill_reason PRIMARY KEY (invoice_id, dictionary_item_id)
);
CREATE INDEX IF NOT EXISTS ix_invoice_bill_reason_charge ON invoice_bill_reason(dictionary_item_id);

CREATE TABLE IF NOT EXISTS invoice_package (
  invoice_id      uuid PRIMARY KEY REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  approval_state  text,
  -- The bills were checked when the invoice was sent for approval. NULL on an
  -- invoice issued before this migration: nobody had checked them.
  checked_at      timestamptz,
  submitted_print text,
  submitted_by    uuid,
  submitted_at    timestamptz,
  approved_print  text,
  decided_at      timestamptz,
  approval_note   text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS invoice_package_send (
  invoice_package_send_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id     uuid NOT NULL REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  package_doc_id uuid REFERENCES document_vault(doc_id),
  sent_to        text NOT NULL,
  sent_cc        text[] NOT NULL DEFAULT '{}',
  sent_subject   text,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  sent_by        uuid,
  language       text,
  -- ATTACHED to the email, or behind a LINK when it is too heavy for one.
  carried_by     text NOT NULL DEFAULT 'ATTACHED',
  on_portal      boolean NOT NULL DEFAULT false,
  -- TEST sends no email: the row says so, never that somebody received it.
  withheld       boolean NOT NULL DEFAULT false,
  documents      jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS ix_invoice_package_send_invoice ON invoice_package_send(invoice_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS ix_invoice_package_send_doc ON invoice_package_send(package_doc_id);

ALTER TABLE dossier_reconciliation_document ADD COLUMN IF NOT EXISTS amount numeric(18,2);
ALTER TABLE invoice_client_bundle ADD COLUMN IF NOT EXISTS package_doc_id uuid;

COMMENT ON COLUMN invoice_package.approval_state IS
  'NULL, WITH_INVOICE (sent for approval with its invoice), PENDING, APPROVED, REJECTED (16041). Held by finance/invoice_package.';
COMMENT ON COLUMN dossier_reconciliation_document.amount IS
  'What this document proves of its line, in the currency of the sheet (16041). NULL: not said.';
COMMENT ON COLUMN invoice_client_bundle.package_doc_id IS
  'The exact PDF the client was sent, offered on their portal beside its documents (16041).';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('invoice_package.submitted', 'MOD-51', 'Supporting bills sent for approval',
  'Finance changed the supporting bills of an approved invoice. Its chain decides whether they may go to the client.', false, true),
 ('invoice_package.sent', 'MOD-51', 'Invoice and its supporting bills sent to the client', NULL, false, false)
ON CONFLICT (key) DO NOTHING;

-- In the registry since 10726, declared and never sent from.
UPDATE mail_send_point SET is_wired = true WHERE send_point_key = 'invoice.issued' AND NOT is_wired;

CREATE OR REPLACE FUNCTION apply_invoice_package_chain_defaults()
RETURNS integer
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo   uuid;
  v_event uuid;
  v_wf    uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN 0;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  IF v_ceo IS NULL THEN
    RAISE NOTICE '[16041] %: no CEO role yet; the supporting bills chain waits for the seeds.', current_schema();
    RETURN 0;
  END IF;
  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'invoice_package.submitted';
  -- A chain already on the event (made here before, or by the owner) is left alone.
  IF v_event IS NULL OR EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event AND retired_at IS NULL) THEN
    RETURN 0;
  END IF;
  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, 'Supporting Bills', true)
  ON CONFLICT DO NOTHING
  RETURNING workflow_id INTO v_wf;
  IF v_wf IS NULL THEN
    RETURN 0;
  END IF;
  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
  VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
  ON CONFLICT DO NOTHING;
  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  VALUES (v_wf, 1,
          jsonb_build_object('name', 'Supporting Bills', 'is_active', true,
            'steps', jsonb_build_array(jsonb_build_object(
              'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
              'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
          'Supporting bills changed after the invoice was approved go back to the CEO before the client receives them (owner decision, 28/12/2026).', 'Praxis')
  ON CONFLICT (workflow_id, version_no) DO NOTHING;
  UPDATE event_type SET approval_needed = true WHERE event_type_id = v_event;
  RETURN 1;
END
$fn$;

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key = 'invoice_package.submitted' AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM apply_invoice_package_chain_defaults();
  END IF;
END $$;

-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'invoice_package.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'invoice_package.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id AND et.key = 'invoice_package.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et WHERE et.key IN ('invoice_package.submitted', 'invoice_package.sent')
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DROP FUNCTION IF EXISTS apply_invoice_package_chain_defaults();
-- UPDATE mail_send_point SET is_wired = false WHERE send_point_key = 'invoice.issued';
-- ALTER TABLE invoice_client_bundle DROP COLUMN IF EXISTS package_doc_id;
-- ALTER TABLE dossier_reconciliation_document DROP COLUMN IF EXISTS amount;
-- DROP TABLE IF EXISTS invoice_package_send;
-- DROP TABLE IF EXISTS invoice_package;
-- DROP TABLE IF EXISTS invoice_bill_reason;
-- DROP TABLE IF EXISTS invoice_bill;
