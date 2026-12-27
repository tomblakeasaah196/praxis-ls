-- ============================================================================
-- TENANT DB 15867: a service nobody gave a form gets a short one, by how it
-- travels.
--
-- ── WHY (BIL-14; the owner, 26/12/2026) ─────────────────────────────────────
-- A client's paper says which shipment it belongs to, whatever the service. It
-- reads that on the form of the service, and a service a company added itself has
-- none until somebody builds one under Service Types: its files ask nothing, and
-- its papers say nothing.
--
-- ── WHAT IT GIVES ───────────────────────────────────────────────────────────
-- A few facts that such a job really has, by the service's transport mode and
-- never by its name. They are taken from the company's own form for that mode,
-- as it stands today: its words, its list of Incoterms, what it shows to clients.
-- A service without a mode gets four: the scope, the client's contact, from, to.
--
--   · None is compulsory: nobody who sells the service today is stopped by a new
--     question.
--   · It is a form like any other. The company changes it under Service Types.
--   · A service that has a form, in any version, keeps it: this never touches it.
--
-- Left out on purpose: the customs regimes (their list is CEMAC's, and a customs
-- service may work elsewhere) and the driver's name and phone (a person's data).
--
-- ── WHO CALLS IT ────────────────────────────────────────────────────────────
-- This file, for the services that exist, archived ones included: one may come
-- back. And service_type.service.js for a service created later, so both read
-- this one list.
--
-- Written in the audit trail, with metadata.migration = '15867', which the way
-- back reads. TEST takes LIVE's forms (15753). Rerunnable: a second run finds no
-- service without a form. 9092 gives every service we ship its own, in full.
-- ============================================================================

CREATE OR REPLACE FUNCTION give_short_service_form(p_service_type_id uuid)
RETURNS uuid
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_service service_type%ROWTYPE;
  v_from    text;
  v_keys    text[];
  v_source  uuid;
  v_set     uuid;
BEGIN
  SELECT * INTO v_service FROM service_type WHERE service_type_id = p_service_type_id;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM service_type_field_set v WHERE v.service_type_id = p_service_type_id) THEN
    RETURN NULL;
  END IF;

  SELECT m.service_key, string_to_array(m.keys, ' ') INTO v_from, v_keys
    FROM (VALUES
      ('SEA',     'SEA_FREIGHT_IMPORT',
       'bl_number shipping_line vessel_name voyage_no pol pod eta ata place_delivery commodity gross_weight weight_unit volume_cbm package_count marks_numbers incoterm'),
      ('AIR',     'AIR_FREIGHT_IMPORT',
       'mawb hawb airline flight_no origin_airport dest_airport place_delivery eta ata commodity gross_weight weight_unit chargeable_weight volume_cbm package_count marks_numbers incoterm'),
      ('ROAD',    'INLAND_TRANSPORTATION',
       'waybill_no truck_plate trailer_plate transporter place_receipt place_delivery collection_date eta ata commodity gross_weight weight_unit package_count marks_numbers'),
      ('RAIL',    'RAIL_TRANSPORTATION',
       'bl_number rail_operator train_no wagon_nos pol pod eta ata place_delivery commodity gross_weight weight_unit volume_cbm package_count marks_numbers incoterm'),
      ('STORAGE', 'WAREHOUSING',
       'warehouse_location storage_area stock_in_date expected_stock_out commodity package_count gross_weight weight_unit volume_cbm marks_numbers'),
      ('CUSTOMS', 'CUSTOMS_BROKERAGE',
       'declaration_no customs_office transport_doc_ref incoterm declared_value declared_currency clearance_date commodity hs_code gross_weight weight_unit package_count marks_numbers'),
      ('OTHER',   'BUSINESS_REPRESENTATION',
       'scope_summary principal_contact mandate_start mandate_end')
    ) AS m(mode, service_key, keys)
   WHERE m.mode = COALESCE(v_service.transport_mode, 'OTHER');

  SELECT v.service_type_field_set_id INTO v_source
    FROM service_type_field_set v JOIN service_type s USING (service_type_id)
   WHERE s.key = v_from AND v.is_active
     AND EXISTS (SELECT 1 FROM service_type_field f
                  WHERE f.service_type_field_set_id = v.service_type_field_set_id AND f.is_active AND f.is_system AND f.key = ANY(v_keys));
  IF v_source IS NULL THEN
    RETURN NULL; -- the company took that form apart: nothing to give, and the service stays as it was
  END IF;

  INSERT INTO service_type_field_set (service_type_id, version, is_active, name, is_system, source_version, published_at)
  VALUES (p_service_type_id, 1, true, 'Détails standard : ' || v_service.name_fr, true, 1, now())
  ON CONFLICT (service_type_id, version) DO NOTHING
  RETURNING service_type_field_set_id INTO v_set;
  IF v_set IS NULL THEN
    RETURN NULL; -- somebody gave it one at this very moment
  END IF;

  INSERT INTO service_type_field (
    service_type_field_set_id, group_code, group_label_fr, group_label_en, group_seq,
    seq, key, label_fr, label_en, help_text_fr, help_text_en, placeholder,
    data_type, options_json, ref_kind, validation_json,
    is_required, is_client_visible, is_readonly, is_system, facet_role, column_name, width)
  SELECT v_set, f.group_code, COALESCE(w.group_fr, f.group_label_fr), COALESCE(w.group_en, f.group_label_en), COALESCE(w.group_seq, f.group_seq),
         f.seq, f.key, COALESCE(w.label_fr, f.label_fr), COALESCE(w.label_en, f.label_en), f.help_text_fr, f.help_text_en, f.placeholder,
         f.data_type, f.options_json, f.ref_kind, f.validation_json,
         false, f.is_client_visible, f.is_readonly, true, f.facet_role, f.column_name, f.width
    FROM service_type_field f
    -- A service without a mode is no mandate: its four facts have plain names.
    LEFT JOIN (VALUES
      ('scope_summary',     'Prestation', 'Service', 10, 'Objet',             'Scope'),
      ('principal_contact', 'Prestation', 'Service', 10, 'Contact du client', 'Client Contact'),
      ('mandate_start',     'Prestation', 'Service', 20, 'Du',                'From'),
      ('mandate_end',       'Prestation', 'Service', 20, 'Au',                'To')
    ) AS w(key, group_fr, group_en, group_seq, label_fr, label_en) ON w.key = f.key AND v_from = 'BUSINESS_REPRESENTATION'
   WHERE f.service_type_field_set_id = v_source AND f.is_active AND f.is_system AND f.key = ANY(v_keys)
  ON CONFLICT (service_type_field_set_id, key) DO NOTHING;

  RETURN v_set;
