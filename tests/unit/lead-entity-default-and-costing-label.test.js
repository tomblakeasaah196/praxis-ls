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

describe("refNames for a costing (E2E-24)", () => {
  test("reads the number, else Draft costing for the company, never the id", async () => {
    const id = "b9ed1e9e-0000-4000-8000-000000000000";
    const named = async (row) => (await workspaceRepo.refNames(db([[/FROM costing/, [{ id, ...row }]]]), [`costing:${id}`]))[`costing:${id}`];
    expect(await named({ label: "SLAS-CST-2026-0004", party: "Probe SARL" })).toEqual({ label: "SLAS-CST-2026-0004", draft_for: null });
    // The company comes apart too: the screen says the rest in the reader's language.
    expect(await named({ label: null, party: "Probe SARL" })).toEqual({ label: "Draft costing for Probe SARL", draft_for: "Probe SARL" });
    expect(await named({ label: null, party: null })).toEqual({ label: "Draft costing", draft_for: null });
  });

  test("other kinds still read their own number column", async () => {
    const c = db([[/FROM invoice/, [{ id: "I1", label: "SLAS-INV-2026-00001" }]]]);
    const out = await workspaceRepo.refNames(c, ["invoice:I1"]);
    expect(out["invoice:I1"]).toEqual({ label: "SLAS-INV-2026-00001", draft_for: null });
  });
});
