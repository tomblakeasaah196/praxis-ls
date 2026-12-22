"use strict";
/**
 * The lean appraisal round (owner, 5 Dec 2026): three stages, a template per job
 * title, an employee self-assessment, an override that needs a reason, and an
 * employee who sees scores only once the round is released.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => "user-1"),
}));
jest.mock("../../src/modules/master/employees/employees.service", () => ({
  assertActive: jest.fn(async () => {}),
}));
jest.mock("../../src/modules/hr/appraisal/appraisal-notify", () => ({
  ...jest.requireActual("../../src/modules/hr/appraisal/appraisal-notify"),
  tellOpened: jest.fn(async () => 0),
  tellReleased: jest.fn(async () => 0),
  tellResponded: jest.fn(async () => 0),
}));

const notify = require("../../src/modules/hr/appraisal/appraisal-notify");
const review = require("../../src/modules/hr/appraisal/appraisal.review");
const round = require("../../src/modules/hr/appraisal/appraisal.round");
const templates = require("../../src/modules/hr/appraisal/appraisal.template");
const training = require("../../src/modules/hr/appraisal/appraisal.training");
const validator = require("../../src/modules/hr/appraisal/appraisal.validator");

/** A client that answers by the SQL it is asked, and remembers what it was asked. */
function fake(handlers) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params = []) => {
      calls.push({ sql, params });
      for (const [re, answer] of handlers) {
        if (re.test(sql)) return typeof answer === "function" ? answer(sql, params) : answer;
      }
      throw new Error(`unexpected query: ${sql.replace(/\s+/g, " ").slice(0, 90)}`);
    }),
  };
}

beforeEach(() => {
  notify.tellOpened.mockClear();
  notify.tellReleased.mockClear();
  notify.tellResponded.mockClear();
});

/* ── Pure pieces ─────────────────────────────────────────────────────────── */

describe("codeFor", () => {
  it("makes a code from the name and the year, and does not repeat the year", () => {
    expect(round.codeFor("H1 Review", "2026-01-01")).toBe("H1-REVIEW-2026");
    expect(round.codeFor("Annual 2026", "2026-01-01")).toBe("ANNUAL-2026");
  });
  it("takes accents off and never returns an empty code", () => {
    expect(round.codeFor("Évaluation annuelle", "2026-07-01")).toBe("EVALUATION-ANNUELLE-2026");
    expect(round.codeFor("***", "2026-07-01")).toBe("ROUND-2026");
  });
});

describe("pickFor", () => {
  const list = [
    { kpi_template_id: "t-default", is_default: true, job_title: null, lines: [{ metric: "Punctuality" }] },
    { kpi_template_id: "t-driver", is_default: false, job_title: "Driver", lines: [{ metric: "Deliveries" }] },
    { kpi_template_id: "t-empty", is_default: false, job_title: "Clerk", lines: [] },
  ];
  it("gives a person the template for their job title, whatever the case", () => {
    expect(templates.pickFor(list, " driver ").kpi_template_id).toBe("t-driver");
  });
  it("falls back to the default, and ignores a template with no lines", () => {
    expect(templates.pickFor(list, "Accountant").kpi_template_id).toBe("t-default");
    expect(templates.pickFor(list, "Clerk").kpi_template_id).toBe("t-default");
  });
  it("gives nothing when there is no default either", () => {
    expect(templates.pickFor(list.slice(1), "Accountant")).toBeNull();
  });
});

