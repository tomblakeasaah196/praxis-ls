-- ============================================================================
-- TENANT — 14930 Lean access: per-person extras, and a role code that holds
-- (owner decisions of 4 Dec 2026; SmartLS tracker I-01, I-02, I-03).
--
-- ── NOTHING HERE CHANGES WHO CAN DO WHAT ──────────────────────────────────
--
-- No `permission`, `user_role`, `user_capability` or `user_scope` row is
-- written, moved or deleted. The access levels the new screens show (No
-- Access, View, Work, Approve, Full) are named sets of the nine `can_*`
-- columns (packages/shared/schemas/access.js), read back from the rows as
-- they stand, so every existing grant keeps its ticks to the bit.
-- tests/integration/lean-access-parity.test.js resolves every user's
-- effective rights before and after this file and requires them equal.
--
-- ── 1. PER-PERSON EXTRAS ARE A ROLE THAT BELONGS TO ONE PERSON ─────────────
--
-- The owner chose "roles, plus a few extras on one person". Extras are stored
-- as a role with `personal_user_id` set, assigned to that person through
-- `user_role` like any other. That is deliberate: `requirePermission` already
-- ORs a person's roles (rbac.js → identity-cache.getGrants), so an extra is
-- enforced by the same code path, the same cache and the same audit trail as
-- every other grant, and middleware/rbac.js is not touched at all. A second
-- table would have meant a second resolution path in the security boundary.
--
-- The role is created the first time an administrator gives that person an
-- extra, and is hidden from every role list and role picker.
--
-- PLAIN COLUMN, NO FOREIGN KEY: `role` is an existing table, and a constraint
-- added to one above 13791 breaks a fresh tenant's sandbox pass
-- (tests/unit/migration-constraint-ordering.test.js). The service owns the
-- rule instead (app_user.access.js), the unique index below keeps it to one
-- personal role per person, and the trigger in §2 keeps it on that person.
-- Accounts are never hard-deleted (they are suspended), so an orphan cannot
-- arise from normal use; one that did would have no members and grant nothing.
-- ============================================================================

ALTER TABLE role ADD COLUMN IF NOT EXISTS personal_user_id uuid;

COMMENT ON COLUMN role.personal_user_id IS
  'Set on the one role that holds a person''s own extra access (14930). Hidden from role lists; assignable only to that person (trigger user_role_personal_owner). NULL on every ordinary role.';

CREATE UNIQUE INDEX IF NOT EXISTS ux_role_personal_user
    ON role(personal_user_id)
 WHERE personal_user_id IS NOT NULL;

-- ── 2. A PERSONAL ROLE CANNOT BE HANDED TO SOMEONE ELSE ─────────────────────
-- The user screen sends a person's role ids; nothing on the screen offers a
-- personal role, but the API takes ids, and a personal role assigned to a
-- second person would quietly give them the first person's extras.
CREATE OR REPLACE FUNCTION user_role_personal_owner() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  owner uuid;
BEGIN
  SELECT r.personal_user_id INTO owner FROM role r WHERE r.role_id = NEW.role_id;
  IF owner IS NOT NULL AND owner <> NEW.user_id THEN
    RAISE EXCEPTION 'role % holds another person''s own access and cannot be assigned to %', NEW.role_id, NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS user_role_personal_owner ON user_role;
CREATE TRIGGER user_role_personal_owner
  BEFORE INSERT OR UPDATE ON user_role
  FOR EACH ROW EXECUTE FUNCTION user_role_personal_owner();

-- ── 3. A ROLE'S CODE NEVER CHANGES ──────────────────────────────────────────
-- `role.code = 'CEO'` is the bypass every permission check in the product
-- honours (middleware/rbac.js; identity-cache derives is_ceo from it). Until
-- now `PATCH /roles/:id`, gated on MOD-67 `edit`, would write any column it
-- was sent, code included: one notch below the permission matrix's `approve`,
-- someone could rename the CEO role's code away and another role's code to
-- CEO. The owner had separately found the field confusing (I-03) and decided
-- it is made from the name once and locked. The service refuses the change
-- with a clear message; this is the floor under it, for every other writer.
CREATE OR REPLACE FUNCTION role_code_locked() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'a role''s code cannot change (role %)', OLD.role_id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.personal_user_id IS DISTINCT FROM OLD.personal_user_id THEN
    RAISE EXCEPTION 'a role cannot become, or stop being, a person''s own access (role %)', OLD.role_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS role_code_locked ON role;
CREATE TRIGGER role_code_locked
  BEFORE UPDATE ON role
  FOR EACH ROW EXECUTE FUNCTION role_code_locked();

-- ============================================================================
-- DOWN
--   DROP TRIGGER IF EXISTS role_code_locked ON role;
--   DROP FUNCTION IF EXISTS role_code_locked();
--   DROP TRIGGER IF EXISTS user_role_personal_owner ON user_role;
--   DROP FUNCTION IF EXISTS user_role_personal_owner();
--   -- Extras would become ordinary (visible) roles; remove them first:
--   DELETE FROM role WHERE personal_user_id IS NOT NULL;
--   DROP INDEX IF EXISTS ux_role_personal_user;
--   ALTER TABLE role DROP COLUMN IF EXISTS personal_user_id;
-- ============================================================================
