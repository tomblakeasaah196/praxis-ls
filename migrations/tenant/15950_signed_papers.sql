-- ============================================================================
-- TENANT DB: 15950 a signed paper is locked, and its file is written once.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0340   document_vault
-- 10771  document_signature
-- 10781  signature_request
-- 10788  signature_print_job
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A transit order signed by both sides was changed five minutes later, and the
-- page behind its check code still said it was the exact file: printing the
-- order again wrote a new file over the signed one and gave the signatures the
-- new file's fingerprint. A paper signed online had no file at all.
--
-- Owner decision D4 (26/12/2026): a signed paper is locked, whatever its type.
-- A correction is a new version that both sides sign again, and the old one
-- shows as replaced.
--
-- document_vault
--   sealed_at    when the last person signed and this file was filed. From then
--                its bytes and its fingerprint are final: the trigger below
--                refuses a change, whoever asks.
--   replaced_at  when a correction took this file out of force. The next
--                version's file is a new row naming it in replaces_doc_id (14980).
--
-- document_signature
--   replaced_at, replaced_by_version
--                the paper was corrected: this signature belongs to the version
--                before. Set with revoked_at, so everything that already leaves
--                a withdrawn signature out leaves this one out, and read first,
--                so the check page says "replaced", never "withdrawn".
--   ck_sig_revocation (dropped)
--                a signature may be retired with nobody named: a LIVE user
--                working in TEST is not in that schema (resolveActorId), and a
--                client's signature used to be skipped for it and left standing.
--                document_signature.repo.js writes the time and the person in
--                one statement.
--
-- signature_request, signature_print_job
--   content_payload (and the print job's payload_version)
--                the contents the request or the printed copy was made over. A
--                signature covers everything the page prints (canonical.js), and
--                what the page takes from the client's card is kept as it was.
--
-- paper_version  one row for each version of a paper that a correction ended:
--                which, when, by whom and why, and the signed file it leaves
--                behind. The version in force is one more than the last row.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only, and ck_sig_revocation goes without
-- another in its place: a new company's TEST copy could not be made otherwise.
-- The trigger carries the one rule that must hold against every writer, a
-- script and a repair included.
--
-- A signed file may still MOVE (document_vault.folder.js puts a file back in
-- its own company's folder): the same bytes under another path. What it may not
-- do is become another file, or go back to waiting for one.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. Papers signed before this get their file from
-- scripts/ops/file-signed-papers.js, which counts first and can be run again.
--
-- DOWN
-- DROP TRIGGER IF EXISTS trg_document_vault_sealed ON document_vault;
-- DROP FUNCTION IF EXISTS document_vault_keep_sealed();
-- DROP TABLE IF EXISTS paper_version;
-- DELETE FROM event_type WHERE key IN ('document_signature.filed', 'document_signature.replaced');
-- UPDATE document_signature SET revoked_by = signer_user_id WHERE revoked_at IS NOT NULL AND revoked_by IS NULL;
-- ALTER TABLE document_signature DROP CONSTRAINT IF EXISTS ck_sig_revocation;
-- ALTER TABLE document_signature ADD CONSTRAINT ck_sig_revocation CHECK ((revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)) NOT VALID;
-- ALTER TABLE document_signature DROP COLUMN IF EXISTS replaced_at, DROP COLUMN IF EXISTS replaced_by_version;
-- ALTER TABLE signature_request DROP COLUMN IF EXISTS content_payload;
-- ALTER TABLE signature_print_job DROP COLUMN IF EXISTS content_payload, DROP COLUMN IF EXISTS payload_version;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS sealed_at, DROP COLUMN IF EXISTS replaced_at;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_document_vault_sealed' AND tgrelid = 'document_vault'::regclass;
-- ============================================================================

ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS sealed_at timestamptz;
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS replaced_at timestamptz;
ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS replaced_at timestamptz;
ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS replaced_by_version integer;
ALTER TABLE signature_request ADD COLUMN IF NOT EXISTS content_payload jsonb;
ALTER TABLE signature_print_job ADD COLUMN IF NOT EXISTS content_payload jsonb;
ALTER TABLE signature_print_job ADD COLUMN IF NOT EXISTS payload_version integer;

-- Not put back in a wider form: see THE 13791 RULE above.
ALTER TABLE document_signature DROP CONSTRAINT IF EXISTS ck_sig_revocation;

COMMENT ON COLUMN document_vault.sealed_at IS
  'When the last person signed and this file was filed (15950). Its bytes and content_hash are final from then: trg_document_vault_sealed refuses a change.';
COMMENT ON COLUMN document_vault.replaced_at IS
  'When a correction of the paper took this file out of force (15950). The file stays; the next version is a new row naming it in replaces_doc_id.';
COMMENT ON COLUMN document_signature.replaced_at IS
  'When a correction of the paper replaced the version this signature belongs to (15950). Set together with revoked_at.';
COMMENT ON COLUMN document_signature.replaced_by_version IS
  'The version of the paper that replaced the one signed here (15950).';

CREATE TABLE IF NOT EXISTS paper_version (
  paper_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The paper, as signatures and the Library name it: 'transit_order:<uuid>'.
  entity_ref       text NOT NULL,
  doc_type         text NOT NULL,
  -- The version that stopped being in force, from 1.
  version_no       integer NOT NULL,
  -- The paper in force after it: the same record, or the one that replaced it.
  next_ref         text NOT NULL,
  reason           text,
  -- No FK: a person of LIVE working in TEST may not exist in this schema (14250).
  replaced_by      uuid,
  replaced_at      timestamptz NOT NULL DEFAULT now(),
  -- The signed file this version leaves behind, when it had one.
  doc_id           uuid
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_paper_version ON paper_version (entity_ref, version_no);

COMMENT ON TABLE paper_version IS
  'One row for each version of a paper that a correction ended (15950): when, by whom, why, and the signed file it leaves behind. The version in force is one more than the last row.';

CREATE OR REPLACE FUNCTION document_vault_keep_sealed() RETURNS trigger AS $$
BEGIN
  IF NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.sealed_at IS DISTINCT FROM OLD.sealed_at
     OR NEW.storage_path LIKE 'pending://%' THEN
    RAISE EXCEPTION 'SEALED_DOCUMENT: document % is a signed file and is written once', OLD.doc_id
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_document_vault_sealed
  BEFORE UPDATE ON document_vault
  FOR EACH ROW WHEN (OLD.sealed_at IS NOT NULL) EXECUTE FUNCTION document_vault_keep_sealed();

INSERT INTO event_type (key, module_key, name, description) VALUES
  ('document_signature.filed',    'MOD-64', 'Signed document filed',
   'The last person signed. The signed file is in the Library and never changes from here.'),
  ('document_signature.replaced', 'MOD-64', 'Signed document replaced by a new version',
   'A signed document was corrected. The version that was signed shows as replaced on the check page.')
ON CONFLICT (key) DO NOTHING;
