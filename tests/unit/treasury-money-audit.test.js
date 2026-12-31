"use strict";
/**
 * The Treasury rows of the money audit (doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md)
 * and their binding decisions, on the server side:
 *
 *   TD-02  Verify falls back to the account's kind when it has no category.
 *   TF-04  refusals use the form's own labels, never a column name.
 *   D1     Deactivate on the primary names its successor, or none.
 *   D2     in LIVE, Verify, bank identity, Set Primary and Deactivate are
 *          decided by the Treasury chain (seed 909915); TEST applies at once;
 *          the approval names the account and the change, from and to.
 *   D8     a category is picked once, on an account that has none.
 *   TD-05  readiness asks only for what can be done.
 *   TD-09  a removed document with a file goes to the Library Trash.
 *   TF-07  a signatory's mandate cannot end before it starts.
 *   T-02   the chips count the whole register.
 */
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn(async () => ({ direct: false, approval_task_id: "t1" })),
}));

const fs = require("fs");
const path = require("path");
const rules = require("../../src/modules/master/treasury_account/treasury_account.rules");
const service = require("../../src/modules/master/treasury_account/treasury_account.service");
const repo = require("../../src/modules/master/treasury_account/treasury_account.repo");
const treasury360 = require("../../src/modules/master/treasury-360.service");
const changeRequest = require("../../src/modules/master/_shared/change-request.service");
const executor = require("../../src/services/workflow/executor");
const trash = require("../../src/modules/vault/document_vault/document_vault.trash");

const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

