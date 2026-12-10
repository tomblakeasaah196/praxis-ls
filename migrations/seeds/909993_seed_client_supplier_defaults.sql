-- ============================================================================
-- SEED (per tenant schema): 909993 who adds clients and suppliers, for a NEW
-- organisation's default roles. Tracker USR-03, owner decision 10/12/2026.
--
--   Clients (MOD-03)    Sales adds and corrects. Finance and Accountant
--                       correct (a client made by Sales starts as a DRAFT that
--                       Finance completes) but do not add. Operations reads.
--   Suppliers (MOD-04)  Finance adds and corrects, Accountant as before.
--                       Sales and Operations read.
--   Super Admin keeps everything; the CEO bypasses RBAC.
--
-- ONLY A NEW ORGANISATION. 9021 seeded the old split and has run everywhere,
-- so it cannot be edited (check-migration-idempotency). A new seed runs on
-- every existing tenant too, and an existing tenant's grants are the tenant's
-- own: on LIVE they are changed by an administrator from the permission matrix
-- (the lead applies USR-03 there, role by role). So every statement is guarded
-- on the organisation having NO login yet. Seeds run during provisioning,
-- before the first admin is created (provisioning.service createAdmin), so the
-- guard is true exactly once, on the new tenant, and false on every tenant
-- that already has people. `live.app_user` by name: logins only ever live in
-- the live schema, so the sandbox pass asks the same question.
--
-- The rows exist already (9021 inserted them, ON CONFLICT DO NOTHING), so this
-- narrows or widens them in place. A role absent here is untouched.
-- ============================================================================

UPDATE permission p
   SET can_create = v.c, can_read = v.r, can_update = v.u, can_delete = v.d
  FROM role r,
       (VALUES ('MOD-03', 'FINANCE',    false, true, true, false),
               ('MOD-03', 'ACCOUNTANT', false, true, true, false),
               ('MOD-03', 'SALES',      true,  true, true, false),
               ('MOD-03', 'OPERATIONS', false, true, false, false),
               ('MOD-04', 'FINANCE',    true,  true, true, false),
               ('MOD-04', 'SALES',      false, true, false, false),
               ('MOD-04', 'OPERATIONS', false, true, false, false)
       ) AS v(module_key, role_code, c, r, u, d)
 WHERE r.role_id = p.role_id
   AND r.code = v.role_code
   AND p.module_key = v.module_key
   AND NOT EXISTS (SELECT 1 FROM live.app_user);

-- ============================================================================
-- VERIFY (on a freshly provisioned tenant)
--   SELECT r.code, p.module_key, p.can_create, p.can_read, p.can_update, p.can_delete
--     FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key IN ('MOD-03', 'MOD-04') ORDER BY 2, 1;
--
-- DOWN
--   Nothing to undo on an existing tenant (the guard kept it from running).
--   On a new one, restore 9021's split from the permission matrix.
-- ============================================================================
