"use strict";

/**
 * The costing sheet after the end-to-end test of 17/12/2026.
 *
 * E2E-01  A sheet saved straight after Suggest Charges was refused with
 *         "Lines: expected number, received string". The validator now reads
 *         a numeric string as the number it says; anything else still fails.
 * E2E-02  No validator, no Validate step (owner decision). Submitting puts the
 *         costing straight into the `costing.submitted` approval chain. A
 *         costing the old flow left SUBMITTED_FOR_VALIDATION is submitted the
 *         same way, its validation task closed. A chain that refuses it
 *         rejects it, rather than leaving it waiting with nothing to decide.
 * E2E-10  A disbursement keeps the tax code its VAT rate was picked as, so the
 *         sheet shows back exactly the code chosen.
 *
 * DB-free: the service runs against a stub client.
 */

jest.mock("../../src/services/documents/numbering.service", () => ({
  allocate: jest.fn(async () => ({ number: "CST-2026-0050" })),
  companyToday: jest.fn(async () => "2026-12-31"),
}));
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn(async () => ({ autoApproved: false })),
  closeForEntity: jest.fn(async () => 1),
}));
jest.mock("../../src/services/workflow/on-approved", () => ({ register: jest.fn(), registerReject: jest.fn() }));
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({
  snapshotOnto: jest.fn(),
  forDossier: jest.fn(async () => null),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(),
  audit: jest.fn(),
  resolveActorId: jest.fn(async (_c, userId) => userId || null),
}));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({
  signInternal: jest.fn(async () => ({ signature_id: "sig-1" })),
}));
jest.mock("../../src/modules/vault/document_signature/signing-proof.service", () => ({
  settle: jest.fn(async () => ({ assurance: "AES_PASSKEY" })),
}));
jest.mock("../../src/services/signatures/presets", () => ({
  resolveMenu: jest.fn(async () => ({ cards: [{ preset_code: "STAMP" }], default: "STAMP" })),
}));

const executor = require("../../src/services/workflow/executor");
const { runAfterCommit } = require("../../src/shared/db/tx");
const AFTER = Symbol.for("praxis.tx.after");
const asks = require("../../src/modules/costing/costing_request/costing_request.service");
const onApproved = require("../../src/services/workflow/on-approved");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const templateSvc = require("../../src/modules/documents/template/template.service");
const service = require("../../src/modules/costing/costing/costing.service");
const validator = require("../../src/modules/costing/costing/costing.validator");

// What the service registered when it loaded, kept before beforeEach clears it.
const rejectHooks = onApproved.registerReject.mock.calls.slice();

const ID = "11111111-1111-1111-1111-111111111111";
const ACTOR = { user_id: "33333333-3333-3333-3333-333333333333" };

/** Answers the reads `setStatus` makes and records every UPDATE it writes. */
function stubClient({ status = "DRAFT", validatorId = null } = {}) {
  const state = {
    row: {
      costing_id: ID, dossier_id: "22222222-2222-2222-2222-222222222222", status,
      validator_id: validatorId, validated_by: null, doc_number: null,
      currency: "XAF", exchange_rate_to_xaf: 1, total_ttc_xaf: 1192.5,
    },
    updates: [],
    statements: [],
  };
  state.query = async (text, params) => {
    state.statements.push({ text, params });
    if (/^UPDATE costing\b/i.test(text.trim())) {
      state.updates.push({ text, params });
      const patch = {};
      const sets = text.match(/SET (.*) WHERE/i);
      if (sets) {
        sets[1].split(",").forEach((frag, i) => {
          const col = frag.split("=")[0].trim().replace(/"/g, "");
          if (params && i < params.length) patch[col] = params[i];
        });
      }
      return { rows: [{ ...state.row, ...patch, status: params.includes("SUBMITTED_FOR_APPROVAL") ? "SUBMITTED_FOR_APPROVAL" : state.row.status }] };
    }
    if (/FROM costing\b/i.test(text)) return { rows: [state.row] };
    if (/costing_line/i.test(text)) return { rows: [] };
    if (/FROM dossier_visible\b/i.test(text)) return { rows: [{ entity_id: "e-1" }] };
    return { rows: [] };
  };
  return state;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(templateSvc, "loadRecord").mockResolvedValue({ entity_id: "e-1", data: {} });
});
afterEach(() => jest.restoreAllMocks());

