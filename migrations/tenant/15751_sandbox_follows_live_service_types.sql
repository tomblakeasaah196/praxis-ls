-- ============================================================================
-- TENANT: 15751 TEST uses LIVE's service types: same services, same form, same
-- milestones. LIVE is copied ONE WAY into the sandbox; nothing travels back.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310/0650      service_type, milestone_template and its stages
-- 0660           service_type_field_set / service_type_field (the file's form)
-- 14250, 15460   the same one-way copy for people and for departments
-- 15750          Marks & Numbers, the last change made to the forms
--
-- ── WHY (OPS-01) ─────────────────────────────────────────────────────────────
-- An operations file asked for different fields in TEST and in LIVE: 22 only in
-- TEST, 34 only in LIVE, 20 set differently. A wiped TEST is rebuilt from the
-- migrations and THEN the seeds, so every migration that had corrected a form
-- ran before the rows it corrects existed, and TEST came back with the first
-- draft of all of them. LIVE was seeded once, long ago, and corrected since.
-- Nothing ever compared the two, so training on TEST taught another screen.
--
-- ── THE RULE (owner, 23/12/2026) ─────────────────────────────────────────────
-- TEST takes the whole service type from LIVE: name, reference letters,
-- container setting, the form in all its versions, the milestones, the published
-- assumptions. It is changed on LIVE only (the API refuses it in TEST and says
-- so), a change on LIVE reaches TEST by itself, and so does a new service.
--
-- ── HOW ──────────────────────────────────────────────────────────────────────
-- copy_live_service_types()      makes TEST the same, and changes nothing that
--                                already is. Called by the trigger below, by the
--                                wipe, and at the end of every deploy
--                                (src/shared/db/sandbox-live-copy.js).
-- service_types_out_of_step()    what still differs, one line each. Empty is the
--                                rule; CI fails on anything else, and a deploy
--                                logs it (scripts/db/check-service-types.js).
-- trg_…_follow_live              on each of the six tables, deferred to COMMIT and
--                                run once per transaction: publishing a form is
--                                four statements, and TEST must see the result
--                                rather than the steps.
--
-- MATCHED BY NAME, NOT BY ID. The two schemas were seeded separately, so the
-- same service has two ids, and TEST's files point at TEST's. A service is
-- matched by `key`, a form and a chain by their version, a field by `key`, a
-- stage by `code`: TEST keeps its ids and its files keep their form.
--
-- THE COLUMNS ARE READ FROM THE TABLES, not listed here. A column added to a
-- form next year is copied that day. A list would have been one more place to
-- forget, and forgetting is what this migration repairs.
--
-- WHAT TEST HAS AND LIVE DOES NOT. A service is archived, never deleted: TEST
-- files and quotations point at it. A form version is deleted unless a TEST file
-- was opened under it; then it is only switched off. A chain nobody reads back
-- (files carry their own copy of the stages) is deleted.
--
-- A PROBLEM IN TEST NEVER FAILS A CHANGE ON LIVE: it becomes a WARNING, and the
-- next deploy tries again.
--
-- NOT COPIED: which dictionary lines a service pulls (the financial dictionary
-- is its own master data, edited in TEST), and the website text of a service.
-- ============================================================================

-- ── 1. Corrections that never reached the rows a seed or a later file made ───
-- The same trap, found by running every such migration again over a new
-- workspace (check-service-types.js --fresh). The seeds now say all of this
-- themselves; these four put right what is already there. None overwrites a
-- value somebody chose.

-- The T1 is lodged when its declaration is filed with customs, not when
-- somebody opens a transit order. 10693 corrected it; the rail chain (11744) and
-- every workspace seeded since had the old event, so a DRAFT order ticked
-- "Transit declaration lodged" on the timeline the client reads.
UPDATE milestone_template_stage
   SET auto_advance_on_event = 'transit_order.lodged'
 WHERE code = 'T1_LODGED'
   AND auto_advance_on_event = 'transit_order.created';
UPDATE milestone_instance
   SET auto_advance_on_event = 'transit_order.lodged'
 WHERE code = 'T1_LODGED'
   AND auto_advance_on_event = 'transit_order.created'
   AND status <> 'DONE';

-- The usual legs of each service (0673), where there are none.
UPDATE service_type SET itinerary_template = v.template::jsonb
FROM (VALUES
 ('SEA_FREIGHT_IMPORT','[{"leg_type":"MAIN_CARRIAGE","mode":"SEA"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('SEA_FREIGHT_EXPORT','[{"leg_type":"MAIN_CARRIAGE","mode":"SEA"},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('AIR_FREIGHT_IMPORT','[{"leg_type":"MAIN_CARRIAGE","mode":"AIR"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('AIR_FREIGHT_EXPORT','[{"leg_type":"MAIN_CARRIAGE","mode":"AIR"},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('HINTERLAND_TRANSIT','[{"leg_type":"INLAND_TRANSIT","mode":"LAND"},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('INLAND_TRANSPORTATION','[{"leg_type":"PICKUP","mode":"LAND"},{"leg_type":"INLAND_TRANSIT","mode":"LAND"},{"leg_type":"FINAL_DELIVERY","mode":"LAND"}]'),
 ('END_TO_END_AIR_FREIGHT','[{"leg_type":"PICKUP","mode":"LAND"},{"leg_type":"MAIN_CARRIAGE","mode":"AIR"},{"leg_type":"CUSTOMS","mode":"OTHER"},{"leg_type":"FINAL_DELIVERY","mode":"LAND"}]'),
 ('END_TO_END_SEA_FREIGHT','[{"leg_type":"PICKUP","mode":"LAND"},{"leg_type":"MAIN_CARRIAGE","mode":"SEA"},{"leg_type":"CUSTOMS","mode":"OTHER"},{"leg_type":"FINAL_DELIVERY","mode":"LAND"}]'),
 ('PROJECT_CARGO','[{"leg_type":"MAIN_CARRIAGE","mode":"LAND","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('RAIL_TRANSPORTATION','[{"leg_type":"PICKUP","mode":"LAND","is_optional":true},{"leg_type":"MAIN_CARRIAGE","mode":"RAIL"},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('RAIL_HINTERLAND_TRANSIT','[{"leg_type":"INLAND_TRANSIT","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'),
 ('END_TO_END_RAIL_FREIGHT','[{"leg_type":"PICKUP","mode":"LAND"},{"leg_type":"MAIN_CARRIAGE","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER"},{"leg_type":"FINAL_DELIVERY","mode":"LAND"}]')
) AS v(key, template) WHERE service_type.key = v.key AND service_type.itinerary_template = '[]'::jsonb;

-- What to answer for the delivery place of a rail file: 0678 explained it on the
-- sea and air forms, before the rail one existed.
UPDATE service_type_field f
   SET help_text_fr = 'Où la marchandise est livrée après la gare. Laissez vide si le client enlève lui-même.',
       help_text_en = 'Where the cargo is delivered after the station. Leave blank if the consignee collects.'
  FROM service_type_field_set v
  JOIN service_type s ON s.service_type_id = v.service_type_id
 WHERE v.service_type_field_set_id = f.service_type_field_set_id
   AND s.key = 'RAIL_TRANSPORTATION'
   AND f.column_name = 'place_delivery'
   AND f.facet_role = 'FINAL_DELIVERY'
   AND f.help_text_fr IS NULL
   AND f.help_text_en IS NULL;

-- A dash a person reads in the help text 0679 wrote. Every version.
UPDATE service_type_field
   SET help_text_en = 'The date promised to the client. The milestone chain is scheduled against it: a delay upstream compresses the remaining stages and does not move this date.'
 WHERE key = 'estimated_delivery_date'
   AND help_text_en LIKE 'The date promised to the client. The milestone chain is scheduled against it — %';

-- ── 2. The columns both schemas have, less the ones that name a row ──────────
CREATE OR REPLACE FUNCTION sandbox_shared_columns(p_table text, p_skip text[])
RETURNS text[]
LANGUAGE sql STABLE
AS $fn$
  SELECT array_agg(l.attname::text ORDER BY l.attnum)
    FROM pg_attribute l
    JOIN pg_attribute s ON s.attrelid = to_regclass(format('sandbox.%I', p_table))
                       AND s.attname = l.attname AND s.attnum > 0 AND NOT s.attisdropped
   WHERE l.attrelid = to_regclass(format('live.%I', p_table))
     AND l.attnum > 0 AND NOT l.attisdropped
     AND l.attgenerated = '' AND l.attidentity = ''
     AND l.attname <> ALL (p_skip)
$fn$;

COMMENT ON FUNCTION sandbox_shared_columns(text, text[]) IS
  'Columns live and sandbox both have on a table, less p_skip: what a LIVE to TEST copy writes (15751). Read from the catalogue so a new column is copied without anyone listing it.';

-- ── 3. One table, copied under its parent ────────────────────────────────────
-- p_pairs is a query giving (live_id, test_id) for the parent rows; p_natural is
-- the column that names a row under its parent (version, key, code). Only what
-- differs is written, so a copy that finds TEST in step touches no row.
CREATE OR REPLACE FUNCTION sandbox_upsert_children(
  p_table text, p_parent text, p_natural text, p_pk text, p_pairs text)
RETURNS integer
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_cols text[] := live.sandbox_shared_columns(p_table, ARRAY[p_pk, p_parent, 'created_at', 'updated_at']);
  v_list text;
  v_from text;
  v_new  text;
  v_old  text;
  v_rows integer;
BEGIN
  SELECT string_agg(quote_ident(c), ', ' ORDER BY n), string_agg('l.' || quote_ident(c), ', ' ORDER BY n),
         string_agg('EXCLUDED.' || quote_ident(c), ', ' ORDER BY n), string_agg('t.' || quote_ident(c), ', ' ORDER BY n)
    INTO v_list, v_from, v_new, v_old
    FROM unnest(v_cols) WITH ORDINALITY AS u(c, n);
  EXECUTE format(
    'INSERT INTO sandbox.%1$I AS t (%2$I, %3$s) SELECT p.test_id, %4$s FROM live.%1$I l JOIN (%5$s) p ON p.live_id = l.%2$I '
    || 'ON CONFLICT (%2$I, %6$I) DO UPDATE SET (%3$s) = ROW(%7$s) WHERE ROW(%8$s) IS DISTINCT FROM ROW(%7$s)',
    p_table, p_parent, v_list, v_from, p_pairs, p_natural, v_new, v_old);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$fn$;

-- ── 4. The copy ──────────────────────────────────────────────────────────────
-- Its search path is fixed: the tables' own triggers call helpers by bare name,
-- and the copy must not depend on who changed LIVE or from where.
CREATE OR REPLACE FUNCTION copy_live_service_types()
RETURNS integer
LANGUAGE plpgsql
SET search_path = live, public
AS $fn$
DECLARE
  -- The same service, form and chain on each side.
  c_services CONSTANT text :=
    'SELECT l.service_type_id AS live_id, t.service_type_id AS test_id FROM live.service_type l JOIN sandbox.service_type t ON t.key = l.key';
  c_forms CONSTANT text :=
    'SELECT l.service_type_field_set_id AS live_id, t.service_type_field_set_id AS test_id FROM live.service_type_field_set l '
    || 'JOIN (' || c_services || ') s ON s.live_id = l.service_type_id '
    || 'JOIN sandbox.service_type_field_set t ON t.service_type_id = s.test_id AND t.version = l.version';
  c_chains CONSTANT text :=
    'SELECT l.milestone_template_id AS live_id, t.milestone_template_id AS test_id FROM live.milestone_template l '
    || 'JOIN (' || c_services || ') s ON s.live_id = l.service_type_id '
    || 'JOIN sandbox.milestone_template t ON t.service_type_id = s.test_id AND t.version = l.version';
  v_cols  text;
  v_new   text;
  v_old   text;
  v_rows  integer;
  v_total integer := 0;
BEGIN
  -- LIVE has no service yet: a workspace being built, or one that sells nothing.
  -- Never empty TEST because LIVE is empty.
  IF to_regclass('sandbox.service_type') IS NULL OR NOT EXISTS (SELECT 1 FROM live.service_type) THEN
    RETURN 0;
  END IF;

  -- ── The services ──────────────────────────────────────────────────────────
  -- Reference letters are unique, so TEST gives up the ones LIVE uses elsewhere.
  -- LIVE hands them out with the first file of a service, so a service may have
  -- none yet: the letters TEST gave it meanwhile are left alone.
  UPDATE sandbox.service_type t
     SET ops_reference_code = NULL
   WHERE EXISTS (SELECT 1 FROM live.service_type l WHERE l.ops_reference_code = t.ops_reference_code AND l.key <> t.key);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;

  SELECT string_agg(quote_ident(c), ', ' ORDER BY n),
         string_agg(CASE c WHEN 'ops_reference_code' THEN 'COALESCE(EXCLUDED.ops_reference_code, t.ops_reference_code)'
                           ELSE 'EXCLUDED.' || quote_ident(c) END, ', ' ORDER BY n),
         string_agg('t.' || quote_ident(c), ', ' ORDER BY n)
    INTO v_cols, v_new, v_old
    FROM unnest(live.sandbox_shared_columns('service_type', ARRAY['service_type_id', 'created_at', 'updated_at'])) WITH ORDINALITY AS u(c, n);
  EXECUTE format(
    'INSERT INTO sandbox.service_type AS t (%1$s) SELECT %1$s FROM live.service_type '
    || 'ON CONFLICT (key) DO UPDATE SET (%1$s) = ROW(%2$s) WHERE ROW(%3$s) IS DISTINCT FROM ROW(%2$s)',
    v_cols, v_new, v_old);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;

  UPDATE sandbox.service_type t
     SET is_active = false
   WHERE t.is_active AND NOT EXISTS (SELECT 1 FROM live.service_type l WHERE l.key = t.key);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;

  -- ── The form: its versions, then their fields ─────────────────────────────
  -- DESTRUCTIVE: a TEST-only form version no TEST file was opened under; LIVE is the source (owner, 23/12/2026)
  DELETE FROM sandbox.service_type_field_set t
   USING sandbox.service_type s, live.service_type l
   WHERE s.service_type_id = t.service_type_id AND l.key = s.key
     AND NOT EXISTS (SELECT 1 FROM live.service_type_field_set v WHERE v.service_type_id = l.service_type_id AND v.version = t.version)
     AND NOT EXISTS (SELECT 1 FROM sandbox.dossier d WHERE d.service_type_field_set_id = t.service_type_field_set_id);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- One version is live at a time (a unique index), so the others go first.
  UPDATE sandbox.service_type_field_set t
     SET is_active = false
    FROM sandbox.service_type s, live.service_type l
   WHERE t.is_active AND s.service_type_id = t.service_type_id AND l.key = s.key
     AND NOT EXISTS (SELECT 1 FROM live.service_type_field_set v
                      WHERE v.service_type_id = l.service_type_id AND v.version = t.version AND v.is_active);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  v_total := v_total + live.sandbox_upsert_children(
    'service_type_field_set', 'service_type_id', 'version', 'service_type_field_set_id', c_services);

  EXECUTE format(
    -- DESTRUCTIVE: a field LIVE's form does not have, in a TEST form; an answer already given under it stays on its file
    'DELETE FROM sandbox.service_type_field t USING (%s) p WHERE t.service_type_field_set_id = p.test_id '
    || 'AND NOT EXISTS (SELECT 1 FROM live.service_type_field l WHERE l.service_type_field_set_id = p.live_id AND l.key = t.key)', c_forms);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  v_total := v_total + live.sandbox_upsert_children(
    'service_type_field', 'service_type_field_set_id', 'key', 'service_type_field_id', c_forms);

  -- ── The milestones: the chains, then their stages ─────────────────────────
  -- A stage names its owner by code; a code LIVE added must have its name in TEST.
  INSERT INTO sandbox.milestone_owner (code, name, name_fr, is_internal, description, sort_order, is_system, is_active)
  SELECT o.code, o.name, o.name_fr, o.is_internal, o.description, o.sort_order, o.is_system, o.is_active
    FROM live.milestone_owner o
  ON CONFLICT (code) DO NOTHING;

  -- DESTRUCTIVE: a TEST-only chain; files carry their own copy of the stages, so nothing reads it back
  DELETE FROM sandbox.milestone_template t
   USING sandbox.service_type s, live.service_type l
   WHERE s.service_type_id = t.service_type_id AND l.key = s.key
     AND NOT EXISTS (SELECT 1 FROM live.milestone_template v WHERE v.service_type_id = l.service_type_id AND v.version = t.version);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  v_total := v_total + live.sandbox_upsert_children(
    'milestone_template', 'service_type_id', 'version', 'milestone_template_id', c_services);

  EXECUTE format(
    -- DESTRUCTIVE: a stage LIVE's chain does not have, in a TEST chain
    'DELETE FROM sandbox.milestone_template_stage t USING (%s) p WHERE t.milestone_template_id = p.test_id '
    || 'AND NOT EXISTS (SELECT 1 FROM live.milestone_template_stage l WHERE l.milestone_template_id = p.live_id AND l.code = t.code)', c_chains);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- A chain has one clearance start and one end (unique indexes): cleared where
  -- LIVE moved them, before the stage that has them now is written.
  EXECUTE format(
    'UPDATE sandbox.milestone_template_stage t SET is_clearance_start = t.is_clearance_start AND l.is_clearance_start, '
    || 'is_clearance_end = t.is_clearance_end AND l.is_clearance_end FROM (%s) p, live.milestone_template_stage l '
    || 'WHERE t.milestone_template_id = p.test_id AND l.milestone_template_id = p.live_id AND l.code = t.code '
    || 'AND ((t.is_clearance_start AND NOT l.is_clearance_start) OR (t.is_clearance_end AND NOT l.is_clearance_end))', c_chains);
  v_total := v_total + live.sandbox_upsert_children(
    'milestone_template_stage', 'milestone_template_id', 'code', 'stage_id', c_chains);

  -- ── The assumptions published with the chain ──────────────────────────────
  EXECUTE format(
    -- DESTRUCTIVE: an assumption LIVE does not publish for the service, in TEST
    'DELETE FROM sandbox.service_type_assumption t USING (%s) p WHERE t.service_type_id = p.test_id '
    || 'AND NOT EXISTS (SELECT 1 FROM live.service_type_assumption l WHERE l.service_type_id = p.live_id AND l.code = t.code)', c_services);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  v_total := v_total + live.sandbox_upsert_children(
    'service_type_assumption', 'service_type_id', 'code', 'service_type_assumption_id', c_services);

  RETURN v_total;
END
$fn$;

COMMENT ON FUNCTION copy_live_service_types() IS
  'Makes TEST''s service types, file forms and milestone chains the same as LIVE''s (15751, OPS-01). Returns how many rows it changed: 0 when TEST was already in step.';

-- ── 5. What still differs ────────────────────────────────────────────────────
-- Every column of every row, compared as jsonb less the ids and the clocks, so a
-- column added later is compared without anyone listing it here either.
CREATE OR REPLACE FUNCTION service_types_out_of_step()
RETURNS TABLE (item text, difference text)
LANGUAGE plpgsql STABLE
AS $fn$
DECLARE
  c_side CONSTANT text := $q$
    SELECT 'service ' || s.key AS item, s.key::text AS service, true AS used,
           to_jsonb(s) - '{service_type_id,created_at,updated_at}'::text[] AS j
      FROM %1$I.service_type s
    UNION ALL
    SELECT 'form ' || s.key || ' v' || f.version, s.key::text, f.is_active,
           to_jsonb(f) - '{service_type_field_set_id,service_type_id,created_at,updated_at}'::text[]
      FROM %1$I.service_type_field_set f JOIN %1$I.service_type s USING (service_type_id)
    UNION ALL
    SELECT 'field ' || s.key || ' v' || f.version || ' ' || i.key, s.key::text, f.is_active,
           to_jsonb(i) - '{service_type_field_id,service_type_field_set_id,created_at,updated_at}'::text[]
      FROM %1$I.service_type_field i JOIN %1$I.service_type_field_set f USING (service_type_field_set_id)
      JOIN %1$I.service_type s USING (service_type_id)
    UNION ALL
    SELECT 'milestones ' || s.key || ' v' || m.version, s.key::text, true,
           to_jsonb(m) - '{milestone_template_id,service_type_id,created_at,updated_at}'::text[]
      FROM %1$I.milestone_template m JOIN %1$I.service_type s USING (service_type_id)
    UNION ALL
    SELECT 'stage ' || s.key || ' v' || m.version || ' ' || g.code, s.key::text, true,
           to_jsonb(g) - '{stage_id,milestone_template_id,created_at,updated_at}'::text[]
      FROM %1$I.milestone_template_stage g JOIN %1$I.milestone_template m USING (milestone_template_id)
      JOIN %1$I.service_type s USING (service_type_id)
    UNION ALL
    SELECT 'assumption ' || s.key || ' ' || a.code, s.key::text, true,
           to_jsonb(a) - '{service_type_assumption_id,service_type_id,created_at,updated_at}'::text[]
      FROM %1$I.service_type_assumption a JOIN %1$I.service_type s USING (service_type_id)
  $q$;
BEGIN
  IF to_regclass('sandbox.service_type') IS NULL OR NOT EXISTS (SELECT 1 FROM live.service_type) THEN
    RETURN;
  END IF;
  RETURN QUERY EXECUTE
    'WITH l AS (' || format(c_side, 'live') || '), t AS (' || format(c_side, 'sandbox') || ') '
    || 'SELECT COALESCE(l.item, t.item)::text, '
    || '       CASE WHEN t.item IS NULL THEN ''only on LIVE'' WHEN l.item IS NULL THEN ''only on TEST'' '
    || '            ELSE (SELECT string_agg(e.key || '': '' || COALESCE(e.value::text, ''null'') || '' on LIVE, '' || COALESCE((t.j -> e.key)::text, ''nothing'') || '' on TEST'', ''; '' ORDER BY e.key) '
    || '                    FROM jsonb_each(l.j) e WHERE e.value IS DISTINCT FROM t.j -> e.key) END '
    || '  FROM l FULL JOIN t ON t.item = l.item '
    -- LIVE has not given the service its letters yet, and TEST has: both right.
    || ' WHERE CASE WHEN l.j -> ''ops_reference_code'' = ''null''::jsonb THEN l.j - ''ops_reference_code'' ELSE l.j END '
    || '       IS DISTINCT FROM CASE WHEN l.j -> ''ops_reference_code'' = ''null''::jsonb THEN t.j - ''ops_reference_code'' ELSE t.j END '
    -- Kept on purpose: a service LIVE does not have, archived in TEST; and a form
    -- version switched off because a TEST file was opened under it.
    || '   AND NOT (l.item IS NULL AND (NOT t.used OR EXISTS ( '
    || '         SELECT 1 FROM sandbox.service_type x WHERE x.key = t.service AND NOT x.is_active '
    || '            AND NOT EXISTS (SELECT 1 FROM live.service_type y WHERE y.key = x.key)))) '
    || ' ORDER BY 1';
END
$fn$;

COMMENT ON FUNCTION service_types_out_of_step() IS
  'Every way TEST''s service types, file forms and milestone chains differ from LIVE''s (15751, OPS-01). No row is the rule: CI and every deploy check it.';

-- ── 6. The trigger: a change on LIVE, copied when it is complete ─────────────
CREATE OR REPLACE FUNCTION sandbox_follow_live_service_types() RETURNS trigger
LANGUAGE plpgsql
SET lock_timeout = '2s'
AS $fn$
BEGIN
  -- One way. The same trigger sits on the sandbox tables, and there it stops.
  IF TG_TABLE_SCHEMA <> 'live' OR to_regclass('sandbox.service_type') IS NULL THEN
    RETURN NULL;
  END IF;
  -- Once per transaction, at its end: the first row queued copies everything the
  -- transaction wrote, and the rest find it done.
  IF current_setting('praxis.service_types_copied', true) = txid_current()::text THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('praxis.service_types_copied', txid_current()::text, true);
  BEGIN
    PERFORM live.copy_live_service_types();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sandbox copy of the live service types skipped: % (SQLSTATE %)', SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS trg_service_type_follow_live ON service_type;
CREATE CONSTRAINT TRIGGER trg_service_type_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON service_type
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();
DROP TRIGGER IF EXISTS trg_service_type_field_set_follow_live ON service_type_field_set;
CREATE CONSTRAINT TRIGGER trg_service_type_field_set_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON service_type_field_set
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();
DROP TRIGGER IF EXISTS trg_service_type_field_follow_live ON service_type_field;
CREATE CONSTRAINT TRIGGER trg_service_type_field_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON service_type_field
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();
DROP TRIGGER IF EXISTS trg_milestone_template_follow_live ON milestone_template;
CREATE CONSTRAINT TRIGGER trg_milestone_template_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON milestone_template
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();
DROP TRIGGER IF EXISTS trg_milestone_template_stage_follow_live ON milestone_template_stage;
CREATE CONSTRAINT TRIGGER trg_milestone_template_stage_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON milestone_template_stage
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();
DROP TRIGGER IF EXISTS trg_service_type_assumption_follow_live ON service_type_assumption;
CREATE CONSTRAINT TRIGGER trg_service_type_assumption_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON service_type_assumption
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_service_types();

-- ── 7. TEST takes LIVE's now ─────────────────────────────────────────────────
-- Live migrates first, so this runs in the sandbox pass, on forms both sides have
-- just been brought to. On a new workspace LIVE is still empty: nothing happens.
DO $$
DECLARE
  v_n integer;
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' OR to_regprocedure('live.copy_live_service_types()') IS NULL THEN
    RETURN;
  END IF;
  v_n := live.copy_live_service_types();
  RAISE NOTICE '[15751] sandbox: % row(s) of the service types brought in line with LIVE', v_n;
END $$;

-- ============================================================================
-- VERIFY (as the tenant role)
--   SELECT * FROM live.service_types_out_of_step();                    -- no row
--   UPDATE live.service_type SET name_en = name_en || ' x' WHERE key = 'WAREHOUSING';
--   SELECT name_en FROM sandbox.service_type WHERE key = 'WAREHOUSING'; -- follows
--
-- DOWN
--   -- TEST keeps the forms it was given; nothing on LIVE was touched.
--   DROP TRIGGER IF EXISTS trg_service_type_follow_live ON service_type;
--   DROP TRIGGER IF EXISTS trg_service_type_field_set_follow_live ON service_type_field_set;
--   DROP TRIGGER IF EXISTS trg_service_type_field_follow_live ON service_type_field;
--   DROP TRIGGER IF EXISTS trg_milestone_template_follow_live ON milestone_template;
--   DROP TRIGGER IF EXISTS trg_milestone_template_stage_follow_live ON milestone_template_stage;
--   DROP TRIGGER IF EXISTS trg_service_type_assumption_follow_live ON service_type_assumption;
--   DROP FUNCTION IF EXISTS sandbox_follow_live_service_types();
--   DROP FUNCTION IF EXISTS service_types_out_of_step();
--   DROP FUNCTION IF EXISTS copy_live_service_types();
--   DROP FUNCTION IF EXISTS sandbox_upsert_children(text, text, text, text, text);
--   DROP FUNCTION IF EXISTS sandbox_shared_columns(text, text[]);
-- ============================================================================
