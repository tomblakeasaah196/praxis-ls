"use strict";
/**
 * The committed delivery date can be changed (owner, 08/12/2026), and changing it
 * actually moves the chain.
 *
 * ── THE TWO PROBLEMS THIS PROTECTS ──────────────────────────────────────────
 *
 * 1. There was no control for the date on the Milestones screen. It now has one,
 *    backed by `changeCommittedDate`: a reason is required, nothing waits for an
 *    approval, and the history keeps the date before, the date after, why, who
 *    and when.
 *
 * 2. Editing the date on the FILE's own form moved nothing on the chain. The SLA
 *    stage's `planned_due` is stamped from the file's date when the chain opens,
 *    and the scheduler takes that stamped date over the file's new one
 *    (`lockedStage.plannedDue || targetDate`). So the screen kept showing the old
 *    commitment however often the file was saved. `moveCommitment` moves the
 *    stage itself.
 *
 * The scheduler is run for real here, with only the database reads swapped for an
 * in-memory chain, so "the delivery stage is judged against the NEW date" is
 * asserted on what the engine actually produces rather than on a mock.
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

const day = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const OPENED = "2026-02-02T08:00:00Z";
const ACTOR = { user_id: "u-1", display_name: "Amina Tchoua", email: "amina@example.test" };

const stage = (seq, code, weight, planned, extra = {}) => ({
  milestone_instance_id: `m${seq}`,
  stage_seq: seq,
  code,
  label: `Étape ${code}`,
  label_en: `Stage ${code}`,
  weight,
  owner_tier: null,
  is_anchor: false,
  is_target_lock: false,
  chain_segment: "MAIN",
  cadence: null,
  status: "PENDING",
  completed_at: null,
  baseline_due: day(planned),
  planned_due: day(planned),
  forecast_due: day(planned),
  due_date: day(planned),
  manual_due_override: null,
  health: "OK",
  ...extra,
});

/** A five-stage import chain whose last stage is the client's SLA. */
const chain = () => [
  stage(1, "ORDER", 10, "2026-02-04"),
  stage(2, "PICKUP", 20, "2026-02-10"),
  stage(3, "SHIP", 30, "2026-02-17"),
  stage(4, "CLEAR", 20, "2026-02-24"),
  stage(5, "DELIVER", 20, "2026-02-27", { is_target_lock: true }),
];

let rows;
let dossier;
let history;
let promisedWrites;
const client = { query: jest.fn(async () => ({ rows: [] })) };

const lock = () => rows.find((r) => r.is_target_lock);

beforeEach(() => {
  jest.restoreAllMocks();
  mockEmit.mockReset();
  mockAudit.mockReset();
  // Only the clock is faked: awaits and promises must keep running.
  jest.useFakeTimers({
    now: new Date(OPENED),
    doNotFake: [
      "nextTick", "setImmediate", "clearImmediate", "setInterval", "clearInterval",
      "setTimeout", "clearTimeout", "queueMicrotask", "hrtime", "performance",
    ],
  });
  rows = chain();
  dossier = { promised: day("2026-02-27"), client: { id: "c-1", name: "Acme Cocoa", language: "fr" } };
  history = [];
  promisedWrites = [];

  jest.spyOn(repo, "listByDossier").mockImplementation(async () => rows.map((r) => ({ ...r, label_fr: r.label })));
  jest.spyOn(repo, "scheduleContext").mockImplementation(async () => ({
    dossier_id: "d-1", entity_id: null, created_at: new Date(OPENED),
    promised_delivery_date: dossier.promised, eta: null,
    service_type_id: "st-1", default_duration_days: null,
  }));
  jest.spyOn(repo, "workingCalendar").mockResolvedValue(null);
  jest.spyOn(repo, "updateInstance").mockImplementation(async (_c, id, fields) => {
    const row = rows.find((r) => r.milestone_instance_id === id);
    for (const [k, v] of Object.entries(fields)) {
      row[k] = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : v;
    }
    return row;
  });
  jest.spyOn(repo, "logRebaseline").mockResolvedValue({});
  jest.spyOn(repo, "commitmentContext").mockImplementation(async () => ({
    dossier_id: "d-1", ref: "SLAS-2026-0007", client_id: dossier.client.id,
    created_at: new Date(OPENED), promised_delivery_date: dossier.promised,
    client_name: dossier.client.name, client_language: dossier.client.language,
  }));
  jest.spyOn(repo, "clientContacts").mockResolvedValue([
    { contact_id: "k-1", name: "Joseph Mbarga", email: "joseph@acme.test", is_primary: true, language: "fr" },
  ]);
  jest.spyOn(repo, "commitmentHistory").mockImplementation(async () => history.slice().reverse());
  jest.spyOn(repo, "insertCommitmentChange").mockImplementation(async (_c, data) => {
    history.push({ ...data, milestone_commitment_change_id: `h${history.length + 1}`, occurred_at: new Date() });
    return data;
  });
  jest.spyOn(repo, "setPromisedDate").mockImplementation(async (_c, _id, date) => {
    promisedWrites.push(date);
    dossier.promised = day(date);
  });
});

