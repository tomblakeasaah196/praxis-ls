-- ============================================================================
-- TENANT DB 15866: a client reads every fact of the service forms we ship, but
-- for who carries for us.
--
-- ── WHY (BIL-14; the owner, 26 and 27/12/2026) ──────────────────────────────
-- The papers a client is given say which shipment they belong to, whatever the
-- service. "Client Sees", on each field of a service's form, decides which facts
-- they show, and the client portal with them. Our own forms (9092) came with
-- most of a service's own facts switched off: marks and numbers, the truck, the
-- dates of a warehouse, the customs office. So the papers of a warehouse, a haul
-- or a mandate said almost nothing. The owner wants every filled fact on them.
-- The switch stays: a company that wants one off its papers turns it off under
-- Service Types.
--
-- ── WHAT THIS CHANGES ───────────────────────────────────────────────────────
-- "Client Sees" on the 36 fields named below, on every version of a form (a file
-- keeps the version it was opened with):
--
--   33 are switched on. None is a cost, a margin, a supplier's price or a note
--      of ours. The Free Time a shipping line agreed with us (15871) is not
--      among them, and stays closed.
--    3 are switched off: the hauliers who work for us. A client who reads the
--      name can go to them directly. Some forms had them on, though no paper
--      showed them; with the new papers they would start to print. A company
--      that wants them said turns the switch on for that field.
--
-- and only where
--
--   1. the field is ours, by its key and `is_system`. One a company added to a
--      form is its own, and stays as it is;
--   2. nobody has ever moved that switch on that service. The app writes the
--      whole field before and after every change in the audit trail, since the
--      day these forms exist, so a switch a person turned is known, whichever
--      way and on whichever version, and is left where they put it. That line
--      is the only sign of a person: a field closed here and open on a newer
--      company's form may just be older. The transit declaration is: the forms
--      of the first day (12/08/2026) had it closed, and 9092 opened it ten days
--      later for the workspaces created from then on.
--
-- On which papers a few of them stand (the driver, the agreed terms, the value
-- declared) is settled with the papers: SOME_PAPERS in shipment_details.paper.js.
-- No paper already issued changes: it keeps the facts it was issued with. The
-- public tracking page does not read these fields at all.
--
-- ── WHAT IT KEEPS, FOR THE WAY BACK ─────────────────────────────────────────
-- One line in the audit trail for each field switched, written as the app writes
-- a change of a field, with no person and metadata.migration = '15866'.
--
-- 9092 says the same from now on, for a new workspace. TEST decides nothing: it
-- takes LIVE's forms (15753). Rerunnable: a second run finds nothing to switch,
-- and never touches again a field that a person has switched since.
-- ============================================================================

DO $$
DECLARE
  v_n integer;