describe("what an employee may see (shapeMine)", () => {
  const base = {
    appraisal_review_id: "r-1",
    appraisal_cycle_id: "c-1",
    status: "DRAFT",
    cycle_code: "H1-2026",
    cycle_name: "H1 Review",
    cycle_status: "OPEN",
    starts_on: "2026-01-01",
    ends_on: "2026-06-30",
    overall_score: "4.1",
    band: "Exceeds",
    manager_comment: "Strong half.",
    ai_summary: "A model wrote this.",
    employee_comment: null,
  };
  const line = (over = {}) => ({
    appraisal_id: "a-1",
    metric: "Punctuality",
    target_value: "95",
    weight: "50",
    scale_max: "5",
    self_rating: null,
    self_note: null,
    rating: "3.5",
    ai_rating: "4.5",
    ai_evidence: { late_days: 2 },
    comments: "Good",
    is_calibrated: true,
    override_note: "Covered for a colleague",
    ...over,
  });

  it("shows targets and their own self-rating while the round is open, and nothing scored", () => {
    const out = round.shapeMine(base, [line({ self_rating: "4" })]);
    expect(Object.keys(out.lines[0]).sort()).toEqual(
      ["appraisal_id", "metric", "kind", "scale_max", "self_note", "self_rating", "target_value", "target_unit", "target_text", "weight"].sort(),
    );
    expect(out.scores_visible).toBe(false);
    for (const hidden of ["overall_score", "band", "manager_comment", "training", "ai_summary"]) {
      expect(out).not.toHaveProperty(hidden);
    }
  });

  it("asks for a self-assessment while any line is unrated, and not once all are", () => {
    expect(round.shapeMine(base, [line()]).action).toBe("self_assess");
    expect(round.shapeMine(base, [line({ self_rating: "0" })]).action).toBeNull();
  });

  it("shows no score in Scoring even when the manager has already submitted", () => {
    const out = round.shapeMine({ ...base, cycle_status: "SCORING", status: "SUBMITTED" }, [line()]);
    expect(out.scores_visible).toBe(false);
    expect(out.action).toBeNull();
    expect(out).not.toHaveProperty("overall_score");
    expect(out.lines[0]).not.toHaveProperty("rating");
    expect(out.lines[0]).not.toHaveProperty("evidence");
  });

  it("shows the result once released, asks for an answer, and still hides the override reason", () => {
    const out = round.shapeMine({ ...base, cycle_status: "RELEASED", status: "SUBMITTED" }, [line()], { metrics: ["Punctuality"], sessions: [] });
    expect(out.scores_visible).toBe(true);
    expect(out.action).toBe("respond");
    expect(out).toMatchObject({ overall_score: "4.1", band: "Exceeds", manager_comment: "Strong half." });
    expect(out.lines[0]).toMatchObject({ rating: "3.5", evidence_rating: "4.5", evidence: { late_days: 2 }, comments: "Good" });
    expect(out.lines[0]).not.toHaveProperty("override_note");
    expect(out.lines[0]).not.toHaveProperty("is_calibrated");
    expect(out).not.toHaveProperty("ai_summary");
    expect(out.training).toEqual({ metrics: ["Punctuality"], sessions: [] });
  });

  it("falls back to the evidence rating where the manager gave none", () => {
    const out = round.shapeMine({ ...base, cycle_status: "RELEASED", status: "SUBMITTED" }, [line({ rating: null })]);
    expect(out.lines[0].rating).toBe("4.5");
  });

  it("asks for nothing once the employee has answered", () => {
    const out = round.shapeMine({ ...base, cycle_status: "RELEASED", status: "ACKNOWLEDGED" }, [line()]);
    expect(out.action).toBeNull();
  });
});

describe("low scores and training", () => {
  it("counts a line under 60% of its own scale as low, using the manager's rating first", () => {
    const lines = [
      { metric: "A", rating: "2.9", ai_rating: "5", scale_max: "5" },
      { metric: "B", rating: null, ai_rating: "2", scale_max: "5" },
      { metric: "C", rating: "3", ai_rating: null, scale_max: "5" },
      { metric: "D", rating: "5", ai_rating: "1", scale_max: "10" },
      { metric: "E", rating: null, ai_rating: null, scale_max: "5" },
    ];
    expect(training.lowLines(lines).map((l) => l.metric)).toEqual(["A", "B", "D"]);
  });

  it("suggests nothing, and asks nothing of the database, when nothing scored low", async () => {
    const client = fake([]);
    expect(await training.suggestFor(client, { employeeId: "e-1", lines: [{ metric: "A", rating: "5", scale_max: "5" }] })).toBeNull();
    expect(client.query).not.toHaveBeenCalled();
  });

  it("names the low metrics and the sessions coming up that the person is not on", async () => {
    const client = fake([[/FROM training t/, { rows: [{ training_id: "t-1", title: "Time management" }] }]]);
    const out = await training.suggestFor(client, { employeeId: "e-1", lines: [{ metric: "Punctuality", rating: "2", scale_max: "5" }] });
    expect(out).toEqual({ metrics: ["Punctuality"], sessions: [{ training_id: "t-1", title: "Time management" }] });
    expect(client.calls[0].params).toEqual(["e-1"]);
  });
});

