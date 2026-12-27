"use strict";
/**
 * The life of a file, on every service the product ships: opened at any hour of
 * the day, its milestones completed as they fall due, and what the chain says
 * about it on the way.
 *
 * People judge the app by two things here, and both were wrong until 23/12/2026.
 * Work done on the day it was due was called late: a file opened in the evening
 * was born late, and one kept to the day was said to be missing its delivery.
 * And dates nobody had moved moved by themselves.
 *
 * The service and the engine run for real on the shipped chains; only the
 * database is a list in memory.
 */

const mockEmit = jest.fn();
const mockAudit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const repo = require("../../src/modules/operations/milestone/milestone.repo");
const service = require("../../src/modules/operations/milestone/milestone.service");
const { shippedStages, shippedDurations } = require("../helpers/shipped-milestones");

const STAGES = shippedStages();
const DURATIONS = shippedDurations();
const SERVICES = Object.keys(DURATIONS);
const DAY = 86400000;
const D = { dossierId: "d-1" };

const client = { query: jest.fn(async () => ({ rows: [] })) };
let file;
let rows;

const byCode = (code) => rows.find((r) => r.code === code);
const lock = () => rows.find((r) => r.is_target_lock);
const dates = (list = rows) => Object.fromEntries(list.map((r) => [r.code, r.planned_due]));
const isoDay = (at) => new Date(at).toISOString().slice(0, 10);
const breaches = () => mockEmit.mock.calls.filter((c) => c[1].eventTypeKey === "milestone.sla_breach_forecast").length;

/** A shipped chain, as its rows come out of the template table. */
const template = (svc) => STAGES.filter((s) => s.svc === svc).map((s) => ({
  stage_id: s.code, stage_seq: s.seq, code: s.code, label_fr: s.labelFr, label_en: s.labelEn,
  weight: s.weight, owner_tier: s.owner,
  is_anchor: s.anchor, is_target_lock: s.lock, chain_segment: s.segment, cadence: s.cadence,
  default_offset_days: s.offsetDays, required_evidence_doc_type: null, auto_advance_on_event: null,
}));

beforeEach(() => {
  jest.restoreAllMocks();
  mockEmit.mockReset();
  // Only the clock is faked: awaits and promises must keep running.
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout", "queueMicrotask", "performance", "hrtime"] });
  rows = [];
  const db = (name, answer) => jest.spyOn(repo, name).mockImplementation(async (_client, ...args) => answer(...args));
  db("existingInstances", () => rows.length);
  db("activeTemplate", (svc) => ({ milestone_template_id: svc }));
  db("stages", template);
  db("scheduleContext", () => file);
  db("workingCalendar", () => null); // Mon to Fri 07:30 to 17:00, Sat 08:00 to 13:00, Douala
  db("lockFile", () => file);
  db("startFile", () => null);
  db("logRebaseline", () => ({}));
  db("listByDossier", () => rows.map((r) => ({ ...r })).sort((a, b) => a.stage_seq - b.stage_seq));
  db("getInstance", (id) => ({ ...byCode(id) }));
  db("updateInstance", (id, fields) => Object.assign(byCode(id), fields));
  db("insertInstance", (data) => {
    const row = { milestone_instance_id: data.code, completed_at: null, manual_due_override: null, ...data };
    rows = [...rows, row].sort((a, b) => a.stage_seq - b.stage_seq);
    return row;
  });
});

afterEach(() => jest.useRealTimers());

/** Opens a file of one service at `when`, the way a person does. */
async function openFile(svc, when, given = {}) {
  const { days, basis } = DURATIONS[svc];
  jest.setSystemTime(new Date(when));
  file = {
    dossier_id: "d-1", entity_id: null, status: "OPEN", created_at: new Date(when), service_type_id: svc,
    promised_delivery_date: null, eta: null, default_duration_days: days, duration_basis: basis, ...given,
  };
  rows = [];
  await service.instantiate(client, { ...D, serviceTypeId: svc });
}

const done = async (row, when) => {
  jest.setSystemTime(when);
  const instanceId = row.milestone_instance_id;
  if (row.status === "PENDING") await service.advance(client, { instanceId, to: "IN_PROGRESS" });
  await service.advance(client, { instanceId, to: "DONE" });
};

/**
 * Lives the file to its end: every milestone completed at four in the afternoon,
 * `shift` days from the day it was due, with the scanner passing just before.
 * Returns what was said of the work still open, and the promises that moved.
 */
