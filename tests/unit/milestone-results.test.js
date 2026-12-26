/** Promised against delivered, and the time each stage really takes (MST-09). */
const { results } = require("../../src/modules/operations/milestone/milestone.results");
const service = require("../../src/modules/operations/milestone/milestone.service");
const cal = require("../../src/modules/operations/milestone/milestone.calendar");

const calendarOf = () => cal.DEFAULT_CALENDAR;
const NOW = new Date("2027-02-10T10:00:00Z");
const file = (id, more = {}) => ({
  dossier_id: id, ref: `OPS-${id}`, status: "IN_PROGRESS", entity_id: "e", service_type_id: "sea", created_at: "2027-01-04T07:00:00Z",
  promised_delivery_date: null, client_name: "Client", service_fr: "Import maritime", service_en: "Sea import", first_promised: null, moves: 0, ...more,
});
const stage = (seq, code, more = {}) => ({
  stage_seq: seq, code, label: `${code} fr`, label_en: `${code} en`, weight: 50, chain_segment: "MAIN", cadence: null,
  is_target_lock: false, status: "PENDING", completed_at: null, baseline_due: null, ...more,
});
const done = (seq, code, at, more = {}) => stage(seq, code, { status: "DONE", completed_at: at, ...more });
const run = (files, stages, more = {}) => results(files, new Map(Object.entries(stages)), { now: NOW, calendarOf, ...more });

describe("on time or late, file by file", () => {
  test("compares the day delivered with the day promised", () => {
    const out = run(
      [file("early", { promised_delivery_date: "2027-01-15" }), file("late", { promised_delivery_date: "2027-01-15" })],
      {
        early: [done(1, "DELIVERY", "2027-01-13T09:00:00Z", { is_target_lock: true })],
        late: [done(1, "DELIVERY", "2027-01-18T09:00:00Z", { is_target_lock: true })],
      },
    );
    expect(out.files.map((f) => [f.dossier_id, f.delivered_on, f.days_late])).toEqual([["late", "2027-01-18", 3], ["early", "2027-01-13", -2]]);
  });

  test("a file past its promise is late before it is delivered, and comes first", () => {
    const out = run(
      [file("a", { promised_delivery_date: "2027-02-08" }), file("b", { promised_delivery_date: "2027-01-31" }), file("c", { promised_delivery_date: "2027-02-10" }), file("d", { promised_delivery_date: "2027-01-10" })],
      {
        a: [stage(1, "DELIVERY", { is_target_lock: true })], b: [stage(1, "DELIVERY", { is_target_lock: true })],
        // Due today: not late yet.
        c: [stage(1, "DELIVERY", { is_target_lock: true })],
        d: [done(1, "DELIVERY", "2027-01-10T09:00:00Z", { is_target_lock: true })],
      },
    );
    expect(out.files.map((f) => [f.dossier_id, f.delivered_on, f.days_late])).toEqual([["b", null, 10], ["a", null, 2], ["d", "2027-01-10", 0]]);
  });

  test("a date nobody promised is neither on time nor late", () => {
    const out = run([file("a")], { a: [done(1, "DELIVERY", "2027-01-13T09:00:00Z", { is_target_lock: true })] });
    expect(out.files[0]).toMatchObject({ promised_on: null, days_late: null, delivered_on: "2027-01-13" });
  });

  test("says what was promised first when the promise has moved", () => {
    const out = run(
      [file("a", { promised_delivery_date: "2027-01-20", first_promised: "2027-01-10", moves: 1 })],
      { a: [done(1, "DELIVERY", "2027-01-19T09:00:00Z", { is_target_lock: true })] },
    );
    expect(out.files[0]).toMatchObject({ first_promised_on: "2027-01-10", promised_on: "2027-01-20", days_late: -1 });
  });

  test("says nothing of a file closed without its delivery stage, or not due yet", () => {
    const out = run(
      [file("closed", { status: "COMPLETED", promised_delivery_date: "2027-01-10" }), file("open", { promised_delivery_date: "2027-03-01" })],
      { closed: [stage(1, "DELIVERY", { is_target_lock: true })], open: [done(1, "OPEN", "2027-01-05T09:00:00Z"), stage(2, "DELIVERY", { is_target_lock: true })] },
    );
    expect(out.files).toEqual([]);
  });
});

