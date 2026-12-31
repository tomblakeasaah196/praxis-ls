"use strict";

/**
 * Two assistant reads (list_purchase_requests, list_vacancies) handed the
 * caller object to a list whose third argument is `scopeIds`, and failed every
 * time with "malformed array literal" (Help Center audit, 09/12/2026). They now
 * get the scope the screen gets: never wider.
 */

const mockClosure = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({ getUserScopeClosure: (...a) => mockClosure(...a) }));

const { scopeIdsFor, scopedList, callerId } = require("../../src/services/ai/caller-scope");

beforeEach(() => mockClosure.mockReset());

test("a person with scope rows is confined to their closure, as on the screen", async () => {
  mockClosure.mockResolvedValue(["s-douala", "s-kribi"]);
  const list = jest.fn().mockResolvedValue([]);
  await scopedList(list)("client", { status: "DRAFT" }, { user_id: "u1", role_ids: ["r"], is_ceo: false });
  expect(list).toHaveBeenCalledWith("client", { status: "DRAFT" }, ["s-douala", "s-kribi"]);
});

test("no scope rows means unrestricted (null), exactly as rbac.js decides", async () => {
  mockClosure.mockResolvedValue([]);
  expect(await scopeIdsFor("client", { user_id: "u1" })).toBeNull();
});

test("the CEO is unrestricted without a lookup", async () => {
  expect(await scopeIdsFor("client", { user_id: "u1", is_ceo: true })).toBeNull();
  expect(mockClosure).not.toHaveBeenCalled();
});

test("a scope that cannot be checked refuses rather than widening", async () => {
  mockClosure.mockRejectedValue(new Error("This person's organisational scope could not be checked, so nothing was shown."));
  const list = jest.fn();
  await expect(scopedList(list)("client", {}, { user_id: "u1" })).rejects.toThrow(/could not be checked/);
  expect(list).not.toHaveBeenCalled();
});

test("whose things are read is who asks, never the person a question names", async () => {
  const me = "11111111-1111-4111-8111-111111111111";
  const theirs = "99999999-9999-4999-8999-999999999999";
  expect(callerId({ user_id: me, role_ids: [] })).toBe(me);
  expect(callerId(null)).toBeNull();
  const run = require("../../src/services/ai/action-registrar").buildExecutorMap();
  for (const key of ["list_saved_reports", "dashboard_tiles"]) {
    const client = { query: jest.fn(async () => ({ rows: [] })) };
    await run[key]({ client, user: { user_id: me, role_ids: [] }, payload: { user_id: theirs, owner_user_id: theirs } });
    const asked = JSON.stringify(client.query.mock.calls);
    expect(asked).toContain(me);
    expect(asked).not.toContain(theirs);
  }
});

test("both manifests use it, so neither can drift back to the bare list", () => {
  const pr = require("../../src/modules/procurement/purchase_request/purchase_request.ai");
  const vac = require("../../src/modules/hr/vacancy/vacancy.ai");
  const svcPr = require("../../src/modules/procurement/purchase_request/purchase_request.service");
  const svcVac = require("../../src/modules/hr/vacancy/vacancy.service");
  const find = (m, k) => m.reads.find((a) => a.key === k);
  expect(find(pr, "list_purchase_requests").service).not.toBe(svcPr.list);
  expect(find(vac, "list_vacancies").service).not.toBe(svcVac.list);
});
