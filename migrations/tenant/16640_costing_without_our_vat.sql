-- ============================================================================
-- TENANT DB: 16640 a costing no longer counts our own sales VAT.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   tax_code, currency
-- 0320   costing, costing_line
-- 12766  costing.total_ht / total_vat / total_ttc / total_ttc_xaf,
--        costing_line.upstream_vat_amount
-- 12768  costing_line.upstream_vat_rate_percent
-- 12771  cash_request_line.costing_line_id
-- 13801  dossier_reconciliation_line.costing_line_id, actual_ttc
-- 15600  costing_line.upstream_vat_tax_code_id
-- 15872  costing_version
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- "Our own sales VAT is not a cost." (owner, 31/12/2026)
--
-- A service line of a costing carried the VAT we charge our client, so one file
-- had two planned costs: with that VAT on the costing, its approval limit and the
-- budget of its payment requests, and without it on cost tracking and on the
-- operations file. There is one planned cost now, on every screen:
--
--   a service of ours         before VAT;
--   a charge paid for the     with the VAT its supplier charges, which nobody
--   client                    gives back to us.
--
-- The VAT a supplier charges on a service of OURS (a trucker who bills 19.25%) is
-- recovered (445x). It is money we pay him, and no cost. A line can now say it,
-- so that the payment request covers it.
--
-- ── WHAT CHANGES ───────────────────────────────────────────────────────────
--   costing.paper_totals   what a costing already out of its author's hands said
--                          when it was submitted: {"total_ht","total_vat",
--                          "total_ttc"}. Its printed copy, its signatures and its
--                          verification page keep these figures. NULL on every
--                          other costing: its paper says its own totals. Unlocked,
--                          sent back or approved in a new version, it is cleared.
--   costing, costing_version  total_vat, total_ttc and total_ttc_xaf become the
--                          planned cost, wherever our VAT was counted.
--   costing_line           the two checks that kept a supplier's VAT on charges
--                          paid for the client are dropped. The 13791 rule forbids
--                          a new check on an existing table: the validator refuses
--                          an amount below 0 and a rate outside 0 to 100.
--                          A service whose VAT was already asked for by a payment
--                          request, or already counted in what was spent, keeps it,
--                          as its supplier's: the money left with it, and the books
--                          recovered it. The request stays inside its budget and a
--                          settled file keeps its figures.
--
-- `costing_line.tax_code_id` is untouched: the quotation reads there the VAT each
-- service is sold at, so no client price moves.
--
-- Run again, it finds every total right and writes nothing.
--
-- DOWN
-- UPDATE costing SET total_ht = (paper_totals ->> 'total_ht')::numeric, total_vat = (paper_totals ->> 'total_vat')::numeric,
--        total_ttc = (paper_totals ->> 'total_ttc')::numeric,
--        total_ttc_xaf = ROUND((paper_totals ->> 'total_ttc')::numeric * exchange_rate_to_xaf, 0)
--  WHERE paper_totals IS NOT NULL;
-- ALTER TABLE costing DROP COLUMN IF EXISTS paper_totals;
-- UPDATE costing_line SET upstream_vat_amount = NULL, upstream_vat_rate_percent = NULL, upstream_vat_tax_code_id = NULL
--  WHERE NOT is_disbursement;
-- ALTER TABLE costing_line ADD CONSTRAINT chk_costing_line_upstream_vat
--   CHECK (upstream_vat_amount IS NULL OR (is_disbursement = true AND upstream_vat_amount >= 0)) NOT VALID;
-- ALTER TABLE costing_line ADD CONSTRAINT chk_costing_line_upstream_vat_rate
--   CHECK (upstream_vat_rate_percent IS NULL OR (is_disbursement = true AND upstream_vat_rate_percent >= 0 AND upstream_vat_rate_percent <= 100)) NOT VALID;
-- -- A draft takes its old total back the next time it is saved by the old code.
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows: no costing whose total is not its planned cost.
-- SELECT c.costing_id FROM costing c JOIN currency cur ON cur.code = c.currency
--   JOIN costing_line cl ON cl.costing_id = c.costing_id
--  GROUP BY c.costing_id, c.total_ttc
-- HAVING c.total_ttc <> SUM(ROUND(cl.qty * cl.unit_cost, cur.decimals)
--        + CASE WHEN cl.is_disbursement THEN ROUND(COALESCE(cl.upstream_vat_amount, 0), cur.decimals) ELSE 0 END);
-- ============================================================================

ALTER TABLE costing ADD COLUMN IF NOT EXISTS paper_totals jsonb;

COMMENT ON COLUMN costing.paper_totals IS
  'What this costing said when it was submitted, before our sales VAT left the costings (16640): {"total_ht","total_vat","total_ttc"}. Its paper and its seals keep these figures. NULL: the paper says the totals of the row.';
COMMENT ON COLUMN costing.total_vat IS
  'The VAT that is part of the cost: the suppliers'', on the charges paid for the client (16640). Never ours, and never the VAT we recover.';
