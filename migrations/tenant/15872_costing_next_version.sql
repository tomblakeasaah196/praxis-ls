-- ============================================================================
-- TENANT DB: 15872 the next version of an approved costing, and the charges the
-- extra-charge simulator writes on one.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   costing                     0200  dictionary_item
-- 12766  costing_approval_snapshot   15870 the simulator's charges
--
-- ── WHY (owner, 26/12/2026) ─────────────────────────────────────────────────
-- 1. AN APPROVED COSTING STAYS AS IT IS. When the day a container leaves the
--    port moves, its extra charges move, and an approved costing no longer says
--    what the file will cost. The only way to correct one was to unlock it,
--    which takes the approved budget away until somebody approves it again: no
--    cash request passes meanwhile. Here the new version waits BESIDE the
--    approved one, which stays in force and keeps funding the file, and takes
--    its place only when it is approved.
--
--    `lines` is the whole sheet as it would be, in the columns of costing_line.
--    One version waits at a time: a newer one replaces it (REPLACED).
--
-- 2. WHICH CHARGE OF THE CATALOGUE EACH EXTRA CHARGE IS. A code of the
--    dictionary moves when somebody changes its direction, so the link is kept
--    by id. Filled by seed 90999998, which also adds the one charge that was
--    missing: the plugging of a reefer.
--
-- Rerunnable: every object is guarded.
--
-- DOWN
-- DROP TABLE IF EXISTS extra_charge_item;
-- DROP TABLE IF EXISTS costing_version;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows:
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = current_schema() AND table_name IN ('costing_version', 'extra_charge_item');
-- ============================================================================

CREATE TABLE IF NOT EXISTS costing_version (
  costing_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  costing_id     uuid NOT NULL REFERENCES costing(costing_id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REPLACED')),
  reason         text NOT NULL,
  lines          jsonb NOT NULL,
  total_ht       numeric(18,2) NOT NULL DEFAULT 0,
  total_vat      numeric(18,2) NOT NULL DEFAULT 0,
  total_ttc      numeric(18,2) NOT NULL DEFAULT 0,
  total_ttc_xaf  numeric(18,2) NOT NULL DEFAULT 0,
  requested_by   uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  decided_at     timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_costing_version_one_waiting
  ON costing_version (costing_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS ix_costing_version_costing
  ON costing_version (costing_id, requested_at DESC);

COMMENT ON TABLE costing_version IS
  'A new version of an approved costing, waiting beside it. The approved sheet stays in force until this one is approved.';

CREATE TABLE IF NOT EXISTS extra_charge_item (
  charge_code         text PRIMARY KEY
                      CHECK (charge_code IN ('DEMURRAGE', 'STORAGE', 'YARD', 'PLUGGING', 'DETENTION')),
  dictionary_item_id  uuid NOT NULL REFERENCES dictionary_item(dictionary_item_id) ON DELETE CASCADE
);

COMMENT ON TABLE extra_charge_item IS
  'The Financial Dictionary charge each extra charge of a sea import is written as on a costing or a quotation.';
