-- ============================================================================
-- SEED (per tenant schema): 90999997 the supplier invoice's approval chain starts
-- when the invoice is sent for approval (INV-04, 25/12/2026).
--
-- WHY. The chain started only when an invoice was matched with its purchase
-- order, which no screen offers. It now starts from the Payables list, and
-- Approval Chains says "Starts when:" with this name.
--
-- A company's own wording is left alone: only the seeded name changes. The key
-- stays, so a chain a company built on it goes on working.
--
-- WHY A NEW SEED, NOT AN EDIT TO 9020. That one has run on every tenant and
-- check-migration-idempotency forbids changing it.
--
-- IDEMPOTENT: it looks for the seeded name; a second run finds none.
-- ============================================================================

UPDATE event_type
   SET name = 'Supplier invoice sent for approval'
 WHERE key = 'supplier_invoice.matched'
   AND name = 'Supplier invoice three-way matched';

-- ============================================================================
-- VERIFY
--   SELECT name FROM event_type WHERE key = 'supplier_invoice.matched';
--
-- DOWN
--   -- UPDATE event_type SET name = 'Supplier invoice three-way matched'
--   --  WHERE key = 'supplier_invoice.matched' AND name = 'Supplier invoice sent for approval';
-- ============================================================================
