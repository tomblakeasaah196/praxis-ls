"use strict";

/**
 * Lean access (14950, 4 Dec 2026) changes nobody's access. Proven on Postgres.
 *
 * ── WHAT "NOBODY GAINS OR LOSES ACCESS" MEANS HERE ─────────────────────────
 *
 * For every user in the tenant, the nine rights on every module, resolved the
 * way `requirePermission` resolves them (an OR over the user's roles, read from
 * `permission`), plus the CEO bypass. That set is taken BEFORE and AFTER, and
 * must be equal to the bit.
 *
 * ── ON WHAT DATA ───────────────────────────────────────────────────────────
 *
 * The CI tenant's own rows (the seeded starter roles and their grants, 9021
 * onward, which are the shapes SmartLS started from), PLUS a fixture of the
 * shapes an administrator leaves behind in the matrix: a lone Read, Read and
 * Delete without Create, Approve without Work, Disburse alone, Test alone, a
 * person holding two roles that overlap, a CEO, and a person with no role.
 *
 * ── WHAT RUNS BETWEEN BEFORE AND AFTER ─────────────────────────────────────
 *
 *   1. 14950 itself, again (it must be idempotent, and it writes no grant).
 *   2. For EVERY role and EVERY module whose grant reads as a level (not
 *      Custom), that level is written back through the same function the new
 *      role screen calls. A level must be a lossless name for its ticks: if
 *      writing back "Work" changed a single flag, the screen would be lying
 *      about what it shows, and the first save would change access.
 *   3. A user-form save of every user's own roles, which must not drop the
 *      per-person extras role (setRoles).
 *
 * And separately, the new person page (GET /users/:id/access) must show, for
 * every user and module, exactly the rights the server enforces.
 *
 * Runs inside one transaction that is rolled back, so the CI tenant is left as
 * it was. Needs DATABASE_URL, like every test in this folder.
 */

jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: jest.fn(async () => undefined),
  invalidateGrants: jest.fn(async () => undefined),
}));

// The catalogue lives in the platform schema behind its own pool. Read it
// through the test's client so everything is inside the one transaction, and
// fall back to the grant keys when the platform schema is not in this DB.
let mockClient = null;
jest.mock("../../src/modules/catalogue/catalogue.repo", () => ({
  listModules: async () => {
    // A savepoint, because a failed read inside the test's transaction would
    // abort everything after it (CI's first run: "current transaction is
    // aborted" on every query that followed).
    await mockClient.query("SAVEPOINT catalogue_probe");
    try {
      const { rows } = await mockClient.query(
        "SELECT module_key, group_key, name, sort_order FROM platform.module_catalogue ORDER BY sort_order, module_key",
      );
      await mockClient.query("RELEASE SAVEPOINT catalogue_probe");
      if (rows.length) return rows;
    } catch {
      /* @silent:storage — no platform schema in this database; the grant keys stand in for the catalogue. */
      await mockClient.query("ROLLBACK TO SAVEPOINT catalogue_probe");
    }
    const { rows } = await mockClient.query(
      "SELECT DISTINCT module_key::text AS module_key FROM permission ORDER BY 1",
    );
    return rows.map((r, i) => ({ module_key: r.module_key, group_key: "configure", name: r.module_key, sort_order: i }));
  },
}));

const fs = require("fs");
const path = require("path");
const { access } = require("@praxis/shared");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const MIGRATION = path.join(__dirname, "..", "..", "migrations", "tenant", "14950_lean_access.sql");
const COLS = access.FLAGS.join(", ");