async function live(shift = 0) {
  const said = new Set();
  const moved = [];
  const promised = {};
  const look = () => {
    for (const r of rows.filter((x) => x.status !== "DONE")) {
      said.add(r.health);
      if (promised[r.code] && promised[r.code] !== r.planned_due) moved.push(`${r.code} ${promised[r.code]} to ${r.planned_due}`);
      if (r.planned_due) promised[r.code] = r.planned_due;
      if (r.is_target_lock && r.forecast_due > r.planned_due) said.add(`${r.code} forecast after its day`);
    }
  };
  look();
  let now = Date.now();
  for (;;) {
    const open = rows.filter((r) => r.status !== "DONE" && r.chain_segment !== "STEADY");
    if (!open.length) return { said: [...said], moved };
    const next = open.filter((r) => r.planned_due).sort((a, b) => a.planned_due.localeCompare(b.planned_due) || a.stage_seq - b.stage_seq)[0];
    // Work that waits for a release order has no day: the order comes three weeks later.
    const due = next ? Date.parse(`${next.planned_due}T15:00:00Z`) + shift * DAY : now + 21 * DAY;
    now = Math.max(due, now + 60000);
    jest.setSystemTime(now);
    await service.recalculate(client, D);
    look();
    await done(next || open[0], now);
    look();
  }
}

const LATE = ["DELAYED", "BREACH_FORECAST"];

describe.each(SERVICES)("%s", (svc) => {
  // First thing on a Monday, a Thursday afternoon before a short week-end, and a Saturday night.
  it.each(["2027-01-04T06:35:17Z", "2027-01-07T15:40:00Z", "2027-01-09T21:40:00Z"])(
    "opened %s and kept to the day: nothing is late, and no promised date moves",
    async (when) => {
      await openFile(svc, when);
      expect(rows.filter((r) => LATE.includes(r.health)).map((r) => r.code)).toEqual([]);
      const { said, moved } = await live();
      expect(said.filter((h) => !["OK", "DUE"].includes(h))).toEqual([]);
      expect(moved).toEqual([]);
      expect(breaches()).toBe(0);
    },
  );

  it("a day ahead all the way: the promises stay where they were, after the delivery too", async () => {
    await openFile(svc, "2027-01-05T09:00:00Z");
    const { said, moved } = await live(-1);
    expect(said.filter((h) => !["OK", "DUE"].includes(h))).toEqual([]);
    // The empty container alone follows the day the goods really arrived.
    expect(moved.filter((m) => !m.startsWith("EMPTY_RE"))).toEqual([]);
  });

  it("opens On Plan, with its first steps Due Soon and nothing at risk", async () => {
    await openFile(svc, "2027-01-11T08:00:00Z");
    const said = rows.map((r) => r.health);
    const soon = said.filter((h) => h === "DUE").length;
    expect(said).toEqual([...Array(soon).fill("DUE"), ...Array(said.length - soon).fill("OK")]);
    expect(soon).toBeLessThanOrEqual(4);
  });

  it("puts at risk what comes after a late milestone, and only until it is done", async () => {
    await openFile(svc, "2027-01-11T08:00:00Z");
    const [first] = rows;
    jest.setSystemTime(new Date(Date.parse(`${first.planned_due}T15:00:00Z`) + DAY));
    await service.recalculate(client, D);
    expect(first.health).toBe("DELAYED");
    // It alone is late. What waits for it has a new day, even when its own had passed.
    const today = isoDay(Date.now());
    const waiting = rows.filter((r) => r !== first && r.planned_due && r.chain_segment === first.chain_segment);
    expect(waiting.filter((r) => r.health !== "AT_RISK" || r.planned_due < today).map((r) => r.code)).toEqual([]);
    // Another part of the chain does not wait for it: storage, or a renewal a year away.
    expect(rows.filter((r) => r.chain_segment !== first.chain_segment && r.health === "AT_RISK")).toEqual([]);

    await done(first, new Date());
    expect(rows.filter((r) => ["AT_RISK", "DELAYED"].includes(r.health))).toEqual([]);
  });

  it("keeps the dates of a file already open when the service's usual duration changes", async () => {
    await openFile(svc, "2027-01-11T08:00:00Z");
    const before = rows.map((r) => [r.code, r.planned_due, r.forecast_due]);
    for (const change of [{ default_duration_days: 90 }, { default_duration_days: 1 }, { default_duration_days: null }, { default_duration_days: 6, duration_basis: "MONTHS" }]) {
      Object.assign(file, change);
      await service.recalculate(client, D);
      expect(rows.map((r) => [r.code, r.planned_due, r.forecast_due])).toEqual(before);
    }
  });

  // Until 26/12/2026 a promise shorter than the stages' shortest times was late the
  // minute the file opened, on every stage of it.
  it("promised in 48 hours: a plan that fits, and nothing late while it is kept to", async () => {
    await openFile(svc, "2027-01-05T09:00:00Z", { promised_delivery_date: "2027-01-07" });
    const first = rows[0].chain_segment;
    const upTo = rows.slice(0, rows.findIndex((r) => r.is_target_lock) + 1).filter((r) => r.chain_segment === first);
    expect(upTo.at(-1).planned_due).toBe("2027-01-07");
    expect(upTo.filter((r) => !r.planned_due || r.planned_due < "2027-01-05" || r.planned_due > "2027-01-07").map((r) => r.code)).toEqual([]);
    const { said, moved } = await live();
    expect(said.filter((h) => !["OK", "DUE"].includes(h))).toEqual([]);
    expect(moved).toEqual([]);
    expect(breaches()).toBe(0);
  });

  it("a delivery moved earlier: every open stage follows, the ones after it too", async () => {
    await openFile(svc, "2027-01-05T09:00:00Z", { promised_delivery_date: "2027-02-15" });
    const before = dates();
    // A chain with two dates of its own has no single delivery to move.
    if (rows.filter((r) => r.is_target_lock).length !== 1) return;
    jest.spyOn(repo, "insertCommitmentChange").mockResolvedValue({});
    file.promised_delivery_date = "2027-01-20";
    await service.moveCommitment(client, { ...D, date: "2027-01-20" });
    expect(lock().planned_due).toBe("2027-01-20");
    expect(rows.filter((r) => !(r.planned_due < before[r.code])).map((r) => `${r.code} ${r.planned_due}`)).toEqual([]);
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
    const after = rows.filter((r) => r.stage_seq > lock().stage_seq);
    expect(after.filter((r) => r.planned_due < "2027-01-20" || r.planned_due > "2027-02-01").map((r) => `${r.code} ${r.planned_due}`)).toEqual([]);
  });

  it("two days behind all the way: it says so, and the delivery promised does not move", async () => {
    await openFile(svc, "2027-01-05T09:00:00Z");
    const { said, moved } = await live(2);
    expect(said).toContain("DELAYED");
    const locked = rows.filter((r) => r.is_target_lock).map((r) => r.code);
    expect(moved.filter((m) => locked.includes(m.split(" ")[0]))).toEqual([]);
  });
});

