-- ============================================================================
-- TENANT DB: 15910 One library of customs regimes for every service (FIL-01).
--
-- Depends on: 0310 (transit_order), 0630 (dictionary_ref), 0660 (service_type_field).
--
-- WHY. Five regimes were written in seven places, this table's own check among
-- them. One a company added to the form of a service reached the transit order as
-- "another regime" typed by hand, and IM9 was in none of them.
--
-- They are rows of dictionary_ref now, kind CUSTOMS_REGIME: the five in use, as
-- they are named on the file, whatever a company added to a form of its own, then
-- IM9, which Asycuda calls the other import procedures.
--
-- The regime of an order is checked by the application against that list, so the
-- check that allowed only the first five goes.
-- ============================================================================

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system) VALUES
 ('CUSTOMS_REGIME', 'IM4', 'Mise à la consommation',     'Home Use',          10, true),
 ('CUSTOMS_REGIME', 'IM7', 'Entrepôt douanier',          'Customs Warehouse', 20, true),
 ('CUSTOMS_REGIME', 'IM8', 'Transit',                    'Transit',           30, true),
 ('CUSTOMS_REGIME', 'EX1', 'Exportation définitive',     'Permanent Export',  50, true),
 ('CUSTOMS_REGIME', 'EX2', 'Exportation temporaire',     'Temporary Export',  60, true)
ON CONFLICT (kind, code) DO NOTHING;

-- What companies added to their own forms, named as they named it: "IM5 (Admission
-- temporaire)" is code IM5, name Admission temporaire. The newest form speaks last.
INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order)
SELECT 'CUSTOMS_REGIME', own.code, own.name_fr, own.name_en, 100
  FROM (
    SELECT DISTINCT ON (upper(o.value ->> 'value'))
           o.value ->> 'value' AS code,
           COALESCE(NULLIF(regexp_replace(COALESCE(o.value ->> 'label_fr', o.value ->> 'label_en', ''), '^\S+\s+[(—–-]+\s*(.*?)\)?$', '\1'), ''), o.value ->> 'value') AS name_fr,
           NULLIF(regexp_replace(COALESCE(o.value ->> 'label_en', ''), '^\S+\s+[(—–-]+\s*(.*?)\)?$', '\1'), '') AS name_en
      FROM service_type_field f
      JOIN service_type_field_set s ON s.service_type_field_set_id = f.service_type_field_set_id
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.options_json) = 'array' THEN f.options_json ELSE '[]'::jsonb END) AS o(value)
     WHERE f.facet_role = 'CUSTOMS_REGIME' AND f.data_type = 'SELECT'
       AND jsonb_typeof(o.value) = 'object' AND NULLIF(btrim(o.value ->> 'value'), '') IS NOT NULL
     ORDER BY upper(o.value ->> 'value'), s.is_active DESC, s.version DESC
  ) own
ON CONFLICT (kind, code) DO NOTHING;

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system) VALUES
 ('CUSTOMS_REGIME', 'IM9', 'Autres régimes d''importation', 'Other Import Procedures', 40, true)
ON CONFLICT (kind, code) DO NOTHING;

ALTER TABLE transit_order DROP CONSTRAINT IF EXISTS transit_order_customs_regime_check;

-- DOWN
-- ALTER TABLE transit_order ADD CONSTRAINT transit_order_customs_regime_check
--   CHECK (customs_regime IN ('IM4','IM7','IM8','EX1','EX2')) NOT VALID;
-- DELETE FROM dictionary_ref WHERE kind = 'CUSTOMS_REGIME';
