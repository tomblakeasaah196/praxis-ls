/**
 * The extra charges of a sea import (MOD-28): the rate cards Praxis ships, and
 * the calculation that reads them.
 *
 * The cards are read out of the migration itself, so what is checked here is what
 * a company receives, not a copy of it.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { extraCharge } = require("@praxis/shared");
const rules = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.rules");

const SQL = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15870_extra_charge_rate_cards.sql"), "utf8");

/** `('CODE', DATE '…', … $card$ {json} $card$` → { CODE: json } */
const CARDS = {};
for (const m of SQL.matchAll(/\('([A-Za-z_]+)', DATE '\d{4}-\d{2}-\d{2}'[\s\S]*?\$card\$([\s\S]*?)\$card\$/g)) CARDS[m[1]] = JSON.parse(m[2]);
const { MAERSK, CMA_CGM, HAPAG_LLOYD, douala, kribi } = CARDS;

/** The fixed public holidays a company starts with. */
const isHoliday = rules.holidayTest(
  ["2000-01-01", "2000-02-11", "2000-05-01", "2000-05-20", "2000-08-15", "2000-12-25"].map((d) => ({ holiday_on: d, is_recurring: true })),
);

const box = (over = {}) => ({ key: "a", kind: "DRY", size: "40", qty: 1, arrived_on: "2026-12-01", left_on: null, returned_on: null, ...over });
const run = (over = {}) => rules.computeExtraCharges({
  boxes: [box()], line: MAERSK, port: douala, zone: "CITY", leaveOn: "2026-12-26", returnDays: null,
  freePort: null, freeEmpty: null, today: "2026-12-26", vatRate: 0.1925, isHoliday, ...over,
});
const charge = (r, code) => r.charges.find((c) => c.code === code);

describe("the cards Praxis ships", () => {
  test("every shipping line's card is one the API would accept", () => {
    for (const body of [MAERSK, CMA_CGM, HAPAG_LLOYD]) expect(extraCharge.lineBody.safeParse(body).error).toBeUndefined();
  });

  test("so is every port's", () => {
    for (const body of [douala, kribi]) expect(extraCharge.portBody.safeParse(body).error).toBeUndefined();
  });

  test("each line gives the free days of every destination there is", () => {
    const zones = [...SQL.matchAll(/\('CM', '([A-Z_]+)',/g)].map((m) => m[1]);
    expect(zones).toEqual(["CITY", "CENTRE", "EAST_WEST", "NORTH", "TD", "CF"]);
    for (const body of [MAERSK, CMA_CGM, HAPAG_LLOYD]) expect(body.free.map((f) => f.zone)).toEqual(zones);
    for (const body of [douala, kribi]) for (const z of body.storage.transit_zones) expect(zones).toContain(z);
  });
});

describe("storage, against a real terminal bill", () => {
  // Douala, October 2023: one 40' charged from 23/09 to 30/10. Billed: 32 days,
  // 9 at 600 and 12 at 2,400 for the port, the same again for the terminal, and
  // 200,000 for the yard.
  const r = run({ boxes: [box({ arrived_on: "2023-09-22", left_on: "2023-10-30" })], leaveOn: "2023-10-30", today: "2023-10-30" });

  test("the port counts 32 days, because Sundays are not counted", () => {
    expect(rules.storageDays("2023-09-22", "2023-10-30", douala.storage, isHoliday)).toBe(32);
  });

  test("each share is what the bill says", () => {
    const share = 9 * 600 + 12 * 2400;
    expect(charge(r, "STORAGE")).toMatchObject({ amount: share * 2, days: 21, shares: [{ name: "PAD", amount: share }, { name: "RTC", amount: share }] });
  });

  test("the yard is charged once", () => {
    expect(charge(r, "YARD").amount).toBe(200000);
  });
});

describe("demurrage", () => {
  test("a 40' unloaded on 01/12 is free until 11/12 and pays from 12/12", () => {
    const r = run({ leaveOn: "2026-12-11" });
    expect(r.free_until).toBe("2026-12-11");
    expect(charge(r, "DEMURRAGE")).toMatchObject({ amount: 0, days: 0, starts_on: "2026-12-12" });
    expect(charge(run({ leaveOn: "2026-12-12" }), "DEMURRAGE").amount).toBe(13465);
  });

  test("ten days at the first price, then the second", () => {
    const r = run({ leaveOn: "2026-12-26" });
    expect(r.boxes[0].charges.DEMURRAGE.steps).toEqual([
      { days: 10, price: 13465, amount: 134650 },
      { days: 5, price: 25445, amount: 127225 },
    ]);
  });

  test("agreed free days move the start and the ten days with it", () => {
    const r = run({ freePort: 21, leaveOn: "2026-12-26" });
    expect(charge(r, "DEMURRAGE")).toMatchObject({ days: 5, amount: 5 * 13465, starts_on: "2026-12-22" });
    expect(r.boxes[0].standard_free_days.port).toBe(11);
  });

  test("fewer free days than the standard count too", () => {
    expect(charge(run({ freePort: 7, leaveOn: "2026-12-08" }), "DEMURRAGE")).toMatchObject({ days: 1, amount: 13465 });
  });

  test("a reefer has two free days and its own price", () => {
    const r = run({ boxes: [box({ kind: "REEFER" })], leaveOn: "2026-12-04" });
    expect(charge(r, "DEMURRAGE")).toMatchObject({ days: 2, amount: 150000 });
  });

  test("a transit with CMA CGM goes straight to the second price", () => {
    const r = run({ line: CMA_CGM, zone: "TD", leaveOn: "2026-12-22" });
    expect(charge(r, "DEMURRAGE")).toMatchObject({ days: 1, amount: 25444 });
  });

  test("Hapag-Lloyd's prices have decimals and the total does not", () => {
    const r = run({ line: HAPAG_LLOYD, leaveOn: "2026-12-12" });
    expect(charge(r, "DEMURRAGE").amount).toBe(13465);
  });
});

describe("the port's other charges", () => {
  test("the yard starts on the 16th day after the box is unloaded", () => {
    expect(charge(run({ leaveOn: "2026-12-16" }), "YARD")).toMatchObject({ amount: 0, starts_on: "2026-12-17" });
    expect(charge(run({ leaveOn: "2026-12-17" }), "YARD").amount).toBe(200000);
  });

  test("a public holiday is not a storage day", () => {
    const days = (until) => rules.storageDays("2026-12-01", until, douala.storage, isHoliday);
    expect(days("2026-12-24")).toBe(20);
    expect(days("2026-12-25")).toBe(20);
    expect(days("2026-12-26")).toBe(21);
  });

  test("storage starts on the twelfth day counted, wherever that falls", () => {
    // 01/12/2026 is a Tuesday: 11 working days end on Monday 14/12.
    const r = run({ leaveOn: "2026-12-15" });
    expect(charge(r, "STORAGE")).toMatchObject({ starts_on: "2026-12-15", days: 1, amount: 1200 });
  });

  test("a transit, and the north, pay a quarter in Douala", () => {
    for (const zone of ["TD", "CF", "NORTH"]) expect(charge(run({ zone, leaveOn: "2026-12-15" }), "STORAGE").amount).toBe(300);
  });

  test("only a reefer is plugged in, each day it is there", () => {
    expect(charge(run(), "PLUGGING").amount).toBe(0);
    expect(charge(run({ boxes: [box({ kind: "REEFER" })], leaveOn: "2026-12-06" }), "PLUGGING")).toMatchObject({ days: 5, amount: 65000 });
  });

  test("a 45' pays the port what a 40' does", () => {
    expect(charge(run({ boxes: [box({ size: "45" })] }), "YARD").amount).toBe(200000);
  });

  test("the shares of a storage always add up to it", () => {
    const port = { ...kribi, storage: { ...kribi.storage, shares: [{ name: "A", percent: 33.3 }, { name: "B", percent: 66.7 }] } };
    const c = charge(run({ port }), "STORAGE");
    expect(c.shares[0].amount + c.shares[1].amount).toBe(c.amount);
  });
});

describe("detention", () => {
  const gone = (over) => box({ left_on: "2026-12-10", ...over });

  test("two days to bring the empty back are free in the port city", () => {
    expect(charge(run({ boxes: [gone({ returned_on: "2026-12-12" })] }), "DETENTION").amount).toBe(0);
    expect(charge(run({ boxes: [gone({ returned_on: "2026-12-14" })] }), "DETENTION")).toMatchObject({ days: 2, amount: 30000, starts_on: "2026-12-13" });
  });

  test("a box out and not back is counted to today", () => {
    expect(charge(run({ boxes: [gone()], today: "2026-12-15" }), "DETENTION").days).toBe(3);
  });

  test("a box still in the port has none until somebody says how long the trip takes", () => {
    expect(charge(run(), "DETENTION")).toMatchObject({ amount: 0, starts_on: null });
    expect(charge(run({ returnDays: 6 }), "DETENTION")).toMatchObject({ days: 4, amount: 60000 });
  });

  test("Chad has forty days with Maersk", () => {
    expect(charge(run({ zone: "TD", boxes: [gone({ returned_on: "2027-01-19" })] }), "DETENTION").amount).toBe(0);
    expect(charge(run({ zone: "TD", boxes: [gone({ returned_on: "2027-01-20" })] }), "DETENTION").days).toBe(1);
  });
});

describe("a file whose boxes leave on different days", () => {
  const boxes = [
    box({ key: "a", left_on: "2026-12-10", returned_on: "2026-12-11" }),
    box({ key: "b", left_on: "2026-12-14", returned_on: "2026-12-15" }),
    box({ key: "c", qty: 2 }),
  ];
  const r = run({ boxes, leaveOn: "2026-12-20", today: "2026-12-18" });

  test("a box that left keeps its own day; only the others follow the day tried", () => {
    expect(r.boxes.map((b) => b.until)).toEqual(["2026-12-10", "2026-12-14", "2026-12-20"]);
    expect(r.boxes[0].total).toBe(0);
    expect(r.boxes[1].charges.DEMURRAGE.amount).toBe(3 * 13465);
    expect(r.boxes[2].charges.DEMURRAGE.amount).toBe(2 * 9 * 13465);
  });

  test("a charge says the fewest and the most days, when the boxes do not all pay the same", () => {
    expect(charge(r, "DEMURRAGE")).toMatchObject({ least_days: 3, days: 9 });
    expect(charge(r, "YARD")).not.toHaveProperty("least_days");
    expect(charge(run({ boxes: [boxes[2]], leaveOn: "2026-12-20" }), "DEMURRAGE")).not.toHaveProperty("least_days");
  });

  test("the totals add up, and one more day costs only the boxes still there", () => {
    expect(r.total).toBe(r.boxes.reduce((a, b) => a + b.total, 0));
    expect(r.total).toBe(r.charges.reduce((a, c) => a + c.amount, 0));
    expect(r.boxes_in_port).toBe(2);
    expect(r.per_day).toBe(2 * (13465 + 1200));
  });

  test("the day that adds it really adds it", () => {
    const next = run({ boxes, leaveOn: "2026-12-21", today: "2026-12-18" });
    expect(next.total - r.total).toBe(r.per_day);
  });
});

describe("free until, and what is due today", () => {
  test("free until the day before the first charge, whoever bills it", () => {
    // Chad with Maersk: 18 free days from the line, but the yard is billed from the 16th day.
    const r = run({ zone: "TD", leaveOn: "2026-12-14" });
    expect(charge(r, "DEMURRAGE").starts_on).toBe("2026-12-19");
    expect(charge(r, "STORAGE").starts_on).toBe("2026-12-15");
    expect(r.free_until).toBe("2026-12-14");
    expect(r.total).toBe(0);
    expect(run({ zone: "TD", leaveOn: "2026-12-15" }).total).toBeGreaterThan(0);
  });

  test("a day that has not come has not happened", () => {
    const boxes = [
      box({ key: "a", left_on: "2027-01-10", returned_on: "2027-01-12" }),
      box({ key: "b", arrived_on: "2027-01-10" }),
      box({ key: "c", left_on: "2026-12-10" }),
    ];
    expect(rules.asOf(boxes, "2026-12-26")).toEqual([
      expect.objectContaining({ key: "a", left_on: null, returned_on: null }),
      expect.objectContaining({ key: "c", left_on: "2026-12-10" }),
    ]);
    // Planned to leave in January: still in the port today.
    expect(run({ boxes, leaveOn: "2026-12-26" }).boxes_in_port).toBe(2);
  });

  test("nothing is due before the ship arrives", () => {
    const r = run({ boxes: rules.asOf([box({ kind: "REEFER", arrived_on: "2027-01-10" })], "2026-12-26"), freePort: 0 });
    expect(r).toMatchObject({ total: 0, vat: 0, per_day: 0 });
  });
});

describe("tax and discount", () => {
  test("VAT is the company's rate, on top", () => {
    const r = run();
    expect(r.vat).toBe(Math.round(r.total * 0.1925));
    expect(r.total_with_vat).toBe(r.total + r.vat);
  });

  test("a discount is tried on what the shipping line bills, and nothing else", () => {
    const r = run({ discountPercent: 30, returnDays: 6 });
    const byLine = charge(r, "DEMURRAGE").amount + charge(r, "DETENTION").amount;
    expect(r.discount).toEqual({ percent: 30, on: byLine, amount: Math.round(byLine * 0.3), total: r.total - Math.round(byLine * 0.3), vat: expect.any(Number), total_with_vat: expect.any(Number) });
  });

  test("what is left to pay has its VAT counted after the discount", () => {
    const { discount: d, vat } = run({ discountPercent: 30, returnDays: 6 });
    expect(d.vat).toBe(Math.round(d.total * 0.1925));
    expect(d.vat).toBeLessThan(vat);
    expect(d.total_with_vat).toBe(d.total + d.vat);
    expect(run({ discountPercent: 0 }).discount).toBeNull();
  });
});

describe("a container type and a destination, as a price sees them", () => {
  test.each([
    [{ code: "FT40HC", extra: { size: "40HC", family: "DRY" } }, { kind: "DRY", size: "40", sure: true }],
    [{ code: "FT45HC", extra: { size: "45HC" } }, { kind: "DRY", size: "45", sure: true }],
    [{ code: "RF20", extra: { size: "20", family: "REEFER" } }, { kind: "REEFER", size: "20", sure: true }],
    [{ code: "TK20", extra: { size: "20", family: "ISOTANK" } }, { kind: "SPECIAL", size: "20", sure: true }],
    [{ code: "REEFER", extra: { special: true } }, { kind: "REEFER", size: "40", sure: false }],
  ])("%j", (type, expected) => expect(rules.boxKind(type)).toEqual(expected));

  const zones = [
    { zone_code: "CITY", is_default: true, match_words: ["douala"], match_countries: [], match_regions: ["littoral"] },
    { zone_code: "NORTH", match_words: ["garoua", "ngaoundere"], match_countries: [], match_regions: ["nord"] },
    { zone_code: "TD", match_words: ["n'djamena"], match_countries: ["TD"], match_regions: [] },
  ];

  /** The destinations of the migration itself, with their words. */
  const shipped = [...SQL.matchAll(/\('CM', '([A-Z_]+)',.*?(true|false),\s*'\{(.*?)\}',\s*'\{(.*?)\}',\s*'\{(.*)\}'\)/g)].map((m) => ({
    zone_code: m[1], is_default: m[2] === "true", match_countries: m[3].split(",").filter(Boolean),
    match_regions: m[4].split(",").filter(Boolean), match_words: m[5].replace(/''/g, "'").split(",").filter(Boolean),
  }));

  test.each([
    ["Garoua", { zone: "NORTH", sure: true }],
    ["Garoua Boulai", { zone: "EAST_WEST", sure: true }],
    ["Garoua-Boulaï, frontière", { zone: "EAST_WEST", sure: true }],
    ["N\u2019Djamena", { zone: "TD", sure: true }],
    ["Abéché, Tchad", { zone: "TD", sure: true }],
    ["Bangui via Douala", { zone: "CF", sure: false }],
    ["Bonabéri, Douala", { zone: "CITY", sure: true }],
    ["Bastos", { zone: "CITY", sure: false }],
  ])("%s", (place, expected) => {
    expect(shipped).toHaveLength(6);
    expect(rules.zoneFor(shipped, { words: [place] })).toEqual(expected);
  });

  test("the region of the library beats a town of the same name", () => {
    expect(rules.zoneFor(shipped, { region: "East", words: ["Garoua"] })).toEqual({ zone: "EAST_WEST", sure: true });
  });

  test("sea imports and road transit, and nothing else", () => {
    const service = (transport_mode, territory, captures_containers = true) => ({ transport_mode, territory, captures_containers });
    expect(rules.appliesTo(service("SEA", "INTERNATIONAL_IMPORT"))).toBe(true);
    expect(rules.appliesTo(service("SEA", "END_TO_END_INTERNATIONAL"))).toBe(true);
    expect(rules.appliesTo(service("ROAD", "TRANSIT_HINTERLAND"))).toBe(true);
    expect(rules.appliesTo(service("SEA", "INTERNATIONAL_EXPORT"))).toBe(false);
    expect(rules.appliesTo(service("RAIL", "TRANSIT_HINTERLAND"))).toBe(false);
    expect(rules.appliesTo(service("ROAD", "DOMESTIC_INLAND"))).toBe(false);
    expect(rules.appliesTo(service("SEA", "INTERNATIONAL_IMPORT", false))).toBe(false);
    expect(rules.appliesTo(null)).toBe(false);
  });

  test("the country settles a transit, then the region, then a town", () => {
    expect(rules.zoneFor(zones, { country: "TD", words: ["Douala"] })).toEqual({ zone: "TD", sure: true });
    expect(rules.zoneFor(zones, { country: "CM", words: ["Usine de Ngaoundéré, BP 12"] })).toEqual({ zone: "NORTH", sure: true });
    expect(rules.zoneFor(zones, { region: "Littoral", words: ["Bassa"] })).toEqual({ zone: "CITY", sure: true });
  });

  test("a place nobody recognises takes the default and says it is not sure", () => {
    expect(rules.zoneFor(zones, { words: ["Somewhere"] })).toEqual({ zone: "CITY", sure: false });
    expect(rules.zoneFor([], {})).toEqual({ zone: null, sure: true });
  });
});

describe("reading a rate card", () => {
  const repo = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.repo");

  test.each([["lineCardOn", { id: "l", country: "CM" }], ["portCardOn", { id: "p" }], ["fallbackOn", { scope: "LINE", country: "CM" }]])("%s wants the company's own day, and stops without it", async (name, asked) => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(repo[name](client, { ...asked, on: "2026-12-01" })).rejects.toThrow(/own day/);
    expect(client.query).not.toHaveBeenCalled();
    await repo[name](client, { ...asked, on: "2026-12-01", today: "2026-12-27" });
    expect(client.query.mock.calls[0][1]).toEqual(expect.arrayContaining(["2026-12-01", "2026-12-27"]));
  });
});
