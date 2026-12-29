-- ============================================================================
-- TENANT DB 16111: the bank reconciliation, the cash count and a file's
-- reconciliation can be signed (SIG-08, owner decision, 29/12/2026: whoever
-- approves a paper last signs it, internal papers too).
--
-- What each signature covers is in the code (services/signatures/record-papers.js).
-- This is the company's own menu for them, as 16110 gave the purchase request
-- its own: a stamp, or the person's own drawn signature. Not on paper: none of
-- them leaves the company.
--
-- Rerunnable, and a company that has set its own menu keeps it.
-- ============================================================================
INSERT INTO setting (section, key, value)
SELECT 'signature_policy', t.doc_type,
       jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP')
  FROM (VALUES ('BANK_RECONCILIATION'), ('CASH_COUNT_SHEET'), ('RECONCILIATION_STATEMENT')) AS t(doc_type)
ON CONFLICT (section, key) DO NOTHING;

-- VERIFY
--   SELECT key, value FROM setting WHERE section = 'signature_policy'
--    AND key IN ('BANK_RECONCILIATION', 'CASH_COUNT_SHEET', 'RECONCILIATION_STATEMENT');
--
-- DOWN
-- DELETE FROM setting WHERE section = 'signature_policy'
--  AND key IN ('BANK_RECONCILIATION', 'CASH_COUNT_SHEET', 'RECONCILIATION_STATEMENT');
