-- ============================================================================
-- TENANT — 14760 The candidate page: notes, interviews, documents, requests.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   job_applicant, vacancy
-- 0340   document_vault
-- 13810  calendar_event (an interview books one per panel)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner asked (1 Dec 2026) for a full page per candidate replacing the
-- applicant drawer: the CV beside everything known about the person, team
-- notes that can @mention a colleague, interviews with each panelist's own
-- verdict, extra documents, and a checklist link the candidate uses to send
-- missing documents themselves. Each of those is a child of job_applicant, so
-- every table below hangs off it ON DELETE CASCADE: when an applicant goes,
-- everything said about them goes with them.
--
-- ── USER IDS ARE PLAIN UUIDS ────────────────────────────────────────────────
-- app_user lives in the LIVE schema (identity is pinned there) while these
-- rows may be written into SANDBOX under TEST, so a foreign key to app_user
-- would raise 23503 on every TEST write. The name is snapshotted beside the id
-- for the same reason: the page must say who wrote a note without a join
-- across schemas.
--
-- ── NEW TABLES ONLY (tests/unit/migration-constraint-ordering) ──────────────
-- Nothing here adds a constraint to a table that already exists. 13791 skips a
-- table absent from the target, so the CHECKs and FKs on these new tables are
-- safe in both provisioning passes.
-- ============================================================================

