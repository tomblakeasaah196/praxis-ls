-- A document request from Compliance Flags can be saved in TEST (tracker row
-- DOC-07, 10/12/2026).
--
-- compliance_doc_request.email_connection_id (15100) REFERENCED email_connection
-- in the request's own schema. Mailboxes are identity data and live in the LIVE
-- schema only (req.identityDb), so the sandbox copy of email_connection is
-- empty and every request saved in TEST failed with a foreign key violation
-- ("Referenced record not found"), after its email had already been queued.
--
-- The column stays, with every value in it: it still names the mailbox the
-- request was sent from, and the chase reads it. The mailbox itself is checked
-- where it lives, on the identity schema, before anything is queued
-- (compliance_request.service queueEmail), and a mailbox that has gone is
-- reported there as "no longer connected". No row is changed or deleted.
--
-- The constraint is found by what it is (a foreign key from this table to
-- email_connection, in the schema being migrated), not by its generated name.

DO $$
DECLARE
  r RECORD;
BEGIN
  IF to_regclass('compliance_doc_request') IS NULL OR to_regclass('email_connection') IS NULL THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'compliance_doc_request'::regclass
       AND c.confrelid = 'email_connection'::regclass
       AND c.contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE compliance_doc_request DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

COMMENT ON COLUMN compliance_doc_request.email_connection_id IS
  'The mailbox the request was sent from. Identity data, in the LIVE schema: no foreign key, because a TEST request has no mailbox in its own schema (15140).';

-- DOWN
-- Only on LIVE, and only after checking no row names a mailbox that has gone:
-- ALTER TABLE compliance_doc_request
--   ADD CONSTRAINT compliance_doc_request_email_connection_id_fkey
--   FOREIGN KEY (email_connection_id) REFERENCES email_connection(email_connection_id) ON DELETE SET NULL;
