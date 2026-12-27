-- ============================================================================
-- TENANT DB: 15860 the lines of seven documents keep the order they were typed in.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   purchase_order_item
-- 0370   outbound_line, work_order_part
-- 0476   purchase_request_line, grn_line, delivery_note_line
-- 10721  goods_received_line
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- These lines were read back in the order of their random ids. A purchase order
-- typed in the order of the supplier's quotation printed in another, a delivery
-- note listed its cargo shuffled, and a form opened again showed the lines
-- where nobody had put them. Quotations, invoices, costings and suppliers'
-- bills have had a line number for a while.
--
--   line_no   its place on the document, from 1. Empty on a line entered before
--             this: those keep the order they have been shown and printed in,
--             which a signed document needs, and come before any line added
--             since.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched.
--
-- DOWN
-- ALTER TABLE purchase_order_item DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE purchase_request_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE goods_received_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE grn_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE delivery_note_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE outbound_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE work_order_part DROP COLUMN IF EXISTS line_no;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 7 rows:
-- SELECT table_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND column_name = 'line_no'
--    AND table_name IN ('purchase_order_item', 'purchase_request_line', 'goods_received_line',
--                       'grn_line', 'delivery_note_line', 'outbound_line', 'work_order_part');
-- ============================================================================

ALTER TABLE purchase_order_item ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE purchase_request_line ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE goods_received_line ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE grn_line ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE delivery_note_line ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE outbound_line ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE work_order_part ADD COLUMN IF NOT EXISTS line_no integer;

COMMENT ON COLUMN purchase_order_item.line_no IS
  'Its place on the order, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN purchase_request_line.line_no IS
  'Its place on the request, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN goods_received_line.line_no IS
  'Its place on the note, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN grn_line.line_no IS
  'Its place on the inbound note, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN delivery_note_line.line_no IS
  'Its place on the note, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN outbound_line.line_no IS
  'Its place on the order, from 1 (15860). Empty on a line entered before: those come first, by id.';
COMMENT ON COLUMN work_order_part.line_no IS
  'Its place on the work order, from 1 (15860). Empty on a part entered before: those come first, by id.';
