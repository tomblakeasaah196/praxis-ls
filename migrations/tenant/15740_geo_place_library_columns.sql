-- ============================================================================
-- 15740: a place can be found by everything people call it.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0478, 0674  geo_place
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A client on the website typed "Charles de Gaulle" and "Roissy" and found
-- nothing: the row is called "Paris CDG" and there was nowhere to keep another
-- name (PRT-01, PRT-02). These columns hold what the port and airport library
-- (15741) knows about a place, and `search_text` is the one line the search
-- reads: every name and code, accents and case away, a space at both ends so
-- ' dou' means "a word that starts with dou".
--
-- `search_text` is written by a trigger and not GENERATED: a generated column is
-- not copied by logical replication on the servers' PostgreSQL, and the standby
-- (doc/STANDBY.md) would answer every search with nothing. The folding is the
-- one in packages/shared/rules/place-search.js `fold`; tests/unit/
-- place-search.test.js holds the two together.
--
-- PLAIN COLUMNS, no constraint: an existing table may only gain those above
-- 13791 (tests/unit/migration-constraint-ordering.test.js).
--
-- Idempotent: IF NOT EXISTS, OR REPLACE, and the fill skips a row already done.
-- ============================================================================

ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS official_name text;
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS iata text;
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS icao text;
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS other_names text[] DEFAULT '{}';
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS traffic_rank smallint DEFAULT 0;
ALTER TABLE geo_place ADD COLUMN IF NOT EXISTS search_text text;

COMMENT ON COLUMN geo_place.official_name IS 'The name the authority uses, when `name` is the everyday one.';
COMMENT ON COLUMN geo_place.city IS 'The city the port or airport serves.';
COMMENT ON COLUMN geo_place.other_names IS 'Every other name people type: French, local, former, short.';
COMMENT ON COLUMN geo_place.traffic_rank IS '0 to 100. Orders the busier of two equal matches first; it is not a statistic.';
COMMENT ON COLUMN geo_place.search_text IS 'Written by trg_geo_place_search_text. Never write it by hand.';

CREATE OR REPLACE FUNCTION geo_place_search_text() RETURNS trigger AS $$
BEGIN
  NEW.search_text := ' ' || btrim(regexp_replace(
    translate(
      -- Both cases, because lower() leaves these letters alone in a "C" database.
      replace(replace(replace(replace(replace(replace(replace(replace(
        lower(regexp_replace(
          normalize(concat_ws(' ', NEW.name, NEW.official_name, NEW.city, array_to_string(NEW.other_names, ' '),
                              NEW.unlocode, NEW.iata, NEW.icao, NEW.region, NEW.formatted), NFD),
          '[̀-ͯ]', '', 'g')),
        'ß', 'ss'), 'æ', 'ae'), 'Æ', 'ae'), 'œ', 'oe'), 'Œ', 'oe'), 'þ', 'th'), 'Þ', 'th'), 'ẞ', 'ss'),
      -- The letters with no accent to take off, then the apostrophes: with no
      -- partner in the second list, translate() drops them.
      'øłđðıħŋəØŁĐÐĦŊƏ''‘’`´ʻʼ', 'olddihnaolddhna'),
    '[^a-z0-9]+', ' ', 'g')) || ' ';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_geo_place_search_text
  BEFORE INSERT OR UPDATE OF name, official_name, city, other_names, unlocode, iata, icao, region, formatted ON geo_place
  FOR EACH ROW EXECUTE FUNCTION geo_place_search_text();

UPDATE geo_place SET name = name WHERE search_text IS NULL;

-- The list a port field opens with: the busiest of its kind.
CREATE INDEX IF NOT EXISTS ix_geo_place_kind_traffic ON geo_place (kind, traffic_rank DESC) WHERE is_active;

-- DOWN:
-- DROP INDEX IF EXISTS ix_geo_place_kind_traffic;
-- DROP TRIGGER IF EXISTS trg_geo_place_search_text ON geo_place;
-- DROP FUNCTION IF EXISTS geo_place_search_text();
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS search_text;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS traffic_rank;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS other_names;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS icao;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS iata;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS city;
-- ALTER TABLE geo_place DROP COLUMN IF EXISTS official_name;
