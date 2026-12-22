-- ============================================================================
-- SEED (per tenant schema): 9099999 the income tax reference no longer reads
-- "[VERIFY]".
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320  tax_code (code, legal_reference)
-- 9010  the seeded IRPP row (a shipped seed is never edited, and on a FRESH
--       tenant the seeds run after every migration: so this is a seed)
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Payroll's Rates window prints each rate with its legal reference. The IRPP
-- row still carried the note its seed was written with, "[VERIFY]", so a client
-- read our own reminder. It has been verified: the tax authority's guide « Tout
-- savoir sur l'IRPP » (impots.cm, sections 4 and 5) gives the figures this row
-- computes with: 30 % for professional expenses, 500 000 a year, the four bands
-- 10, 15, 25 and 35 %, and the council tax of 10 % on top (its own row).
--
-- Only the words change: no rate, band, date or account. A reference somebody
-- typed themselves is left alone, because only the seeded sentence matches.
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows:
-- SELECT code FROM tax_code WHERE legal_reference LIKE '%[VERIFY]%';
-- ============================================================================

UPDATE tax_code
   SET legal_reference = 'CGI, barème progressif de l''IRPP (DGI, Tout savoir sur l''IRPP)'
 WHERE code = 'IRPP'
   AND legal_reference = 'CGI IRPP barème progressif [VERIFY]';

-- DOWN:
-- UPDATE tax_code SET legal_reference = 'CGI IRPP barème progressif [VERIFY]'
--  WHERE code = 'IRPP' AND legal_reference = 'CGI, barème progressif de l''IRPP (DGI, Tout savoir sur l''IRPP)';
