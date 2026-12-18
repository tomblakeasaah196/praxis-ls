-- ============================================================================
-- TENANT: 15620 the Account Opening Form B2B: a company applies to become a
-- client through a link, signs it with an emailed code, and the Clients
-- approval chain decides (owner, 18/12/2026).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- corporate_entity, client_master, document_vault, app_user, mail_send_point
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Smart LS UG sent new clients a Word "Kundenstammdatenblatt / Fiche
-- d'ouverture de compte client B2B" to fill, sign, stamp and send back with
-- their papers, and someone retyped it into Clients. The owner's question
-- (Smart Comms, 18/12/2026 09:31): why a paper form when the platform can take
-- the same answers itself? So:
--
--   1. Each of our companies has ONE general link (`client_application_form`),
--      shared by email, on the website and as a QR code. Its settings are that
--      company's: the declaration and the payment line in English, French and
--      German, who else is emailed, the SEPA creditor ID that turns direct
--      debit on, and the website page that holds its terms.
--   2. An application (`client_application`) holds the answers as they were
--      signed, the applicant's private follow-up link (hashed), and the
--      documents they sent (`client_application_document`).
--   3. Signing is the signature programme's (doc/SIGNATURE_ENGINEERING_GUIDE.md):
--      a six-digit code to the signatory's email, bound to the hash of the
--      answers. Signed, the company becomes a client in PENDING_REVIEW and the
--      approval event `client.account_opening` (seed 909916) starts, CEO by
--      default. Approved, the client is ACTIVE and its contact is invited to
--      the client portal; returned, the applicant corrects and signs again.
--
-- New tables only, so they carry their own constraints (13791 rule, see
-- tests/unit/migration-constraint-ordering.test.js).
-- ============================================================================

CREATE TABLE IF NOT EXISTS client_application_form (
  entity_id          uuid PRIMARY KEY REFERENCES corporate_entity(entity_id) ON DELETE CASCADE,
  -- The general link's token. Public by design (it is printed on a QR and
  -- posted on the website), so it is stored as is; rotating it retires every
  -- copy in circulation.
  link_token         text NOT NULL UNIQUE CHECK (link_token ~ '^[A-Za-z0-9_-]{16,64}$'),
  is_enabled         boolean NOT NULL DEFAULT true,
  -- {en, fr, de}; a missing language falls back to the shipped wording
  -- (packages/shared/schemas/client-application.js).
  declaration_eu     jsonb NOT NULL DEFAULT '{}'::jsonb,
  declaration_other  jsonb NOT NULL DEFAULT '{}'::jsonb,
  payment_note       jsonb NOT NULL DEFAULT '{}'::jsonb,
  notify_emails      text[] NOT NULL DEFAULT '{}'::text[],
  sepa_creditor_id   text CHECK (sepa_creditor_id IS NULL OR length(sepa_creditor_id) <= 40),
  terms_doc_key      text CHECK (terms_doc_key IS NULL OR length(terms_doc_key) <= 80),
  updated_by         uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE client_application_form IS
  'One Account Opening Form per corporate entity (15620): its public link token and its settings. Created on first use from Clients › Account Opening Form.';

