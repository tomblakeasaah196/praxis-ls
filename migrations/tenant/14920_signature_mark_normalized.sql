-- ============================================================================
-- TENANT — 14920 Which saved signatures have been trimmed to the ink.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 14800  signature_mark
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner's review of 4 Dec 2026: a signature printed tiny on the payslip.
-- The image was mostly paper, and the print box fits the image, not the ink.
-- From now on a signature is trimmed to the ink with a small even margin, and
-- white or off-white paper is made transparent, when it is SAVED
-- (services/signatures/mark-normalize.js). The ink's colour is never changed.
--
-- Signatures saved before this need the same treatment once. That happens the
-- first time each one is loaded (my_signature.service): the old row is retired
-- and the trimmed one written beside it, as any change to a mark is, so "what
-- did my signature look like in March" stays answerable. Documents already
-- signed keep the image they printed: each signature snapshots its own.
--
-- `normalized_at` says a row has been through the trim, so it is done once.
-- Null on every row saved before this migration. A row the trim could not
-- improve (no ink found in an old upload) is stamped where it stands and keeps
-- its image: the stamp records that it was checked, the image is untouched.
--
-- No CHECK and no default: a migration above 13791 may not constrain a table
-- it did not create, and a default would mark every old row as done.
-- ============================================================================

ALTER TABLE signature_mark
  ADD COLUMN IF NOT EXISTS normalized_at timestamptz;

COMMENT ON COLUMN signature_mark.normalized_at IS
  'When this signature was trimmed to its ink and its paper made transparent (mark-normalize). Null: saved before 14920 and not yet loaded since. 14920.';

-- ============================================================================
-- VERIFY
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_name = 'signature_mark' AND column_name = 'normalized_at';
--     -- expect one row, timestamp with time zone
--
-- DOWN
--   -- Forgets which signatures were trimmed. The next load of each one trims
--   -- it again, which changes nothing: the trim is idempotent.
--   ALTER TABLE signature_mark DROP COLUMN IF EXISTS normalized_at;
-- ============================================================================