COMMENT ON COLUMN costing.total_ttc IS
  'The planned cost: services before VAT, charges paid for the client with their supplier''s VAT (16640).';
COMMENT ON COLUMN costing_line.upstream_vat_amount IS
  'The VAT this line''s supplier charges us. Part of the cost on a charge paid for the client; recovered (445x) on a service of ours, so in the cash to pay and not in the cost (16640).';
COMMENT ON COLUMN costing_line.tax_code_id IS
  'The VAT a service is sold at, kept for the quotation. It adds nothing to the costing (16640).';

ALTER TABLE costing_line DROP CONSTRAINT IF EXISTS chk_costing_line_upstream_vat;
ALTER TABLE costing_line DROP CONSTRAINT IF EXISTS chk_costing_line_upstream_vat_rate;

UPDATE costing_line cl
   SET upstream_vat_amount = ROUND(ROUND(cl.qty * cl.unit_cost, cur.decimals) * tc.rate_percent / 100, cur.decimals),
       upstream_vat_rate_percent = tc.rate_percent,
       upstream_vat_tax_code_id = tc.tax_code_id
  FROM costing c
  JOIN currency cur ON cur.code = c.currency
 CROSS JOIN tax_code tc
 WHERE c.costing_id = cl.costing_id AND tc.tax_code_id = cl.tax_code_id AND tc.rate_percent > 0
   AND NOT cl.is_disbursement AND cl.upstream_vat_amount IS NULL
   -- Our VAT is still counted in this costing: a second run finds none.
   AND c.total_vat <> (SELECT SUM(CASE WHEN o.is_disbursement THEN ROUND(COALESCE(o.upstream_vat_amount, 0), cur.decimals) ELSE 0 END)
                         FROM costing_line o WHERE o.costing_id = c.costing_id)
   AND (
     EXISTS (SELECT 1 FROM dossier_reconciliation_line rl WHERE rl.costing_line_id = cl.costing_line_id AND rl.actual_ttc > 0)
     OR ROUND(cl.qty * cl.unit_cost, cur.decimals) < (
          SELECT SUM(COALESCE(crl.settled_amount, ROUND(crl.budget_amount * (1 + COALESCE(crl.vat_percent, 0) / 100), cur.decimals)))
            FROM cash_request_line crl
            JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
           WHERE crl.costing_line_id = cl.costing_line_id
             AND cr.status IN ('SUBMITTED', 'VALIDATED', 'APPROVED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED_SHORT', 'JUSTIFIED')));

-- Nobody changed these costings: "last changed" keeps the day it had.
ALTER TABLE costing DISABLE TRIGGER trg_costing_updated;

WITH planned AS (
  SELECT c.costing_id,
         SUM(CASE WHEN cl.is_disbursement THEN ROUND(COALESCE(cl.upstream_vat_amount, 0), cur.decimals) ELSE 0 END) AS vat
    FROM costing c
    JOIN currency cur ON cur.code = c.currency
    JOIN costing_line cl ON cl.costing_id = c.costing_id
   GROUP BY c.costing_id
)
UPDATE costing c
   SET paper_totals = CASE
         WHEN c.status = 'DRAFT' THEN NULL
         ELSE COALESCE(c.paper_totals, jsonb_build_object('total_ht', c.total_ht, 'total_vat', c.total_vat, 'total_ttc', c.total_ttc))
       END,
       total_vat = p.vat,
       total_ttc = c.total_ht + p.vat,
       total_ttc_xaf = ROUND((c.total_ht + p.vat) * c.exchange_rate_to_xaf, (SELECT francs.decimals FROM currency francs WHERE francs.code = 'XAF'))
  FROM planned p
 WHERE p.costing_id = c.costing_id
   -- Only where our VAT was counted: a total that never had any is left alone.
   AND EXISTS (SELECT 1 FROM costing_line cl JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id
                WHERE cl.costing_id = c.costing_id AND NOT cl.is_disbursement AND tc.rate_percent > 0)
   AND c.total_vat <> p.vat;

ALTER TABLE costing ENABLE TRIGGER trg_costing_updated;

-- The version waiting beside an approved costing (15872): its lines are kept with it.
WITH planned AS (
  SELECT v.costing_version_id,
         SUM(CASE WHEN (l.line ->> 'is_disbursement')::boolean THEN COALESCE((l.line ->> 'upstream_vat_amount')::numeric, 0) ELSE 0 END) AS vat
    FROM costing_version v
   CROSS JOIN LATERAL jsonb_array_elements(v.lines) AS l(line)
   WHERE v.status = 'PENDING'
   GROUP BY v.costing_version_id
)
UPDATE costing_version v
   SET total_vat = p.vat,
       total_ttc = v.total_ht + p.vat,
       total_ttc_xaf = ROUND((v.total_ht + p.vat) * c.exchange_rate_to_xaf, (SELECT francs.decimals FROM currency francs WHERE francs.code = 'XAF'))
  FROM planned p, costing c
 WHERE p.costing_version_id = v.costing_version_id AND c.costing_id = v.costing_id
   AND v.total_vat <> p.vat;
