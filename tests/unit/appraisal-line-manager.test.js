"use strict";
/**
 * A line manager rates their own team and nobody else's, with no right on
 * Appraisals (PAY-61; owner decision 23/12/2026).
 */

const mockGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getGrants: (...a) => mockGrants(...a),
  getUserScopeClosure: async () => [],
}));
const mockNotifyMany = jest.fn(async (_c, users) => users.length);
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: (...a) => mockNotifyMany(...a) }));

const reviewer = require("../../src/modules/hr/appraisal/appraisal.reviewer");
const notify = require("../../src/modules/hr/appraisal/appraisal-notify");
const routes = require("../../src/modules/hr/appraisal/appraisal.routes");

/** One review, of somebody who reports to `boss`. */
const db = { query: jest.fn(async (_sql, [reviewId, employeeId]) => ({ rows: reviewId === "rv1" && employeeId === "boss" ? [{ one: 1 }] : [] })) };
const pass = async (action, { employee_id, grants = [], reviewId = "rv1", is_ceo = false } = {}) => {
  mockGrants.mockResolvedValue([Object.fromEntries(grants.map((g) => [g, true]))]);
  const req = { user: { user_id: "u1", employee_id, role_ids: ["r"], is_ceo }, params: { reviewId }, identityDb: (fn) => fn({}), tenantDb: (fn) => fn(db) };
  let ok = false;
  try {
    await reviewer.requireReviewer(action)(req, {}, () => { ok = true; });
  } catch (err) { return { code: err.code, message: err.message, status: err.status }; }
  return { ok, mayRate: req.mayRate };
};

describe("who may open and rate a review", () => {
  it("the person's line manager, without any right", async () => {
    expect(await pass("view", { employee_id: "boss" })).toEqual({ ok: true, mayRate: true });
    expect(await pass("edit", { employee_id: "boss" })).toEqual({ ok: true, mayRate: true });
  });

  it("not another manager, nor somebody with no employee page, and it says whom to ask", async () => {
    for (const who of [{ employee_id: "other" }, { employee_id: "boss", reviewId: "rv2" }, { employee_id: null }]) {
      expect(await pass("edit", who)).toMatchObject({ code: "NOT_YOUR_TEAM", status: 403, message: expect.stringMatching(/report to you/) });
      expect(await pass("view", who)).toMatchObject({ code: "NOT_YOUR_TEAM" });
    }
  });

  it("HR rates anybody; whoever only sees Appraisals reads without typing", async () => {
    expect(await pass("edit", { employee_id: "hr", grants: ["can_read", "can_update"] })).toEqual({ ok: true, mayRate: true });
    expect(await pass("view", { employee_id: "hr", grants: ["can_read", "can_update"] })).toEqual({ ok: true, mayRate: true });
    expect(await pass("view", { employee_id: "other", grants: ["can_read"] })).toEqual({ ok: true, mayRate: false });
    expect(await pass("edit", { employee_id: "other", grants: ["can_read"] })).toMatchObject({ code: "NOT_YOUR_TEAM" });
    expect(await pass("view", { employee_id: null, is_ceo: true })).toEqual({ ok: true, mayRate: true });
  });
});

describe("what a manager may do", () => {
  const handlers = (method, path) => routes.router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack.map((h) => h.name);

  it("reads, rates, comments, drafts, submits and answers", () => {
    for (const [m, p] of [["get", "/reviews/:reviewId"], ["post", "/reviews/:reviewId/submit"], ["put", "/reviews/:reviewId/comment"],
      ["post", "/reviews/:reviewId/lines/:appraisalId/actual"], ["post", "/reviews/:reviewId/lines/:appraisalId/rate"],
      ["post", "/reviews/:reviewId/answer"], ["post", "/reviews/:reviewId/narrate"]]) expect(handlers(m, p)).toContain("reviewerCheck");
  });

  it("leaves the rounds, the targets, sending back and taking out to HR", () => {
    for (const [m, p] of [["post", "/cycles/:cycleId/status"], ["post", "/cycles/:cycleId/score"], ["post", "/cycles/:cycleId/targets"],
      ["post", "/reviews/:reviewId/send-back"], ["delete", "/reviews/:reviewId"], ["get", "/reviews"]]) expect(handlers(m, p)).not.toContain("reviewerCheck");
  });

  it("the team's address is read before a review's own", () => {
    const paths = routes.router.stack.filter((l) => l.route && l.route.methods.get).map((l) => l.route.path);
    expect(paths.indexOf("/reviews/team")).toBeLessThan(paths.indexOf("/reviews/:reviewId"));
  });

  it("sees nobody without an employee page", async () => {
    expect(await reviewer.teamReviews(db, null)).toEqual([]);
  });
});

