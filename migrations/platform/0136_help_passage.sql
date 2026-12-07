-- ============================================================================
-- PLATFORM DB — 0136 The Help Center's meaning index (doc/HELP_CENTER.md §8.3, §9)
-- ============================================================================
--
-- One vector per piece of Help text: each passage of the guide (doc/manual/*.md)
-- and each line, chapter title and video title of the shipped manifests
-- (doc/manual/videos/*.json), embedded ONCE, by the worker's `help-index`
-- schedule, when the content changes. Once for every tenant: the guide and the
-- videos are the same for all of them (decision 13).
--
-- WHAT IS NOT HERE, ON PURPOSE. No text, no slug, no chapter, and nothing
-- anyone typed. A row is the hash of the text that was embedded, the model that
-- embedded it, and the vector. The running release knows which of its texts has
-- which hash, so a nearest-vector lookup maps back to a passage or a line in
-- memory; a hash nothing in the release says any more is dropped by the next
-- tick. A question a reader asks is embedded for one lookup and kept nowhere
-- (§8.5).
--
-- Unique on (text_hash, model): a new embeddings model re-embeds everything
-- beside the old vectors, and the old ones go once the new ones are in.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS platform.help_passage (
  text_hash   text NOT NULL CHECK (text_hash ~ '^[0-9a-f]{64}$'),
  model       text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 120),
  embedding   vector(1536) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (text_hash, model)
);

-- Cosine distance, the one the lookup orders by (`embedding <=> $1`).
CREATE INDEX IF NOT EXISTS help_passage_embedding_hnsw
  ON platform.help_passage USING hnsw (embedding vector_cosine_ops);

-- DOWN
-- DROP INDEX IF EXISTS platform.help_passage_embedding_hnsw;
-- DROP TABLE IF EXISTS platform.help_passage;
