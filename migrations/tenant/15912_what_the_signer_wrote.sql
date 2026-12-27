-- 15912 · What a client writes as they sign online (DEL-05, owner, 26/12/2026).
--
-- The space for the client's comments and reservations was on the printed
-- delivery note and not on the signing page: somebody who signed online had
-- nowhere to say that a carton was torn.
--
--   signature_party.signer_note   what this person wrote as they signed. It is
--                                 kept with their signature, and the delivery
--                                 note takes it as its reservations.
--
-- PLAIN column on an existing table, reversible, safe to run again.

ALTER TABLE signature_party ADD COLUMN IF NOT EXISTS signer_note TEXT;

COMMENT ON COLUMN signature_party.signer_note IS
  'Comments or reservations this signer typed as they signed. Printed on the papers that keep a space for them (delivery note).';

-- DOWN
-- ALTER TABLE signature_party DROP COLUMN IF EXISTS signer_note;
