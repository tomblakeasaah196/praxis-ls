"use strict";
/**
 * The choices on a card the assistant prepares: `GET /ai/options?ref=<a list>`.
 *
 *   - `ref` names one of the manifests' own reads, and nothing else;
 *   - the choices are for whoever may open that list, and, cut to a picker's
 *     fields, for everybody where every form chooses from it (pick-list.js).
 *     The right to use Praxis AI was taken for the right to the list until
 *     31/12/2026;
 *   - a list of one record is told which one, from the card and nowhere else;
 *   - Load More reaches every row.
 */
const mockRead = jest.fn();
/** A read as the registrar hands it over: what it cannot do without, and all it takes when it says so. */
const mockList = (needs = [], takes = null) => Object.assign((...args) => mockRead(...args), { needs, takes });
let mockGrants;
let mockOff;

jest.mock("../../src/services/ai/orchestrator.service", () => ({}));
jest.mock("../../src/services/ai/action-registrar", () => ({
  buildExecutorMap: () => ({
    list_clients: mockList(),
    list_currencies: mockList(),
    list_users: mockList(),
    list_workflows: mockList(),
    list_applicants: mockList(["vacancy_id"], ["vacancy_id", "status"]),
  }),
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: async (_client, { module }) => mockGrants[module] || [] }));
jest.mock("../../src/shared/http/feature-modules", () => ({ offModuleKeys: async () => mockOff }));
jest.mock("../../src/shared/notifications/mail/language", () => ({ appLanguage: async () => "en" }));

const service = require("../../src/modules/ai/assistant/assistant.service");

const MODULE = new Map([["list_applicants", "MOD-11"], ["list_currencies", "MOD-08"], ["list_users", "MOD-67"], ["list_workflows", "MOD-67"]]);
// Every key "is in the catalogue": the guard on `ref` must hold on its own.
const client = { query: async (_sql, [ref]) => ({ rows: [{ action_key: ref, is_write: false, required_permission: `${MODULE.get(ref) || "MOD-03"}:view` }] }) };
const user = { user_id: "u1", role_ids: ["r1"] };
const asked = () => mockRead.mock.calls.map(([{ payload }]) => payload);

beforeEach(() => {
  mockRead.mockReset().mockImplementation(async () => [{ id: "a1", name: "Acme" }]);
  mockGrants = { "MOD-03": [{ can_read: true }], "MOD-11": [{ can_read: true }] };
  mockOff = [];
});

test.each(["constructor", "toString", "hasOwnProperty", "__defineGetter__", "__proto__"])(
  "an inherited name (%s) is refused, and nothing is called",
  async (ref) => {
    await expect(service.options(client, { user, ref })).rejects.toThrow(/no executor/);
    expect(mockRead).not.toHaveBeenCalled();
  },
);