/** A client that answers by the shape of the SQL; `env` is what current_schema says. */
function fakeClient({ env = "sandbox", answers = {} } = {}) {
  const sql = [];
  return {
    sql,
    async query(text, params) {
      sql.push(String(text));
      if (/current_schema/.test(text)) return { rows: [{ s: env === "live" ? "live" : "sandbox" }] };
      for (const [re, rows] of Object.entries(answers)) {
        if (new RegExp(re).test(text)) return { rows: typeof rows === "function" ? rows(params) : rows };
      }
      if (/^\s*INSERT INTO party_change_request/.test(text)) {
        return { rows: [{ change_request_id: "cr1", change_type: params && params[2], summary: "s" }] };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

const ACC = {
  treasury_account_id: "a1", entity_id: "e1", category_id: null, kind: "BANK", label: "Afriland First Bank 521-1",
  bank_name: "Afriland First Bank", account_number: null, iban: null, swift_bic: null,
  is_primary: false, is_active: true, is_verified: false, coa_code: "521101",
};

afterEach(() => jest.restoreAllMocks());
beforeEach(() => executor.start.mockClear());

describe("TD-02: Verify falls back to the account's kind", () => {
  it("a BANK account with no category needs its bank identity, named by the form's labels", () => {
    expect(rules.verificationMissing(ACC)).toEqual(["Account Number", "IBAN or SWIFT / BIC"]);
    expect(() => rules.assertVerificationPrerequisites(ACC)).toThrow(
      "This account cannot be verified yet. Fill in Account Number, IBAN or SWIFT / BIC first, using Edit.",
    );
  });

  it("a MOMO account with no category needs its number and network", () => {
    expect(rules.verificationMissing({ kind: "MOMO", category_id: null })).toEqual(["MoMo Number", "MoMo Network"]);
  });

  it("a category's flags still decide when there is one", () => {
    const petty = { kind: "CASH", category_id: "c1", category_is_bank_identity: false, category_is_momo_identity: false, category_requires_custodian: true };
    expect(rules.verificationMissing(petty)).toEqual(["Custodian", "Float Limit"]);
    expect(rules.verificationMissing({ kind: "CASH", category_id: null })).toEqual([]);
  });

  it("the service refuses Verify before anything is written or raised", async () => {
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(ACC);
    const update = jest.spyOn(repo, "update");
    const c = fakeClient({ env: "live" });
    await expect(service.verify(c, { id: "a1", actor: { user_id: "u1" } })).rejects.toMatchObject({ code: "VERIFICATION_INCOMPLETE" });
    expect(update).not.toHaveBeenCalled();
    expect(executor.start).not.toHaveBeenCalled();
  });
});

describe("TF-04: plain refusals", () => {
  const messages = [];
  const grab = (fn) => { try { fn(); } catch (e) { messages.push(e.message); } };
  grab(() => rules.assertCreate({ category: null }));
  grab(() => rules.assertCreate({ category: { code: "PETTY_CASH", label: "Petty Cash", requires_custodian: true } }));
  grab(() => rules.assertCreate({ category: { code: "MTN_MOMO", label: "MTN MoMo", is_momo_identity: true } }));
  grab(() => rules.assertMomo({ kind: "MOMO" }));
  grab(() => rules.assertMomoFeeAccount("411"));
  grab(() => rules.assertCoaParent({ code: "411", class: 4 }));
  grab(() => rules.assertOpeningBalanceCorrection({ hasJournals: true }));

  it("say what to do by the screen's names", () => {
    expect(messages).toContain("Pick the MoMo Network for this Mobile Money account.");
    expect(messages.some((m) => /^Pick a Custodian: a Petty Cash account/.test(m))).toBe(true);
    expect(messages.length).toBe(7);
  });

  it("never carry a column name, an underscore or a dash", () => {
    for (const m of messages) {
      expect(m).not.toMatch(/_|—|–| -- /);
      expect(m).not.toMatch(/momo_network|custodian_user_id|category_id/);
    }
  });
});

describe("D2: in LIVE the Treasury chain decides", () => {
  it("Verify raises a request on treasury_account.change_requested, naming the account", async () => {
    const full = { ...ACC, account_number: "10005-00001-12345678901", swift_bic: "CCEICMCX" };
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(full);
    const update = jest.spyOn(repo, "update");
    const c = fakeClient({ env: "live", answers: { "^SELECT \\* FROM treasury_account\\b": [full] } });
    const out = await service.verify(c, { id: "a1", actor: { user_id: "u1" } });
    expect(out.pending).toBe(true);
    expect(update).not.toHaveBeenCalled();
    const [, arg] = executor.start.mock.calls[0];
    expect(arg.eventTypeKey).toBe("treasury_account.change_requested");
    expect(arg.fallback).toMatchObject({
      moduleKey: "MOD-09",
      label: "Treasury Account · Afriland First Bank 521-1 · Verify",
      url: "/master/treasury-accounts/a1",
    });
  });

  it("TEST verifies at once", async () => {
    const full = { ...ACC, account_number: "1", iban: "CM21" };
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(full);
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...full, is_verified: true });
    await service.verify(fakeClient({ env: "sandbox" }), { id: "a1", actor: { user_id: "u1" } });
    expect(update).toHaveBeenCalledWith(expect.anything(), "a1", expect.objectContaining({ is_verified: true }));
    expect(executor.start).not.toHaveBeenCalled();
  });

  it("an Edit in LIVE applies the plain fields and sends only a CHANGED bank identity", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ ...ACC, account_number: "11112222" });
    const update = jest.spyOn(repo, "update").mockResolvedValue(ACC);
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(ACC);
    const c = fakeClient({ env: "live", answers: { "^SELECT \\* FROM treasury_account\\b": [{ ...ACC, account_number: "11112222" }] } });
    const out = await service.update(c, {
      id: "a1",
      patch: { label: "Afriland Main", bank_name: "Afriland First Bank", account_number: "33334444" },
      actor: { user_id: "u1" },
    });
    // The plain write carries no bank identity at all.
    const written = update.mock.calls[0][2];
    expect(written.label).toBe("Afriland Main");
    expect(written).not.toHaveProperty("account_number");
    expect(written).not.toHaveProperty("bank_name");
    // One request, for the one value that changed.
    expect(out.pending_changes).toHaveLength(1);
    const insert = c.sql.find((s) => /INSERT INTO party_change_request/.test(s));
    expect(insert).toBeTruthy();
    const [, arg] = executor.start.mock.calls[0];
    expect(arg.fallback.label).toBe("Treasury Account · Afriland First Bank 521-1 · Account Number: ending 2222 to ending 4444");
  });

  it("an Edit that changes no bank identity raises nothing", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(ACC);
    jest.spyOn(repo, "update").mockResolvedValue(ACC);
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(ACC);
    const out = await service.update(fakeClient({ env: "live" }), {
      id: "a1", patch: { bank_name: "Afriland First Bank", iban: "" }, actor: {},
    });
    expect(out.pending_changes).toBeUndefined();
    expect(executor.start).not.toHaveBeenCalled();
  });

  it("an AI write, which names no environment, is governed in LIVE too", async () => {
    const ai = require("../../src/modules/master/treasury_account/treasury_account.ai");
    const write = ai.writes.find((w) => w.key === "set_treasury_account_active");
    jest.spyOn(repo, "get").mockResolvedValue({ ...ACC, category_id: "c1" });
    const c = fakeClient({ env: "live", answers: { "^SELECT \\* FROM treasury_account\\b": [ACC] } });
    const out = await write.service(c, { treasury_account_id: "a1", active: false }, { user_id: "u1" });
    expect(out.pending).toBe(true);
    expect(executor.start.mock.calls[0][1].fallback.label).toBe("Treasury Account · Afriland First Bank 521-1 · Deactivate");
  });

  it("Set Primary names the account it takes over from", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ ...ACC, category_id: "c1" });
    const c = fakeClient({
      env: "live",
      answers: {
        "^SELECT \\* FROM treasury_account\\b": [ACC],
        "SELECT label FROM treasury_account WHERE entity_id": [{ label: "SGBC Main" }],
      },
    });
    await service.setPrimary(c, { id: "a1", actor: { user_id: "u1" } });
    expect(executor.start.mock.calls[0][1].fallback.label)
      .toBe("Treasury Account · Afriland First Bank 521-1 · Primary account: SGBC Main to this account");
  });

  it("Deactivate on the primary is refused when ASKED for unless it names a successor or none (D1)", async () => {
    jest.spyOn(repo, "get").mockImplementation(async (_c, id) => (id === "a1"
      ? { ...ACC, category_id: "c1", is_primary: true }
      : { ...ACC, treasury_account_id: "a2", label: "SGBC Main", category_id: "c1", is_active: true }));
    const c = () => fakeClient({ env: "live", answers: { "^SELECT \\* FROM treasury_account\\b": [ACC] } });
    await expect(service.setActive(c(), { id: "a1", active: false }))
      .rejects.toMatchObject({ code: "PRIMARY_DEACTIVATION_BLOCKED" });
    expect(executor.start).not.toHaveBeenCalled();

    await service.setActive(c(), { id: "a1", active: false, replacementAccountId: "a2" });
    expect(executor.start.mock.calls[0][1].fallback.label)
      .toBe("Treasury Account · Afriland First Bank 521-1 · Deactivate, with SGBC Main as the new primary account");

    await service.setActive(c(), { id: "a1", active: false, forceClearPrimary: true });
    expect(executor.start.mock.calls[1][1].fallback.label)
      .toBe("Treasury Account · Afriland First Bank 521-1 · Deactivate, leaving no primary account");
  });

  it("the successor must be another active account in the same category", async () => {
    jest.spyOn(repo, "get").mockImplementation(async (_c, id) => (id === "a1"
      ? { ...ACC, category_id: "c1", is_primary: true }
      : { ...ACC, treasury_account_id: "a3", category_id: "c2", is_active: true }));
    await expect(service.setActive(fakeClient({ env: "sandbox" }), { id: "a1", active: false, replacementAccountId: "a3" }))
      .rejects.toMatchObject({ code: "BAD_REPLACEMENT" });
  });

  it("an approved change applies through the treasury service's own writes", async () => {
    jest.spyOn(repo, "getWithCategory").mockResolvedValue({ ...ACC, account_number: "1", iban: "CM21" });
    const update = jest.spyOn(repo, "update").mockResolvedValue(ACC);
    await changeRequest.applyChange(fakeClient(), {
      request: { party_kind: "treasury_account", party_id: "a1", change_type: "VERIFY", payload: {} },
      actor: { user_id: "u2" },
    });
    expect(update).toHaveBeenCalledWith(expect.anything(), "a1", expect.objectContaining({ is_verified: true }));
  });

  it("a party's change type cannot be raised on a treasury account, nor the other way", async () => {
    await expect(changeRequest.raise(fakeClient(), { kind: "treasury_account", partyId: "a1", changeType: "MERGE" }))
      .rejects.toMatchObject({ code: "BAD_CHANGE" });
    await expect(changeRequest.raise(fakeClient(), { kind: "client", partyId: "p1", changeType: "SET_PRIMARY" }))
      .rejects.toMatchObject({ code: "BAD_CHANGE" });
  });

  it("the routes raise on edit and decide on the chain, never on the approve grant alone", () => {
    const src = read("src/modules/master/treasury_account/treasury_account.routes.js");
    for (const verb of ["verify", "primary", "active"]) {
      const line = src.split("\n").find((l) => new RegExp(`"/:id/${verb}"`).test(l));
      expect(line).toMatch(/"edit"/);
    }
    expect(src).toMatch(/change-requests\/:crid\/approve"[^\n]*"view"/);
    expect(src).toMatch(/change-requests\/:crid\/reject"[^\n]*"view"/);
  });

  it("seed 909915 adds the event and a CEO chain only where the company has none", () => {
    const seed = read("migrations/seeds/909915_seed_treasury_change_chain.sql");
    expect(seed).toContain("'treasury_account.change_requested', 'MOD-09'");
    expect(seed).toMatch(/ON CONFLICT[^;]*DO NOTHING/);
    expect(seed).toMatch(/NOT EXISTS|EXISTS \(SELECT 1 FROM workflow WHERE event_type_id = v_event\)/);
    expect(seed).toMatch(/live\.role WHERE code = 'CEO'/);
    expect(seed).toMatch(/-- DOWN/);
    expect(seed).not.toMatch(/—/);
  });

  it("the Approvals list opens the account", () => {
    for (const f of ["src/modules/workflow/workflow.repo.js", "src/modules/dashboard/workspace/workspace.repo.js"]) {
      expect(read(f)).toMatch(/WHEN 'treasury_account' THEN '\/master\/treasury-accounts\/'/);
    }
  });
});

