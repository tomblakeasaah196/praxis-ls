-- ============================================================================
-- TENANT: 15600 The tax code behind a disbursement's VAT, not only its rate.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 12768  costing_line.upstream_vat_rate_percent
-- tax_code
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- End-to-end test of 17/12/2026, E2E-10: "the VAT shown back must be exactly
-- the code chosen". A disbursement line kept only the RATE its supplier VAT
-- was picked at, and the costing sheet found the code again from the rate.
-- Two choices share a rate: "No VAT" and TVA_EXPORT are both 0%, so a line
-- saved as "No VAT" reloaded as TVA_EXPORT. The line now keeps the code too.
--
-- NULL means "No VAT" when the rate is 0, a free amount when there is no rate,
-- or a line saved before this column (the sheet then finds the code from the
-- rate, as it always did).
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- `costing_line` already exists, so it gains a PLAIN column only
-- (tests/unit/migration-constraint-ordering.test.js). What would have been a
-- foreign key to tax_code is held by the costing service, which writes the
-- column only on a disbursement priced from a rate, from a code the sheet
-- offered.
--
-- Rerunnable: ADD COLUMN IF NOT EXISTS. Not destructive.
-- ============================================================================

ALTER TABLE costing_line
  ADD COLUMN IF NOT EXISTS upstream_vat_tax_code_id uuid;

COMMENT ON COLUMN costing_line.upstream_vat_tax_code_id IS
  'The tax code a disbursement''s supplier VAT rate was picked as (15600, E2E-10). NULL = No VAT at 0%, a free amount, or a line saved before 15600. Only ever set on a disbursement line priced from a rate; the costing service holds the link to tax_code.';

-- ============================================================================
-- VERIFY
--   \d costing_line   -- expect column upstream_vat_tax_code_id uuid
--
-- DOWN
--   -- Non-destructive in effect: the rate and the amount carry the money, so a
--   -- rolled-back column loses only which of two equal-rate codes was picked.
--   -- ALTER TABLE costing_line DROP COLUMN IF EXISTS upstream_vat_tax_code_id;
-- ============================================================================