-- ── 1. NOTES ────────────────────────────────────────────────────────────────
-- Rich text, kept twice: the sanitised HTML the page renders, and the plain
-- text the timeline excerpt and the notification body quote. Only the author
-- edits or deletes (enforced in candidate.service); everyone who can open the
-- candidate reads.
CREATE TABLE IF NOT EXISTS candidate_note (
  candidate_note_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  body_html         text NOT NULL CHECK (char_length(body_html) <= 60000),
  body_text         text NOT NULL DEFAULT '' CHECK (char_length(body_text) <= 20000),
  pinned            boolean NOT NULL DEFAULT false,
  mentions          uuid[] NOT NULL DEFAULT '{}',
  author_user_id    uuid,
  author_name       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidate_note_applicant ON candidate_note (applicant_id, pinned DESC, created_at DESC);

-- ── 2. A FOURTEEN-DAY VIEW OF ONE CANDIDATE ─────────────────────────────────
-- Written when a note @mentions somebody with no recruitment grant (a hiring
-- manager in Operations). It opens THIS candidate read-only, nothing else, and
-- lapses on its own. Every grant is a row, so "who could see Marie's file last
-- month" has an answer.
CREATE TABLE IF NOT EXISTS candidate_view_grant (
  candidate_view_grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  user_id           uuid NOT NULL,
  granted_by        uuid,
  granted_by_name   text,
  reason_note_id    uuid REFERENCES candidate_note(candidate_note_id) ON DELETE SET NULL,
  granted_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  revoked_at        timestamptz,
  CONSTRAINT candidate_view_grant_window CHECK (expires_at > granted_at)
);
CREATE INDEX IF NOT EXISTS idx_candidate_view_grant_lookup
  ON candidate_view_grant (applicant_id, user_id, expires_at) WHERE revoked_at IS NULL;

-- ── 3. INTERVIEWS ───────────────────────────────────────────────────────────
-- One row per scheduled conversation. The calendar entry lives in
-- calendar_event (13810) so it appears in every panelist's calendar; this row
-- keeps the recruitment facts the calendar has no column for.
CREATE TABLE IF NOT EXISTS candidate_interview (
  candidate_interview_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  vacancy_id        uuid REFERENCES vacancy(vacancy_id) ON DELETE SET NULL,
  title             text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  format            text NOT NULL DEFAULT 'IN_PERSON' CHECK (format IN ('IN_PERSON','PHONE','VIDEO')),
  location          text CHECK (location IS NULL OR char_length(location) <= 300),
  meeting_url       text CHECK (meeting_url IS NULL OR char_length(meeting_url) <= 1000),
  panel_user_ids    uuid[] NOT NULL DEFAULT '{}',
  panel_names       text[] NOT NULL DEFAULT '{}',
  status            text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','DONE','CANCELLED')),
  calendar_event_id uuid,
  invite_sent       boolean NOT NULL DEFAULT false,
  created_by        uuid,
  created_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_interview_range CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_candidate_interview_applicant ON candidate_interview (applicant_id, starts_at DESC);

-- Each panelist's own verdict, never merged into anyone else's. One row per
-- person per interview: saving twice revises, it does not vote twice.
CREATE TABLE IF NOT EXISTS candidate_interview_feedback (
  candidate_interview_feedback_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_interview_id uuid NOT NULL REFERENCES candidate_interview(candidate_interview_id) ON DELETE CASCADE,
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  user_id           uuid NOT NULL,
  user_name         text,
  rating            numeric(2,1) CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  verdict           text CHECK (verdict IS NULL OR verdict IN ('HIRE','NO_HIRE','UNSURE')),
  remarks_html      text CHECK (remarks_html IS NULL OR char_length(remarks_html) <= 60000),
  remarks_text      text CHECK (remarks_text IS NULL OR char_length(remarks_text) <= 20000),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_interview_feedback_once UNIQUE (candidate_interview_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_candidate_feedback_applicant ON candidate_interview_feedback (applicant_id);

-- ── 4. DOCUMENTS BEYOND THE CV ──────────────────────────────────────────────
-- A diploma, an ID, a reference letter. The bytes are in the vault; this row
-- says whose they are and what they are, and whether a member of staff filed
-- them or the candidate sent them through a request link.
CREATE TABLE IF NOT EXISTS candidate_document (
  candidate_document_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  vault_doc_id      uuid NOT NULL,
  label             text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 160),
  filename          text,
  content_type      text,
  source            text NOT NULL DEFAULT 'STAFF' CHECK (source IN ('STAFF','CANDIDATE')),
  request_item_id   uuid,
  uploaded_by       uuid,
  uploaded_by_name  text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidate_document_applicant ON candidate_document (applicant_id, created_at DESC);

-- ── 5. ASKING THE CANDIDATE FOR DOCUMENTS ───────────────────────────────────
-- The token is never stored, only its SHA-256, the same discipline as the
-- mail module's secure links: a dump of this table opens nothing.
CREATE TABLE IF NOT EXISTS candidate_document_request (
  candidate_document_request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  token_hash        text NOT NULL UNIQUE,
  message           text CHECK (message IS NULL OR char_length(message) <= 2000),
  language          text NOT NULL DEFAULT 'en' CHECK (language IN ('en','fr')),
  due_on            date,
  expires_at        timestamptz NOT NULL,
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','COMPLETE','CANCELLED')),
  created_by        uuid,
  created_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz,
  cancelled_at      timestamptz
);
CREATE INDEX IF NOT EXISTS idx_candidate_doc_request_applicant ON candidate_document_request (applicant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_document_request_item (
  candidate_document_request_item_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_document_request_id uuid NOT NULL REFERENCES candidate_document_request(candidate_document_request_id) ON DELETE CASCADE,
  label             text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 160),
  position          integer NOT NULL DEFAULT 0,
  candidate_document_id uuid REFERENCES candidate_document(candidate_document_id) ON DELETE SET NULL,
  received_at       timestamptz
);
CREATE INDEX IF NOT EXISTS idx_candidate_doc_request_item ON candidate_document_request_item (candidate_document_request_id, position);

-- ── 6. THE TIMELINE ─────────────────────────────────────────────────────────
-- What happened to this candidate, in order, in words a recruiter reads. The
-- audit ledger is the record of truth for WHO CHANGED WHAT; this is the story,
-- written by the services at the moment each thing happens, so the page does
-- not reconstruct it from ledger rows keyed by vacancy.
CREATE TABLE IF NOT EXISTS candidate_activity (
  candidate_activity_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id      uuid NOT NULL REFERENCES job_applicant(applicant_id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (char_length(kind) <= 40),
  summary           text NOT NULL CHECK (char_length(summary) <= 500),
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id     uuid,
  actor_name        text,
  at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidate_activity_applicant ON candidate_activity (applicant_id, at DESC);

-- ── 7. THE TENANT'S OWN WORDING FOR RECRUITMENT EMAILS ──────────────────────
-- Defaults ship in code (candidate.templates.js). A row here is the tenant's
-- edit of one template in one language; deleting it restores the default.
CREATE TABLE IF NOT EXISTS recruitment_mail_template (
  template_key      text NOT NULL CHECK (char_length(template_key) BETWEEN 1 AND 40),
  language          text NOT NULL CHECK (language IN ('en','fr')),
  subject           text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 300),
  body_html         text NOT NULL CHECK (char_length(body_html) <= 60000),
  updated_by        uuid,
  updated_by_name   text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (template_key, language)
);

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM information_schema.tables
--    WHERE table_name IN ('candidate_note','candidate_view_grant','candidate_interview',
--      'candidate_interview_feedback','candidate_document','candidate_document_request',
--      'candidate_document_request_item','candidate_activity','recruitment_mail_template');  -- 9
--   -- a grant cannot end before it starts
--   INSERT INTO candidate_view_grant (applicant_id, user_id, expires_at)
--     VALUES (gen_random_uuid(), gen_random_uuid(), now() - interval '1 day');   -- 23514/23503
--
-- DOWN
--   -- Everything here is new and nothing else points at it except the rows
--   -- below. The vault files the documents reference stay in the vault.
--   DROP TABLE IF EXISTS recruitment_mail_template;
--   DROP TABLE IF EXISTS candidate_activity;
--   DROP TABLE IF EXISTS candidate_document_request_item;
--   DROP TABLE IF EXISTS candidate_document_request;
--   DROP TABLE IF EXISTS candidate_document;
--   DROP TABLE IF EXISTS candidate_interview_feedback;
--   DROP TABLE IF EXISTS candidate_interview;
--   DROP TABLE IF EXISTS candidate_view_grant;
--   DROP TABLE IF EXISTS candidate_note;
-- ============================================================================
