-- ============================================================================
-- TENANT DB: 15982 the tax compliance certificate under its official name.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 13900, 14030  party_document_type FISCAL_COMPLIANCE (the ACF)
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The list shipped the paper as "Attestation of Fiscal Compliance (Attestation
-- de conformité fiscale)", which is neither its official French name nor the
-- "ACF" everybody calls it by. A company that did not recognise it added the
-- paper again, and its clients were then asked for two (PPL-07). The Account
-- Opening Form already calls it by the name written here.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- Only the name Praxis shipped is changed, and only where the company never
-- renamed it: a name of its own stays. A list that already holds the new name
-- (the company's own second line) is left as it is, so that no list shows two
-- lines with one name. No line is joined, moved, switched off or deleted here,
-- and no client's paper is touched.
--
-- Rerunnable: once renamed, the shipped name is no longer there to match.
--
-- DOWN (manual):
--   UPDATE party_document_type
--      SET name = 'Attestation of Fiscal Compliance (Attestation de conformité fiscale)'
--    WHERE code = 'FISCAL_COMPLIANCE' AND name = 'Tax Compliance Certificate (ACF)';
-- ============================================================================

UPDATE party_document_type t
   SET name = 'Tax Compliance Certificate (ACF)'
 WHERE t.code = 'FISCAL_COMPLIANCE'
   AND t.name = 'Attestation of Fiscal Compliance (Attestation de conformité fiscale)'
   AND NOT EXISTS (
     SELECT 1 FROM party_document_type o WHERE lower(btrim(o.name)) = lower('Tax Compliance Certificate (ACF)')
   );
