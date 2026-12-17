-- ============================================================================
-- TENANT: 15460 Departments follow TEST and LIVE like everything else.
-- LIVE departments are copied ONE WAY into the sandbox; nothing travels back.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0110   scope (the department tree), user_scope
-- 0490   departments are scopes (employee.scope_id, no FK)
-- 14250  sandbox_copy_from_live(), the same one-way copy for employees
-- 14940  scope.head_employee_id
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Review of 16 Dec 2026 (ORG-01). People and their manager follow the mode,
-- but the department boxes were read and written on the LIVE schema whatever
-- the mode: `scope` was treated as identity data. A department added in TEST
-- landed on LIVE, empty, because the people moved into it were TEST copies.
--
-- From here the department tree is business data in each schema, the way
-- employees have been since 14250: the Organisation chart, the department
-- pickers and every department write run on the env-selected schema
-- (src/modules/security/scope/scope.routes.js). TEST starts with LIVE's
-- departments under the SAME ids, so a TEST employee whose `scope_id` names a
-- live department still finds it, and adds its own beside them.
--
-- WHAT STAYS LIVE. Who is placed in a unit for access (`user_scope`), the
-- closure that decides who may act on a scoped approval step
-- (identity-cache.getUserScopeClosure) and approval routing still read
-- `live.scope`: access is identity data and must not change with a toggle. A
-- department that exists only in TEST therefore grants nobody anything.
--
-- ── ONE WAY, LIVE WINS ──────────────────────────────────────────────────────
-- A trigger on `live.scope` copies every live write into `sandbox.scope`; on
-- the sandbox table the same trigger returns at once. A TEST edit to a copied
-- department stands until that department next changes in LIVE. A live delete
-- removes the copy only while it is still a copy (`copied_from_live_at` set): a
-- department TEST has taken over is left to TEST. A sandbox problem never fails
-- a live write: it becomes a WARNING and the next deploy's backfill retries.
--
-- ── A TEST DEPARTMENT NEVER BLOCKS A REAL ONE ───────────────────────────────
-- `(entity_id, code)` is unique. A TEST-made department holding a real one's
-- code gives it up and keeps it with "-T", the suffix 14250 uses for TEST
-- matricules and company codes.
--
-- Rerunnable: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE throughout. Nothing
-- existing is constrained (the 13791 rule): the new column is nullable with no
-- default and no CHECK.
-- ============================================================================

ALTER TABLE scope ADD COLUMN IF NOT EXISTS copied_from_live_at timestamptz;

COMMENT ON COLUMN scope.copied_from_live_at IS
  'Sandbox only: when this department was last copied from the live one with the same id (15460). NULL in live, and NULL on a department made in TEST or taken over by TEST. The next live change overwrites a copy.';

-- ── 1. The trigger: every live department write, copied ────────────────────
CREATE OR REPLACE FUNCTION sandbox_follow_live_scope() RETURNS trigger
LANGUAGE plpgsql
SET lock_timeout = '2s'
AS $fn$
DECLARE
  rec jsonb;
BEGIN
  -- One way. The same trigger sits on sandbox.scope, and there it stops.
  IF TG_TABLE_SCHEMA <> 'live' THEN
    RETURN NULL;
  END IF;
  IF to_regclass('sandbox.scope') IS NULL THEN
    RETURN NULL;
  END IF;

  BEGIN
    IF TG_OP = 'DELETE' THEN
      -- DESTRUCTIVE: removes only the SANDBOX copy of a department live has just deleted, at runtime; running this migration deletes nothing
      DELETE FROM sandbox.scope
       WHERE scope_id = OLD.scope_id
         AND copied_from_live_at IS NOT NULL;
      RETURN NULL;
    END IF;

    rec := to_jsonb(NEW) || jsonb_build_object('copied_from_live_at', now());

    -- A TEST-made department holding this real one's code gives it up.
    UPDATE sandbox.scope s
       SET code = s.code || '-T'
     WHERE s.code = NEW.code
       AND s.entity_id IS NOT DISTINCT FROM NEW.entity_id
       AND s.scope_id <> NEW.scope_id
       AND s.copied_from_live_at IS NULL;

    PERFORM live.sandbox_copy_from_live('scope', 'scope_id', rec, true);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sandbox copy of live.scope % skipped: % (SQLSTATE %)',
      COALESCE(to_jsonb(NEW) ->> 'scope_id', to_jsonb(OLD) ->> 'scope_id'), SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END
