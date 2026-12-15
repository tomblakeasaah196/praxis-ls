-- ============================================================================
-- TENANT DB: 15270 master-data changes go through Approval Chains (owner
-- decision D1 of 14/12/2026, doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md).
--
-- A sensitive change to a client, a supplier or a corporate entity in LIVE
-- (status and activation, legal name, credit limit, bank account, tax ID,
-- Verify, Block and Unblock, Merge; an entity's status) is written as a
-- PENDING `party_change_request` and decided by the register's approval chain
-- (Control · Approval Chains) instead of the separate maker-checker it had,
-- whose `approve` grant no default role held (audit A-03).
--
-- This file widens the store; the events and their default one-step CEO
-- chains are seed 90991, because a fresh tenant has no roles when the tenant
-- migrations run.
--
--   previous      the values the change replaces, so the approval says
--                 "from ... to ..." (audit A-04)
--   summary       what the Approvals list names it: "Client · Probe SARL ·
--                 Status: Draft to Active" (audit A-05)
--
-- The two CHECKs on party_kind and change_type are DROPPED, not widened: a
-- constraint added to an existing table above 13791 aborts provisioning a new
-- tenant (tests/unit/migration-constraint-ordering.test.js). The allowed
-- values, now with 'corporate_entity' and 'VERIFY', 'BLOCK', 'UNBLOCK', are
-- enforced by the only writer, change-request.service.js (`KIND`,
-- `CHANGE_LABEL`), which refuses anything else with BAD_CHANGE.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS, and the
-- index IF NOT EXISTS.
-- ============================================================================

ALTER TABLE party_change_request
  ADD COLUMN IF NOT EXISTS previous jsonb,
  ADD COLUMN IF NOT EXISTS summary  text;

ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_party_kind_check;
ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_change_type_check;

-- The 360 asks "what is waiting on this record" on every open.
CREATE INDEX IF NOT EXISTS ix_party_change_request_pending
  ON party_change_request (party_kind, party_id) WHERE status = 'PENDING';

-- ============================================================================
-- VERIFY
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'party_change_request'::regclass AND contype = 'c';
--   (expect no party_kind / change_type CHECK)
--
-- DOWN
-- Refuses while a corporate-entity or a new-type request exists: the CHECKs
-- put back would fail under them. Cancel those first.
-- DROP INDEX IF EXISTS ix_party_change_request_pending;
-- ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_party_kind_check
--   CHECK (party_kind IN ('client', 'supplier'));
-- ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_change_type_check
--   CHECK (change_type IN ('BANK_CREATE', 'BANK_UPDATE', 'LEGAL_NAME', 'TAX_REGISTRATION',
--                          'CREDIT_LIMIT', 'STATUS', 'MERGE'));
-- ALTER TABLE party_change_request DROP COLUMN IF EXISTS summary, DROP COLUMN IF EXISTS previous;
-- ============================================================================
