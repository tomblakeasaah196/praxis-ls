"use strict";
/**
 * Telling people that work is late (milestone.late.js; owner, 24/12/2026): who
 * hears what, once, in one message. The company's own rules are pinned here:
 *
 *   the person in charge hears of each late milestone of their files,
 *   the roles ticked in Also Tell hear of every file's,
 *   the CEO hears only when a promised date has passed.
 */

const mockNotify = jest.fn(async () => ({ notification_id: "n" }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
const mockEmit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: (...a) => mockEmit(...a), audit: jest.fn(), resolveActorId: jest.fn() }));
const mockSetting = jest.fn();
jest.mock("../../src/shared/config/settings", () => ({ getSetting: (_c, section, key, fallback) => mockSetting(section, key) ?? fallback }));

const repo = require("../../src/modules/operations/milestone/milestone.repo");
const people = require("../../src/modules/notification/notification.repo");
const late = require("../../src/modules/operations/milestone/milestone.late");
const { compose } = require("../../src/shared/notifications/mail/compose");

const NOW = new Date("2026-12-24T17:00:00Z");
const ROLES = { OPERATIONS: ["ama", "brice"], SALES: ["sam"], CEO: ["boss"], FLEET: ["fred"] };
const FILE = { dossier_id: "d-1", ref: "SM-1", client_name: "Acme", owner_ops_id: "ama", in_charge_active: true, in_charge_name: "Ama Koffi" };
const stage = (over = {}) => ({
  ...FILE, milestone_instance_id: "m-1", stage_seq: 3, code: "ARRIVED", label: "Navire arrivé", label_en: "Vessel arrived",
  health: "DELAYED", told_health: null, planned_due: "2026-12-22", forecast_due: "2026-12-26", owner_tier: "CARRIER", is_target_lock: false, ...over,
});
const breach = (over = {}) => stage({ health: "BREACH_FORECAST", ...over });

const client = { query: jest.fn(async () => ({ rows: [] })) };
let stages;
let releases;
let policy;

beforeEach(() => {
  jest.restoreAllMocks();
  mockNotify.mockClear();
  mockEmit.mockClear();
  stages = [];
  releases = [];
  policy = null;
  mockSetting.mockImplementation((_s, key) => (key === "milestone_policy" ? policy : undefined));
  jest.spyOn(repo, "lateStages").mockImplementation(async () => stages);
  jest.spyOn(repo, "untoldReleases").mockImplementation(async () => releases);
  jest.spyOn(repo, "forgetTold").mockResolvedValue();
  jest.spyOn(repo, "markTold").mockResolvedValue();
  jest.spyOn(people, "roleCodeRecipients").mockImplementation(async (_c, codes) => [...new Set(codes.flatMap((c) => ROLES[c] || []))]);
  jest.spyOn(people, "recipientsWithPermission").mockImplementation(async (_c, _m, action) => (action === "edit" ? ["ama", "brice"] : ["ama", "brice", "fred"]));
});

const run = () => late.tell(client, { now: NOW });
/** Who was told, and what each was sent. */
const told = () => Object.fromEntries(mockNotify.mock.calls.map(([, n]) => [n.userId, n]));
const mail = (n, lang = "en") => compose({
  alert: { eventTypeKey: n.eventTypeKey, title: n.title, body: n.body, category: n.category, linkUrl: n.url, about: n.about }, lang, tz: "Africa/Douala", origin: "https://acme.test", now: NOW,
});

