-- Settings & Admin keeps eight tabs (SET-01, SET-05, 10/12/2026). What left
-- Settings for good takes its stored data with it, on the owner's word: "wipe
-- every trace of them".
--
--   scheduled_report   Scheduled Reports, removed with its hourly job (SET-05).
--                      Praxis AI produces a report on request instead.
--   payment_gateway    Payment Gateways: a hidden page nothing else read.
--   setting rows       Business Policies (section 'policy') and Custom Fields
--                      (section 'custom_field'): hidden pages whose values no
--                      code ever read back.

-- DESTRUCTIVE: Scheduled Reports were removed by the owner (SET-05); the rows only fed the retired hourly job.
DROP TABLE IF EXISTS scheduled_report;

-- DESTRUCTIVE: Payment Gateways were never used and were removed by the owner; no code reads this table.
DROP TABLE IF EXISTS payment_gateway;

-- DESTRUCTIVE: Business Policies and Custom Fields values; their pages were removed by the owner and no code reads them.
DELETE FROM setting WHERE section IN ('policy', 'custom_field');

-- DOWN
-- IRREVERSIBLE: the rows are deleted on purpose. The tables can be recreated
-- empty from 0440_settings_gaps.sql (scheduled_report) and
-- 0441_business_iam_gaps.sql (payment_gateway); the deleted rows come back
-- only from the pre-deploy backup.
