-- ============================================================================
-- TENANT DB: 16210 Fourteen customs regimes, each with its two codes.
--
-- Depends on: 0630 (dictionary_ref), 15910 (the library), 15950 (what a
-- signature covers).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The library held six regimes, so a temporary admission or a re-export had to
-- be typed by hand. And it held only the SYDONIA++ code (IM4), while Cameroon
-- has moved to CAMCIS, which files the same regime under a declaration model
-- (IMP). Both are kept for now, the CAMCIS one first (owner, 29/12/2026).
--
-- ── WHAT EACH ROW SAYS ──────────────────────────────────────────────────────
-- `code` stays the SYDONIA++ one: files and transit orders already hold it, and
-- it is the finer of the two (EX1 and EX8 are both EXD). `extra` takes the rest:
--
--   camcis      the CAMCIS declaration model
--   direction   IMPORT or EXPORT. It was read from the first two letters of the
--               code, which say nothing of LO1, LO4, ZE9 and ZI9.
--   when_en, when_fr   when to use it, shown in every picker
--
-- The models and the old codes they replace are the CAMCIS equivalence table;
-- the time limits are the 2022 CEMAC Customs Code (art. 220 to 249). IM9 was
-- named "Other Import Procedures" and is the direct clearance (END).
--
-- A company's own words are kept: a name it changed, a regime it added itself
-- (which only gains what it did not say), anything it switched off.
--
-- ── THE ORDERS ALREADY SIGNED ───────────────────────────────────────────────
-- Since 15950 a signature on a transit order covers the regimes it printed, and
-- it printed the whole library. One more row, and every order signed since then
-- reads "changed after it was signed" on its check page. So the list each was
-- signed with is written on the order first (`regimes_as_signed`), and its check
-- reads that one. From here on an order prints, and its signature covers, the
-- regime asked for and no other.
--
-- Rerunnable: the second run freezes no order again and changes no row a person
-- has touched.
-- ============================================================================

ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS regimes_as_signed jsonb;

COMMENT ON COLUMN transit_order.regimes_as_signed IS
  'The customs regimes an order signed before 16210 was signed with, as printed then ([{code, label: {fr, en}}]). Its signature covers all of them. Null on every other order, and emptied when the order is corrected and signed again.';

WITH held AS (
  -- A signature in force, a request somebody can still sign, a copy printed to be signed by hand.
  SELECT entity_ref FROM document_signature
   WHERE doc_type = 'TRANSIT_ORDER' AND revoked_at IS NULL
     AND content_payload #> '{printed,own}' ? 'regimes' AND NOT content_payload #> '{printed,own}' ? 'regime_code'
  UNION
  SELECT entity_ref FROM signature_request
   WHERE doc_type = 'TRANSIT_ORDER'
     AND content_payload #> '{printed,own}' ? 'regimes' AND NOT content_payload #> '{printed,own}' ? 'regime_code'
  UNION
  SELECT entity_ref FROM signature_print_job
   WHERE doc_type = 'TRANSIT_ORDER'
     AND content_payload #> '{printed,own}' ? 'regimes' AND NOT content_payload #> '{printed,own}' ? 'regime_code'
)
UPDATE transit_order t
   SET regimes_as_signed = printed.list
       || CASE WHEN t.customs_regime IS NULL OR printed.list @> jsonb_build_array(jsonb_build_object('code', t.customs_regime::text))
               THEN '[]'::jsonb
               ELSE jsonb_build_array(jsonb_build_object('code', t.customs_regime::text, 'label', NULL)) END
  FROM transit_order o
 CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'code', r.code::text,
             'label', jsonb_build_object('fr', COALESCE(NULLIF(r.name_fr, ''), r.name_en), 'en', COALESCE(NULLIF(r.name_en, ''), r.name_fr)))
             ORDER BY r.sort_order, r.code), '[]'::jsonb) AS list
      FROM dictionary_ref r
     WHERE r.kind = 'CUSTOMS_REGIME' AND (r.is_active OR r.code::text = o.customs_regime::text)
  ) printed
 WHERE o.transit_order_id = t.transit_order_id
   AND t.regimes_as_signed IS NULL
   AND EXISTS (SELECT 1 FROM held WHERE held.entity_ref = 'transit_order:' || t.transit_order_id);