describe("D8: a category is picked once", () => {
  it("sets the category and the kind it implies on an account that has none", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(ACC);
    jest.spyOn(repo, "getCategory").mockResolvedValue({ treasury_category_id: "c1", code: "BANK", label: "Bank", legacy_kind: "BANK", is_active: true });
    const update = jest.spyOn(repo, "update").mockResolvedValue(ACC);
    jest.spyOn(repo, "getWithCategory").mockResolvedValue(ACC);
    await service.update(fakeClient(), { id: "a1", patch: { category_id: "c1" } });
    expect(update.mock.calls[0][2]).toMatchObject({ category_id: "c1", kind: "BANK" });
  });

  it("refuses a change once it is set, and a category of another kind", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ ...ACC, category_id: "c1" });
    await expect(service.update(fakeClient(), { id: "a1", patch: { category_id: "c2" } }))
      .rejects.toMatchObject({ code: "CATEGORY_FIXED" });
    jest.spyOn(repo, "get").mockResolvedValue(ACC);
    jest.spyOn(repo, "getCategory").mockResolvedValue({ treasury_category_id: "c9", code: "MTN", label: "MTN MoMo", legacy_kind: "MOMO", is_active: true, is_momo_identity: true });
    await expect(service.update(fakeClient(), { id: "a1", patch: { category_id: "c9", momo_network: "MTN" } }))
      .rejects.toMatchObject({ code: "CATEGORY_KIND_MISMATCH" });
  });

  it("the category list's parent picker is a route of its own, before /:id", () => {
    const src = read("src/modules/master/treasury_category/treasury_category.routes.js");
    const at = (route) => src.indexOf(`router.get("${route}"`);
    expect(at("/parents")).toBeGreaterThan(-1);
    expect(at("/parents")).toBeLessThan(at("/:id"));
  });
});