describe("goods that leave the warehouse on a release order", () => {
  const OUT = ["RELEASE_ORDER", "PICK", "PACK_STAGE", "GATE_OUT", "FILE_CLOSED"];

  it("have no dates until it comes, then count from it", async () => {
    await openFile("WAREHOUSING", "2027-01-05T09:00:00Z");
    expect(OUT.map((c) => byCode(c).planned_due)).toEqual([null, null, null, null, null]);
    expect(OUT.map((c) => byCode(c).health)).toEqual(["OK", "OK", "OK", "OK", "OK"]);
    // The part that receives them is dated as any other work.
    expect(byCode("GRN_ISSUED").planned_due).toBe("2027-01-08");

    // Weeks in store: the scanner invents nothing.
    jest.setSystemTime(new Date("2027-02-16T09:00:00Z"));
    await service.recalculate(client, D);
    expect(byCode("GATE_OUT").planned_due).toBeNull();

    await done(byCode("RELEASE_ORDER"), new Date("2027-02-17T09:00:00Z"));
    // Three working days, the service's usual duration, from the order.
    expect(byCode("GATE_OUT")).toMatchObject({ planned_due: "2027-02-20", baseline_due: "2027-02-20", due_date: "2027-02-20" });
    expect(byCode("PICK").planned_due >= "2027-02-17").toBe(true);
  });

  it("are not late for the date the goods were promised in", async () => {
    await openFile("WAREHOUSING", "2027-01-05T09:00:00Z", { promised_delivery_date: "2027-01-15" });
    expect(byCode("GRN_ISSUED").planned_due).toBe("2027-01-15");
    await done(byCode("RELEASE_ORDER"), new Date("2027-02-17T09:00:00Z"));
    expect(byCode("GATE_OUT")).toMatchObject({ planned_due: "2027-02-20", health: "OK" });
  });

  it("work that repeats has no date, and loses the one an older version gave it", async () => {
    await openFile("WAREHOUSING", "2027-01-05T09:00:00Z");
    const steady = rows.filter((r) => r.chain_segment === "STEADY");
    expect(steady.map((r) => r.planned_due)).toEqual([null, null, null]);
    for (const r of steady) Object.assign(r, { planned_due: "2027-01-05", due_date: "2027-01-05", forecast_due: "2027-01-05" });
    jest.setSystemTime(new Date("2027-01-06T09:00:00Z"));
    await service.recalculate(client, D);
    for (const r of steady) expect(byCode(r.code)).toMatchObject({ planned_due: null, due_date: null, forecast_due: null, health: "OK" });
  });
});

