-- ============================================================================
-- TENANT DB: 16412 Incoterms and weight units, two lists for every service.
--
-- Depends on: 0630 (dictionary_ref), 0660 (service_type_field), 16410.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Each version of each service's form carried its own copy of the Incoterms and
-- of the units of weight, read-only once live. Adding one meant a new version of
-- some thirteen forms, and nobody could find where. They are lists of Operating
-- Standards now, like the customs regimes, and every form reads them there.
--
-- INCOTERM      the eleven of the ICC (2020), in its order. `extra`: when to use
--               each, and `sea_only` for the four that are for sea and inland
--               waterway alone. Their names are the ICC's and stay.
-- WEIGHT_UNIT   the three in use, named as the forms name them. `extra.symbol` is
--               how one is written after a figure and `extra.kg` what one weighs:
--               costings, delivery notes and the website's tonnage convert by it.
--
-- An Incoterm a company had added to a form of its own is kept, named as it named
-- it. A unit it had added is not: a file never accepted one (the check below), and
-- nothing says what it weighs.
--
-- The unit of a file's weight is checked by the application against this list, so
-- the check that allowed only three goes, as the regimes' did (15910).
-- ============================================================================

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system, extra)
SELECT 'INCOTERM', v.code, v.name_fr, v.name_en, v.sort_order, true,
       jsonb_build_object('sea_only', v.sea_only, 'when_en', v.when_en, 'when_fr', v.when_fr)
  FROM (VALUES
    ('EXW', false, 10, 'À l''usine', 'Ex Works',
     'The seller makes the goods ready at its own premises. The buyer pays everything from there, loading and export clearance included.',
     'Le vendeur tient la marchandise prête dans ses locaux. L''acheteur paie tout à partir de là, chargement et dédouanement export compris.'),
    ('FCA', false, 20, 'Franco transporteur', 'Free Carrier',
     'The seller clears the goods for export and hands them to the buyer''s carrier at the named place. The buyer pays the main transport.',
     'Le vendeur dédouane à l''export et remet la marchandise au transporteur de l''acheteur au lieu convenu. L''acheteur paie le transport principal.'),
    ('FAS', true, 30, 'Franco le long du navire', 'Free Alongside Ship',
     'The seller clears the goods for export and places them alongside the ship. The buyer pays from there, loading included.',
     'Le vendeur dédouane à l''export et dépose la marchandise le long du navire. L''acheteur paie à partir de là, chargement compris.'),
    ('FOB', true, 40, 'Franco à bord', 'Free On Board',
     'The seller clears the goods for export and loads them on board the ship. The buyer pays the sea freight and what follows.',
     'Le vendeur dédouane à l''export et charge la marchandise à bord du navire. L''acheteur paie le fret maritime et la suite.'),
    ('CPT', false, 50, 'Port payé jusqu''à', 'Carriage Paid To',
     'The seller pays the transport to the named place. The risk is the buyer''s as soon as the first carrier has the goods.',
     'Le vendeur paie le transport jusqu''au lieu convenu. Le risque passe à l''acheteur dès la remise au premier transporteur.'),
    ('CIP', false, 60, 'Port payé, assurance comprise, jusqu''à', 'Carriage and Insurance Paid To',
     'As CPT, and the seller also insures the goods, with the widest cover.',
     'Comme CPT, et le vendeur assure aussi la marchandise, avec la couverture la plus large.'),
    ('CFR', true, 70, 'Coût et fret', 'Cost and Freight',
     'The seller pays the sea freight to the port of destination. The risk is the buyer''s once the goods are on board.',
     'Le vendeur paie le fret maritime jusqu''au port de destination. Le risque passe à l''acheteur une fois la marchandise à bord.'),
    ('CIF', true, 80, 'Coût, assurance et fret', 'Cost, Insurance and Freight',
     'As CFR, and the seller also insures the goods, with at least the minimum cover.',
     'Comme CFR, et le vendeur assure aussi la marchandise, au moins avec la couverture minimale.'),
    ('DAP', false, 90, 'Rendu au lieu de destination', 'Delivered at Place',
     'The seller brings the goods to the named place, ready to unload. The buyer unloads them, clears them for import and pays the duties.',
     'Le vendeur amène la marchandise au lieu convenu, prête à être déchargée. L''acheteur la décharge, la dédouane à l''import et paie les droits.'),
    ('DPU', false, 100, 'Rendu au lieu de destination déchargé', 'Delivered at Place Unloaded',
     'The seller brings the goods to the named place and unloads them. The buyer clears them for import and pays the duties.',
     'Le vendeur amène la marchandise au lieu convenu et la décharge. L''acheteur la dédouane à l''import et paie les droits.'),
    ('DDP', false, 110, 'Rendu droits acquittés', 'Delivered Duty Paid',
     'The seller pays everything up to the named place, import clearance and duties included. The buyer unloads.',
     'Le vendeur paie tout jusqu''au lieu convenu, dédouanement import et droits compris. L''acheteur décharge.')
  ) AS v(code, sea_only, sort_order, name_fr, name_en, when_en, when_fr)