-- Three names of ours, where nobody has changed them.
UPDATE dictionary_ref SET name_fr = 'Enlèvement direct', name_en = 'Direct Clearance'
 WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM9' AND is_system
   AND name_fr = 'Autres régimes d''importation' AND name_en = 'Other Import Procedures';
UPDATE dictionary_ref SET name_fr = 'Entrepôt de douane'
 WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM7' AND is_system
   AND name_fr = 'Entrepôt douanier';
UPDATE dictionary_ref SET name_fr = 'Transit douanier', name_en = 'Customs Transit'
 WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM8' AND is_system
   AND name_fr = 'Transit' AND name_en = 'Transit';

INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system, extra)
SELECT 'CUSTOMS_REGIME', v.code, v.name_fr, v.name_en, v.sort_order, true,
       jsonb_build_object('camcis', v.camcis, 'direction', v.direction, 'when_en', v.when_en, 'when_fr', v.when_fr)
  FROM (VALUES
    ('IM4', 'IMP', 'IMPORT', 10, 'Mise à la consommation', 'Home Use',
     'The goods stay in the country, and the duties and taxes are paid.',
     'La marchandise reste dans le pays, et les droits et taxes sont payés.'),
    ('IM5', 'ADT', 'IMPORT', 12, 'Admission temporaire', 'Temporary Admission',
     'The goods come in for a set use, works equipment for example, then leave again. In CEMAC, normally within 1 year and under a bond.',
     'La marchandise entre pour un usage précis, du matériel de chantier par exemple, puis repart. En zone CEMAC, normalement dans un délai d''un an et sous caution.'),
    ('IM6', 'RIM', 'IMPORT', 14, 'Réimportation', 'Re-importation',
     'Goods sent out earlier come back, repaired, processed or as they left.',
     'Une marchandise sortie auparavant revient, réparée, transformée ou en l''état.'),
    ('IM7', 'EDD', 'IMPORT', 16, 'Entrepôt de douane', 'Customs Warehouse',
     'The goods are stored with duties suspended until they are sold or sent on. In CEMAC, up to 3 years in a public warehouse and 2 in a private one.',
     'La marchandise est stockée en suspension de droits jusqu''à sa vente ou sa réexpédition. En zone CEMAC, jusqu''à 3 ans en entrepôt public et 2 ans en entrepôt privé.'),
    ('IM8', 'TRD', 'IMPORT', 18, 'Transit douanier', 'Customs Transit',
     'The goods travel under a bond to another customs office or another country, where the duties are settled.',
     'La marchandise circule sous caution vers un autre bureau de douane ou un autre pays, où les droits sont réglés.'),
    ('IM9', 'END', 'IMPORT', 20, 'Enlèvement direct', 'Direct Clearance',
     'The goods are released before the full declaration, against a guarantee. The full declaration follows.',
     'La marchandise est enlevée avant la déclaration complète, contre une garantie. La déclaration complète suit.'),
    ('LO4', 'LOI', 'IMPORT', 22, 'Liquidation d''office à l''importation', 'Ex-officio Import Clearance',
     'Customs works out the duties of an import itself. Check with your declarant before you choose it.',
     'La douane établit elle-même les droits d''une importation. Vérifiez avec votre déclarant avant de le choisir.'),
    ('ZI9', 'ZFI', 'IMPORT', 24, 'Zone franche à l''importation', 'Free Zone Import',
     'The goods enter a free zone, where they count as outside the customs territory.',
     'La marchandise entre dans une zone franche, où elle est considérée comme hors du territoire douanier.'),
    ('EX1', 'EXD', 'EXPORT', 50, 'Exportation définitive', 'Permanent Export',
     'The goods leave the country for good.',
     'La marchandise quitte définitivement le pays.'),
    ('EX8', 'EXD', 'EXPORT', 52, 'Exportation en zone CEMAC', 'Export Within CEMAC',
     'Goods of the country go to another CEMAC country.',
     'Une marchandise du pays part vers un autre pays de la CEMAC.'),
    ('EX2', 'EXT', 'EXPORT', 54, 'Exportation temporaire', 'Temporary Export',
     'The goods leave and will come back, repaired, processed or as they left.',
     'La marchandise sort et reviendra, réparée, transformée ou en l''état.'),
    ('EX3', 'REX', 'EXPORT', 56, 'Réexportation', 'Re-exportation',
     'Foreign goods leave the country after a temporary admission, a customs warehouse or a transit.',
     'Une marchandise étrangère quitte le pays après une admission temporaire, un entrepôt de douane ou un transit.'),
    ('LO1', 'LOE', 'EXPORT', 58, 'Liquidation d''office à l''exportation', 'Ex-officio Export Clearance',
     'Customs works out the duties of an export itself. Check with your declarant before you choose it.',
     'La douane établit elle-même les droits d''une exportation. Vérifiez avec votre déclarant avant de le choisir.'),
    ('ZE9', 'ZFE', 'EXPORT', 60, 'Zone franche à l''exportation', 'Free Zone Export',
     'The goods leave a free zone for another country.',
     'La marchandise quitte une zone franche vers un autre pays.')
  ) AS v(code, camcis, direction, sort_order, name_fr, name_en, when_en, when_fr)
