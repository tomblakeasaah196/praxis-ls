-- ============================================================================
-- TENANT DB 16750: where a client's goods are collected and delivered.
--
-- The places of collection and delivery searched the list of ports. They now
-- have a picker of their own (module door_place), which offers the places
-- already used for the client first. Three things are kept for it:
--
--   client_place                what the driver needs at a client's place: who to
--                               ask for, their phone, the gate or landmark. Filled
--                               in again on the next file that goes there.
--   dossier.place_contacts      the same three answers as they are on ONE file,
--                               by place: changing them there changes only that file.
--   delivery_note.gate_note     the gate or landmark, printed on the note.
--
-- A place is known by its NAME (`place_key`, the name folded as
-- geo_place.query_key is), because that is what a file stores. So a place nobody
-- has put on the map yet keeps its details too, and finds its point the day
-- somebody pins it.
--
-- No unique constraint on (client, place): merging two clients moves every row of
-- the one to the other, and both may have the same place. The newest is read.
--
-- The 13791 rule: the existing tables gain plain columns only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS client_place (
  client_place_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES client_master (client_id) ON DELETE CASCADE,
  place_key       text NOT NULL,
  name            text NOT NULL,
  contact_name    text,
  contact_phone   text,
  gate_note       text,
  updated_by      uuid REFERENCES app_user (user_id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_client_place_client ON client_place (client_id, place_key);

COMMENT ON TABLE client_place IS
  'A place where a client''s goods are collected or delivered, and what the driver needs there (16750).';
COMMENT ON COLUMN client_place.place_key IS
  'The name folded as geo_place.query_key is. Its point on the map, when it has one, is the geo_place row with the same key.';
COMMENT ON COLUMN client_place.gate_note IS 'The gate or landmark, for the driver. Printed on the delivery note.';

ALTER TABLE dossier ADD COLUMN IF NOT EXISTS place_contacts jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN dossier.place_contacts IS
  'Who the driver asks for at each place of this file: {place_key: {contact_name, contact_phone, gate_note}} (16750).';

ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS gate_note text;
COMMENT ON COLUMN delivery_note.gate_note IS 'The gate or landmark at the delivery address, printed on the note (16750).';

-- DOWN
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS gate_note;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS place_contacts;
-- DROP TABLE IF EXISTS client_place;
