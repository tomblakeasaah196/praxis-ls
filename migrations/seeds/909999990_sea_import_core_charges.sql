-- ============================================================================
-- SEED (per tenant schema): 909999990 the charges a sea import's costing starts
-- with (COST-6). Owner decision, 27/12/2026.
--
-- The work is done by sea_import_core_charges() (migration 15938), which says
-- what it ticks and what it leaves alone. A seed runs once on each company, new
-- or at work: what a company then changes in its service types stays.
-- ============================================================================

SELECT * FROM sea_import_core_charges();

-- ============================================================================
-- VERIFY: the charges ticked on a sea import
--   SELECT di.label_en FROM service_type_dictionary_item sti
--     JOIN dictionary_item di USING (dictionary_item_id) JOIN service_type st USING (service_type_id)
--    WHERE st.key = 'SEA_FREIGHT_IMPORT' AND sti.tier = 'BASIC' AND di.is_active ORDER BY di.label_en;
--
-- DOWN
--   -- UPDATE service_type_dictionary_item sti SET tier = 'ADVANCED' FROM service_type st, dictionary_item di
--   --  WHERE st.service_type_id = sti.service_type_id AND di.dictionary_item_id = sti.dictionary_item_id
--   --    AND st.key IN ('SEA_FREIGHT_IMPORT', 'END_TO_END_SEA_FREIGHT')
--   --    AND di.label_en ~* '^(cargo pick-?up|origin charges|customs inspection|staff transport)';
-- ============================================================================
