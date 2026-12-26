"use strict";
/**
 * The morning warnings of a sea import (extra_charge_simulation.warnings.js;
 * owner, 26/12/2026): who hears what, once, in one message.
 *
 *   the person in charge hears three days before the free time ends, and the
 *   first day that costs;
 *   the roles in Also Tell and the CEO hear only that it started to cost.
 *
 * What a file costs is the estimate's own business (extra-charge-cards.test.js),
 * and the whole run on a real file is tests/integration/extra-charges.test.js.
 */

const mockNotify = jest.fn(async () => ({ notification_id: "n" }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn() }));
const mockSetting = jest.fn();
jest.mock("../../src/shared/config/settings", () => ({ getSetting: (_c, _s, _k, fallback) => mockSetting() ?? fallback, getRule: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ todayOf: async () => "2027-01-10", timezoneOf: async () => "Africa/Douala" }));

const repo = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.repo");
const service = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.service");
const people = require("../../src/modules/notification/notification.repo");
const warnings = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.warnings");
const { compose } = require("../../src/shared/notifications/mail/compose");

const NOW = new Date("2027-01-10T06:10:00Z");
const ROLES = { OPERATIONS: ["head"], SALES: [], CEO: ["boss"], FLEET: ["fred"] };
const client = { query: jest.fn(async () => ({ rows: [] })) };
const file = (over = {}) => ({
  dossier_id: "d-1", ref: "SM-1", client_name: "Acme", captures_containers: true, transport_mode: "SEA", territory: "NATIONAL",
  owner_ops_id: "ama", in_charge_active: true, in_charge_name: "Ama Koffi", told_step: null, ...over,
});
/** What the estimate says of a file: free until that day, a day costs this, so much is due. */
const costs = (free_until, per_day = 59180, over = {}) => ({
  result: {
    free_until, per_day, boxes_in_port: 2, currency: "XAF", is_estimate: false, line: { name: "Maersk" }, port: { name: "Douala" },
    today: { per_day, total: 118360 }, ...over,
  },
});
let files;
let estimates;
let policy;

beforeEach(() => {
  jest.restoreAllMocks();
  mockNotify.mockClear();
  files = [file()];
  estimates = {};
  policy = null;
  mockSetting.mockImplementation(() => policy);
  jest.spyOn(repo, "openFiles").mockImplementation(async () => files);
  jest.spyOn(repo, "markTold").mockResolvedValue();
  jest.spyOn(service, "estimateFile").mockImplementation(async (_c, id) => {
    const said = estimates[id];
    if (said instanceof Error) throw said;
    return said;
  });
  jest.spyOn(people, "roleCodeRecipients").mockImplementation(async (_c, codes) => [...new Set(codes.flatMap((c) => ROLES[c] || []))]);
  jest.spyOn(people, "recipientsWithPermission").mockImplementation(async (_c, _m, action) => (action === "edit" ? ["ama", "brice"] : ["ama", "brice", "head"]));
});

const run = () => warnings.tell(client, { now: NOW });
const plain = (s) => String(s).replace(/\u00a0/g, " ");
/** Who was told, and what each was sent, its no-break spaces made plain. */
const told = () => Object.fromEntries(mockNotify.mock.calls.map(([, n]) => [n.userId, { ...n, body: plain(n.body) }]));
const marks = () => repo.markTold.mock.calls.map(([, id, step]) => [id, step]);
const mail = (n, lang = "en") => compose({
  alert: { eventTypeKey: n.eventTypeKey, title: n.title, body: n.body, category: n.category, linkUrl: n.url, about: n.about }, lang, tz: "Africa/Douala", origin: "https://acme.test", now: NOW,
});

describe("where a file stands", () => {
  const at = (free_until, over) => warnings.stepOf(costs(free_until, 1, over).result, "2027-01-10");
  test("three days before the free time ends, not four, and paid the day after it", () => {
    expect([at("2027-01-14"), at("2027-01-13"), at("2027-01-10"), at("2027-01-09")]).toEqual([null, "SOON", "SOON", "PAID"]);
  });
  test("nothing is said once every container has left, or while the file cannot be worked out", () => {
    expect(at("2027-01-09", { boxes_in_port: 0 })).toBeNull();
    expect(warnings.stepOf(null, "2027-01-10")).toBeNull();
  });
});

