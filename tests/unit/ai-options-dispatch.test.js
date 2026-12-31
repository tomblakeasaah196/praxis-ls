"use strict";
/**
 * The assistant's form-options endpoint dispatches to `registry[ref]`, where
 * `ref` is the request's query string. On a plain object an INHERITED name —
 * `constructor`, `toString`, `__defineGetter__` — resolves to a function too,
 * so the guard is that `ref` is an own key of the executor map, checked before
 * anything is called. The catalogue lookup in front of it is not relied on:
 * here it is made to answer "yes" for every key, as a bad catalogue row would.
 */
const mockRead = jest.fn(async () => [{ id: "a1", name: "Acme" }]);

jest.mock("../../src/services/ai/orchestrator.service", () => ({}));
jest.mock("../../src/services/ai/action-registrar", () => ({
  buildExecutorMap: () => ({ list_clients: (...args) => mockRead(...args) }),
}));
jest.mock("../../src/services/ai/action-fields", () => ({
  rowsToOptions: (rows) => rows.map((r) => ({ value: r.id, label: r.name })),
}));

const service = require("../../src/modules/ai/assistant/assistant.service");

// Every key "is in the catalogue" — the guard under test must hold on its own.
const client = { query: async () => ({ rows: [{ "?column?": 1 }] }) };
const user = { user_id: "u1" };

beforeEach(() => mockRead.mockClear());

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
  mockRead.mockImplementation(async () => [{ id: "a1", name: "Acme" }]);
});

test("a registered read still runs and maps to options", async () => {
  const out = await service.options(client, { user, ref: "list_clients", limit: 10 });
  expect(out).toEqual([{ value: "a1", label: "Acme" }]);
  expect(mockRead).toHaveBeenCalledTimes(1);
});
