-- ============================================================================
-- TENANT DB: 15296 the website's block library: seven types, not sixteen.
-- Owner decision D12, Settings & Admin audit 15/12/2026, finding WP-06.
--
-- Nine block types could be added and saved in the page editor and were never
-- drawn by the public site (public-web reads hero, stat_chips, stat_counters,
-- feature_list, card_grid, cta_band and copy_overrides, nothing else). A tenant
-- who wrote a testimonial or a leader's message saved it, got a 200, and no
-- visitor ever read it. No seed creates any of the nine.
--
-- The schema registry (site_content.schema.js) drops them in the same change,
-- so the validator refuses all nine on every write. The CHECK is NOT narrowed:
-- a migration above 13791 may not add a constraint to a table it did not
-- create (tests/unit/migration-constraint-ordering.test.js), so 13790's list
-- stays and the registry is the guard, as it already was for content.
--
-- Runs in both schemas, like every tenant migration. Safe to run twice: the
-- second run deletes nothing.
-- ============================================================================

-- DESTRUCTIVE: blocks of types the public site never rendered (owner decision D12, 15/12/2026).
DELETE FROM site_block
 WHERE type IN (
   'logo_strip', 'text_image', 'two_column_values', 'leader_message',
   'pillar_framework', 'testimonials', 'form_block', 'contact_block', 'policies'
 );

-- ============================================================================
-- VERIFY
--   SELECT type, count(*) FROM site_block GROUP BY type;
--     -- none of the nine types, in live or sandbox
--
-- DOWN
--   -- Nothing to undo but the rows, which are not restored.
-- ============================================================================
