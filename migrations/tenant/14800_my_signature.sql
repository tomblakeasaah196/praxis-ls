-- ============================================================================
-- TENANT DB — 14800 My Signature: the signature, the name stamp and the
-- company seal, kept once and applied with one click.
--
-- ── WHY ────────────────────────────────────────────────────────────────────
--
-- Owner decision (Dec 2026): people keep their signature in ONE place, drawn
-- or uploaded, and anywhere they sign they press "Apply My Signature" and
-- prove it is them (a passkey, their password, or an emailed code). They may
-- also keep a rectangular NAME STAMP, and apply their company's SEAL where they
-- have been given it. The same page lists every signature they made, with the
-- full IP address it was made from, and lets them say "That Wasn't Me".
--
-- This reverses the "no UPLOAD mark" rule of SIGNATURE_ENGINEERING_GUIDE §3.3.
-- The evidence was never the image: it is the proof made when the signature is
-- APPLIED, recorded on document_signature exactly as before. What the old rule
-- feared ("an assistant uploads the boss's scan") is closed by the guard on
-- the mark itself: only the person can set it, after a fresh proof, and every
-- change is emailed to them.
--
-- ── WHERE IT LIVES ─────────────────────────────────────────────────────────
--
-- Read and written on the IDENTITY connection (the LIVE schema), the way
-- passkeys are: a person's signature is the same person in TEST. The tables
-- are created in every schema by this file (one tenant migration), and are
-- simply unused in a sandbox.
--
--   signature_mark            a person's SIGNATURE and NAME_STAMP. Never
--                             updated in place: a change writes a new row and
--                             stamps `replaced_at` on the old one, so "what did
--                             my signature look like in March" is answerable.
--   company_seal              one live seal per corporate entity. Stored
--                             against the COMPANY, not a person: it stays when
--                             the administrator who uploaded it leaves.
--   company_seal_holder       who may apply each company's seal.
--   signing_password_guard    wrong passwords at signing, per person; repeated
--                             failures pause signing (`paused_until`).
--
-- References are intent-only plain columns (user_id → app_user, entity_id →
-- corporate_entity), as 14345 did: the identity rows a sandbox FK would have to
-- reach do not live in the sandbox schema.
--
-- `document_signature` gains plain columns only (the 13791 rule): each
-- signature SNAPSHOTS the stamp and seal it printed, so a later change to
-- either never rewrites a document that has already left the building.
--
-- ── THE STAMP IMAGE IN DOCUMENT TEMPLATES ──────────────────────────────────
--
-- The company seal replaces the fixed stamp image of Settings › Document
-- Templates (`signature.image_url` in `document_template_config`). Each
-- entity's image is copied here as its company seal (source MIGRATED): the
-- entity's own template config first, then the tenant-wide default. The
-- template config is left as it is, so this file can be undone.
-- ============================================================================

