-- ============================================================================
-- PLATFORM DB — 0151 Praxis AI's tools, by meaning (doc/AI_KNOWLEDGE.md §7)
-- ============================================================================
--
-- One vector per tool of the assistant's catalogue: what the tool is, the
-- screen it is reached from and the area it belongs to, in English and French
-- (src/services/ai/tool-selection.js `describe`). The worker's `ai-tool-index`
-- schedule embeds each text ONCE, when a release changes it. Once for every
-- tenant: the tools, their screens and the module names ship with the release
-- and are the same for all of them.
--
-- It is what lets a question find a tool none of its words name: a question
-- asked in French, of a tool that is described in English.
--
-- WHAT IS NOT HERE, ON PURPOSE. No text, no tool name, and nothing anyone
-- typed. A row is the hash of the text that was embedded, the model that
-- embedded it, and the vector, as for the Help Center's index (0136). The
-- running release knows which tool has which hash. A question is embedded once
-- for the turn (the same vector the knowledge search uses) and kept nowhere.
--
-- NO VECTOR INDEX, ON PURPOSE. The catalogue is a few hundred rows; the lookup
-- reads them all and is exact (about a millisecond). An approximate index
-- would add a way to miss and nothing else (see retrieval.service.js).
--
-- Unique on (text_hash, model): a new embeddings model re-embeds everything
-- beside the old vectors, and the old ones go once the new ones are in.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS platform.ai_tool_passage (
  text_hash   text NOT NULL CHECK (text_hash ~ '^[0-9a-f]{64}$'),
  model       text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 120),
  embedding   vector(1536) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (text_hash, model)
);

-- DOWN
-- DROP TABLE IF EXISTS platform.ai_tool_passage;
