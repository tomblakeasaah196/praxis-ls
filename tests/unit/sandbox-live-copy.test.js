/**
 * What the sandbox takes from LIVE: shared/db/sandbox-live-copy.js. The copying
 * itself is SQL (people: migration 14250; service types: 15751), exercised
 * against a real Postgres in tests/integration/sandbox-follows-live.test.js and
 * service-types-follow-live.test.js. This pins the JS wrappers that the sandbox
 * wipe, every deploy and scripts/tenant/mirror-users.js call.
 */
"use strict";

const { copyLivePeopleIntoSandbox, copyLiveServiceTypes } = require("../../src/shared/db/sandbox-live-copy");

function fakeClient({ migrated = true, departmentsMigrated = false, counts = { entities: 2, employees: 5, accounts: 3 }, fail = null } = {}) {
  const queries = [];
  return {
    queries,
    async query(sql) {
      queries.push(sql);
      if (fail) throw fail;
      if (/to_regprocedure\('live\.sandbox_backfill_scopes_from_live/.test(sql)) return { rows: [{ ok: departmentsMigrated }] };
      if (/to_regprocedure/.test(sql)) return { rows: [{ ok: migrated }] };
      if (/sandbox_backfill_scopes_from_live/.test(sql)) return { rows: [{ departments: 4 }] };
      if (/sandbox_backfill_from_live/.test(sql)) return { rows: [counts] };
      return { rows: [] };
    },
  };
}

describe("copyLivePeopleIntoSandbox", () => {
  test("runs the LIVE copy of the backfill and reports what it wrote", async () => {
    const c = fakeClient();
    expect(await copyLivePeopleIntoSandbox(c)).toEqual({ entities: 2, employees: 5, accounts: 3 });
    // Schema-qualified: the caller's search_path may be either schema (the
    // wipe runs with it on sandbox), and the function exists in both.
    expect(c.queries.some((q) => /FROM live\.sandbox_backfill_from_live\(\)/.test(q))).toBe(true);
  });

  test("then copies the departments (15460) and counts them", async () => {
    const c = fakeClient({ departmentsMigrated: true });
    expect(await copyLivePeopleIntoSandbox(c)).toEqual({ entities: 2, employees: 5, accounts: 3, departments: 4 });
    const people = c.queries.findIndex((q) => /FROM live\.sandbox_backfill_from_live\(\)/.test(q));
    const depts = c.queries.findIndex((q) => /FROM live\.sandbox_backfill_scopes_from_live\(\)/.test(q));
    // After the people: a department names its company, copied first.
    expect(depts).toBeGreaterThan(people);
  });

  test("does nothing on a database 14250 has not reached yet", async () => {
    const c = fakeClient({ migrated: false });
    expect(await copyLivePeopleIntoSandbox(c)).toEqual({
      entities: 0, employees: 0, accounts: 0, skipped: "not-migrated",
    });
    expect(c.queries.some((q) => /sandbox_backfill_from_live\(\)$/.test(q))).toBe(false);
  });

  test("never writes to the live schema — the only statement is the sandbox backfill", async () => {
    const c = fakeClient();
    await copyLivePeopleIntoSandbox(c);
    for (const q of c.queries) expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });

  test("throws on a connection failure, like any query", async () => {
    await expect(copyLivePeopleIntoSandbox(fakeClient({ fail: new Error("gone") }))).rejects.toThrow("gone");
  });
});

describe("copyLiveServiceTypes (15751, OPS-01)", () => {
  const client = ({ migrated = true, changed = 3, left = [] } = {}) => {
    const queries = [];
    return {
      queries,
      async query(sql) {
        queries.push(sql);
        if (/to_regprocedure/.test(sql)) return { rows: [{ ok: migrated }] };
        if (/SELECT live\.copy_live_service_types\(\)/.test(sql)) return { rows: [{ n: changed }] };
        if (/FROM live\.service_types_out_of_step\(\)/.test(sql)) return { rows: left };
        throw new Error("unexpected: " + sql);
      },
    };
  };

  test("copies, then looks at what is left: silence is only right when nothing is", async () => {
    const c = client();
    expect(await copyLiveServiceTypes(c)).toEqual({ changed: 3, left: [] });
    expect(c.queries.findIndex((q) => /out_of_step/.test(q))).toBeGreaterThan(c.queries.findIndex((q) => /SELECT live\.copy_live/.test(q)));
  });

  test("hands back every difference the copy could not settle", async () => {
    const left = [{ item: "field SEA_IMPORT v2 bl_number", difference: "is_required: true on LIVE, false on TEST" }];
    expect(await copyLiveServiceTypes(client({ changed: 0, left }))).toEqual({ changed: 0, left });
  });

  test("does nothing on a database 15751 has not reached yet", async () => {
    const c = client({ migrated: false });
    expect(await copyLiveServiceTypes(c)).toEqual({ changed: 0, left: [], skipped: "not-migrated" });
    expect(c.queries).toHaveLength(1);
  });
});
