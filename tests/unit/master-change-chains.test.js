"use strict";
/**
 * D1 (owner, 14/12/2026): a governed master-data change on a client, a supplier
 * or a corporate entity is decided by the register's approval chain in
 * Control · Approval Chains, not by the register's `approve` grant that no
 * default role held (audit A-03). In TEST it applies at once.
 *
 * These pin the pieces that decide what is raised, what the approval says, and
 * who may decide it. The migration and seed are read as source, the same way
 * the other seed guards are.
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
const changeRequest = require("../../src/modules/master/_shared/change-request.service");
const executor = require("../../src/services/workflow/executor");
const { roleDecides, ROLE_DECIDES } = require("../../src/modules/workflow/approval-permission");

const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

/** A client that answers by the shape of the SQL it is sent. */
function fakeClient(answers = {}) {
  const calls = [];
  return {
    calls,
    async query(text, params) {
      calls.push({ text, params });
      for (const [re, rows] of Object.entries(answers)) {
        if (new RegExp(re).test(text)) return { rows: typeof rows === "function" ? rows(params) : rows };
      }
      if (/^\s*INSERT INTO party_change_request/.test(text)) {
        return { rows: [{ change_request_id: "cr1", change_type: params && params[2] }] };
      }
      return { rows: [] };
    },
  };
}

describe("what the approval says (A-04, A-05)", () => {
  it("names the change from and to, in words", () => {
    expect(changeRequest.describe("STATUS", { registration_status: "ACTIVE" }, { registration_status: "DRAFT" }))
      .toBe("Status: Draft to Active");
    expect(changeRequest.describe("LEGAL_NAME", { legal_name: "Probe SARL" }, { legal_name: "Probe" }))
      .toBe("Legal name: Probe to Probe SARL");
    expect(changeRequest.describe("TAX_REGISTRATION", { number: "M0123" }, { kind: "niu", number: "M0001" }))
      .toBe("NIU: M0001 to M0123");
    expect(changeRequest.describe("MERGE", { loser_id: "x" }, {}, { loser_name: "Probe Old" }))
      .toBe("Merge Probe Old into this record");
  });

  it("never names a change with an em dash", () => {
    for (const t of Object.keys(changeRequest.CHANGE_LABEL)) {
      expect(changeRequest.describe(t, {}, {})).not.toMatch(/—/);
    }
  });
});

describe("an Edit sends only what it changes (F-04)", () => {
  it("an unchanged sensitive value raises nothing", () => {
    const patch = { legal_name: "Probe", credit_limit: 1000, email: "a@b.cm" };
    const out = changeRequest.splitSensitive(patch, { legal_name: "Probe", credit_limit: "1000" });
    expect(out).toEqual([]);
    expect(patch).toEqual({ email: "a@b.cm" });
  });

  it("each changed sensitive value is its own request", () => {
    const patch = { legal_name: "Probe SARL", credit_limit: 5000, registration_status: "ACTIVE" };
    const out = changeRequest.splitSensitive(patch, { legal_name: "Probe", credit_limit: 1000, registration_status: "DRAFT" });
    expect(out.map((x) => x.changeType)).toEqual(["LEGAL_NAME", "CREDIT_LIMIT", "STATUS"]);
    expect(patch).toEqual({});
  });

  it("is_active is a status change, not a silent write (F-03)", () => {
    const patch = { is_active: false };
    const out = changeRequest.splitSensitive(patch, { is_active: true });
    expect(out).toEqual([{ changeType: "STATUS", payload: { registration_status: "DEACTIVATED" } }]);
    expect(patch.is_active).toBeUndefined();
  });
});

describe("a NIU typed in Edit lands on the registration row (F-08)", () => {
  it("a new number upserts the existing row of that kind", async () => {
    const c = fakeClient({ "FROM party_registration": [{ registration_id: "r1", kind: "NIU", number: "M0001", country_code: "CM" }] });
    const patch = { niu: "M0123", rccm: "" };
    const out = await changeRequest.registrationChanges(c, { kind: "client", partyId: "p1", patch });
    expect(out).toEqual([{ changeType: "TAX_REGISTRATION", targetTable: "party_registration", targetId: "r1", payload: { number: "M0123" } }]);
    expect(patch).toEqual({});
  });

  it("the same number raises nothing", async () => {
    const c = fakeClient({ "FROM party_registration": [{ registration_id: "r1", kind: "NIU", number: "M0001" }] });
    const out = await changeRequest.registrationChanges(c, { kind: "client", partyId: "p1", patch: { niu: "M0001" } });
    expect(out).toEqual([]);
  });
});