describe("E2E-02: Submit puts the costing straight into its approval chain", () => {
  test.each(["SUBMIT_APPROVAL", "SUBMIT_VALIDATION"])(
    "%s from DRAFT: waiting for approval, chain opened, no validator and no signature asked",
    async (to) => {
      const c = stubClient({ status: "DRAFT", validatorId: null });
      await service.setStatus(c, { id: ID, to, actor: ACTOR });
      // No NO_VALIDATOR refusal, no proof: a submission is a hand-off.
      expect(signingProof.settle).not.toHaveBeenCalled();
      const update = c.updates[0];
      expect(update.params).toContain("SUBMITTED_FOR_APPROVAL");
      expect(update.params).not.toContain("SUBMITTED_FOR_VALIDATION");
      // The Costing chain opens, with the fallback decision for a tenant that
      // has none bound.
      expect(executor.start).toHaveBeenCalledTimes(1);
      expect(executor.start.mock.calls[0][1]).toMatchObject({
        eventTypeKey: "costing.submitted",
        entityRef: `costing:${ID}`,
        fallback: expect.objectContaining({ moduleKey: "MOD-46" }),
      });
      // Nobody "validated" it: those columns are not written any more.
      expect(update.text).not.toMatch(/validated_by|validated_at/);
    },
  );

  test("a costing the old flow left with its validator is submitted on, its validation task closed", async () => {
    const c = stubClient({ status: "SUBMITTED_FOR_VALIDATION", validatorId: "v-1" });
    await service.setStatus(c, { id: ID, to: "SUBMIT_APPROVAL", actor: ACTOR });
    expect(signingProof.settle).not.toHaveBeenCalled();
    expect(executor.closeForEntity).toHaveBeenCalledWith(c, `costing:${ID}`, expect.objectContaining({ note: expect.stringMatching(/validation step was retired/) }));
    // Closed BEFORE the chain opens, or the chain's idempotency guard would
    // see the validation task and open nothing.
    expect(executor.closeForEntity.mock.invocationCallOrder[0]).toBeLessThan(executor.start.mock.invocationCallOrder[0]);
    expect(executor.start).toHaveBeenCalledTimes(1);
  });

  test("a second Submit is refused rather than opening a second chain", async () => {
    const c = stubClient({ status: "SUBMITTED_FOR_APPROVAL" });
    await expect(service.setStatus(c, { id: ID, to: "SUBMIT_APPROVAL", actor: ACTOR }))
      .rejects.toMatchObject({ code: "ALREADY_SUBMITTED" });
    expect(c.updates).toHaveLength(0);
    expect(executor.start).not.toHaveBeenCalled();
  });

  test("a chain that refuses the costing rejects it", () => {
    // Registered at load: without it the sheet sat waiting with no task left.
    expect(rejectHooks).toContainEqual(["costing", expect.any(Function)]);
  });

  test("approving still needs the approver's own confirmation", async () => {
    const c = stubClient({ status: "SUBMITTED_FOR_APPROVAL" });
    await service.setStatus(c, { id: ID, to: "APPROVE", actor: ACTOR, proof: { otp_code: "123456" } });
    expect(signingProof.settle).toHaveBeenCalledTimes(1);
  });

  test("the approval is what sends the costing to Sales; nothing else does (COST-5)", async () => {
    const sent = jest.spyOn(asks, "costingApproved").mockResolvedValue(null);
    await service.setStatus(stubClient(), { id: ID, to: "SUBMIT_APPROVAL", actor: ACTOR });
    expect(sent).not.toHaveBeenCalled();
    const c = stubClient({ status: "SUBMITTED_FOR_APPROVAL" });
    await service.setStatus(c, { id: ID, to: "APPROVE", actor: ACTOR, viaChain: true });
    expect(sent).not.toHaveBeenCalled(); // the stub answers a savepoint, so a transaction is open
    await runAfterCommit({ query: () => Promise.reject(new Error("25P01")), [AFTER]: c[AFTER] });
    expect(sent).toHaveBeenCalledWith(c, { costingId: ID, actor: ACTOR });
    sent.mockRestore();
  });
});

