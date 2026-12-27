"use strict";
/**
 * The empty container's way back (milestone.returns, milestone.reminders; owner,
 * 26/12/2026). The shipping line gives a number of days from the day the container
 * leaves the port, file by file, and charges after the last one.
 */

const mockNotify = jest.fn(async () => ({ notification_id: "n" }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
const mockSetting = jest.fn();
jest.mock("../../src/shared/config/settings", () => ({ getSetting: (_c, section, key, fallback) => mockSetting(section, key) ?? fallback }));

const cal = require("../../src/modules/operations/milestone/milestone.calendar");
const returns = require("../../src/modules/operations/milestone/milestone.returns");
const { computeSchedule } = require("../../src/modules/operations/milestone/milestone.schedule");
const { remind } = require("../../src/modules/operations/milestone/milestone.reminders");
const repo = require("../../src/modules/operations/milestone/milestone.repo");
const people = require("../../src/modules/notification/notification.repo");


const spec = cal.DEFAULT_CALENDAR;
const day = (d) => cal.dueBy(spec, d);
const iso = (at) => (at ? cal.localDate(spec, at) : null);

describe("which stage it is", () => {
  test.each([["EMPTY_RETURN", true], ["EMPTY_RELEASE", true], ["EMPTY_CONTAINER_RETURNED", true], ["EMPTY_RETURN_2", true], ["DELIVERY", false], ["EMPTY_WAREHOUSE", false]])("%s: %s", (code, is) => {
    expect(returns.isReturn({ code })).toBe(is);
  });
  test("never the one that carries the promise", () => expect(returns.isReturn({ code: "EMPTY_RETURN", is_target_lock: true })).toBe(false));
});

describe("what a file knows of it", () => {
  const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const exit = { code: "TERMINAL_EXIT", status: "DONE", completed_at: "2027-01-05T15:00:00Z" };
  const way = (stage, facts, stages = [exit]) =>
    returns.wayBack({ code: "EMPTY_RETURN", ...stage }, { stages, facts, policy: { emptyReturnDays: 1 }, isoDate, dayOf: (at) => cal.localDate(spec, new Date(at)) });

  test("the day typed by a person, then the containers' own, then the terminal exit", () => {
    expect(way({ free_from: "2027-01-03" }, { left_on: "2027-01-04" }).leftOn).toBe("2027-01-03");
    expect(way({}, { left_on: "2027-01-04" }).leftOn).toBe("2027-01-04");
    expect(way({}, null).leftOn).toBe("2027-01-05");
    expect(way({}, null, []).leftOn).toBeNull();
  });

  test("abroad only when both countries are known and differ", () => {
    expect(way({}, { delivery_country: "AA", home_country: "BB" }).abroad).toBe(true);
    for (const facts of [{ delivery_country: "bb ", home_country: "BB" }, { home_country: "BB" }, null]) expect(way({}, facts).abroad).toBe(false);
  });

  test("the last free day is that day and the days agreed, weekends included", () => {
    expect(returns.lastFreeDay(way({}, { left_on: "2027-01-03", free_days: 10 }))).toBe("2027-01-13");
    expect(returns.lastFreeDay(way({}, { left_on: "2027-01-03", free_days: 0 }))).toBe("2027-01-03");
    expect(returns.lastFreeDay(way({}, { left_on: "2027-01-03", free_days: null }))).toBeNull();
  });
});

describe("the dates of the file", () => {
  const PROMISE = "2027-01-15"; // a Friday
  /** Exit, delivery, empty back, file closed: the end of a sea import. */
  const chain = (back, { exitDone = null, delivered = null, planned = {} } = {}) => [
    { key: "exit", code: "TERMINAL_EXIT", seq: 1, weight: 40, status: exitDone ? "DONE" : "PENDING", completedAt: exitDone, plannedDue: planned.exit || null },
    { key: "lock", code: "DELIVERY", seq: 2, weight: 40, isTargetLock: true, status: delivered ? "DONE" : "PENDING", completedAt: delivered, plannedDue: day(PROMISE) },
    { key: "back", code: "EMPTY_RETURN", seq: 3, weight: 10, status: "PENDING", plannedDue: planned.back || null, wayBack: { days: null, leftOn: null, abroad: false, after: 1, ...back } },
    { key: "end", code: "FILE_CLOSED", seq: 4, weight: 10, status: "PENDING", plannedDue: planned.end || null },
  ];
  const plan = (stages, now = "2027-01-04T08:00:00Z") => {
    const r = computeSchedule({ stages, now: new Date(now), openedAt: new Date("2027-01-04T08:00:00Z"), targetDate: day(PROMISE), promised: true, calendar: spec });
    return Object.fromEntries(r.stages.map((s) => [s.key, { due: iso(s.plannedDue), expected: iso(s.forecastDue), health: s.health }]));
  };

  test("nothing typed, in the country: the working day after the delivery, and it follows it", () => {
    expect(plan(chain({})).back.due).toBe("2027-01-16");
    expect(plan(chain({}, { exitDone: new Date("2027-01-11T10:00:00Z"), delivered: new Date("2027-01-12T15:00:00Z") }), "2027-01-12T16:00:00Z").back.due).toBe("2027-01-13");
    expect(plan(chain({ after: 3 })).back.due).toBe("2027-01-19");
  });

  test("nothing typed, abroad: no date, never late, and what waits for it has none either", () => {
    for (const now of ["2027-01-04T08:00:00Z", "2027-03-01T08:00:00Z"]) {
      const out = plan(chain({ abroad: true }, { exitDone: new Date("2027-01-06T10:00:00Z"), delivered: new Date("2027-01-15T10:00:00Z"), planned: { back: day("2027-01-18"), end: day("2027-01-19") } }), now);
      expect([out.back, out.end]).toEqual([{ due: null, expected: null, health: "OK" }, { due: null, expected: null, health: "OK" }]);
    }
  });

  test("nothing typed and the day behind us: no longer said, and never late", () => {
    const out = plan(chain({}, { delivered: new Date("2027-01-12T10:00:00Z"), planned: { back: day("2027-01-13") } }), "2027-01-20T08:00:00Z");
    expect(out.back).toEqual({ due: null, expected: null, health: "OK" });
  });

  test("typed before it leaves the port: counted from the day it should", () => {
    const out = plan(chain({ days: 10 }));
    expect(out.back.due).toBe(returns.plusDays(out.exit.expected, 10));
  });

  test("typed, and out of the port: the last free day, at home and abroad, wherever the delivery moves", () => {
    for (const abroad of [false, true]) {
      const out = plan(chain({ days: 10, leftOn: "2027-01-06", abroad }, { exitDone: new Date("2027-01-06T10:00:00Z") }), "2027-01-07T08:00:00Z");
      expect(out.back).toMatchObject({ due: "2027-01-16", expected: "2027-01-16", health: "OK" });
      expect(out.end.due >= "2027-01-16").toBe(true);
    }
  });

  test("late from the day after the last free day, and not on the day itself", () => {
    const at = (now) => plan(chain({ days: 10, leftOn: "2027-01-06" }, { exitDone: new Date("2027-01-06T10:00:00Z"), delivered: new Date("2027-01-15T10:00:00Z") }), now).back;
    expect(at("2027-01-16T16:00:00Z").health).toBe("DUE");
    expect(at("2027-01-17T19:00:00Z")).toMatchObject({ due: "2027-01-16", health: "DELAYED" });
  });

  test("late whatever else is late: the shipping line charges all the same", () => {
    const out = plan(chain({ days: 2, leftOn: "2027-01-06" }, { exitDone: new Date("2027-01-06T10:00:00Z") }), "2027-01-20T08:00:00Z");
    expect([out.lock.health, out.back.health]).toEqual(["BREACH_FORECAST", "DELAYED"]);
  });

  test("it takes no share of the time from the work before the delivery", () => {
    const [with10, without] = [plan(chain({ days: 10, leftOn: "2027-01-06" })), plan(chain({}))];
    expect(with10.exit).toEqual(without.exit);
    expect(with10.lock).toEqual(without.lock);
  });
});

describe("the three reminders", () => {
  const NOW = new Date("2027-01-11T05:00:00Z"); // six in the morning in Douala
  const box = (over = {}) => ({ milestone_instance_id: "m-1", dossier_id: "d-1", ref: "F-1", client_name: "Acme", in_charge: "ama", last_day: "2027-01-13", ...over });
  let policy;
  let due;

  beforeEach(() => {
    jest.restoreAllMocks();
    mockNotify.mockClear();
    policy = null;
    due = [box()];
    mockSetting.mockImplementation((_s, key) => (key === "milestone_policy" ? policy : undefined));
    jest.spyOn(repo, "returnsDue").mockImplementation(async () => due);
    jest.spyOn(repo, "markReminded").mockResolvedValue();
    jest.spyOn(people, "recipientsWithPermission").mockImplementation(async (_c, _m, action) => (action === "edit" ? ["ama", "brice"] : ["ama", "brice", "fred"]));
  });
  const client = { query: jest.fn(async () => ({ rows: [] })) };
  const run = (now = NOW) => remind(client, { now });
  const sent = () => mockNotify.mock.calls.map(([, n]) => n);

  test("2 days before, the day before and the day itself, until the company says otherwise", async () => {
    await expect(run()).resolves.toEqual({ reminded: 1 });
    expect(repo.returnsDue).toHaveBeenCalledWith(client, { today: "2027-01-11", before: [2, 1, 0] });
    expect(repo.markReminded).toHaveBeenCalledWith(client, { stages: ["m-1"], today: "2027-01-11" });
    policy = { emptyReminders: [5] };
    await run();
    expect(repo.returnsDue).toHaveBeenLastCalledWith(client, { today: "2027-01-11", before: [5] });
    policy = { emptyReminders: [] };
    await expect(run()).resolves.toEqual({ reminded: 0 });
    expect(repo.returnsDue).toHaveBeenCalledTimes(2);
  });

  test("the person in charge is told how long is left and what it costs, in both languages", async () => {
    await run();
    const [n] = sent();
    expect(n).toMatchObject({ userId: "ama", eventTypeKey: "milestone.empty_due", category: "files", entityRef: "dossier:d-1", url: "/operations/files/d-1?tab=milestones" });
    expect(n.title).toBe("Empty container due back in 2 days, file F-1");
    expect(n.fr.title).toBe("Conteneur vide à rendre dans 2 jours, dossier F-1");
    expect(n.body).toMatch(/last free day.*charges for each day/);
    expect(n.fr.body).toMatch(/dernier jour gratuit/);
  });

  test("tomorrow and today are said as such", async () => {
    await run(new Date("2027-01-12T05:00:00Z"));
    await run(new Date("2027-01-13T05:00:00Z"));
    expect(sent().map((n) => [n.title, n.fr.title])).toEqual([
      ["Empty container due back tomorrow, file F-1", "Conteneur vide à rendre demain, dossier F-1"],
      ["Empty container due back today, file F-1", "Conteneur vide à rendre aujourd'hui, dossier F-1"],
    ]);
  });

  test("several files are one message with a list", async () => {
    due = [box(), box({ milestone_instance_id: "m-2", dossier_id: "d-2", ref: "F-2", last_day: "2027-01-12" })];
    await run();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ title: "2 empty containers are due back", entityRef: null, about: { variant: "many", count: 2 } });
    expect(sent()[0].about.items[1][0]).toMatch(/^F-2, Acme: .*tomorrow$/);
  });

  test("a file nobody is in charge of goes to whoever may change files", async () => {
    due = [box({ in_charge: null })];
    await run();
    expect(sent().map((n) => n.userId)).toEqual(["ama", "brice"]);
  });

  test("nothing due, nobody told", async () => {
    due = [];
    await expect(run()).resolves.toEqual({ reminded: 0 });
    expect(mockNotify).not.toHaveBeenCalled();
  });
});