CREATE TABLE IF NOT EXISTS signature_mark (
  mark_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL,
  -- SIGNATURE | NAME_STAMP (service-enforced vocabulary).
  kind            text NOT NULL,
  -- DRAWN | UPLOADED: how it was made.
  source          text NOT NULL,
  -- The processed master (image pipeline, profile 'brand'), as a data URL:
  -- what is copied onto a document when the mark is applied.
  image_ref       text NOT NULL,
  storage_key     text,
  content_hash    text,
  -- The proof that set it: PASSKEY | PASSWORD | OTP.
  proof_method    text NOT NULL,
  set_at          timestamptz NOT NULL DEFAULT now(),
  set_ip          inet,
  set_user_agent  text,
  replaced_at     timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_signature_mark_live
  ON signature_mark (user_id, kind)
  WHERE replaced_at IS NULL;

COMMENT ON TABLE signature_mark IS
  'A person''s own signature and name stamp (My Signature). Only that person sets it, after a fresh proof; every change is emailed to them. A change adds a row and stamps replaced_at on the previous one. 14800.';

CREATE TABLE IF NOT EXISTS company_seal (
  seal_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id     uuid NOT NULL,
  image_ref     text NOT NULL,
  storage_key   text,
  content_hash  text,
  -- UPLOADED | MIGRATED (copied from the Document Templates stamp image).
  source        text NOT NULL DEFAULT 'UPLOADED',
  uploaded_by   uuid,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  replaced_at   timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_company_seal_live
  ON company_seal (entity_id)
  WHERE replaced_at IS NULL;

COMMENT ON TABLE company_seal IS
  'One live seal per corporate entity, stored against the company and not a person. Applied only by its holders (company_seal_holder). 14800.';

CREATE TABLE IF NOT EXISTS company_seal_holder (
  holder_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id    uuid NOT NULL,
  user_id      uuid NOT NULL,
  granted_by   uuid,
  granted_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  revoked_by   uuid
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_company_seal_holder_live
  ON company_seal_holder (entity_id, user_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_company_seal_holder_user
  ON company_seal_holder (user_id)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE company_seal_holder IS
  'Who may apply a company''s seal. Kept by entity, so it survives the seal image being replaced. 14800.';

CREATE TABLE IF NOT EXISTS signing_password_guard (
  user_id          uuid PRIMARY KEY,
  failures         integer NOT NULL DEFAULT 0,
  last_failed_at   timestamptz,
  paused_until     timestamptz
);

COMMENT ON TABLE signing_password_guard IS
  'Wrong passwords given as a signing proof. Repeated failures pause signing for that person until paused_until. 14800.';

ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS name_stamp_b64 text;
ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS company_seal_b64 text;
ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS company_seal_entity_id uuid;
ALTER TABLE document_signature ADD COLUMN IF NOT EXISTS disowned_at timestamptz;

COMMENT ON COLUMN document_signature.name_stamp_b64 IS
  'The signer''s name stamp as it printed on this document, snapshotted when applied (My Signature). 14800.';
COMMENT ON COLUMN document_signature.company_seal_b64 IS
  'The company seal as it printed on this document, snapshotted when applied. 14800.';
COMMENT ON COLUMN document_signature.company_seal_entity_id IS
  'Whose seal it was. Intent: REFERENCES corporate_entity(entity_id), plain column per the 13791 rule. 14800.';
COMMENT ON COLUMN document_signature.disowned_at IS
  'Set when the signer said "That Wasn''t Me": the signature is revoked in the same statement, with the reason. 14800.';

-- The stamp image of Settings › Document Templates becomes each company's seal.
INSERT INTO company_seal (entity_id, image_ref, source)
SELECT ce.entity_id, pick.img, 'MIGRATED'
  FROM corporate_entity ce
  JOIN LATERAL (
    SELECT s.value -> 'signature' ->> 'image_url' AS img
      FROM setting s
     WHERE s.section = 'document_template_config'
       AND (s.key LIKE '%:' || ce.entity_id::text OR s.key LIKE '%:default')
       AND COALESCE(s.value -> 'signature' ->> 'image_url', '') <> ''
     ORDER BY (s.key LIKE '%:default'), s.updated_at DESC
     LIMIT 1
  ) pick ON true
 WHERE NOT EXISTS (
   SELECT 1 FROM company_seal cs WHERE cs.entity_id = ce.entity_id
 )
ON CONFLICT DO NOTHING;

-- The per-document-type defaults for the two ticks (Settings › Signatures).
-- Nothing requires a seal until a tenant says so; PAYSLIP is set by the payroll
-- chapter that makes it signable.
INSERT INTO setting (section, key, value)
VALUES ('signature_policy', 'stamp_defaults', '{}'::jsonb)
ON CONFLICT (section, key) DO NOTHING;

INSERT INTO event_type (key, module_key, name, description, is_security_critical) VALUES
  ('document_signature.disowned', 'MOD-64', 'Signature disowned',
   'The signer said they did not make this signature. It is revoked, the signer is signed out everywhere and must set a new password.', true)
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT kind, count(*) FROM signature_mark WHERE replaced_at IS NULL GROUP BY 1;
--   SELECT entity_id, source, uploaded_at FROM company_seal WHERE replaced_at IS NULL;
--   SELECT entity_id, count(*) FROM company_seal_holder WHERE revoked_at IS NULL GROUP BY 1;
--   SELECT value FROM setting WHERE section = 'signature_policy' AND key = 'stamp_defaults';
--
-- DOWN
--   -- DELETE FROM event_type WHERE key = 'document_signature.disowned';
--   -- DELETE FROM setting WHERE section = 'signature_policy' AND key = 'stamp_defaults';
--   -- ALTER TABLE document_signature DROP COLUMN IF EXISTS disowned_at;
--   -- ALTER TABLE document_signature DROP COLUMN IF EXISTS company_seal_entity_id;
--   -- ALTER TABLE document_signature DROP COLUMN IF EXISTS company_seal_b64;
--   -- ALTER TABLE document_signature DROP COLUMN IF EXISTS name_stamp_b64;
--   -- DROP TABLE IF EXISTS signing_password_guard;
--   -- DROP TABLE IF EXISTS company_seal_holder;
--   -- DROP TABLE IF EXISTS company_seal;
--   -- DROP TABLE IF EXISTS signature_mark;
-- ============================================================================
