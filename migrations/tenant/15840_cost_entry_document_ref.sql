-- ============================================================================
-- TENANT DB: 15840 a cost on a file names the paper it comes from.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   cost_entry
-- 0463   cost_entry.source_ref, unique
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- `source_ref` is an automatic recorder's own key ("fuel_log:<id>"), unique so
-- that running it twice records one cost. Since 15530 the document a person
-- types went into it as well, and one document may cover several costs: a sheet
-- of two lines from the same bill was refused by the unique index, and so was a
-- reconciliation settling two of its lines.
--
--   cost_entry.document_ref   the paper a person names for the cost (a bill's
--                             number, a receipt's). As many costs as need it
--                             may name the same one.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A cost recorded before this keeps its reference in
-- `source_ref`.
--
-- DOWN
-- ALTER TABLE cost_entry DROP COLUMN IF EXISTS document_ref;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'cost_entry' AND column_name = 'document_ref';
-- ============================================================================

ALTER TABLE cost_entry ADD COLUMN IF NOT EXISTS document_ref text;

COMMENT ON COLUMN cost_entry.document_ref IS
  'The paper a person names for this cost: a bill''s number, a receipt''s (15840). Not unique. An automatic recorder''s own key is source_ref.';
