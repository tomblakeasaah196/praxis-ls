"use strict";
/**
 * Master Data · Tax, the server half of the money audit of 15/12/2026
 * (doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md, rows TX-01..TX-04, TX-11, D5, D6).
 *
 * The repo and the event writers are mocked: what is pinned is the order of
 * the checks and the writes, which is where each defect lived.
 */
const fs = require("fs");
const path = require("path");

const MOD = "../../src/modules/master/tax_jurisdiction";

function fakeClient() {
  const sql = [];
  return {
    sql,
    query: jest.fn(async (text) => {
      const verb = String(text).trim().split(/\s+/)[0];
      sql.push(verb);
      // Not inside anyone else's transaction: atomically() opens its own.
      if (verb === "SAVEPOINT") throw Object.assign(new Error("no tx"), { code: "25P01" });
      return { rows: [] };
    }),
  };
}

/** The service with a mocked repo; returns both. */
function load(repoOver = {}) {
  jest.resetModules();
  const repo = {
    getJur: jest.fn(async () => ({ jurisdiction_id: "j1" })),
    postableAccountCodes: jest.fn(async () => new Set(["4111", "4432"])),
    insertCode: jest.fn(async (_c, row) => ({ tax_code_id: "new", ...row })),
    updateCode: jest.fn(async (_c, id, f) => ({ tax_code_id: id, ...f })),
    deleteCode: jest.fn(async () => {}),
    codesByKey: jest.fn(async () => []),
    getCode: jest.fn(async () => null),
    codeCount: jest.fn(async () => 0),
    updateJur: jest.fn(async (_c, id, f) => ({ jurisdiction_id: id, ...f })),
    ...repoOver,
  };
  const emit = { emitEvent: jest.fn(async () => {}), audit: jest.fn(async () => {}) };
  jest.doMock(`${MOD}/tax_jurisdiction.repo`, () => repo);
  jest.doMock("../../src/shared/events/emit", () => emit);
  const svc = require(`${MOD}/tax_jurisdiction.service`);
  return { svc, repo, emit };
}

const VAT = { kind: "VAT", ratePercent: 21, postsDebitAccount: "4111", postsCreditAccount: "4432" };

afterEach(() => {
  jest.dontMock(`${MOD}/tax_jurisdiction.repo`);
  jest.dontMock("../../src/shared/events/emit");
});

describe("TX-01 · an amended rate starts after the version it ends", () => {
  const current = { tax_code_id: "cur", code: "TVA_STD", effective_from: "2026-01-01", effective_to: null };

  test.each(["2026-01-01", "2025-06-01"])("refuses %s, before anything is written, naming the earliest day", async (from) => {
    const { svc, repo } = load({ codesByKey: jest.fn(async () => [current]) });
    await expect(
      svc.supersedeCode(fakeClient(), { jurisdictionId: "j1", code: "TVA_STD", effectiveFrom: from, newRow: VAT }),
    ).rejects.toMatchObject({
      code: "EFFECTIVE_FROM_TOO_EARLY",
      message: "The new rate must start after 01/01/2026, the start of the latest version. The earliest date allowed is 02/01/2026.",
    });
    expect(repo.updateCode).not.toHaveBeenCalled();
    expect(repo.insertCode).not.toHaveBeenCalled();
  });

  test("accepts the next day, ending the current version the day before", async () => {
    const { svc, repo } = load({ codesByKey: jest.fn(async () => [current]) });
    await svc.supersedeCode(fakeClient(), { jurisdictionId: "j1", code: "TVA_STD", effectiveFrom: "2026-01-02", newRow: VAT });
    expect(repo.updateCode).toHaveBeenCalledWith(expect.anything(), "cur", { effective_to: "2026-01-01" });
    expect(repo.insertCode).toHaveBeenCalled();
  });
});

describe("TX-02 / D5 · a jurisdiction with codes stays active", () => {
  test("the refusal is a sentence that counts the codes", async () => {
    const { svc, repo } = load({ codeCount: jest.fn(async () => 22) });
    await expect(svc.setActive(fakeClient(), { id: "j1", active: false })).rejects.toMatchObject({
      code: "IN_USE",
      message: "This jurisdiction has 22 tax codes, so it stays active.",
    });
    expect(repo.updateJur).not.toHaveBeenCalled();
  });

  test("one with none deactivates", async () => {
    const { svc, repo } = load();
    await svc.setActive(fakeClient(), { id: "j1", active: false });
    expect(repo.updateJur).toHaveBeenCalledWith(expect.anything(), "j1", { is_active: false });
  });
});