describe("raise", () => {
  beforeEach(() => executor.start.mockClear());

  it("opens the request on the register's own event, with a fallback that keeps it listed", async () => {
    const c = fakeClient({ "^SELECT \\* FROM client_master\\b": [{ client_id: "p1", name: "Probe", registration_status: "DRAFT" }] });
    const out = await changeRequest.raise(c, {
      kind: "client", partyId: "p1", changeType: "STATUS", payload: { registration_status: "ACTIVE" }, actor: { user_id: "u1" },
    });
    expect(out.pending).toBe(true);
    const [, arg] = executor.start.mock.calls[0];
    expect(arg.eventTypeKey).toBe("client.change_requested");
    expect(arg.entityRef).toBe("party_change:cr1");
    expect(arg.fallback).toMatchObject({ moduleKey: "MOD-03", label: "Client · Probe · Status: Draft to Active" });
  });

  it("a second status change on the same record waits its turn", async () => {
    const c = fakeClient({
      "^SELECT \\* FROM supplier_master\\b": [{ supplier_id: "p1", name: "Probe" }],
      "SELECT change_request_id FROM party_change_request": [{ change_request_id: "old" }],
    });
    await expect(changeRequest.raise(c, {
      kind: "supplier", partyId: "p1", changeType: "STATUS", payload: { registration_status: "ACTIVE" },
    })).rejects.toMatchObject({ code: "CHANGE_ALREADY_PENDING", status: 409 });
  });

  it("a register whose company switched approval off applies at once", async () => {
    const c = fakeClient({ "SELECT approval_needed FROM event_type": [{ approval_needed: false }] });
    const entities = require("../../src/modules/master/corporate_entity/corporate_entity.service");
    const spy = jest.spyOn(entities, "applyStatus").mockResolvedValue({ entity_id: "e1", status: "ACTIVE" });
    const out = await changeRequest.raise(c, {
      kind: "corporate_entity", partyId: "e1", changeType: "STATUS", payload: { registration_status: "ACTIVE" },
    });
    expect(out).toEqual({ entity_id: "e1", status: "ACTIVE" });
    expect(executor.start).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("the service is the only list of what may be requested", () => {
  it("refuses a change type nobody governs", async () => {
    const c = fakeClient();
    await expect(changeRequest.raise(c, { kind: "client", partyId: "p1", changeType: "DROP_TABLE" }))
      .rejects.toMatchObject({ code: "BAD_CHANGE" });
  });
});

describe("the environment is the schema, so an AI edit in LIVE is governed too", () => {
  it("reads current_schema when the caller did not say", async () => {
    const c = fakeClient({ "current_schema": [{ s: "live", current_schema: "live" }] });
    expect(await changeRequest.envOf(c)).toBe("live");
    expect(await changeRequest.envOf(c, "test")).toBe("test");
  });
});

describe("who decides (D1)", () => {
  const task = { onChain: true, assignedRoleId: "r-ceo", moduleKey: "MOD-03" };

  it("the role a chain step names decides a master-data change without the approve grant", () => {
    expect(roleDecides(task, { role_ids: ["r-ceo"] })).toBe(true);
    expect(roleDecides(task, { role_ids: ["r-ops"] })).toBe(false);
  });

  it("only for the three registers and Treasury (D2 of the money audit), and only on a chain", () => {
    expect([...ROLE_DECIDES].sort()).toEqual(["MOD-01", "MOD-03", "MOD-04", "MOD-09"]);
    expect(roleDecides({ ...task, moduleKey: "MOD-07" }, { role_ids: ["r-ceo"] })).toBe(false);
    expect(roleDecides({ ...task, onChain: false }, { role_ids: ["r-ceo"] })).toBe(false);
  });

  it("the requester is never the one who approves, the CEO excepted and logged", () => {
    const request = { requested_by: "u1" };
    expect(() => changeRequest.assertNotRequester(request, { user_id: "u1" })).toThrow(/someone else must approve/);
    expect(changeRequest.assertNotRequester(request, { user_id: "u1", is_ceo: true })).toBe(true);
    expect(changeRequest.assertNotRequester(request, { user_id: "u2" })).toBe(false);
  });

  it("raising takes the register's edit grant, deciding is the chain's", () => {
    for (const f of ["client_master/client_master.routes.js", "supplier_master/supplier_master.routes.js"]) {
      const src = read(`src/modules/master/${f}`);
      for (const verb of ["block", "unblock", "verify", "merge"]) {
        const line = src.split("\n").find((l) => new RegExp(`"/:id/${verb}"`).test(l));
        expect(line).toMatch(/"edit"/);
      }
      expect(src).toMatch(/change-requests\/:crid\/approve"[^\n]*"view"/);
    }
  });
});

describe("migration 15270 and seed 90991", () => {
  const mig = read("migrations/tenant/15270_master_data_changes_through_chains.sql");
  const seed = read("migrations/seeds/90991_seed_master_data_change_chains.sql");

  it("lets a corporate entity and Verify / Block / Unblock be requested, and carries the from and the summary", () => {
    // The CHECKs go; the service holds the list (no constraint on an existing table above 13791).
    expect(mig).toMatch(/^ALTER TABLE party_change_request DROP CONSTRAINT IF EXISTS party_change_request_change_type_check;/m);
    for (const t of ["VERIFY", "BLOCK", "UNBLOCK", "STATUS", "MERGE"]) expect(changeRequest.CHANGE_LABEL[t]).toBeTruthy();
    expect(Object.keys(changeRequest.KIND)).toEqual(["client", "supplier", "corporate_entity", "treasury_account"]);
    expect(mig).toMatch(/ADD COLUMN IF NOT EXISTS previous jsonb/);
    expect(mig).toMatch(/ADD COLUMN IF NOT EXISTS summary\s+text/);
    expect(mig).toMatch(/-- DOWN/i);
  });

  it("seeds one event per register, and a CEO chain only where the company has none", () => {
    for (const k of ["client.change_requested", "supplier.change_requested", "corporate_entity.change_requested"]) {
      expect(seed).toContain(`'${k}'`);
    }
    expect(seed).toMatch(/ON CONFLICT[^;]*DO NOTHING/);
    expect(seed).toMatch(/NOT EXISTS/);
    expect(seed).toMatch(/live\.role/);
  });
});
