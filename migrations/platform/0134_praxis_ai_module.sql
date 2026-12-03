-- ============================================================================
-- PLATFORM DB: 0134 Praxis AI becomes a module (MOD-78). Tracker A-09.
--
-- Owner decision, 3 Dec 2026: there is no special AI switch and no per-person
-- AI grant. Who may use Praxis AI is a normal line in role permissions, the
-- same matrix every other module uses:
--
--   View            ask questions and see the answers, charts and tables
--   Create or Edit  the assistant may also PREPARE changes (action cards) for
--                   the person to confirm
--
-- In every area the assistant still reads and changes only what the person's
-- role allows there: MOD-78 decides whether they may talk to it at all, never
-- what it may see on their behalf.
--
-- CATALOGUE FIRST, THEN GATE. A key absent from platform.module_catalogue has
-- grants for nobody: the permission matrix is built from GET /catalogue/modules,
-- so without this row the line never appears and every non-CEO user is refused
-- (the 9130 finding). The tenant half, which grants every existing role View,
-- Create and Edit so nobody loses the assistant on deploy, is tenant migration
-- 14840 plus seed 90994 for organisations created after it.
--
-- group_key `monitor` (Overview), beside the Control Tower and My Workspace:
-- the ribbon files an area by the vote of its screens' modules, so this is what
-- keeps /ai under Overview. 0070's guard only admits the six workflow verbs.
--
-- Idempotent: safe to re-run.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-78', 'monitor', 'Praxis AI',
  'Ask Praxis AI questions and see answers, charts and tables (View). Create or Edit also lets it prepare changes for the person to confirm.',
  78, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-78';
--
-- DOWN
-- Leaving the row is inert; deleting it is not. Tenant permission rows key on
-- the module, so revoke them first (tenant 14840 DOWN), then:
--   DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-78';
-- ============================================================================
