-- ============================================================================
-- PLATFORM DB — 0133 Claude answers first; DeepSeek leaves the chat chain
-- ============================================================================
--
-- Owner decision, 3 Dec 2026, after the SmartLS CEO's demonstration: Praxis AI
-- runs on Claude Haiku 5.5 (Anthropic), Google Gemini stays as the fallback,
-- and DeepSeek is replaced entirely (tracker F-01, A-08).
--
-- THREE CHANGES, each guarded so a re-run, or a deployment where an operator
-- already chose differently, is left alone:
--
--   1. An `anthropic` credential row: endpoint and model only. The KEY is never
--      in a migration; the owner pastes it himself in the admin console
--      (Integrations, AI providers), where it is encrypted at rest. Until he
--      does, `llm.service.resolveVendor` finds no key, skips Claude and answers
--      from Gemini, so nothing breaks between deploy and key.
--
--   2. Claude becomes the chat primary, but ONLY where the primary is still
--      DeepSeek or nothing was chosen. A deployment whose operator already
--      picked Gemini keeps Gemini.
--
--   3. DeepSeek is deactivated (`is_active = false`), not deleted: its row
--      carries the rotation history, and the usage ledger still names it on
--      every past call. `chat-vendors.js` no longer lists it, so no chain can
--      reach it even if someone reactivates the row.
--
-- The price of a Claude call is not stored here: it has five parts (input,
-- output, cache read, cache write, and a higher card above a 100K-token
-- prompt) that two flat per-1K columns cannot express. It lives in
-- `src/services/ai/claude-pricing.js`.
-- ============================================================================

INSERT INTO ai_vendor_credential (vendor, display_name, endpoint_url, default_model, current_model, is_active)
VALUES ('anthropic', 'Anthropic Claude', 'https://api.anthropic.com', 'claude-haiku-5-5', 'claude-haiku-5-5', true)
ON CONFLICT (vendor) DO NOTHING;

-- Clear DeepSeek's flag first: the partial unique index allows one TRUE row,
-- and it is checked row by row within a statement.
UPDATE ai_vendor_credential
   SET is_chat_primary = false,
       updated_at      = now()
 WHERE vendor = 'deepseek'
   AND is_chat_primary;

UPDATE ai_vendor_credential
   SET is_chat_primary = true,
       updated_at      = now()
 WHERE vendor = 'anthropic'
   AND NOT EXISTS (SELECT 1 FROM ai_vendor_credential WHERE is_chat_primary);

UPDATE ai_vendor_credential
   SET is_active  = false,
       updated_at = now()
 WHERE vendor = 'deepseek'
   AND is_active;

COMMENT ON COLUMN ai_vendor_credential.is_chat_primary IS
  'The one chat vendor llm.service tries first (admin console, Integrations, AI providers, Use as primary). At most one row TRUE (ux_ai_vendor_credential_chat_primary). None flagged = the code default (anthropic, then gemini).';

-- DOWN
-- UPDATE ai_vendor_credential SET is_chat_primary = false WHERE vendor = 'anthropic';
-- UPDATE ai_vendor_credential SET is_active = true, is_chat_primary = true WHERE vendor = 'deepseek';
-- DELETE FROM ai_vendor_credential WHERE vendor = 'anthropic' AND api_key_enc IS NULL;
