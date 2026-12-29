-- ============================================================================
-- TENANT DB 16116: a deposit invoice, a cash advance and a procedure can be
-- signed, and then print a code anyone can check (SIG-08, owner decision D5:
-- "any kind of paper, internal ones too").
--
-- The last three papers with a box for our signature that nothing could fill.
-- Nobody is asked to approve them, so whoever may sign for the company does it on
-- the paper's own page.
--
--   setting   how each is signed on screen, as every other paper has it.
--
-- Defaults only: a company that chose keeps its choice. Rerunnable.
-- ============================================================================
INSERT INTO setting (section, key, value)
SELECT 'signature_policy', t.doc_type, jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP')
  FROM (VALUES ('DEPOSIT_INVOICE'), ('REGIE_ADVANCE'), ('SOP_DOCUMENT')) AS t(doc_type)
ON CONFLICT (section, key) DO NOTHING;

-- DOWN
-- DELETE FROM setting WHERE section = 'signature_policy' AND key IN ('DEPOSIT_INVOICE', 'REGIE_ADVANCE', 'SOP_DOCUMENT');