describe("validators", () => {
  const run = (mw, body) => {
    const req = { body };
    let err = null;
    mw(req, {}, (e) => { err = e || null; });
    return { err, body: req.body };
  };

  it("a round needs a name, a sensible period and, when scoped, someone in scope", () => {
    const ok = { name: "H1 Review", starts_on: "2026-01-01", ends_on: "2026-06-30" };
    expect(run(validator.cycle, ok).err).toBeNull();
    expect(run(validator.cycle, { ...ok, ends_on: "2025-12-31" }).err).not.toBeNull();
    expect(run(validator.cycle, { ...ok, scope: { mode: "departments", departments: [] } }).err).not.toBeNull();
    expect(run(validator.cycle, { ...ok, scope: { mode: "people", employee_ids: [] } }).err).not.toBeNull();
    expect(run(validator.cycle, { ...ok, scope: { mode: "departments", departments: ["Finance"] } }).err).toBeNull();
  });

  it("cannot be moved into Draft, Open or Calibration", () => {
    expect(run(validator.cycleStatus, { status: "SCORING" }).err).toBeNull();
    for (const s of ["DRAFT", "OPEN", "CALIBRATION"]) {
      expect(run(validator.cycleStatus, { status: s }).err).not.toBeNull();
    }
  });

  it("a template line must name a metric and a known auto source", () => {
    const t = { name: "Drivers", job_title: "Driver", lines: [{ metric: "Deliveries", weight: 100 }] };
    expect(run(validator.template, t).err).toBeNull();
    expect(run(validator.template, { ...t, lines: [{ metric: " " }] }).err).not.toBeNull();
    expect(run(validator.template, { ...t, lines: [{ metric: "X", auto_source: "mood" }] }).err).not.toBeNull();
  });
});

describe("notification lines", () => {
  it("say what the person has to do, in plain words", () => {
    expect(notify.describeOpened({ cycleName: "H1 Review" })).toBe("Rate yourself on your KPIs for H1 Review. Your manager rates you afterwards.");
    expect(notify.describeReleased({ cycleName: "H1 Review" })).toMatch(/acknowledge it or say why you disagree/);
    expect(notify.describeResponded({ employeeName: "Ama Nkeng", cycleName: "H1 Review", agree: true })).toBe("Ama Nkeng acknowledged their review for H1 Review.");
    expect(notify.describeResponded({ employeeName: "Ama Nkeng", cycleName: "H1 Review", agree: false, comment: "I covered for Paul." }))
      .toBe("Ama Nkeng disputed their review for H1 Review. They said: I covered for Paul.");
  });
  it("contain no em dash", () => {
    const all = [notify.describeOpened({}), notify.describeReleased({}), notify.describeResponded({ agree: false, comment: "x" })].join(" ");
    expect(all).not.toMatch(/—/);
  });
});

/* ── Starting a round ────────────────────────────────────────────────────── */

