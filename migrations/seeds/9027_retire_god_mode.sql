-- ============================================================================
-- SEED (TENANT DB) — 9027 God Mode (MOD-00B) leaves the tenant app.
--
-- Decision Q3 of the Configure review (doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md,
-- tracker CFG-04, 10/12/2026): God Mode leaves the tenant app completely, and
-- permanent deletion of LIVE data moves to the purge console in the platform
-- console (PRG-01, platform 0142, tenant 15110's purge_log). The page, its
-- /god-mode API, the weekly PIN rotation job and GODMODE_PIN_CRON went in the
-- same change; this removes the rows that pointed at them.
--
-- WHAT GOES
--
--   permission rows for MOD-00B   9021 granted them to CEO and SUPER_ADMIN. The
--                                 module has no routes left, so they grant
--                                 nothing.
--   event_type 'godmode.purge'    9020's row. Nothing can raise it any more, and
--                                 the workflow designer and the notification
--                                 settings offer every event_type row. A
--                                 workflow bound to it cascades (0120);
--                                 event_log, notification and
--                                 immutable_ledger rows carry the key without a
--                                 foreign key and stay as history.
--   the God Mode PIN              app_user.godmode_pin_hash and its two stamps
--                                 (0100, 10712). A credential that unlocks
--                                 nothing should not be kept, even hashed. The
--                                 COLUMNS stay: dropping them buys nothing and
--                                 an earlier release could not boot without
--                                 them.
--
-- WHAT STAYS
--
--   soft_delete and its rows. They were never God Mode's alone: the Audit
--   Log's Restore Queue reads and restores them.
--   immutable_ledger rows with action 'godmode.purge'. They are append-only and
--   are the record that those purges happened.
--
-- WHY A SEED AND NOT A TENANT MIGRATION. 9020 and 9021 insert these rows and
-- are frozen byte for byte (scripts/db/migration-idempotency-baseline.json). On
-- a fresh database every seed runs after every migration, so a migration would
-- delete rows that did not exist yet and 9020/9021 would then create them. A
-- seed that sorts after them runs last on a fresh database and once on an
-- existing one. 9026 is the precedent. The PIN clean-up rides along because it
-- is the same retirement and app_user has no rows when the seeds first run.
--
-- MOD-00B leaves the platform catalogue in platform seed 9180.
-- ============================================================================

-- DESTRUCTIVE: MOD-00B has no screen and no API left (Q3, CFG-04), so its grants grant nothing
DELETE FROM permission WHERE module_key = 'MOD-00B';

-- DESTRUCTIVE: nothing raises godmode.purge any more; ledger and event_log rows keep the key as history
DELETE FROM event_type WHERE key = 'godmode.purge';

UPDATE app_user
   SET godmode_pin_hash = NULL,
       godmode_pin_set_at = NULL,
       godmode_pin_expires_at = NULL
 WHERE godmode_pin_hash IS NOT NULL
    OR godmode_pin_set_at IS NOT NULL
    OR godmode_pin_expires_at IS NOT NULL;

-- DOWN
-- IRREVERSIBLE: God Mode was removed by decision (Q3). Restoring the grants and
-- the event type means re-running 9021's "Stop 22" block and 9020's
-- godmode.purge row after restoring God Mode's code. The PIN hashes are not
-- restorable and are not needed: a CEO sets a new PIN on the restored screen.
