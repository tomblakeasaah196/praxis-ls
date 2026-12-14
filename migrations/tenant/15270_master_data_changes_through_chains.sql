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
-- chains are seed 909995, because a fresh tenant has no roles when the tenant
-- migrations run.
--
--   party_kind    + 'corporate_entity'
--   change_type   + 'VERIFY', 'BLOCK', 'UNBLOCK'
--   previous      the values the change replaces, so the approval says
--                 "from ... to ..." (audit A-04)
--   summary       what the Approvals list names it: "Client · Probe SARL ·
--                 Status: Draft to Active" (audit A-05)
--
-- Idempotent: each CHECK is dropped if present and added again on THIS
-- schema's table, so live and sandbox each get their own.
-- ============================================================================

ALTER TABLE party_change_request
  ADD COLUMN IF NOT EXISTS previous jsonb,
  ADD COLUMN IF NOT EXISTS summary  text;

ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_party_kind_check;
ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_change_type_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'party_change_request_party_kind_check'
       AND t.relname = 'party_change_request'
       AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_party_kind_check
      CHECK (party_kind IN ('client', 'supplier', 'corporate_entity'));
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'party_change_request_change_type_check'
       AND t.relname = 'party_change_request'
       AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_change_type_check
      CHECK (change_type IN (
        'BANK_CREATE', 'BANK_UPDATE', 'LEGAL_NAME', 'TAX_REGISTRATION',
        'CREDIT_LIMIT', 'STATUS', 'MERGE', 'VERIFY', 'BLOCK', 'UNBLOCK'));
  END IF;
END $$;

-- The 360 asks "what is waiting on this record" on every open.
CREATE INDEX IF NOT EXISTS ix_party_change_request_pending
  ON party_change_request (party_kind, party_id) WHERE status = 'PENDING';

-- ============================================================================
-- VERIFY
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'party_change_request'::regclass AND contype = 'c';
--
-- DOWN
-- Refuses while a corporate-entity or a new-type request exists: narrowing
-- the CHECK under them would fail. Cancel those first.
-- DROP INDEX IF EXISTS ix_party_change_request_pending;
-- ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_change_type_check;
-- ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_party_kind_check;
-- ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_party_kind_check
--   CHECK (party_kind IN ('client', 'supplier'));
-- ALTER TABLE party_change_request ADD CONSTRAINT party_change_request_change_type_check
--   CHECK (change_type IN ('BANK_CREATE', 'BANK_UPDATE', 'LEGAL_NAME', 'TAX_REGISTRATION',
--                          'CREDIT_LIMIT', 'STATUS', 'MERGE'));
-- ALTER TABLE party_change_request DROP COLUMN IF EXISTS summary, DROP COLUMN IF EXISTS previous;
-- ============================================================================