describe("who hears that a milestone is late", () => {
  test("the person in charge, and the two roles ticked until the company says otherwise; not the CEO", async () => {
    stages = [stage()];
    await expect(run()).resolves.toEqual({ news: 1, told: 3, reminded: 0 });
    expect(Object.keys(told()).sort()).toEqual(["ama", "brice", "sam"]);
    for (const n of Object.values(told())) expect(n).toMatchObject({ eventTypeKey: "milestone.overdue", category: "files", priority: "NORMAL", confirmCommitted: true });
  });

  test("a company that ticked other roles has those told instead", async () => {
    policy = { alsoTell: ["FLEET"] };
    stages = [stage({ owner_ops_id: "brice", in_charge_name: "Brice" })];
    await run();
    expect(Object.keys(told()).sort()).toEqual(["brice", "fred"]);
  });

  test("a company that ticked nobody: the person in charge alone", async () => {
    policy = { alsoTell: [] };
    stages = [stage()];
    await run();
    expect(Object.keys(told())).toEqual(["ama"]);
  });

  test("a service's own policy does not change who is told", async () => {
    policy = { by_service: { "st-1": { alsoTell: ["FLEET"] } } };
    stages = [stage()];
    await run();
    expect(Object.keys(told()).sort()).toEqual(["ama", "brice", "sam"]);
  });

  test("nobody to hear it: whoever may change the files is told, and the CEO when nobody may", async () => {
    policy = { alsoTell: [] };
    stages = [stage({ owner_ops_id: null, in_charge_active: null, in_charge_name: null })];
    await run();
    expect(Object.keys(told()).sort()).toEqual(["ama", "brice"]);

    mockNotify.mockClear();
    people.recipientsWithPermission.mockResolvedValue([]);
    await run();
    expect(Object.keys(told())).toEqual(["boss"]);
  });

  // A phone shows what the server wrote as it is, so nothing is left for the screen to put into French.
  test("the bell and the phone have the news whole in both languages, the English one in its own place", async () => {
    const seen = (userId) => [told()[userId].fr.title, told()[userId].fr.body].map((t) => t.replace(/\u00a0/g, " "));
    const next = async (list, moves = []) => { mockNotify.mockClear(); stages = list; releases = moves; await run(); };

    await next([stage()]);
    expect(seen("ama")).toEqual(["Jalon en retard : Navire arrivé, dossier SM-1", "Il était prévu le 22 décembre."]);
    expect(seen("brice")[1]).toBe("Il était prévu le 22 décembre. Responsable du dossier : Ama Koffi.");
    expect(told().ama).toMatchObject({ title: "Vessel arrived is late on file SM-1", body: "It was due on 22 December." });

    await next([stage({ owner_ops_id: null, in_charge_active: null, in_charge_name: null })]);
    expect(seen("brice")[1]).toBe("Il était prévu le 22 décembre. Personne n'est responsable du dossier.");

    const other = (n) => stage({ dossier_id: `d-${n}`, ref: `SM-${n}`, milestone_instance_id: `m-${n}` });
    await next([stage(), other(2)]);
    expect(seen("ama")).toEqual(["2 jalons sont en retard", "Jalon en retard : Navire arrivé, dossier SM-1, Acme, prévu le 22 décembre. Jalon en retard : Navire arrivé, dossier SM-2, Acme, prévu le 22 décembre."]);

    const promise = { is_target_lock: true, planned_due: "2026-12-28", forecast_due: "2027-01-04" };
    await next([breach(promise)]);
    expect(seen("boss")).toEqual(["Le dossier SM-1 ne tiendra pas la date promise", "Il était promis pour le 28 décembre et est maintenant attendu le 4 janvier 2027. Responsable du dossier : Ama Koffi."]);

    await next([breach(promise), other(2), other(3), other(4)]);
    expect(seen("ama")[0]).toBe("1 dossier ne tiendra pas la date promise, et 3 jalons sont en retard");
    expect(seen("ama")[1]).toMatch(/^Le dossier SM-1, Acme était promis pour le 28 décembre et est maintenant attendu le 4 janvier 2027\. .* Et 1 de plus\.$/);

    const moved = (id) => ({ ...FILE, dossier_id: id, ref: id, milestone_rebaseline_log_id: `l-${id}`, old_due: "2026-12-28", new_due: "2027-01-05" });
    await next([], [moved("SM-1")]);
    expect(seen("boss").join(" ")).toBe("La date promise a changé sur le dossier SM-1 Elle passe du 28 décembre au 5 janvier 2027. Responsable du dossier : Ama Koffi.");
    await next([], [moved("SM-1"), moved("SM-2")]);
    expect(seen("boss")).toEqual(["2 dossiers ne tiendront pas la date promise", "La date promise du dossier SM-1, Acme passe du 28 décembre au 5 janvier 2027. La date promise du dossier SM-2, Acme passe du 28 décembre au 5 janvier 2027."]);
  });

  test("a person who can no longer sign in is not told; the others learn who it was", async () => {
    stages = [stage({ owner_ops_id: "gone", in_charge_active: false, in_charge_name: "Paul Ndi" })];
    await run();
    expect(told()).not.toHaveProperty("gone");
    expect(told().sam.body).toBe("It was due on 22 December. In charge: Paul Ndi.");
  });
});

