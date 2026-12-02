"use strict";
/**
 * Edit, Set as Primary and Remove on a client's or supplier's contacts,
 * addresses and bank accounts: the server half.
 *
 *   1. ONE PRIMARY PER PARTY. The party tables have no partial unique index and
 *      no trigger on `is_primary` (0511), and the party specs in nested.js had
 *      no `primaryScope`, so PATCH `{ is_primary: true }` left the old primary
 *      ticked beside the new one. The demotion now runs in the same
 *      transaction, on the direct path AND on the maker-checker apply path a
 *      LIVE bank change takes when the second person approves it.
 *
 *   2. CLEARING IS `null`. The update schemas refused `null`, so an emptied
 *      optional field could not be cleared from the Edit form. Nullable
 *      columns accept it now; NOT NULL ones still refuse it with a 422.
 *
 *   3. A MASKED NUMBER IS NOT A NUMBER. `••••1234` is what a caller without
 *      finance visibility is served; the bank schemas refuse it as a value, so
 *      no caller can save the mask over the real account.
 *
 *   4. A removed bank account raises the same HIGH bank-change event as a
 *      create or an edit.
 */
const { partyCommon } = require("@praxis/shared");
const {
  mountNested,
  resourceSpecs,
  partyResource,
} = require("../../src/modules/master/_shared/nested");
const changeRequest = require("../../src/modules/master/_shared/change-request.service");
const { emitEvent } = require("../../src/shared/events/emit");

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));

/** A pg client that records every statement and answers the shapes the
 *  nested service needs. */
function fakeClient({ existing = null, returning = {} } = {}) {
  const calls = [];
  return {
    calls,
    query(text, params) {
      calls.push({ text, params });
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [] };
      if (/^SELECT 1 FROM/.test(text)) return { rows: [{ "?column?": 1 }] };
      if (/^SELECT \* FROM/.test(text)) return { rows: existing ? [existing] : [] };
      if (/^(INSERT|UPDATE)/.test(text) && /RETURNING/.test(text)) return { rows: [returning] };
      return { rows: [] };
    },
  };
}
const flat = (t) => t.replace(/\s+/g, " ").trim();
const demotes = (c) => c.calls.filter((x) => /SET is_primary = false/.test(x.text));

beforeEach(() => emitEvent.mockClear());

describe("one primary per party: contacts, addresses, bank accounts", () => {
  it.each(["client", "supplier"])("the %s specs scope the flag to the party", (kind) => {
    const specs = resourceSpecs(kind);
    for (const seg of ["contacts", "addresses", "banks"]) {
      expect(specs.find((r) => r.seg === seg).primaryScope).toEqual([]);
    }
  });

  it.each([
    ["client", "contacts", "client_contact", "contact_id"],
    ["client", "addresses", "client_address", "address_id"],
    ["supplier", "contacts", "supplier_contact", "contact_id"],
    ["supplier", "addresses", "supplier_address", "address_id"],
  ])("Set as Primary on a %s %s demotes the old primary in the same transaction", async (kind, seg, table, pk) => {
    const parentCol = `${kind}_id`;
    const c = fakeClient({
      existing: { [pk]: "x2", [parentCol]: "p1", is_primary: false },
      returning: { [pk]: "x2", [parentCol]: "p1", is_primary: true },
    });
    await partyResource(kind, seg).update(c, { parentId: "p1", id: "x2", patch: { is_primary: true }, actor: {} });

    const [demote] = demotes(c);
    expect(demote).toBeTruthy();
    expect(flat(demote.text)).toBe(
      `UPDATE ${table} SET is_primary = false, "updated_at" = now() WHERE "${parentCol}" = $1 AND "${pk}" <> $2 AND is_primary`,
    );
    expect(demote.params).toEqual(["p1", "x2"]);
    // Inside the write's own BEGIN / COMMIT, after the row was written.
    const order = c.calls.map((x) => flat(x.text).split(" ")[0]);
    expect(order.indexOf("BEGIN")).toBeLessThan(c.calls.indexOf(demote));
    expect(order.lastIndexOf("COMMIT")).toBeGreaterThan(c.calls.indexOf(demote));
  });

  it("an edit that does not ASSERT primacy demotes nothing", async () => {
    const c = fakeClient({
      existing: { contact_id: "k1", client_id: "p1", is_primary: true },
      returning: { contact_id: "k1", client_id: "p1", is_primary: true, phone: "+237690000000" },
    });
    await partyResource("client", "contacts").update(c, { parentId: "p1", id: "k1", patch: { phone: "+237690000000" }, actor: {} });
    expect(demotes(c)).toEqual([]);
  });

  it("a new contact created as primary demotes the old one too", async () => {
    const c = fakeClient({ returning: { contact_id: "k9", client_id: "p1", is_primary: true } });
    await partyResource("client", "contacts").create(c, { parentId: "p1", data: { name: "Awa", is_primary: true }, actor: {} });
    expect(demotes(c)).toHaveLength(1);
  });

  it("a bank made primary in TEST is demoted on the direct path", async () => {
    const c = fakeClient({
      existing: { bank_account_id: "b2", supplier_id: "p1", is_primary: false },
      returning: { bank_account_id: "b2", supplier_id: "p1", is_primary: true },
    });
    await partyResource("supplier", "banks").update(c, { parentId: "p1", id: "b2", patch: { is_primary: true }, actor: {}, env: "test" });
    expect(flat(demotes(c)[0].text)).toMatch(/^UPDATE supplier_bank_account SET is_primary = false/);
  });

  it("a bank made primary in LIVE is a change request, and nothing is demoted until it is approved", async () => {
    const c = fakeClient({
      existing: { bank_account_id: "b2", client_id: "p1", is_primary: false },
      returning: { change_request_id: "cr1", change_type: "BANK_UPDATE" },
    });
    const out = await partyResource("client", "banks").update(c, {
      parentId: "p1", id: "b2", patch: { is_primary: true }, actor: { user_id: "u1" }, env: "live",
    });
    expect(out.pending).toBe(true);
    expect(c.calls.some((x) => /INSERT INTO party_change_request/.test(x.text))).toBe(true);
    expect(demotes(c)).toEqual([]);
  });
});

