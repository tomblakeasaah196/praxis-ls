-- 16700_delivery_note_goods_are_in_the_containers.sql
--
-- A delivery note for 2 of a file's 4 containers also listed the whole shipment
-- beside them, 8 packages (meeting of 31/12/2026). Its form copied the file's
-- description, packages and weight as a cargo line even when the goods travel
-- in the containers. It no longer does; this takes the copied line off the
-- drafts that already have it.
--
-- WHICH LINES. The one the form copied and nobody touched: the file's own words
-- and the file's own number of packages, not from stock, on a draft that carries
-- containers. A line with another description or another quantity is goods that
-- travel beside the containers, and stays.
--
-- WHICH NOTES. Drafts not approved yet, one waiting for its approval included:
-- its approver reads it as it will print. An approved, issued, delivered or
-- cancelled note is not touched.
--
-- NOTHING IS LOST. What is taken off is kept on the note (`cargo_taken_off`), so
-- DOWN puts it back, and running this again keeps what the first run took.
--
-- DOWN puts the lines back first, then drops the column.

ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS cargo_taken_off jsonb;

COMMENT ON COLUMN delivery_note.cargo_taken_off IS
  'The cargo line copied from the file that 16700 took off this draft, because its goods are in the containers. Null on every other note.';

WITH copied AS (
  SELECT l.delivery_note_line_id, l.delivery_note_id,
         jsonb_build_object('label', l.label, 'qty', l.qty, 'gross_weight_kg', l.gross_weight_kg, 'marks', l.marks, 'line_no', l.line_no) AS line
    FROM delivery_note_line l
    JOIN delivery_note n ON n.delivery_note_id = l.delivery_note_id
    JOIN dossier d ON d.dossier_id = n.dossier_id
   WHERE n.status = 'DRAFT'
     AND n.approval_state IS DISTINCT FROM 'APPROVED'
     AND l.inventory_item_id IS NULL
     AND EXISTS (SELECT 1 FROM delivery_note_container c WHERE c.delivery_note_id = n.delivery_note_id)
     AND btrim(l.label) = btrim(left(btrim(COALESCE(NULLIF(d.commodity_desc, ''), d.commodity)), 500))
     AND l.qty = CASE WHEN d.package_count > 0 THEN d.package_count ELSE 1 END
), kept AS (
  UPDATE delivery_note n
     SET cargo_taken_off = COALESCE(n.cargo_taken_off, '[]'::jsonb) || t.lines
    FROM (SELECT delivery_note_id, jsonb_agg(line) AS lines FROM copied GROUP BY delivery_note_id) t
   WHERE n.delivery_note_id = t.delivery_note_id
)
-- DESTRUCTIVE: the copied lines only, each kept in delivery_note.cargo_taken_off by the statement above
DELETE FROM delivery_note_line l USING copied WHERE l.delivery_note_line_id = copied.delivery_note_line_id;

-- VERIFY
--   SELECT doc_number, status, cargo_taken_off FROM delivery_note WHERE cargo_taken_off IS NOT NULL;
--
-- DOWN
-- INSERT INTO delivery_note_line (delivery_note_id, label, qty, gross_weight_kg, marks, line_no)
--   SELECT n.delivery_note_id, k.label, k.qty, k.gross_weight_kg, k.marks, k.line_no
--     FROM delivery_note n
--    CROSS JOIN LATERAL jsonb_to_recordset(n.cargo_taken_off) AS k(label text, qty numeric, gross_weight_kg numeric, marks text, line_no int)
--    WHERE n.status = 'DRAFT' AND n.approval_state IS DISTINCT FROM 'APPROVED';
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS cargo_taken_off;
