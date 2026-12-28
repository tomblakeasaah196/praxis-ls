-- ============================================================================
-- TENANT DB: 15973 A supplier's bill with no purchase order says why.
--
-- Depends on: 0320 (supplier_invoice).
--
-- WHY. A supplier's bill belongs to a purchase order (D12), and the form never
-- asked for one. It now does, and a bill that has none (the rent, a shipping
-- line on credit) says why, with the day it is to be paid.
--
--   supplier_invoice.no_po_reason   one of the codes of
--                                   packages/shared/rules/bill-without-order.js
--   supplier_invoice.no_po_note     the reason in words, when it is OTHER
--
-- Both are NULL on a bill with its order, and on one entered before this: the
-- service asks for the reason when a bill is entered or corrected, so no rule
-- here refuses the older ones.
--
-- DATA. None is touched.
-- ============================================================================

ALTER TABLE supplier_invoice ADD COLUMN IF NOT EXISTS no_po_reason text;
ALTER TABLE supplier_invoice ADD COLUMN IF NOT EXISTS no_po_note   text;

COMMENT ON COLUMN supplier_invoice.no_po_reason IS
  'Why the bill has no purchase order, by its code (15973, packages/shared/rules/bill-without-order.js).';

-- DOWN
-- ALTER TABLE supplier_invoice DROP COLUMN IF EXISTS no_po_note;
-- ALTER TABLE supplier_invoice DROP COLUMN IF EXISTS no_po_reason;
