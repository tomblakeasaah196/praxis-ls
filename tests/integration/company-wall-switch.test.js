"use strict";
/**
 * The company wall's switch (ACC-09), as the platform console turns it: who is
 * on each side is known first, it is refused while it would be wrong for
 * somebody, and turning it wakes every rule, in LIVE and in TEST, at once.
 *
 * It commits, on the CI tenant `citenant`, and takes away what it made. Needs
 * DATABASE_URL and the tenant superuser, like purge-console.test.js.
 */
const mockLogin = { user: "praxis_wall_test", password: "ci-only-not-a-secret", source: "tenant" };
jest.mock("../../src/services/tenant/db-credential.service", () => ({
  ...jest.requireActual("../../src/services/tenant/db-credential.service"),
  resolveCredential: async () => mockLogin,
}));

const { ensureRole, world } = require("./helpers/company-wall");
const tenants = require("../../src/services/platform/tenants.service");
const theSwitch = require("../../src/services/platform/company-wall-switch.service");
const companyWall = require("../../src/services/tenant/company-wall.service");
const registry = require("../../src/services/tenant/registry.service");

const d = process.env.DATABASE_URL && process.env.TENANT_DB_SUPERUSER ? describe : describe.skip;
const SLUG = "citenant";
const KEY = companyWall.FEATURE_KEY;

d("The switch of the company wall", () => {
  let su;
  let w;
  const tag = `S${Date.now().toString(36)}`;

  beforeAll(async () => {
    const { Client } = require("pg");
    su = new Client({ connectionString: process.env.DATABASE_URL });
    await su.connect();
    await ensureRole(su);
    w = await world(su, tag);
  }, 60_000);

  afterAll(async () => {
    if (!su) return;
    await tenants.clearFeatureOverride(SLUG, KEY, null).catch(() => {});
    const people = [w.ann, w.abe, w.sue, w.sam, w.ceo];
    await su.query("SET session_replication_role = replica");
    await su.query("DELETE FROM live.user_role WHERE user_id = ANY($1::uuid[])", [people.map((p) => p.user)]);
    for (const s of ["live", "sandbox"]) {
      await su.query(`DELETE FROM ${s}.app_user WHERE user_id = ANY($1::uuid[])`, [people.map((p) => p.user)]);
      await su.query(`DELETE FROM ${s}.employee WHERE employee_id = ANY($1::uuid[])`, [people.map((p) => p.staff)]);
    }
    await su.query("DELETE FROM live.corporate_entity WHERE entity_id = ANY($1::uuid[])", [[w.north.id, w.south.id]]);
    await su.end();
    await registry.closeAll();
  });

  const side = (view, co) => view.companies.find((c) => c.name === co.name).people;

  it("says who would be on each side, and who the CEOs are", async () => {
    const view = await theSwitch.preview(SLUG);
    expect(view).toMatchObject({ on: false, whole: true });
    expect(side(view, w.north)).toEqual([w.abe, w.ann].map((p) => ({ name: p.name, ceo: false, signs_in: true })));
    expect(side(view, w.south).map((p) => [p.name, p.ceo])).toEqual([[w.ceo.name, true], [w.sam.name, false], [w.sue.name, false]]);
    expect(view.ceos).toContain(w.ceo.name);
    expect(view.problems.map((p) => p.code)).not.toEqual(expect.arrayContaining(["LOGIN"]));
  });

  it("is refused, by name, while an active person has no company, and leaves everything as it was", async () => {
    await su.query("UPDATE live.employee SET entity_id = NULL WHERE employee_id = $1", [w.sam.staff]);
    try {
      expect((await theSwitch.preview(SLUG)).no_company.map((p) => p.name)).toContain(w.sam.name);
      await expect(tenants.setFeature(SLUG, KEY, "on", null)).rejects.toMatchObject({
        code: "COMPANY_WALL_NOT_READY", status: 409, message: expect.stringContaining("to no company"),
      });
      expect((await theSwitch.preview(SLUG)).on).toBe(false);
    } finally {
      await su.query("UPDATE live.employee SET entity_id = $2 WHERE employee_id = $1", [w.sam.staff, w.south.id]);
    }
  });

  it("is refused where no rule would apply to the app's own login", async () => {
    const spy = jest.spyOn(registry, "withTenantConnection").mockResolvedValue([{ bound: false }]);
    try {
      expect((await theSwitch.preview(SLUG)).problems.map((p) => p.code)).toContain("LOGIN");
    } finally {
      spy.mockRestore();
    }
  });

  it("wakes every rule at once in LIVE and TEST, clears what was remembered, and puts all of it back", async () => {
    // Other suites leave people with no company behind them in this database.
    const allowed = jest.spyOn(theSwitch, "assertMayTurnOn").mockResolvedValue();
    const forget = jest.spyOn(companyWall, "forget").mockResolvedValue();
    const meta = await registry.resolveBySlug(SLUG);
    const seen = () => registry.withTenantConnection(meta, "live", async (c) =>
      (await c.query("SELECT full_name FROM app_user WHERE user_id = ANY($1::uuid[]) ORDER BY 1", [[w.ann.user, w.sue.user]])).rows.map((r) => r.full_name),
      { viewer: w.ann.user });
    try {
      expect(await seen()).toEqual([w.ann.name, w.sue.name]);
      await tenants.setFeature(SLUG, KEY, "on", null);
      expect(allowed).toHaveBeenCalledWith(SLUG);
      expect(forget).toHaveBeenLastCalledWith(SLUG);
      const awake = await companyWall.tables(su);
      expect(new Set(awake.map((t) => t.schema))).toEqual(new Set(["live", "sandbox"]));
      expect(awake.filter((t) => !t.awake)).toEqual([]);
      expect(await seen()).toEqual([w.ann.name]);
      expect(await theSwitch.preview(SLUG)).toMatchObject({ on: true, whole: true });

      await tenants.setFeature(SLUG, KEY, "off", null);
      expect(forget).toHaveBeenCalledTimes(2);
      expect((await companyWall.tables(su)).filter((t) => t.awake)).toEqual([]);
      expect(await seen()).toEqual([w.ann.name, w.sue.name]);
    } finally {
      allowed.mockRestore();
      forget.mockRestore();
    }
  }, 120_000);
});