ON CONFLICT (kind, code) DO NOTHING;

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order)
SELECT 'INCOTERM', own.code, own.name_fr, own.name_en, 200
  FROM (
    SELECT DISTINCT ON (upper(o.value ->> 'value'))
           upper(o.value ->> 'value') AS code,
           COALESCE(NULLIF(regexp_replace(COALESCE(o.value ->> 'label_fr', o.value ->> 'label_en', ''), '^\S+\s+[(—–-]+\s*(.*?)\)?$', '\1'), ''), o.value ->> 'value') AS name_fr,
           NULLIF(regexp_replace(COALESCE(o.value ->> 'label_en', ''), '^\S+\s+[(—–-]+\s*(.*?)\)?$', '\1'), '') AS name_en
      FROM service_type_field f
      JOIN service_type_field_set s ON s.service_type_field_set_id = f.service_type_field_set_id
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.options_json) = 'array' THEN f.options_json ELSE '[]'::jsonb END) AS o(value)
     WHERE f.facet_role = 'INCOTERM' AND f.data_type = 'SELECT'
       AND jsonb_typeof(o.value) = 'object' AND NULLIF(btrim(o.value ->> 'value'), '') IS NOT NULL
       AND upper(o.value ->> 'value') NOT IN ('TBD', 'N/A')
     ORDER BY upper(o.value ->> 'value'), s.is_active DESC, s.version DESC
  ) own
ON CONFLICT (kind, code) DO NOTHING;

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system, extra) VALUES
 ('WEIGHT_UNIT', 'KG',  'kg',         'kg',         10, true, '{"kg": 1, "symbol": "kg"}'),
 ('WEIGHT_UNIT', 'TON', 'tonne',      'tonne',      20, true, '{"kg": 1000, "symbol": "t"}'),
 ('WEIGHT_UNIT', 'LB',  'livre (lb)', 'pound (lb)', 30, true, '{"kg": 0.45359237, "symbol": "lb"}')
ON CONFLICT (kind, code) DO NOTHING;

ALTER TABLE dossier DROP CONSTRAINT IF EXISTS chk_dossier_weight_unit;

-- VERIFY
--   SELECT kind, code, name_en, extra FROM dictionary_ref WHERE kind IN ('INCOTERM', 'WEIGHT_UNIT') ORDER BY kind, sort_order;
--
-- DOWN
-- ALTER TABLE dossier ADD CONSTRAINT chk_dossier_weight_unit
--   CHECK (weight_unit IS NULL OR weight_unit IN ('KG','TON','LB')) NOT VALID;
-- DELETE FROM dictionary_ref WHERE kind IN ('INCOTERM', 'WEIGHT_UNIT');
