-- ============================================================================
-- TENANT — 14860 The language a salary advance agreement was signed in.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 14810  salary_advance_request
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The CEO demo of 3 Dec 2026 (B-09): an English-speaking employee's agreement
-- opened in French. The owner's decision: the employee reads it in their own
-- language, a download offers English, French or both side by side, and the
-- SIGNED record keeps the language that was actually signed, so a later
-- download defaults to it and says so.
--
-- The agreement is rendered on demand from the request (template.service), so
-- without this column the language of the copy the employee signed was not
-- recorded anywhere: the next render would follow whatever the contract or the
-- entity default said that day. A translation printed afterwards is marked as
-- one on the page; the signed language is the one with legal force.
--
-- Null on every request signed before this column existed. Those keep the old
-- rule (the contract's language, then the entity default), exactly as before.
--
-- No CHECK on it: a migration above 13791 may not constrain a table it did
-- not create (tests/unit/migration-constraint-ordering.test.js). The value is
-- held to 'en' / 'fr' where it is written instead: the sign route's schema
-- (payroll.validator advanceRequestSign) and advance_request.document asLang.
-- ============================================================================

ALTER TABLE salary_advance_request
  ADD COLUMN IF NOT EXISTS signed_language text;

COMMENT ON COLUMN salary_advance_request.signed_language IS
  'The language (en or fr) of the agreement the employee signed. A download defaults to it; other languages print as a marked translation. 14860.';

-- ============================================================================
-- VERIFY
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_name = 'salary_advance_request' AND column_name = 'signed_language';
--     -- expect one row, text
--
-- DOWN
--   -- Loses which language each agreement was signed in. Later downloads fall
--   -- back to the contract's language, then the entity default.
--   ALTER TABLE salary_advance_request DROP COLUMN IF EXISTS signed_language;
-- ============================================================================