describe("TD-05: readiness asks only for what can be done", () => {
  it("never asks for a category on an account that has one, and an opening of 0 with a date is recorded", () => {
    const r = treasury360.buildReadiness({ ...ACC, category_id: "c1", category_is_bank_identity: true, opening_balance: 0, opening_date: "2026-01-01" });
    expect(r.items.find((i) => i.key === "category")).toBeUndefined();
    expect(r.items.find((i) => i.key === "opening_balance").ok).toBe(true);
  });

  it("asks for the category in Edit on an account with none, and for the bank identity by its kind", () => {
    const r = treasury360.buildReadiness({ ...ACC, opening_balance: 0, opening_date: null });
    expect(r.items.find((i) => i.key === "category")).toMatchObject({ ok: false, hint: expect.stringMatching(/in Edit/) });
    expect(r.items.find((i) => i.key === "account_number").ok).toBe(false);
    expect(r.items.find((i) => i.key === "opening_balance").ok).toBe(false);
    for (const i of r.items) expect(`${i.label} ${i.hint || ""}`).not.toMatch(/CoA|—/);
  });
});

describe("TD-09: a removed document with a file goes to the Library Trash", () => {
  it("moves the file and deletes the record; paper only is just deleted", async () => {
    const doc = { document_id: "d1", treasury_account_id: "a1", vault_id: "v1", title: "RIB" };
    jest.spyOn(repo, "getDocument").mockResolvedValue(doc);
    const del = jest.spyOn(repo, "deleteDocument").mockResolvedValue(true);
    const move = jest.spyOn(trash, "moveToTrash").mockResolvedValue({ doc_id: "v1" });
    const out = await service.removeDocument(fakeClient(), { accountId: "a1", documentId: "d1", actor: { user_id: "u1" } });
    expect(move).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "treasury", partyId: "a1", row: doc }));
    expect(del).toHaveBeenCalled();
    expect(out).toMatchObject({ deleted: true, trashed: true, vault_id: "v1" });

    repo.getDocument.mockResolvedValue({ ...doc, vault_id: null });
    move.mockClear();
    const paper = await service.removeDocument(fakeClient(), { accountId: "a1", documentId: "d1" });
    expect(move).not.toHaveBeenCalled();
    expect(paper.trashed).toBe(false);
  });

  it("the Trash knows a treasury document and how to restore it", () => {
    expect(trash.KINDS.treasury).toMatchObject({ table: "treasury_account_document", parentPk: "treasury_account_id", moduleKey: "MOD-09" });
  });
});

