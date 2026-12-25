-- ============================================================================
-- TENANT DB: 15855 a quotation keeps its exchange rate, and a line with no VAT
--                  says why.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   invoice, invoice_line
-- 0345   quotation, quotation_line
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Three owner decisions of 22 and 23/12/2026.
--
-- THE RATE (E2E-74). Invoices are in francs. A quotation in euros or dollars
-- could not become one, because nothing said at which rate. The rate is fixed
-- the day the quotation is sent, printed on it, and used by its invoice: the
-- company carries any change until the client answers.
--
--   quotation.fx_rate            what one unit of its currency is worth in
--                                francs, fixed when it was first sent
--   invoice.quotation_id         the quotation the invoice was made from, so
--                                it is checked against that one, at that rate
--
-- THE VAT. The invoice keeps the VAT the client accepted. A service starts at
-- the standard rate, and one sold without VAT needs a written reason, which its
-- approver reads.
--
--   quotation_line.vat_reason    why this service carries no VAT
--   invoice_line.vat_reason      the same, brought from the quotation or
--                                written by Finance before the invoice is posted
--
-- On an invoice an EMPTY reason and none at all are two things. Empty: no VAT
-- was chosen, and why is still owed. None, with no tax code either: nobody said
-- (every line written before this), and the charge's own rule decides, as it
-- always did.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A quotation in another currency sent before this has no rate
-- of its own: one in euros reads the legal parity, any other is sent again or
-- revised, which gives it one.
--
-- DOWN
-- ALTER TABLE invoice DROP COLUMN IF EXISTS quotation_id;
-- ALTER TABLE invoice_line DROP COLUMN IF EXISTS vat_reason;
-- ALTER TABLE quotation_line DROP COLUMN IF EXISTS vat_reason;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS fx_rate;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 4 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND (table_name, column_name) IN (('quotation', 'fx_rate'), ('quotation_line', 'vat_reason'),
--        ('invoice_line', 'vat_reason'), ('invoice', 'quotation_id'));
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS fx_rate numeric(18,8);
ALTER TABLE quotation_line ADD COLUMN IF NOT EXISTS vat_reason text;
ALTER TABLE invoice_line ADD COLUMN IF NOT EXISTS vat_reason text;
ALTER TABLE invoice ADD COLUMN IF NOT EXISTS quotation_id uuid;

COMMENT ON COLUMN quotation.fx_rate IS
  'What one unit of the quotation''s currency is worth in francs, fixed when it was first sent (15855). NULL on a draft, and on a quotation in francs.';
COMMENT ON COLUMN quotation_line.vat_reason IS
  'Why this service carries no VAT (15855). NULL on a taxed line, while the reason is still owed, and on a charge paid for the client, which never carries our VAT.';
COMMENT ON COLUMN invoice_line.vat_reason IS
  'Why this service carries no VAT (15855). Empty: no VAT was chosen and the reason is still owed. NULL with no tax_code_id: nobody said, the charge''s own rule decides.';
COMMENT ON COLUMN invoice.quotation_id IS
  'The quotation this invoice was made from (15855). NULL on one written by hand, which is checked against its file''s accepted quotation.';
