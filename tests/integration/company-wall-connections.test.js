"use strict";
/**
 * The company wall (ACC-09) over SHARED connections: requests of both companies
 * taking the same few connections in turn, through the app's own registry and
 * tenant context. The rules can be perfect and still show the wrong side if a
 * connection keeps the eyes of the person who had it before.
 *
 * It commits (two connections cannot share a transaction) and takes away what
 * it made. The pool logs in as the limited `praxis_wall_test`
 * (helpers/company-wall.js). Self-skips without DATABASE_URL.
 */
const mockLogin = { user: "praxis_wall_test", password: "ci-only-not-a-secret", source: "tenant" };
jest.mock("../../src/services/tenant/db-credential.service", () => ({
  ...jest.requireActual("../../src/services/tenant/db-credential.service"),
  resolveCredential: async () => mockLogin,
}));

const { EventEmitter } = require("node:events");
const { ensureRole, world, turn } = require("./helpers/company-wall");
const registry = require("../../src/services/tenant/registry.service");
const { tenantContext } = require("../../src/middleware/tenant-context");
const requestContext = require("../../src/config/request-context");
const viewers = require("../../src/shared/db/viewer");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The company wall over shared connections", () => {
  let su;
  let meta;
  let w;
  let all;
  const tag = `C${Date.now().toString(36)}`;
  const SEEN = "SELECT full_name FROM app_user WHERE user_id = ANY($1::uuid[]) ORDER BY 1";
  const seenBy = async (c) => (await c.query(SEEN, [all.map((p) => p.user)])).rows.map((r) => r.full_name);
  const names = (...people) => people.map((p) => p.name).sort();
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    const { Client } = require("pg");
    su = new Client({ connectionString: process.env.DATABASE_URL });
    await su.connect();
    const { rows } = await su.query("SELECT current_database() AS db, (SELECT value FROM (SELECT gen_random_uuid() AS value) x) AS id");
    // Two connections for every request below: each one is reused at once.
    meta = { tenant_id: rows[0].id, slug: "walltest", db_name: rows[0].db, db_host: su.host, db_port: su.port, live_schema: "live", sandbox_schema: "sandbox", is_live: true, pool_max: 2 };
    await ensureRole(su);
    w = await world(su, tag);
    all = [w.ann, w.abe, w.sue, w.sam, w.ceo];
    await turn(su, true);
  }, 60_000);

  afterAll(async () => {
    if (!su) return;
    await turn(su, false);
    const people = all.map((p) => p.user);
    const staff = all.map((p) => p.staff);
    await su.query("SET session_replication_role = replica");
    for (const s of ["live", "sandbox"]) {
      await su.query(`DELETE FROM ${s}.feature_state WHERE feature_key = 'company_wall'`);
      await su.query(`DELETE FROM ${s}.user_role WHERE user_id = ANY($1::uuid[])`, [people]);
      await su.query(`DELETE FROM ${s}.app_user WHERE user_id = ANY($1::uuid[])`, [people]);
      await su.query(`DELETE FROM ${s}.employee WHERE employee_id = ANY($1::uuid[])`, [staff]);
      await su.query(`DELETE FROM ${s}.corporate_entity WHERE entity_id = ANY($1::uuid[])`, [[w.north.id, w.south.id]]);
    }
    await su.end();
    await registry.closeAll();
  }, 60_000);

  it("refuses a login no rule binds while the wall is on, except for the system, and serves it with the wall off", async () => {
    const was = { ...mockLogin };
    const url = new URL(process.env.DATABASE_URL);
    Object.assign(mockLogin, { user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), source: "shared" });
    const read = (viewer) => registry.withTenantConnection(meta, "live", seenBy, { viewer });
    await registry.invalidatePool(meta.db_name);
    try {
      await expect(read(w.ann.user)).rejects.toMatchObject({ code: "WALL_LOGIN", status: 503 });
      expect(await read("system")).toEqual(names(...all));
      await turn(su, false);
      expect(await read(w.ann.user)).toEqual(names(...all));
      await turn(su, true);
      await expect(read(w.ann.user)).rejects.toMatchObject({ code: "WALL_LOGIN" });
    } finally {
      Object.assign(mockLogin, was);
      await turn(su, true);
      await registry.invalidatePool(meta.db_name);
    }
    // The tenant's own login found again: served, behind the wall.
    expect(await read(w.ann.user)).toEqual(names(w.ann, w.abe, w.ceo));
  });

  /** One request, from the tenant context to the end of its response. */
  function request(person, handler) {
    const req = Object.assign(new EventEmitter(), { tenant: meta, headers: {}, query: {}, method: "GET", path: "/x", originalUrl: "/x", get: () => undefined });
    const res = Object.assign(new EventEmitter(), { writableEnded: false, statusCode: 200, setHeader() {}, getHeader() {}, end() { this.writableEnded = true; } });
    return new Promise((resolve, reject) => {
      tenantContext(req, res, (err) => {
        if (err) return reject(err);
        if (person) req.viewAs(person.user || person);
        return Promise.resolve(handler(req)).then(
          (out) => { res.end(); res.emit("finish"); res.emit("close"); resolve(out); },
          (e) => { res.emit("close"); reject(e); },
        );
      });
    });
  }
  const read = (req) => req.tenantDb(async (c) => {
    const first = await seenBy(c);
    await pause(Math.random() * 4);
    return [first, await seenBy(c)];
  });

  it("gives 300 requests of both sides, over two connections, only their own side", async () => {
    const north = names(w.ann, w.abe, w.ceo);
    const south = names(w.sue, w.sam, w.ceo);
    const cases = [[w.ann, north], [w.sue, south], [w.ceo, names(...all)], [null, []], [w.sam, south], ["system", names(...all)]];
    const wrong = [];
    // Twenty at a time: more waiters than connections, so each is handed over warm.
    for (let i = 0; i < 300; i += 20) {
      await Promise.all(Array.from({ length: 20 }, async (_, k) => {
        const [who, want] = cases[(i + k * 7) % cases.length];
        for (const got of await request(who, read)) if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push({ who: who && (who.name || who), got });
      }));
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it("reads TEST, LIVE and the login data in one request as the same person", async () => {
    const got = await request(w.ann, async (req) => ({
      identity: await req.identityDb(seenBy),
      test: await req.tenantDbIn("sandbox", seenBy),
      live: await req.tenantDbIn("live", seenBy),
    }));
    expect(got.identity).toEqual(names(w.ann, w.abe, w.ceo));
    expect(got.live).toEqual(got.identity);
    expect(got.test.every((n) => got.identity.includes(n))).toBe(true);
  });

  it("names the person on the connection a later step already held as nobody", async () => {
    const got = await request(null, async (req) => {
      const before = await req.tenantDb(seenBy);
      req.viewAs(w.sue.user);
      return [before, await req.tenantDb(seenBy)];
    });
    expect(got).toEqual([[], names(w.sue, w.sam, w.ceo)]);
  });

  it("gives work done after the answer the same person", async () => {
    let late;
    await request(w.ann, async (req) => {
      late = pause(20).then(() => req.tenantDb(seenBy));
    });
    expect(await late).toEqual(names(w.ann, w.abe, w.ceo));
  });

  it("does not let a broken or abandoned transaction bring the last reader back", async () => {
    for (const leave of ["SELECT 1/0", "SELECT 1"]) {
      await registry.withTenantConnection(meta, "live", async (c) => {
        await c.query("BEGIN");
        await c.query(leave).catch(() => null);
      }, { viewer: w.ceo.user });
      const next = await Promise.all([w.ann, w.sue].map((p) => registry.withTenantConnection(meta, "live", async (c) => {
        await c.query("ROLLBACK");
        return seenBy(c);
      }, { viewer: p.user })));
      expect(next).toEqual([names(w.ann, w.abe, w.ceo), names(w.sue, w.sam, w.ceo)]);
    }
  });

  it("puts the reader back after work done as the system, whatever happened in it", async () => {
    await registry.withTenantConnection(meta, "live", async (c) => {
      expect(await viewers.asSystem(c, seenBy)).toEqual(names(...all));
      expect(await seenBy(c)).toEqual(names(w.ann, w.abe, w.ceo));
      await expect(viewers.asSystem(c, () => c.query("SELECT 1/0"))).rejects.toMatchObject({ code: "22012" });
      expect(await seenBy(c)).toEqual(names(w.ann, w.abe, w.ceo));
      // Inside a transaction that breaks: nothing runs until the rollback, and
      // the rollback puts the reader back.
      await c.query("BEGIN");
      await expect(viewers.asSystem(c, () => c.query("SELECT 1/0"))).rejects.toMatchObject({ code: "22012" });
      await c.query("ROLLBACK");
      expect(await seenBy(c)).toEqual(names(w.ann, w.abe, w.ceo));
    }, { viewer: w.ann.user });
    expect(await registry.withTenantConnection(meta, "live", seenBy, { viewer: w.sue.user })).toEqual(names(w.sue, w.sam, w.ceo));
  });

  it("never lets a query running beside that work read as the system", async () => {
    await registry.withTenantConnection(meta, "live", async (c) => {
      const mine = names(w.ann, w.abe, w.ceo);
      for (let i = 0; i < 20; i += 1) {
        const [before, system, beside, nested, after] = await Promise.all([
          seenBy(c),
          viewers.asSystem(c, async () => { const a = await seenBy(c); await pause(2); return [a, await seenBy(c)]; }),
          seenBy(c),
          viewers.asSystem(c, () => viewers.asSystem(c, seenBy)),
          pause(1).then(() => seenBy(c)),
        ]);
        expect([before, beside, after]).toEqual([mine, mine, mine]);
        expect([...system, nested]).toEqual([names(...all), names(...all), names(...all)]);
      }
      // The connection is given back as it came: its own query again, nothing held.
      expect(Object.prototype.hasOwnProperty.call(c, "query")).toBe(false);
    }, { viewer: w.ann.user });
  });

  it("shows nobody to work that never said who it is for, and everybody to a job", async () => {
    expect(await registry.withTenantConnection(meta, "live", seenBy)).toEqual([]);
    expect(await requestContext.run({ viewer: viewers.SYSTEM }, () => registry.withTenantConnection(meta, "live", seenBy))).toEqual(names(...all));
  });
});
