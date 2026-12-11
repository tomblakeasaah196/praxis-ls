-- ============================================================================
-- TENANT SEED — 909994 RAV and TDL become tax codes, so a Finance Law can
-- change them from the Tax screen (PAY-06, 10/12/2026).
--
-- Until now the RAV (redevance audiovisuelle) and TDL (taxe de développement
-- local) amounts lived only in `payroll.rules.DEFAULTS`. Every other payroll
-- levy (CNPS, CFC, FNE, CAC, IRPP) is a versioned `tax_code` the accountant
-- supersedes from a date, and `services/accounting/payroll-rates.js` reads it.
-- RAV and TDL could only change through a developer, which is exactly what the
-- tax screen was promised to remove (meeting 7, 01:20:56).
--
-- These rows carry the SAME figures as DEFAULTS, dated 01/01/2026, so nothing
-- a payslip shows changes today. A new Finance Law is entered by superseding
-- them from its date; 2026 keeps these.
--
-- The bands are FIXED AMOUNTS per band, not rates:
--   amount_bands   [{upto, amount}, ..., {above, amount}]: `upto` is the band's
--                  ceiling (inclusive), `above` is the open-ended top band
--   amount_period  "month" (RAV) or "year" (TDL, withheld as 1/12 each month)
--   floor          nothing is due below it (TDL: 62,000)
--   base_rule      what the band is read against: gross (RAV), base_salary (TDL)
--
-- Both post Dr 422 (they come off the employee's pay) and Cr 4471, which is
-- where payroll.posting.js already puts them.
--
-- Only where the jurisdiction has no RAV or TDL code yet, so a tenant that
-- added one by hand keeps it, and a re-run adds nothing.
-- ============================================================================

INSERT INTO tax_code
 (jurisdiction_id, code, kind, rate_percent, base_rule, applies_to, recoverable,
  posts_debit_account, posts_credit_account, brackets, effective_from, legal_reference)
SELECT j.jurisdiction_id, v.code, 'PAYROLL', NULL, v.base_rule, 'salary', NULL,
       '422', '4471', v.brackets::jsonb, DATE '2026-01-01', v.legal_reference
  FROM tax_jurisdiction j
 CROSS JOIN (VALUES
   ('RAV', 'gross',
    '{"amount_bands":[{"upto":50000,"amount":0},{"upto":100000,"amount":750},{"upto":200000,"amount":1950},{"upto":300000,"amount":3250},{"upto":400000,"amount":4550},{"upto":500000,"amount":5850},{"upto":600000,"amount":7150},{"upto":700000,"amount":8450},{"upto":800000,"amount":9750},{"upto":900000,"amount":11050},{"upto":1000000,"amount":12350},{"above":1000000,"amount":13000}],"amount_period":"month"}',
    'Redevance audiovisuelle, Ordonnance 89/004 art. 3'),
   ('TDL', 'base_salary',
    '{"amount_bands":[{"upto":75000,"amount":3000},{"upto":100000,"amount":6000},{"upto":125000,"amount":9000},{"upto":150000,"amount":12000},{"upto":200000,"amount":15000},{"upto":250000,"amount":18000},{"upto":300000,"amount":24000},{"upto":500000,"amount":27000},{"above":500000,"amount":30000}],"amount_period":"year","floor":62000}',
    'Taxe de développement local, CGI art. C 86 à C 88')
 ) AS v(code, base_rule, brackets, legal_reference)
 WHERE j.country_code = 'CM'
   AND NOT EXISTS (
     SELECT 1 FROM tax_code t
      WHERE t.jurisdiction_id = j.jurisdiction_id AND upper(t.code) = v.code
   )
ON CONFLICT DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT code, effective_from, brackets FROM tax_code WHERE code IN ('RAV','TDL');
--
-- DOWN
--   DELETE FROM tax_code WHERE code IN ('RAV','TDL') AND effective_from = DATE '2026-01-01'
--     AND (legal_reference LIKE 'Redevance%' OR legal_reference LIKE 'Taxe de développement%');
--   (Only before a later version supersedes them: a superseded row is history.)
-- ============================================================================