afterEach(() => jest.useRealTimers());

describe("changeCommittedDate", () => {
  test("moves the SLA stage, keeps the first promise and writes the history", async () => {
    const out = await service.changeCommittedDate(client, {
      dossierId: "d-1", date: "2026-03-13", reason: "Port strike at Douala", actor: ACTOR,
    });

    expect(iso(lock().planned_due)).toBe("2026-03-13");
    // `due_date` mirrors the commitment: the Control Tower and the portal read it.
    expect(iso(lock().due_date)).toBe("2026-03-13");
    // The first date is the baseline and never moves again.
    expect(iso(lock().baseline_due)).toBe("2026-02-27");
    // The file's own promise moves with it, so the two never disagree.
    expect(promisedWrites).toEqual(["2026-03-13"]);

    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      dossier_id: "d-1",
      milestone_instance_id: "m5",
      old_date: "2026-02-27",
      new_date: "2026-03-13",
      reason: "Port strike at Douala",
      source: "MILESTONES",
      changed_by: "u-1",
      changed_by_name: "Amina Tchoua",
    });

    // The reply is the refreshed strip, newest change first.
    expect(out.committed_date).toBe("2026-03-13");
    expect(out.original_date).toBe("2026-02-27");
    expect(out.history[0]).toMatchObject({ old_date: "2026-02-27", new_date: "2026-03-13", reason: "Port strike at Douala" });
  });

  test("the delivery stage is judged against the NEW date", async () => {
    // Before the move the delivery stage has no slack at all; after a later date
    // is promised the chain is re-forecast toward it and is no longer breaching.
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR });
    expect(iso(lock().forecast_due)).toBe("2026-03-13");
    expect(lock().health).not.toBe("BREACH_FORECAST");
  });

  test("a date as near as tomorrow is a plan that fits, and nothing is late", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-02-03", reason: "Client brought it forward", actor: ACTOR });
    expect(rows.every((r) => ["2026-02-02", "2026-02-03"].includes(iso(r.planned_due)))).toBe(true);
    expect(rows.filter((r) => ["DELAYED", "AT_RISK", "BREACH_FORECAST"].includes(r.health))).toEqual([]);
  });

  test("no commitment upstream of the lock falls after the new date", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-02-20", reason: "Client brought it forward", actor: ACTOR });
    for (const r of rows) expect(iso(r.planned_due) <= "2026-02-20").toBe(true);
  });

  test("re-forecasts the chain with a TARGET_CHANGED trigger", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR });
    // `recalculate` is local to the service, so its trigger is read off the event it emits.
    const rebaselined = mockEmit.mock.calls.map((c) => c[1]).find((e) => e.eventTypeKey === "milestone.rebaselined");
    expect(rebaselined).toBeTruthy();
    expect(rebaselined.payload.trigger).toBe("TARGET_CHANGED");
  });

  test("audits the change WITH the reason, and emits it WITHOUT", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Internal: carrier lost the bill of lading", actor: ACTOR });

    const audit = mockAudit.mock.calls.map((c) => c[1]).find((a) => a.action === "milestone.committed_date_changed");
    expect(audit).toBeTruthy();
    expect(audit.entityRef).toBe("dossier:d-1");
    expect(audit.before).toEqual({ committed_date: "2026-02-27" });
    expect(audit.after).toMatchObject({ committed_date: "2026-03-13", reason: "Internal: carrier lost the bill of lading", source: "MILESTONES" });

    const event = mockEmit.mock.calls.map((c) => c[1]).find((e) => e.eventTypeKey === "milestone.committed_date_changed");
    expect(event).toBeTruthy();
    expect(event.payload).toEqual({ old_date: "2026-02-27", new_date: "2026-03-13", source: "MILESTONES" });
    // Nothing subscribed to the event can leak the internal why to a client.
    expect(JSON.stringify(event)).not.toMatch(/carrier lost/);
  });

  test("the source is recorded, so a change Praxis AI made is visible as such", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", source: "AI", actor: ACTOR });
    expect(history[0].source).toBe("AI");
  });

  describe("refusals leave everything as it was", () => {
    const untouched = () => {
      expect(iso(lock().planned_due)).toBe("2026-02-27");
      expect(history).toHaveLength(0);
      expect(promisedWrites).toHaveLength(0);
    };

    test("a reason is required", async () => {
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "", actor: ACTOR }))
        .rejects.toMatchObject({ code: "REASON_REQUIRED", status: 422 });
      untouched();
    });

    test("a reason of blank spaces is not a reason", async () => {
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "    ", actor: ACTOR }))
        .rejects.toMatchObject({ code: "REASON_REQUIRED" });
      untouched();
    });

    test("the date must be a real date", async () => {
      for (const date of ["13/03/2026", "2026-13-40", "", null, undefined, "soon"]) {
        await expect(service.changeCommittedDate(client, { dossierId: "d-1", date, reason: "Client asked", actor: ACTOR }))
          .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      }
      untouched();
    });

    test("the same date is not a change", async () => {
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-02-27", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "SAME_DATE" });
      untouched();
    });

    test("a date before the file was opened is refused", async () => {
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-01-15", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "DATE_BEFORE_OPENING" });
      untouched();
    });

    test("a file that does not exist is a 404", async () => {
      repo.commitmentContext.mockResolvedValue(null);
      await expect(service.changeCommittedDate(client, { dossierId: "nope", date: "2026-03-13", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      untouched();
    });

    test("a delivered file cannot have its date moved", async () => {
      lock().status = "DONE";
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "DELIVERED" });
      expect(history).toHaveLength(0);
    });

    test("a file with no milestones has nothing to move", async () => {
      rows = [];
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "NO_CHAIN" });
    });

    test("a chain with two SLA stages is refused rather than guessed at", async () => {
      // WAREHOUSING and BUSINESS_REPRESENTATION carry two. Moving one and leaving
      // the other would invent a rule nobody agreed.
      rows[1].is_target_lock = true;
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "SEVERAL_SLA_STAGES" });
      expect(history).toHaveLength(0);
    });

    test("a chain with no SLA stage is refused", async () => {
      rows.forEach((r) => { r.is_target_lock = false; });
      await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", reason: "Client asked", actor: ACTOR }))
        .rejects.toMatchObject({ code: "NO_SLA_STAGE" });
    });
  });
});