describe("an agreement of a year", () => {
  const opened = () => openFile("BUSINESS_REPRESENTATION", "2027-01-05T09:00:00Z");
  const renewalOf = () => dates(rows.filter((r) => r.chain_segment === "RENEWAL"));

  it("is set up in its first month, and renewed the day it runs out", async () => {
    await opened();
    expect(dates(rows.filter((r) => r.chain_segment !== "STEADY"))).toEqual({
      // Twenty working days to set it up.
      MANDATE_SIGNED: "2027-01-09",
      SCOPE_AGREED: "2027-01-14",
      KICKOFF: "2027-01-19",
      REGISTRATIONS: "2027-01-26",
      REP_ACTIVE: "2027-01-28",
      // The review some days before the year is up, the decision on the day, then the paperwork.
      PERFORMANCE_REVIEW: "2027-12-31",
      RENEWAL_DECISION: "2028-01-05",
      FILE_CLOSED: "2028-01-08",
    });
  });

  it("keeps the dates of its renewal all year, and says when they are missed", async () => {
    await opened();
    const renewal = renewalOf();
    jest.setSystemTime(new Date("2027-07-01T09:00:00Z"));
    await service.recalculate(client, D);
    expect(renewalOf()).toEqual(renewal);
    expect(byCode("PERFORMANCE_REVIEW")).toMatchObject({ health: "OK", forecast_due: renewal.PERFORMANCE_REVIEW });
    jest.setSystemTime(new Date("2028-01-03T09:00:00Z"));
    await service.recalculate(client, D);
    expect(byCode("PERFORMANCE_REVIEW").health).toBe("DELAYED");
    expect(byCode("RENEWAL_DECISION").health).toBe("AT_RISK");
  });

  it("is planned the same without the work that repeats, and in a day a stage when it says no days", async () => {
    await opened();
    const renewal = renewalOf();
    const chain = template("BUSINESS_REPRESENTATION").filter((s) => s.chain_segment !== "STEADY");
    jest.spyOn(repo, "stages").mockResolvedValue(chain);
    await opened();
    expect(renewalOf()).toEqual(renewal);
    // A chain whose stages were given no days: one for each of them.
    jest.spyOn(repo, "stages").mockResolvedValue(chain.map((s) => ({ ...s, default_offset_days: 0 })));
    await opened();
    expect(byCode("REP_ACTIVE").planned_due).toBe("2027-01-11");
    expect(byCode("RENEWAL_DECISION").planned_due).toBe("2028-01-05");
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
    await openFile("BUSINESS_REPRESENTATION", "2027-01-05T20:00:00Z");
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });
});

describe("a milestone added by hand", () => {
  const addAfter = async (code, more = {}, svc = "WAREHOUSING", given = {}) => {
    await openFile(svc, "2027-01-05T09:00:00Z", given);
    await service.addStage(client, { ...D, afterSeq: byCode(code).stage_seq, code: "EXTRA", label: "Extra", ...more });
    return byCode("EXTRA");
  };
  const shares = (part) => rows.filter((r) => r.chain_segment === part).reduce((sum, r) => sum + r.weight, 0);

  it("belongs to the work it is added to", async () => {
    // Goods coming in are dated from the opening; goods going out wait for their order.
    const receiving = await addAfter("GATE_IN");
    expect(receiving.chain_segment).toBe("INBOUND");
    expect(receiving.planned_due).toMatch(/^2027-01-0[5-8]$/);
    expect(await addAfter("PICK")).toMatchObject({ chain_segment: "OUTBOUND", planned_due: null });
  });

  it("takes its share from the others of its part, and the total stays 100", async () => {
    // Even with the others when nobody says: four receive the goods, it is the fifth.
    const inbound = STAGES.filter((s) => s.svc === "WAREHOUSING" && s.segment === "INBOUND").length;
    expect((await addAfter("GATE_IN")).weight).toBe(Math.round(100 / (inbound + 1)));
    expect([shares("INBOUND"), shares("OUTBOUND")]).toEqual([100, 100]);
    expect((await addAfter("GATE_IN", { weight: 40 })).weight).toBe(40);
    expect([shares("INBOUND"), shares("OUTBOUND")]).toEqual([100, 100]);
    // Work that repeats takes no time from anything.
    const steady = rows.find((r) => r.chain_segment === "STEADY").code;
    expect(await addAfter(steady, { weight: 40 })).toMatchObject({ weight: 0, chain_segment: "STEADY", planned_due: null });
    expect([shares("INBOUND"), shares("OUTBOUND")]).toEqual([100, 100]);
  });

  it("gets its days between its neighbours, and the delivery does not move", async () => {
    // Sea import opens with 14 stages: a sixteenth was refused until 26/12/2026.
    const promise = { promised_delivery_date: "2027-02-15" };
    await addAfter("PRE_ALERT", { weight: 30 }, "SEA_FREIGHT_IMPORT", promise);
    for (const code of ["A", "B", "C"]) await service.addStage(client, { ...D, afterSeq: byCode("EXTRA").stage_seq, code, label: code });
    expect(rows).toHaveLength(18);
    expect(shares("MAIN")).toBe(100);
    const days = rows.map((r) => r.planned_due);
    expect(days).toEqual([...days].sort());
    expect(lock().planned_due).toBe("2027-02-15");
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });

  it("is refused a share that leaves the others nothing, and changes nothing", async () => {
    await openFile("INLAND_TRANSPORTATION", "2027-01-05T09:00:00Z");
    const before = rows.map((r) => r.weight);
    await expect(service.addStage(client, { ...D, afterSeq: 1, code: "EXTRA", label: "Extra", weight: 100 })).rejects.toMatchObject({ code: "SHARE_TOO_LARGE" });
    expect(rows.map((r) => r.weight)).toEqual(before);
  });
});

