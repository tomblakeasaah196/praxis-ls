"use strict";
/**
 * What stands in the way of turning the company wall on (ACC-09), and that the
 * console's switch asks before it writes anything. The whole journey against a
 * real database is tests/integration/company-wall-switch.test.js.
 */
const mockDb = { companies: [], people: [], departments: [], on: false, bound: true, pooled: false };
const mockCli = {
  connect: async () => {}, end: async () => {},
  query: async (sql) => {
    if (/company_wall_on/.test(sql)) return { rows: [{ on: mockDb.on }] };
    if (/RECURSIVE down/.test(sql)) return { rows: mockDb.departments };
    if (/FROM live\.corporate_entity/.test(sql)) return { rows: mockDb.companies };
    return { rows: mockDb.people };
  },
};
jest.mock("../../src/services/platform/migrator", () => ({ client: () => mockCli, tenantDbName: (s) => `tenant_${s}` }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  get POOLED() { return mockDb.pooled; },
  resolveBySlug: async (slug) => (slug === "gone" ? null : { slug }),
  withTenantConnection: async (meta, env, fn) => fn({ query: async () => ({ rows: [{ bound: mockDb.bound }] }) }),
}));
jest.mock("../../src/services/tenant/company-wall.service", () => ({
  FEATURE_KEY: "company_wall", installed: async () => true, tables: async () => [{ awake: mockDb.on }],
}));

const { preview, assertMayTurnOn } = require("../../src/services/platform/company-wall-switch.service");

const person = (name, entity_id, more = {}) => ({ name, entity_id, has_record: !!entity_id, signs_in: true, ceo: false, ...more });
beforeEach(() => Object.assign(mockDb, {
  companies: [{ entity_id: "n", name: "North" }, { entity_id: "s", name: "South" }],
  people: [person("Ann", "n"), person("Cleo", "s", { ceo: true })],
  departments: [], on: false, bound: true, pooled: false,
}));
const codes = async () => (await preview("t")).problems.map((p) => p.code);

it("lets it be turned on when everybody has a company and a CEO can look across", async () => {
  expect(await codes()).toEqual([]);
  await expect(assertMayTurnOn("t")).resolves.toBeUndefined();
});

it.each([
  ["somebody has no company", "NO_COMPANY", () => mockDb.people.push(person("Zoe", null))],
  ["nobody who signs in is a CEO", "NO_CEO", () => { mockDb.people[1].signs_in = false; }],
  ["there is one company", "ONE_COMPANY", () => mockDb.companies.pop()],
  ["connections are shared by a transaction pooler", "POOLER", () => { mockDb.pooled = true; }],
  ["no rule binds the app's login", "LOGIN", () => { mockDb.bound = false; }],
])("refuses while %s", async (_why, code, spoil) => {
  spoil();
  expect(await codes()).toEqual([code]);
  await expect(assertMayTurnOn("t")).rejects.toMatchObject({ code: "COMPANY_WALL_NOT_READY", status: 409 });
});

it("does not count a CEO with no staff record as missing a company", async () => {
  mockDb.people.push(person("Max", null, { ceo: true }));
  expect(await preview("t")).toMatchObject({ problems: [], no_company: [], ceos: ["Cleo", "Max"] });
});

it("names the departments with no company, and does not refuse for them", async () => {
  mockDb.departments = [{ name: "Operations", companies: ["South"] }];
  expect(await preview("t")).toMatchObject({ problems: [], departments: [{ name: "Operations", companies: ["South"] }] });
});

it("names a few people and counts the rest", async () => {
  for (let i = 1; i <= 7; i++) mockDb.people.push(person(`P${i}`, null));
  const [problem] = (await preview("t")).problems;
  expect(problem.message).toContain("7 active people belong to no company: P1, P2, P3, P4, P5 and 2 more.");
});

it("never refuses to finish a wall that is already on", async () => {
  mockDb.on = true;
  mockDb.people.push(person("Zoe", null));
  await expect(assertMayTurnOn("t")).resolves.toBeUndefined();
});

it("says so when the organisation is unknown", async () => {
  await expect(preview("gone")).rejects.toMatchObject({ status: 404 });
});
