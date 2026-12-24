-- ============================================================================
-- TENANT DB 15756: the words of the file forms we ship.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The forms seeded by 9092 were written before the house rules for words were:
-- English labels in sentence case beside Title Case ones ("Gross weight" next to
-- "Flight No"), a long dash in every incoterm and regime ("EXW — Ex Works"), an
-- incoterm named differently from the ICC's list every other screen reads
-- (packages/shared incoterms), and the sign "№", which most of the fonts a
-- document is printed in do not carry. An operations file shows all of it.
--
-- ── WHAT THIS CHANGES ───────────────────────────────────────────────────────
--   1. English field, group and option names: Title Case. French is untouched.
--   2. "№ de vol" becomes "N° de vol".
--   3. A code and its name: "EXW (Ex Works)", as on a request and a quotation.
--   4. The names of the shipped forms lose their dash.
--   5. "Railway operator" offers railways, as "Airline" offers airlines (0667).
--
-- Only text that is still exactly ours moves: a name a company wrote itself is
-- not in these lists. Every version of a form is covered, because an open file
-- keeps the version it was opened with. Keys and answers are not touched.
--
-- 9092 says the same from now on, for a new workspace. TEST follows LIVE (15753).
-- Rerunnable: a second run finds nothing left to rename.
-- ============================================================================

CREATE TEMP TABLE _form_words (said text PRIMARY KEY, now_says text NOT NULL) ON COMMIT DROP;
INSERT INTO _form_words (said, now_says) VALUES
  ('ATA (actual arrival)', 'ATA (Actual Arrival)'),
  ('ATA at port of entry', 'ATA at Port of Entry'),
  ('ATA at rail terminal (actual arrival)', 'ATA at Rail Terminal (Actual Arrival)'),
  ('ATA at railhead', 'ATA at Railhead'),
  ('ATA at railhead (actual arrival)', 'ATA at Railhead (Actual Arrival)'),
  ('Actual delivery', 'Actual Delivery'),
  ('Air transport', 'Air Transport'),
  ('Area / bay', 'Area / Bay'),
  ('Bill of Lading / transport doc', 'Bill of Lading / Transport Doc'),
  ('Bonded status', 'Bonded Status'),
  ('Border post', 'Border Post'),
  ('Border rail post / station', 'Border Rail Post / Station'),
  ('Chargeable weight', 'Chargeable Weight'),
  ('Charging basis', 'Charging Basis'),
  ('Clearance date', 'Clearance Date'),
  ('Collection date', 'Collection Date'),
  ('Commission on business', 'Commission on Business'),
  ('Customs & trade', 'Customs & Trade'),
  ('Customs office', 'Customs Office'),
  ('Customs regime', 'Customs Regime'),
  ('Declared value', 'Declared Value'),
  ('Destination airport', 'Destination Airport'),
  ('Destination border railhead', 'Destination Border Railhead'),
  ('Destination rail station / border', 'Destination Rail Station / Border'),
  ('Destination rail terminal / station', 'Destination Rail Terminal / Station'),
  ('Detailed description', 'Detailed Description'),
  ('Driver phone', 'Driver Phone'),
  ('ETA at port of entry', 'ETA at Port of Entry'),
  ('ETA at rail terminal', 'ETA at Rail Terminal'),
  ('ETA at railhead', 'ETA at Railhead'),
  ('Escort required', 'Escort Required'),
  ('Expected stock-out', 'Expected Stock-Out'),
  ('Final delivery', 'Final Delivery'),
  ('Final delivery haulier', 'Final Delivery Haulier'),
  ('Final delivery leg', 'Final Delivery Leg'),
  ('Final destination', 'Final Destination'),
  ('Flat monthly', 'Flat Monthly'),
  ('Free days', 'Free Days'),
  ('Gross weight', 'Gross Weight'),
  ('HS code', 'HS Code'),
  ('Handling included', 'Handling Included'),
  ('Heaviest piece (kg)', 'Heaviest Piece (kg)'),
  ('Lifting equipment', 'Lifting Equipment'),
  ('Main rail transport', 'Main Rail Transport'),
  ('Mandate end', 'Mandate End'),
  ('Mandate start', 'Mandate Start'),
  ('Marks & numbers', 'Marks & Numbers'),
  ('Max dimensions (L×W×H)', 'Max Dimensions (L×W×H)'),
  ('Monthly retainer', 'Monthly Retainer'),
  ('Nature of cargo', 'Nature of Cargo'),
  ('Non-bonded', 'Non-Bonded'),
  ('Notice period (days)', 'Notice Period (Days)'),
  ('Number of pieces', 'Number of Pieces'),
  ('Origin airport', 'Origin Airport'),
  ('Origin rail station', 'Origin Rail Station'),
  ('Origin rail terminal / station', 'Origin Rail Terminal / Station'),
  ('Out-of-gauge cargo', 'Out-of-Gauge Cargo'),
  ('Package count', 'Package Count'),
  ('Packages / pallets', 'Packages / Pallets'),
  ('Per CBM / day', 'Per CBM / Day'),
  ('Per assignment', 'Per Assignment'),
  ('Per container / day', 'Per Container / Day'),
  ('Per m² / day', 'Per m² / Day'),
  ('Per pallet / day', 'Per Pallet / Day'),
  ('Per tonne / day', 'Per Tonne / Day'),
  ('Pickup haulier', 'Pickup Haulier'),
  ('Place of collection', 'Place of Collection'),
  ('Place of delivery', 'Place of Delivery'),
  ('Place of final delivery', 'Place of Final Delivery'),
  ('Planned delivery', 'Planned Delivery'),
  ('Port of discharge (POD)', 'Port of Discharge (POD)'),
  ('Port of entry', 'Port of Entry'),
  ('Port of loading (POL)', 'Port of Loading (POL)'),
  ('Pre-carriage (pickup)', 'Pre-Carriage (Pickup)'),
  ('Principal contact', 'Principal Contact'),
  ('Private siding / industrial spur', 'Private Siding / Industrial Spur'),
  ('Rail leg', 'Rail Leg'),
  ('Rail transport', 'Rail Transport'),
  ('Railway operator', 'Railway Operator'),
  ('Remuneration basis', 'Remuneration Basis'),
  ('Renewal terms', 'Renewal Terms'),
  ('Road haulier (final leg)', 'Road Haulier (Final Leg)'),
  ('Road leg', 'Road Leg'),
  ('Road transport', 'Road Transport'),
  ('Route survey required', 'Route Survey Required'),
  ('Scope of mandate', 'Scope of Mandate'),
  ('Sea leg', 'Sea Leg'),
  ('Sea transport', 'Sea Transport'),
  ('Shipping line', 'Shipping Line'),
  ('Special permits', 'Special Permits'),
  ('Stock-in date', 'Stock-In Date'),
  ('Stored goods', 'Stored Goods'),
  ('Temperature controlled', 'Temperature Controlled'),
  ('Territory covered', 'Territory Covered'),
  ('Total gross weight', 'Total Gross Weight'),
  ('Trailer plate', 'Trailer Plate'),
  ('Train / convoy No', 'Train / Convoy No'),
  ('Transit & customs', 'Transit & Customs'),
  ('Transit declaration', 'Transit Declaration'),
  ('Transport document (BL/AWB)', 'Transport Document (BL/AWB)'),
  ('Truck plate', 'Truck Plate'),
  ('Vessel / conveyance', 'Vessel / Conveyance'),
  ('Wagon / rake No(s)', 'Wagon / Rake No(s)');

