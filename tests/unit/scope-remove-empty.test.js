"use strict";
/** A department is removed only when nothing hangs from it (PEO-23). */

jest.mock("../../src/shared/cache/identity-cache", () => ({ invalidateGrants: jest.fn(), bumpScopeVersion: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));

const repo = require("../../src/modules/security/scope/scope.repo");
const service = require("../../src/modules/security/scope/scope.service");

const EMPTY = { people: 0, under: 0, vacancies: 0, steps: 0, members: 0 };

function client(held) {
  const sql = [];
  return {
    sql,
    query: async (text) => {
      sql.push(String(text));
      if (/AS vacancies/.test(text)) return { rows: [{ ...EMPTY, ...held }] };
      return { rows: [], rowCount: 1 };
    },
  };
}
const removed = (c) => c.sql.some((s) => /DELETE FROM scope/.test(s));

beforeEach(() => jest.spyOn(repo, "findById").mockResolvedValue({ scope_id: "d1", name: "Made by mistake" }));
afterEach(() => jest.restoreAllMocks());

it("removes an empty department", async () => {
  const c = client({});
  await expect(service.archive(c, { id: "d1", actor: { user_id: "u1" } })).resolves.toMatchObject({ deleted: true });
  expect(removed(c)).toBe(true);
});

it("names what is still in it, and removes nothing", async () => {
  const c = client({ people: 1, under: 2, members: 3 });
  await expect(service.archive(c, { id: "d1", actor: {} })).rejects.toMatchObject({
    code: "DEPARTMENT_NOT_EMPTY", status: 409,
    message: "This department still has 1 person, 2 departments under it, 3 users given access through it. Move them first, then remove it.",
  });
  expect(removed(c)).toBe(false);
});
