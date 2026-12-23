-- ============================================================================
-- SEED (per tenant schema): 90999991 the HR role works with email (HIR-59;
-- owner decision, 23/12/2026).
--
-- HR could not write to a candidate from Recruitment, because Mail (MOD-72) was
-- given to Super Admin, Management and Sales only (9022). The owner's answer:
-- HR gets the same right as Sales, so the Email button on a candidate works and
-- the Mail screen opens. What a person reads there does not widen: a mailbox is
-- still read only by the people it is shared with.
--
-- An organisation that has already set HR's Mail right keeps its own choice
-- (ON CONFLICT DO NOTHING). Safe to run again.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-72', true, true, true, false, false
  FROM role r
 WHERE r.code = 'HR'
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   DELETE FROM permission p USING role r
--    WHERE r.role_id = p.role_id AND r.code = 'HR' AND p.module_key = 'MOD-72';