UPDATE service_type_field f SET label_en = w.now_says FROM _form_words w WHERE f.label_en = w.said;
UPDATE service_type_field f SET group_label_en = w.now_says FROM _form_words w WHERE f.group_label_en = w.said;

UPDATE service_type_field f SET label_fr = w.now_says
  FROM (VALUES
  ('№ de déclaration', 'N° de déclaration'),
  ('№ de vol', 'N° de vol'),
  ('№ de lettre de voiture', 'N° de lettre de voiture'),
  ('№ de train / convoi', 'N° de train / convoi'),
  ('№ de wagon(s) / rame', 'N° de wagon(s) / rame'),
  ('Voyage №', 'N° de voyage')
) AS w(said, now_says)
 WHERE f.label_fr = w.said;

-- The choices of a list, in both languages.
CREATE TEMP TABLE _form_codes (said text PRIMARY KEY, now_says text NOT NULL) ON COMMIT DROP;
INSERT INTO _form_codes (said, now_says) VALUES
  ('EXW — Ex Works', 'EXW (Ex Works)'),
  ('EXW — À l''usine', 'EXW (À l''usine)'),
  ('FCA — Free Carrier', 'FCA (Free Carrier)'),
  ('FCA — Franco transporteur', 'FCA (Franco transporteur)'),
  ('FAS — Free Alongside Ship', 'FAS (Free Alongside Ship)'),
  ('FAS — Franco le long du navire', 'FAS (Franco le long du navire)'),
  ('FOB — Free On Board', 'FOB (Free On Board)'),
  ('FOB — Franco à bord', 'FOB (Franco à bord)'),
  ('CFR — Cost and Freight', 'CFR (Cost and Freight)'),
  ('CFR — Coût et fret', 'CFR (Coût et fret)'),
  ('CIF — Cost, Insurance and Freight', 'CIF (Cost, Insurance and Freight)'),
  ('CIF — Coût, assurance et fret', 'CIF (Coût, assurance et fret)'),
  ('CPT — Carriage Paid To', 'CPT (Carriage Paid To)'),
  ('CPT — Port payé jusqu''à', 'CPT (Port payé jusqu''à)'),
  ('CIP — Carriage and Insurance Paid To', 'CIP (Carriage and Insurance Paid To)'),
  ('CIP — Port payé, assurance comprise', 'CIP (Port payé, assurance comprise, jusqu''à)'),
  ('DAP — Delivered At Place', 'DAP (Delivered at Place)'),
  ('DAP — Rendu au lieu convenu', 'DAP (Rendu au lieu de destination)'),
  ('DPU — Delivered At Place Unloaded', 'DPU (Delivered at Place Unloaded)'),
  ('DPU — Rendu au lieu déchargé', 'DPU (Rendu au lieu de destination déchargé)'),
  ('DDP — Delivered Duty Paid', 'DDP (Delivered Duty Paid)'),
  ('DDP — Rendu droits acquittés', 'DDP (Rendu droits acquittés)'),
  ('IM4 — Home use', 'IM4 (Home Use)'),
  ('IM4 — Mise à la consommation', 'IM4 (Mise à la consommation)'),
  ('IM7 — Customs warehouse', 'IM7 (Customs Warehouse)'),
  ('IM7 — Entrepôt douanier', 'IM7 (Entrepôt douanier)'),
  ('IM8 — Transit', 'IM8 (Transit)'),
  ('EX1 — Permanent export', 'EX1 (Permanent Export)'),
  ('EX1 — Exportation définitive', 'EX1 (Exportation définitive)'),
  ('EX2 — Temporary export', 'EX2 (Temporary Export)'),
  ('EX2 — Exportation temporaire', 'EX2 (Exportation temporaire)');