describe("one file's own stages", () => {
  const PROMISE = { promised_delivery_date: "2027-02-15" };
  const order = () => [...rows].sort((a, b) => a.stage_seq - b.stage_seq).map((r) => r.code);
  const total = (part = "MAIN") => rows.filter((r) => r.chain_segment === part).reduce((sum, r) => sum + r.weight, 0);
  const id = (code) => ({ instanceId: code });
  let off;

  beforeEach(async () => {
    off = [];
    jest.spyOn(repo, "takeStageOff").mockImplementation(async (_c, code, { reason, by, byName }) => {
      const stage = byCode(code);
      rows = rows.filter((r) => r !== stage);
      off.push({ milestone_instance_id: code, dossier_id: "d-1", code, label: stage.label, label_en: stage.label_en, stage, reason, taken_off_by: by, taken_off_by_name: byName });
      return off.at(-1);
    });
    jest.spyOn(repo, "getTakenOff").mockImplementation(async (_c, code) => off.find((o) => o.code === code) || null);
    jest.spyOn(repo, "putStageBack").mockImplementation(async (_c, o, changes) => {
      off = off.filter((x) => x !== o);
      rows.push({ ...o.stage, ...changes });
      return rows.at(-1);
    });
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-05T09:00:00Z", PROMISE);
  });

  /** Whatever was done: 100 in all, the promise kept, dates in the order of the list, nothing late. */
  afterEach(() => {
    const list = order().map(byCode);
    expect(total()).toBe(100);
    expect(list.every((r) => r.weight >= 1)).toBe(true);
    expect(lock().planned_due).toBe("2027-02-15");
    expect(list.map((r) => r.planned_due)).toEqual(list.map((r) => r.planned_due).sort());
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });

  it("a stage taken off gives its time to the others, and the reason is kept", async () => {
    const [had, first] = [byCode("INSPECTION").weight, dates()];
    const out = await service.takeStageOff(client, { ...id("INSPECTION"), reason: "  Customs did not ask for it ", actor: { user_id: "u-1", display_name: "A. Colleague" } });
    expect(out).toMatchObject({ code: "INSPECTION", reason: "Customs did not ask for it" });
    expect(off[0]).toMatchObject({ taken_off_by: "u-1", taken_off_by_name: "A. Colleague" });
    expect(order()).not.toContain("INSPECTION");
    // Put back, it is where it was, with its share and its day.
    await service.putStageBack(client, id("INSPECTION"));
    expect(byCode("INSPECTION").weight).toBe(had);
    expect(off).toEqual([]);
    expect(order()).toEqual(template("SEA_FREIGHT_IMPORT").map((s) => s.code));
    const moved = Object.entries(dates()).filter(([code, day]) => Math.abs(Date.parse(day) - Date.parse(first[code])) > 2 * DAY);
    expect(moved).toEqual([]);
  });

  it("all that can go may go, one at a time, and come back in any order", async () => {
    const taken = order().filter((code) => code !== lock().code);
    for (const code of taken) {
      await service.takeStageOff(client, { ...id(code), reason: "Not on this file" });
      expect(total()).toBe(100);
    }
    expect(order()).toEqual([lock().code]);
    for (const code of [...taken].reverse()) await service.putStageBack(client, id(code));
    expect(order()).toEqual(template("SEA_FREIGHT_IMPORT").map((s) => s.code));
  });

  it("keeps what is done, and the stage that carries the promise", async () => {
    await done(byCode("PRE_ALERT"), new Date("2027-01-05T14:00:00Z"));
    const before = order();
    const refuse = (code, reason) => service.takeStageOff(client, { ...id(code), reason });
    await expect(refuse("PRE_ALERT", "Not needed")).rejects.toMatchObject({ code: "STAGE_DONE" });
    await expect(refuse(lock().code, "Not needed")).rejects.toMatchObject({ code: "STAGE_HOLDS_PROMISE" });
    await expect(refuse("INSPECTION", "  ")).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await expect(service.putStageBack(client, id("INSPECTION"))).rejects.toMatchObject({ code: "NOT_FOUND" });
    file.status = "COMPLETED";
    await expect(refuse("INSPECTION", "Not needed")).rejects.toMatchObject({ code: "LOCKED" });
    expect(order()).toEqual(before);
  });

  it("moves up, down and first, and the dates follow the new order", async () => {
    await service.moveStage(client, { ...id("DUTIES_PAID"), afterId: "DOCS_VERIFIED" });
    expect(order().slice(0, 3)).toEqual(["PRE_ALERT", "DOCS_VERIFIED", "DUTIES_PAID"]);
    await service.moveStage(client, { ...id("DUTIES_PAID"), afterId: null });
    expect(order()[0]).toBe("DUTIES_PAID");
    // After the delivery as well, if that is how the file goes.
    await service.moveStage(client, { ...id("DUTIES_PAID"), afterId: lock().code });
    expect(order().indexOf("DUTIES_PAID")).toBe(order().indexOf(lock().code) + 1);
    await expect(service.moveStage(client, { ...id("DUTIES_PAID"), afterId: "ELSEWHERE" })).rejects.toMatchObject({ code: "NOT_ON_FILE" });
  });

  it("never runs out of room between two stages", async () => {
    // Half of half of half: the fourteenth move used to round onto its neighbour.
    for (let i = 0; i < 40; i += 1) {
      const [, second, third] = order();
      await service.moveStage(client, { ...id(third), afterId: order()[0] });
      expect(order().slice(1, 3)).toEqual([third, second]);
      const seqs = rows.map((r) => Math.round(r.stage_seq * 10000));
      expect(new Set(seqs).size).toBe(rows.length);
    }
  });

  it("a share changed on one file is given up by the others in proportion", async () => {
    const before = Object.fromEntries(rows.map((r) => [r.code, r.weight]));
    await service.editStage(client, { ...id("VESSEL_ARRIVED"), changes: { weight: 50, label: "Navire au port" } });
    expect(byCode("VESSEL_ARRIVED")).toMatchObject({ weight: 50, label: "Navire au port" });
    expect(byCode("DELIVERY").weight).toBeLessThan(before.DELIVERY);
    await expect(service.editStage(client, { ...id("VESSEL_ARRIVED"), changes: { weight: 100 } })).rejects.toMatchObject({ code: "SHARE_TOO_LARGE" });
  });

  it("a new name moves no date", async () => {
    const before = dates();
    jest.setSystemTime(new Date("2027-01-05T16:00:00Z"));
    await service.editStage(client, { ...id("INSPECTION"), changes: { label: "Visite", weight: byCode("INSPECTION").weight } });
    expect(dates()).toEqual(before);
  });
});

