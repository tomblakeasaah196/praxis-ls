"use strict";

/**
 * A rejected costing returns to its author (owner's costing session, 26/12/2026).
 *
 * A rejection says what to correct, so it must leave a costing somebody can
 * correct: back to Draft, the reason on top, every rejection kept in the Trail.
 * The whole round, on a real database, is
 * tests/integration/costing-sent-back.test.js; this pins the rules it rests on
 * and who holds the right to correct.
 */

jest.mock("../../src/middleware/rbac", () => {
  const actual = jest.requireActual("../../src/middleware/rbac");
  return { ...actual, requirePermission: (module, action) => Object.assign((_req, _res, next) => next(), { gate: `${module} ${action}` }) };
});
jest.mock("../../src/services/workflow/on-approved", () => ({ register: jest.fn(), registerReject: jest.fn() }));

const { transitionActions } = require("@praxis/shared");
const { returnsOf, versionsRejected, sentBack, approvedBy } = require("../../src/modules/costing/costing/costing.rules");
const { UNLOCK_DECISION } = require("../../src/modules/costing/costing/costing.events");
const validator = require("../../src/modules/costing/costing/costing.validator");
const router = require("../../src/modules/costing/costing/costing.routes");

const decision = (status, day, more = {}) => ({
  status, created_at: `2026-12-${day}T08:00:00Z`, acted_at: `2026-12-${day}T09:00:00Z`, acted_by_name: "Awa Diallo", note: null, decision_label: "Costing approval", ...more,
});
const no = (day, note) => decision("REJECTED", day, { note });

describe("what the approvers sent back", () => {
  test("every rejection stays, oldest first, whatever happened since", () => {
    const tasks = [no("12", "Last year's rate."), decision("CANCELLED", "13"), no("14", "Add the toll."), decision("APPROVED", "16")];
    expect(returnsOf(tasks)).toEqual([
      { at: "2026-12-12T09:00:00Z", by_name: "Awa Diallo", reason: "Last year's rate." },
      { at: "2026-12-14T09:00:00Z", by_name: "Awa Diallo", reason: "Add the toll." },
    ]);
    expect(sentBack({ status: "APPROVED_LOCKED" }, tasks)).toBeNull();
    expect(returnsOf([])).toEqual([]);
    // Who approved it is named beside them, never whoever reopened it since.
    const reopened = decision("APPROVED", "18", { decision_label: UNLOCK_DECISION, acted_by_name: "Paul Biwole" });
    expect(approvedBy([...tasks, reopened])).toBe("Awa Diallo");
    expect(approvedBy([no("12", "Last year's rate.")])).toBeNull();
  });

  test("the one to answer is the last decision taken, while the author holds the costing", () => {
    const tasks = [no("12", "Last year's rate."), no("14", "Add the toll.")];
    expect(sentBack({ status: "DRAFT" }, tasks)).toMatchObject({ reason: "Add the toll." });
    // Submitted again: nothing is asked of them any more.
    expect(sentBack({ status: "SUBMITTED_FOR_APPROVAL" }, tasks)).toBeNull();
    // Approved since, then reopened to be amended: it was not sent back.
    const reopened = [...tasks, decision("APPROVED", "16"), decision("APPROVED", "18", { decision_label: UNLOCK_DECISION })];
    expect(sentBack({ status: "DRAFT" }, reopened)).toBeNull();
    expect(sentBack({ status: "DRAFT" }, [])).toBeNull();
  });

  test("refusing to reopen an approved costing is not sending it back", () => {
    expect(returnsOf([decision("APPROVED", "16"), decision("REJECTED", "18", { decision_label: UNLOCK_DECISION, note: "Too late." })])).toEqual([]);
  });

  test("refusing the next version of an approved costing is not sending it back (15872)", () => {
    const version = no("18", "Wait for the shipping line.");
    const tasks = [no("12", "Last year's rate."), decision("APPROVED", "16"), { ...version, of_rejected_version: true }];
    expect(returnsOf(tasks).map((r) => r.reason)).toEqual(["Last year's rate."]);
    expect(versionsRejected(tasks)).toEqual([{ at: "2026-12-18T09:00:00Z", by_name: "Awa Diallo", reason: "Wait for the shipping line." }]);
    // Reopened after that, it is a draft nobody sent back.
    expect(sentBack({ status: "DRAFT" }, tasks)).toBeNull();
  });

  test("one refused before this rule is still to answer, even when nobody wrote why", () => {
    const old = { status: "REJECTED", updated_at: "2026-11-03T10:00:00Z" };
    expect(sentBack(old, [no("12", "Last year's rate.")])).toMatchObject({ reason: "Last year's rate." });
    expect(sentBack(old, [])).toEqual({ at: old.updated_at, by_name: null, reason: null });
  });
});

describe("who sends it back, and who corrects it", () => {
  const gateOn = (method, path) => (router.router || router).stack
    .find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack.map((s) => s.handle.gate).filter(Boolean);

  test("sending it back is the approver's; correcting it needs the right to edit costings", () => {
    expect(transitionActions.costingTransition).toMatchObject({ REJECT: "approve", SUBMIT_APPROVAL: "edit" });
    expect(gateOn("patch", "/:id")).toEqual(["MOD-46 edit"]);
  });
});

describe("what is accepted", () => {
  const read = (middleware, req) => new Promise((resolve, reject) => { middleware(req, {}, (err) => (err ? reject(err) : resolve(req))); });

  test("the reason travels with the rejection, and the list shows those sent back", async () => {
    const { body } = await read(validator.setStatus, { body: { to: "REJECT", reason: "  Add the toll. " } });
    expect(body).toMatchObject({ to: "REJECT", reason: "Add the toll." });
    const { query } = await read(validator.listQuery, { query: { status: "SENT_BACK" } });
    expect(query.status).toBe("SENT_BACK");
  });
});
