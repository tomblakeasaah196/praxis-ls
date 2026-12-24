"use strict";
/**
 * What an appraisal decision needs before it counts (Empower QA, 22/12/2026):
 * a review is submitted whole or not at all, can come back until the round is
 * released, a disagreement gets one answer, a reward is filed where payroll
 * looks for it, and nobody decides about themselves.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => "user-1"),
}));
jest.mock("../../src/modules/hr/appraisal/appraisal-notify", () => ({
  ...jest.requireActual("../../src/modules/hr/appraisal/appraisal-notify"),
  tellReleased: jest.fn(async () => 0),
  tellResponded: jest.fn(async () => 0),
  tellAnswered: jest.fn(async () => 1),
}));
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async () => ["user-hr", "user-boss"]),
}));

const { audit } = require("../../src/shared/events/emit");
const notify = require("../../src/modules/hr/appraisal/appraisal-notify");
const notifRepo = require("../../src/modules/notification/notification.repo");
const review = require("../../src/modules/hr/appraisal/appraisal.review");
const round = require("../../src/modules/hr/appraisal/appraisal.round");
const service = require("../../src/modules/hr/appraisal/appraisal.service");
const succession = require("../../src/modules/hr/succession/succession.service");
const earnings = require("../../src/modules/hr/payroll/earning.repo");
const { buildInputs } = require("../../src/modules/hr/payroll/payroll.inputs");
const { computePayslip } = require("../../src/modules/hr/payroll/payroll.rules");

/** Answers by the SQL it is asked, first match wins, and remembers the calls. */
function fake(handlers) {
  const calls = [];
  return {
    calls,
    asked: (re) => calls.filter((c) => re.test(c.sql)),
    query: jest.fn(async (sql, params = []) => {
      calls.push({ sql, params });
      for (const [re, answer] of handlers) if (re.test(sql)) return typeof answer === "function" ? answer(sql, params) : answer;
      throw new Error(`unexpected query: ${sql.replace(/\s+/g, " ").slice(0, 90)}`);
    }),
  };
}

const HR = { user_id: "user-hr", employee_id: "e-hr" };
const LINE = (over = {}) => ({
  appraisal_id: "a-1", metric: "Punctuality", kind: "numeric", weight: 60, scale_max: 5, auto_source: "attendance_punctuality",
  target_value: 95, target_unit: "percent", rating: null, ai_rating: "4", ai_evidence: {}, is_calibrated: false, ...over,
});
const REVIEW = (over = {}) => ({
  appraisal_review_id: "r-1", appraisal_cycle_id: "c-1", employee_id: "e-1", employee_name: "Ama",
  status: "DRAFT", cycle_status: "SCORING", cycle_name: "H1", overall_score: null, band: null, manager_comment: null, ...over,
});
/** A review and its lines; every write answers with the row it would leave. */
function clientFor(r, lines, extra = []) {
  return fake([
    ...extra,
    [/^\s*SELECT r\.\*[\s\S]*FROM appraisal_review r/, { rows: [r] }],
    [/SELECT a\.appraisal_id[\s\S]*FROM appraisal a/, { rows: lines }],
    [/FROM training t/, { rows: [] }],
    [/UPDATE appraisal_review/, { rows: [{ ...r }] }],
    [/UPDATE appraisal\b/, { rows: [] }],
    [/DELETE FROM/, { rows: [] }],
    [/FROM employee_earning/, { rows: [] }],
  ]);
}

beforeEach(() => {
  audit.mockClear();
  notify.tellAnswered.mockClear();
  notifRepo.recipientsWithPermission.mockResolvedValue(["user-hr", "user-boss"]);
});

describe("submitting a review", () => {
  it("waits for Scoring", async () => {
    const client = clientFor(REVIEW({ cycle_status: "OPEN" }), [LINE()]);
    await expect(review.submitReview(client, { id: "r-1", actor: HR })).rejects.toMatchObject({ code: "ROUND_OPEN" });
    expect(client.asked(/UPDATE appraisal_review/)).toHaveLength(0);
  });

  it("names every KPI still without a rating, and freezes nothing", async () => {
    const client = clientFor(REVIEW(), [LINE(), LINE({ appraisal_id: "a-2", metric: "Deliveries", ai_rating: null })]);
    await expect(review.submitReview(client, { id: "r-1", actor: HR }))
      .rejects.toMatchObject({ code: "RATINGS_MISSING", message: expect.stringContaining("Deliveries") });
    expect(client.asked(/UPDATE appraisal_review/)).toHaveLength(0);
  });

  it("refuses one with no KPI at all", async () => {
    await expect(review.submitReview(clientFor(REVIEW(), []), { id: "r-1", actor: HR })).rejects.toMatchObject({ code: "RATINGS_MISSING" });
  });

  it("makes the evidence figure the rating where the manager gave none", async () => {
    const client = clientFor(REVIEW(), [LINE(), LINE({ appraisal_id: "a-2", metric: "Deliveries", rating: "2", weight: 40 })]);
    await review.submitReview(client, { id: "r-1", actor: HR });
    expect(client.asked(/UPDATE appraisal SET rating = ai_rating[\s\S]*rating IS NULL AND ai_rating IS NOT NULL/)).toHaveLength(1);
    // 4 at 60 and 2 at 40.
    expect(client.asked(/UPDATE appraisal_review/)[0].params[1]).toBeCloseTo(3.2);
  });
});

