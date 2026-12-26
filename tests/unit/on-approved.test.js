"use strict";
/** Approval dispatcher (BUILD_CONVENTIONS §2/§5). */
const onApproved = require("../../src/services/workflow/on-approved");

describe("on-approved dispatcher", () => {
  afterEach(() => onApproved._handlers.clear());

  it("routes an entity_ref to its registered handler with parsed id", async () => {
    const seen = [];
    onApproved.register("invoice", async (client, { id, entityRef }) => {
      seen.push({ id, entityRef });
      return { posted: true };
    });
    const r = await onApproved.dispatch({}, "invoice:abc-123", {
      user_id: "u1",
    });
    expect(r.dispatched).toBe(true);
    expect(r.result).toEqual({ posted: true });
    expect(seen).toEqual([{ id: "abc-123", entityRef: "invoice:abc-123" }]);
  });

  it("asks the last approver of a paper they sign, and hands their answer to its handler", async () => {
    const handler = jest.fn(async () => "done");
    onApproved.register("signed_paper", handler, { atomic: true });
    onApproved.registerLast("signed_paper", async (_c, { id, proof }) => ({ id, proof }));
    expect(await onApproved.confirmLast({}, "signed_paper:p1", { actor: {}, proof: "yes" })).toEqual({ id: "p1", proof: "yes" });
    expect(await onApproved.confirmLast({}, "invoice:p1", { proof: "yes" })).toBeNull();
    await onApproved.dispatch({}, "signed_paper:p1", { user_id: "u1" }, { signing: "s" });
    expect(handler).toHaveBeenCalledWith({}, { id: "p1", entityRef: "signed_paper:p1", actor: { user_id: "u1" }, signing: "s" });
  });

  it("asks only where the question can undo the decision it interrupts", () => {
    onApproved.register("raw_begin", async () => {});
    expect(() => onApproved.registerLast("raw_begin", async () => {})).toThrow(/atomic/);
  });

  it("is a no-op when no handler is registered", async () => {
    const r = await onApproved.dispatch({}, "widget:1");
    expect(r.dispatched).toBe(false);
  });
});
