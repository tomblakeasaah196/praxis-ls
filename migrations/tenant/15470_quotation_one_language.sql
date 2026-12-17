-- ============================================================================
-- TENANT: 15470 a quotation is English or French, never both (LNG-01, ENG-05).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 14540  quotation.language (EN | FR | BILINGUAL, NULL before the revamp)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner, 16 Dec 2026 (Empower and Engage review): "There should never be a
-- document with BOTH. NEVER EVER. This is banned." The editor offered EN, FR
-- and Both, and a quotation for a company with no language on file opened as
-- Both (a NULL language read the same way). Now:
--
--   1. A quotation is EN or FR. A new one opens in English, French one click
--      away (ENG-05); the API refuses anything else (@praxis/shared quotation
--      LANGUAGES).
--   2. Every quotation saved as BILINGUAL, or with no language at all, opens
--      in English from now on.
--
-- REVERSIBLE. The language each changed row had is kept, row by row, in
-- `quotation_language_before_15470`, so the DOWN below puts every one back.
-- The table can be dropped once nobody needs the way back.
--
-- No CHECK on quotation.language: the vocabulary lives in @praxis/shared, as
-- 14540 decided (the 13791 rule), and the API enforces it.
--
-- Idempotent: the backup keeps the FIRST value it saw, and a second run finds
-- no row left to change.
-- ============================================================================

CREATE TABLE IF NOT EXISTS quotation_language_before_15470 (
  quotation_id  uuid PRIMARY KEY REFERENCES quotation(quotation_id) ON DELETE CASCADE,
  language      text,
  saved_at      timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE quotation_language_before_15470 IS
  'The language each quotation had before 15470 made it English (it was BILINGUAL or empty). Only for undoing 15470; safe to drop once that is no longer wanted.';

INSERT INTO quotation_language_before_15470 (quotation_id, language)
SELECT quotation_id, language
  FROM quotation
 WHERE language IS NULL OR language NOT IN ('EN', 'FR')
ON CONFLICT (quotation_id) DO NOTHING;

UPDATE quotation
   SET language = 'EN'
 WHERE language IS NULL OR language NOT IN ('EN', 'FR');

ALTER TABLE quotation ALTER COLUMN language SET DEFAULT 'EN';

COMMENT ON COLUMN quotation.language IS
  'EN or FR, never both (15470, LNG-01). A new quotation opens in English; French is one click away on the editor (ENG-05).';

-- ============================================================================
-- VERIFY
--   SELECT language, count(*) FROM quotation GROUP BY 1;            -- EN, FR only
--   SELECT count(*) FROM quotation_language_before_15470;          -- rows changed
--
-- DOWN
-- ALTER TABLE quotation ALTER COLUMN language DROP DEFAULT;
-- UPDATE quotation q SET language = b.language
--   FROM quotation_language_before_15470 b
--  WHERE b.quotation_id = q.quotation_id;
-- DROP TABLE IF EXISTS quotation_language_before_15470;
-- ============================================================================
