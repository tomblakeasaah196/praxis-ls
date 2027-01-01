"use strict";

/**
 * No final invoice on a file whose reconciliation is not settled (owner
 * decision, 28/12/2026: "never"). An invoice bills what the file really cost,
 * with the supplier bills behind it.
 *
 * It used to warn by default (Q18). A company's old `block_final_invoice` value
 * is still in its settings, and changes nothing.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));

const service = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service");

const UUID = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const DOSSIER = UUID(2);
const ACTOR = { user_id: UUID(50) };

/** The file's costing, approved unless a test says otherwise: null is a file that has none. */
const APPROVED = { costing_id: UUID(70), doc_number: "CST-1", status: "APPROVED_LOCKED" };

function fakeClient({ status = null, setting = null, costing = APPROVED } = {}) {
  return {
    async query(sql) {
      if (/FROM dossier_reconciliation WHERE dossier_id/.test(sql)) return { rows: status ? [{ reconciliation_id: UUID(90), status }] : [] };
      if (/FROM costing\s+WHERE dossier_id/.test(sql)) return { rows: costing ? [costing] : [] };
      if (/FROM setting WHERE section/.test(sql)) return { rows: setting ? [{ value: setting }] : [] };
      return { rows: [] };
    },
  };
}
const gate = (facts) => service.invoiceGateFor(fakeClient(facts), { dossierId: DOSSIER, actor: ACTOR });

it.each([
  [null, "OPEN", "Operations sends it to Finance"],
  ["OPEN", "OPEN", "Operations sends it to Finance"],
  ["SUBMITTED", "SUBMITTED", "is with Finance"],
])("a sheet that is %s refuses the invoice and says whose turn it is", async (status, said, words) => {
  await expect(gate({ status })).rejects.toMatchObject({
    code: "RECONCILIATION_UNSETTLED", status: 422,
    message: expect.stringContaining(words),
    details: { status: said, dossier_id: DOSSIER, cause: "RECONCILIATION", costing_id: APPROVED.costing_id },
  });
});

// A reconciliation is made against an approved costing. Without one, sending
// somebody to Operations or to Finance sent them to a page where nothing can be
// done (INV-52).
it.each([
  ["has none", null, "NO_COSTING", "has no costing yet", null],
  ["is a draft", "DRAFT", "COSTING_NOT_APPROVED", "costing is not approved yet", UUID(70)],
  ["waits for its approval", "SUBMITTED_FOR_APPROVAL", "COSTING_NOT_APPROVED", "costing is not approved yet", UUID(70)],
  ["was approved, and somebody asks to change it", "UNLOCK_REQUESTED", "COSTING_NOT_APPROVED", "costing is not approved yet", UUID(70)],
])("a file whose costing %s is refused for that, and the refusal names it", async (_when, costingStatus, cause, words, costingId) => {
  const costing = costingStatus && { ...APPROVED, doc_number: null, status: costingStatus };
  for (const status of [null, "OPEN", "SUBMITTED"]) {
    const refusal = await gate({ status, costing }).catch((e) => e);
    expect(refusal).toMatchObject({
      code: "RECONCILIATION_UNSETTLED", status: 422, message: expect.stringContaining(words),
      details: { dossier_id: DOSSIER, cause, costing_id: costingId },
    });
    expect(refusal.message).not.toMatch(/Operations|Finance/);
  }
});

it("a settled file is invoiced even while its costing is open again: that reopens its sheet by itself", async () => {
  await expect(gate({ status: "SETTLED", costing: null })).resolves.toEqual({ status: "SETTLED" });
});

it("a settled sheet lets the invoice be made", async () => {
  await expect(gate({ status: "SETTLED" })).resolves.toEqual({ status: "SETTLED" });
});

it.each([false, true, "true", undefined])("a company's old setting (%s) opens nothing and closes nothing", async (value) => {
  const setting = { block_final_invoice: value };
  await expect(gate({ status: "SUBMITTED", setting })).rejects.toMatchObject({ code: "RECONCILIATION_UNSETTLED" });
  await expect(gate({ status: "SETTLED", setting })).resolves.toEqual({ status: "SETTLED" });
});

it("the draft form is told before anybody types a line, in the words the refusal uses", async () => {
  const standing = (facts) => service.invoiceStanding(fakeClient(facts), { dossierId: DOSSIER });
  const waiting = await standing({ status: "SUBMITTED" });
  expect(waiting).toEqual({ status: "SUBMITTED", why_not: expect.stringContaining("is with Finance"), cause: "RECONCILIATION", costing_id: APPROVED.costing_id });
  await expect(gate({ status: "SUBMITTED" })).rejects.toMatchObject({ message: waiting.why_not });
  expect(await standing({ status: "SETTLED" })).toEqual({ status: "SETTLED", why_not: null, cause: null, costing_id: null });
});
