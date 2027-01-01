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
const { returnsOf, versionsRejected, sentBack, approvedBy, sinceRefused } = require("../../src/modules/costing/costing/costing.rules");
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

describe("what its author corrected since (CST-39)", () => {
  const line = (label, unit_cost, more = {}) => ({ dictionary_item_id: null, label, qty: 1, unit_cost, is_disbursement: false, client_heading: null, ...more });
  const was = (lines, more = {}) => ({ lines, currency: "XAF", exchange_rate_to_xaf: "1.00000000", remarks: null, total_ttc: "1000.00", ...more });
  const nothing = { added: [], changed: [], removed: [], has_changes: false };

  test("nothing, however Postgres wrote its figures, and with a charge that stands twice", () => {
    const sheet = [line("Haulage", 500), line("Haulage", 500)];
    const again = sheet.map((l, i) => ({ ...l, costing_line_id: `l-${i}`, qty: "1.0000", unit_cost: "500.00", upstream_vat_amount: null }));
    expect(sinceRefused(was(sheet), was(again, { exchange_rate_to_xaf: 1, remarks: "", total_ttc: 1000 }), 0))
      .toMatchObject({ ...nothing, unchanged_count: 2, total: { from: 1000, to: 1000 }, was_currency: null, rate: null, remarks: false });
  });

  test("never nothing when something moved that no amount shows", () => {
    const before = was([line("Haulage", 1000)]);
    const only = (more) => sinceRefused(before, was([line("Haulage", 1000, more)]), 0);
    // The same money said another way, the supplier's VAT, whose cost it is, and the family the client reads it in.
    for (const [more, figure] of [[{ qty: 2, unit_cost: 500 }, "qty"], [{ upstream_vat_amount: 193 }, "supplier_vat"], [{ is_disbursement: true }, "is_disbursement"], [{ client_heading: "Port" }, "family"]]) {
      const since = only(more);
      expect(since).toMatchObject({ has_changes: true, unchanged_count: 0, changed: [{ label: "Haulage", delta: 0 }] });
      expect(since.changed[0].was[figure]).not.toBe(since.changed[0].is[figure]);
    }
    const item = { dictionary_item_id: "di-1" };
    const renamed = sinceRefused(was([line("Haulage", 1000, item)]), was([line("Haulage to the quay", 1000, item)]), 0);
    expect(renamed.changed).toMatchObject([{ label: "Haulage to the quay", was: { label: "Haulage" } }]);
  });

  test("the rate and the remarks are changes, and two currencies are not subtracted", () => {
    const euros = was([line("Freight", 10)], { currency: "EUR", exchange_rate_to_xaf: 655.957, total_ttc: 10 });
    expect(sinceRefused(euros, { ...euros, exchange_rate_to_xaf: 660, remarks: "By sea" }, 2))
      .toMatchObject({ has_changes: true, rate: { from: 655.957, to: 660 }, remarks: true, changed: [], unchanged_count: 1 });
    expect(sinceRefused(euros, was([line("Freight", 6560)], { total_ttc: 6560 }), 0))
      .toMatchObject({ ...nothing, has_changes: true, currency: "XAF", was_currency: "EUR", rate: null, unchanged_count: 0, total: { from: 10, to: 6560 } });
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
