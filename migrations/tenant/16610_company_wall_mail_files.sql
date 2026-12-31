-- ============================================================================
-- TENANT DB: 16610 A File Is Opened Through Any Email That Carries It
-- ============================================================================
--
-- One stored copy is kept of a file, however many emails bring it (10/12/2026).
-- The copy is filed under the FIRST email that brought it, and the wall (16500)
-- read only that one: somebody whose own email carried a file was told "Document
-- not found" when the first email had arrived in a mailbox hidden from them. On
-- 31/12/2026 six people of one workspace had such files.
--
-- So a file that came by email is also seen through any other email that carries
-- it, in a mailbox the reader is not kept from. Nothing else of the first mailbox
-- is opened: not its emails, not its subjects, not who works in it. Which of the
-- mailboxes on their own side a person may read is asked by the app, as before
-- (visible.js, document_vault.library.js).
--
-- FILES THAT CAME BY EMAIL ONLY. A contract or a payslip somebody attached to an
-- email stays with the person it is about, whoever holds the email.
--
-- TO READ ONLY. Changing or removing the copy stays with the side whose email
-- brought it: it is their file as well. Hence a rule of its own, beside
-- `company_wall`, for SELECT.
--
-- Asleep with the wall off, like every rule: it wakes with the table's own.

DO $do$
DECLARE
  s text := current_schema();
BEGIN
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %1$I.company_wall_mail_file_ok(p_doc uuid, p_mailboxes uuid[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = %1$I, public, pg_temp AS $b$
    SELECT EXISTS (SELECT 1 FROM email_attachment a JOIN email_message m ON m.email_message_id = a.email_message_id
                    WHERE a.vault_id = p_doc AND NOT m.email_connection_id = ANY (p_mailboxes))
  $b$ $f$, s);

  EXECUTE format('DROP POLICY IF EXISTS company_wall_mail_file ON %I.document_vault', s);
  EXECUTE format($p$CREATE POLICY company_wall_mail_file ON %1$I.document_vault FOR SELECT USING (
      CASE WHEN entity_ref::text LIKE 'email\_message:%%' OR entity_ref::text LIKE 'email\_draft:%%'
           THEN %1$I.company_wall_mail_file_ok(doc_id, (SELECT %1$I.company_wall_hidden_mailboxes())::uuid[])
           ELSE false END)$p$, s);
END
$do$;

-- DOWN
-- DROP POLICY IF EXISTS company_wall_mail_file ON document_vault;
-- DROP FUNCTION IF EXISTS company_wall_mail_file_ok(uuid, uuid[]);
