/**
 * The estimate of the extra charges as the client reads it
 * (templates/extra-charges.js). The amounts themselves are the calculator's;
 * here is what the page chooses to list and how it says it.
 */
"use strict";
const { EXTRA_CHARGES, EXTRA_CHARGE_SIMULATION } = require("../../src/services/documents/templates/extra-charges");
const kit = require("../../src/services/documents/templates/kit");
const registry = require("../../src/services/documents/templates/registry");

const read = (tpl, language, over = {}) => tpl
  .build({ ...tpl.sampleData, ...over }, { ...kit.defaults(), language }, { legal_name: "Notre Société SARL" }, null)
  .replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/[\s\u00a0\u202f]+/g, " ");

/** A container, or several with the same dates, with only the charges named. */
const box = (en, over = {}, charges = {}) => ({
  qty: 1, en, fr: en, no: null, leaves_on: "2026-08-08", left: false, free_until: "2026-07-30", ...over,
  charges: Object.fromEntries(["DEMURRAGE", "STORAGE", "YARD", "PLUGGING", "DETENTION"]
    .map((code) => [code, { amount: 0, days: 0, starts_on: null, ...(charges[code] || {}) }])),
});
/** Due, at one price a day unless `steps` says another count of them. */
const due = (starts_on, days, amount, steps = [{ days, price: days ? amount / days : amount, amount }]) => ({ starts_on, days, amount, steps });
const withBoxes = (...boxes) => {
  const total = boxes.flatMap((b) => Object.values(b.charges)).reduce((n, c) => n + c.amount, 0);
  const vat = Math.round(total * 0.1925);
  return { boxes, total, totals: { vat_total: vat, total_ttc: total + vat } };
};
const nothingDue = { per_day: 0, ...withBoxes(box("40' HC", { leaves_on: "2026-07-29" }, {
  DEMURRAGE: due("2026-07-31", 0, 0), STORAGE: due("2026-08-05", 0, 0), YARD: due("2026-08-07", null, 0),
})) };