describe("who a round would reach, before it starts", () => {
  it("counts the people in scope and those with an account to be told on, and writes nothing", async () => {
    const client = fake([
      [/FROM employee e/, { rows: [{ employee_id: "e-1" }, { employee_id: "e-2" }, { employee_id: "e-3" }] }],
      [/FROM app_user/, { rows: [{ user_id: "u-1" }, { user_id: "u-2" }] }],
    ]);
    expect(await round.reach(client, { mode: "all" })).toEqual({ people: 3, told: 2 });
    expect(client.calls.some((c) => /INSERT|UPDATE|DELETE/.test(c.sql))).toBe(false);
  });
  it("needs somebody in the scope it is asked about", () => {
    expect(validator.schemas.reach.safeParse({ scope: { mode: "all" } }).success).toBe(true);
    expect(validator.schemas.reach.safeParse({ scope: { mode: "people", employee_ids: [] } }).success).toBe(false);
    expect(validator.schemas.reach.safeParse({}).success).toBe(false);
  });
});

describe("createRound", () => {
  const TEMPLATES = [
    {
      kpi_template_id: "t-driver", name: "Drivers", job_title: "Driver", is_default: false,
      lines: [{ metric: "Deliveries" }],
    },
  ];

  function clientFor({ people, templatesRows = TEMPLATES }) {
    // Each read of the templates may differ (a role filled between them).
    const reads = Array.isArray(templatesRows[0]) ? templatesRows : [templatesRows];
    let read = 0;
    return fake([
      [/^(BEGIN|COMMIT|ROLLBACK)$/, { rows: [] }],
      [/FROM employee e/, { rows: people }],
      [/SELECT 1 FROM appraisal_cycle WHERE code/, { rows: [] }],
      [/INSERT INTO appraisal_cycle/, (_s, p) => ({ rows: [{ appraisal_cycle_id: "c-1", code: p[0], name: p[1], starts_on: p[2], ends_on: p[3], status: "OPEN" }] })],
      [/FROM kpi_template t/, () => ({ rows: reads[Math.min(read++, reads.length - 1)] })],
      [/INSERT INTO kpi_target/, (_s, p) => ({ rows: [{ kpi_target_id: `kt-${p[0]}` }] })],
      [/INSERT INTO appraisal \(/, { rows: [] }],
      [/INSERT INTO appraisal_review/, { rows: [] }],
    ]);
  }

  const DATA = { name: "H1 Review", starts_on: "2026-01-01", ends_on: "2026-06-30" };

  const noFill = jest.fn(async () => ({ added: [], unfilled: [] }));
  const DEFAULT = { kpi_template_id: "t-default", name: "Company Default", job_title: null, is_default: true, lines: [{ metric: "Quality of Work" }] };
  const ACCOUNTANT = { kpi_template_id: "t-acc", name: "Accountant", job_title: "Accountant", is_default: false, lines: [{ metric: "Books closed" }] };
  const AMA = { employee_id: "e-1", full_name: "Ama", job_title: "Driver" };
  const PAUL = { employee_id: "e-2", full_name: "Paul", job_title: "Accountant" };

  it("fills a role with no template first, then gives everyone a review and tells everyone", async () => {
    const fillRoles = jest.fn(async () => ({ added: [{ job_title: "Accountant", origin: "library" }], unfilled: [] }));
    const client = clientFor({ people: [AMA, PAUL], templatesRows: [TEMPLATES, [...TEMPLATES, ACCOUNTANT]] });
    const out = await round.createRound(client, { data: DATA, actor: { user_id: "u-9" }, fillRoles });
    expect(fillRoles).toHaveBeenCalledWith(client, { titles: ["Accountant"], actor: { user_id: "u-9" } });
    expect(out.cycle).toMatchObject({ status: "OPEN", code: "H1-REVIEW-2026" });
    expect(out.employees).toBe(2);
    expect(out.with_targets).toBe(2);
    expect(out.without_targets).toEqual([]);
    expect(out.roles_added).toEqual([{ job_title: "Accountant", origin: "library" }]);
    expect(notify.tellOpened).toHaveBeenCalledWith(client, expect.objectContaining({ employeeIds: ["e-1", "e-2"] }));
    const reviews = client.calls.filter((c) => /INSERT INTO appraisal_review/.test(c.sql));
    expect(reviews.map((r) => r.params)).toEqual([["c-1", "e-1"], ["c-1", "e-2"]]);
    // The round's own writes are one transaction.
    expect(client.calls.some((c) => c.sql === "BEGIN")).toBe(true);
    expect(client.calls.some((c) => c.sql === "COMMIT")).toBe(true);
  });

  it("puts a role nothing could fill on the company default, and says so", async () => {
    const fillRoles = jest.fn(async () => ({ added: [], unfilled: ["Accountant"] }));
    const client = clientFor({ people: [AMA, PAUL], templatesRows: [...TEMPLATES, DEFAULT] });
    const out = await round.createRound(client, { data: DATA, actor: {}, fillRoles });
    expect(out.with_targets).toBe(2);
    expect(out.by_default).toEqual([{ employee_id: "e-2", full_name: "Paul", job_title: "Accountant" }]);
    const copied = client.calls.filter((c) => /INSERT INTO kpi_target/.test(c.sql)).map((c) => c.params[4]);
    expect(copied).toEqual(["t-driver", "t-default"]);
  });

  it("refuses a round that would leave anyone out, names them, and writes no round", async () => {
    const client = clientFor({ people: [AMA, PAUL] });
    await expect(round.createRound(client, { data: DATA, actor: {}, fillRoles: noFill }))
      .rejects.toMatchObject({ code: "NO_TEMPLATE", status: 422, message: expect.stringMatching(/leave out Paul/) });
    expect(client.calls.some((c) => /INSERT INTO appraisal_cycle/.test(c.sql))).toBe(false);
    expect(notify.tellOpened).not.toHaveBeenCalled();
  });

  it("copies the kind, the unit and the words of each KPI onto the person", async () => {
    const client = clientFor({ people: [AMA] });
    await round.createRound(client, { data: DATA, actor: {}, fillRoles: noFill });
    const insert = client.calls.find((c) => /INSERT INTO kpi_target/.test(c.sql));
    expect(insert.sql).toMatch(/l\.kind,l\.target_value,l\.target_unit,l\.target_text/);
  });

  it("starts the round Open: there is no Draft to choose", async () => {
    const client = clientFor({ people: [{ employee_id: "e-1", full_name: "Ama", job_title: "Driver" }] });
    await round.createRound(client, { data: DATA, actor: {}, fillRoles: noFill });
    const insert = client.calls.find((c) => /INSERT INTO appraisal_cycle/.test(c.sql));
    expect(insert.sql).toMatch(/'OPEN'/);
  });

  it("refuses a scope with nobody in it", async () => {
    const client = clientFor({ people: [] });
    await expect(round.createRound(client, { data: { ...DATA, scope: { mode: "departments", departments: ["Nowhere"] } }, actor: {} }))
      .rejects.toMatchObject({ code: "NO_ONE_IN_SCOPE", status: 422 });
    expect(client.calls.some((c) => /INSERT INTO appraisal_cycle/.test(c.sql))).toBe(false);
  });

  it("scopes by department, case-insensitively, or by the people picked", async () => {
    let client = clientFor({ people: [{ employee_id: "e-1", full_name: "Ama", job_title: "Driver" }] });
    await round.createRound(client, { data: { ...DATA, scope: { mode: "departments", departments: [" Finance "] } }, actor: {}, fillRoles: noFill });
    expect(client.calls[0].sql).toMatch(/lower\(e\.department::text\) = ANY/);
    expect(client.calls[0].params[0]).toEqual(["finance"]);

    client = clientFor({ people: [{ employee_id: "e-1", full_name: "Ama", job_title: "Driver" }] });
    await round.createRound(client, { data: { ...DATA, scope: { mode: "people", employee_ids: ["e-1"] } }, actor: {}, fillRoles: noFill });
    expect(client.calls[0].sql).toMatch(/e\.employee_id = ANY/);
  });
});

/* ── Targets ─────────────────────────────────────────────────────────────── */

describe("targets move only while the round is open", () => {
  it("refuses to add one once scoring has started", async () => {
    const client = fake([[/FROM appraisal_cycle WHERE appraisal_cycle_id/, { rows: [{ appraisal_cycle_id: "c-1", code: "H1", status: "SCORING" }] }]]);
    await expect(round.addTarget(client, { cycleId: "c-1", employeeId: "e-1", data: { metric: "X" }, actor: {} }))
      .rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("gives a new target its empty appraisal row and makes sure the person has a review", async () => {
    const client = fake([
      [/FROM appraisal_cycle WHERE appraisal_cycle_id/, { rows: [{ appraisal_cycle_id: "c-1", code: "H1", status: "OPEN" }] }],
      [/INSERT INTO kpi_target/, { rows: [{ kpi_target_id: "kt-1", metric: "Deliveries" }] }],
      [/INSERT INTO appraisal \(/, { rows: [] }],
      [/INSERT INTO appraisal_review/, { rows: [] }],
    ]);
    const t = await round.addTarget(client, { cycleId: "c-1", employeeId: "e-1", data: { metric: " Deliveries ", weight: 40 }, actor: {} });
    expect(t.kpi_target_id).toBe("kt-1");
    expect(client.calls.find((c) => /INSERT INTO kpi_target/.test(c.sql)).params[3]).toBe("Deliveries");
    expect(client.calls.some((c) => /INSERT INTO appraisal \(/.test(c.sql))).toBe(true);
    expect(client.calls.some((c) => /INSERT INTO appraisal_review/.test(c.sql))).toBe(true);
  });

  it("drops a DRAFT review when its last target is removed, so release is never blocked by it", async () => {
    const client = fake([
      [/FROM kpi_target kt\s+LEFT JOIN appraisal_cycle/, { rows: [{ kpi_target_id: "kt-1", employee_id: "e-1", appraisal_cycle_id: "c-1", cycle_status: "OPEN" }] }],
      [/DELETE FROM kpi_target/, { rows: [] }],
      [/DELETE FROM appraisal_review/, { rows: [] }],
    ]);
    expect(await round.removeTarget(client, { id: "kt-1", actor: {} })).toEqual({ deleted: true, kpi_target_id: "kt-1" });
    expect(client.calls.find((c) => /DELETE FROM appraisal_review/.test(c.sql)).sql).toMatch(/status = 'DRAFT'/);
  });
});

/* ── Self-assessment ─────────────────────────────────────────────────────── */

describe("selfRate", () => {
  const row = (over = {}) => ({ appraisal_id: "a-1", employee_id: "e-1", scale_max: "5", cycle_status: "OPEN", self_rating: null, self_note: null, ...over });
  const clientFor = (r) => fake([
    [/FROM appraisal a/, { rows: r ? [r] : [] }],
    [/UPDATE appraisal/, (_s, p) => ({ rows: [{ appraisal_id: p[0], self_rating: p[1], self_note: p[2] }] })],
  ]);

  it("saves the rating and a trimmed note", async () => {
    const client = clientFor(row());
    const out = await round.selfRate(client, { appraisalId: "a-1", rating: 4, note: "  On time mostly ", employeeId: "e-1", actor: {} });
    expect(out).toMatchObject({ self_rating: 4, self_note: "On time mostly" });
  });

  it("is a 404, not a 403, for somebody else's line", async () => {
    await expect(round.selfRate(clientFor(row({ employee_id: "e-2" })), { appraisalId: "a-1", rating: 4, employeeId: "e-1", actor: {} }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(round.selfRate(clientFor(null), { appraisalId: "nope", rating: 4, employeeId: "e-1", actor: {} }))
      .rejects.toMatchObject({ status: 404 });
  });

  it("is closed once the round is no longer Open", async () => {
    for (const cycle_status of ["SCORING", "RELEASED", "CLOSED"]) {
      await expect(round.selfRate(clientFor(row({ cycle_status })), { appraisalId: "a-1", rating: 4, employeeId: "e-1", actor: {} }))
        .rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    }
  });

  it("holds the rating to the line's own scale", async () => {
    await expect(round.selfRate(clientFor(row()), { appraisalId: "a-1", rating: 6, employeeId: "e-1", actor: {} }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(round.selfRate(clientFor(row({ scale_max: "10" })), { appraisalId: "a-1", rating: 6, employeeId: "e-1", actor: {} }))
      .resolves.toBeTruthy();
  });

  it("lets the person clear it with null", async () => {
    const client = clientFor(row({ self_rating: "4" }));
    const out = await round.selfRate(client, { appraisalId: "a-1", rating: null, note: "", employeeId: "e-1", actor: {} });
    expect(out.self_rating).toBeNull();
    expect(out.self_note).toBeNull();
  });
});

/* ── The manager decides, and an override needs a reason ─────────────────── */

describe("rateLine", () => {
  const REVIEW = { appraisal_review_id: "r-1", employee_id: "e-1", appraisal_cycle_id: "c-1", status: "DRAFT" };
  const LINE = (over = {}) => ({ appraisal_id: "a-1", rating: null, ai_rating: "4", ai_evidence: null, weight: "50", scale_max: "5", override_note: null, ...over });

  function clientFor(line) {
    return fake([
      [/FROM appraisal_review r/, { rows: [REVIEW] }],
      [/FROM appraisal a/, { rows: [line] }],
      [/FROM training t/, { rows: [] }],
      [/UPDATE appraisal/, { rows: [{}] }],
    ]);
  }
  const update = (client) => client.calls.find((c) => /UPDATE appraisal\b/.test(c.sql) && /override_note/.test(c.sql));

  it("refuses a rating that differs from the evidence without a reason", async () => {
    const client = clientFor(LINE());
    await expect(review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: 2, actor: {} }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { override_note: expect.any(Array) } });
    expect(update(client)).toBeUndefined();
  });

  it("keeps the reason beside a rating that differs", async () => {
    const client = clientFor(LINE());
    await review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: 2, overrideNote: "  Covered for a colleague ", actor: {} });
    // params: id, employee, rating, calibrated, rated_by, comments, override_note
    expect(update(client).params[2]).toBe(2);
    expect(update(client).params[6]).toBe("Covered for a colleague");
  });

  it("needs no reason when the manager agrees with the evidence, and keeps none", async () => {
    const client = clientFor(LINE({ override_note: "old reason" }));
    await review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: 4, actor: {} });
    expect(update(client).params[6]).toBeNull();
  });

  it("needs no reason where the evidence could not rate the line", async () => {
    const client = clientFor(LINE({ ai_rating: null }));
    await review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: 1, actor: {} });
    expect(update(client).params[6]).toBeNull();
  });

  it("clearing the rating clears the reason", async () => {
    const client = clientFor(LINE({ rating: "2", override_note: "reason" }));
    await review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: null, actor: {} });
    expect(update(client).params[6]).toBeNull();
  });

  /*
   * Found filming My Workspace part 2 (doc/TRAINING_VIDEOS.md §7): the update also set `updated_at`, which
   * `appraisal` has never had, so every rating a manager gave failed with "column does not exist". The fake
   * client answers any SQL, and the column gate reads only `alias.column`, so neither saw it. This reads the
   * SET list against the table as the migrations build it.
   */
  it("sets only columns the appraisal table has", async () => {
    const { buildCatalogue } = require("../../scripts/db/check-query-columns");
    const columns = buildCatalogue().tables.get("appraisal");
    const client = clientFor(LINE());
    await review.rateLine(client, { reviewId: "r-1", appraisalId: "a-1", rating: 4, actor: {} });
    const set = /\bSET\b([\s\S]*?)\bWHERE\b/.exec(update(client).sql)[1];
    const targets = [...set.matchAll(/(\w+)\s*=/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(3);
    for (const col of targets) expect([...columns]).toContain(col);
  });
});

/* ── Three stages, released together ─────────────────────────────────────── */

describe("setCycleStatus", () => {
  const cycleRow = (status) => ({ appraisal_cycle_id: "c-1", name: "H1 Review", status });
  const clientFor = (status, drafts = 0) => fake([
    [/SELECT \* FROM appraisal_cycle WHERE appraisal_cycle_id/, { rows: [cycleRow(status)] }],
    [/count\(\*\)::int AS n FROM appraisal_review/, { rows: [{ n: drafts }] }],
    [/FROM kpi_target/, { rows: [{ employee_id: "e-1", full_name: "Ama", weight: 100 }] }],
    [/UPDATE appraisal_cycle SET status/, (_s, p) => ({ rows: [cycleRow(p[1])] })],
  ]);

  it("has no Calibration and no Draft", () => {
    expect(review.CYCLE_TRANSITIONS).toEqual({ OPEN: ["SCORING"], SCORING: ["RELEASED"], RELEASED: ["CLOSED"], CLOSED: [] });
  });

  it("refuses to skip the stage after Scoring or to step back", async () => {
    await expect(review.setCycleStatus(clientFor("SCORING"), { id: "c-1", status: "CALIBRATION", actor: {} })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await expect(review.setCycleStatus(clientFor("OPEN"), { id: "c-1", status: "RELEASED", actor: {} })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await expect(review.setCycleStatus(clientFor("RELEASED"), { id: "c-1", status: "SCORING", actor: {} })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("will not release while a review is still a draft", async () => {
    await expect(review.setCycleStatus(clientFor("SCORING", 2), { id: "c-1", status: "RELEASED", actor: {} })).rejects.toMatchObject({ code: "REVIEWS_INCOMPLETE" });
    expect(notify.tellReleased).not.toHaveBeenCalled();
  });

  it("releases for everyone at once and tells them", async () => {
    const out = await review.setCycleStatus(clientFor("SCORING"), { id: "c-1", status: "RELEASED", actor: { user_id: "u-9" } });
    expect(out.status).toBe("RELEASED");
    expect(notify.tellReleased).toHaveBeenCalledTimes(1);
  });

  it("does not tell anyone when a round only moves into Scoring", async () => {
    await review.setCycleStatus(clientFor("OPEN"), { id: "c-1", status: "SCORING", actor: {} });
    expect(notify.tellReleased).not.toHaveBeenCalled();
  });
});

/* ── The employee's own list ─────────────────────────────────────────────── */

describe("minePage", () => {
  it("never selects the model's narrative or the review's working", async () => {
    const client = fake([[/FROM appraisal_review r/, { rows: [] }]]);
    await round.minePage(client, "e-1", { limit: "25", offset: "0" });
    const sql = client.calls[0].sql;
    expect(sql).not.toMatch(/ai_summary|ai_model|r\.\*/);
    expect(sql).toMatch(/COUNT\(\*\) OVER\(\)/);
  });

  it("is the whole list when no page is asked for, and a page with its total when one is", async () => {
    const rows = [{
      appraisal_review_id: "r-1", appraisal_cycle_id: "c-1", employee_id: "e-1", status: "DRAFT",
      cycle_status: "OPEN", cycle_name: "H1", _total: "7",
    }];
    const handlers = () => [
      [/FROM appraisal_review r/, { rows }],
      [/FROM appraisal a/, { rows: [] }],
    ];
    const whole = fake(handlers());
    await round.minePage(whole, "e-1", {});
    expect(whole.calls[0].params.slice(1)).toEqual([200, 0]);

    const paged = fake(handlers());
    const out = await round.minePage(paged, "e-1", { limit: "25", offset: "25", year: "2026", q: "h1" });
    expect(paged.calls[0].params.slice(1, 3)).toEqual([25, 25]);
    expect(paged.calls[0].sql).toMatch(/EXTRACT\(YEAR FROM c\.ends_on\)/);
    expect(out.total).toBe(7);
  });

  it("returns nothing for an account with no employee", async () => {
    const client = fake([]);
    expect(await round.minePage(client, null, {})).toEqual({ rows: [], total: 0 });
  });
});
