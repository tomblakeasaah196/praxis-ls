-- ============================================================================
-- TENANT DB: 15865 a client's advance receipt keeps the shipment it was given for.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0660-0661  the shipment details of a file, and the copy a document keeps
-- 0230       advance
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Every paper a client gets for an operations file now says which shipment it
-- belongs to: the service, the carrier, the transport document, from where to
-- where, arriving when (BIL-14). A paper keeps those facts as they stood the day
-- it was issued, so a reprint after a change of vessel is the paper the client
-- holds. The costing, quotation, invoice, credit note, transit order and
-- delivery note have the column for it since 0661. The advance receipt had none.
--
--   advance.shipment_details_snapshot   what the receipt says of the shipment,
--                                       written when the advance is recorded.
--                                       NULL on one that names no file, and on
--                                       one recorded before this: it prints what
--                                       it always did.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched.
--
-- DOWN
-- ALTER TABLE advance DROP COLUMN IF EXISTS shipment_details_snapshot;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row, jsonb, YES:
-- SELECT data_type, is_nullable FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'advance' AND column_name = 'shipment_details_snapshot';
-- ============================================================================

ALTER TABLE advance ADD COLUMN IF NOT EXISTS shipment_details_snapshot jsonb;

COMMENT ON COLUMN advance.shipment_details_snapshot IS
  'What the receipt says of the shipment, as it stood when the advance was recorded (15865).';