END
$fn$;

COMMENT ON FUNCTION give_short_service_form(uuid) IS
  'The short form of a service nobody gave one (15867), by its transport mode, from the company''s own form for that mode. Null when it has a form.';

DO $$
DECLARE
  r     record;
  v_set uuid;
  v_n   integer := 0;
BEGIN
  -- Live migrates first, and TEST takes its forms from it.
  IF current_schema() = 'sandbox' AND to_regprocedure('live.copy_live_service_types()') IS NOT NULL THEN
    PERFORM live.copy_live_service_types();
    RETURN;
  END IF;

  FOR r IN SELECT s.service_type_id, s.key FROM service_type s
            WHERE NOT EXISTS (SELECT 1 FROM service_type_field_set v WHERE v.service_type_id = s.service_type_id)
            ORDER BY s.key
  LOOP
    v_set := give_short_service_form(r.service_type_id);
    CONTINUE WHEN v_set IS NULL;
    INSERT INTO immutable_ledger (action, module_key, entity_ref, after_json, metadata)
    VALUES ('service_type_field_set.created', 'MOD-79', 'service_type:' || r.service_type_id,
            jsonb_build_object('version', 1, 'service_type_field_set_id', v_set, 'cloned_from', NULL),
            '{"migration": "15867", "automatic": true, "reason": "a service without a form gets a short one"}'::jsonb)
    ON CONFLICT DO NOTHING;
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '[15867] % service(s) given a short form', v_n;
END $$;

-- ============================================================================
-- VERIFY (as the tenant role): no service without a form
--   SELECT key FROM service_type s WHERE NOT EXISTS (SELECT 1 FROM service_type_field_set v WHERE v.service_type_id = s.service_type_id);
--
-- DOWN
-- -- On LIVE; TEST follows. The app's previous version first: this one calls the
-- -- function for a new service. A form that a file already uses is kept, so the
-- -- file goes on reading its own answers, and so is one the company has rebuilt.
-- DELETE FROM service_type_field_set v USING immutable_ledger l
--  WHERE l.action = 'service_type_field_set.created' AND l.metadata ->> 'migration' = '15867'
--    AND v.service_type_field_set_id = (l.after_json ->> 'service_type_field_set_id')::uuid
--    AND NOT EXISTS (SELECT 1 FROM dossier d WHERE d.service_type_field_set_id = v.service_type_field_set_id)
--    AND NOT EXISTS (SELECT 1 FROM service_type_field_set o WHERE o.service_type_id = v.service_type_id AND o.version > 1);
-- DROP FUNCTION IF EXISTS give_short_service_form(uuid);
-- ============================================================================