/** `n` clients, given as a list that pages gives them, or whole whatever is asked. */
const clients = (n, { pages }) => async ({ payload: { limit = 50, offset = 0 } }) => {
  const all = Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Client ${i + 1}` }));
  return pages ? all.slice(offset, offset + Math.min(limit, 200)) : all;
};

/** What the field reads: fifty and the next, then fifty further on each time (client/src/lib/use-more-pages.ts). */
async function pressLoadMore() {
  const shown = [];
  for (let offset = 0; ; offset += 50) {
    const page = await service.options(client, { user, ref: "list_clients", limit: 51, offset });
    shown.push(...page.slice(0, 50).map((o) => o.value));
    if (page.length <= 50) return shown;
  }
}

test.each([
  ["a list that pages", { pages: true }],
  ["a list that is given whole", { pages: false }],
])("Load More reaches every row once: %s", async (_what, how) => {
  // On each side of a page, and of the 200 rows one read gives.
  for (const n of [0, 1, 50, 51, 100, 101, 200, 201, 251, 430]) {
    mockRead.mockImplementation(clients(n, how));
    expect(await pressLoadMore()).toEqual(Array.from({ length: n }, (_, i) => `c${i + 1}`));
  }
});

test("a registered read still runs and maps to options", async () => {
  const out = await service.options(client, { user, ref: "list_clients", limit: 10 });
  expect(out).toEqual([{ value: "a1", label: "Acme" }]);
  expect(mockRead).toHaveBeenCalledTimes(1);
});

describe("who may choose", () => {
  it("whoever may open the list, and nobody else: the assistant is not a right to every list", async () => {
    mockGrants["MOD-03"] = [{ can_read: false, can_create: true }];
    await expect(service.options(client, { user, ref: "list_clients" })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
    delete mockGrants["MOD-03"];
    await expect(service.options(client, { user, ref: "list_clients" })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
    expect(mockRead).not.toHaveBeenCalled();
    await expect(service.options(client, { user: { ...user, is_ceo: true }, ref: "list_clients" })).resolves.toHaveLength(1);
  });

  it("everybody, where every form chooses from it, with a picker's fields and no others", async () => {
    mockRead.mockImplementation(async () => [{ code: "XAF", name: "CFA Franc BEAC", is_active: true, used_by: 41 }, { code: "EUR", name: "Euro", is_active: true, used_by: 3 }]);
    expect(await service.options(client, { user, ref: "list_currencies" })).toEqual([
      { value: "XAF", label: "XAF (CFA Franc BEAC)" },
      { value: "EUR", label: "EUR (Euro)" },
    ]);
  });

  it("a colleague is picked by name, among those who still work here", async () => {
    mockRead.mockImplementation(async () => [{ user_id: "u2", email: "ama@example.com", full_name: "Ama Ngono", status: "ACTIVE" }, { user_id: "u3", email: "paul@example.com", full_name: null, status: "ACTIVE" }]);
    const chosenFrom = await service.options(client, { user, ref: "list_users", q: "a", of: { status: "LOCKED", role_id: "r9" } });
    expect(asked()).toEqual([{ limit: 100, q: "a", status: "ACTIVE" }]);
    expect(JSON.stringify(chosenFrom)).not.toMatch(/example\.com/);
    expect(chosenFrom[0]).toEqual({ value: "u2", label: "Ama Ngono" });
    // The other lists of the same module are its own people's.
    await expect(service.options(client, { user, ref: "list_workflows" })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
  });

  it("nobody, where the module is switched off for the company", async () => {
    mockOff = ["MOD-08", "MOD-03"];
    for (const ref of ["list_currencies", "list_clients"]) {
      await expect(service.options(client, { user, ref })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
      await expect(service.options(client, { user: { ...user, is_ceo: true }, ref })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
    }
    expect(mockRead).not.toHaveBeenCalled();
  });
});

describe("what the list is told", () => {
  it("the record it is of, from the card, and nothing else the address carries", async () => {
    await service.options(client, { user, ref: "list_applicants", limit: 51, of: { ref: "list_applicants", vacancy_id: "v1", status: "HIRED", limit: "51" } });
    expect(asked()).toEqual([{ limit: 51, vacancy_id: "v1" }]);
  });

  it("a record that is not one: said to the person, and not in the words the model is told", async () => {
    mockRead.mockImplementation(async () => { throw Object.assign(new Error("Nothing was read: this read needs vacancy_id. Read list_vacancies first."), { code: "WHICH_ONE", status: 422 }); });
    await expect(service.options(client, { user, ref: "list_applicants", of: { vacancy_id: "the driver" } })).rejects.toMatchObject({
      status: 404, message: "The record this list is about was not recognised. Check it, then try again.",
    });
    mockRead.mockImplementation(async () => { throw new Error("connection lost"); });
    await expect(service.options(client, { user, ref: "list_applicants", of: { vacancy_id: "v1" } })).rejects.toThrow("connection lost");
  });

  it("the word typed, only where the list searches: the field looks through the others itself", async () => {
    await service.options(client, { user, ref: "list_applicants", q: "ama", of: { vacancy_id: "v1" } });
    await service.options(client, { user, ref: "list_clients", q: "ama" });
    expect(asked()).toEqual([{ limit: 100, vacancy_id: "v1" }, { limit: 100, q: "ama" }]);
  });
});
