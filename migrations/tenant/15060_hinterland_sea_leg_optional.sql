-- ============================================================================
-- TENANT — 15060 A road-only Hinterland Transit file can be opened.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310  service_type
-- 0660  service_type_field_set, service_type_field
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Live QA of 08/12/2026: an excavator moving by truck from Cameroon to
-- Mongoumba (CAR) through Garoua-Boulaï could not be opened as a Hinterland
-- Transit file. Step 1 of the wizard demanded a shipping line (the carrier
-- picker offered only airlines, ports and sea carriers, no hauliers) and step 2
-- demanded a port of loading and a port of entry. A road-only transit has none
-- of them, so an operator had to invent a sea leg to open the file, which is
-- exactly what 9092's own rule forbids ("a form that demands them on day one
-- gets fed invented values").
--
-- The owner's decision: on Hinterland Transit the sea leg is optional. The
-- shipping line and both ports stay on the form, filled in when known (or never,
-- for a road-only move). Every other service type keeps its carrier as today.
--
-- ── WHAT ────────────────────────────────────────────────────────────────────
-- 1. service_type.carrier_required_at_create, true by default, so every service
--    type keeps the agreed rule (entity, client, service type and carrier at
--    creation). Hinterland Transit turns it off. The wizard reads it from the
--    service type's form; the server never enforced the carrier at creation
--    (it is not `is_required` on any seeded form), so nothing else changes.
-- 2. Hinterland Transit's `pol` and `entry_port` stop being required, in every
--    version of its form, so editing a file pinned to an older version does not
--    demand them either. Only relaxes; nothing becomes required.
-- 3. Two help texts on this form read as a sentence doing two jobs around a
--    dash; they are rewritten where they still hold the shipped wording.
--
-- Seed 9092 carries the same values for a workspace provisioned after this.

ALTER TABLE service_type
  ADD COLUMN IF NOT EXISTS carrier_required_at_create boolean NOT NULL DEFAULT true;

UPDATE service_type
   SET carrier_required_at_create = false
 WHERE key = 'HINTERLAND_TRANSIT'
   AND carrier_required_at_create;

UPDATE service_type_field f
   SET is_required = false
  FROM service_type_field_set fs
  JOIN service_type st ON st.service_type_id = fs.service_type_id
 WHERE f.service_type_field_set_id = fs.service_type_field_set_id
   AND st.key = 'HINTERLAND_TRANSIT'
   AND f.key IN ('pol', 'entry_port')
   AND f.is_required;

UPDATE service_type_field
   SET help_text_en = 'Filled in when the transport document arrives. Leave blank when opening the file.'
 WHERE help_text_en = 'Filled in when the transport document arrives — leave blank when opening the file.';
UPDATE service_type_field
   SET help_text_fr = 'Renseigné à réception du document de transport. Laissez vide à l''ouverture du dossier.'
 WHERE help_text_fr = 'Renseigné à réception du document de transport — laissez vide à l''ouverture du dossier.';
UPDATE service_type_field
   SET help_text_en = 'The port of entry is not the destination: the cargo continues to the landlocked country.'
 WHERE help_text_en = 'The port of entry is not the destination — the cargo continues to the landlocked country.';

-- DOWN
-- UPDATE service_type_field SET help_text_en = 'The port of entry is not the destination — the cargo continues to the landlocked country.'
--  WHERE help_text_en = 'The port of entry is not the destination: the cargo continues to the landlocked country.';
-- UPDATE service_type_field SET help_text_fr = 'Renseigné à réception du document de transport — laissez vide à l''ouverture du dossier.'
--  WHERE help_text_fr = 'Renseigné à réception du document de transport. Laissez vide à l''ouverture du dossier.';
-- UPDATE service_type_field SET help_text_en = 'Filled in when the transport document arrives — leave blank when opening the file.'
--  WHERE help_text_en = 'Filled in when the transport document arrives. Leave blank when opening the file.';
-- UPDATE service_type_field f SET is_required = true
--   FROM service_type_field_set fs JOIN service_type st ON st.service_type_id = fs.service_type_id
--  WHERE f.service_type_field_set_id = fs.service_type_field_set_id
--    AND st.key = 'HINTERLAND_TRANSIT' AND f.key IN ('pol', 'entry_port');
-- ALTER TABLE service_type DROP COLUMN IF EXISTS carrier_required_at_create;
