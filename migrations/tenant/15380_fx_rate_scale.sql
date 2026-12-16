-- ============================================================================
-- TENANT DB: 15380 an exchange rate keeps the figure that was typed.
--
-- Found filming the Master Data video on money (16/12/2026, doc/TRAINING_VIDEOS.md
-- §7). Rates are stored base-first ("1 XAF = r USD") and read foreign-first
-- ("1 USD = 615 XAF", as a bank quotes them), so the Set FX Rate form stores
-- 1 / 615. At numeric(18,8) that is 0.00162602, six significant digits, and the
-- screen then read the treasurer's 615 back as 614.999: the rate in force, the
-- history and every amount converted with it were off in the last digit. The
-- further a currency is from the base, the fewer digits survive, so a rate in
-- the hundreds (the dollar, the pound, the euro against the CFA franc) is
-- exactly where it showed.
--
-- Sixteen places keep twelve significant digits of a rate that small, which
-- reads back exactly what was typed. Widening a scale changes no stored value.
-- No view or index reads the column, and its CHECK (rate > 0) is unaffected.
-- ============================================================================

-- DESTRUCTIVE: nothing is lost. A wider scale holds every stored rate exactly; the cost is a rewrite of fx_rate_daily, one row per pair a day.
ALTER TABLE fx_rate_daily ALTER COLUMN rate TYPE numeric(28,16);

-- DOWN
-- Narrowing rounds every rate back to eight places, which is the defect above.
-- ALTER TABLE fx_rate_daily ALTER COLUMN rate TYPE numeric(18,8);
