-- ============================================================================
-- TENANT DB: 15330 the Library's vault administrator (audit X-02, D1), and the
-- papers' vault_id indexes the Library's per-row reads need (D-01, X-03).
--
-- Owner decision, 15/12/2026: Super Admin is a vault administrator. It holds
-- Library (MOD-64) `approve`, which shows the Activity view (who opened,
-- downloaded, uploaded what, across the company) and every file's activity,
-- and lets them revoke a signature from the Library. Until today no role held
-- it on a new company, so only the CEO (who bypasses RBAC) saw any of it.
--
--   SUPER_ADMIN    MOD-64 can_approve = true; the rest of its row unchanged
--   CEO            no change: the CEO bypasses RBAC
--
-- Only the approve flag moves, and only on Super Admin's MOD-64 row. A tenant
-- that has no such row (a role it removed) gets none. A FRESH tenant has no
-- roles when tenant migrations run (roles are seeded in 9020), so seed 909995
-- makes the same change there. Idempotent: a second run changes nothing.
-- ============================================================================

UPDATE permission p
   SET can_approve = true
  FROM role r
 WHERE r.role_id = p.role_id
   AND r.code = 'SUPER_ADMIN'
   AND p.module_key = 'MOD-64'
   AND p.can_approve IS DISTINCT FROM true;

-- The Library now reads a register's paper by the file it holds, per row
-- (a client's licence is named "Business Licence / RCCM", not "Client KYC
-- Scan", audit D-01), and Remove asks which record holds a file (X-03). The
-- four registers had no index on vault_id.
CREATE INDEX IF NOT EXISTS ix_client_document_vault ON client_document (vault_id);
CREATE INDEX IF NOT EXISTS ix_supplier_document_vault ON supplier_document (vault_id);
CREATE INDEX IF NOT EXISTS ix_entity_document_vault ON entity_document (vault_id);
CREATE INDEX IF NOT EXISTS ix_employee_document_vault ON employee_document (vault_id);

-- ============================================================================
-- VERIFY
--   SELECT r.code, p.can_approve FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key = 'MOD-64' AND r.code = 'SUPER_ADMIN';   -- true
--
-- DOWN
--   UPDATE permission p SET can_approve = false FROM role r
--    WHERE r.role_id = p.role_id AND r.code = 'SUPER_ADMIN' AND p.module_key = 'MOD-64';
--   DROP INDEX IF EXISTS ix_client_document_vault, ix_supplier_document_vault,
--     ix_entity_document_vault, ix_employee_document_vault;
-- ============================================================================