describe("a promised date that can no longer be met", () => {
  const file = [breach({ milestone_instance_id: "m-1" }), breach({ milestone_instance_id: "m-9", is_target_lock: true, label: "Livraison", label_en: "Delivered", planned_due: "2026-12-28", forecast_due: "2027-01-04" })];

  test("the CEO hears too, and the file is one piece of news, not its ten milestones", async () => {
    stages = file;
    await expect(run()).resolves.toEqual({ news: 1, told: 4, reminded: 0 });
    expect(Object.keys(told()).sort()).toEqual(["ama", "boss", "brice", "sam"]);
    expect(told().boss).toMatchObject({
      eventTypeKey: "milestone.sla_breach_forecast", priority: "HIGH", title: "File SM-1 will miss the promised date",
      body: "It was promised for 28 December and is now expected on 4 January 2027. In charge: Ama Koffi.",
    });
    expect(repo.markTold).toHaveBeenCalledWith(client, { stages: ["m-1", "m-9"], releases: [] });
  });

  test("the stage that holds the file up is said with it, not beside it", async () => {
    stages = [stage({ milestone_instance_id: "m-4" }), breach({ milestone_instance_id: "m-9", is_target_lock: true, planned_due: "2026-12-23", forecast_due: "2026-12-29" })];
    await expect(run()).resolves.toEqual({ news: 1, told: 4, reminded: 0 });
    expect(told().ama.body).toBe("It was promised for 23 December and is now expected on 29 December.");
    expect(repo.markTold).toHaveBeenCalledWith(client, { stages: ["m-9", "m-4"], releases: [] });
  });

  test("a forecast already behind us is not given as the day to expect", async () => {
    stages = [breach({ is_target_lock: true, planned_due: "2026-12-10", forecast_due: "2026-12-12" })];
    await run();
    expect(told().ama.body).toBe("It was promised for 10 December.");
    expect(mail(told().ama).lead.join(" ")).toBe("It was promised for 10 December. The work that is left no longer fits before that day. Tell the client, or agree on another date.");
  });

  test("a date the policy moved by itself is told as a move, from the first date to the last", async () => {
    const moved = (id, from, to) => ({ ...FILE, milestone_rebaseline_log_id: id, old_due: from, new_due: to });
    releases = [moved("l-1", "2026-12-28", "2026-12-30"), moved("l-2", "2026-12-30", "2027-01-05")];
    stages = file;
    await run();
    expect(told().boss).toMatchObject({ title: "The promised date moved on file SM-1", body: "It was 28 December and is now 5 January 2027. In charge: Ama Koffi." });
    expect(repo.markTold).toHaveBeenCalledWith(client, { stages: ["m-1", "m-9"], releases: ["l-1", "l-2"] });
  });
});

describe("once", () => {
  test("what was told is not told again", async () => {
    stages = [stage({ told_health: "DELAYED" }), breach({ dossier_id: "d-2", ref: "SM-2", milestone_instance_id: "m-2", told_health: "BREACH_FORECAST" }), breach({ dossier_id: "d-2", ref: "SM-2", milestone_instance_id: "m-3" })];
    await expect(run()).resolves.toEqual({ news: 0, told: 0, reminded: 0 });
    expect(mockNotify).not.toHaveBeenCalled();
    // The second milestone of the file already told of is remembered as told.
    expect(repo.markTold).toHaveBeenCalledWith(client, { stages: ["m-1", "m-2", "m-3"], releases: [] });
  });

  test("the date was put right and the milestone is still late: the same news", async () => {
    stages = [stage({ told_health: "BREACH_FORECAST" })];
    await run();
    expect(mockNotify).not.toHaveBeenCalled();
  });

  test("a milestone told of leaves an event in the log; what nobody could be told of does not, and waits", async () => {
    stages = [stage()];
    await run();
    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit.mock.calls[0][1]).toMatchObject({ eventTypeKey: "milestone.overdue", entityRef: "dossier:d-1", payload: { code: "ARRIVED", health: "DELAYED" } });

    mockEmit.mockClear();
    people.roleCodeRecipients.mockResolvedValue([]);
    people.recipientsWithPermission.mockResolvedValue([]);
    stages = [stage({ owner_ops_id: null, in_charge_active: null })];
    await expect(run()).resolves.toEqual({ news: 0, told: 0, reminded: 0 });
    expect(mockEmit).not.toHaveBeenCalled();
    expect(repo.markTold).toHaveBeenLastCalledWith(client, { stages: [], releases: [] });
  });
});

