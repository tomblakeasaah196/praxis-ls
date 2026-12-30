-- ============================================================================
-- TENANT — 16540 Smart Comms calls: the recording and the transcript of a group
-- (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
--
-- 1. A side is no longer one of two. In a group each person records their own
--    microphone, and their side is their seat: p1, p2, ... The two CHECKs of
--    14010 on `side` go, and the repository holds the same set on every write
--    (vocab.isSide): an existing table may not gain or widen a constraint
--    (tests/unit/migration-constraint-ordering.test.js). comms_call_live_log
--    keeps its own: nothing writes there any more.
--
--    Every time a person comes in is a stay of its own (16530), and a hundred
--    part numbers belong to each: part 3 of the second stay is part_index 103.
--    So a page that was refreshed can never write over the last piece of the one
--    before it, and uq_comms_call_recording_part stays as it is.
--
-- 2. comms_call_recording.voice / voice_ms. Where in the part somebody speaks,
--    as the server heard it before it sent anything: [[from_ms, to_ms, level],
--    ...], and how long that is together. NULL: nobody listened to it (a call of
--    two, and every part before this change), and the part is transcribed whole.
--    [] is a person who said nothing: it is sent to nobody, because a speech
--    service invents sentences in silence.
--
-- 3. comms_call_participant.words_erased_at. When an administrator erased this
--    person's records. Their audio and their lines are gone, the others' words
--    stay, and the transcript says so instead of "not recorded".
--
-- 4. comms_call_participant.removed_at. When the host took this person out, empty
--    again once they came back in. `state` does not keep it: somebody who is
--    called again and does not answer becomes MISSED. Until they are back they do
--    not read what was said on the call.
--
-- 5. comms_call_stay.first_in_room_at. When the page of this stay first came into
--    the room. After its line was cut it goes on with the same stay, and created_at
--    and in_room_at start again, because the clock that notices a dead page counts
--    from them. Its recording began the first time, and a lost first piece can only
--    be missed from there.
--
-- Plain columns, no constraint: the call pipeline is the one writer.
-- ============================================================================

ALTER TABLE comms_call_recording DROP CONSTRAINT IF EXISTS comms_call_recording_side_check;
ALTER TABLE comms_call_transcript DROP CONSTRAINT IF EXISTS comms_call_transcript_side_check;

ALTER TABLE comms_call_recording ADD COLUMN IF NOT EXISTS voice jsonb;
ALTER TABLE comms_call_recording ADD COLUMN IF NOT EXISTS voice_ms integer;
ALTER TABLE comms_call_participant ADD COLUMN IF NOT EXISTS words_erased_at timestamptz;
ALTER TABLE comms_call_participant ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE comms_call_stay ADD COLUMN IF NOT EXISTS first_in_room_at timestamptz;

COMMENT ON COLUMN comms_call_recording.side IS
  'Whose microphone: caller or callee, or in a group the person''s seat (p1, p2, ...). The repository holds the set.';
COMMENT ON COLUMN comms_call_recording.part_index IS
  'From 1. In a group a hundred numbers belong to each stay of a person: (stay - 1) * 100 + n.';
COMMENT ON COLUMN comms_call_recording.voice IS
  'Where in the part somebody speaks: [[from_ms, to_ms, level], ...]. NULL: not measured, transcribed whole. []: nobody spoke, sent to nobody.';
COMMENT ON COLUMN comms_call_recording.voice_ms IS
  'How long the stretches of voice are together; what the speech services'' limits count. NULL: not measured.';
COMMENT ON COLUMN comms_call_transcript.side IS
  'Whose words: caller or callee, or in a group the person''s seat (p1, p2, ...). The repository holds the set.';
COMMENT ON COLUMN comms_call_participant.words_erased_at IS
  'When this person''s audio and lines of this call were erased at their request; the others'' words stay.';
COMMENT ON COLUMN comms_call_participant.removed_at IS
  'When the host took this person out; empty again once they came back in. While it is set they do not read the transcript or the summary.';
COMMENT ON COLUMN comms_call_stay.first_in_room_at IS
  'When the page of this stay first came into the room; in_room_at is the last time, after a line that was cut.';
COMMENT ON COLUMN comms_call_summary.draft_status IS
  'PENDING_REVIEW, SENDING, SENT, DISCARDED; or KEPT: the summary of a call that grew from a one-to-one call, final, on the call''s record only.';

-- ============================================================================
-- VERIFY
--   SELECT conname FROM pg_constraint
--    WHERE conrelid IN ('comms_call_recording'::regclass, 'comms_call_transcript'::regclass)
--      AND conname LIKE '%_side_check';
--   -- no rows
--   SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_schema = current_schema()
--      AND (table_name, column_name) IN (('comms_call_recording','voice'),
--           ('comms_call_recording','voice_ms'),('comms_call_participant','words_erased_at'),
--           ('comms_call_participant','removed_at'),('comms_call_stay','first_in_room_at'));
--   -- five rows
--
-- DOWN
-- Re-adding a CHECK fails while any row holds a side outside the old set, so
-- the group calls' recordings and transcripts have to go first.
--   ALTER TABLE comms_call_stay DROP COLUMN IF EXISTS first_in_room_at;
--   ALTER TABLE comms_call_participant DROP COLUMN IF EXISTS removed_at;
--   ALTER TABLE comms_call_participant DROP COLUMN IF EXISTS words_erased_at;
--   ALTER TABLE comms_call_recording DROP COLUMN IF EXISTS voice_ms;
--   ALTER TABLE comms_call_recording DROP COLUMN IF EXISTS voice;
--   ALTER TABLE comms_call_transcript ADD CONSTRAINT comms_call_transcript_side_check
--     CHECK (side IN ('caller','callee'));
--   ALTER TABLE comms_call_recording ADD CONSTRAINT comms_call_recording_side_check
--     CHECK (side IN ('caller','callee'));
-- ============================================================================
