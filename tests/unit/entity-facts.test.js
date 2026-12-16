/**
 * Company facts from their one home (EMP-08): Registrations and Addresses,
 * never the retired corporate_entity columns.
 */
"use strict";

const facts = require("../../src/modules/master/entity-facts");

const reg = (kind, number, extra = {}) => ({ entity_id: "e-1", kind, number, is_primary: true, ...extra });
const office = { address_id: "a-1", entity_id: "e-1", type: "REGISTERED", is_primary: true, line1: "12 Example Street", city: "Douala", country_code: "CM" };

describe("factsOf", () => {
  test("numbers come from the registrations", () => {
    const f = facts.factsOf([reg("NIU", "M000000000000X"), reg("RCCM", "RC/XXX/2020/B/0001"), reg("CNPS", "000-0000000-X")], [office]);
    expect(f).toMatchObject({ niu: "M000000000000X", rccm: "RC/XXX/2020/B/0001", cnps: "000-0000000-X", registered_city: "Douala" });
    expect(f.address).toMatch(/^12 Example Street, Douala/);
  });

  test("a CNPS row typed as N° CNPS or in lower case still counts", () => {
    expect(facts.factsOf([reg("N° CNPS", "111")]).cnps).toBe("111");
    expect(facts.factsOf([reg("cnps", "222")]).cnps).toBe("222");
  });

  test("the registered office wins over a trading address", () => {
    const trading = { address_id: "a-2", entity_id: "e-1", type: "TRADING", is_primary: false, line1: "1 Other Road", city: "Mannheim" };
    expect(facts.factsOf([], [trading, office]).registered_city).toBe("Douala");
  });

  test("nothing on file is null, never the old columns", () => {
    const f = facts.factsOf([], []);
    expect(f).toMatchObject({ niu: null, rccm: null, cnps: null, address: null, registered_city: null });
  });
});

describe("withFacts", () => {
  test("fills an entity row from two queries, whatever its stale columns said", async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push(sql);
        if (/entity_registration/.test(sql)) return { rows: [reg("NIU", "M000000000000X"), reg("RCCM", "RC/XXX/2020/B/0001")] };
        if (/entity_address/.test(sql)) return { rows: [office] };
        throw new Error(`unexpected ${sql} ${params}`);
      }),
    };
    const out = await facts.withFacts(client, { entity_id: "e-1", legal_name: "Example SARL", niu: "", rccm: null, address: null });
    expect(out).toMatchObject({ legal_name: "Example SARL", niu: "M000000000000X", rccm: "RC/XXX/2020/B/0001", registered_city: "Douala" });
    expect(calls).toHaveLength(2);
  });

  test("null stays null and asks nothing", async () => {
    const client = { query: jest.fn() };
    expect(await facts.withFacts(client, null)).toBeNull();
    expect(client.query).not.toHaveBeenCalled();
  });
});
