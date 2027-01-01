-- ============================================================================
-- SEED (per tenant schema): a new company's payment request chains say which
-- step each one is (CST-23).
--
-- Migration 16650 names them on every existing tenant. A fresh provision runs
-- the migrations before the seeds, and the chains and events are made by the
-- seeds, under the names they had before, so they are named again here (this
-- name sorts after 90992, inside the /^90/ tenant-seed glob).
-- ============================================================================

SELECT name_payment_request_steps();

-- DOWN
-- Nothing to undo by hand: a chain is renamed on Control, Approval Chains.
