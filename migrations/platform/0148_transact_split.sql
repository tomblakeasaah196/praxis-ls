-- ============================================================================
-- PLATFORM DB: 0148 Finance splits into Billing, Payments, Accounting and
-- Treasury (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.2, TRX-20 to 29).
--
-- The top bar files an area by the family most of its screens' modules hold
-- (client/src/app/layout/ribbon-model.ts), so a screen that moves between
-- families moves here, on `group_key`, and not only in the client.
--
-- WHAT MOVES
--   MOD-61  Supplier Invoices (and Goods Received, which shares the key)
--           engage -> transact. Supplier Invoices is Transact › Payments ›
--           Payables (D3). Procurement still votes Engage: Purchase Requests
--           (MOD-62) and Purchase Orders (MOD-60) are two to one.
--
--   MOD-46, MOD-47, MOD-48 and MOD-76 (the Costing group) already moved to
--   `fulfill` in 0147; MOD-48 is a costing module and went with them (§3.2).
--   MOD-49 (Payment Requests and Cash Advances) stays in Transact.
--
-- WHAT IS NEW
--   MOD-82  Treasury: Transfers       transact  (screen in PR 4, §7.2)
--   MOD-83  Treasury: Reconciliation  transact  (screen in PR 4, §7.3)
--
-- Catalogued now so the grants can be set before the screens arrive: tenant
-- migration 15520 copies every MOD-09 grant to MOD-83, so nobody who
-- reconciles today loses it when Reconciliation moves to Treasury, and gives
-- MOD-82 approve to the people who approve payment requests (MOD-49 approve).
--
-- Votes after this (§3.2): Accounting is 3 transact (55, 59, 54) to 2
-- configure (06, 07); Treasury is transact by MOD-53, 82 and 83 to MOD-09.
--
-- The `name` written here is only the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.module_catalogue
   SET group_key = 'transact'
 WHERE module_key = 'MOD-61'
   AND group_key IS DISTINCT FROM 'transact';

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-82', 'transact', 'Treasury: Transfers',
  'Moving the company''s own money between its accounts, through an approval chain.',
  93, false),
 ('MOD-83', 'transact', 'Treasury: Reconciliation',
  'Bank statements matched to the ledger, and cash counts.',
  93, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue
--    WHERE module_key IN ('MOD-61','MOD-82','MOD-83') ORDER BY module_key;
--
-- DOWN
--   Revoke the tenant rows first (tenant 15520 DOWN), then:
--   DELETE FROM platform.module_catalogue WHERE module_key IN ('MOD-82','MOD-83');
--   UPDATE platform.module_catalogue SET group_key = 'engage' WHERE module_key = 'MOD-61';
-- ============================================================================
