"use strict";

/**
 * Lean access (4 Dec 2026; SmartLS tracker I-01, I-02, I-03).
 *
 * The levels are a way of WRITING the nine ticks, so the one property that
 * matters most is losslessness: a grant that reads as a level must be exactly
 * that level's ticks, or the role screen would show one thing and the server
 * enforce another. Checked here over all 512 combinations of the nine flags.
 * tests/integration/lean-access-parity.test.js proves the same on Postgres,
 * for every user of the CI tenant.
 */

jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: jest.fn(async () => undefined),
  invalidateGrants: jest.fn(async () => undefined),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/catalogue/catalogue.repo", () => ({
  listModules: async () => [
    { module_key: "MOD-51", group_key: "transact", name: "Final Invoice", sort_order: 51 },
    { module_key: "MOD-55", group_key: "transact", name: "Journal Entries", sort_order: 55 },
    { module_key: "MOD-29", group_key: "fulfill", name: "Dossier", sort_order: 29 },
  ],
}));
jest.mock("../../src/modules/security/role_kpi/role_kpi.service", () => ({
  pruneUnreadable: jest.fn(async () => undefined),
}));

const { access } = require("@praxis/shared");
const { audit } = require("../../src/shared/events/emit");

/** A fake pg client: answers by the first matching pattern, records every call. */
function fakeClient(routes = []) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql: String(sql), params });
      for (const [re, answer] of routes) {
        if (re.test(String(sql))) return typeof answer === "function" ? answer(sql, params) : answer;
      }
      return { rows: [], rowCount: 0 };
    }),
  };
}

describe("access levels", () => {
  const combos = [];
  for (let n = 0; n < 2 ** access.FLAGS.length; n += 1) {
    combos.push(Object.fromEntries(access.FLAGS.map((f, i) => [f, Boolean(n & (1 << i))])));
  }

  it("are a ladder: each holds everything the one below it holds", () => {
    for (let i = 1; i < access.LEVELS.length; i += 1) {
      const lower = access.LEVEL_FLAGS[access.LEVELS[i - 1]];
      const upper = access.LEVEL_FLAGS[access.LEVELS[i]];
      for (const f of lower) expect(upper).toContain(f);
      expect(upper.length).toBeGreaterThan(lower.length);
    }
    expect(access.LEVEL_FLAGS.full).toEqual(access.FLAGS);
  });

  it("read back as themselves", () => {
    for (const level of access.CHOICES) expect(access.levelOf(access.flagsFor(level))).toBe(level);
  });

  it("are lossless over all 512 grants: a grant that reads as a level IS that level's ticks", () => {
    let named = 0;
    for (const g of combos) {
      const level = access.levelOf(g);
      if (level === "custom") continue;
      named += 1;
      expect(access.flagsFor(level)).toEqual(g);
    }
    expect(named).toBe(access.CHOICES.length);
  });

  it("give paying a level of its own, without approving or deleting (owner, 31/12/2026)", () => {
    const pay = access.flagsFor("pay");
    expect(pay).toMatchObject({ can_read: true, can_create: true, can_update: true, can_export: true, can_disburse: true });
    expect(pay).toMatchObject({ can_approve: false, can_validate: false, can_delete: false, can_test: false });
    expect(access.LEVELS).not.toContain("pay");
    expect(access.rank("pay")).toBe(-1);
  });

  it("read a missing grant as No Access, and compare strictly the way rbac.js does", () => {
    expect(access.levelOf(null)).toBe("none");
    expect(access.levelOf({ can_read: "true", can_export: true })).toBe("custom");
  });

  it("read the seeded starter shapes the way an administrator would expect", () => {
    // 9021's shapes after 12771 copied Export from Read and Validate/Disburse from Approve.
    expect(access.levelOf({ can_read: true, can_export: true })).toBe("view");
    expect(access.levelOf({ can_read: true, can_create: true, can_update: true, can_export: true })).toBe("work");
    expect(
      access.levelOf({ can_read: true, can_approve: true, can_validate: true, can_disburse: true, can_export: true }),
    ).toBe("custom");
  });

  it("union is the OR rbac.js applies across a person's roles", () => {
    const u = access.union([access.flagsFor("view"), { can_approve: true }, null]);
    expect(u.can_read && u.can_export && u.can_approve).toBe(true);
    expect(u.can_create).toBe(false);
  });
});

describe("role codes are made from the name (I-03)", () => {
  it("upper case, ASCII, words joined", () => {
    expect(access.roleCodeFromName("Équipe finance / trésorerie")).toBe("EQUIPE_FINANCE_TRESORERIE");
  });
  it("never produce the CEO bypass or SUPER_ADMIN, and never clash", () => {
    expect(access.roleCodeFromName("CEO")).toBe("CEO_2");
    expect(access.roleCodeFromName("ceo", ["CEO_2"])).toBe("CEO_3");
    expect(access.roleCodeFromName("Super admin")).toBe("SUPER_ADMIN_2");
    expect(access.roleCodeFromName("Finance", ["finance"])).toBe("FINANCE_2");
  });
  it("still give a code for a name with no letters", () => {
    expect(access.roleCodeFromName("!!!")).toBe("ROLE");
  });
});