describe("a submitted review", () => {
  it("goes back to draft until the round is released, dropping only what the evidence supplied", async () => {
    const client = clientFor(REVIEW({ status: "SUBMITTED" }), [LINE()]);
    await review.sendBack(client, { id: "r-1", actor: HR });
    expect(client.asked(/UPDATE appraisal SET rating = NULL[\s\S]*NOT is_calibrated/)).toHaveLength(1);
    expect(client.asked(/SET status = 'DRAFT'/)).toHaveLength(1);
  });

  it.each([["SUBMITTED", "RELEASED"], ["ACKNOWLEDGED", "RELEASED"], ["DRAFT", "SCORING"]])("stays when it is %s and the round %s", async (status, cycle_status) => {
    const client = clientFor(REVIEW({ status, cycle_status }), [LINE()]);
    await expect(review.sendBack(client, { id: "r-1", actor: HR })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(client.asked(/UPDATE/)).toHaveLength(0);
  });

  it("is not scored again from the evidence", async () => {
    const client = fake([
      [/FROM appraisal_cycle/, { rows: [{ appraisal_cycle_id: "c-1", status: "SCORING" }] }],
      [/FROM appraisal_review/, { rows: [{ held: 1 }] }],
    ]);
    await expect(review.scoreEmployee(client, { cycleId: "c-1", employeeId: "e-1", actor: HR }))
      .resolves.toMatchObject({ scored: 0, submitted: true });
  });
});

describe("starting Scoring", () => {
  const start = (targets) => fake([
    [/SELECT \* FROM appraisal_cycle/, { rows: [{ appraisal_cycle_id: "c-1", name: "H1", status: "OPEN" }] }],
    [/FROM kpi_target/, { rows: targets }],
    [/UPDATE appraisal_cycle/, { rows: [{ appraisal_cycle_id: "c-1", status: "SCORING" }] }],
  ]);
  const t = (employee_id, full_name, weight) => ({ employee_id, full_name, weight });

  it("is refused while anybody's weights do not add up to 100, and names them", async () => {
    const client = start([t("e-1", "Ama", 60), t("e-1", "Ama", 40), t("e-2", "Kofi", 70)]);
    await expect(review.setCycleStatus(client, { id: "c-1", status: "SCORING", actor: HR }))
      .rejects.toMatchObject({ code: "WEIGHTS_NOT_100", message: expect.stringMatching(/Kofi \(70%\)/), details: { people: [{ name: "Kofi" }] } });
    expect(client.asked(/UPDATE appraisal_cycle/)).toHaveLength(0);
  });

  it("is refused when one KPI has no weight beside others that make 100", async () => {
    await expect(review.setCycleStatus(start([t("e-1", "Ama", 100), t("e-1", "Ama", null)]), { id: "c-1", status: "SCORING", actor: HR }))
      .rejects.toMatchObject({ code: "WEIGHTS_NOT_100", message: expect.stringContaining("a KPI has no weight") });
  });

  it("goes ahead on 100, on three of 33.33, and when no KPI is weighted", async () => {
    for (const w of [[60, 40], [33.33, 33.33, 33.33], [null, null]]) {
      const client = start(w.map((x) => t("e-1", "Ama", x)));
      await expect(review.setCycleStatus(client, { id: "c-1", status: "SCORING", actor: HR })).resolves.toMatchObject({ status: "SCORING" });
    }
  });
});

describe("a disputed review", () => {
  const disputed = (over = {}) => REVIEW({ status: "DISPUTED", cycle_status: "RELEASED", overall_score: "3", band: "Meets", employee_comment: "I was on site", ...over });

  it("is answered once, finalised, and the employee is told", async () => {
    const client = clientFor(disputed(), [LINE({ rating: "3" })]);
    await review.answerDispute(client, { id: "r-1", answer: " You were on site on both days. ", actor: HR });
    const [write] = client.asked(/status = 'FINALISED'/);
    expect(write.params[1]).toBe("You were on site on both days.");
    expect(write.params[3]).toBe("3"); // the score stands when no rating moves
    expect(notify.tellAnswered).toHaveBeenCalledTimes(1);
  });

  it("can correct a rating, and the overall score follows", async () => {
    const client = clientFor(disputed(), [LINE({ rating: "3", weight: 50 }), LINE({ appraisal_id: "a-2", rating: "3", weight: 50 })]);
    await review.answerDispute(client, { id: "r-1", answer: "You are right.", ratings: [{ appraisal_id: "a-1", rating: 5 }], actor: HR });
    expect(client.asked(/status = 'FINALISED'/)[0].params[3]).toBeCloseTo(4);
    expect(audit.mock.calls.at(-1)[1].after.ratings_changed).toEqual([{ appraisal_id: "a-1", metric: "Punctuality", from: "3", to: 5 }]);
  });

  it("needs words, and a review that is disputed", async () => {
    await expect(review.answerDispute(clientFor(disputed(), []), { id: "r-1", answer: " ", actor: HR })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(review.answerDispute(clientFor(disputed({ status: "FINALISED" }), []), { id: "r-1", answer: "Again", actor: HR })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("shows the employee the answer once released, and never before", () => {
    const row = { ...disputed(), status: "FINALISED", dispute_answer: "You are right." };
    expect(round.shapeMine(row, []).dispute_answer).toBe("You are right.");
    expect(round.shapeMine({ ...row, cycle_status: "SCORING" }, [])).not.toHaveProperty("dispute_answer");
  });
});

describe("deciding about yourself", () => {
  const ME = { user_id: "user-hr", employee_id: "e-1" };
  const own = () => clientFor(REVIEW(), [LINE()]);

  it("is refused while a colleague holds the right", async () => {
    await expect(review.submitReview(own(), { id: "r-1", actor: ME })).rejects.toMatchObject({ code: "OWN_RECORD" });
    await expect(review.rateLine(own(), { reviewId: "r-1", appraisalId: "a-1", rating: 4, actor: ME })).rejects.toMatchObject({ code: "OWN_RECORD" });
    await expect(review.saveComment(own(), { id: "r-1", managerComment: "Great", actor: ME })).rejects.toMatchObject({ code: "OWN_RECORD" });
  });

  it("goes through when nobody else can, and the audit line says so", async () => {
    notifRepo.recipientsWithPermission.mockResolvedValue(["user-hr"]);
    await review.submitReview(own(), { id: "r-1", actor: ME });
    expect(audit.mock.calls.at(-1)[1].after).toMatchObject({ own_record: true });
  });
});

describe("the figure behind a KPI scored from its target", () => {
  const attainment = LINE({ auto_source: "kpi_attainment", target_value: 200, target_unit: "count", ai_rating: null });

  it("scores as it is typed, and typing nothing is no score", async () => {
    const typed = clientFor(REVIEW(), [attainment]);
    await review.setActual(typed, { reviewId: "r-1", appraisalId: "a-1", actual: 100, actor: HR });
    expect(typed.asked(/SET actual_value/)[0].params.slice(2, 4)).toEqual([100, 2.5]);
    const cleared = clientFor(REVIEW(), [attainment]);
    await review.setActual(cleared, { reviewId: "r-1", appraisalId: "a-1", actual: null, actor: HR });
    expect(cleared.asked(/SET actual_value/)[0].params.slice(2, 4)).toEqual([null, null]);
  });
});

describe("taking somebody out of a round", () => {
  it("removes their review, KPIs and targets before release", async () => {
    const client = clientFor(REVIEW(), [LINE()]);
    await expect(review.removeFromRound(client, { id: "r-1", actor: HR })).resolves.toMatchObject({ removed: true });
    expect(client.asked(/DELETE FROM (appraisal|kpi_target|appraisal_review) /)).toHaveLength(3);
  });
  it("is refused after release, and when a reward has been paid", async () => {
    await expect(review.removeFromRound(clientFor(REVIEW({ cycle_status: "RELEASED" }), []), { id: "r-1", actor: HR })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    const paid = clientFor(REVIEW(), [LINE()], [[/FROM employee_earning WHERE source_ref = ANY/, { rows: [{ one: 1 }] }]]);
    await expect(review.removeFromRound(paid, { id: "r-1", actor: HR })).rejects.toMatchObject({ code: "REWARD_LOCKED" });
    expect(paid.asked(/DELETE/)).toHaveLength(0);
  });
});

describe("a reward", () => {
  const rated = { appraisal_id: "a-1", employee_id: "e-1", period_code: "H1-2026-REVIEW", appraisal_cycle_id: "c-1" };
  const clientWith = (person) => fake([
    [/SELECT \* FROM "?appraisal"?/, { rows: [rated] }],
    [/FROM employee WHERE/, { rows: [person] }],
    [/generate_series/, { rows: [{ code: "2027-01" }] }],
    [/SELECT name FROM appraisal_cycle/, { rows: [{ name: "First Half Review 2026" }] }],
    [/INSERT INTO employee_earning/, (_s, p) => ({ rows: [{ period_code: p[2], label: p[4], amount: p[5], status: "PENDING" }] })],
  ]);

  it("is filed under the month payroll will pay, never the round's code", async () => {
    const out = await service.recommendReward(clientWith({ entity_id: "ent-1", left_month: null }), { id: "a-1", amount: 50000, actor: HR });
    expect(out).toMatchObject({ period_code: "2027-01", pay_month: "2027-01" });
  });

  it("prints the round's name on the payslip when no label is given, and the label when one is", async () => {
    const who = { entity_id: "ent-1", left_month: null };
    const blank = await service.recommendReward(clientWith(who), { id: "a-1", amount: 50000, actor: HR });
    expect(blank.label).toBe("Appraisal reward · First Half Review 2026");
    const own = await service.recommendReward(clientWith(who), { id: "a-1", amount: 50000, label: "Safety prize", actor: HR });
    expect(own.label).toBe("Safety prize");
  });

  it("is refused for somebody no payroll will pay", async () => {
    await expect(service.recommendReward(clientWith({ entity_id: null }), { id: "a-1", amount: 1, actor: HR })).rejects.toMatchObject({ code: "NO_COMPANY" });
    await expect(service.recommendReward(clientWith({ entity_id: "ent-1", left_month: "2026-12", left_on: "12/12/2026" }), { id: "a-1", amount: 1, actor: HR }))
      .rejects.toMatchObject({ code: "NO_PAYROLL_LEFT", message: expect.stringContaining("12/12/2026") });
  });

  it("cannot be given to oneself", async () => {
    await expect(service.recommendReward(clientWith({ entity_id: "ent-1" }), { id: "a-1", amount: 1, actor: { user_id: "user-hr", employee_id: "e-1" } }))
      .rejects.toMatchObject({ code: "OWN_RECORD" });
  });

  it("carries its own reference onto the payslip, which is what marks it paid", async () => {
    const built = buildInputs({
      emp: { base_salary: 200000, hired_on: "2020-01-01", cnps_number: "1" }, periodCode: "2027-01",
      earnings: [{ earning_id: "ee-1", label: "Appraisal reward", kind: "BONUS", amount: 50000 }],
    });
    const slip = computePayslip({}, built.opts);
    expect(slip.cash_lines.find((l) => l.kind === "BONUS").ref).toBe("employee_earning:ee-1");
    const client = fake([[/UPDATE employee_earning/, { rows: [{ employee_earning_id: "ee-1" }] }]]);
    expect(await earnings.markAppliedForRun(client, { runId: "run-1", periodCode: "2027-01" })).toBe(1);
    expect(client.calls[0].sql).toMatch(/payroll_run_item[\s\S]*'cash_lines'[\s\S]*'employee_earning:' \|\| e\.employee_earning_id/);
  });

  it("can be withdrawn until it is paid", async () => {
    const waiting = fake([[/SELECT \* FROM/, { rows: [rated] }], [/DELETE FROM employee_earning/, { rows: [{ amount: 1 }] }]]);
    await expect(service.withdrawReward(waiting, { id: "a-1", actor: HR })).resolves.toMatchObject({ withdrawn: true });
    const paid = fake([[/SELECT \* FROM/, { rows: [rated] }], [/DELETE FROM employee_earning/, { rows: [] }], [/SELECT source_ref/, { rows: [{ source_ref: "appraisal:a-1", status: "APPLIED" }] }]]);
    await expect(service.withdrawReward(paid, { id: "a-1", actor: HR })).rejects.toMatchObject({ code: "REWARD_LOCKED" });
  });
});

describe("a succession plan", () => {
  const plan = { succession_plan_id: "s-1", role_title: "Ops", incumbent_id: "e-1", successor_id: "e-2" };
  const client = () => fake([
    [/SELECT \* FROM "?succession_plan"?/, { rows: [plan] }],
    [/INSERT INTO soft_delete/, { rows: [] }],
    [/DELETE FROM succession_plan/, { rows: [plan] }],
  ]);
  it("refuses the person already in the role, on create and on edit", async () => {
    await expect(succession.create(client(), { data: { role_title: "Ops", incumbent_id: "e-1", successor_id: "e-1" } })).rejects.toMatchObject({ code: "SAME_PERSON" });
    await expect(succession.update(client(), { id: "s-1", patch: { successor_id: "e-1" } })).rejects.toMatchObject({ code: "SAME_PERSON" });
  });
  it("is really gone once removed", async () => {
    const c = client();
    await succession.archive(c, { id: "s-1" });
    expect(c.asked(/DELETE FROM succession_plan/)).toHaveLength(1);
  });
});
