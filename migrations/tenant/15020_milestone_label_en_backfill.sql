-- ============================================================================
-- TENANT — 15020 Every file's stages carry their English name.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310  milestone_template, milestone_template_stage, milestone_instance, dossier
-- 0650  milestone_instance.label_en
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Live QA of 08/12/2026 (OUT-3): the Control Tower, a client's 360, a service
-- type's recent files and Q-Tickets read a file's stage in English from
-- milestone_instance.label_en, and fall back to the French name when it is
-- blank. It was blank on every TEST sample file: the sandbox seed inserted its
-- chains with the French name only, after 0650's backfill had already run, so
-- the Help Center pictures still showed "Escorte douanière" and "Réservation".
--
-- A live file can be blank too, though more rarely: a chain instantiated from a
-- template stage that had no English name at the time, an ad-hoc stage added
-- without one, or a chain 0650 could not resolve. 0650 matched on the stage
-- CODE alone, and codes repeat across chains with different names (ARRIVAL is
-- "Port arrival", "Airport arrival" and "Destination arrival"), so this one
-- resolves more carefully:
--
--   1. the file's own chain: a stage with the same code in a template of the
--      file's service type, the active and newest version first;
--   2. failing that, a stage anywhere with the same code AND the same French
--      name, but only when every such stage agrees on one English name;
--   3. failing that, the TEST sample chains' own names (see pass 3).
--
-- Only blanks are filled; a name someone wrote is never touched. The rows it
-- filled are recorded so the DOWN puts back exactly those and nothing else.
-- A rerun fills only what is still blank, so applying it twice is harmless.

CREATE TABLE IF NOT EXISTS milestone_label_en_backfill_15020 (
  milestone_instance_id uuid PRIMARY KEY
);

WITH own_chain AS (
  SELECT DISTINCT ON (mi.milestone_instance_id)
         mi.milestone_instance_id, s.label_en
    FROM milestone_instance mi
    JOIN dossier d                   ON d.dossier_id = mi.dossier_id
    JOIN milestone_template t        ON t.service_type_id = d.service_type_id
    JOIN milestone_template_stage s  ON s.milestone_template_id = t.milestone_template_id
                                    AND s.code = mi.code
   WHERE mi.label_en IS NULL
     AND NULLIF(btrim(s.label_en), '') IS NOT NULL
   ORDER BY mi.milestone_instance_id, t.is_active DESC, t.version DESC
), filled AS (
  UPDATE milestone_instance mi
     SET label_en = own_chain.label_en
    FROM own_chain
   WHERE own_chain.milestone_instance_id = mi.milestone_instance_id
     AND mi.label_en IS NULL
  RETURNING mi.milestone_instance_id
)
INSERT INTO milestone_label_en_backfill_15020 (milestone_instance_id)
SELECT milestone_instance_id FROM filled
ON CONFLICT (milestone_instance_id) DO NOTHING;

WITH agreed AS (
  SELECT code, label_fr, min(label_en) AS label_en
    FROM milestone_template_stage
   WHERE NULLIF(btrim(label_en), '') IS NOT NULL
   GROUP BY code, label_fr
  HAVING count(DISTINCT label_en) = 1
), filled AS (
  UPDATE milestone_instance mi
     SET label_en = agreed.label_en
    FROM agreed
   WHERE mi.label_en IS NULL
     AND mi.code  = agreed.code
     AND mi.label = agreed.label_fr
  RETURNING mi.milestone_instance_id
)
INSERT INTO milestone_label_en_backfill_15020 (milestone_instance_id)
SELECT milestone_instance_id FROM filled
ON CONFLICT (milestone_instance_id) DO NOTHING;

-- 3. The TEST sample chains. On a tenant that already had the shipped chain
--    (0680) when the sandbox was seeded, the seed's own sample templates were
--    never inserted (it adds one only where a service type has none), so its
--    25 sample stages match no template stage and neither pass above finds
--    them. This is the seed's own list, matched on code AND French name, blanks
--    only. Keep it in step with scripts/tenant/seed-sandbox.sql (a test pins it).
WITH sample (code, label_fr, label_en) AS (
  VALUES
    ('BOOKING',   'Réservation',            'Booking'),
    ('DEPARTURE', 'Départ navire',          'Vessel departure'),
    ('DEPARTURE', 'Départ vol',             'Flight departure'),
    ('ARRIVAL',   'Arrivée port',           'Port arrival'),
    ('ARRIVAL',   'Arrivée aéroport',       'Airport arrival'),
    ('ARRIVAL',   'Arrivée destination',    'Destination arrival'),
    ('CUSTOMS',   'Dédouanement',           'Customs clearance'),
    ('DELIVERY',  'Livraison finale',       'Final delivery'),
    ('T1_LODGED', 'Déclaration T1 déposée', 'T1 declaration lodged'),
    ('ESCORT',    'Escorte douanière',      'Customs escort'),
    ('BORDER',    'Passage frontière',      'Border crossing'),
    ('DISCHARGE', 'Déchargement',           'Discharge')
), filled AS (
  UPDATE milestone_instance mi
     SET label_en = sample.label_en
    FROM sample
   WHERE mi.label_en IS NULL
     AND mi.code  = sample.code
     AND mi.label = sample.label_fr
  RETURNING mi.milestone_instance_id
)
INSERT INTO milestone_label_en_backfill_15020 (milestone_instance_id)
SELECT milestone_instance_id FROM filled
ON CONFLICT (milestone_instance_id) DO NOTHING;

-- DOWN
-- UPDATE milestone_instance mi
--    SET label_en = NULL
--   FROM milestone_label_en_backfill_15020 b
--  WHERE b.milestone_instance_id = mi.milestone_instance_id;
-- DROP TABLE IF EXISTS milestone_label_en_backfill_15020;