describe("the extra charges estimate", () => {
  test("lists what is due, and leaves out what costs nothing", () => {
    const page = read(EXTRA_CHARGES, "en");
    for (const word of ["Demurrage", "Port storage", "Yard occupancy", "Once"]) expect(page).toContain(word);
    for (const word of ["Reefer plugging", "Container detention"]) expect(page).not.toContain(word);
  });

  test("while nothing is due, says from when each charge would start, and no charge the shipment cannot have", () => {
    const page = read(EXTRA_CHARGE_SIMULATION, "en", nothingDue);
    for (const day of ["31/07/2026", "05/08/2026", "07/08/2026"]) expect(page).toContain(day);
    expect(page).not.toMatch(/Reefer plugging|Container detention|Each Extra Day|Once/);
  });

  // A reefer pays its plugging from the first day, free time or not.
  test.each([["en", "Free Time Until", /nothing is billed/i], ["fr", "Franchise jusqu'au", /rien n'est facturé/i]])("speaks of free time, never of nothing billed (%s)", (language, label, never) => {
    expect(read(EXTRA_CHARGES, language)).toContain(label);
    expect(EXTRA_CHARGES.email.body[language]).not.toMatch(never);
    expect(read(EXTRA_CHARGES, language)).not.toMatch(never);
  });

  test("containers that do not share their free days are apart, each with its own date and days", () => {
    const page = read(EXTRA_CHARGES, "en", withBoxes(
      box("40' HC", { qty: 2, free_until: "2026-12-15" }, { DEMURRAGE: due("2026-12-16", 15, 523750, [{ days: 11, price: 14000 }, { days: 4, price: 26968.75 }]), STORAGE: due("2026-12-19", 9, 21600, [{ days: 9, price: 1200, amount: 21600 }]) }),
      box("40' HC Reefer", { free_until: "2026-12-06" }, { DEMURRAGE: due("2026-12-07", 24, 1800000), STORAGE: due("2026-12-19", 9, 10800), PLUGGING: due("2026-12-06", 25, 325000) }),
    ));
    expect(page).toContain("06/12/2026 (1 × 40' HC Reefer), 15/12/2026 (2 × 40' HC)");
    expect(page).toMatch(/Demurrage, 1 × 40' HC Reefer 07\/12\/2026 24 75 000 1 800 000 346 500 2 146 500/);
    expect(page).toMatch(/Demurrage, 2 × 40' HC 16\/12\/2026 15 Varies 523 750 100 822 624 572/);
    // They share the port's dates: one line, and no name on it.
    expect(page).toMatch(/Port storage 19\/12\/2026 9 3 600 32 400 6 237 38 637/);
  });

  test("containers of one kind unloaded and leaving on different days are told apart by their numbers", () => {
    const page = read(EXTRA_CHARGES, "fr", withBoxes(
      box("40' HC", { no: "MSKU7654328", left: true, leaves_on: "2026-12-17", free_until: "2026-12-13" }, { DEMURRAGE: due("2026-12-14", 4, 53860) }),
      box("40' HC", { no: "MSKU1234565", leaves_on: "2026-12-30", free_until: "2026-12-15" }, { DEMURRAGE: due("2026-12-16", 15, 261875), YARD: due("2026-12-21", null, 200000) }),
    ));
    expect(page).toContain("17/12/2026 (MSKU7654328), 30/12/2026 (MSKU1234565)");
    expect(page).toContain("13/12/2026 (MSKU7654328), 15/12/2026 (MSKU1234565)");
    expect(page).toMatch(/Surestaries, MSKU7654328 14\/12\/2026 4 /);
    expect(page).toMatch(/Surestaries, MSKU1234565 16\/12\/2026 15 /);
    expect(page).toMatch(/Encombrement, MSKU1234565 21\/12\/2026 Une fois/);
  });

  test("a file of many dates stays on one page: a line for each kind, with the first date and the days from least to most", () => {
    const boxes = Array.from({ length: 30 }, (_, i) => box(i % 2 ? "40' HC" : "20' Dry", {
      no: `MSKU${1000000 + i}`, free_until: `2026-12-${String(i + 1).padStart(2, "0")}`, leaves_on: `2027-01-${String((i % 9) + 10)}`,
    }, { DEMURRAGE: due(`2026-12-${String(i + 2).padStart(2, "0")}`, 40 - i, 10000) }));
    const page = read(EXTRA_CHARGES, "en", withBoxes(...boxes));
    expect(page).toMatch(/Demurrage, 15 × 20' Dry 02\/12\/2026 12 to 40 Varies 150 000 28 875 178 875/);
    expect(page).toMatch(/Demurrage, 15 × 40' HC 03\/12\/2026 11 to 39 Varies 150 000 28 875 178 875/);
    expect(page).toMatch(/First Free Time Ends On 01\/12\/2026/i);
    expect(page).toMatch(/Last One Leaves the Port On 18\/01\/2027/i);
    expect(page).toContain("do not all share the same dates");
    expect(page).toContain("Page 1 / 1");
  });

  test("the email names one date only when every container shares it", () => {
    const copy = (over) => registry.emailCopy("EXTRA_CHARGES", { ...EXTRA_CHARGES.sampleData, ...over }, { language: "en", entity: { legal_name: "Notre Société" } }).body;
    expect(copy({})).toMatch(/leave the port on 08\/08\/2026.*Free time runs until 30\/07\/2026\./s);
    const apart = copy({ leave_on: null, last_leave_on: "2026-08-08", free_until: null, first_free_until: "2026-07-30" });
    expect(apart).toMatch(/if the last containers leave the port on 08\/08\/2026.*not end on the same day for every container: the first ends on 30\/07\/2026\./s);
    expect(apart).not.toMatch(/Free time runs until|[{}[\]]/);
  });
});
