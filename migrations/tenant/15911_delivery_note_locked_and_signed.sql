-- ============================================================================
-- TENANT DB: 15911 a delivery note follows the transit order: locked once it is
-- approved, opened again with a reason, and signed by the client online
-- (rows DEL-01 to DEL-03; owner decisions, 26/12/2026).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0310   delivery_note
-- 10695  its states, and who received the goods
-- 15754  its approval and its sending
-- 15900  the same three columns on the transit order
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A note in a driver's hands could still have its address and its day changed,
-- and nothing else of it could be corrected at all: the only way out was to
-- cancel it and burn a second number. And a client who signed a note online
-- changed nothing: the note stayed Issued, and its containers on the road.
--
--   delivery_note.unlocked_at           when it was last opened again
--   delivery_note.unlock_reason         why, in the words of whoever did, or of
--                                       the client who refused it
--   delivery_note.unlocked_by           who did
--   delivery_note.signature_request_id  the signing request the client answered,
--                                       when they signed online and not on paper
--
-- Two events: `delivery_note.unlocked`, and `delivery_note.refused`, which tells
-- the person who sent it.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- No note is touched. Rerunnable: every statement is guarded.
--
-- DOWN
-- DELETE FROM event_type WHERE key IN ('delivery_note.unlocked', 'delivery_note.refused')
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS signature_request_id
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS unlocked_by
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS unlock_reason
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS unlocked_at
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 4 rows:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND table_name = 'delivery_note'
--    AND (column_name LIKE 'unlock%' OR column_name = 'signature_request_id')
-- ============================================================================

ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS unlocked_at timestamptz;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS unlock_reason text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS unlocked_by uuid;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS signature_request_id uuid;

COMMENT ON COLUMN delivery_note.unlocked_at IS
  'When it was last opened again to be corrected (15911). It keeps its number and is approved and signed again.';
COMMENT ON COLUMN delivery_note.unlock_reason IS
  'Why it was opened again (15911): the words of whoever did, or of the client who refused it.';
COMMENT ON COLUMN delivery_note.signature_request_id IS
  'The signing request the client answered (15911). Empty when they signed on paper.';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('delivery_note.unlocked', 'MOD-32', 'Delivery note opened to be corrected',
  'An approved delivery note was opened again, with a reason. It keeps its number and is approved again.', false, false),
 ('delivery_note.refused', 'MOD-32', 'Delivery note refused by the client',
  'The client declined to sign a delivery note online and said why. The person who sent it is told.', false, false)
ON CONFLICT (key) DO NOTHING;