WITH choices AS (
  SELECT f.service_type_field_id,
         jsonb_agg(
           CASE WHEN jsonb_typeof(o.choice) = 'object'
                THEN o.choice || jsonb_strip_nulls(jsonb_build_object(
                       'label_en', COALESCE(en.now_says, w.now_says), 'label_fr', fr.now_says))
                ELSE o.choice END
           ORDER BY o.at) AS options
    FROM service_type_field f
    CROSS JOIN LATERAL jsonb_array_elements(f.options_json) WITH ORDINALITY AS o(choice, at)
    LEFT JOIN _form_codes en ON en.said = o.choice ->> 'label_en'
    LEFT JOIN _form_codes fr ON fr.said = o.choice ->> 'label_fr'
    LEFT JOIN _form_words w  ON w.said  = o.choice ->> 'label_en'
   WHERE jsonb_typeof(f.options_json) = 'array'
   GROUP BY f.service_type_field_id
)
UPDATE service_type_field f SET options_json = c.options
  FROM choices c
 WHERE c.service_type_field_id = f.service_type_field_id AND f.options_json IS DISTINCT FROM c.options;

UPDATE service_type_field_set s
   SET name = CASE WHEN s.name = 'Détails standard — ' || st.name_fr THEN 'Détails standard : ' || st.name_fr
                   ELSE st.name_fr || ', v' || s.version END
  FROM service_type st
 WHERE st.service_type_id = s.service_type_id
   AND s.name IN ('Détails standard — ' || st.name_fr, st.name_fr || ' — v' || s.version);

UPDATE service_type_field SET ref_kind = 'RAIL'
 WHERE data_type = 'RATE_PROVIDER' AND key = 'rail_operator' AND ref_kind IS NULL;

-- DESTRUCTIVE: only this migration's own temporary word list.
DROP TABLE IF EXISTS _form_words;
-- DESTRUCTIVE: only this migration's own temporary word list.
DROP TABLE IF EXISTS _form_codes;

-- DOWN
-- Words only, nothing depends on them. To put them back, run the same updates
-- with the two columns of each list swapped, and:
--   UPDATE service_type_field SET ref_kind = NULL WHERE key = 'rail_operator' AND ref_kind = 'RAIL';