describe("the maker-checker apply path keeps one primary bank account", () => {
  const request = (over) => ({
    change_request_id: "cr1",
    party_kind: "client",
    party_id: "p1",
    target_table: "client_bank_account",
    target_id: "b2",
    ...over,
  });

  it("an approved BANK_UPDATE that sets is_primary demotes the old primary", async () => {
    const c = fakeClient({ returning: { bank_account_id: "b2", client_id: "p1", is_primary: true } });
    await changeRequest.applyChange(c, { request: request({ change_type: "BANK_UPDATE", payload: { is_primary: true } }) });
    const [demote] = demotes(c);
    expect(flat(demote.text)).toBe(
      'UPDATE client_bank_account SET is_primary = false, "updated_at" = now() WHERE "client_id" = $1 AND "bank_account_id" <> $2 AND is_primary',
    );
    expect(demote.params).toEqual(["p1", "b2"]);
  });

  it("an approved BANK_CREATE as primary demotes too", async () => {
    const c = fakeClient({ returning: { bank_account_id: "b9", supplier_id: "p1", is_primary: true } });
    await changeRequest.applyChange(c, {
      request: request({ party_kind: "supplier", change_type: "BANK_CREATE", target_table: "supplier_bank_account", target_id: null, payload: { bank_name: "Afriland", is_primary: true } }),
    });
    expect(demotes(c)[0].params).toEqual(["p1", "b9"]);
  });

  it("an approved edit that is not about primacy leaves the other rows alone", async () => {
    const c = fakeClient({ returning: { bank_account_id: "b2", client_id: "p1", is_primary: true } });
    await changeRequest.applyChange(c, { request: request({ change_type: "BANK_UPDATE", payload: { bank_name: "SCB" } }) });
    expect(demotes(c)).toEqual([]);
  });
});

