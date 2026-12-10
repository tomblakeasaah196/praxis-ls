-- Mail attachments in the Library (Configure review 09/12/2026, tracker rows
-- DOC-01, DOC-03, DOC-04). Adds a column and two indexes, and fills in a name
-- where none was saved. Deletes nothing and changes no file.
--
-- 1. document_vault.supplier_id: a mail attachment is filed under the client
--    OR the supplier its sender belongs to (sender-party.js). client_id has
--    existed since 0669; suppliers had nowhere to go.
--
-- 2. ix_vault_mail_inline: a picture inside an email (a signature logo) is
--    stored once per distinct picture, under entity_ref
--    'mail_inline:<sha256>' and doc_type MAIL_INLINE_IMAGE (decorative.js).
--    Every inbound email with a picture looks it up by that reference.
--
-- 3. The NAME of each mail attachment. persistAttachments never passed the
--    file name to the vault, so the Library called every one "Mail
--    Attachment" and downloads were saved under the email's subject. The
--    name was always on email_attachment.filename; this copies it across for
--    mail-owned files only (an outbound attachment taken from the vault is an
--    invoice or a contract that keeps its own name), and only where the vault
--    row has none, so running it twice changes nothing.

ALTER TABLE document_vault
  ADD COLUMN IF NOT EXISTS supplier_id uuid REFERENCES supplier_master(supplier_id) ON DELETE SET NULL;

COMMENT ON COLUMN document_vault.supplier_id IS
  'The supplier a file is filed under when no record says so: a mail attachment from a supplier''s address or company domain (15160).';

CREATE INDEX IF NOT EXISTS ix_vault_supplier
  ON document_vault (supplier_id) WHERE supplier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_vault_mail_inline
  ON document_vault (entity_ref) WHERE doc_type = 'MAIL_INLINE_IMAGE';

UPDATE document_vault dv
   SET original_name = ea.filename
  FROM email_attachment ea
 WHERE ea.vault_id = dv.doc_id
   AND dv.original_name IS NULL
   AND NULLIF(btrim(ea.filename), '') IS NOT NULL
   AND split_part(COALESCE(dv.entity_ref, ''), ':', 1) IN ('email_message', 'email_draft', 'email_attachment', 'email_thread');

-- DOWN
-- DROP INDEX IF EXISTS ix_vault_mail_inline;
-- DROP INDEX IF EXISTS ix_vault_supplier;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS supplier_id;
-- The names filled in by step 3 are left: they are the files' real names.
