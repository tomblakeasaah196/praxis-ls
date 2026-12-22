-- ============================================================================
-- TENANT: 15662 "We received your application" goes out by itself, a bench
-- entry can be removed, and a cancelled interview leaves the calendar.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   talent_pool, soft_delete (0120)
-- 10726  mail_send_point
-- 14760  candidate_interview.calendar_event_id
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. An applicant from the careers page gets one automatic email, at once, in
--    the language they were reading (owner decision 8, 22/12/2026). The row
--    remembers that language and when the email left, so a retry never sends it
--    twice. Every other email to a candidate is still sent by a person.
-- 2. "Remove" on a hand-added bench entry wrote a recycle-bin row and left the
--    entry on the list. `is_active` is what the list reads now, and what a
--    restore from the recycle bin switches back on.
-- 3. Cancelling an interview left the calendar entry in every panelist's
--    diary, and its reminder still rang. The service removes both now; the
--    entries of interviews cancelled before this change are removed here.
--
-- job_applicant.applied_language
--   The language of the careers page the application was sent from: 'en' or
--   'fr'. NULL for a candidate added by staff or before this change.
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT source, count(*), count(acknowledged_at) FROM job_applicant GROUP BY 1;
-- ============================================================================

ALTER TABLE job_applicant
  ADD COLUMN IF NOT EXISTS applied_language text,
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;

-- Dropped and made again, so a second run meets the same end. Unqualified: it
-- acts on the schema being migrated, never on its twin.
DO $$
BEGIN
  ALTER TABLE job_applicant DROP CONSTRAINT IF EXISTS ck_job_applicant_language;
  ALTER TABLE job_applicant ADD CONSTRAINT ck_job_applicant_language
    CHECK (applied_language IS NULL OR applied_language IN ('en', 'fr'));
END $$;

COMMENT ON COLUMN job_applicant.acknowledged_at IS
  'When the automatic "We received your application" email left (15662). NULL: not sent.';

ALTER TABLE talent_pool ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

UPDATE talent_pool t
   SET is_active = false
 WHERE t.is_active
   AND EXISTS (SELECT 1 FROM soft_delete s
                WHERE s.entity_ref = 'talent_pool:' || t.talent_pool_id::text AND s.restored_at IS NULL);

UPDATE calendar_event e
   SET is_deleted = true, updated_at = now()
  FROM candidate_interview i
 WHERE i.calendar_event_id = e.calendar_event_id
   AND i.status = 'CANCELLED'
   AND e.is_deleted = false;

INSERT INTO mail_send_point
  (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr, legacy_purpose, default_catalogue_key, is_wired, sort_order)
VALUES
  ('recruitment.received', 'MOD-11', 'HR', 'Application received', 'Candidature reçue',
   'The automatic email somebody receives when they apply on the careers page.',
   'Le message automatique que reçoit une personne qui postule sur la page carrières.',
   'NOTIFICATIONS', 'HR', true, 215)
ON CONFLICT (send_point_key) DO NOTHING;

-- DOWN:
-- DELETE FROM mail_send_point WHERE send_point_key = 'recruitment.received';
-- ALTER TABLE talent_pool DROP COLUMN IF EXISTS is_active;
-- ALTER TABLE job_applicant DROP CONSTRAINT IF EXISTS ck_job_applicant_language;
-- ALTER TABLE job_applicant DROP COLUMN IF EXISTS acknowledged_at, DROP COLUMN IF EXISTS applied_language;
