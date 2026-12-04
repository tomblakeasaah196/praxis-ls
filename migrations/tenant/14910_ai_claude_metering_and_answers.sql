-- ============================================================================
-- TENANT DB — 14910 Praxis AI on Claude: what a question cost, and what an
-- answer showed
-- ============================================================================
--
-- Owner decisions, 3 Dec 2026 (Praxis AI moves to Claude Haiku 5.5):
--   · spend is metered per organisation and per QUESTION, in CFA, and the
--     cost of each question is shown in AI Control;
--   · answers with data show an Overview page (figures and charts) and a Table
--     page (every row), and a reopened conversation shows them again.
--
-- ai_usage_ledger:
--   turn_id             one id per question. A question is several model calls
--                       (each tool round is one), and "what did that question
--                       cost" is the sum of the rows that share it. Nullable:
--                       rows written before this file, and calls that are not
--                       part of an assistant question (drafting a contract,
--                       summarising a call), have none.
--   cache_read_tokens   Claude prompt tokens served from the prompt cache, billed
--                       at a tenth of the input rate.
--   cache_write_tokens  Claude prompt tokens written to the cache, billed at
--                       1.25 times the input rate (5-minute cache).
--   `input_tokens` keeps meaning the WHOLE prompt, cached or not, so the token
--   column reads the same for every vendor; the two new columns say how much of
--   it was cached, which is what makes the cost column explainable.
--
-- ai_message.visuals: the figures, charts and tables an assistant answer showed,
--   as the spec the server drew them from (never a copy of every row: a table
--   is re-read with the person's rights when it is paged or downloaded). Null on
--   a turn that showed none, and on every row written before this file.
--
-- Additive and idempotent. The ledger's append-only trigger fires on UPDATE and
-- DELETE, not on ADD COLUMN, and the new columns default to 0 / NULL, so no
-- existing row is rewritten.
-- ============================================================================

ALTER TABLE ai_usage_ledger ADD COLUMN IF NOT EXISTS turn_id uuid;
ALTER TABLE ai_usage_ledger ADD COLUMN IF NOT EXISTS cache_read_tokens integer NOT NULL DEFAULT 0;
ALTER TABLE ai_usage_ledger ADD COLUMN IF NOT EXISTS cache_write_tokens integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_aiusage_turn ON ai_usage_ledger (turn_id) WHERE turn_id IS NOT NULL;

COMMENT ON COLUMN ai_usage_ledger.turn_id IS
  'One id per assistant question; a question''s cost is the sum of the rows sharing it (AI Control, cost per question).';
COMMENT ON COLUMN ai_usage_ledger.cache_read_tokens IS
  'Prompt tokens read from the prompt cache (Claude), billed at 0.1x the input rate. Included in input_tokens.';
COMMENT ON COLUMN ai_usage_ledger.cache_write_tokens IS
  'Prompt tokens written to the prompt cache (Claude, 5-minute cache), billed at 1.25x the input rate. Included in input_tokens.';

ALTER TABLE ai_message ADD COLUMN IF NOT EXISTS visuals jsonb;

COMMENT ON COLUMN ai_message.visuals IS
  'What an assistant answer showed: figures, charts and table specs (src/services/ai/answer-visuals.js). Rows are re-read with the reader''s rights, never stored here.';

-- DOWN
-- ALTER TABLE ai_message DROP COLUMN IF EXISTS visuals;
-- DROP INDEX IF EXISTS ix_aiusage_turn;
-- ALTER TABLE ai_usage_ledger DROP COLUMN IF EXISTS cache_write_tokens;
-- ALTER TABLE ai_usage_ledger DROP COLUMN IF EXISTS cache_read_tokens;
-- ALTER TABLE ai_usage_ledger DROP COLUMN IF EXISTS turn_id;
