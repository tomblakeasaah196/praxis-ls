-- ============================================================================
-- TENANT DB: 14860 Praxis AI access is a role permission, and the monthly cap
-- warns at 80% and stops at 100%. Tracker A-09 and I-08.
--
-- The catalogue half (MOD-78, group monitor) is platform migration 0134.
--
-- ── 1. EVERY EXISTING ROLE KEEPS THE ASSISTANT ─────────────────────────────
--
-- Owner decision, 3 Dec 2026: no special AI switch and no per-person grant.
-- Praxis AI is a line in role permissions:
--
--   can_read            ask, and see the answers, charts and tables
--   can_create/update   the assistant may also prepare changes to confirm
--
-- At launch every role gets all three, so nobody who used the assistant on
-- 3 Dec loses it on deploy; a tenant narrows it from the permission matrix.
-- `role` is joined rather than listed so custom roles are covered too.
--
-- ON CONFLICT DO NOTHING, not DO UPDATE: MOD-78 is new, so no row exists on the
-- first run, and on any later run a row that exists is the tenant's own choice
-- and must not be widened back. A FRESH tenant has no roles yet when tenant
-- migrations run (roles are seeded afterwards, in 9020), so seed 90994 makes
-- the same grant there.
--
-- The old per-person table `ai_access_grant` is left in place and simply no
-- longer read (governance.service canUseFeature). No DROP: it holds history.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-78', true, true, true, false, false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- ── 2. ONE ALERT PER LEVEL PER MONTH ───────────────────────────────────────
--
-- Administrators (MOD-70 holders) are told once when this month's AI spend
-- reaches 80% of the cap and once when it reaches 100%. "Once" has to hold
-- across every API process and every retry, so it is a row, not a memo: the
-- first process to INSERT the (month, level) pair sends the notification and
-- every other one finds the conflict and stays quiet. Raising the cap does not
-- clear the row, so a cap raised and reached again in the same month does not
-- alert twice; the Overview meter shows the state at any time.

CREATE TABLE IF NOT EXISTS ai_budget_alert (
  month       date        NOT NULL,                    -- first day of the month alerted
  level       smallint    NOT NULL CHECK (level IN (80, 100)),
  spent_xaf   numeric(18,2) NOT NULL DEFAULT 0,        -- spend when it fired
  cap_xaf     numeric(18,2),                           -- the cap it was measured against
  sent_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, level)
);

COMMENT ON TABLE ai_budget_alert IS
  'Which monthly AI budget alerts (80% warning, 100% stop) have been sent, one row per month and level (14860).';

-- ── 3. THIS MONTH'S SPEND, CHEAPLY ─────────────────────────────────────────
--
-- The cap is now a calendar-month figure read on every assistant call, and the
-- only ledger index (feature_key, occurred_at) cannot serve a scan by date
-- alone.
CREATE INDEX IF NOT EXISTS ix_aiusage_occurred ON ai_usage_ledger (occurred_at DESC);

-- ============================================================================
-- VERIFY
--   SELECT r.code, p.can_read, p.can_create, p.can_update
--     FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key = 'MOD-78' ORDER BY r.code;      -- one row per role
--   SELECT * FROM ai_budget_alert;                       -- empty until a cap is reached
--
-- DOWN
--   DROP INDEX IF EXISTS ix_aiusage_occurred;
--   DROP TABLE IF EXISTS ai_budget_alert;
--   DELETE FROM permission WHERE module_key = 'MOD-78';
--   -- Without the rows only the CEO can use Praxis AI; restore the API build
--   -- from before this change at the same time.
-- ============================================================================
