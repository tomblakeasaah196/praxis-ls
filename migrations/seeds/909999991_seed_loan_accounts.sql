-- ============================================================================
-- SEED (per tenant schema): the headings a loan's accounts sit under (BIL-11).
--
-- Each lender and each borrower gets an account of its own, under the heading
-- of its kind: 162 for a bank loan (seeded since the start), 561 for a credit
-- of a few months, 565 for a discounted bill, 173 for a lease, 4621 for a
-- director, 466 for a company of the group, 168 for any other lender, 271 for
-- the money we lend. Interest is 671 on a loan, 672 on a lease, 675 on a
-- discounted bill, and 771 when it is ours to receive.
--
-- shared/config/finance-accounts.js names them, and ('finance','accounts') lets
-- a company that numbers its chart differently say so. An account the company
-- already has is left exactly as it is, and one is added only when the heading
-- above it is there.
--
-- Rerunnable: ON CONFLICT DO NOTHING.
-- ============================================================================

INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic) VALUES
  ('17', NULL, 'Dettes de location-acquisition', 'Lease debts', 1, 'C', false, false),
  ('46', NULL, 'Associés et groupe', 'Shareholders and group', 4, 'C', false, false),
  ('56', NULL, 'Banques, crédits de trésorerie et d''escompte', 'Short-term bank credit', 5, 'C', false, false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic) VALUES
  ('462', '46', 'Associés, comptes courants', 'Shareholders, current accounts', 4, 'C', false, false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
SELECT * FROM (VALUES
  ('168', '16', 'Autres emprunts et dettes', 'Other loans', 1, 'C', true, false),
  ('173', '17', 'Crédit-bail mobilier', 'Equipment and vehicle leases', 1, 'C', true, false),
  ('271', '27', 'Prêts et créances', 'Loans granted', 2, 'D', true, false),
  ('4621', '462', 'Associés, principal', 'Shareholders, principal', 4, 'C', true, false),
  ('466', '46', 'Groupe, comptes courants', 'Group companies, current accounts', 4, 'C', true, false),
  ('561', '56', 'Crédits de trésorerie', 'Short-term bank loans', 5, 'C', true, false),
  ('565', '56', 'Escompte de crédits ordinaires', 'Discounted bills', 5, 'C', true, false),
  ('672', '67', 'Intérêts dans loyers de location-acquisition', 'Interest in lease payments', 6, 'D', true, false),
  ('675', '67', 'Escomptes des effets de commerce', 'Interest on discounted bills', 6, 'D', true, false),
  ('771', '77', 'Intérêts de prêts et créances diverses', 'Interest received on loans', 7, 'C', true, false)
) AS v(code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
 WHERE EXISTS (SELECT 1 FROM chart_of_accounts p WHERE p.code = v.parent_code)
ON CONFLICT (code) DO NOTHING;

-- DOWN
-- DELETE FROM chart_of_accounts c
--  WHERE c.code IN ('168', '173', '17', '271', '4621', '462', '466', '46', '561', '565', '56', '672', '675', '771')
--    AND NOT EXISTS (SELECT 1 FROM journal_line l WHERE l.account_code = c.code)
--    AND NOT EXISTS (SELECT 1 FROM chart_of_accounts k WHERE k.parent_code = c.code);