describe("three days before", () => {
  beforeEach(() => { estimates["d-1"] = costs("2027-01-13"); });

  test("the person in charge alone is told, with what the next day will cost", async () => {
    await expect(run()).resolves.toEqual({ looked: 1, failed: 0, news: 1, told: 1 });
    expect(Object.keys(told())).toEqual(["ama"]);
    expect(told().ama).toMatchObject({
      eventTypeKey: "extra_charges.free_time_ending", category: "files", priority: "NORMAL", confirmCommitted: true,
      entityRef: "dossier:d-1", url: "/operations/files/d-1?tab=extra-charges",
      title: "Free time ends on 13 January, file SM-1",
      body: "Still in the port: 2 containers. After that day, each extra day costs 59,180 XAF (before VAT).",
    });
    expect(plain(told().ama.fr.title)).toBe("La franchise au port se termine le 13 janvier, dossier SM-1");
    expect(plain(told().ama.fr.body)).toBe("Encore au port : 2 conteneurs. Après ce jour, chaque jour de plus coûte 59 180 XAF (hors TVA).");
    // The price is that of the first day that is not free, not today's.
    expect(service.estimateFile).toHaveBeenLastCalledWith(client, "d-1", { leave_on: "2027-01-13" });
    expect(marks()).toEqual([["d-1", "SOON"]]);
  });

  test("a rate or a date that is not certain is said in one word", async () => {
    estimates["d-1"] = costs("2027-01-13", 59180, { is_estimate: true });
    await run();
    expect(told().ama.body).toMatch(/59,180 XAF \(before VAT, estimate\)\.$/);
    expect(plain(told().ama.fr.body)).toMatch(/59 180 XAF \(hors TVA, estimation\)\.$/);
  });

  test("nobody is in charge: whoever may change the files hears, and knows it", async () => {
    files = [file({ owner_ops_id: null, in_charge_active: null, in_charge_name: null })];
    await run();
    expect(Object.keys(told()).sort()).toEqual(["ama", "brice"]);
    expect(told().brice.body).toMatch(/Nobody is in charge of the file\.$/);
    mockNotify.mockClear();
    people.recipientsWithPermission.mockResolvedValue([]);
    await run();
    expect(Object.keys(told())).toEqual(["boss"]);
  });
});

describe("the first day that costs", () => {
  beforeEach(() => { estimates["d-1"] = costs("2027-01-09"); });

  test("the person in charge, the roles in Also Tell and the CEO are told what a day costs", async () => {
    files = [file({ told_step: "SOON" })];
    await run();
    expect(Object.keys(told()).sort()).toEqual(["ama", "boss", "head"]);
    expect(told().ama).toMatchObject({
      eventTypeKey: "extra_charges.started", priority: "HIGH", title: "Extra charges have started on file SM-1",
      body: "Free time ended on 9 January. Still in the port: 2 containers. Each extra day now costs 59,180 XAF (before VAT).",
    });
    expect(told().boss.body).toMatch(/In charge: Ama Koffi\.$/);
    expect(plain(told().boss.fr.body)).toBe("La franchise au port s'est terminée le 9 janvier. Encore au port : 2 conteneurs. Chaque jour de plus coûte maintenant 59 180 XAF (hors TVA). Responsable du dossier : Ama Koffi.");
    expect(marks()).toEqual([["d-1", "PAID"]]);
  });

  test("a company that ticked other roles has those told instead", async () => {
    policy = { alsoTell: ["FLEET"] };
    await run();
    expect(Object.keys(told()).sort()).toEqual(["ama", "boss", "fred"]);
    // Somebody who may not open the files gets no address to them.
    expect(told().fred).toMatchObject({ url: null, entityRef: null });
  });
});

