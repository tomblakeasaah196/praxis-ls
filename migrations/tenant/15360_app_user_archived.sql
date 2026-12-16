-- ============================================================================
-- TENANT DB: 15360 a user can be removed (owner decision D6 of 15/12/2026,
-- doc/CONTROL_AUDIT_2026-12-15.md, U-03).
--
-- Before this nobody could remove a user: only Suspend, so a person who left
-- stayed in every list, count and picker for good. The owner's rule:
--
--   never signed in   Remove deletes them (app_user.service removeUser);
--   has signed in     Remove ARCHIVES them: signed out, their account
--                     suspended, hidden from the user list and the pickers,
--                     their name kept on every record and in the Audit Log,
--                     and Restore brings them back.
--
-- Archived is this one plain column, with the status SUSPENDED, so every check
-- that already refuses a non-active account (sign-in, refresh, the pickers that
-- list active people) refuses an archived one with no change. A plain column
-- because an existing table may not gain a constraint above 13791
-- (tests/unit/migration-constraint-ordering.test.js); the service is the only
-- writer.
-- ============================================================================

ALTER TABLE app_user ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS archived_by uuid;

-- DOWN
-- ALTER TABLE app_user DROP COLUMN IF EXISTS archived_by;
-- ALTER TABLE app_user DROP COLUMN IF EXISTS archived_at;