describe("together", () => {
  test("one message a person: promises first, then their own files, then the oldest", async () => {
    stages = [
      stage({ dossier_id: "d-3", ref: "SM-3", milestone_instance_id: "m-3", owner_ops_id: "brice", planned_due: "2026-12-18" }),
      stage({ planned_due: "2026-12-22" }),
      breach({ dossier_id: "d-2", ref: "SM-2", milestone_instance_id: "m-2", owner_ops_id: "brice", is_target_lock: true, planned_due: "2026-12-28", forecast_due: "2027-01-04" }),
    ];
    await run();
    expect(mockNotify).toHaveBeenCalledTimes(4);
    expect(told().ama.title).toBe("1 file will miss the promised date, and 2 milestones are late");
    expect(told().ama.about.items.map(([en]) => en)).toEqual([
      "SM-2, Acme: promised for 28 December, now expected on 4 January 2027",
      "SM-1, Acme: Vessel arrived, due 22 December",
      "SM-3, Acme: Vessel arrived, due 18 December",
    ]);
    expect(told().ama.about.items[1][1]).toBe("SM-1, Acme\u00a0: Navire arrivé, prévu le 22 décembre");
    // The CEO's list holds the promise and nothing else.
    expect(told().boss.title).toBe("File SM-2 will miss the promised date");
  });

  test("a long list says how many it left out", async () => {
    stages = Array.from({ length: 15 }, (_, i) => stage({ dossier_id: `d-${i}`, ref: `SM-${i}`, milestone_instance_id: `m-${i}` }));
    await run();
    expect(told().sam.title).toBe("15 milestones are late");
    expect(told().sam.about.items).toHaveLength(13);
    expect(told().sam.about.items[12]).toEqual(["And 3 more", "Et 3 de plus"]);
  });
});

describe("where it leads", () => {
  test("to the file's milestones, or to the late files; and nowhere for somebody who cannot open files", async () => {
    stages = [stage()];
    await run();
    expect(told().ama).toMatchObject({ url: "/operations/files/d-1?tab=milestones", entityRef: "dossier:d-1" });
    // A link to a screen Sales cannot open would hide the alert from their bell.
    expect(told().sam).toMatchObject({ url: null, entityRef: null });
    expect(told().sam.about.ref).toBe("dossier:d-1");

    mockNotify.mockClear();
    stages = [stage(), stage({ dossier_id: "d-2", ref: "SM-2", milestone_instance_id: "m-2" })];
    await run();
    expect(told().ama.url).toBe("/operations/files?late=1");
    expect(told().sam.url).toBeNull();
  });
});

describe("the email", () => {
  test("tells the person in charge what to do, and the others who is on it, in their own language", async () => {
    stages = [stage()];
    await run();
    expect(mail(told().ama)).toMatchObject({
      heading: "Vessel arrived is late on file SM-1",
      lead: ["It was due on 22 December. Complete it if the work is done, or say what holds it up."],
      action: { href: "https://acme.test/operations/files/d-1?tab=milestones", label: "Open the File" },
    });
    expect(mail(told().sam, "fr")).toMatchObject({
      heading: "Jalon en retard\u00a0: Navire arrivé, dossier SM-1",
      lead: ["Il était prévu le 22 décembre. Responsable du dossier\u00a0: Ama Koffi."],
      action: { href: "https://acme.test/notifications" },
    });
  });

  test("lists what is late under one heading", async () => {
    stages = [stage(), stage({ milestone_instance_id: "m-2", dossier_id: "d-2", ref: "SM-2" })];
    await run();
    const m = mail(told().ama, "fr");
    expect(m.heading).toBe("2 jalons en retard");
    expect(m.list).toEqual({ title: "À regarder maintenant", items: ["SM-1, Acme\u00a0: Navire arrivé, prévu le 22 décembre", "SM-2, Acme\u00a0: Navire arrivé, prévu le 22 décembre"] });
  });

  test("a list of both says so: the heading counts the promises, the next line the rest", async () => {
    stages = [
      breach({ is_target_lock: true, planned_due: "2026-12-28", forecast_due: "2027-01-04" }),
      stage({ milestone_instance_id: "m-2", dossier_id: "d-2", ref: "SM-2" }),
      stage({ milestone_instance_id: "m-3", dossier_id: "d-3", ref: "SM-3" }),
    ];
    await run();
    expect(mail(told().ama)).toMatchObject({
      heading: "1 file will miss the promised date",
      lead: ["The work that is left no longer fits before the date the client was given. 2 milestones are late too."],
    });
    expect(mail(told().ama, "fr").lead[0]).toMatch(/2 jalons sont aussi en retard\.$/);
    stages = stages.slice(0, 2);
    mockNotify.mockClear();
    await run();
    expect(mail(told().ama).lead[0]).toMatch(/ 1 milestone is late too\.$/);
  });
});
