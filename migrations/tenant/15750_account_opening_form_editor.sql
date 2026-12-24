-- ============================================================================
-- TENANT: 15750 each company edits its Account Opening Form, and colleagues
-- are told about it (owner, 23/12/2026).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 15620  client_application_form, client_application, client_application_document
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. "Default is what we currently have, then any tenant can reduce, like no
--    IBAN": `layout` holds what a company CHANGED from the standard form
--    (packages/shared/rules/account-opening-form.js), so `{}` is today's form
--    and every company starts on it. `layout_version` moves on each publish:
--    two people editing at once are told, and an applicant whose form changed
--    while they typed is told that rather than shown a mistake.
-- 2. An application keeps the form it was filled on (`form_snapshot`): a
--    question renamed or a document taken off later must not change what the
--    applicant signed, nor how it reads to the reviewer. NULL is an
--    application from before this migration: the standard form.
-- 3. `notify_user_ids`: the colleagues told in the app, on their phone and by
--    email when an application is signed, decided, left unsigned or left
--    undecided. No foreign key: an array cannot carry one, and only ACTIVE
--    logins are ever read out of it.
-- 4. The three stamps are claimed before anybody is told, so two sweeps never
--    tell somebody twice (15190's rule).
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT entity_id, layout_version, layout FROM client_application_form;
-- SELECT ref, status, unsigned_reminded_at, undecided_alerted_at FROM client_application ORDER BY created_at DESC LIMIT 20;
-- ============================================================================

ALTER TABLE client_application_form
  ADD COLUMN IF NOT EXISTS layout            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS layout_version    int         NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS layout_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS layout_updated_by uuid,
  ADD COLUMN IF NOT EXISTS notify_user_ids   uuid[]      NOT NULL DEFAULT '{}'::uuid[];

COMMENT ON COLUMN client_application_form.layout IS
  'What this company changed from the standard Account Opening Form (15750): fields taken off or renamed, documents, its own questions. {} is the standard form. Validated by @praxis/shared clientApplication.formLayout.';
COMMENT ON COLUMN client_application_form.notify_user_ids IS
  'Colleagues told in the app, by push and by email about this company''s applications (15750). Only ACTIVE logins that may open Clients are told.';

ALTER TABLE client_application
  ADD COLUMN IF NOT EXISTS form_snapshot         jsonb,
  ADD COLUMN IF NOT EXISTS unsigned_reminded_at  timestamptz,
  ADD COLUMN IF NOT EXISTS unsigned_mail_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS undecided_alerted_at  timestamptz;

COMMENT ON COLUMN client_application.form_snapshot IS
  'The form the applicant was asked, as resolved for their country when the answers were saved, with the answers to the company''s own questions as they read (15750). NULL: an application from before, on the standard form.';

-- DROPPED, not widened: 15620's CHECK allowed the five standard kinds, a
-- company now adds its own (D_XXXXXX), and no constraint may be added to an
-- existing table above 13791 (tests/unit/migration-constraint-ordering.test.js).
-- client_application.service addDocument is the only writer, and it takes only a
-- document the application's own form asks for.
ALTER TABLE client_application_document DROP CONSTRAINT IF EXISTS client_application_document_kind_check;

INSERT INTO mail_send_point
  (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr, legacy_purpose, default_catalogue_key, is_wired, sort_order)
VALUES
  ('client.application.unsigned', 'MOD-03', 'SALES', 'Account opening: not signed yet', 'Ouverture de compte : pas encore signée',
   'One reminder to an applicant who started the form and has not signed it, with the link to finish.', 'Un seul rappel au demandeur qui a commencé la fiche sans la signer, avec le lien pour la terminer.',
   'SUPPORT', 'INFO', true, 79)
ON CONFLICT (send_point_key) DO NOTHING;

-- DOWN:
-- DELETE FROM mail_send_point WHERE send_point_key = 'client.application.unsigned';
-- UPDATE client_application_document SET kind = 'OTHER' WHERE kind NOT IN ('REGISTER_EXTRACT', 'REPRESENTATIVE_ID', 'POWER_OF_ATTORNEY', 'SEPA_MANDATE', 'OTHER');
-- ALTER TABLE client_application_document ADD CONSTRAINT client_application_document_kind_check
--   CHECK (kind IN ('REGISTER_EXTRACT', 'REPRESENTATIVE_ID', 'POWER_OF_ATTORNEY', 'SEPA_MANDATE', 'OTHER'));
-- ALTER TABLE client_application
--   DROP COLUMN IF EXISTS undecided_alerted_at, DROP COLUMN IF EXISTS unsigned_mail_sent_at,
--   DROP COLUMN IF EXISTS unsigned_reminded_at, DROP COLUMN IF EXISTS form_snapshot;
-- ALTER TABLE client_application_form
--   DROP COLUMN IF EXISTS notify_user_ids, DROP COLUMN IF EXISTS layout_updated_by,
--   DROP COLUMN IF EXISTS layout_updated_at, DROP COLUMN IF EXISTS layout_version, DROP COLUMN IF EXISTS layout;
