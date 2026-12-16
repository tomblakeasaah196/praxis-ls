-- ============================================================================
-- TENANT: 15440 company numbers have one home (EMP-08, EMP-03).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0515   entity_registration, entity_address (and their first backfill)
-- setting (section hr_contract)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decision, 16/12/2026: a company's numbers and registered office live
-- in Corporate Entities, Registrations and Addresses, and nowhere else. 0515
-- kept the older `corporate_entity.rccm`, `.niu` and `.address` columns for
-- the templates of the time. On LIVE those columns were empty while both tabs
-- were filled, so contracts asked for numbers the company had already entered.
-- Every reader now goes through src/modules/master/entity-facts.js, and the
-- columns go.
--
-- The employer's CNPS number was one company-wide contract setting, wrong for
-- a group whose entities sit in two countries. It becomes a registration of
-- the entity (kind CNPS); the place of signature becomes the town of the
-- registered office, so its setting goes too.
--
-- ── ORDER ───────────────────────────────────────────────────────────────────
-- 1. anything still only in the columns moves to Registrations and Addresses
--    (the 0515 backfill again, for values typed since);
-- 2. the CNPS setting becomes a CNPS registration of every active Cameroonian
--    entity that has none, which is exactly what contracts printed before;
-- 3. the two retired contract settings are deleted;
-- 4. the three columns are dropped.
--
-- RERUNNABLE: every insert checks for the row first, the delete matches only
-- the retired keys, and the drops are IF EXISTS.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'corporate_entity' AND column_name = 'niu') THEN
    INSERT INTO entity_registration (entity_id, country_code, kind, number, is_primary, created_at)
    SELECT e.entity_id, e.country_code, 'NIU', btrim(e.niu), true, now()
      FROM corporate_entity e
     WHERE e.niu IS NOT NULL AND btrim(e.niu) <> ''
       AND NOT EXISTS (SELECT 1 FROM entity_registration r
                        WHERE r.entity_id = e.entity_id AND upper(r.kind) = 'NIU');
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'corporate_entity' AND column_name = 'rccm') THEN
    INSERT INTO entity_registration (entity_id, country_code, kind, number, is_primary, created_at)
    SELECT e.entity_id, e.country_code, 'RCCM', btrim(e.rccm), true, now()
      FROM corporate_entity e
     WHERE e.rccm IS NOT NULL AND btrim(e.rccm) <> ''
       AND NOT EXISTS (SELECT 1 FROM entity_registration r
                        WHERE r.entity_id = e.entity_id AND upper(r.kind) = 'RCCM');
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'corporate_entity' AND column_name = 'address') THEN
    INSERT INTO entity_address (entity_id, type, line1, country_code, is_primary, created_at)
    SELECT e.entity_id, 'REGISTERED', btrim(e.address), e.country_code, true, now()
      FROM corporate_entity e
     WHERE e.address IS NOT NULL AND btrim(e.address) <> ''
       AND NOT EXISTS (SELECT 1 FROM entity_address a
                        WHERE a.entity_id = e.entity_id AND a.type = 'REGISTERED');
  END IF;
END $$;

-- The company-wide employer CNPS number, as a registration of each active
-- Cameroonian entity that has no CNPS row yet.
INSERT INTO entity_registration (entity_id, country_code, kind, number, is_primary, notes, created_at)
SELECT e.entity_id, e.country_code, 'CNPS', btrim(s.value ->> 'cnps_number'), true,
       'Moved from the contract settings (15440).', now()
  FROM corporate_entity e
  JOIN setting s ON s.section = 'hr_contract' AND s.key = 'employer'
 WHERE e.is_active AND e.country_code = 'CM'
   AND COALESCE(btrim(s.value ->> 'cnps_number'), '') <> ''
   AND NOT EXISTS (SELECT 1 FROM entity_registration r
                    WHERE r.entity_id = e.entity_id AND upper(regexp_replace(r.kind, '[^A-Za-z]', '', 'g')) IN ('CNPS', 'NCNPS'))
ON CONFLICT DO NOTHING;

-- DESTRUCTIVE: the two retired contract settings. The CNPS number was copied to Registrations just above; the place of signature is now the registered office's town.
DELETE FROM setting WHERE section = 'hr_contract' AND key IN ('employer', 'signing_place');

-- DESTRUCTIVE: rccm, now entity_registration kind RCCM (copied above when only the column held it).
ALTER TABLE corporate_entity DROP COLUMN IF EXISTS rccm;
-- DESTRUCTIVE: niu, now entity_registration kind NIU (copied above when only the column held it).
ALTER TABLE corporate_entity DROP COLUMN IF EXISTS niu;
-- DESTRUCTIVE: address, now entity_address type REGISTERED (copied above when only the column held it).
ALTER TABLE corporate_entity DROP COLUMN IF EXISTS address;

-- DOWN
-- ALTER TABLE corporate_entity ADD COLUMN IF NOT EXISTS rccm text;
-- ALTER TABLE corporate_entity ADD COLUMN IF NOT EXISTS niu text;
-- ALTER TABLE corporate_entity ADD COLUMN IF NOT EXISTS address text;
-- UPDATE corporate_entity e SET
--   niu  = (SELECT number FROM entity_registration r WHERE r.entity_id = e.entity_id AND upper(r.kind) = 'NIU'  ORDER BY is_primary DESC LIMIT 1),
--   rccm = (SELECT number FROM entity_registration r WHERE r.entity_id = e.entity_id AND upper(r.kind) = 'RCCM' ORDER BY is_primary DESC LIMIT 1);
-- The CNPS rows stay in Registrations; re-enter the contract setting by hand if needed.
