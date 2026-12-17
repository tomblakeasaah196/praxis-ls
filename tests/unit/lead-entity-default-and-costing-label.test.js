"use strict";
/**
 * Two small reads from the end-to-end test of 17/12/2026:
 *   E2E-30  Capture Lead defaults the Corporate Entity to the main company
 *           when a group has several, instead of refusing over a field
 *           hidden under More Details;
 *   E2E-24  an approval row for a draft costing reads "Draft costing for
 *           <company>", never a piece of its id.
 */

const qrRepo = require("../../src/modules/sales/quote_request/quote_request.repo");
const workspaceRepo = require("../../src/modules/dashboard/workspace/workspace.repo");

const db = (answers) => ({
  calls: [],
  async query(sql, params) {
    this.calls.push({ sql, params });
    for (const [re, rows] of answers) if (re.test(sql)) return { rows: typeof rows === "function" ? rows(sql, params) : rows };
    return { rows: [] };
  },
});

describe("defaultEntityId (E2E-30)", () => {
  test("one active company is the answer", async () => {
    const c = db([[/LIMIT 2/, [{ entity_id: "E1" }]]]);
    expect(await qrRepo.defaultEntityId(c)).toBe("E1");
  });

  test("several companies: the main one, the one no active company sits above", async () => {
    const c = db([
      [/NOT EXISTS/, [{ entity_id: "MAIN" }]],
      [/LIMIT 2/, [{ entity_id: "MAIN" }, { entity_id: "SUB" }]],
    ]);
    expect(await qrRepo.defaultEntityId(c)).toBe("MAIN");
  });

  test("two main companies are still a question for the person", async () => {
    const c = db([
      [/NOT EXISTS/, [{ entity_id: "A" }, { entity_id: "B" }]],
      [/LIMIT 2/, [{ entity_id: "A" }, { entity_id: "B" }]],
    ]);
    expect(await qrRepo.defaultEntityId(c)).toBeNull();
  });
});

describe("refNumbers for a costing (E2E-24)", () => {
  test("reads the number, else Draft costing for the company, never the id", async () => {
    const id = "b9ed1e9e-0000-4000-8000-000000000000";
    const c = db([[/Draft costing for/, [{ id, label: "Draft costing for Probe SARL" }]]]);
    const out = await workspaceRepo.refNumbers(c, [`costing:${id}`]);
    expect(out[`costing:${id}`]).toBe("Draft costing for Probe SARL");
    expect(c.calls[0].sql).toMatch(/COALESCE\(t\.doc_number/);
  });

  test("other kinds still read their own number column", async () => {
    const c = db([[/FROM invoice/, [{ id: "I1", label: "SLAS-INV-2026-00001" }]]]);
    const out = await workspaceRepo.refNumbers(c, ["invoice:I1"]);
    expect(out["invoice:I1"]).toBe("SLAS-INV-2026-00001");
  });
});