describe("once", () => {
  test("what people know already is not said again, and is forgotten once it is no longer true", async () => {
    files = [file({ told_step: "PAID" })];
    estimates["d-1"] = costs("2027-01-09");
    await expect(run()).resolves.toMatchObject({ news: 0, told: 0 });
    expect(marks()).toEqual([]);
    // The ship comes later than expected: the free time is far away again.
    estimates["d-1"] = costs("2027-02-20");
    await run();
    expect(mockNotify).not.toHaveBeenCalled();
    expect(marks()).toEqual([["d-1", null]]);
  });

  test("one file that cannot be worked out does not keep the others from being told", async () => {
    files = [file(), file({ dossier_id: "d-2", ref: "SM-2" })];
    estimates = { "d-1": new Error("no rate"), "d-2": costs("2027-01-13") };
    await expect(run()).resolves.toEqual({ looked: 1, failed: 1, news: 1, told: 1 });
    expect(marks()).toEqual([["d-2", "SOON"]]);
  });

  test("an export, and a road file inside the country, have no free time to end", async () => {
    files = [file({ territory: "INTERNATIONAL_EXPORT" }), file({ transport_mode: "ROAD" })];
    await expect(run()).resolves.toMatchObject({ looked: 0, news: 0 });
  });
});

describe("one message, whatever became due", () => {
  beforeEach(() => {
    files = [file(), file({ dossier_id: "d-2", ref: "SM-2" }), file({ dossier_id: "d-3", ref: "SM-3" })];
    estimates = { "d-1": costs("2027-01-13"), "d-2": costs("2027-01-09"), "d-3": costs("2027-01-08", 0) };
  });

  test("what costs already comes first", async () => {
    await run();
    expect(mockNotify).toHaveBeenCalledTimes(3);
    expect(told().ama).toMatchObject({
      eventTypeKey: "extra_charges.started", url: "/operations/files", entityRef: null,
      title: "Extra charges are running on 2 files, and free time ends soon on 1 file",
      body: "SM-3, Acme: free time ended on 8 January. SM-2, Acme: free time ended on 9 January, each extra day costs 59,180 XAF (before VAT). SM-1, Acme: free until 13 January, then each extra day costs 59,180 XAF (before VAT).",
    });
    expect(plain(told().ama.fr.title)).toBe("Des charges additionnelles courent sur 2 dossiers, et la franchise au port se termine bientôt pour 1 dossier");
    // The CEO hears of the two that cost, not of the one that is still free.
    expect(told().boss.title).toBe("Extra charges are running on 2 files");
  });

  test("the email says it in full, in both languages", async () => {
    await run();
    const en = mail(told().ama);
    expect(en.heading).toBe("Extra charges are running on 2 files");
    expect(en.lead.join(" ")).toBe("The port and the shipping line charge every extra day. Free time ends soon on 1 file.");
    expect(en.list.items).toHaveLength(3);
    const fr = mail(told().ama, "fr");
    expect(plain(fr.lead.join(" "))).toBe("Le port et la compagnie maritime facturent chaque jour de plus. La franchise au port se termine bientôt pour 1 dossier.");

    mockNotify.mockClear();
    files = [file()];
    estimates["d-1"] = costs("2027-01-09");
    await run();
    const one = mail(told().boss);
    expect(one.heading).toBe("Extra charges have started on file SM-1");
    expect(plain(one.lead.join(" "))).toBe("Free time at the port ended on 9 January. Still in the port: 2 containers. Each extra day now costs 59,180 XAF (before VAT). Ama Koffi is in charge of the file.");
    expect(one.facts.map((f) => [f.label, plain(f.value)])).toEqual(expect.arrayContaining([["Shipping Line", "Maersk"], ["Port", "Douala"], ["Due Today, Before VAT", "118,360 XAF"]]));
    expect(one.action).toEqual({ href: "https://acme.test/operations/files/d-1?tab=extra-charges", label: "See the Extra Charges" });
  });
});