describe("the shared write shapes", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  it("take exactly one of modules, family or all", () => {
    expect(access.roleLevel.safeParse({ role_id: id, level: "work", family: "transact" }).success).toBe(true);
    expect(access.roleLevel.safeParse({ role_id: id, level: "full", all: true }).success).toBe(true);
    expect(access.roleLevel.safeParse({ role_id: id, level: "work", modules: ["MOD-51", "MOD-05B"] }).success).toBe(true);
    expect(access.roleLevel.safeParse({ role_id: id, level: "work" }).success).toBe(false);
    expect(access.roleLevel.safeParse({ role_id: id, level: "work", family: "transact", all: true }).success).toBe(false);
    expect(access.roleLevel.safeParse({ role_id: id, level: "admin", all: true }).success).toBe(false);
  });
  it("take Pay only where money leaves, never on a family or on everything", () => {
    const pay = (target) => access.roleLevel.safeParse({ role_id: id, level: "pay", ...target }).success;
    expect(pay({ modules: ["MOD-49"] })).toBe(true);
    expect(pay({ modules: ["MOD-49", "MOD-82"] })).toBe(true);
    expect(pay({ modules: ["MOD-49", "MOD-51"] })).toBe(false);
    expect(pay({ family: "transact" })).toBe(false);
    expect(pay({ all: true })).toBe(false);
    expect(access.personLevel.safeParse({ level: "pay", modules: ["MOD-51"] }).success).toBe(false);
  });
  it("refuse a role code on create and on update", () => {
    expect(access.roleCreate.safeParse({ name: "Finance", code: "CEO" }).success).toBe(false);
    expect(access.roleUpdate.safeParse({ code: "CEO" }).success).toBe(false);
    expect(access.roleCreate.safeParse({ name: "Finance", from_role_id: id }).success).toBe(true);
  });
});

describe("setting a role's level", () => {
  const grants = require("../../src/modules/security/permission/permission.access");
  const ROLE = "00000000-0000-4000-8000-0000000000aa";
  const roleRow = (over = {}) => ({ rows: [{ role_id: ROLE, code: "FINANCE", name: "Finance", personal_user_id: null, ...over }] });

  beforeEach(() => audit.mockClear());

  it("writes every module of a family in one transaction, with one audit row", async () => {
    const client = fakeClient([[/FROM role WHERE role_id/, roleRow()]]);
    const out = await grants.setRoleLevel(client, {
      data: { role_id: ROLE, level: "work", family: "transact" }, actor: { user_id: "u1", is_ceo: true },
    });
    expect(out.modules).toBe(2);
    const sql = client.calls.map((c) => c.sql);
    expect(sql[0]).toBe("BEGIN");
    expect(sql[sql.length - 1]).toBe("COMMIT");
    const insert = client.calls.find((c) => /INSERT INTO permission/.test(c.sql));
    expect(insert.params[1]).toEqual(["MOD-51", "MOD-55"]);
    expect(insert.params.slice(2)).toEqual(access.FLAGS.map((f) => access.flagsFor("work")[f]));
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("deletes the rows for No Access", async () => {
    const client = fakeClient([[/FROM role WHERE role_id/, roleRow()]]);
    await grants.setRoleLevel(client, { data: { role_id: ROLE, level: "none", all: true }, actor: { user_id: "u1" } });
    expect(client.calls.some((c) => /DELETE FROM permission/.test(c.sql))).toBe(true);
    expect(client.calls.some((c) => /INSERT INTO permission/.test(c.sql))).toBe(false);
  });

  it("refuses the CEO role and a person's own role, and rolls back", async () => {
    for (const [over, code] of [[{ code: "CEO" }, "CEO_ROLE_FIXED"], [{ personal_user_id: "p1" }, "PERSONAL_ROLE"]]) {
      const client = fakeClient([[/FROM role WHERE role_id/, roleRow(over)]]);
      await expect(
        grants.setRoleLevel(client, { data: { role_id: ROLE, level: "full", all: true }, actor: { user_id: "u1" } }),
      ).rejects.toMatchObject({ code });
      expect(client.calls.map((c) => c.sql)).toContain("ROLLBACK");
      expect(client.calls.some((c) => /INSERT INTO permission/.test(c.sql))).toBe(false);
    }
  });

  it("refuses a module the catalogue does not hold", async () => {
    await expect(grants.resolveModules({ modules: ["MOD-51", "MOD-999"] })).rejects.toMatchObject({
      code: "UNKNOWN_MODULE",
    });
  });
});

describe("one person's extras", () => {
  const accessService = require("../../src/modules/security/app_user/app_user.access");
  it("refuse your own", async () => {
    const client = fakeClient();
    await expect(
      accessService.setExtras(client, { userId: "me", data: { level: "full", all: true }, actor: { user_id: "me" } }),
    ).rejects.toMatchObject({ code: "SELF_ACCESS_CHANGE", status: 403 });
    expect(client.calls).toHaveLength(0);
  });
  it("refuse copying onto yourself", async () => {
    await expect(
      accessService.copyAccess(fakeClient(), { userId: "me", data: { from_user_id: "you" }, actor: { user_id: "me" } }),
    ).rejects.toMatchObject({ code: "SELF_ACCESS_CHANGE" });
  });
});

describe("roles", () => {
  const roles = require("../../src/modules/security/iam_role/iam_role.service");
  it("refuse a change of code", async () => {
    const client = fakeClient([[/FROM role WHERE role_id|SELECT \* FROM role/, { rows: [{ role_id: "r", code: "FINANCE" }] }]]);
    await expect(roles.update(client, { id: "r", patch: { code: "CEO" }, actor: {} })).rejects.toMatchObject({
      code: "ROLE_CODE_LOCKED",
    });
  });
  it("make the code from the name on create", async () => {
    const client = fakeClient([
      [/SELECT code FROM role/, { rows: [{ code: "FINANCE" }] }],
      [/INSERT INTO role/, (sql, params) => ({ rows: [{ role_id: "new", sql, params }] })],
    ]);
    await roles.create(client, { data: { name: "Finance" }, actor: { user_id: "u1" } });
    const insert = client.calls.find((c) => /INSERT INTO role/.test(c.sql));
    expect(insert.params).toContain("FINANCE_2");
  });
});
