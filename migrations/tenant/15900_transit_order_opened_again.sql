-- ============================================================================
-- TENANT DB: 15900 a transit order that is approved is locked, and is opened
-- again with a reason (owner decisions, 26/12/2026).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0310   transit_order
-- 15754  its approval and its sending
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- An order the client has in hand could still have three of its fields changed,
-- and the rest could not be corrected at all: the only way out was to cancel it
-- and burn a second number. Now an approved order does not change. Somebody
-- opens it again and says why, it keeps its number, and it is approved and
-- signed again. The client refusing it online is one of the reasons.
--
--   transit_order.unlocked_at     when it was last opened again
--   transit_order.unlock_reason   why, in the words of whoever did, or of the
--                                 client who refused it
--   transit_order.unlocked_by     who did
--
-- Two events: `transit_order.unlocked`, and `transit_order.refused`, which tells
-- the person who sent it.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- No order is touched. Rerunnable: every statement is guarded.
--
-- DOWN
-- DELETE FROM event_type WHERE key IN ('transit_order.unlocked', 'transit_order.refused')
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS unlocked_by
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS unlock_reason
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS unlocked_at
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 3 rows:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND table_name = 'transit_order' AND column_name LIKE 'unlock%'
-- ============================================================================

ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS unlocked_at timestamptz;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS unlock_reason text;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS unlocked_by uuid;

COMMENT ON COLUMN transit_order.unlocked_at IS
  'When it was last opened again to be corrected (15900). It keeps its number and is approved and signed again.';
COMMENT ON COLUMN transit_order.unlock_reason IS
  'Why it was opened again (15900): the words of whoever did, or of the client who refused it.';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('transit_order.unlocked', 'MOD-30', 'Transit order opened to be corrected',
  'An approved transit order was opened again, with a reason. It keeps its number and is approved again.', false, false),
 ('transit_order.refused', 'MOD-30', 'Transit order refused by the client',
  'The client declined to sign a transit order online and said why. The person who sent it is told.', false, false)
ON CONFLICT (key) DO NOTHING;
