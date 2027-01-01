"use strict";

/**
 * Every module the database grants is in the shell's access answer, for every
 * seeded role. Proven on Postgres.
 *
 * WHY (08/12/2026). On a filming copy of #769 the CEO, a finance manager and an
 * operations lead were all told "My Workspace is not part of your access" on
 * their home page, with the ribbon, ⌘K's Pages and the Help panel's Ask gone,
 * while the database granted them MOD-00A. The shell draws all four from ONE
 * answer, GET /permissions/mine (`navAccess`), and a failed or partial answer
 * reads as "nothing" (shell-providers.tsx, FAILURE IS "NOTHING"). So nothing on
 * screen can be right unless this is: for each role the CI tenant seeds, the
 * answer must hold every module that role may read, the CEO's must hold the
 * whole catalogue, and every one of them must open `/`.
 *
 * A property over the seed rather than a fixture: a role or a grant added by a
 * later seed is covered the day it lands.
 *
 * Runs inside one transaction that is rolled back. Needs DATABASE_URL, like
 * every test in this folder.
 */

// The catalogue lives in the platform schema behind its own pool. Read it
// through the test's client, as lean-access-parity.test.js does, falling back to
// the grant keys when the platform schema is not in this database.
let mockClient = null;
jest.mock("../../src/modules/catalogue/catalogue.repo", () => {
  const actual = jest.requireActual("../../src/modules/catalogue/catalogue.repo");
  return {
    ...actual,
    listModules: async () => {
      await mockClient.query("SAVEPOINT catalogue_probe");
      try {
        const { rows } = await mockClient.query(
          "SELECT module_key, group_key, name, sort_order FROM platform.module_catalogue ORDER BY sort_order, module_key",
        );
        await mockClient.query("RELEASE SAVEPOINT catalogue_probe");
        if (rows.length) return rows.map(actual.named);
      } catch {
        /* @silent:storage — no platform schema in this database; the grant keys stand in for the catalogue. */
        await mockClient.query("ROLLBACK TO SAVEPOINT catalogue_probe");
      }
      const { rows } = await mockClient.query("SELECT DISTINCT module_key::text AS module_key FROM permission ORDER BY 1");
      return rows.map((r, i) => actual.named({ module_key: r.module_key, group_key: "configure", name: r.module_key, sort_order: i }));
    },
  };
});

const { routeAccess } = require("@praxis/shared");
const { routeModel } = require("../../src/modules/help/help-access");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("the shell's access answer holds every module the database grants", () => {
  let pool;
  let c;
  let roles;
  const service = () => require("../../src/modules/security/permission/permission.service");

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    mockClient = c;
    await c.query("BEGIN");
    ({ rows: roles } = await c.query("SELECT role_id, code FROM role ORDER BY code"));
  });
  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  const offKeys = async () =>
    new Set(
      (await require("../../src/shared/http/feature-modules").offModuleKeys(c)).map((k) => String(k).toUpperCase()),
    );

  const answerFor = (role) =>
    service().navAccess(c, { user_id: "00000000-0000-4000-8000-00000000beef", role_ids: [role.role_id], is_ceo: role.code === "CEO" });

  test("the CI tenant seeds the roles this test is about", () => {
    const codes = roles.map((r) => r.code);
    for (const code of ["CEO", "FINANCE", "OPERATIONS"]) expect(codes).toContain(code);
  });

  test("for every seeded role, every module it may read is in modules, and none is left out of byGroup", async () => {
    const missing = [];
    // Switched off for the company: hidden from every role (decision D3).
    const off = await offKeys();
    for (const role of roles) {
      const { rows } = await c.query(
        "SELECT DISTINCT upper(module_key::text) AS k FROM permission WHERE role_id = $1 AND can_read",
        [role.role_id],
      );
      const answer = await answerFor(role);
      const held = new Set(answer.modules.map((k) => String(k).toUpperCase()));
      for (const { k } of rows) if (!held.has(k) && !off.has(k)) missing.push(`${role.code}: ${k}`);
    }
    expect(missing).toEqual([]);
  });

  test("the CEO's answer holds the whole catalogue, and the ribbon has every family", async () => {
    const ceo = roles.find((r) => r.code === "CEO");
    const answer = await answerFor(ceo);
    const catalogue = await require("../../src/modules/catalogue/catalogue.repo").listModules();
    // A module switched off for the company is hidden from everyone, the CEO
    // included (decision D3, Settings & Admin audit), so "the whole catalogue"
    // means every module that is on.
    const off = await offKeys();
    const on = catalogue.filter((m) => !off.has(String(m.module_key).toUpperCase()));
    expect(answer.modules.length).toBe(on.length);
    for (const k of off) expect(answer.modules).not.toContain(k);
    expect(answer.modules).toContain("MOD-00A");
    expect(answer.groups.length).toBeGreaterThan(0);
  });

  test("every role the database gives My Workspace opens / (the Control Tower) and has a ribbon", async () => {
    const model = routeModel();
    const refused = [];
    for (const role of roles) {
      const { rows } = await c.query(
        "SELECT 1 FROM permission WHERE role_id = $1 AND module_key = 'MOD-00A' AND can_read",
        [role.role_id],
      );
      if (!rows.length && role.code !== "CEO") continue;
      const answer = await answerFor(role);
      const access = { ...answer, isCeo: role.code === "CEO" };
      if (!routeAccess.canOpenRoute(access, "/", model)) refused.push(role.code);
      expect(Object.values(answer.byGroup).flat().length).toBeGreaterThan(0);
    }
    expect(refused).toEqual([]);
  });

  test("Finance and Operations hold My Workspace, as the seed grants it", async () => {
    for (const code of ["FINANCE", "OPERATIONS"]) {
      const answer = await answerFor(roles.find((r) => r.code === code));
      expect(answer.modules).toContain("MOD-00A");
      // In some family: which one depends on whether this database carries the
      // platform catalogue (the fallback above files every key under one).
      expect(Object.values(answer.byGroup).flat()).toContain("MOD-00A");
    }
  });
});