describe("TF-07: a mandate cannot end before it starts", () => {
  it("refuses To before From on add and on edit", async () => {
    jest.spyOn(repo, "get").mockResolvedValue(ACC);
    await expect(service.addSignatory(fakeClient(), { accountId: "a1", full_name: "A", effective_from: "2026-12-15", effective_to: "2026-12-01" }))
      .rejects.toThrow("Effective To cannot be before Effective From.");
    jest.spyOn(repo, "getSignatory").mockResolvedValue({ signatory_id: "s1", treasury_account_id: "a1", effective_from: "2026-12-15", effective_to: null });
    await expect(service.updateSignatory(fakeClient(), { accountId: "a1", signatoryId: "s1", patch: { effective_to: "2026-01-01" } }))
      .rejects.toMatchObject({ code: "BAD_DATES" });
  });
});

describe("T-02: the chips count the whole register", () => {
  it("counts every account by category in one query", async () => {
    const c = fakeClient({ answers: { "GROUP BY category_id": [{ category_id: "c1", n: 23 }, { category_id: null, n: 2 }] } });
    expect(await service.summary(c)).toEqual({ total: 25, by_category: { c1: 23 }, uncategorised: 2 });
  });
});

describe("D4: reconciliation is read by the same people as the 360", () => {
  it("mounts the wider read on every reconciliation route", () => {
    expect(read("src/modules/master/reconciliation/reconciliation.routes.js"))
      .toMatch(/router\.use\(require\("\.\.\/treasury_account\/treasury_account\.access"\)\.requireTreasuryReader\)/);
  });
});