describe("the days agreed with the shipping line", () => {
  const BACK = { instanceId: "EMPTY_RETURN" };
  /** The file as the database gives it, with the one number the days are kept in. */
  const arrive = (facts) => {
    const file = { free_days: null, ...facts };
    jest.spyOn(repo, "returnFacts").mockImplementation(async () => ({ ...file }));
    jest.spyOn(repo, "setFreeDays").mockImplementation(async (_c, _file, days) => { file.free_days = days; });
  };
  const abroad = { left_on: null, delivery_country: "AA", home_country: "BB" };

  it("inside the country it follows the delivery; abroad it waits for the days", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-04T09:00:00Z", { promised_delivery_date: "2027-02-15" });
    expect(byCode("EMPTY_RETURN").planned_due).toBe("2027-02-16");
    arrive(abroad);
    await service.recalculate(client, D);
    expect([byCode("EMPTY_RETURN").planned_due, byCode("FILE_CLOSED").planned_due]).toEqual([null, null]);
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });

  it("typed on the file, they count from the port and are kept in the history", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-04T09:00:00Z", { promised_delivery_date: "2027-02-15" });
    arrive({ ...abroad, left_on: "2027-02-10" });
    const row = await service.saveFreeDays(client, { ...BACK, days: 10, actor: { user_id: "u-1" } });
    expect(row.planned_due).toBe("2027-02-20");
    expect(repo.setFreeDays).toHaveBeenCalledWith(client, "d-1", 10);
    expect(mockAudit.mock.calls.at(-1)[1]).toMatchObject({ action: "milestone.free_days_saved", before: { free_days: null }, after: { free_days: 10 } });
    // The person knows better than the container list.
    expect((await service.saveFreeDays(client, { ...BACK, days: 10, leftOn: "2027-02-12" })).planned_due).toBe("2027-02-22");
    const shown = (await service.chain(client, "d-1")).find((s) => s.code === "EMPTY_RETURN");
    expect(shown.way_back).toEqual({ days: 10, left_on: "2027-02-12", abroad: true, last_free_day: "2027-02-22" });
    // Taken away, there is no deadline again.
    expect((await service.saveFreeDays(client, { ...BACK, days: null, leftOn: null })).planned_due).toBeNull();
  });

  it("no other stage takes them", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-04T09:00:00Z");
    await expect(service.saveFreeDays(client, { instanceId: "DUTIES_PAID", days: 5 })).rejects.toMatchObject({ code: "NOT_A_CONTAINER_RETURN" });
  });
});

