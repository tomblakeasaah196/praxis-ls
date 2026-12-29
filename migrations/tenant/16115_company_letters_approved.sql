-- ============================================================================
-- TENANT DB 16115: the letters a company writes are kept, numbered, approved and
-- signed (SIG-08, owner decisions, 29/12/2026: "a credit note, bank letter or
-- reminder has no effect until it is approved", one step to begin with, for the
-- CEO; "bring all documents to have a numbering").
--
-- The letter naming who may sign on a bank account was drawn from the account
-- and kept as a file only, so nothing could be asked about it and nobody could
-- sign it. The payment reminder had a page and no way to write one.
--
--   company_letter   one row per letter, with what it says as it stood that day.
--                    `content` is what the page prints. It is numbered once it is
--                    approved, so a letter refused leaves no gap.
--   treasury_account_document.letter_id
--                    the bank letter on its account's Documents, once approved.
--   event_type, workflow, setting   as 16114 gave the credit note its own.
--
-- The letters already made keep their file. Structure and defaults only.
-- Rerunnable.
-- ============================================================================

CREATE TABLE IF NOT EXISTS company_letter (
  letter_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                text NOT NULL CHECK (kind IN ('BANK_AUTHORISATION', 'DUNNING_LETTER')),
  entity_id           uuid REFERENCES corporate_entity(entity_id),
  treasury_account_id uuid REFERENCES treasury_account(treasury_account_id) ON DELETE CASCADE,
  client_id           uuid REFERENCES client_master(client_id),
  doc_number          text,
  written_on          date NOT NULL,
  content             jsonb NOT NULL,
  status              text NOT NULL DEFAULT 'SUBMITTED_FOR_APPROVAL' CHECK (status IN ('SUBMITTED_FOR_APPROVAL', 'APPROVED', 'REJECTED')),
  created_by          uuid REFERENCES app_user(user_id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_letter_about_one CHECK (
    (kind = 'BANK_AUTHORISATION' AND treasury_account_id IS NOT NULL AND client_id IS NULL)
    OR (kind = 'DUNNING_LETTER' AND client_id IS NOT NULL AND treasury_account_id IS NULL))
);
COMMENT ON TABLE company_letter IS
  'The letters a company writes to a bank or a client (16115): what each says, as it stood the day it was written. No effect until it is approved.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_letter_doc_number ON company_letter (doc_number) WHERE doc_number IS NOT NULL;
-- One letter waiting at a time for the same account, or for the same client's
-- invoices in one company and one currency.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_letter_waiting
  ON company_letter (kind, COALESCE(treasury_account_id, client_id), entity_id, (content->>'currency')) NULLS NOT DISTINCT
  WHERE status = 'SUBMITTED_FOR_APPROVAL';
CREATE INDEX IF NOT EXISTS ix_company_letter_account ON company_letter (treasury_account_id, created_at DESC) WHERE treasury_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_company_letter_client ON company_letter (client_id, created_at DESC) WHERE client_id IS NOT NULL;

-- A plain column: a table made before 13791 gains no constraint (its header, and
-- migration-constraint-ordering.test.js). treasury_account.service writes it.
ALTER TABLE treasury_account_document ADD COLUMN IF NOT EXISTS letter_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uq_treasury_doc_letter ON treasury_account_document (letter_id) WHERE letter_id IS NOT NULL;

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('bank_authorisation.submitted', 'MOD-09', 'Bank letter sent for approval',
  'A letter tells the bank who may sign on an account. Its chain decides before it is numbered and signed.', false, true),
 ('dunning_letter.submitted', 'MOD-52', 'Payment reminder sent for approval',
  'A letter reminds a client of invoices not paid yet. Its chain decides before it is numbered and may be sent.', false, true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO setting (section, key, value)
SELECT 'signature_policy', t.doc_type, jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP')
  FROM (VALUES ('BANK_AUTHORISATION'), ('DUNNING_LETTER')) AS t(doc_type)
ON CONFLICT (section, key) DO NOTHING;

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted') AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM add_ceo_chain(t.key, t.name, 'A letter has no effect until it is approved, by the CEO to begin with (owner decision, 29/12/2026).')
      FROM (VALUES ('bank_authorisation.submitted', 'Bank Letters'), ('dunning_letter.submitted', 'Payment Reminders')) AS t(key, name);
  END IF;
END $$;

-- VERIFY
--   SELECT et.key, w.name, w.is_active, count(s.*) AS steps
--     FROM event_type et JOIN workflow w ON w.event_type_id = et.event_type_id
--     LEFT JOIN workflow_step s ON s.workflow_id = w.workflow_id AND s.retired_at IS NULL
--    WHERE et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted') GROUP BY 1, 2, 3;
--
-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id AND et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et WHERE et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted')
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DELETE FROM setting WHERE section = 'signature_policy' AND key IN ('BANK_AUTHORISATION', 'DUNNING_LETTER');
-- ALTER TABLE treasury_account_document DROP COLUMN IF EXISTS letter_id;
-- DROP TABLE IF EXISTS company_letter;
