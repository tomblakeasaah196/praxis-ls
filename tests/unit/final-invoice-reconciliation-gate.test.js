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

function fakeClient({ status = null, setting = null } = {}) {
  return {
    async query(sql) {
      if (/FROM dossier_reconciliation WHERE dossier_id/.test(sql)) return { rows: status ? [{ reconciliation_id: UUID(90), status }] : [] };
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
    details: { status: said, dossier_id: DOSSIER },
  });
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
  expect(waiting).toEqual({ status: "SUBMITTED", why_not: expect.stringContaining("is with Finance") });
  await expect(gate({ status: "SUBMITTED" })).rejects.toMatchObject({ message: waiting.why_not });
  expect(await standing({ status: "SETTLED" })).toEqual({ status: "SETTLED", why_not: null });
});