describe("when scoring starts", () => {
  it("each manager is told once, with how many are waiting, and not the person who pressed", async () => {
    const client = { query: jest.fn(async (sql, [ids]) => (/app_user/.test(sql)
      ? { rows: [{ user_id: `user-${ids[0]}` }] }
      : { rows: [{ employee_id: "boss", n: 3 }, { employee_id: "hr", n: 1 }] })) };
    const told = await notify.tellScoring(client, { cycle: { appraisal_cycle_id: "c1", name: "First Half 2027" }, actor: { user_id: "user-hr" } });
    expect(told).toBe(1);
    expect(mockNotifyMany).toHaveBeenCalledTimes(1);
    const [, users, n] = mockNotifyMany.mock.calls[0];
    expect(users).toEqual(["user-boss"]);
    expect(n).toMatchObject({ title: "Rate your team", body: "3 people in your team are waiting for your ratings for First Half 2027.", about: { variant: "manager", count: 3 } });
  });
});

describe("when somebody answers their review", () => {
  it("whoever reads Appraisals opens the review from the alert, and a manager with no right there opens My HR", async () => {
    const notifications = require("../../src/modules/notification/notification.repo");
    jest.spyOn(notifications, "recipientsWithPermission").mockResolvedValue(["user-hr", "user-hr2"]);
    jest.spyOn(notifications, "roleCodeRecipients").mockResolvedValue(["user-ceo"]);
    const told = () => mockNotifyMany.mock.calls.map(([, users, n]) => [users, n.url]);
    mockNotifyMany.mockClear();
    const client = { query: jest.fn(async () => ({ rows: [{ user_id: "user-own" }] })) };
    const review = { appraisal_review_id: "rv1", employee_id: "own", employee_name: "Test Person", cycle_name: "First Half 2027", submitted_by: "user-boss" };
    expect(await notify.tellResponded(client, { review, agree: false, comment: "The dates are wrong", actor: { user_id: "user-own" } })).toBe(3);
    expect(told()).toEqual([
      [["user-hr", "user-hr2"], "/hr/appraisals/rv1"],
      [["user-boss"], "/workspace/my-hr?tab=reviews"],
    ]);
    // Somebody who reads Appraisals without approving there, and submitted it: My HR lists only
    // the people who report to them, so the alert opens the review itself (lead, 01/01/2027).
    const grants = { approve: ["user-hr"], view: ["user-hr", "user-officer"] };
    jest.spyOn(notifications, "recipientsWithPermission").mockImplementation(async (_c, _module, action) => grants[action]);
    mockNotifyMany.mockClear();
    await notify.tellResponded(client, { review: { ...review, submitted_by: "user-officer" }, agree: false, actor: { user_id: "user-own" } });
    expect(told()).toEqual([[["user-hr", "user-officer"], "/hr/appraisals/rv1"]]);
    // So does the person at the top, who holds no grant and opens every page.
    mockNotifyMany.mockClear();
    await notify.tellResponded(client, { review: { ...review, submitted_by: "user-ceo" }, agree: false, actor: { user_id: "user-own" } });
    expect(told()).toEqual([[["user-hr", "user-ceo"], "/hr/appraisals/rv1"]]);
    // Somebody of HR who also submitted it is told once.
    mockNotifyMany.mockClear();
    await notify.tellResponded(client, { review: { ...review, submitted_by: "user-hr" }, agree: true, actor: { user_id: "user-own" } });
    expect(mockNotifyMany).toHaveBeenCalledTimes(1);
  });
});

describe("the reward of a rating, on the review", () => {
  const controller = require("../../src/modules/hr/appraisal/appraisal.controller");
  const review = require("../../src/modules/hr/appraisal/appraisal.review");
  const read = async (grants) => {
    jest.spyOn(review, "getReview").mockResolvedValue({ appraisal_review_id: "rv1", lines: [{ appraisal_id: "a1", rating: 4 }] });
    mockGrants.mockResolvedValue([Object.fromEntries(grants.map((g) => [g, true]))]);
    const earnings = { query: async () => ({ rows: [{ source_ref: "appraisal:a1", amount: "50000.00", status: "PENDING", period_code: "2027-01", label: null }] }) };
    const req = { user: { user_id: "u1", role_ids: ["r"] }, params: { reviewId: "rv1" }, mayRate: true, identityDb: (fn) => fn({}), tenantDb: (fn) => fn(earnings) };
    let body = null;
    await controller.getReview(req, { json: (b) => { body = b; } }, (err) => { throw err; });
    return body.data.lines[0];
  };

  it("is read by whoever reads the Ratings list", async () => {
    expect(await read(["can_read"])).toMatchObject({ reward_amount: 50000, reward_status: "PENDING", reward_month: "2027-01" });
  });

  it("is not told to a line manager who only rates", async () => {
    expect(await read([])).toEqual({ appraisal_id: "a1", rating: 4 });
  });
});
