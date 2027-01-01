-- ============================================================================
-- TENANT DB: 16642 a company that charges no VAT recovers none.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   costing_line
-- 16640  the VAT a supplier charges on a service of ours, kept on its line
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The VAT a supplier charges on a service of ours is recovered (445x), so 16640
-- keeps it out of the cost. A company on the franchise regime, or whose VAT
-- registration has ended, charges no VAT and recovers none: what its suppliers
-- charge is part of its cost, in full (lead's review of 16640, 31/12/2026).
--
--   costing_line.vat_not_recovered   true when the company recovers no VAT. Said
--                                    by the server when the line is saved, from
--                                    the company's own VAT registration.
--
-- It is on the line, so that every reading of a costing gives the same cost, and
-- a costing keeps the cost it was approved at when the company's regime changes.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. Every line starts at "recovered", which is how each was
-- counted; a costing of a company that recovers none takes its cost at its next
-- save.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column with a constant default only.
--
-- DOWN
-- ALTER TABLE costing_line DROP COLUMN IF EXISTS vat_not_recovered;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'costing_line' AND column_name = 'vat_not_recovered';
-- ============================================================================

ALTER TABLE costing_line ADD COLUMN IF NOT EXISTS vat_not_recovered boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN costing_line.vat_not_recovered IS
  'True when the company recovers no VAT (franchise regime, or no longer registered): the VAT the supplier charges on this line is part of its cost (16642). Set by the server when the line is saved.';
