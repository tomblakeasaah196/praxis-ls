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
-- so this narrows the CHECK to match it (tests/unit/site-content-blocks.test.js
-- reads the CHECK from the last migration that defines it). Rows of the removed
-- types are deleted first, because the narrowed CHECK cannot be added while a
-- row holds one.
--
-- Runs in both schemas, like every tenant migration. Safe to run twice: the
-- second run deletes nothing and re-creates the same constraint.
-- ============================================================================

-- DESTRUCTIVE: blocks of types the public site never rendered (owner decision D12, 15/12/2026).
DELETE FROM site_block
 WHERE type IN (
   'logo_strip', 'text_image', 'two_column_values', 'leader_message',
   'pillar_framework', 'testimonials', 'form_block', 'contact_block', 'policies'
 );

-- Dropped and re-added in one block, so a re-run lands on the same seven.
DO $$
BEGIN
  ALTER TABLE site_block DROP CONSTRAINT IF EXISTS site_block_type_chk;
  ALTER TABLE site_block ADD CONSTRAINT site_block_type_chk CHECK (type IN (
    'hero',
    'stat_chips',
    'stat_counters',
    'feature_list',
    'card_grid',
    'cta_band',
    'copy_overrides'
  ));
END $$;

COMMENT ON CONSTRAINT site_block_type_chk ON site_block IS
  'The block library. Must equal BLOCK_TYPES in site_content.schema.js: a type Postgres accepts but the registry does not know renders as nothing at all.';

-- ============================================================================
-- VERIFY
--   SELECT n.nspname, pg_get_constraintdef(c.oid)
--     FROM pg_constraint c
--     JOIN pg_class t ON t.oid = c.conrelid
--     JOIN pg_namespace n ON n.oid = t.relnamespace
--    WHERE c.conname = 'site_block_type_chk' AND t.relname = 'site_block';
--     -- expect two rows (live, sandbox), seven types each
--
-- DOWN
--   -- Widens the CHECK back. The deleted rows are not restored.
--   ALTER TABLE site_block DROP CONSTRAINT IF EXISTS site_block_type_chk;
--   ALTER TABLE site_block ADD CONSTRAINT site_block_type_chk CHECK (type IN (
--     'hero', 'stat_chips', 'stat_counters', 'logo_strip', 'feature_list',
--     'card_grid', 'text_image', 'two_column_values', 'leader_message',
--     'pillar_framework', 'testimonials', 'form_block', 'contact_block',
--     'cta_band', 'policies', 'copy_overrides'));
-- ============================================================================