describe("the first date given to the client", () => {
  // Opened with no date: the day on the chain is the app's own, and nobody was told of it.
  beforeEach(() => { dossier.promised = null; });

  test("until then the date is an estimate, and nothing was promised first", async () => {
    expect(await service.commitment(client, { dossierId: "d-1" })).toMatchObject({
      committed_date: "2026-02-27", is_promised: false, original_date: null,
    });
  });

  test("needs no reason, and the history does not claim that an earlier one moved", async () => {
    const out = await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", actor: ACTOR });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ old_date: null, new_date: "2026-03-13", reason: null });
    expect(out).toMatchObject({ committed_date: "2026-03-13", is_promised: true, original_date: "2026-03-13" });
  });

  test("may be the very day the app worked out", async () => {
    const out = await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-02-27", actor: ACTOR });
    expect(out).toMatchObject({ is_promised: true, original_date: "2026-02-27" });
    expect(promisedWrites).toEqual(["2026-02-27"]);
  });

  test("the next change is a change: it says why, and keeps the first date given", async () => {
    await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-13", actor: ACTOR });
    await expect(service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-20", actor: ACTOR }))
      .rejects.toMatchObject({ code: "REASON_REQUIRED", status: 422 });
    const out = await service.changeCommittedDate(client, { dossierId: "d-1", date: "2026-03-20", reason: "Port strike", actor: ACTOR });
    expect(out).toMatchObject({ committed_date: "2026-03-20", original_date: "2026-03-13" });
  });
});

describe("moveCommitment (the file's own form)", () => {
  test("moves the stage and records the change with no reason and its own source", async () => {
    const out = await service.moveCommitment(client, { dossierId: "d-1", date: "2026-03-13", source: "FILE_FORM", actor: ACTOR });
    expect(out).toMatchObject({ moved: true, old_date: "2026-02-27", new_date: "2026-03-13" });
    expect(iso(lock().planned_due)).toBe("2026-03-13");
    expect(history[0]).toMatchObject({ reason: null, source: "FILE_FORM", old_date: "2026-02-27", new_date: "2026-03-13" });
    // The form already saved the file's own date; moveCommitment must not write it again.
    expect(promisedWrites).toHaveLength(0);
  });

  test("a delivered chain still saves: it re-plans and writes nothing else", async () => {
    // The file's form saves its date whatever the chain looks like. Failing a
    // valid save because the stage is done would lose the operator's edit.
    lock().status = "DONE";
    const out = await service.moveCommitment(client, { dossierId: "d-1", date: "2026-03-13", source: "FILE_FORM", actor: ACTOR });
    expect(out.moved).toBe(false);
    expect(history).toHaveLength(0);
    expect(iso(lock().planned_due)).toBe("2026-02-27");
  });

  test("a file with no SLA stage still re-plans", async () => {
    rows.forEach((r) => { r.is_target_lock = false; });
    const out = await service.moveCommitment(client, { dossierId: "d-1", date: "2026-03-13", source: "FILE_FORM", actor: ACTOR });
    expect(out.moved).toBe(false);
    expect(history).toHaveLength(0);
  });

  test("the date the stage already holds is not a move", async () => {
    const out = await service.moveCommitment(client, { dossierId: "d-1", date: "2026-02-27", source: "FILE_FORM", actor: ACTOR });
    expect(out.moved).toBe(false);
    expect(history).toHaveLength(0);
  });
});

describe("commitment (what the strip reads)", () => {
  test("reports the committed, forecast and original dates and the SLA stage", async () => {
    const out = await service.commitment(client, { dossierId: "d-1" });
    expect(out).toMatchObject({
      dossier_id: "d-1",
      ref: "SLAS-2026-0007",
      committed_date: "2026-02-27",
      forecast_date: "2026-02-27",
      is_promised: true,
      original_date: "2026-02-27",
      can_change: true,
      blocked_by: null,
      opened_on: "2026-02-02",
    });
    // Both names travel: the screen picks the reader's language (lib/stage-name.ts).
    expect(out.stage).toMatchObject({ code: "DELIVER", label_fr: "Étape DELIVER", label_en: "Stage DELIVER" });
  });

  test("carries the client's name, language and the people who can be written to", async () => {
    const out = await service.commitment(client, { dossierId: "d-1" });
    expect(out.client).toMatchObject({ client_id: "c-1", name: "Acme Cocoa", language: "fr" });
    expect(out.client.contacts).toEqual([
      expect.objectContaining({ name: "Joseph Mbarga", email: "joseph@acme.test", is_primary: true }),
    ]);
  });

  test("an unknown client language is null, so the screen falls back to the reader's", async () => {
    dossier.client.language = "de";
    expect((await service.commitment(client, { dossierId: "d-1" })).client.language).toBeNull();
  });

  test("says why the date cannot be changed", async () => {
    lock().status = "DONE";
    expect(await service.commitment(client, { dossierId: "d-1" })).toMatchObject({
      can_change: false,
      blocked_by: "DELIVERED",
      blocked_message: expect.stringMatching(/already complete/i),
    });
  });

  test("is null for a file that does not exist", async () => {
    repo.commitmentContext.mockResolvedValue(null);
    expect(await service.commitment(client, { dossierId: "nope" })).toBeNull();
  });

  test("a file with no client has no contacts to offer", async () => {
    dossier.client = { id: null };
    expect((await service.commitment(client, { dossierId: "d-1" })).client).toBeNull();
  });
});

describe("the endpoint's validation", () => {
  const { schemas } = require("../../src/modules/operations/milestone/milestone.validator");

  test("accepts a date and a reason, and trims the reason", () => {
    expect(schemas.committedDate.parse({ date: "2026-03-13", reason: "  Port strike  " }))
      .toEqual({ date: "2026-03-13", reason: "Port strike" });
  });

  test("leaves a missing reason to the service, which knows a first date from a change", () => {
    expect(schemas.committedDate.safeParse({ date: "2026-03-13" }).success).toBe(true);
    expect(schemas.committedDate.safeParse({ date: "2026-03-13", reason: "x".repeat(501) }).success).toBe(false);
  });

  test("refuses a date that is not YYYY-MM-DD", () => {
    expect(schemas.committedDate.safeParse({ date: "13/03/2026", reason: "Port strike" }).success).toBe(false);
  });

  test("refuses anything else in the body, so a client email cannot ride along", () => {
    expect(schemas.committedDate.safeParse({ date: "2026-03-13", reason: "Port strike", tell_client: true }).success).toBe(false);
  });

  test("the AI variant also names the file", () => {
    expect(schemas.aiCommittedDate.safeParse({ date: "2026-03-13", reason: "Port strike" }).success).toBe(false);
    expect(schemas.aiCommittedDate.safeParse({
      dossier_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", date: "2026-03-13", reason: "Port strike",
    }).success).toBe(true);
  });
});