describe("the note of a stage", () => {
  const said = () => mockAudit.mock.calls.map(([, a]) => a).filter((a) => a.action === "milestone.note_saved").at(-1);

  beforeEach(() => openFile("SEA_FREIGHT_IMPORT", "2027-01-04T09:00:00Z"));

  it("is the team's, until somebody shows it to the client, and again once they take it back", async () => {
    const seen = rows.find((r) => r.is_client_visible);
    const id = seen.milestone_instance_id;
    await service.saveNote(client, { instanceId: id, note: "  Terminal closed.  ", actor: { user_id: "u-1" } });
    expect([seen.team_note, seen.public_progress_note]).toEqual(["Terminal closed.", null]);
    await service.saveNote(client, { instanceId: id, note: "Terminal closed.", showToClient: true });
    expect([seen.team_note, seen.public_progress_note]).toEqual([null, "Terminal closed."]);
    expect(said()).toMatchObject({ before: { shown_to_client: false }, after: { note: "Terminal closed.", shown_to_client: true } });
    await service.saveNote(client, { instanceId: id, note: "Terminal closed." });
    expect([seen.team_note, seen.public_progress_note]).toEqual(["Terminal closed.", null]);
    await service.saveNote(client, { instanceId: id, note: " " });
    expect([seen.team_note, seen.public_progress_note]).toEqual([null, null]);
  });

  it("is not shown on a stage the client does not see", async () => {
    const hidden = Object.assign(rows[0], { is_client_visible: false });
    await expect(service.saveNote(client, { instanceId: hidden.milestone_instance_id, note: "Call again", showToClient: true }))
      .rejects.toMatchObject({ code: "STAGE_NOT_SHOWN" });
    expect(hidden.public_progress_note || null).toBeNull();
  });
});

describe("the parts of a file that is two pieces of work", () => {
  it("a stage stays in its part, where its share counts", async () => {
    await openFile("WAREHOUSING", "2027-01-05T09:00:00Z");
    const part = (name) => rows.filter((r) => r.chain_segment === name).map((r) => r.code);
    const [inbound, steady] = [part("INBOUND"), part("STEADY")];
    await expect(service.moveStage(client, { instanceId: inbound[0], afterId: part("OUTBOUND")[0] })).rejects.toMatchObject({ code: "OTHER_PART" });
    await service.moveStage(client, { instanceId: inbound[0], afterId: inbound.at(-1) });
    expect(byCode(inbound[0]).chain_segment).toBe("INBOUND");
    // Work that repeats has no share to change.
    await expect(service.editStage(client, { instanceId: steady[0], changes: { weight: 10 } })).rejects.toMatchObject({ code: "NO_SHARE" });
  });
});

describe("a promise that was missed", () => {
  it("is announced once, not at every scan, and again if it happens again", async () => {
    // Forty-five working days of project cargo, promised for next week: a tight plan, not a late one.
    await openFile("PROJECT_CARGO", "2027-01-05T09:00:00Z", { promised_delivery_date: "2027-01-13" });
    expect(lock()).toMatchObject({ planned_due: "2027-01-13", health: "OK" });
    const scan = async (day) => {
      jest.setSystemTime(new Date(`${day}T09:00:00Z`));
      await service.recalculate(client, D);
    };
    await scan("2027-01-13");
    expect(breaches()).toBe(0);
    for (const day of ["2027-01-14", "2027-01-15", "2027-01-18"]) await scan(day);
    expect(breaches()).toBe(1);
    // The promise stands, and says what is expected instead. The other stages are not all marked with it.
    expect(lock()).toMatchObject({ planned_due: "2027-01-13", health: "BREACH_FORECAST" });
    expect(lock().forecast_due > "2027-01-18").toBe(true);
    expect(rows.filter((r) => LATE.includes(r.health)).map((r) => r.code)).toEqual([rows[0].code, lock().code]);

    // A later date is agreed, then lost in its turn.
    jest.spyOn(repo, "insertCommitmentChange").mockResolvedValue({});
    const agree = async (date) => {
      file.promised_delivery_date = date;
      await service.moveCommitment(client, { ...D, date });
    };
    await agree("2027-02-15");
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
    await scan("2027-02-16");
    expect(breaches()).toBe(2);
  });

  it("is only late when nobody promised it: the date was the app's own", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-05T09:00:00Z");
    jest.setSystemTime(new Date(Date.parse(`${lock().planned_due}T15:00:00Z`) + DAY));
    await service.recalculate(client, D);
    expect(lock().health).toBe("DELAYED");
    expect(breaches()).toBe(0);
  });

  it("is over once the goods are delivered: what is left to do misses nothing", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-05T09:00:00Z");
    while (lock().status !== "DONE") {
      const next = rows.find((r) => r.status !== "DONE");
      await done(next, new Date(`${lock().planned_due}T15:00:00Z`));
    }
    expect(rows.filter((r) => r.status !== "DONE").map((r) => r.code)).toEqual(["EMPTY_RETURN", "FILE_CLOSED"]);
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });
});

