-- ============================================================================
-- TENANT DB: 15937 every form with a place of departure asks the place of
-- collection (OPS-4).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0660   service_type_field, dossier.place_receipt
-- 0678   the same question on the door-to-door forms
-- 15867  the short form of a service nobody gave one
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A client buying EXW says where the goods are collected. The request keeps it
-- and the file opened from the request kept it too, in dossier.place_receipt,
-- but only the door-to-door, inland and rail forms had a question for it. On a
-- sea or air import the file held the place and no screen showed it, so it read
-- as lost (owner and CEO, 26/12/2026).
--
-- ── WHAT ───────────────────────────────────────────────────────────────────
-- One optional question, just before the place of departure, on every form that
-- asks the departure and has none for the collection. On every version of the
-- form, as 15871: a file keeps the version it was opened with, and a file
-- already open then shows the place it holds.
--
-- A company that asks it under a name of its own, or that retired it, keeps
-- what it chose. Seed 9092 does the same for a new company.
--
-- A service created later takes its few facts from give_short_service_form
-- (15867), whose lists do not name the question: they do now, for the sea, the
-- air and the rail. 15867 has run already, so its function is replaced here.
--
-- Running it again adds nothing.
--
-- DOWN
-- The places stay in dossier.place_receipt whatever happens to the question.
-- DELETE FROM service_type_field WHERE is_system AND key = 'place_receipt' AND NOT is_required
--    AND help_text_en LIKE 'Where the goods are collected before the departure.%';
--
-- For the function, run the one of 15867 again.
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows:
-- SELECT a.service_type_field_set_id FROM service_type_field a
--  WHERE a.column_name = 'pol' AND a.is_active AND NOT EXISTS (
--    SELECT 1 FROM service_type_field x WHERE x.service_type_field_set_id = a.service_type_field_set_id
--       AND (x.key = 'place_receipt' OR x.column_name = 'place_receipt'));
-- ============================================================================

INSERT INTO service_type_field (
  service_type_field_set_id, group_code, group_label_fr, group_label_en, group_seq,
  seq, key, label_fr, label_en, help_text_fr, help_text_en,
  data_type, is_required, is_client_visible, is_system, facet_role, column_name, width)
SELECT
  a.service_type_field_set_id, a.group_code, a.group_label_fr, a.group_label_en, a.group_seq,
  a.seq - 5, 'place_receipt', 'Lieu d''enlèvement', 'Place of Collection',
  'Où la marchandise est enlevée avant le départ. Laissez vide si elle est apportée au lieu de départ.',
  'Where the goods are collected before the departure. Leave blank if they are brought to the place of departure.',
  'GEO_PLACE', false, true, true, 'COLLECTION', 'place_receipt', 'HALF'
  FROM service_type_field a
 WHERE a.column_name = 'pol' AND a.is_active
   AND NOT EXISTS (
         SELECT 1 FROM service_type_field x
          WHERE x.service_type_field_set_id = a.service_type_field_set_id
            AND (x.key = 'place_receipt' OR x.column_name = 'place_receipt'))
ON CONFLICT (service_type_field_set_id, key) DO NOTHING;

DO $$
DECLARE
  v_was text := pg_get_functiondef('give_short_service_form(uuid)'::regprocedure);
  v_now text := v_was;
BEGIN
  v_now := replace(v_now, 'voyage_no pol pod', 'voyage_no place_receipt pol pod');
  v_now := replace(v_now, 'flight_no origin_airport', 'flight_no place_receipt origin_airport');
  v_now := replace(v_now, 'wagon_nos pol pod', 'wagon_nos place_receipt pol pod');
  IF v_now NOT LIKE '%voyage_no place_receipt pol%' OR v_now NOT LIKE '%flight_no place_receipt origin_airport%'
     OR v_now NOT LIKE '%wagon_nos place_receipt pol%' THEN
    RAISE EXCEPTION '[15937] give_short_service_form is not the function of 15867';
  END IF;
  IF v_now <> v_was THEN
    EXECUTE v_now;
  END IF;
END $$;
