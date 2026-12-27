"use strict";

/**
 * §2.7 — a reason releases the check in front of the client's bill, and that is
 * no ordinary edit.
 *
 * `pricing_override` lets an invoice bill what the accepted quotation does not
 * cover. It shipped needing only `edit`, so anyone who could touch a line could
 * release the control. Now the service weighs it once it has compared the lines
 * (E2E-117), with the authority of whoever is saving, and it can only do that
 * when it is told: these are the places that tell it. What it does with the
 * answer is in tests/integration/quotation-rate-and-vat.test.js.
 */

const mockHolds = jest.fn();
jest.mock("../../src/middleware/rbac", () => ({ ...jest.requireActual("../../src/middleware/rbac"), holdsAuthority: (...asked) => mockHolds(...asked) }));

const service = require("../../src/modules/finance/final_invoice/final_invoice.service");
const controller = require("../../src/modules/finance/final_invoice/final_invoice.controller");

const REASON = { reason: "Two more boxes, agreed by phone" };

describe("whoever saves an invoice: may they approve one?", () => {
  /** Saves through the route's own handler, and answers what the service was told. */
  async function saving(handler, method, body) {
    const said = jest.spyOn(service, method).mockResolvedValue({ invoice_id: "x" });
    const order = [];
    mockHolds.mockImplementation(async () => { order.push("authority"); return holds; });
    const req = { body, params: { id: "x" }, user: { user_id: "u" }, tenantDb: async (fn) => { order.push("record"); return fn({}); } };
    const failed = await new Promise((resolve) => {
      const res = { status: () => res, json: () => resolve(null) };
      controller[handler](req, res, resolve);
    });
    const told = said.mock.calls.map((c) => c[1]);
    said.mockRestore();
    return { failed, told, order, req };
  }
  let holds;

  it.each([["create", "createDraft"], ["update", "updateDraft"]])("is asked on %s and given to the service, whatever the reason", async (handler, method) => {
    for (holds of [true, false]) {
      const { failed, told, order, req } = await saving(handler, method, { lines: [], pricing_override: REASON });
      expect(failed).toBeNull();
      expect(told).toEqual([expect.objectContaining({ approves: holds, pricingOverride: REASON })]);
      expect(mockHolds).toHaveBeenLastCalledWith(req, "MOD-51", "approve", "APPROVER");
      // Never inside the record's own connection: a request holds one at a time.
      expect(order).toEqual(["authority", "record"]);
    }
  });

  it("is known without a reason too: the refusal says whether they may write one", async () => {
    holds = true;
    const { told } = await saving("update", "updateDraft", { lines: [] });
    expect(told).toEqual([expect.objectContaining({ approves: true, pricingOverride: null })]);
  });

  it("saves nothing when it cannot be read", async () => {
    mockHolds.mockReset();
    const said = jest.spyOn(service, "updateDraft").mockResolvedValue({});
    const failed = await new Promise((resolve) => {
      mockHolds.mockRejectedValue(new Error("no connection"));
      controller.update({ body: {}, params: { id: "x" }, user: { user_id: "u" }, tenantDb: (fn) => fn({}) }, { json: resolve }, resolve);
    });
    expect(failed).toMatchObject({ message: "no connection" });
    expect(said).not.toHaveBeenCalled();
    said.mockRestore();
  });
});

describe("the assistant cannot release the guard (§2.7)", () => {
  const ai = require("../../src/modules/finance/final_invoice/final_invoice.ai");
  const update = ai.writes.find((w) => w.key === "update_final_invoice");

  it("refuses a pricing_override outright rather than forwarding it", async () => {
    // The AI surface carries one flat permission and no capability layer, so
    // who is giving the reason cannot be said here. Refusing is the honest
    // answer — not quietly accepting on `edit`.
    await expect(
      Promise.resolve().then(() =>
        update.service({}, { invoice_id: "x", pricing_override: { reason: "because" } }, {}),
      ),
    ).rejects.toMatchObject({ code: "OVERRIDE_NOT_VIA_AI", status: 403 });
  });

  it("still carries the ordinary edit through", async () => {
    const svc = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const spy = jest.spyOn(svc, "updateDraft").mockResolvedValue({ ok: true });
    await update.service({}, { invoice_id: "x", lines: [] }, { user_id: "u" });
    expect(spy).toHaveBeenCalled();
    // The dropped field must not reappear under its service-side name.
    expect(spy.mock.calls[0][1]).not.toHaveProperty("pricingOverride");
    spy.mockRestore();
  });
});