ON CONFLICT (kind, code) DO UPDATE
   -- What the row already says wins, here and below: only the gaps are filled.
   SET extra      = EXCLUDED.extra || dictionary_ref.extra,
       name_fr    = CASE WHEN dictionary_ref.name_fr = dictionary_ref.code::text THEN EXCLUDED.name_fr ELSE dictionary_ref.name_fr END,
       name_en    = COALESCE(NULLIF(dictionary_ref.name_en, ''), CASE WHEN dictionary_ref.name_fr IN (dictionary_ref.code::text, EXCLUDED.name_fr) THEN EXCLUDED.name_en END),
       sort_order = EXCLUDED.sort_order;

-- VERIFY
--   SELECT code, extra ->> 'camcis' AS camcis, extra ->> 'direction' AS direction, name_en
--     FROM dictionary_ref WHERE kind = 'CUSTOMS_REGIME' ORDER BY sort_order;
--   SELECT count(*) FROM transit_order WHERE regimes_as_signed IS NOT NULL;
--
-- DOWN
-- An order or a file that holds one of the eight new regimes keeps its code. The
-- column goes last: without it the orders signed before 16210 read as changed.
-- DELETE FROM dictionary_ref WHERE kind = 'CUSTOMS_REGIME' AND is_system AND code IN ('IM5','IM6','EX3','EX8','LO1','LO4','ZE9','ZI9');
-- UPDATE dictionary_ref SET extra = extra - 'camcis' - 'direction' - 'when_en' - 'when_fr' WHERE kind = 'CUSTOMS_REGIME';
-- UPDATE dictionary_ref SET name_fr = 'Autres régimes d''importation', name_en = 'Other Import Procedures' WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM9' AND name_en = 'Direct Clearance';
-- UPDATE dictionary_ref SET name_fr = 'Entrepôt douanier' WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM7' AND name_fr = 'Entrepôt de douane';
-- UPDATE dictionary_ref SET name_fr = 'Transit', name_en = 'Transit' WHERE kind = 'CUSTOMS_REGIME' AND code = 'IM8' AND name_en = 'Customs Transit';
-- UPDATE dictionary_ref SET sort_order = v.n FROM (VALUES ('IM4', 10), ('IM7', 20), ('IM8', 30), ('IM9', 40), ('EX1', 50), ('EX2', 60)) AS v(code, n) WHERE kind = 'CUSTOMS_REGIME' AND dictionary_ref.code = v.code;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS regimes_as_signed;