describe("the time each stage takes", () => {
  // Monday 4 January 2027, 8 in the morning in Douala.
  const STAGES = [
    done(1, "OPEN", "2027-01-04T11:00:00Z", { weight: 25, baseline_due: "2027-01-05" }),
    done(2, "ARRIVED", "2027-01-05T11:00:00Z", { weight: 75, baseline_due: "2027-01-08" }),
    stage(3, "COUNT", { chain_segment: "STEADY", cadence: "MONTHLY", weight: 0, status: "DONE", completed_at: "2027-01-06T11:00:00Z" }),
  ];

  test("counts from the stage completed before it, in working hours, beside its share of the plan", () => {
    const [sea] = run([file("a")], { a: STAGES }).services;
    const day = cal.workingHoursBetween(cal.DEFAULT_CALENDAR, new Date("2027-01-04T07:00:00Z"), new Date("2027-01-05T07:00:00Z"));
    expect(sea).toMatchObject({ service_type_id: "sea", service_en: "Sea import" });
    // Work that repeats is not a stage with a time.
    expect(sea.stages.map((s) => s.code)).toEqual(["OPEN", "ARRIVED"]);
    expect(sea.stages[0]).toMatchObject({ files: 1, took_hours: 4, label_en: "OPEN en" });
    expect(sea.stages[1].took_hours).toBeCloseTo(day, 1);
    expect(sea.stages[1].planned_hours / sea.stages[0].planned_hours).toBeCloseTo(3, 1);
  });

  test("averages the files of one service, and never counts a time twice", () => {
    const other = [
      // Completed in the other order: each is still counted from the one completed before it.
      done(1, "OPEN", "2027-01-05T07:00:00Z"),
      done(2, "ARRIVED", "2027-01-04T09:00:00Z"),
    ];
    const [sea] = run([file("a"), file("b")], { a: STAGES, b: other }).services;
    const day = cal.workingHoursBetween(cal.DEFAULT_CALENDAR, new Date("2027-01-04T09:00:00Z"), new Date("2027-01-05T07:00:00Z"));
    expect(sea.stages.map((s) => [s.code, s.files])).toEqual([["OPEN", 2], ["ARRIVED", 2]]);
    expect(sea.stages[0].took_hours).toBeCloseTo((4 + day) / 2, 1);
  });

  test("keeps to the period asked for", () => {
    const out = run([file("a", { promised_delivery_date: "2027-01-04" })], { a: [{ ...STAGES[0], is_target_lock: true }, STAGES[1]] }, { from: "2027-01-05" });
    expect(out.files).toEqual([]);
    expect(out.services[0].stages.map((s) => s.code)).toEqual(["ARRIVED"]);
  });
});

describe("the read", () => {
  const asked = [];
  const client = (files, stages) => ({
    query: jest.fn(async (sql, params) => {
      asked.push([sql, params]);
      if (/FROM dossier_visible d/.test(sql)) return { rows: files };
      if (/FROM milestone_instance WHERE dossier_id = ANY/.test(sql)) return { rows: stages };
      return { rows: [] };
    }),
  });

  test("is empty before the first file, without asking for its stages", async () => {
    asked.length = 0;
    expect(await service.results(client([], []), {})).toEqual({ files: [], services: [], capped: false });
    expect(asked).toHaveLength(1);
  });

  test("says when older files were left out", async () => {
    const many = Array.from({ length: 501 }, (_, i) => file(String(i)));
    const c = client(many, [{ dossier_id: "0", ...done(1, "DELIVERY", "2027-01-13T09:00:00Z", { is_target_lock: true }) }]);
    const out = await service.results(c, { from: "2027-01-01" });
    expect(out.capped).toBe(true);
    expect(out.files).toHaveLength(1);
    expect(asked.find(([sql, p]) => /ANY\(\$1::uuid\[\]\)/.test(sql) && p[0].length === 500)).toBeDefined();
  });
});