describe("E2E-01: the costing validator reads numeric text as numbers", () => {
  const line = {
    label: "Terminal Handling",
    qty: "1",
    unit_cost: "254866",
    is_disbursement: true,
    upstream_vat_rate_percent: "19.25",
    upstream_vat_amount: "49061.71",
  };

  test("a sheet saved straight after Suggest Charges passes, with numbers", () => {
    const r = validator.schemas.update.safeParse({ lines: [line] });
    expect(r.success).toBe(true);
    expect(r.data.lines[0]).toMatchObject({
      qty: 1, unit_cost: 254866, upstream_vat_rate_percent: 19.25, upstream_vat_amount: 49061.71,
    });
  });

  test("text that is not a number is still refused", () => {
    expect(validator.schemas.update.safeParse({ lines: [{ ...line, upstream_vat_rate_percent: "abc" }] }).success).toBe(false);
    expect(validator.schemas.update.safeParse({ lines: [{ ...line, qty: "" }] }).success).toBe(false);
  });

  test("a line without the optional numbers still passes", () => {
    expect(validator.schemas.update.safeParse({ lines: [{ label: "Hand typed" }] }).success).toBe(true);
  });
});

describe("E2E-10: a disbursement keeps the code its VAT was picked as", () => {
  const CODE = "44444444-4444-4444-4444-444444444444";

  async function saveLine(l) {
    const c = stubClient({ status: "DRAFT" });
    await service.updateDraft(c, { id: ID, lines: [l], actor: ACTOR });
    const insert = c.statements.find((s) => /INSERT INTO "?costing_line"?/i.test(s.text));
    const cols = insert.text.match(/\(([^)]*)\)\s*VALUES/i)[1].split(",").map((x) => x.trim().replace(/"/g, ""));
    return Object.fromEntries(cols.map((col, i) => [col, insert.params[i]]));
  }

  test("the code is stored beside the rate", async () => {
    const row = await saveLine({ label: "THC", qty: 1, unit_cost: 100000, is_disbursement: true, upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: CODE });
    expect(row.upstream_vat_tax_code_id).toBe(CODE);
    expect(Number(row.upstream_vat_rate_percent)).toBe(0);
  });

  test("a cost of our own keeps it too: its supplier bills us that VAT (16640)", async () => {
    const row = await saveLine({ label: "Truck", qty: 1, unit_cost: 100000, is_disbursement: false, upstream_vat_rate_percent: 19.25, upstream_vat_tax_code_id: CODE });
    expect([row.upstream_vat_tax_code_id, Number(row.upstream_vat_amount)]).toEqual([CODE, 19250]);
  });

  test("No VAT is a 0% rate with no code; a typed amount carries none", async () => {
    expect((await saveLine({ label: "A", qty: 1, unit_cost: 1, is_disbursement: true, upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: null })).upstream_vat_tax_code_id).toBeNull();
    expect((await saveLine({ label: "B", qty: 1, unit_cost: 1, is_disbursement: true, upstream_vat_amount: 5, upstream_vat_tax_code_id: CODE })).upstream_vat_tax_code_id).toBeNull();
  });

  test("the validator accepts the code", () => {
    const r = validator.schemas.update.safeParse({ lines: [{ label: "x", is_disbursement: true, upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: CODE }] });
    expect(r.success).toBe(true);
    expect(r.data.lines[0].upstream_vat_tax_code_id).toBe(CODE);
  });
});