CREATE TABLE IF NOT EXISTS client_application (
  client_application_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref                   text NOT NULL UNIQUE,
  entity_id             uuid NOT NULL REFERENCES corporate_entity(entity_id),
  status                text NOT NULL DEFAULT 'AWAITING_SIGNATURE'
                          CHECK (status IN ('AWAITING_SIGNATURE', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED')),
  language              text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'fr', 'de')),
  -- The answers as last saved; validated by the shared schema, never by a CHECK.
  answers               jsonb NOT NULL,
  -- Lifted out of the answers for the list, the approvals line and the search.
  company_name          text NOT NULL CHECK (length(company_name) <= 200),
  country_code          text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  signatory_name        text NOT NULL CHECK (length(signatory_name) <= 160),
  signatory_email       citext NOT NULL,
  -- What the applicant read when they signed, frozen with the answers: the
  -- company's name, its declaration and its payment line. The signature's
  -- hash covers them, so a later rename or reworded setting must not read as
  -- the applicant's document having changed.
  supplier_name         text NOT NULL CHECK (length(supplier_name) <= 300),
  declaration_text      text NOT NULL CHECK (length(declaration_text) <= 2000),
  payment_note_text     text CHECK (payment_note_text IS NULL OR length(payment_note_text) <= 1000),
  -- The applicant's private follow-up link: 32 random bytes, emailed once,
  -- stored as its SHA-256 (the careers and papers links do the same).
  follow_token_hash     text NOT NULL UNIQUE,
  -- Each correction is signed again; the signature covers the revision.
  revision              int NOT NULL DEFAULT 1 CHECK (revision >= 1),
  -- The client this application made: PENDING_REVIEW once signed, ACTIVE on approval.
  client_id             uuid REFERENCES client_master(client_id) ON DELETE SET NULL,
  -- Clients that look like this one when it was signed, for the approver.
  possible_matches      jsonb NOT NULL DEFAULT '[]'::jsonb,
  stamp_doc_id          uuid REFERENCES document_vault(doc_id) ON DELETE SET NULL,
  signed_at             timestamptz,
  submitted_at          timestamptz,
  returned_reason       text CHECK (returned_reason IS NULL OR length(returned_reason) <= 2000),
  returned_at           timestamptz,
  returned_by           uuid REFERENCES app_user(user_id),
  decided_at            timestamptz,
  decided_note          text CHECK (decided_note IS NULL OR length(decided_note) <= 2000),
  -- What has been emailed, stamped as each email leaves, so a retry sends only
  -- what has not (the website messages' rule, 14620).
  signed_copy_sent_at   timestamptz,
  team_notified_at      timestamptz,
  decision_mail_sent_at timestamptz,
  portal_invited_at     timestamptz,
  mail_error            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('SUBMITTED', 'APPROVED') OR signed_at IS NOT NULL),
  CHECK (status <> 'RETURNED' OR returned_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_client_application_status ON client_application (status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS ix_client_application_entity ON client_application (entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_client_application_client ON client_application (client_id) WHERE client_id IS NOT NULL;

COMMENT ON TABLE client_application IS
  'An Account Opening Form B2B application (15620). AWAITING_SIGNATURE until the applicant enters the emailed code, SUBMITTED while the client.account_opening chain decides, RETURNED to correct, APPROVED (client ACTIVE, portal invited) or REJECTED. Entity ref: account_opening:<id>.';

CREATE TABLE IF NOT EXISTS client_application_document (
  application_document_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_application_id   uuid NOT NULL REFERENCES client_application(client_application_id) ON DELETE CASCADE,
  kind                    text NOT NULL
                            CHECK (kind IN ('REGISTER_EXTRACT', 'REPRESENTATIVE_ID', 'POWER_OF_ATTORNEY', 'SEPA_MANDATE', 'OTHER')),
  doc_id                  uuid NOT NULL REFERENCES document_vault(doc_id),
  original_name           text CHECK (original_name IS NULL OR length(original_name) <= 200),
  content_type            text,
  byte_size               int CHECK (byte_size IS NULL OR byte_size >= 0),
  -- A file sent again replaces the earlier one on the application; its bytes stay in the vault.
  is_active               boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_client_application_document_app
  ON client_application_document (client_application_id, kind) WHERE is_active;

COMMENT ON TABLE client_application_document IS
  'The papers an applicant sent with an Account Opening Form (15620): register extract, representative ID, power of attorney, SEPA mandate. Filed on the client''s Documents when the application is signed.';

-- The emails it sends, so each company chooses the mailbox they leave from
-- (Settings › Email, send points) like every other email.
INSERT INTO mail_send_point
  (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr, legacy_purpose, default_catalogue_key, is_wired, sort_order)
VALUES
  ('client.application.signed', 'MOD-03', 'SALES', 'Account opening: signed copy', 'Ouverture de compte : copie signée',
   'The signed application and its follow-up link, sent to the applicant.', 'La demande signée et son lien de suivi, envoyés au demandeur.',
   'SUPPORT', 'INFO', true, 76),
  ('client.application.notify', 'MOD-03', 'SALES', 'Account opening: new application', 'Ouverture de compte : nouvelle demande',
   'A copy of each signed application, sent to the addresses the form names.', 'Une copie de chaque demande signée, envoyée aux adresses indiquées sur le formulaire.',
   'SUPPORT', 'INFO', true, 77),
  ('client.application.decided', 'MOD-03', 'SALES', 'Account opening: decision', 'Ouverture de compte : décision',
   'Approved, returned for corrections or declined, sent to the applicant.', 'Acceptée, renvoyée pour correction ou refusée, envoyée au demandeur.',
   'SUPPORT', 'INFO', true, 78)
ON CONFLICT (send_point_key) DO NOTHING;

-- How an applicant signs (doc/SIGNATURE_ENGINEERING_GUIDE.md §3.4): a drawn
-- signature or a typed-name stamp, both confirmed by the emailed code. Never
-- paper: whoever insists on paper prints the blank form instead.
INSERT INTO setting (section, key, value) VALUES
  ('signature_policy', 'ACCOUNT_OPENING',
   jsonb_build_object('allowed', jsonb_build_array('DRAWN', 'STAMP'), 'default', 'DRAWN'))
ON CONFLICT (section, key) DO NOTHING;

-- DOWN
-- DELETE FROM setting WHERE section = 'signature_policy' AND key = 'ACCOUNT_OPENING';
-- DELETE FROM mail_send_point WHERE send_point_key IN ('client.application.signed', 'client.application.notify', 'client.application.decided');
-- DROP TABLE IF EXISTS client_application_document;
-- DROP TABLE IF EXISTS client_application;
-- DROP TABLE IF EXISTS client_application_form;
