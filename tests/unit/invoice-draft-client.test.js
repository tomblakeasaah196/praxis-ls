/**
 * A draft invoice's client can be swapped, never removed.
 *
 * Edit Invoice Draft no longer offers "No client" to a draft that has one; the
 * API is the enforcement, so a null client on an update stays a 422 and an
 * absent client still means "leave it as it is".
 */
"use strict";

const { finalInvoice } = require("@praxis/shared");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("updateDraft: the client", () => {
  test("refuses null", () => {
    expect(finalInvoice.updateDraft.safeParse({ client_id: null }).success).toBe(false);
  });
  test("accepts another client", () => {
    expect(finalInvoice.updateDraft.safeParse({ client_id: ID }).success).toBe(true);
  });
  test("leaves an absent client alone", () => {
    const p = finalInvoice.updateDraft.safeParse({ lines: [] });
    expect(p.success).toBe(true);
    expect(p.data).not.toHaveProperty("client_id");
  });
});
