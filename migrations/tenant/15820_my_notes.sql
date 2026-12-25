-- ============================================================================
-- TENANT DB: 15820 My Notes, a private notebook for each person.
--
-- Depends on: 0100 (app_user), 0300 (employee), 15360 (app_user.archived_at),
-- 14382 (search_fold, used by the search and by nothing here).
--
-- WHAT WAS MISSING. Nobody could jot anything down in the app without it being
-- a task, a message or a note on a record, all of which somebody else reads.
-- Owner request, 25/12/2026: a private notebook, open to everyone, one press
-- from any screen, with starred lines and starred notes.
--
-- ── PRIVATE MEANS THERE IS NO WAY TO ASK FOR SOMEBODY ELSE'S ───────────────
-- user_id is the owner and every statement in notes.repo.js binds it from the
-- session; no route takes a person's id. Nothing here emits an event or an
-- audit row, because the Audit Log is read by administrators and a note's
-- title would be in it.
--
-- ── ONE NOTEBOOK, IN LIVE ───────────────────────────────────────────────────
-- Like user_preference (0507), a note belongs to the person and not to the
-- LIVE or TEST data they had on screen, so it is read and written in the live
-- schema only (req.identityDb). The table also exists in the sandbox schema,
-- as every table does, and stays empty there; a sandbox wipe loses nothing.
--
-- ── THE ID COMES FROM THE DEVICE ────────────────────────────────────────────
-- note_id has no default. The device makes it, so a note written with no
-- network is one note however many times its save is retried, and no answer
-- has to be stored anywhere to recognise the retry (idempotency_key would have
-- kept a copy of the note for 48 hours).
--
-- ── WHAT IS STORED BESIDE THE NOTE ──────────────────────────────────────────
-- label, snippet, body_text, starred_lines and the two tick-box counts are
-- worked out from `doc` by the API at each save (packages/shared
-- schemas/my-note.js `digest`), so the list and the search never open a
-- document. `rev` moves with each save: a second device that saves over an
-- older version is refused, and keeps its words as a second note.
--
-- ── WHEN A NOTE GOES ────────────────────────────────────────────────────────
--   deleted by its owner   in Recently Deleted for 30 days, then for good;
--   its owner has left     90 days after the account closed, then for good
--                          (owner decision). user_note_closure holds the day
--                          the nightly job first saw the account closed, and
--                          not a date read off the employee record, which can
--                          be backdated: the 90 days are always given in full.
--                          An account opened again within them loses nothing.
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_note (
  note_id       uuid        PRIMARY KEY,
  user_id       uuid        NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  title         text        NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  doc           jsonb       NOT NULL,
  label         text        NOT NULL DEFAULT '',
  snippet       text        NOT NULL DEFAULT '',
  body_text     text        NOT NULL DEFAULT '',
  starred_lines jsonb       NOT NULL DEFAULT '[]'::jsonb,
  todo_total    integer     NOT NULL DEFAULT 0,
  todo_done     integer     NOT NULL DEFAULT 0,
  is_starred    boolean     NOT NULL DEFAULT false,
  rev           integer     NOT NULL DEFAULT 1 CHECK (rev > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

COMMENT ON TABLE user_note IS
  'My Notes (15820): one person''s private notes. Read and written by its owner only, in the live schema only, and never audited: the text must not reach the Audit Log.';
COMMENT ON COLUMN user_note.updated_at IS
  'When the words last changed. A star or a restore does not move it, so the list keeps its order.';

-- The list: one person's notes, last written first. The id breaks a tie, so a
-- page never repeats or skips a row.
CREATE INDEX IF NOT EXISTS ix_user_note_list ON user_note (user_id, updated_at DESC, note_id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_user_note_deleted ON user_note (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_note_closure (
  user_id   uuid PRIMARY KEY REFERENCES app_user(user_id) ON DELETE CASCADE,
  closed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE user_note_closure IS
  'My Notes (15820): since when a leaver''s account has been closed, as the nightly job saw it. Their notes are erased 90 days later; the row goes if the account opens again.';

-- DOWN
-- DROP TABLE IF EXISTS user_note_closure;
-- DROP TABLE IF EXISTS user_note;
--
-- This drops everything everybody wrote in My Notes. Take the release that
-- writes to it out first.
