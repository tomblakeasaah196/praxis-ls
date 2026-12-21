-- ============================================================================
-- PLATFORM DB: 0149 Feature Feedback, short questionnaires about one feature
-- (owner's decisions, 21/12/2026).
--
-- Praxis asks the people who use a feature how it is going, instead of writing
-- the same three questions in a chat to each of them. A questionnaire is about
-- ONE screen of the product (a route of client/src/app/screen-registry.json),
-- holds at most five short questions in English AND French, and is answered on
-- the person's own Support & Feedback page, in the language their app is set to.
--
-- ── WHO WRITES, WHO ANSWERS ─────────────────────────────────────────────────
--
-- Only the console writes one (support.write). It goes to ORGANISATIONS
-- (feature_survey_target): anyone signed in at one of them may answer through
-- the link, once. It may also name PEOPLE there (feature_survey_recipient),
-- who are told in the bell, by push and by email, and whom Remind reaches
-- again. A tenant admin who received one may forward it to colleagues; a
-- forwarded person is a recipient too, with `invited_by` saying who sent it.
--
-- ── ANSWERS ARE NAMED, AND PRAXIS-ONLY ──────────────────────────────────────
--
-- A response carries the email and name of who gave it, so Praxis can follow
-- up. The tenant side only ever reads the caller's OWN response: there is no
-- query on that side that returns a colleague's answers.
--
-- ── WHY QUESTIONS ARE JSONB ─────────────────────────────────────────────────
--
-- Five questions at most, written once and frozen when sent: a row per
-- question would be a join on every read for a list nobody queries by
-- question. `answers` is keyed by the question's id (q1..q5); a choice answer
-- is the index of its option, which is stable because the questions no longer
-- change once the questionnaire has gone out.
--
-- Idempotent: safe to re-run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform.feature_survey (
  survey_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The screen it is about, and its names when it was written (a later
  -- rename of the screen does not rename what people answered about).
  feature_route     text NOT NULL,
  feature_title     text NOT NULL,
  feature_title_fr  text NOT NULL,
  -- What Praxis wanted to learn, in its own words: the note the AI drafted from.
  focus             text NOT NULL DEFAULT '',
  title_en          text NOT NULL,
  title_fr          text NOT NULL,
  intro_en          text NOT NULL DEFAULT '',
  intro_fr          text NOT NULL DEFAULT '',
  questions         jsonb NOT NULL DEFAULT '[]'::jsonb,
  status            text NOT NULL DEFAULT 'DRAFT',
  -- The last day answers are taken. Null: until someone closes it.
  closes_on         date,
  drafted_by_ai     boolean NOT NULL DEFAULT false,
  -- The AI's reading of the answers, and how many answers it read.
  summary           text,
  summary_at        timestamptz,
  summary_count     integer,
  created_by        uuid,
  created_by_label  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  sent_at           timestamptz,
  closed_at         timestamptz
);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t      ON t.oid = c.conrelid
      JOIN pg_namespace n  ON n.oid = t.relnamespace
     WHERE c.conname = 'feature_survey_status_check'
       AND t.relname = 'feature_survey'
       AND n.nspname = 'platform'
  ) THEN
    ALTER TABLE platform.feature_survey
      ADD CONSTRAINT feature_survey_status_check
      CHECK (status IN ('DRAFT','OPEN','CLOSED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_feature_survey_created ON platform.feature_survey(created_at DESC);

-- The organisations it was sent to. The link works for anyone signed in there.
CREATE TABLE IF NOT EXISTS platform.feature_survey_target (
  survey_id  uuid NOT NULL REFERENCES platform.feature_survey(survey_id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL REFERENCES platform.tenant(tenant_id) ON DELETE CASCADE,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (survey_id, tenant_id)
);
CREATE INDEX IF NOT EXISTS ix_feature_survey_target_tenant ON platform.feature_survey_target(tenant_id);

-- The people named: told when it was sent or forwarded, and reminded.
-- `user_id` is the tenant's app_user id, kept to notify them again; it is not
-- a foreign key because that table lives in another database.
CREATE TABLE IF NOT EXISTS platform.feature_survey_recipient (
  survey_id    uuid NOT NULL,
  tenant_id    uuid NOT NULL,
  email        citext NOT NULL,
  full_name    text,
  user_id      uuid,
  -- 'PRAXIS', or the email of the colleague who forwarded it.
  invited_by   citext NOT NULL DEFAULT 'PRAXIS',
  emailed      boolean NOT NULL DEFAULT false,
  invited_at   timestamptz NOT NULL DEFAULT now(),
  reminded_at  timestamptz,
  reminders    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (survey_id, tenant_id, email),
  FOREIGN KEY (survey_id, tenant_id)
    REFERENCES platform.feature_survey_target(survey_id, tenant_id) ON DELETE CASCADE
);

-- One answer per person per questionnaire; it can be changed while open.
CREATE TABLE IF NOT EXISTS platform.feature_survey_response (
  response_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id     uuid NOT NULL REFERENCES platform.feature_survey(survey_id) ON DELETE CASCADE,
  tenant_id     uuid NOT NULL REFERENCES platform.tenant(tenant_id) ON DELETE CASCADE,
  email         citext NOT NULL,
  full_name     text,
  lang          text NOT NULL DEFAULT 'en',
  answers       jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (survey_id, tenant_id, email)
);
CREATE INDEX IF NOT EXISTS ix_feature_survey_response_survey ON platform.feature_survey_response(survey_id);

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM platform.feature_survey;
--   SELECT count(*) FROM platform.feature_survey_response;
--
-- DOWN
-- Additive: four new tables. Dropping them loses every questionnaire and its
-- answers, so take the dump first if any were sent.
--
-- DROP TABLE IF EXISTS platform.feature_survey_response;
-- DROP TABLE IF EXISTS platform.feature_survey_recipient;
-- DROP TABLE IF EXISTS platform.feature_survey_target;
-- DROP TABLE IF EXISTS platform.feature_survey;
-- ============================================================================