BEGIN
  -- Live migrates first. What a person chose is in LIVE's trail, not in TEST's.
  IF current_schema() = 'sandbox' AND to_regprocedure('live.copy_live_service_types()') IS NOT NULL THEN
    PERFORM live.copy_live_service_types();
    RETURN;
  END IF;

  WITH ours(key, client_reads) AS (VALUES
    -- any journey
    ('voyage_no', true), ('commodity_desc', true), ('marks_numbers', true), ('chargeable_weight', true),
    ('border_post', true), ('truck_plate', true), ('escort_required', true), ('transit_declaration', true),
    -- a haul
    ('trailer_plate', true), ('driver_name', true), ('driver_phone', true),
    -- storage
    ('storage_area', true), ('storage_basis', true), ('free_storage_days', true), ('handling_included', true), ('temperature_control', true),
    -- a mandate
    ('principal_contact', true), ('contact_email', true), ('contact_phone', true), ('territory_covered', true),
    ('retainer_basis', true), ('notice_period_days', true), ('renewal_terms', true),
    -- customs
    ('customs_office', true), ('declared_value', true), ('declared_currency', true), ('clearance_date', true), ('hs_code', true),
    -- an oversized cargo
    ('heaviest_piece_kg', true), ('max_dimensions', true), ('lifting_equipment', true), ('route_survey_required', true), ('special_permits', true),
    -- who carries for us
    ('transporter', false), ('pickup_transporter', false), ('delivery_transporter', false)
  ), moved_by_a_person AS (
    SELECT DISTINCT v.service_type_id, l.after_json ->> 'key' AS key
      FROM immutable_ledger l
      JOIN service_type_field_set v ON l.entity_ref = 'service_type_field_set:' || v.service_type_field_set_id
     WHERE l.action = 'service_type_field.updated'
       AND l.before_json ->> 'is_client_visible' IS DISTINCT FROM l.after_json ->> 'is_client_visible'
       AND l.metadata ->> 'migration' IS DISTINCT FROM '15866'
  ), switched AS (
    UPDATE service_type_field f
       SET is_client_visible = o.client_reads
      FROM service_type_field_set v, ours o
     WHERE v.service_type_field_set_id = f.service_type_field_set_id
       AND o.key = f.key
       AND f.is_system AND f.is_active AND f.is_client_visible <> o.client_reads
       AND NOT EXISTS (SELECT 1 FROM moved_by_a_person m WHERE m.service_type_id = v.service_type_id AND m.key = f.key)
    RETURNING f.*
  )
  INSERT INTO immutable_ledger (action, module_key, entity_ref, before_json, after_json, metadata)
  SELECT 'service_type_field.updated', 'MOD-79', 'service_type_field_set:' || s.service_type_field_set_id,
         to_jsonb(s) || jsonb_build_object('is_client_visible', NOT s.is_client_visible), to_jsonb(s),
         '{"migration": "15866", "automatic": true, "reason": "every fact of our own forms is open to clients, but for who carries for us"}'::jsonb
    FROM switched s
   ORDER BY s.service_type_field_set_id, s.group_seq, s.seq, s.key;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE '[15866] "Client Sees" set on % field(s) of the service forms', v_n;
END $$;

-- ============================================================================
-- VERIFY (as the tenant role): what was switched, service by service
--   SELECT s.name_en, v.version, l.after_json ->> 'label_en' AS field, l.after_json ->> 'is_client_visible' AS client_sees
--     FROM immutable_ledger l
--     JOIN service_type_field_set v ON l.entity_ref = 'service_type_field_set:' || v.service_type_field_set_id
--     JOIN service_type s USING (service_type_id)
--    WHERE l.metadata ->> 'migration' = '15866' ORDER BY 1, 2, l.ledger_id;
--
-- DOWN
-- -- On LIVE; TEST follows. Puts back what this switched and no other, except a
-- -- field that a person has switched since: that is their choice now. Each one
-- -- put back is written down too, so the way forward can be taken again.
-- WITH ours AS (
--   SELECT DISTINCT ON (l.after_json ->> 'service_type_field_id')
--          (l.after_json ->> 'service_type_field_id')::uuid AS id, l.ledger_id AS last_line,
--          (l.before_json ->> 'is_client_visible')::boolean AS was
--     FROM immutable_ledger l
--    WHERE l.action = 'service_type_field.updated' AND l.metadata ->> 'migration' = '15866' AND l.metadata ->> 'undone' IS NULL
--    ORDER BY l.after_json ->> 'service_type_field_id', l.ledger_id DESC
-- ), back AS (
--   UPDATE service_type_field f SET is_client_visible = o.was
--     FROM ours o
--    WHERE o.id = f.service_type_field_id AND f.is_client_visible <> o.was
--      AND NOT EXISTS (
--        SELECT 1 FROM immutable_ledger l
--         WHERE l.ledger_id > o.last_line AND l.action = 'service_type_field.updated'
--           AND (l.after_json ->> 'service_type_field_id')::uuid = o.id
--           AND l.before_json ->> 'is_client_visible' IS DISTINCT FROM l.after_json ->> 'is_client_visible')
--   RETURNING f.*
-- )
-- INSERT INTO immutable_ledger (action, module_key, entity_ref, before_json, after_json, metadata)
-- SELECT 'service_type_field.updated', 'MOD-79', 'service_type_field_set:' || b.service_type_field_set_id,
--        to_jsonb(b) || jsonb_build_object('is_client_visible', NOT b.is_client_visible), to_jsonb(b),
--        '{"migration": "15866", "automatic": true, "undone": true}'::jsonb
--   FROM back b;
-- ============================================================================
