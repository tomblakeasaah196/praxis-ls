-- ============================================================================
-- TENANT DB: 16692 a company saved without a language speaks English.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0100  corporate_entity.default_language (NOT NULL DEFAULT 'fr')
--
-- ── WHY (owner, 31/12/2026: nothing chosen means English) ──────────────────
-- The emails, the phone alerts and the first screen already fall back to
-- English. A company created without a language still took French from this
-- default, and handed it to its papers and to everybody who works for it. The
-- New Company form opens on English too, with French one click away.
--
-- The default alone: no company that exists is changed.
--
-- Rerunnable: the second run sets the same default.
-- ============================================================================

ALTER TABLE corporate_entity ALTER COLUMN default_language SET DEFAULT 'en';

-- DOWN
-- ALTER TABLE corporate_entity ALTER COLUMN default_language SET DEFAULT 'fr';