describe("D4: the assistant and ⌘K read the same way", () => {
  const cache = require("../../src/shared/cache/identity-cache");
  const access = require("../../src/modules/master/treasury_account/treasury_account.access");

  it("reachFor: edit on Treasury or view on Journals is wide, view alone is not", async () => {
    const grants = { "MOD-09": [{ can_read: true, can_update: false }], "MOD-55": [] };
    jest.spyOn(cache, "getGrants").mockImplementation(async (_c, { module }) => grants[module] || []);
    expect(await access.reachFor({}, { user_id: "u", role_ids: ["r"] })).toEqual({ wide: false });
    grants["MOD-55"] = [{ can_read: true }];
    expect(await access.reachFor({}, { user_id: "u", role_ids: ["r"] })).toEqual({ wide: true });
    expect(await access.reachFor({}, { is_ceo: true })).toEqual({ wide: true });
    expect(await access.reachFor({}, null)).toEqual({ wide: false });
  });

  it("the search provider restricts by that reach and fails closed", async () => {
    const provider = require("../../src/modules/master/treasury_account/treasury_account.search");
    expect(typeof provider.prepare).toBe("function");
    const sql = [];
    const c = { query: async (q) => { sql.push(q); return { rows: [] }; } };
    expect(await provider.search(c, { folded: "afri", limit: 5, fuzzy: false, context: null })).toEqual([]);
    expect(sql).toHaveLength(0);
    await provider.search(c, { folded: "afri", limit: 5, fuzzy: false, context: { wide: false } });
    expect(sql[0]).toMatch(/AND \(false\)/);
  });

  it("the assistant's reads cut a narrow reader to the picker and refuse the lines", async () => {
    const ai = require("../../src/modules/master/treasury_account/treasury_account.ai");
    jest.spyOn(cache, "getGrants").mockImplementation(async (_c, { module }) => (module === "MOD-09" ? [{ can_read: true, can_update: false }] : []));
    jest.spyOn(service, "get").mockResolvedValue({ ...ACC, account_number: "123", opening_balance: 5 });
    const list = Object.assign([{ ...ACC, iban: "CM21" }], { total: 1, limit: 50, offset: 0 });
    jest.spyOn(service, "list").mockResolvedValue(list);
    const caller = { user_id: "u", role_ids: ["sales"], is_ceo: false };
    const got = await ai.getForReader(fakeClient(), "a1", caller);
    expect(got).not.toHaveProperty("account_number");
    expect(got).not.toHaveProperty("opening_balance");
    const rows = await ai.listForReader(fakeClient(), {}, caller);
    expect(rows[0]).not.toHaveProperty("iban");
    expect(rows.total).toBe(1);
    await expect(ai.linesForReader(fakeClient(), { treasury_account_id: "a1" }, caller)).rejects.toMatchObject({ code: "TREASURY_READ_DENIED" });
    const ceo = await ai.getForReader(fakeClient(), "a1", { user_id: "c", is_ceo: true });
    expect(ceo.account_number).toBe("123");
  });

  /**
   * The same rule on the bank's papers (31/12/2026). Every route of Reconciliation
   * has it; the assistant's look-ups and drafts there asked for the module only.
   */
  it("through the assistant, a statement, a reconciliation and a cash count are read by who keeps the books", async () => {
    const reconciliation = require("../../src/modules/master/reconciliation/reconciliation.service");
    const { buildExecutorMap } = require("../../src/services/ai/action-registrar");
    const run = buildExecutorMap();
    const id = "11111111-1111-4111-8111-111111111111";
    const papers = { list_bank_statements: "listStatements", list_reconciliations: "listReconciliations", list_cash_counts: "listCashCounts", get_bank_statement: "getStatement" };
    const asked = (key) => ({ client: fakeClient(), payload: key === "get_bank_statement" ? { statement_id: id } : { treasury_account_id: id } });
    jest.spyOn(cache, "getGrants").mockImplementation(async (_c, { module }) => (module === "MOD-09" ? [{ can_read: true, can_update: false }] : []));
    for (const [key, method] of Object.entries(papers)) {
      const opened = jest.spyOn(reconciliation, method).mockResolvedValue([{ statement_id: id }]);
      await expect(run[key]({ ...asked(key), user: { user_id: "u", role_ids: ["sales"], is_ceo: false } })).rejects.toMatchObject({ code: "TREASURY_READ_DENIED", status: 403 });
      expect(opened).not.toHaveBeenCalled();
      await run[key]({ ...asked(key), user: { user_id: "c", role_ids: [], is_ceo: true } });
      expect(opened).toHaveBeenCalledTimes(1);
      // Of no account, it would say there are none.
      if (key !== "get_bank_statement") await expect(run[key]({ ...asked(key), payload: {}, user: { user_id: "c", role_ids: [], is_ceo: true } })).rejects.toMatchObject({ code: "WHICH_ONE" });
    }
  });

  /**
   * The register sorts by the day an account was last changed (owner, 30/12/2026).
   * A picker is not told that day, and its order would tell it.
   */
  it("neither the picker nor the assistant puts the accounts in the order they were changed", async () => {
    const ai = require("../../src/modules/master/treasury_account/treasury_account.ai");
    const controller = require("../../src/modules/master/treasury_account/treasury_account.controller");
    const grants = { "MOD-09": [{ can_read: true, can_update: false }] };
    jest.spyOn(cache, "getGrants").mockImplementation(async (_c, { module }) => grants[module] || []);
    const list = jest.spyOn(service, "list").mockResolvedValue(Object.assign([{ ...ACC, changed_at: "2027-01-16" }], { total: 1, limit: 50, offset: 0 }));
    const user = { user_id: "u", role_ids: ["sales"], is_ceo: false };
    const query = { q: "afri", sort: "changed_at", dir: "desc" };
    const asked = async () => {
      let rows;
      const db = (fn) => fn(fakeClient());
      await new Promise((done, failed) => controller.list({ user, query, tenantDb: db, identityDb: db }, { set() { return this; }, json: (body) => { rows = body.data; done(); } }, failed));
      const [, byPage] = list.mock.calls.at(-1);
      const told = await ai.listForReader(fakeClient(), query, user);
      return [[byPage, rows[0]], [list.mock.calls.at(-1)[1], told[0]]];
    };
    for (const [params, row] of await asked()) {
      expect(params).toMatchObject({ q: "afri", sort: undefined });
      expect(row).not.toHaveProperty("changed_at");
    }
    // The people who keep the books see the day, and sort by it.
    grants["MOD-55"] = [{ can_read: true }];
    for (const [params, row] of await asked()) {
      expect(params).toMatchObject({ sort: "changed_at" });
      expect(row).toHaveProperty("changed_at");
    }
  });
});
