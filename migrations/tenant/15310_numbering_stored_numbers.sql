-- ============================================================================
-- TENANT DB — 15310 numbering: the numbers receipts, advances and count sheets
-- take are kept on them, and a series can be given a starting number.
--
-- Settings & Admin audit, 15/12/2026 (DN-04, DN-12, decision D5).
--
-- ── DN-04 ───────────────────────────────────────────────────────────────────
-- A payment receipt (MOD-52) and a proforma advance (MOD-50) each took a number
-- from the statutory series when posted, and neither table had a column to
-- keep it. The series lived only in doc_sequence and in the audit row, so the
-- receipt itself carried no number. Now it does, with a unique index like the
-- invoice's (0498), stored in the same update that posts it.
--
-- ── DN-12 ───────────────────────────────────────────────────────────────────
-- The cash count sheet took a new MOD-09 number every time anyone rendered it
-- and kept none, so the series it shares with bank reconciliations was full of
-- gaps. It now keeps the first one and every later render reuses it, as the
-- reconciliation already did.
--
-- Backfill: the number each receipt, advance and count sheet was given is in
-- the audit row its post or first render wrote. A number is copied back only
-- where it is the only candidate for that row and no other row holds it, so a
-- duplicate in the old data can never stop the unique index below.
--
-- ── D5 ──────────────────────────────────────────────────────────────────────
-- A Super Admin may set a series' starting number while it has issued nothing
-- that year. The starting number is written as doc_sequence.seq = start - 1, so
-- the allocator needs no change, and `start_seq` records it: a series has
-- issued nothing while seq = start_seq - 1 (or seq = 0 with no start set).
-- A plain column, no CHECK: an existing table may only gain plain columns
-- above 13791 (tests/unit/migration-constraint-ordering.test.js). The only
-- writer is numbering_setting.service setStart, which validates the value.
-- ============================================================================

ALTER TABLE payment_receipt ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE advance ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE cash_count ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE doc_sequence ADD COLUMN IF NOT EXISTS start_seq integer;

COMMENT ON COLUMN payment_receipt.doc_number IS
  'The receipt''s number from the MOD-52 series, stored when it is posted (DN-04).';
COMMENT ON COLUMN advance.doc_number IS
  'The advance''s number from the MOD-50 series, stored when it is recorded (DN-04).';
COMMENT ON COLUMN cash_count.doc_number IS
  'The count sheet''s number from the MOD-09 series, taken on the first render and reused (DN-12).';
COMMENT ON COLUMN doc_sequence.start_seq IS
  'The starting number a Super Admin set for this series and year (D5); seq starts at start_seq - 1.';

-- ── Backfill from the audit trail ──────────────────────────────────────────
WITH cand AS (
  SELECT substr(entity_ref, length('payment_receipt:') + 1)::uuid AS id,
         after_json->>'doc_number' AS doc_number
    FROM immutable_ledger
   WHERE action = 'receipt.posted'
     AND entity_ref ~ '^payment_receipt:[0-9a-fA-F-]{36}$'
     AND after_json ? 'doc_number'
), one AS (
  SELECT id, min(doc_number) AS doc_number FROM cand GROUP BY id HAVING count(DISTINCT doc_number) = 1
), uniq AS (
  SELECT o.id, o.doc_number FROM one o
   WHERE (SELECT count(*) FROM one o2 WHERE o2.doc_number = o.doc_number) = 1
)
UPDATE payment_receipt r SET doc_number = u.doc_number
  FROM uniq u
 WHERE r.receipt_id = u.id AND r.doc_number IS NULL
   AND NOT EXISTS (SELECT 1 FROM payment_receipt x WHERE x.doc_number = u.doc_number);

WITH cand AS (
  SELECT substr(entity_ref, length('advance:') + 1)::uuid AS id,
         after_json->>'doc_number' AS doc_number
    FROM immutable_ledger
   WHERE action = 'proforma.paid'
     AND entity_ref ~ '^advance:[0-9a-fA-F-]{36}$'
     AND after_json ? 'doc_number'
), one AS (
  SELECT id, min(doc_number) AS doc_number FROM cand GROUP BY id HAVING count(DISTINCT doc_number) = 1
), uniq AS (
  SELECT o.id, o.doc_number FROM one o
   WHERE (SELECT count(*) FROM one o2 WHERE o2.doc_number = o.doc_number) = 1
)
UPDATE advance a SET doc_number = u.doc_number
  FROM uniq u
 WHERE a.advance_id = u.id AND a.doc_number IS NULL
   AND NOT EXISTS (SELECT 1 FROM advance x WHERE x.doc_number = u.doc_number);

-- A count sheet rendered several times took several numbers: the first one
-- issued is the one it keeps.
WITH cand AS (
  SELECT DISTINCT ON (entity_ref)
         substr(entity_ref, length('cash_count:') + 1)::uuid AS id,
         metadata->>'doc_number' AS doc_number
    FROM immutable_ledger
   WHERE action = 'reconciliation.document_rendered'
     AND entity_ref ~ '^cash_count:[0-9a-fA-F-]{36}$'
     AND metadata ? 'doc_number'
   ORDER BY entity_ref, created_at, ledger_id
), uniq AS (
  SELECT c.id, c.doc_number FROM cand c
   WHERE (SELECT count(*) FROM cand c2 WHERE c2.doc_number = c.doc_number) = 1
)
UPDATE cash_count cc SET doc_number = u.doc_number
  FROM uniq u
 WHERE cc.cash_count_id = u.id AND cc.doc_number IS NULL
   AND NOT EXISTS (SELECT 1 FROM cash_count x WHERE x.doc_number = u.doc_number);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_receipt_doc_number
  ON payment_receipt (doc_number) WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_doc_number
  ON advance (doc_number) WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_count_doc_number
  ON cash_count (doc_number) WHERE doc_number IS NOT NULL;

-- ============================================================================
-- VERIFY
--   SELECT count(*) FILTER (WHERE doc_number IS NULL AND status = 'POSTED_LOCKED') FROM payment_receipt;
--   (posted receipts the audit trail could not number; expect 0 on a clean tenant)
--
-- DOWN
-- DROP INDEX IF EXISTS uq_cash_count_doc_number;
-- DROP INDEX IF EXISTS uq_advance_doc_number;
-- DROP INDEX IF EXISTS uq_payment_receipt_doc_number;
-- ALTER TABLE doc_sequence DROP COLUMN IF EXISTS start_seq;
-- ALTER TABLE cash_count DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE advance DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE payment_receipt DROP COLUMN IF EXISTS doc_number;
-- ============================================================================