d("lean access changes nobody's access (real schema)", () => {
  let pool;
  let client;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    client = await pool.connect();
    mockClient = client;
  });
  afterAll(async () => {
    if (client) client.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = live, public");
  });
  afterEach(() => client.query("ROLLBACK"));

  /** Every user's effective rights, resolved as rbac.js resolves them. */
  async function effectiveRights() {
    const { rows: users } = await client.query(
      `SELECT u.user_id,
              COALESCE(bool_or(r.code = 'CEO'), false) AS is_ceo,
              COALESCE(array_agg(ur.role_id) FILTER (WHERE ur.role_id IS NOT NULL), '{}') AS role_ids
         FROM app_user u
         LEFT JOIN user_role ur ON ur.user_id = u.user_id
         LEFT JOIN role r ON r.role_id = ur.role_id
        GROUP BY u.user_id ORDER BY u.user_id`,
    );
    const out = {};
    for (const u of users) {
      const { rows } = await client.query(
        `SELECT upper(module_key::text) AS module_key, ${access.FLAGS.map((f) => `bool_or(${f} = true) AS ${f}`).join(", ")}
           FROM permission WHERE role_id = ANY($1::uuid[])
          GROUP BY 1 ORDER BY 1`,
        [u.role_ids],
      );
      const mods = {};
      for (const r of rows) {
        const held = access.FLAGS.filter((f) => r[f] === true);
        if (held.length) mods[r.module_key] = held.join("+");
      }
      out[u.user_id] = { is_ceo: u.is_ceo, modules: mods };
    }
    return out;
  }

  async function fixture() {
    const role = async (name, grants) => {
      const { rows } = await client.query(
        "INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id",
        [`PARITY_${name}_${Math.random().toString(36).slice(2, 8)}`.toUpperCase(), name],
      );
      for (const [mod, flags] of Object.entries(grants)) {
        const f = Object.fromEntries(access.FLAGS.map((k) => [k, flags.includes(k)]));
        await client.query(
          `INSERT INTO permission (role_id, module_key, ${COLS})
           VALUES ($1, $2, ${access.FLAGS.map((_, i) => `$${i + 3}`).join(", ")})`,
          [rows[0].role_id, mod, ...access.FLAGS.map((k) => f[k])],
        );
      }
      return rows[0].role_id;
    };
    const user = async (name, roleIds) => {
      const { rows } = await client.query(
        `INSERT INTO app_user (email, full_name, password_hash, status)
         VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id`,
        [`parity-${name}-${Date.now()}-${Math.random()}@example.test`, name],
      );
      for (const r of roleIds) {
        await client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [rows[0].user_id, r]);
      }
      return rows[0].user_id;
    };
    const odd = await role("Odd", {
      "MOD-51": ["can_read"], // a lone Read: no Export, so Custom
      "MOD-52": ["can_read", "can_delete", "can_export"], // Delete without Work
      "MOD-49": ["can_read", "can_approve", "can_validate", "can_disburse", "can_export"], // the seeded approve shape
      "MOD-64": ["can_test"], // Test alone
      "MOD-46": ["can_disburse"], // Disburse alone
    });
    const levels = await role("Levels", {
      "MOD-51": access.LEVEL_FLAGS.work,
      "MOD-50": access.LEVEL_FLAGS.view,
      "MOD-55": access.LEVEL_FLAGS.approve,
      "MOD-56": access.LEVEL_FLAGS.full,
    });
    const { rows: ceo } = await client.query("SELECT role_id FROM role WHERE code = 'CEO'");
    await user("Two Roles", [odd, levels]);
    await user("One Role", [levels]);
    await user("No Role", []);
    if (ceo[0]) await user("A CEO", [ceo[0].role_id]);
    return { odd, levels };
  }

  it("before and after are identical, for every user, on every module", async () => {
    await fixture();
    const before = await effectiveRights();
    expect(Object.keys(before).length).toBeGreaterThan(3);

    // 1. The migration again: idempotent, and it writes no grant.
    await client.query(fs.readFileSync(MIGRATION, "utf8"));

    // 2. Every grant that reads as a level, written back as that level.
    const grants = require("../../src/modules/security/permission/permission.access");
    const { rows: all } = await client.query(
      `SELECT p.role_id, p.module_key::text AS module_key, ${COLS}
         FROM permission p JOIN role r ON r.role_id = p.role_id
        WHERE upper(r.code) <> 'CEO'`,
    );
    let rewritten = 0;
    for (const g of all) {
      const level = access.levelOf(g);
      if (level === "custom") continue;
      await grants.writeLevel(client, g.role_id, [g.module_key], level);
      rewritten += 1;
    }
    expect(rewritten).toBeGreaterThan(0);

    // 3. A user-form save of every user's roles keeps everything.
    const repo = require("../../src/modules/security/app_user/app_user.repo");
    for (const userId of Object.keys(before)) {
      await repo.setRoles(client, userId, await repo.roleIds(client, userId));
    }

    expect(await effectiveRights()).toEqual(before);
  });

  it("the person page shows exactly what the server enforces", async () => {
    await fixture();
    const rights = await effectiveRights();
    const { getAccess } = require("../../src/modules/security/app_user/app_user.access");
    for (const [userId, want] of Object.entries(rights)) {
      const page = await getAccess(client, userId);
      expect(page.is_ceo).toBe(want.is_ceo);
      for (const m of page.modules) {
        const held = access.FLAGS.filter((f) => m.effective_flags[f]).join("+");
        // A module the catalogue holds and no role grants is absent from `want`.
        expect(held || undefined).toBe(want.modules[String(m.module_key).toUpperCase()]);
      }
    }
  });

  it("extras add to roles, survive a role save, and cannot be handed to someone else", async () => {
    const { levels } = await fixture();
    const { rows: people } = await client.query(
      "SELECT user_id FROM app_user WHERE full_name IN ('One Role', 'No Role') ORDER BY full_name DESC",
    );
    const [one, none] = people.map((p) => p.user_id);
    const accessService = require("../../src/modules/security/app_user/app_user.access");
    const grants = require("../../src/modules/security/permission/permission.access");
    // setExtras opens its own transaction; run its parts inside ours instead.
    const roleOf = async (userId) => {
      await client.query(
        `INSERT INTO role (code, name, personal_user_id) VALUES ($1, 'Own access', $2)`,
        [`PERSONAL_T${Math.random().toString(36).slice(2, 10)}`.toUpperCase(), userId],
      );
      const id = await accessService.personalRoleId(client, userId);
      await client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [userId, id]);
      return id;
    };
    const personal = await roleOf(one);
    await grants.writeLevel(client, personal, ["MOD-17"], "view");

    const page = await accessService.getAccess(client, one);
    const payroll = page.modules.find((m) => String(m.module_key).toUpperCase() === "MOD-17");
    if (payroll) {
      expect(payroll.extra).toBe("view");
      expect(payroll.effective).toBe("view");
    }
    expect(page.roles.map((r) => r.role_id)).toEqual([levels]);

    const repo = require("../../src/modules/security/app_user/app_user.repo");
    await repo.setRoles(client, one, [levels]);
    expect((await accessService.getAccess(client, one)).personal_role_id).toBe(personal);

    await client.query("SAVEPOINT handover");
    await expect(
      client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [none, personal]),
    ).rejects.toThrow(/another person/);
    await client.query("ROLLBACK TO SAVEPOINT handover");
  });

  it("a role's code cannot change, so no role can be renamed into the CEO bypass", async () => {
    const { rows } = await client.query("SELECT role_id FROM role WHERE code = 'CEO'");
    if (!rows[0]) return;
    await client.query("SAVEPOINT rename");
    await expect(
      client.query("UPDATE role SET code = 'NOT_CEO' WHERE role_id = $1", [rows[0].role_id]),
    ).rejects.toThrow(/code cannot change/);
    await client.query("ROLLBACK TO SAVEPOINT rename");
    // A name change is still fine.
    await client.query("UPDATE role SET name = name WHERE role_id = $1", [rows[0].role_id]);
  });
});