describe("a file whose last dates were left behind by an older version", () => {
  it("its empty return is put right by the next scan, the others when a person asks", async () => {
    // The delivery had been moved from the 15th to the 5th, and what comes after it had not.
    await openFile("SEA_FREIGHT_IMPORT", "2026-12-21T09:00:00Z", { promised_delivery_date: "2027-01-05" });
    for (const code of ["EMPTY_RETURN", "FILE_CLOSED"]) Object.assign(byCode(code), { planned_due: "2027-01-19", due_date: "2027-01-19" });
    await service.recalculate(client, D);
    expect([byCode("EMPTY_RETURN").planned_due, byCode("FILE_CLOSED").planned_due]).toEqual(["2027-01-06", "2027-01-19"]);
    await service.recalculate(client, { ...D, trigger: "MANUAL", replan: "SHARES" });
    expect(byCode("FILE_CLOSED").planned_due > "2027-01-05" && byCode("FILE_CLOSED").planned_due < "2027-01-12").toBe(true);
    expect(lock().planned_due).toBe("2027-01-05");
  });
});

describe("a milestone nobody can work on", () => {
  it("puts what comes after it at risk once its day has passed, not before", async () => {
    await openFile("SEA_FREIGHT_IMPORT", "2027-01-11T08:00:00Z");
    const [first, second] = rows;
    await service.advance(client, { instanceId: first.milestone_instance_id, to: "BLOCKED" });
    await service.recalculate(client, D);
    expect([first.health, second.health]).toEqual(["BLOCKED", "OK"]);
    jest.setSystemTime(new Date(Date.parse(`${first.planned_due}T15:00:00Z`) + DAY));
    await service.recalculate(client, D);
    expect([first.health, second.health]).toEqual(["BLOCKED", "AT_RISK"]);
  });
});

describe("a chain with no promise in it", () => {
  // A company can publish one where no stage is the date the client was given.
  const unlocked = () => jest.spyOn(repo, "stages").mockResolvedValue(template("INLAND_TRANSPORTATION").map((s) => ({ ...s, is_target_lock: false })));

  it("ends where it was first planned to, whatever the service takes since", async () => {
    unlocked();
    await openFile("INLAND_TRANSPORTATION", "2027-01-11T08:00:00Z");
    const before = dates();
    Object.assign(file, { default_duration_days: 60 });
    await service.recalculate(client, D);
    expect(dates()).toEqual(before);
    expect(rows.map((r) => r.forecast_due)).toEqual(rows.map((r) => r.planned_due));
  });

  it("follows the date the file was given", async () => {
    unlocked();
    await openFile("INLAND_TRANSPORTATION", "2027-01-11T08:00:00Z", { promised_delivery_date: "2027-01-29" });
    expect(rows.at(-1).planned_due).toBe("2027-01-29");
  });
});

describe("a service with no usual duration", () => {
  const none = { default_duration_days: null };

  it("keeps the days its template gives, from the day the file opened", async () => {
    await openFile("CUSTOMS_BROKERAGE", "2027-01-05T09:00:00Z", none);
    expect(rows[0].planned_due).toBe("2027-01-06");
    expect(rows[13].planned_due).toBe("2027-01-12");
  });

  it("gives no dates when its template has none: everything today is not a plan", async () => {
    jest.spyOn(repo, "stages").mockResolvedValue(template("CUSTOMS_BROKERAGE").map((s) => ({ ...s, default_offset_days: 0 })));
    await openFile("CUSTOMS_BROKERAGE", "2027-01-05T09:00:00Z", none);
    expect(Object.values(dates()).filter(Boolean)).toEqual([]);
    expect(rows.filter((r) => LATE.includes(r.health))).toEqual([]);
  });
});
