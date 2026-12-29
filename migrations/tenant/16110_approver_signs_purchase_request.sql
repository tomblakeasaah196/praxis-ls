-- ============================================================================
-- TENANT DB 16110: a purchase request can be signed (SIG-08, owner decision,
-- 29/12/2026: whoever approves a paper last signs it, internal papers too).
--
-- Its payload, its ceiling and its rules are in the code (canonical.js,
-- document_vault.types.js, paper-rules.js). This is the company's own menu for
-- it, as 10773 gave the first papers theirs: a stamp, or the person's own drawn
-- signature. Not on paper: it never leaves the company.
--
-- Rerunnable, and a company that has set its own menu keeps it.
-- ============================================================================
INSERT INTO setting (section, key, value) VALUES
  ('signature_policy', 'PURCHASE_REQUEST',
   jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP'))
ON CONFLICT (section, key) DO NOTHING;

-- VERIFY
--   SELECT value FROM setting WHERE section = 'signature_policy' AND key = 'PURCHASE_REQUEST';
--
-- DOWN
-- DELETE FROM setting WHERE section = 'signature_policy' AND key = 'PURCHASE_REQUEST';
