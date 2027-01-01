-- 16651_supplier_invoice_is_the_proof.sql
--
-- The supplier's invoice on an operations file (owner's decision of 31/12/2026,
-- INV-61). The usual way: cash is asked for a budget line, paid, then the
-- supplier's invoice is attached to that line as its proof. Payables stays for a
-- supplier who gives credit, on a line no payment request covers. Nothing said
-- which budget line a supplier's invoice was for, so the same cost could be paid
-- by a request and owed again in Payables.
--
--   1. `supplier_invoice_line.costing_line_id`: the budget line it is for.
--      `not_budgeted`: whoever entered it said it is for none; it then waits in
--      the reconciliation's list of costs nobody budgeted, as before.
--   2. `dossier_reconciliation_document_invoice`: one row for a proof that is a
--      supplier's invoice, with whose it is, its number, its date and the VAT it
--      shows for that line. No row: a receipt, or any other paper.
--   3. `dossier_reconciliation_line.vat_recovered` and `vat_booked`: the VAT the
--      last settlement took off the cost of the line (in the currency of the
--      sheet), and what the settlements have put on the VAT account for it (in
--      francs), so one settled again books only the difference. Null: never
--      settled since this migration.
--
-- An existing table may only gain PLAIN columns (the 13791 rule,
-- tests/unit/migration-constraint-ordering.test.js). So `costing_line_id` names
-- its budget line without a foreign key: the service checks it when it is
-- written, and a line its costing has since dropped reads as none. Whose invoice
-- a proof is needs its key (two suppliers made one must carry it along), so it
-- has a table of its own.
--
-- Nothing stored changes. Runs twice without harm.

ALTER TABLE supplier_invoice_line
  ADD COLUMN IF NOT EXISTS costing_line_id uuid,
  ADD COLUMN IF NOT EXISTS not_budgeted boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_supplier_invoice_line_costing_line
  ON supplier_invoice_line (costing_line_id) WHERE costing_line_id IS NOT NULL;
COMMENT ON COLUMN supplier_invoice_line.costing_line_id IS
  'The line of the file''s approved costing this invoice line is for (16651). Plain uuid (13791 rule), checked by the service. Null on an invoice with no file, or for a cost nobody budgeted.';
COMMENT ON COLUMN supplier_invoice_line.not_budgeted IS
  'Whoever entered it said no line of the approved costing is for this (16651). It waits in the reconciliation''s unaccounted list.';

CREATE TABLE IF NOT EXISTS dossier_reconciliation_document_invoice (
  recon_document_id uuid PRIMARY KEY REFERENCES dossier_reconciliation_document(recon_document_id) ON DELETE CASCADE,
  supplier_id       uuid NOT NULL REFERENCES supplier_master(supplier_id),
  supplier_ref      text,
  invoice_date      date,
  vat_amount        numeric(18,2)
);
CREATE INDEX IF NOT EXISTS ix_recon_document_invoice_supplier
  ON dossier_reconciliation_document_invoice (supplier_id);
COMMENT ON TABLE dossier_reconciliation_document_invoice IS
  'A reconciliation paper that is a supplier''s invoice: whose, its number, its date (16651). No row: a receipt or any other paper.';
COMMENT ON COLUMN dossier_reconciliation_document_invoice.vat_amount IS
  'The VAT the supplier''s invoice shows for this line, in the currency of the sheet (16651). Deducted at settlement on a cost of our own.';

ALTER TABLE dossier_reconciliation_line
  ADD COLUMN IF NOT EXISTS vat_recovered numeric(18,2),
  ADD COLUMN IF NOT EXISTS vat_booked numeric(18,2);
COMMENT ON COLUMN dossier_reconciliation_line.vat_recovered IS
  'The VAT the last settlement took off the cost of this line, in the currency of the sheet (16651). Null: not settled since.';
COMMENT ON COLUMN dossier_reconciliation_line.vat_booked IS
  'What the settlements of this line have put on the VAT account, in francs (16651). Null: not settled since.';

-- DOWN
-- ALTER TABLE dossier_reconciliation_line DROP COLUMN IF EXISTS vat_booked, DROP COLUMN IF EXISTS vat_recovered;
-- DROP TABLE IF EXISTS dossier_reconciliation_document_invoice;
-- DROP INDEX IF EXISTS ix_supplier_invoice_line_costing_line;
-- ALTER TABLE supplier_invoice_line DROP COLUMN IF EXISTS not_budgeted, DROP COLUMN IF EXISTS costing_line_id;