$fn$;

CREATE OR REPLACE TRIGGER trg_scope_follow_live
  AFTER INSERT OR UPDATE OR DELETE ON scope
  FOR EACH ROW EXECUTE FUNCTION sandbox_follow_live_scope();

-- ── 2. The backfill: every department live already holds ───────────────────
-- For a sandbox just rebuilt, and for the departments that existed before this
-- migration. Gap-fill only: it never replaces a copy, so a TEST edit survives a
-- deploy and yields only to a live change. Run by
-- src/shared/db/sandbox-live-copy.js after the people backfill (a department
-- names its company, which must be copied first), on every deploy and wipe.
CREATE OR REPLACE FUNCTION sandbox_backfill_scopes_from_live(OUT departments integer)
LANGUAGE plpgsql
AS $fn$
DECLARE
  r record;
BEGIN
  departments := 0;
  IF to_regclass('sandbox.scope') IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    UPDATE sandbox.scope s
       SET code = s.code || '-T'
      FROM live.scope l
     WHERE s.code = l.code
       AND s.entity_id IS NOT DISTINCT FROM l.entity_id
       AND s.scope_id <> l.scope_id
       AND s.copied_from_live_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM live.scope x WHERE x.scope_id = s.scope_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sandbox backfill: freeing real department codes failed: % (SQLSTATE %)', SQLERRM, SQLSTATE;
  END;

  -- Parents before children, so parent_scope_id resolves on the first pass.
  FOR r IN
    WITH RECURSIVE tree AS (
      SELECT s.scope_id, 0 AS depth FROM live.scope s WHERE s.parent_scope_id IS NULL
      UNION
      SELECT c.scope_id, tree.depth + 1
        FROM live.scope c JOIN tree ON c.parent_scope_id = tree.scope_id
       WHERE tree.depth < 32
    )
    SELECT to_jsonb(s) || jsonb_build_object('copied_from_live_at', now()) AS j
      FROM live.scope s
      LEFT JOIN tree t ON t.scope_id = s.scope_id
     ORDER BY COALESCE(t.depth, 99), s.created_at
  LOOP
    BEGIN
      IF live.sandbox_copy_from_live('scope', 'scope_id', r.j, false) THEN
        departments := departments + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'sandbox backfill: department % skipped: % (SQLSTATE %)', r.j ->> 'scope_id', SQLERRM, SQLSTATE;
    END;
  END LOOP;

  -- Second pass: a parent the copier had to clear because it arrived later.
  BEGIN
    UPDATE sandbox.scope s
       SET parent_scope_id = l.parent_scope_id
      FROM live.scope l
     WHERE s.scope_id = l.scope_id
       AND s.copied_from_live_at IS NOT NULL
       AND s.parent_scope_id IS NULL AND l.parent_scope_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM sandbox.scope p WHERE p.scope_id = l.parent_scope_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sandbox backfill: relinking department parents failed: % (SQLSTATE %)', SQLERRM, SQLSTATE;
  END;
END
$fn$;

-- ============================================================================
-- VERIFY (as the tenant role)
--   SELECT * FROM live.sandbox_backfill_scopes_from_live();
--   SELECT count(*) FROM live.scope;                                  -- n
--   SELECT count(*) FROM sandbox.scope WHERE copied_from_live_at IS NOT NULL;  -- n
--   INSERT INTO sandbox.scope (code, name) VALUES ('TONLY', 'Test only') RETURNING scope_id;
--   SELECT count(*) FROM live.scope WHERE code = 'TONLY';             -- 0, always
--
-- DOWN
--   -- Copies already made stay in the sandbox until its next wipe; that is harmless.
--   DROP TRIGGER IF EXISTS trg_scope_follow_live ON scope;
--   DROP FUNCTION IF EXISTS sandbox_backfill_scopes_from_live();
--   DROP FUNCTION IF EXISTS sandbox_follow_live_scope();
--   ALTER TABLE scope DROP COLUMN IF EXISTS copied_from_live_at;
-- ============================================================================
