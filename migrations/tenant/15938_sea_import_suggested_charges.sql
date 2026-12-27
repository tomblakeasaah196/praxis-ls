-- ============================================================================
-- TENANT DB: 15938 the charges a costing by sea starts with, on the way in
-- (COST-6).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0200  dictionary_item          0630  service_type_dictionary_item
-- 14342 sibling_group
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Suggest Charges ticks a service's BASIC charges. On a sea import it left out
-- Cargo Pick-Up, Origin Charges, Customs Inspection and the transport of our
-- own staff, which every such costing carries, and ticked a Documentation Fee
-- that is removed each time (owner and CEO, 26/12/2026). The order itself is
-- costing.order.js: no position is kept here.
--
-- ── WHAT ───────────────────────────────────────────────────────────────────
-- One function, sea_import_core_charges(), called by seed 909999990 on every
-- company: the dictionary of a new one is seeded after its migrations. For Sea
-- Freight Import and End-to-End Sea Freight:
--   1. the four charges above become BASIC, in each of their versions (our
--      service, our own cost, at cost), found by name: the numbers differ from
--      one company to the next;
--   2. the Documentation Fee moves from BASIC to ADVANCED, so it is offered
--      under More Charges.
-- No charge is created, renamed or given another nature, and no costing already
-- written changes. A charge a company retired or renamed is left alone. Run
-- again by hand it would put back what a company has since changed, so only the
-- seed calls it, and a seed runs once.
--
-- It answers one row per link it wrote.
--
-- DOWN
-- DROP FUNCTION IF EXISTS sea_import_core_charges();
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT proname FROM pg_proc
--  WHERE proname = 'sea_import_core_charges' AND pronamespace = current_schema()::regnamespace;
-- ============================================================================

CREATE OR REPLACE FUNCTION sea_import_core_charges()
RETURNS TABLE (service text, item_label text, now_in text)
LANGUAGE plpgsql AS $fn$
BEGIN
  RETURN QUERY
  WITH named AS (
    SELECT di.dictionary_item_id, di.sibling_group
      FROM dictionary_item di
     WHERE di.is_active
       AND di.label_en ~* '^(cargo pick-?up|origin charges|customs inspection|staff transport(ation| fees)?)( *[(—–-].*)?$'
  ), wanted AS (
    SELECT di.dictionary_item_id, di.label_en
      FROM dictionary_item di
     WHERE di.is_active
       AND (di.dictionary_item_id IN (SELECT n.dictionary_item_id FROM named n)
         OR di.sibling_group IN (SELECT n.sibling_group FROM named n WHERE n.sibling_group IS NOT NULL))
  ), linked AS (
    INSERT INTO service_type_dictionary_item AS sti (service_type_id, dictionary_item_id, tier, sort_order)
    SELECT st.service_type_id, w.dictionary_item_id, 'BASIC', 150
      FROM wanted w
      JOIN service_type st ON st.key IN ('SEA_FREIGHT_IMPORT', 'END_TO_END_SEA_FREIGHT')
    ON CONFLICT (service_type_id, dictionary_item_id) DO UPDATE SET tier = 'BASIC'
      WHERE sti.tier <> 'BASIC'
    RETURNING sti.service_type_id, sti.dictionary_item_id
  )
  SELECT st.key::text, w.label_en::text, 'BASIC'::text
    FROM linked l
    JOIN service_type st ON st.service_type_id = l.service_type_id
    JOIN wanted w ON w.dictionary_item_id = l.dictionary_item_id;

  RETURN QUERY
  UPDATE service_type_dictionary_item sti SET tier = 'ADVANCED'
    FROM service_type st, dictionary_item di
   WHERE st.service_type_id = sti.service_type_id
     AND st.key IN ('SEA_FREIGHT_IMPORT', 'END_TO_END_SEA_FREIGHT')
     AND di.dictionary_item_id = sti.dictionary_item_id
     AND di.label_en ~* '^documentation fee( *[(—–-].*)?$'
     AND sti.tier = 'BASIC'
  RETURNING st.key::text, di.label_en::text, 'ADVANCED'::text;
END
$fn$;
