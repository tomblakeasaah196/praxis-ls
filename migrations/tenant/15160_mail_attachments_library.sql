-- Mail attachments in the Library (Configure review 09/12/2026, tracker rows
-- DOC-01, DOC-03, DOC-04). Adds a column and two indexes, and fills in a name
-- where none was saved. Deletes nothing and changes no file.
--
-- 1. document_vault.supplier_id: a mail attachment is filed under the client
--    OR the supplier its sender belongs to (sender-party.js). client_id has
--    existed since 0669; suppliers had nowhere to go. A PLAIN column, no
--    foreign key: an existing table may not gain a constraint above 13791
--    (tests/unit/migration-constraint-ordering.test.js). Only sender-party.js
--    writes it, from a supplier_master row it has just read, and the Library
--    LEFT JOINs it, so a supplier deleted later only loses the name.
--
-- 2. ix_email_attachment_checksum: ONE stored copy of each file (owner
--    decision 10/12/2026). Every inbound attachment looks for a copy of the
--    same bytes already stored, by the SHA-256 the sender's bytes carry, and
--    points at it instead of storing them again. A picture inside an email
--    (a signature logo) is matched only with pictures, a file only with files
--    (decorative.js). On the first tenant 25,136 inline rows held 1,306
--    distinct pictures: 3.3 GB stored, 109 MB as one copy each.
--
-- 3. The NAME of each mail attachment. persistAttachments never passed the
--    file name to the vault, so the Library called every one "Mail
--    Attachment" and downloads were saved under the email's subject. The
--    name was always on email_attachment.filename; this copies it across for
--    mail-owned files only (an outbound attachment taken from the vault is an
--    invoice or a contract that keeps its own name), and only where the vault
--    row has none, so running it twice changes nothing.

ALTER TABLE document_vault
  ADD COLUMN IF NOT EXISTS supplier_id uuid;

COMMENT ON COLUMN document_vault.supplier_id IS
  'The supplier a file is filed under when no record says so: a mail attachment from a supplier''s address or company domain (15160).';

CREATE INDEX IF NOT EXISTS ix_vault_supplier
  ON document_vault (supplier_id) WHERE supplier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_email_attachment_checksum
  ON email_attachment (checksum_sha256) WHERE direction = 'IN' AND checksum_sha256 IS NOT NULL;

UPDATE document_vault dv
   SET original_name = ea.filename
  FROM email_attachment ea
 WHERE ea.vault_id = dv.doc_id
   AND dv.original_name IS NULL
   AND NULLIF(btrim(ea.filename), '') IS NOT NULL
   AND split_part(COALESCE(dv.entity_ref, ''), ':', 1) IN ('email_message', 'email_draft', 'email_attachment', 'email_thread');

-- DOWN
-- DROP INDEX IF EXISTS ix_email_attachment_checksum;
-- DROP INDEX IF EXISTS ix_vault_supplier;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS supplier_id;
-- The names filled in by step 3 are left: they are the files' real names.
