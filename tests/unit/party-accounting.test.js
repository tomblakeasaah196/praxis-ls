"use strict";
/** Party auxiliary-account code arithmetic (spec §3; PR3 §12) — pure. */
const {
  nextAuxCode,
  mirrorCodeFor,
  chooseMirrorCode,
  assertParty,
  ownAccount,
  accountOnEntry,
  settlingAccount,
  ensureMirror,
} = require("../../src/modules/master/party-accounting.service");

describe("nextAuxCode", () => {
  it("starts the sequence at <parent>0001 when there are no children", () => {
    expect(nextAuxCode("4111", null)).toBe("41110001");
    expect(nextAuxCode("4011", null)).toBe("40110001");
  });
  it("increments the current maximum by one", () => {
    expect(nextAuxCode("4111", "41110007")).toBe("41110008");
    expect(nextAuxCode("4011", "40110009")).toBe("40110010");
  });
});

describe("mirrorCodeFor", () => {
  it("shares the aux suffix under the mirror control account", () => {
    expect(mirrorCodeFor("41110007", "4191")).toBe("41910007"); // client advances received
    expect(mirrorCodeFor("40110003", "4091")).toBe("40910003"); // supplier advances paid
  });
});

describe("tax withheld from a supplier", () => {
  it("has no account per supplier: it is owed to the State, and a child would make 4474 a heading (E2E-77)", async () => {
    const client = { query: jest.fn() };
    await expect(ensureMirror(client, { kind: "supplier", partyId: "s1", mirror: "WHT" })).rejects.toMatchObject({ code: "BAD_MIRROR" });
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("chooseMirrorCode — collision-safe allocation (PR3 §12)", () => {
  it("keeps the suffix-shared code when it is free", () => {
    expect(
      chooseMirrorCode({
        auxCode: "41110007",
        mirrorParent: "4191",
        suffixTaken: false,
        maxMirrorChild: null,
      }),
    ).toBe("41910007");
  });

  it("when the suffix collides, allocates the next child from the mirror parent's OWN sequence", () => {
    // Two parties whose aux codes share a suffix (e.g. 41110007 and an overflowed
    // 41120007 both end 0007) would both want 41910007. The second gets the
    // mirror parent's next free child instead of silently reusing the first's.
    expect(
      chooseMirrorCode({
        auxCode: "41120007",
        mirrorParent: "4191",
        suffixTaken: true,
        maxMirrorChild: "41910007",
      }),
    ).toBe("41910008");
  });

  it("falls back cleanly when the mirror parent already has unrelated children", () => {
    expect(
      chooseMirrorCode({
        auxCode: "40110003",
        mirrorParent: "4091",
        suffixTaken: true,
        maxMirrorChild: "40910042",
      }),
    ).toBe("40910043");
    // ...and starts the sequence at 0001 if somehow taken with no children yet.
    expect(
      chooseMirrorCode({
        auxCode: "40110003",
        mirrorParent: "4091",
        suffixTaken: true,
        maxMirrorChild: null,
      }),
    ).toBe("40910001");
  });
});

/**
 * What an entry posts to (E2E-77). The accounts themselves, and that balances
 * close on them, are proven on a real ledger by
 * tests/integration/party-own-accounts.test.js.
 */
describe("the account an entry names", () => {
  /** Answers the party row, and the line `accountOnEntry` looks for. */
  const db = ({ own = "41110007", onEntry = null } = {}) => ({
    query: jest.fn(async (sql) => {
      if (/FROM client_master/.test(sql)) return { rows: [{ client_id: "c1", coa_aux_account: own }] };
      if (/FROM journal_line/.test(sql)) return { rows: onEntry ? [{ account_code: onEntry }] : [] };
      throw new Error("Unmatched SQL: " + sql.slice(0, 120));
    }),
  });

  it("is the party's own, never the general account", async () => {
    expect(await ownAccount(db(), { kind: "client", partyId: "c1" })).toBe("41110007");
  });

  it("refuses an entry that names nobody, in words a person can act on", async () => {
    expect(() => assertParty("client", null)).toThrow("Choose the client first: the amount is recorded on that client's own account.");
    await expect(ownAccount(db(), { kind: "supplier", partyId: undefined })).rejects.toMatchObject({ code: "SUPPLIER_REQUIRED", status: 422 });
  });

  it("settles a document on the account that document used", async () => {
    const c = db({ onEntry: "41110003" });
    expect(await settlingAccount(c, { kind: "client", partyId: "c1", entryId: "je1" })).toBe("41110003");
    // The search stays under the clients' heading, and asks for an account that still takes entries.
    const [sql, params] = c.query.mock.calls[0];
    expect(sql).toMatch(/coa\.is_postable/);
    expect(params).toEqual(["je1", "4111"]);
  });

  it("else on the party's own: no entry, or one that named the general account", async () => {
    expect(await accountOnEntry(db(), { kind: "client", entryId: null })).toBeNull();
    expect(await settlingAccount(db(), { kind: "client", partyId: "c1", entryId: null })).toBe("41110007");
    expect(await settlingAccount(db(), { kind: "client", partyId: "c1", entryId: "je-old" })).toBe("41110007");
  });
});
