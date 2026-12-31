-- ============================================================================
-- TENANT DB: 16370 Ask to Read
-- ============================================================================
--
-- A manager asks people to read a text of Learning, or some of its pages, by a
-- date (doc/DOCUMENT_LIBRARY.md §12). Each of them gets a task; this keeps what was
-- asked and who has read it, whatever becomes of the task afterwards.
--
-- reading_request          one ask
--   shelf, document_id     the text: `included` is in the platform database, `own`
--                          in this one, so neither is a foreign key
--   edition_id             the edition people read when it was asked
--   file_id, page_from/to  some pages, which are those of one file (its French or
--                          its English); null is the whole text, in either language
--   title_en, title_fr     its name then, so the list still says it once it is gone
--   again                  asked because a new edition replaced the one they had to read
--   replaced_at            a later ask, for the new edition, took its place
--   stopped_at             the manager stopped asking
-- reading_request_person   who was asked; read_at when they pressed Mark as Read

CREATE TABLE IF NOT EXISTS reading_request (
  request_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shelf         text NOT NULL CHECK (shelf IN ('included', 'own')),
  document_id   uuid NOT NULL,
  edition_id    uuid NOT NULL,
  file_id       uuid,
  page_from     integer CHECK (page_from > 0),
  page_to       integer,
  title_en      text,
  title_fr      text,
  due_on        date NOT NULL,
  note          text,
  again         boolean NOT NULL DEFAULT false,
  asked_by      uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  replaced_at   timestamptz,
  stopped_at    timestamptz,
  CONSTRAINT reading_request_pages CHECK (
    (file_id IS NULL AND page_from IS NULL AND page_to IS NULL) OR (file_id IS NOT NULL AND page_from IS NOT NULL AND page_to >= page_from)
  )
);
CREATE INDEX IF NOT EXISTS reading_request_of_idx ON reading_request (shelf, document_id);

CREATE TABLE IF NOT EXISTS reading_request_person (
  request_id    uuid NOT NULL REFERENCES reading_request(request_id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  task_id       uuid,
  read_at       timestamptz,
  PRIMARY KEY (request_id, user_id)
);
CREATE INDEX IF NOT EXISTS reading_request_person_to_read_idx ON reading_request_person (user_id) WHERE read_at IS NULL;

-- DOWN
-- DROP TABLE IF EXISTS reading_request_person;
-- DROP TABLE IF EXISTS reading_request;
