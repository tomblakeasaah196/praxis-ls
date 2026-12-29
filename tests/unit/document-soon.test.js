"use strict";

/**
 * A document asked for by the service that issues it (INV-43): a supplier's
 * invoice posted by its last approval had no PDF, because only the button's own
 * route asked for one.
 */
const mockEnqueue = jest.fn().mockResolvedValue();
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: (...args) => mockEnqueue(...args) }));

const registry = require("../../src/services/tenant/registry.service");
const { documentSoon } = require("../../src/services/documents/generate");
const { atomically } = require("../../src/shared/db/tx");

const META = { tenant_id: "t-1", slug: "demo" };
/** One of the company's connections. As in Postgres, a savepoint is refused outside a transaction. */
function connection(env = "live") {
  let open = false;
  return {
    [Symbol.for("praxis.conn.tenant")]: "t-1", [Symbol.for("praxis.conn.env")]: env,
    query: async (sql) => {
      if (sql === "BEGIN") open = true;
      if (sql === "COMMIT" || sql === "ROLLBACK") open = false;
      if (/^SAVEPOINT/.test(sql) && !open) throw new Error("SAVEPOINT can only be used in transaction blocks");
      return { rows: [] };
    },
  };
}
const settle = () => new Promise((done) => { setImmediate(done); });
const paper = { docType: "SUPPLIER_INVOICE", recordId: "si-1" };

beforeEach(() => {
  mockEnqueue.mockClear();
  jest.spyOn(registry, "resolveById").mockResolvedValue(META);
});
afterEach(() => jest.restoreAllMocks());

test("is asked for once what issued it is saved, for that company and that side of it", async () => {
  const client = connection("sandbox");
  await atomically(client, async () => {
    await documentSoon(client, paper);
    await settle();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
  await settle();
  expect(mockEnqueue.mock.calls).toEqual([["pdf", "document", expect.objectContaining({ tenantMeta: META, env: "sandbox", ...paper })]]);
});

test("is not asked for when nothing was saved, or when the connection names no company", async () => {
  const client = connection();
  await expect(atomically(client, async () => {
    await documentSoon(client, paper);
    throw new Error("the books refused it");
  })).rejects.toThrow("the books refused it");
  await documentSoon({ query: async () => ({ rows: [] }) }, paper);
  await settle();
  expect(mockEnqueue).not.toHaveBeenCalled();
});
