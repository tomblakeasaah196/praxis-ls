-- ============================================================================
-- TENANT DB: 15842 a charge on a costing says when nobody has priced it yet.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   costing_line
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A charge without a rate on file arrives on the sheet with no price. It was
-- saved as 0, so the sheet, its paper and its approver read a charge that costs
-- nothing, and it could be approved at that.
--
--   costing_line.price_missing   nobody has typed a price for this charge, and
--                                no rate gave one. `unit_cost` is then 0, so
--                                every sum reads as before. A 0 somebody typed
--                                is a price: false.
--
-- A costing goes for approval once no line has it.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A line saved before this keeps the 0 it was saved with.
--
-- DOWN
-- ALTER TABLE costing_line DROP COLUMN IF EXISTS price_missing;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row, NO, false:
-- SELECT is_nullable, column_default FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'costing_line' AND column_name = 'price_missing';
-- ============================================================================

ALTER TABLE costing_line ADD COLUMN IF NOT EXISTS price_missing boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN costing_line.price_missing IS
  'Nobody has priced this charge yet (15842): unit_cost is 0 meanwhile. A 0 somebody typed is a price.';
