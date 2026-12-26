"use strict";

/**
 * listApprovals binds every parameter it pushes, and references none it does
 * not. The master-data change (D1) pushed the chain-decided modules after the
 * viewer's grants, and the grants clause still read `$${params.length}`, which
 * then named the module list instead: Postgres refused the query ("could not
 * determine data type of parameter $7") and the approvals list failed for
 * everyone but the CEO. The integration suite caught it; this pins it without
 * a database.
 */

jest.mock("../../src/shared/db/identity-schema", () => ({
  identityPrefix: async () => "",
}));

const repo = require("../../src/modules/workflow/workflow.repo");

function capture() {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  };
}

/** The $n placeholders a statement uses, as numbers. */
const placeholders = (sql) => new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));

const VIEWERS = {
  "a named viewer with grants": {
    userId: "00000000-0000-0000-0000-000000000001",
    roleIds: ["00000000-0000-0000-0000-0000000000aa"],
    moduleKeys: ["MOD-03"],
    grants: ["MOD-03:approve"],
  },
  "a viewer with no user id": { roleIds: [], moduleKeys: [], grants: [] },
};

describe("listApprovals parameters", () => {
  for (const [name, viewer] of Object.entries(VIEWERS)) {
    for (const status of [undefined, "PENDING"]) {
      test(`${name}, status ${status || "any"}: every pushed parameter is used, none missing`, async () => {
        const client = capture();
        await repo.listApprovals(client, status ? { status } : {}, viewer);
        const { sql, params } = client.calls[client.calls.length - 1];
        const used = placeholders(sql);
        for (let i = 1; i <= params.length; i++) expect({ i, used: used.has(i) }).toEqual({ i, used: true });
        for (const n of used) expect(n).toBeLessThanOrEqual(params.length);
      });
    }
  }

  test("one record's own page asks the same list for that record alone (TRO-01)", async () => {
    const client = capture();
    await repo.listApprovals(client, { status: "PENDING", entity_ref: "transit_order:1", limit: 1 }, VIEWERS["a named viewer with grants"]);
    const { sql, params } = client.calls[client.calls.length - 1];
    expect(params[Number(/at\.entity_ref = \$(\d+)/.exec(sql)[1]) - 1]).toBe("transit_order:1");
    expect(params[0]).toBe(1);
  });

  test("the grants clause reads the grants, not the chain-decided modules", async () => {
    const client = capture();
    await repo.listApprovals(client, {}, VIEWERS["a named viewer with grants"]);
    const { sql, params } = client.calls[client.calls.length - 1];
    const m = sql.match(/at\.decide_action\) = ANY\(\$(\d+)::text\[\]\)/);
    expect(m).not.toBeNull();
    expect(params[Number(m[1]) - 1]).toEqual(["MOD-03:approve"]);
  });
});