describe("Remove", () => {
  it("a removed bank account raises the HIGH bank-change event", async () => {
    const c = fakeClient({ existing: { bank_account_id: "b1", client_id: "p1", is_verified: true } });
    await partyResource("client", "banks").remove(c, { parentId: "p1", id: "b1", actor: { user_id: "u1" } });
    expect(c.calls.some((x) => /^DELETE FROM client_bank_account/.test(x.text))).toBe(true);
    expect(emitEvent).toHaveBeenCalledWith(c, expect.objectContaining({
      eventTypeKey: "party.bank_account_changed",
      priority: "HIGH",
      payload: { op: "delete", is_verified: true },
    }));
  });

  it("a removed contact raises no bank event", async () => {
    const c = fakeClient({ existing: { contact_id: "k1", client_id: "p1" } });
    await partyResource("client", "contacts").remove(c, { parentId: "p1", id: "k1", actor: {} });
    expect(emitEvent).not.toHaveBeenCalled();
  });

  it("refuses a row that belongs to another party", async () => {
    const c = fakeClient({ existing: { address_id: "a1", client_id: "OTHER" } });
    await expect(
      partyResource("client", "addresses").remove(c, { parentId: "p1", id: "a1", actor: {} }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("clearing a field on Edit is null", () => {
  const CLEARABLE = {
    contactUpdate: ["title", "email", "phone", "language", "timezone"],
    addressUpdate: ["line1", "line2", "city", "region", "postal_code", "country_code", "type"],
    bankUpdate: ["beneficiary_name", "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "currency", "momo_network", "momo_number"],
  };

  it.each(Object.entries(CLEARABLE))("%s accepts null for every nullable column", (schema, keys) => {
    for (const k of keys) {
      const p = partyCommon[schema].safeParse({ [k]: null });
      expect({ k, ok: p.success }).toEqual({ k, ok: true });
      expect(p.data[k]).toBeNull();
    }
  });

  it("every clearable key is writable on its route, so the null reaches the column", () => {
    const specs = resourceSpecs("client");
    const writable = (seg) => specs.find((r) => r.seg === seg).writable;
    for (const k of CLEARABLE.contactUpdate) expect(writable("contacts")).toContain(k);
    for (const k of CLEARABLE.addressUpdate) expect(writable("addresses")).toContain(k);
    for (const k of CLEARABLE.bankUpdate) expect(writable("banks")).toContain(k);
  });

  it("a NOT NULL column still refuses null with a field error", () => {
    expect(partyCommon.contactUpdate.safeParse({ name: null }).success).toBe(false);
    expect(partyCommon.contactUpdate.safeParse({ role_tags: null }).success).toBe(false);
  });

  it('"" is still "not filled in", never a clear', () => {
    expect(partyCommon.addressUpdate.parse({ city: "" }).city).toBeUndefined();
  });

  it("a null clear is written as NULL, not dropped", async () => {
    const c = fakeClient({
      existing: { address_id: "a1", client_id: "p1", region: "Littoral" },
      returning: { address_id: "a1", client_id: "p1", region: null },
    });
    const patch = partyCommon.addressUpdate.parse({ region: null });
    await partyResource("client", "addresses").update(c, { parentId: "p1", id: "a1", patch, actor: {} });
    const upd = c.calls.find((x) => /^UPDATE client_address SET/.test(x.text) && /RETURNING/.test(x.text));
    expect(upd.text).toMatch(/"region" = \$2/);
    expect(upd.params).toContain(null);
  });
});

describe("a masked bank number is never a value", () => {
  const MASK = "••••4321";
  it.each(["account_number", "iban", "swift_bic"])("%s refuses the mask on update and on create", (k) => {
    const up = partyCommon.bankUpdate.safeParse({ [k]: MASK });
    expect(up.success).toBe(false);
    expect(up.error.flatten().fieldErrors[k][0]).toMatch(/full number/);
    expect(partyCommon.bankCreate.safeParse({ [k]: MASK }).success).toBe(false);
  });

  it("a real number still passes", () => {
    expect(partyCommon.bankUpdate.parse({ iban: "CM21 10005 00001 0123" }).iban).toBe("CM21 10005 00001 0123");
  });
});

describe("the routes mountNested mounts carry the same rules", () => {
  /** Mount on a recording router and return the PATCH chain for a segment. */
  function patchChain(kind, seg) {
    const routes = [];
    const router = new Proxy({}, { get: (_t, method) => (path, ...h) => routes.push({ method, path, h }) });
    mountNested(router, { kind, moduleKey: kind === "client" ? "MOD-03" : "MOD-04", parentTable: `${kind}_master`, parentPk: `${kind}_id` });
    const r = routes.find((x) => x.method === "patch" && x.path === `/:id/${seg}/:childId`);
    expect(r).toBeTruthy();
    return r.h;
  }
  async function run(chain, req) {
    let body;
    const res = { status() { return this; }, json(b) { body = b; } };
    // [rbac, validate, controller]: skip rbac, run the rest in order.
    for (const h of chain.slice(1)) {
      let err;
      await h(req, res, (e) => { err = e; });
      if (err) throw err;
    }
    return body;
  }

  it("PATCH /clients/:id/addresses/:childId with is_primary demotes, and a null clears", async () => {
    const c = fakeClient({
      existing: { address_id: "a2", client_id: "p1", region: "Littoral" },
      returning: { address_id: "a2", client_id: "p1", is_primary: true, region: null },
    });
    const req = {
      params: { id: "p1", childId: "a2" },
      body: { is_primary: true, region: null },
      user: { user_id: "u1" },
      tenantDb: (fn) => fn(c),
    };
    await run(patchChain("client", "addresses"), req);
    expect(demotes(c)).toHaveLength(1);
    const upd = c.calls.find((x) => /^UPDATE client_address SET/.test(x.text) && /RETURNING/.test(x.text));
    expect(upd.params).toContain(null);
  });

  it("PATCH /suppliers/:id/banks/:childId refuses a masked number with a 422", async () => {
    const c = fakeClient();
    const req = {
      params: { id: "p1", childId: "b1" },
      body: { account_number: "\u2022\u2022\u2022\u20224321" },
      user: { user_id: "u1" },
      tenantDb: (fn) => fn(c),
    };
    await expect(run(patchChain("supplier", "banks"), req)).rejects.toMatchObject({ status: 422 });
    expect(c.calls).toEqual([]);
  });
});
