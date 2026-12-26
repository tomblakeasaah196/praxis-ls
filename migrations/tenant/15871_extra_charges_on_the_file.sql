-- ============================================================================
-- TENANT DB: 15871 what an operations file says about its extra charges.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0660   service_type_field (the form of each service)
-- 0670   dossier_container_line, dossier_container_unit
-- 10695, 10708  delivery_note_container
-- 15870  extra_charge_zone
--
-- ── WHY (owner, 26/12/2026) ─────────────────────────────────────────────────
-- 1. FREE TIME IS ON THE FILE. A shipping line often gives more free days than
--    its tariff, for one client or one bill of lading, and nobody could write it
--    down: every estimate used the tariff. Two numbers, because the line gives
--    two: the days in the port, from unloading, and the days to bring the empty
--    back, from the day it leaves the port. Empty means the tariff's own.
--    They are fields of the form, kept in dossier.details_json like any other.
--
-- 2. THE ESTIMATED GATE-OUT is what the whole estimate turns on, and it moves.
--    It is kept with the file, with the destination when the file's own words do
--    not say it, and the days the empty needs to come back.
--
-- 3. A DELIVERY NOTE SAYS THE CONTAINERS LEFT. Issuing one fills the day its
--    containers left the port, where nobody had. `left_port_on` remembers what
--    the note wrote, so a cancelled note takes back its own date and nobody
--    else's. A box without a number has no row of its own to hold a date, so the
--    note's line is where it is read.
--
-- WHICH FORMS GET THE FIELDS. Sea imports and road transit to a hinterland
-- country, on every version of their form: a file keeps the version it was
-- opened with, and an open file needs the field as much as a new one. An export
-- has no free time in the port of discharge, and by rail the arrival is at a
-- railhead.
--
-- Rerunnable: the table and the column are guarded, the fields are inserted
-- where they are not.
-- ============================================================================

CREATE TABLE IF NOT EXISTS dossier_extra_charge (
  dossier_id   uuid PRIMARY KEY REFERENCES dossier(dossier_id) ON DELETE CASCADE,
  zone_code    text,
  leave_on     date,
  return_days  integer CHECK (return_days IS NULL OR return_days BETWEEN 0 AND 365),
  updated_by   uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE dossier_extra_charge IS
  'What a file says about its extra charges and has no other place for (15871). One row per file, only once somebody saved one.';
COMMENT ON COLUMN dossier_extra_charge.leave_on IS
  'Estimated Gate-Out: the day its containers are expected to leave the port.';
COMMENT ON COLUMN dossier_extra_charge.zone_code IS
  'extra_charge_zone.zone_code chosen by a person. Empty: guessed from the place of delivery.';

ALTER TABLE delivery_note_container ADD COLUMN IF NOT EXISTS left_port_on date;
COMMENT ON COLUMN delivery_note_container.left_port_on IS
  'The day this note said the container left the port (15871). Null where the file already had one.';

INSERT INTO service_type_field (
  service_type_field_set_id, group_code, group_label_fr, group_label_en, group_seq,
  seq, key, label_fr, label_en, help_text_fr, help_text_en,
  data_type, validation_json, is_required, is_client_visible, is_system, width)
SELECT
  a.service_type_field_set_id, a.group_code, a.group_label_fr, a.group_label_en, a.group_seq,
  a.seq + v.step, v.key, v.label_fr, v.label_en, v.help_fr, v.help_en,
  'INTEGER', '{"min":0,"max":365}'::jsonb, false, false, true, 'HALF'
  FROM service_type_field a
  JOIN service_type_field_set fs ON fs.service_type_field_set_id = a.service_type_field_set_id
  JOIN service_type st ON st.service_type_id = fs.service_type_id
 CROSS JOIN (VALUES
    (1, 'free_time_port_days', 'Franchise au port (jours)', 'Free Time in Port (Days)',
     'Les jours gratuits accordés par la compagnie maritime, comptés depuis le déchargement. Vide : ceux de son tarif.',
     'The free days the shipping line agreed, counted from unloading. Empty: those of its tariff.'),
    (2, 'free_time_empty_days', 'Franchise du vide (jours)', 'Free Time for the Empty (Days)',
     'Les jours gratuits pour rendre le conteneur vide, comptés depuis sa sortie du port. Vide : ceux du tarif de la compagnie maritime.',
     'The free days to bring the empty container back, counted from the day it leaves the port. Empty: those of the shipping line''s tariff.')
  ) AS v(step, key, label_fr, label_en, help_fr, help_en)
 WHERE a.column_name = 'ata'
   AND st.captures_containers
   AND ((st.transport_mode = 'SEA' AND st.territory <> 'INTERNATIONAL_EXPORT')
        OR (st.transport_mode = 'ROAD' AND st.territory = 'TRANSIT_HINTERLAND'))
ON CONFLICT (service_type_field_set_id, key) DO NOTHING;

-- DOWN
-- Check first what would be lost:
--   SELECT count(*) FROM dossier WHERE details_json ?| ARRAY['free_time_port_days','free_time_empty_days'];
--   SELECT count(*) FROM dossier_extra_charge;
-- DELETE FROM service_type_field WHERE is_system AND key IN ('free_time_port_days', 'free_time_empty_days');
-- ALTER TABLE delivery_note_container DROP COLUMN IF EXISTS left_port_on;
-- DROP TABLE IF EXISTS dossier_extra_charge;

-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- Two fields on each form of the services above:
-- SELECT st.key, count(*) FROM service_type_field f JOIN service_type_field_set s USING (service_type_field_set_id)
--   JOIN service_type st USING (service_type_id) WHERE f.key LIKE 'free_time_%' GROUP BY 1;
