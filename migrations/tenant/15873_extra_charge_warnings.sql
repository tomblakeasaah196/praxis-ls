-- ============================================================================
-- TENANT DB: 15873 the warnings before a sea import costs extra, and when it
-- starts to.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0111   event_type
-- 15871  dossier_extra_charge
--
-- ── WHY (owner, 26/12/2026) ─────────────────────────────────────────────────
-- Extra charges are found on the shipping line's bill, when nothing can be done
-- about them any more. Every morning Praxis looks at the open sea imports and
-- tells the person in charge three days before the free time at the port ends,
-- and again on the first day that is paid, with what each extra day costs. The
-- second one also goes to the roles in Also Tell and to the CEO.
--
-- ONCE. `told_step` is the last thing people were told about the file: SOON or
-- PAID. It is emptied when the file is in neither, so a date that moves away and
-- comes back is news again.
--
-- Rerunnable: the columns are guarded, the two events are inserted where they
-- are not.
-- ============================================================================

ALTER TABLE dossier_extra_charge ADD COLUMN IF NOT EXISTS told_step text;
ALTER TABLE dossier_extra_charge ADD COLUMN IF NOT EXISTS told_at timestamptz;

COMMENT ON TABLE dossier_extra_charge IS
  'What a file says about its extra charges and has no other place for (15871), and what people were told about them (15873). One row per file, once there is something to keep.';
COMMENT ON COLUMN dossier_extra_charge.told_step IS
  'What people were last told (15873): SOON, the free time ends within three days, or PAID, every day at the port is charged. Null when nothing is to be said. Written by extra_charge_simulation.warnings alone.';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('extra_charges.free_time_ending', 'MOD-29', 'Free time at the port ends soon',
  'Three days before the containers of a sea import start to cost extra. The person in charge of the file is told.', false, false),
 ('extra_charges.started', 'MOD-29', 'Extra charges have started',
  'The first day the containers of a sea import cost extra. The person in charge, the roles in Also Tell and the CEO are told.', false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key IN ('extra_charges.free_time_ending', 'extra_charges.started');
-- ALTER TABLE dossier_extra_charge DROP COLUMN IF EXISTS told_at;
-- ALTER TABLE dossier_extra_charge DROP COLUMN IF EXISTS told_step;

-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows:
-- SELECT key FROM event_type WHERE key LIKE 'extra_charges.%';
