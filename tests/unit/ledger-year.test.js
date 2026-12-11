"use strict";

/**
 * Next year's accounting months open themselves from 1 December (PAY-02,
 * owner 10/12/2026), and no year before a company's books start is ever
 * opened: a job run in December 2026 gives 2027, never 2026.
 */

const { yearsDue, openOn } = require("../../src/jobs/handlers/ledger-year");

const on = (iso) => new Date(`${iso}T05:00:00Z`);

describe("yearsDue", () => {
  it("opens next year from 1 December, never the year before the books", () => {
    expect(yearsDue(2027, on("2026-12-01"))).toEqual([2027]);
    expect(yearsDue(2027, on("2026-11-30"))).toEqual([]);
  });

  it("keeps the current year open and adds the next in December", () => {
    expect(yearsDue(2027, on("2027-06-15"))).toEqual([2027]);
    expect(yearsDue(2027, on("2027-12-01"))).toEqual([2027, 2028]);
  });

  it("heals a company with no period at all from 2027", () => {
    expect(yearsDue(null, on("2026-12-10"))).toEqual([2027]);
    expect(yearsDue(null, on("2027-03-01"))).toEqual([2027]);
  });
});

describe("openOn", () => {
  it("asks the database to open each due year, in the connection's own schema", async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        if (/FROM corporate_entity/.test(sql)) return { rows: [{ entity_id: "a", start_year: 2027 }, { entity_id: "b", start_year: null }] };
        calls.push(params);
        expect(sql).toContain("ledger_open_year(current_schema()");
        return { rows: [{ n: 12 }] };
      }),
    };
    const out = await openOn(client, { today: on("2027-12-02") });
    expect(calls).toEqual([["a", 2027], ["a", 2028], ["b", 2027], ["b", 2028]]);
    expect(out).toEqual({ entities: 2, months: 48 });
  });
});
