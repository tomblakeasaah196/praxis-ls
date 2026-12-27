-- ============================================================================
-- TENANT DB 15868: the free days of a storage are "Jours de franchise".
--
-- ── WHY (BIL-14) ────────────────────────────────────────────────────────────
-- The papers a client is given print the words of the service's own form. The
-- warehousing form we ship (9092) said "Jours francs", which in French is a legal
-- way of counting days. Everywhere else the app says "franchise", the word of
-- shipping: Franchise au port, Franchise du vide, Jours de franchise.
--
-- ── WHAT THIS CHANGES ───────────────────────────────────────────────────────
-- The French name of `free_storage_days`, on every version of a form (a file keeps
-- the version it was opened with), and only where it is our field and still has
-- the name we gave it. A company that called it something else keeps its word.
-- No paper already issued changes: it keeps the words it was issued with.
--
-- One line in the audit trail for each, written as the app writes a change of a
-- field, with no person and metadata.migration = '15868'. The way back reads it.
--
-- 9092 says the same from now on, for a new workspace. TEST takes LIVE's forms
-- (15753). Rerunnable: a second run finds nothing to rename.
-- ============================================================================

DO $$
DECLARE
  v_n integer;
BEGIN
  IF current_schema() = 'sandbox' AND to_regprocedure('live.copy_live_service_types()') IS NOT NULL THEN
    PERFORM live.copy_live_service_types();
    RETURN;
  END IF;

  WITH renamed AS (
    UPDATE service_type_field f
       SET label_fr = 'Jours de franchise'
     WHERE f.key = 'free_storage_days' AND f.is_system AND f.label_fr = 'Jours francs'
    RETURNING f.*
  )
  INSERT INTO immutable_ledger (action, module_key, entity_ref, before_json, after_json, metadata)
  SELECT 'service_type_field.updated', 'MOD-79', 'service_type_field_set:' || r.service_type_field_set_id,
         to_jsonb(r) || jsonb_build_object('label_fr', 'Jours francs'), to_jsonb(r),
         '{"migration": "15868", "automatic": true}'::jsonb
    FROM renamed r;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE '[15868] % field(s) renamed', v_n;
END $$;

-- ============================================================================
-- VERIFY (as the tenant role): 0
--   SELECT count(*) FROM service_type_field WHERE key = 'free_storage_days' AND is_system AND label_fr = 'Jours francs';
--
-- DOWN
-- -- On LIVE; TEST follows. Only the fields this renamed, where the name is still its own.
-- UPDATE service_type_field f SET label_fr = 'Jours francs'
--  WHERE f.label_fr = 'Jours de franchise'
--    AND f.service_type_field_id IN (
--      SELECT (l.after_json ->> 'service_type_field_id')::uuid FROM immutable_ledger l WHERE l.metadata ->> 'migration' = '15868');
-- ============================================================================
