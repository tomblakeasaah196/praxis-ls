-- ============================================================================
-- PLATFORM DB: 0157 Praxis AI finds the page in the texts every company reads
-- ============================================================================
--
-- What a question is compared with (doc/DOCUMENT_LIBRARY.md §12, "Praxis AI
-- finds the page"): each page cut into passages of a few sentences
-- (src/modules/vault/reference/reference.passages.js). No words are kept twice:
-- a passage says where it stands on its page.
--
--   terms       its words folded and stemmed, and art:45 where article 45 begins
--   embedding   its meaning, with the model that said it. NULL until the worker
--               has asked for it, once, for every company
--
-- A TABLE OF ITS OWN, and not ai_chunk, on purpose: a release rebuilds that one
-- from the list of texts it ships and removes what is not on it. These texts are
-- on no list; they go with their file, and when a new edition replaces them.
--
-- reference_file.passages_v  the way of cutting its pages were cut with; 0: not yet.
--
-- NO VECTOR INDEX, as in 0151: a few thousand rows, each compared, so none is missed.

CREATE TABLE IF NOT EXISTS platform.reference_passage (
  file_id    uuid NOT NULL REFERENCES platform.reference_file(file_id) ON DELETE CASCADE,
  page       integer NOT NULL CHECK (page > 0),
  part       integer NOT NULL,
  start_at   integer NOT NULL,
  end_at     integer NOT NULL,
  terms      tsvector NOT NULL,
  model      text,
  embedding  vector(1536),
  PRIMARY KEY (file_id, page, part),
  CHECK ((model IS NULL) = (embedding IS NULL))
);
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS passages_v smallint NOT NULL DEFAULT 0;

-- DOWN
-- ALTER TABLE platform.reference_file DROP COLUMN IF EXISTS passages_v;
-- DROP TABLE IF EXISTS platform.reference_passage;
