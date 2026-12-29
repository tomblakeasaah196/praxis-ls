-- ============================================================================
-- TENANT DB 16118: the purchase request an order comes from, or why it has none,
-- and why an order was closed before all of it arrived (BIL-13, owner decisions,
-- 29/12/2026).
--
-- Depends on: 0320 (purchase_order, with its pr_id), 10721, 10722.
--
-- purchase_order.no_request_reason  a code of
--                                   packages/shared/rules/order-without-request.js,
--                                   when it names no request. Null on an order
--                                   made before this.
-- purchase_order.no_request_note    the reason in words, when the code is OTHER.
-- purchase_order.closed_reason      why it was closed with what had arrived.
--                                   Null on one that closed by itself: all of it
--                                   arrived and all of it was paid.
-- purchase_order.closed_by, closed_at
--
-- What arrived is not stored on the order: it is worked out from its receipts
-- (src/modules/procurement/order-goods.js), so the two can never disagree.
--
-- Plain columns: a table made before 13791 gains no constraint (its header, and
-- migration-constraint-ordering.test.js). No row is changed. Rerunnable.
-- ============================================================================

ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS no_request_reason text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS no_request_note text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS closed_reason text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS closed_by uuid;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS closed_at timestamptz;
COMMENT ON COLUMN purchase_order.no_request_reason IS
  'Why it comes from no purchase request (16118): a code of order-without-request.js. Null when pr_id says which, and on one made before.';
COMMENT ON COLUMN purchase_order.no_request_note IS 'That reason in words, when the code is OTHER (16118).';
COMMENT ON COLUMN purchase_order.closed_reason IS
  'Why it was closed with what had arrived (16118). Null on one that closed by itself, received and paid in full.';

-- The orders of a request, read on each request of the list.
CREATE INDEX IF NOT EXISTS ix_purchase_order_request ON purchase_order (pr_id) WHERE pr_id IS NOT NULL;

-- VERIFICATION
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = current_schema() AND table_name = 'purchase_order'
--      AND column_name IN ('no_request_reason', 'no_request_note', 'closed_reason', 'closed_by', 'closed_at');
--
-- DOWN
-- DROP INDEX IF EXISTS ix_purchase_order_request;
-- ALTER TABLE purchase_order DROP COLUMN IF EXISTS closed_at;
-- ALTER TABLE purchase_order DROP COLUMN IF EXISTS closed_by;
-- ALTER TABLE purchase_order DROP COLUMN IF EXISTS closed_reason;
-- ALTER TABLE purchase_order DROP COLUMN IF EXISTS no_request_note;
-- ALTER TABLE purchase_order DROP COLUMN IF EXISTS no_request_reason;
