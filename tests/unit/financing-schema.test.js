"use strict";
/** What a loan is saved from (packages/shared/schemas/financing.js), which the form and the API both use. */
const { financing } = require("@praxis/shared");

const ID = "11111111-1111-4111-8111-111111111111";
const loan = (party) => ({
  entity_id: ID, facility: "TERM_LOAN", party, principal: 1000000, interest_rate: 12, started_on: "2026-01-31", due_on: "2026-12-31",
  remind: { user_ids: [ID], reminders: [{ timing: "ON" }] },
});
const read = (party) => financing.create.safeParse(loan(party));
const said = (r) => r.error.issues.map((i) => i.path.join("."));

describe("a new lender or borrower (INV-40)", () => {
  test("is saved without a phone or an email, whichever way the form leaves the box empty", () => {
    for (const empty of [{ phone: null, email: null }, { phone: "", email: "" }, {}]) {
      const r = read({ kind: "BANK", name: "Example Bank", ...empty });
      expect(r.error).toBeUndefined();
      expect(r.data.party).toMatchObject({ name: "Example Bank", phone: null, email: null });
    }
  });

  test("what is typed is still read: a wrong email is refused on its own box", () => {
    expect(said(read({ kind: "BANK", name: "Example Bank", email: "not an address" }))).toEqual(["party.email"]);
    expect(read({ kind: "BANK", name: "Example Bank", email: "loans@example.test" }).data.party.email).toBe("loans@example.test");
  });

  test("a name is still asked for", () => {
    expect(said(read({ kind: "BANK", name: "", phone: null }))).toEqual(["party.name"]);
  });
});
