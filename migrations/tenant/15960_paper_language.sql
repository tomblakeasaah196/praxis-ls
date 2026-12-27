-- ============================================================================
-- TENANT DB: 15960 The languages a company's papers may be in (LAN-01, LAN-02;
-- owner decision D6, doc/YEAR_END_REVIEW_ENGINEERING_GUIDE.md section 9).
--
-- WHAT WAS MISSING. Staff chose the language of a paper on every screen that
-- prints one, and the company's own default was only a suggestion. A company
-- that works in English could still send a French paper, a French email or a
-- French signing page, and nothing could tell the app not to.
--
-- ── ONE ROW PER FAMILY ──────────────────────────────────────────────────────
--   OFFICIAL  financial statements, tax returns, social security returns
--   STAFF     employment contracts, payslips, salary advance agreements
--   BUSINESS  what a client, a supplier or a bank reads
--   INTERNAL  what only the company's own people read
-- Which document type is in which family is code
-- (src/services/documents/templates/families.js), with a gate on it.
--
-- ── NO ROW MEANS BOTH LANGUAGES ─────────────────────────────────────────────
-- Nothing is inserted here, so no company sees any change until somebody
-- chooses for it in the admin console.
--
-- ── WRITTEN BY THE ADMIN CONSOLE, READ IN LIVE ──────────────────────────────
-- No route of the company's own app writes this table, and who changed it and
-- when is in platform.platform_audit. Like the company's look (Appearance), the
-- choice is one for LIVE and TEST and is read from the live schema; the sandbox
-- copy of the table exists, as every table does, and stays empty.
-- ============================================================================

CREATE TABLE IF NOT EXISTS paper_language (
  family      text        PRIMARY KEY,
  languages   text[]      NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_paper_language_family CHECK (family IN ('OFFICIAL', 'STAFF', 'BUSINESS', 'INTERNAL')),
  CONSTRAINT ck_paper_language_languages CHECK (
    cardinality(languages) BETWEEN 1 AND 2 AND languages <@ ARRAY['en', 'fr']::text[]
  )
);

COMMENT ON TABLE paper_language IS
  'Languages a company allows for each family of papers. No row: English and French both. Written by the admin console only; read from the live schema.';

-- DOWN
-- DROP TABLE IF EXISTS paper_language;
