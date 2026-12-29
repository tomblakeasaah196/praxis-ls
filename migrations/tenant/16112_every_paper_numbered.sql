-- ============================================================================
-- TENANT DB 16112: the papers that had no number get a place to keep one
-- (SIG-08, owner decision, 29/12/2026: "bring all documents to have a
-- numbering").
--
-- A work order, a trip sheet, a stock count, a warehouse receipt and a procedure
-- printed the first letters of their record's id. Each now takes a number from
-- its own series when it is created (services/documents/record-number.js).
--
-- Structure only: the records already there keep the reference they have always
-- printed. A procedure's versions share one number, so its index has the version.
-- Rerunnable.
-- ============================================================================

ALTER TABLE work_order     ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE fleet_dispatch ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE cycle_count    ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE grn_inbound    ADD COLUMN IF NOT EXISTS doc_number text;
ALTER TABLE sop_document   ADD COLUMN IF NOT EXISTS doc_number text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_work_order_doc_number     ON work_order (doc_number)     WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_fleet_dispatch_doc_number ON fleet_dispatch (doc_number) WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cycle_count_doc_number    ON cycle_count (doc_number)    WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_grn_inbound_doc_number    ON grn_inbound (doc_number)    WHERE doc_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sop_document_doc_number   ON sop_document (doc_number, version_no) WHERE doc_number IS NOT NULL;

-- VERIFY
--   SELECT table_name FROM information_schema.columns
--    WHERE table_schema = current_schema() AND column_name = 'doc_number'
--      AND table_name IN ('work_order', 'fleet_dispatch', 'cycle_count', 'grn_inbound', 'sop_document');
--
-- DOWN
-- DROP INDEX IF EXISTS uq_sop_document_doc_number;
-- DROP INDEX IF EXISTS uq_grn_inbound_doc_number;
-- DROP INDEX IF EXISTS uq_cycle_count_doc_number;
-- DROP INDEX IF EXISTS uq_fleet_dispatch_doc_number;
-- DROP INDEX IF EXISTS uq_work_order_doc_number;
-- ALTER TABLE sop_document   DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE grn_inbound    DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE cycle_count    DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE fleet_dispatch DROP COLUMN IF EXISTS doc_number;
-- ALTER TABLE work_order     DROP COLUMN IF EXISTS doc_number;