describe("TX-03 · Withdraw a version that has not started", () => {
  const prev = { tax_code_id: "p", jurisdiction_id: "j1", code: "TVA_STD", kind: "VAT", effective_from: "2026-01-01", effective_to: "2026-12-31" };
  const future = { tax_code_id: "f", jurisdiction_id: "j1", code: "TVA_STD", kind: "VAT", effective_from: "2027-01-01", effective_to: null };

  test("deletes it and reopens the version before it, audited", async () => {
    const { svc, repo, emit } = load({
      getCode: jest.fn(async () => future),
      codesByKey: jest.fn(async () => [future, prev]),
    });
    const client = fakeClient();
    const out = await svc.withdrawVersion(client, { jurisdictionId: "j1", taxCodeId: "f", actor: { user_id: "u1" }, today: "2026-12-15" });
    expect(repo.deleteCode).toHaveBeenCalledWith(client, "f");
    expect(repo.updateCode).toHaveBeenCalledWith(client, "p", { effective_to: null });
    expect(out.reopened).toMatchObject({ tax_code_id: "p", effective_to: null });
    expect(emit.audit).toHaveBeenCalledWith(client, expect.objectContaining({ action: "tax_code.withdrawn", before: future }));
    // One transaction around the delete, the reopen and the audit.
    expect(client.sql).toContain("BEGIN");
    expect(client.sql).not.toContain("ROLLBACK");
    expect(client.sql[client.sql.length - 1]).toBe("COMMIT");
  });

  test("with a later version, the previous one runs up to the day before it", async () => {
    const later = { tax_code_id: "l", jurisdiction_id: "j1", code: "TVA_STD", effective_from: "2028-01-01", effective_to: null };
    const mid = { ...future, effective_to: "2027-12-31" };
    const { svc, repo } = load({
      getCode: jest.fn(async () => mid),
      codesByKey: jest.fn(async () => [later, mid, prev]),
    });
    await svc.withdrawVersion(fakeClient(), { jurisdictionId: "j1", taxCodeId: "f", today: "2026-12-15" });
    expect(repo.updateCode).toHaveBeenCalledWith(expect.anything(), "p", { effective_to: "2027-12-31" });
  });

  test("a deliberate gap before it is left alone", async () => {
    const gapped = { ...prev, effective_to: "2026-06-30" };
    const { svc, repo } = load({
      getCode: jest.fn(async () => future),
      codesByKey: jest.fn(async () => [future, gapped]),
    });
    await svc.withdrawVersion(fakeClient(), { jurisdictionId: "j1", taxCodeId: "f", today: "2026-12-15" });
    expect(repo.updateCode).not.toHaveBeenCalled();
  });

  test.each(["2027-01-01", "2027-03-01"])("refuses it once in force (today %s): it is history", async (today) => {
    const { svc, repo } = load({ getCode: jest.fn(async () => future) });
    await expect(
      svc.withdrawVersion(fakeClient(), { jurisdictionId: "j1", taxCodeId: "f", today }),
    ).rejects.toMatchObject({ code: "VERSION_STARTED" });
    expect(repo.deleteCode).not.toHaveBeenCalled();
  });

  test("a version of another jurisdiction is not found", async () => {
    const { svc } = load({ getCode: jest.fn(async () => ({ ...future, jurisdiction_id: "j2" })) });
    await expect(
      svc.withdrawVersion(fakeClient(), { jurisdictionId: "j1", taxCodeId: "f", today: "2026-12-15" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("a version a document already uses is refused in words", async () => {
    const fk = Object.assign(new Error("fk"), { code: "23503" });
    const { svc } = load({
      getCode: jest.fn(async () => future),
      codesByKey: jest.fn(async () => [future, prev]),
      deleteCode: jest.fn(async () => { throw fk; }),
    });
    await expect(
      svc.withdrawVersion(fakeClient(), { jurisdictionId: "j1", taxCodeId: "f", today: "2026-12-15" }),
    ).rejects.toMatchObject({ code: "IN_USE", message: "A document already uses this version, so it cannot be withdrawn." });
  });

  test("today is Douala's day, whatever zone the server is in", () => {
    const { svc } = load();
    expect(svc.doualaToday(Date.parse("2026-12-15T22:59:00Z"))).toBe("2026-12-15");
    expect(svc.doualaToday(Date.parse("2026-12-15T23:00:00Z"))).toBe("2026-12-16");
  });

  test("the route is DELETE /:id/codes/:codeId behind MOD-07 edit", () => {
    const src = fs.readFileSync(path.join(__dirname, MOD, "tax_jurisdiction.routes.js"), "utf8");
    expect(src).toMatch(/router\.delete\("\/:id\/codes\/:codeId", requirePermission\(MODULE, "edit"\), controller\.withdraw\)/);
  });

  test("the AI can withdraw too, through the write contract", async () => {
    jest.resetModules();
    const withdrawVersion = jest.fn(async () => ({}));
    jest.doMock(`${MOD}/tax_jurisdiction.service`, () => ({ withdrawVersion, updateJurisdiction: jest.fn() }));
    const manifest = require(`${MOD}/tax_jurisdiction.ai.js`);
    const w = manifest.writes.find((x) => x.key === "withdraw_tax_code_version");
    expect(w.permission).toEqual({ module: "MOD-07", action: "edit" });
    expect(w.confirm).toBe(true);
    const actor = { user_id: "u1" };
    await w.service("c", { jurisdiction_id: "j1", tax_code_id: "f" }, actor);
    expect(withdrawVersion).toHaveBeenCalledWith("c", { jurisdictionId: "j1", taxCodeId: "f", actor });
    jest.dontMock(`${MOD}/tax_jurisdiction.service`);
  });
});

describe("TX-04 / D6 · Applies To and Base Rule come from the lists", () => {
  test("a value outside the list is refused when a code is added", async () => {
    const { svc, repo } = load();
    await expect(
      svc.addCode(fakeClient(), { jurisdictionId: "j1", code: "X", ...VAT, appliesTo: "Sale" }),
    ).rejects.toMatchObject({ code: "BAD_OPTION", message: "Choose what the tax code applies to from the list." });
    await expect(
      svc.addCode(fakeClient(), { jurisdictionId: "j1", code: "X", ...VAT, baseRule: "service ht" }),
    ).rejects.toMatchObject({ code: "BAD_OPTION" });
    expect(repo.insertCode).not.toHaveBeenCalled();
  });

  test("a listed value, or none, is accepted", async () => {
    const { svc, repo } = load();
    await svc.addCode(fakeClient(), { jurisdictionId: "j1", code: "X", ...VAT, appliesTo: "sales", baseRule: "service_ht" });
    await svc.addCode(fakeClient(), { jurisdictionId: "j1", code: "Y", ...VAT });
    expect(repo.insertCode).toHaveBeenCalledTimes(2);
  });

  test("an Amend may carry forward a value an earlier version already holds", async () => {
    const legacy = { tax_code_id: "o", code: "OLD", effective_from: "2026-01-01", effective_to: null, applies_to: "export_legacy" };
    const { svc, repo } = load({ codesByKey: jest.fn(async () => [legacy]) });
    await svc.supersedeCode(fakeClient(), {
      jurisdictionId: "j1", code: "OLD", effectiveFrom: "2027-01-01", newRow: { ...VAT, appliesTo: "export_legacy" },
    });
    expect(repo.insertCode).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ applies_to: "export_legacy" }));
  });

  test("the screen offers exactly the values the server accepts", () => {
    const { APPLIES_TO, BASE_RULE } = require(`${MOD}/tax_jurisdiction.options`);
    const src = fs.readFileSync(path.join(__dirname, "../../client/src/features/settings/tax-codes.ts"), "utf8");
    const values = (name) => {
      const block = src.slice(src.indexOf(`export const ${name}`), src.indexOf("];", src.indexOf(`export const ${name}`)));
      return [...block.matchAll(/value: "([^"]+)"/g)].map((m) => m[1]);
    };
    expect(values("APPLIES_TO_OPTIONS")).toEqual([...APPLIES_TO]);
    expect(values("BASE_RULE_OPTIONS")).toEqual([...BASE_RULE]);
  });

  test("the lists hold every value the seeds ship", () => {
    const { APPLIES_TO, BASE_RULE } = require(`${MOD}/tax_jurisdiction.options`);
    const seed = fs.readFileSync(path.join(__dirname, "../../migrations/seeds/9010_seed_tax.sql"), "utf8");
    for (const m of seed.matchAll(/'(?:VAT|WHT|INCOME|PAYROLL|OTHER)'\s*,\s*(?:[0-9.]+|NULL)\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
      expect(BASE_RULE).toContain(m[1]);
      expect(APPLIES_TO).toContain(m[2]);
    }
    expect(BASE_RULE).toEqual(expect.arrayContaining(["gross", "base_salary"]));
  });
});

describe("TX-11 · the messages a person reads", () => {
  const rules = require(`${MOD}/tax_jurisdiction.rules`);
  const caught = (fn) => {
    try {
      fn();
    } catch (e) {
      return e;
    }
    throw new Error("expected a refusal");
  };
  const refusals = [
    caught(() => rules.assertRate({ kind: "VAT" })),
    caught(() => rules.assertRate({ kind: "VAT", ratePercent: 150 })),
    caught(() => rules.assertEffectiveWindow({ effectiveFrom: "2026-06-01", effectiveTo: "2026-01-01" })),
    caught(() => rules.assertPostingAccounts({ postsDebitAccount: null, postsCreditAccount: "4432" })),
    caught(() => rules.assertPostingAccounts({ postsDebitAccount: "44", postsCreditAccount: "4432" }, ["4432"])),
    caught(() => rules.pickEffective([{ effective_from: "2026-01-01", effective_to: null }], "2025-03-07")),
    caught(() => rules.assertStartsAfter({ currentFrom: "2026-01-01", effectiveFrom: "2026-01-01" })),
    caught(() => rules.assertOption("base_rule", "nope")),
  ];

  test.each(refusals.map((e) => [e.code, e.message]))("%s: %s", (_code, message) => {
    expect(message).not.toMatch(/[–—]|--/);
    expect(message).not.toMatch(/\b[a-z]+_[a-z_]+\b/); // rate_percent, effective_to…
    expect(message).not.toMatch(/\b[A-Z]{2,}_[A-Z_]+\b/); // TAX_CODE_UNMAPPED…
    expect(message).toMatch(/^[A-Z].*\.$/);
  });

  test("a date in a message is day-first", () => {
    const e = refusals.find((r) => r.code === "NO_EFFECTIVE_CODE");
    expect(e.message).toBe("No version of this tax code is in force on 07/03/2025.");
  });
});
