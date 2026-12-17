-- ============================================================================
-- SEED (per tenant schema): 9099994 the 5811 cash-advance leaf, for
-- organisations created after tenant migration 15530
-- (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §2.2).
--
-- The same two steps as 15530 §6, for the organisations that migration cannot
-- reach: on a FRESH tenant every tenant migration runs before the seeds, so
-- 15530 finds no 581 in the chart and adds no leaf, and 9094 then names the
-- non-postable grouping 581 as the régie account. Every cash advance would be
-- refused by assert_line_valid ('account 581 is not postable').
--
-- On an existing tenant it runs once, after 15530, and changes nothing: the
-- leaf is already there and the setting already says 5811. A tenant that chose
-- its own régie account keeps it.
-- ============================================================================

INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
SELECT '5811', '581', 'Régies d''avances, personnel', 'Cash advances to staff', 5, 'D', true, false
 WHERE EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '581')
ON CONFLICT (code) DO NOTHING;

UPDATE setting
   SET value = jsonb_set(value, '{accounts,regie}', '"5811"'), version = version + 1, updated_at = now()
 WHERE section = 'finance' AND key = 'regie' AND value #>> '{accounts,regie}' = '581'
   AND EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '5811' AND is_postable);

-- DOWN
--   Shared with 15530; undo both together:
--   UPDATE setting SET value = jsonb_set(value, '{accounts,regie}', '"581"'), version = version + 1, updated_at = now()
--    WHERE section = 'finance' AND key = 'regie' AND value #>> '{accounts,regie}' = '5811';
--   DELETE FROM chart_of_accounts WHERE code = '5811'; -- only if no journal_line references it
