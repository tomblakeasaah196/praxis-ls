-- ============================================================================
-- PLATFORM DB: 0150 Feature Feedback, the language of each person asked
-- (owner's decisions, 22/12/2026).
--
-- The first questionnaires went out with a notice in both languages at once
-- and an email that carried no link, no detail and no design, and the people
-- asked did not answer: they did not know what was wanted of them. Praxis now
-- picks, for each person it names, the language they are asked in, and that
-- language follows them everywhere: the email, the bell and push, and the
-- questionnaire itself when they open it. A tenant admin forwarding one picks
-- it for each colleague the same way.
--
-- NULL is "not picked": a person named before this migration. They are asked
-- in their organisation's default language (corporate_entity.default_language)
-- until Praxis picks one for them in the console, which it can do at any time.
--
-- Idempotent: safe to re-run.
-- ============================================================================

ALTER TABLE platform.feature_survey_recipient
  ADD COLUMN IF NOT EXISTS language text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t      ON t.oid = c.conrelid
      JOIN pg_namespace n  ON n.oid = t.relnamespace
     WHERE c.conname = 'feature_survey_recipient_language_check'
       AND t.relname = 'feature_survey_recipient'
       AND n.nspname = 'platform'
  ) THEN
    ALTER TABLE platform.feature_survey_recipient
      ADD CONSTRAINT feature_survey_recipient_language_check
      CHECK (language IS NULL OR language IN ('en','fr'));
  END IF;
END $$;

-- ============================================================================
-- VERIFY
--   SELECT language, count(*) FROM platform.feature_survey_recipient GROUP BY 1;
--
-- DOWN
-- Additive: one nullable column. Dropping it forgets the language picked for
-- each person; they are then asked in their organisation's default language.
--
-- ALTER TABLE platform.feature_survey_recipient
--   DROP CONSTRAINT IF EXISTS feature_survey_recipient_language_check;
-- ALTER TABLE platform.feature_survey_recipient DROP COLUMN IF EXISTS language;
-- ============================================================================
