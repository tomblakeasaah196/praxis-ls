-- ============================================================================
-- TENANT DB: 16030 a client says which of the company's offices should answer
-- their request for a price (owner decision, 27/12/2026).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0683   quote_request
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A company with entities in more than one region of the world answered every
-- request from the client portal with the same one, and told nobody. The portal
-- now asks a signed-in client which office they want, by region and never by
-- country, or lets them leave it to the team. The request keeps what they said:
--
--   quote_request.office_choice   the region asked for (CEMAC, EUROPE, AFRICA,
--                                 ASIA, NORTH_AMERICA, SOUTH_AMERICA, OCEANIA),
--                                 or TEAM when the question was shown and left
--                                 to us. NULL: nobody was asked, because the
--                                 company has offices in one region only, or the
--                                 request came by another door.
--
-- It is what the client said, so it never changes: which company answers is
-- quote_request.entity_id, and Sales may change that one.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. The regions are held by
-- @praxis/shared officeRegion, and the portal's intake is the only writer.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. The requests already in were never asked, so they stay NULL.
--
-- DOWN (manual):
--   ALTER TABLE quote_request DROP COLUMN IF EXISTS office_choice;
-- ============================================================================

ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS office_choice text;

COMMENT ON COLUMN quote_request.office_choice IS
  'The office the client asked for in the portal (16030): a region of @praxis/shared officeRegion, TEAM when they left it to us, NULL when they were not asked. What they said, never edited: the company that answers is entity_id. No CHECK (13791).';
