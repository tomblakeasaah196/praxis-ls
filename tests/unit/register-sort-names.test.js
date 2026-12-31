"use strict";

/**
 * A page offers only the orders its list takes, and the list hears the one it
 * was asked for (owner, 30/12/2026).
 *
 * A name the list does not know is refused (`INVALID_SORT`), so a page that
 * offers one breaks the day somebody picks it. And a query rule that does not
 * name `sort` drops it without a word: the menu says "Updated, Newest First"
 * over a list in its own order. Neither shows when a page is only opened.
 *
 * The lists and their names are tests/helpers/register-lists.js, which
 * integration/register-order.test.js runs one by one on a real database.
 */

let mockGrants = [];

jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: async () => null,
  getGrants: async () => mockGrants,
  getUserScopeClosure: async () => [],
  getUserCapabilities: async () => ({ capabilities: [], is_line_manager: false }),
}));

const fs = require("fs");
const path = require("path");
const LISTS = require("../helpers/register-lists");
const { KINDS } = require("../../src/shared/records/kinds");
const { byKey } = require("../helpers/mounted-routes");

const CLIENT = path.join(__dirname, "../../client/src");

/* ── what the pages offer ──────────────────────────────────────────────── */

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__scaffold_check__" ? [] : files(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const all = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
/** Comments show how a list is sorted; they sort nothing. */
const bare = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const SOURCES = files(path.join(CLIENT, "features")).concat(files(path.join(CLIENT, "lib")))
  .map((file) => ({ file: path.relative(CLIENT, file).split(path.sep).join("/"), text: bare(fs.readFileSync(file, "utf8")) }));

/** An address kept in a constant: `export const LOCATIONS_PATH = "/locations"`. */
const NAMED = Object.fromEntries(SOURCES.flatMap(({ text }) =>
  [...text.matchAll(/export const (\w+) = "(\/[a-z][\w/-]*)"/g)].map((m) => [m[1], m[2]])));

const pages = SOURCES
  .filter(({ file, text }) => /\buse(ListOrder|Register|PartyRegister)\b|\bopensBy\b/.test(text) && !["lib/list-order.ts", "lib/use-register.ts"].includes(file))
  .map(({ file, text }) => {
    const named = all(text, /\b(?:api\.)?([A-Z][A-Z_]+_PATH)\b/g).map((n) => NAMED[n]);
    const lists = [...new Set([...all(text, /["'`](\/[a-z][\w/-]*)/g), ...named])].filter((p) => LISTS[p]);
    // The order it opens in is an expression ("" or a name); a column or an entry of the menu names one.
    const opens = [...all(text, /\bopensBy(?:: |=)([^,\n]*)/g), ...all(text, /\buseListOrder\([^,()]+,([^{)]*)/g)].flatMap((s) => all(s, /"(-?\w+)"/g));
    const names = [...opens, ...all(text, /\bsort: "(-?\w+)"/g), ...all(text, /\bby: "(\w+)"/g)].map((n) => n.replace(/^-/, ""));
    return { file, lists, names: [...new Set(names)] };
  });

test("every page that sorts names the list it sorts", () => {
  // The paged cards of My HR take their list, and its order, from their caller.
  expect(pages.filter((p) => !p.lists.length).map((p) => p.file)).toEqual(["features/hr/my-hr-paged.tsx"]);
});

test("a page offers only what the list behind it sorts by", () => {
  const unknown = pages.flatMap(({ file, lists, names }) => {
    const takes = new Set(["changed_at", ...lists.flatMap((p) => LISTS[p].sorts)]);
    return names.filter((n) => !takes.has(n)).map((n) => `${file}: "${n}" (${lists.join(", ")})`);
  });
  expect(unknown).toEqual([]);
});

test("every list that sorts has a page that offers it", () => {
  const offered = new Set(pages.flatMap((p) => p.lists));
  expect(Object.keys(LISTS).filter((p) => !offered.has(p))).toEqual([]);
});

/* ── what the lists hear ───────────────────────────────────────────────── */

/** Every statement the list's own route runs, for somebody who may read it all. */
async function heard(address, query) {
  mockGrants = [{ can_read: true, can_create: true, can_update: true, can_approve: true, can_delete: true }];
  const said = [];
  const db = {
    query: async (sql) => {
      said.push(String(sql.text || sql));
      // A total always answers one row, on an empty register too.
      return { rows: /^\s*SELECT\s+(?:COUNT|SUM|COALESCE)\(/i.test(said.at(-1)) ? [{ n: 0, total: 0, billed: 0 }] : [] };
    },
  };
  const through = (fn) => fn(db);
  const user = { user_id: "00000000-0000-4000-8000-000000000001", role_ids: ["00000000-0000-4000-8000-000000000002"], is_ceo: true };
  const req = { user, query: { ...(LISTS[address].whole ? {} : { limit: "50", offset: "0" }), ...query }, params: {}, headers: {}, get: () => undefined, env: "live", tenantDb: through, identityDb: through, tenantTx: through };
  const res = { headersSent: false, set() { return res; }, setHeader() { return res; }, status() { return res; }, json() { return res; }, on() { return res; } };
  let refused = null;
  for (const handle of byKey.get(`GET ${address}`).handles) {
    if (handle.name === "authMiddleware") continue;
    await handle(req, res, (err) => { refused = refused || err || null; });
    if (refused) throw refused;
  }
  return said;
}

describe.each(Object.keys(LISTS))("GET %s", (address) => {
  test("reads in the order it was asked for", async () => {
    const said = await heard(address, { sort: "-changed_at" });
    expect(said.filter((sql) => /ORDER BY [^]*\bchanged_at DESC NULLS LAST/.test(sql))).not.toEqual([]);
  });

  test("refuses an order it does not know", async () => {
    await expect(heard(address, { sort: "password_hash" })).rejects.toMatchObject({ code: "INVALID_SORT", status: 422 });
  });

  test("is of a kind the audit trail names", () => {
    expect(KINDS).toHaveProperty([LISTS[address].kind]);
  });
});
