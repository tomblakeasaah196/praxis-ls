-- ============================================================================
-- TENANT DB — 14820 The payslip is sealed, emailed and acknowledged.
--
-- 14800 gave every person a signature, a name stamp and, where an
-- administrator gave it to them, a company seal. This makes the payslip the
-- first document sealed with them:
--
--   VALIDATED   whoever validates the run seals every payslip in it, in their
--               own name, with the company seal (payroll.service setStatus).
--               Not at APPROVED: an approved run can still be rejected.
--   DISBURSED   a background job emails each employee their sealed payslip,
--               from their company's own address (send point `payslip.sent`).
--   then        the employee confirms receipt with Apply My Signature; that
--               seal, reason ACKNOWLEDGED, prints in the employee's box.
--
-- The doc type's ceiling (signable, no QES, no wet) and its canonical payload
-- are code (document_vault.types.js, canonical.js); this is the tenant menu,
-- the seal requirement, and where each emailing is recorded.
--
-- Idempotent: every write is guarded, and a tenant that has already tuned its
-- signature policy for PAYSLIP keeps its choice.
-- ============================================================================

-- ── 0. The wording the validator's seal prints ─────────────────────────────
-- The employee's seal reuses ACKNOWLEDGED (10772). The employer's needs its
-- own word: validating a payslip is issuing it, not approving a payment.
INSERT INTO signature_reason (reason_code, label_en, label_fr, sort_order, kind) VALUES
  ('ISSUED', 'Issued', 'Émis', 27, 'SIGN')
ON CONFLICT (reason_code) DO UPDATE SET
  label_en = EXCLUDED.label_en, label_fr = EXCLUDED.label_fr,
  sort_order = EXCLUDED.sort_order;

-- ── 1. The tenant menu ─────────────────────────────────────────────────────
-- STAMP is the default; DRAWN is offered so that Apply My Signature prints the
-- person's own drawn signature (signInternal picks DRAWN when it is allowed).
INSERT INTO setting (section, key, value) VALUES
  ('signature_policy', 'PAYSLIP',
   jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP'))
ON CONFLICT (section, key) DO NOTHING;

-- ── 2. The payslip requires the company seal ──────────────────────────────
-- A payslip is a corporate document: the seal is applied automatically, and a
-- validator who has not been given their company's seal is told so. Written
-- only when the tenant has not already decided for PAYSLIP.
INSERT INTO setting (section, key, value)
VALUES ('signature_policy', 'stamp_defaults', '{}'::jsonb)
ON CONFLICT (section, key) DO NOTHING;

UPDATE setting
   SET value = value || jsonb_build_object('PAYSLIP',
         jsonb_build_object('require_seal', true, 'name_stamp', false, 'company_seal', true))
 WHERE section = 'signature_policy' AND key = 'stamp_defaults'
   AND NOT (value ? 'PAYSLIP');

-- ── 3. Where each emailing is recorded ────────────────────────────────────
-- Stamped by the job as each payslip leaves, so a retry after a half-finished
-- run sends only what has not gone, and the run page can list who was not
-- reached and why (most often: no email address on file).
ALTER TABLE payroll_run_item ADD COLUMN IF NOT EXISTS payslip_emailed_at timestamptz;
ALTER TABLE payroll_run_item ADD COLUMN IF NOT EXISTS payslip_email_error text;

-- ── 4. The send point is wired ─────────────────────────────────────────────
-- 10726 registered `payslip.sent` ahead of any caller. The payslip job now
-- sends through it, per corporate entity.
UPDATE mail_send_point SET is_wired = true WHERE send_point_key = 'payslip.sent';

-- ============================================================================
-- VERIFY
--   SELECT value FROM setting WHERE section = 'signature_policy' AND key = 'PAYSLIP';
--     -- expect {"allowed": ["STAMP", "DRAWN"], "default": "STAMP"}
--   SELECT value -> 'PAYSLIP' FROM setting
--    WHERE section = 'signature_policy' AND key = 'stamp_defaults';
--     -- expect require_seal true
--   SELECT is_wired FROM mail_send_point WHERE send_point_key = 'payslip.sent';
--
-- DOWN
--   -- DELETE FROM signature_reason WHERE reason_code = 'ISSUED';
--   -- UPDATE mail_send_point SET is_wired = false WHERE send_point_key = 'payslip.sent';
--   -- ALTER TABLE payroll_run_item DROP COLUMN IF EXISTS payslip_email_error;
--   -- ALTER TABLE payroll_run_item DROP COLUMN IF EXISTS payslip_emailed_at;
--   -- UPDATE setting SET value = value - 'PAYSLIP'
--   --  WHERE section = 'signature_policy' AND key = 'stamp_defaults';
--   -- DELETE FROM setting WHERE section = 'signature_policy' AND key = 'PAYSLIP';
-- ============================================================================
