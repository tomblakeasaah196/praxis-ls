-- ============================================================================
-- TENANT DB: 15750 Marks & Numbers is filled by the system on every service.
--
-- WHY (OPS-02)
--
-- 0670 made Marks & Numbers read from the containers, and locked the box, on the
-- services that move containers. An air, rail or warehousing file still offered
-- a box to type in, and a typed value stopped the field updating for good
-- (`marks_numbers_is_manual`). Five printed documents read that text, so the
-- same consignment printed whatever the last person had written.
--
-- THE RULE FROM HERE, ON EVERY SERVICE
--
--   the file has containers     01*20'RF, 02*40'HC
--   it has none, but packages   24*PKG
--   it has neither yet          blank
--
-- Nobody types it. The server writes it (operations/_shared/file-marks.js) each
-- time the containers, the package count or the service of a file change, and
-- passes over anything a form sends for it.
--
-- WHAT THIS CHANGES
--
--   1. The field is read-only, and never required, on every version of every
--      form: nobody could answer it, and a file would be refused for a box with
--      no key.
--   2. Every file is brought in line. One with no container reads its package
--      count; one with containers that somebody had typed over reads them again.
--      A file whose marks already come from its containers is not touched.
--
-- `marks_numbers_is_manual` stays, unused, so a server still running the release
-- before this one keeps working while the new one starts.
--
-- Rerunnable: every statement changes only what is not already so.
-- ============================================================================

UPDATE service_type_field
   SET is_readonly = true, is_required = false
 WHERE (column_name = 'marks_numbers' OR facet_role = 'CARGO_MARKS')
   AND (is_readonly = false OR is_required = true);

WITH boxes AS (
  -- The container tokens, as packages/shared/rules/marks.js prints them: the
  -- registry's own, else worked out from the size and the family.
  SELECT l.dossier_id,
         string_agg(
           lpad(l.qty::text, greatest(2, length(l.qty::text)), '0') || '*' ||
           COALESCE(
             NULLIF(ct.extra ->> 'marks_token', ''),
             CASE WHEN ct.extra ->> 'size' ~ '^[0-9]+' THEN substring(ct.extra ->> 'size' from '^[0-9]+') || '''' ELSE '' END ||
             CASE COALESCE(NULLIF(ct.extra ->> 'family', ''), 'DRY')
               WHEN 'REEFER'     THEN 'RF'
               WHEN 'FLATRACK'   THEN 'FR'
               WHEN 'OPENTOP'    THEN 'OT'
               WHEN 'ISOTANK'    THEN 'TK'
               WHEN 'VENTILATED' THEN 'VT'
               WHEN 'BULK'       THEN 'BU'
               WHEN 'DRY'        THEN CASE WHEN ct.extra ->> 'size' ~* 'HC$' THEN 'HC' ELSE 'DC' END
               ELSE 'DC'
             END),
           ', ' ORDER BY l.seq, ct.sort_order) AS marks
    FROM dossier_container_line l
    JOIN dossier d       ON d.dossier_id = l.dossier_id
    JOIN service_type st ON st.service_type_id = d.service_type_id AND st.captures_containers
    JOIN dictionary_ref ct ON ct.ref_id = l.container_type_ref_id
   WHERE l.qty > 0
   GROUP BY l.dossier_id
), wanted AS (
  SELECT d.dossier_id,
         CASE
           WHEN b.marks IS NOT NULL AND d.marks_numbers_is_manual THEN b.marks
           WHEN b.marks IS NOT NULL THEN COALESCE(d.marks_numbers, b.marks)
           WHEN d.package_count > 0
             THEN lpad(d.package_count::text, greatest(2, length(d.package_count::text)), '0') || '*PKG'
         END AS marks
    FROM dossier d
    LEFT JOIN boxes b ON b.dossier_id = d.dossier_id
)
UPDATE dossier d
   SET marks_numbers = w.marks
  FROM wanted w
 WHERE w.dossier_id = d.dossier_id
   AND d.marks_numbers IS DISTINCT FROM w.marks;

UPDATE dossier SET marks_numbers_is_manual = false WHERE marks_numbers_is_manual;

COMMENT ON COLUMN dossier.marks_numbers IS
  'What the file''s containers, or its packages where it has no container, print as on every document. Written by the system only (15750, operations/_shared/file-marks.js).';
COMMENT ON COLUMN dossier.marks_numbers_is_manual IS
  'No longer read or written since 15750: marks and numbers cannot be typed on any service.';
COMMENT ON COLUMN service_type_field.is_readonly IS
  'The system fills this field in: marks and numbers, on every service (15750). Set by the server from what the field means, never by a request.';

-- DOWN
-- The text somebody had typed over is not kept, so it cannot be put back. The
-- lock can be lifted again on the services that move no container:
--
--   UPDATE service_type_field f SET is_readonly = false
--     FROM service_type_field_set s JOIN service_type st USING (service_type_id)
--    WHERE f.service_type_field_set_id = s.service_type_field_set_id
--      AND NOT st.captures_containers
--      AND (f.column_name = 'marks_numbers' OR f.facet_role = 'CARGO_MARKS');
