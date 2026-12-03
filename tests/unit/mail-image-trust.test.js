"use strict";

/**
 * Whose remote images load without asking (§5.6.3, owner decisions of 15 Oct
 * and 3 Dec 2026).
 */
const trust = require("../../src/modules/mail/mail/image-trust.service");

const NONE = { mine: new Set(), parties: new Set(), own: new Set() };
const msg = (over = {}) => ({ direction: "IN", from_address: "someone@stranger.example", auth_verdict: "UNVERIFIED", ...over });

describe("decide", () => {
  test("a stranger is held back", () => {
    expect(trust.decide(msg(), NONE)).toEqual({ trusted: false, reason: null });
  });

  test("a sender this reader trusted, matched without regard to case", () => {
    const found = { ...NONE, mine: new Set(["lola@beautiful-fabrics.com"]) };
    expect(trust.decide(msg({ from_address: "Lola@Beautiful-Fabrics.com" }), found)).toEqual({ trusted: true, reason: "sender" });
  });

  test("a client, supplier or employee in master data", () => {
    const found = { ...NONE, parties: new Set(["ops@maersk.cm"]) };
    expect(trust.decide(msg({ from_address: "ops@maersk.cm" }), found).reason).toBe("party");
  });

  /* B-12 (owner decision 3 Dec 2026): the people a user deals with every day
     had their signature logos held back. Known now includes a saved contact
     person and anybody we have written to. */
  test("a saved contact person at a client, supplier or our own company", () => {
    const found = { ...NONE, contacts: new Set(["jean.mbarga@maersk.cm"]) };
    expect(trust.decide(msg({ from_address: "Jean.Mbarga@Maersk.cm" }), found)).toEqual({ trusted: true, reason: "contact" });
  });

  test("somebody this reader or this mailbox has written to", () => {
    const found = { ...NONE, written: new Set(["ceo@smartlsgroup.com"]) };
    expect(trust.decide(msg({ from_address: "CEO@smartlsgroup.com" }), found)).toEqual({ trusted: true, reason: "written_to" });
  });

  test("the older lookups shape (no contacts, no written) still decides", () => {
    expect(trust.decide(msg(), { mine: new Set(), parties: new Set(), own: new Set() })).toEqual({ trusted: false, reason: null });
  });

  test("our own mailbox domain", () => {
    const found = { ...NONE, own: new Set(["smart-ls.com"]) };
    expect(trust.decide(msg({ from_address: "marie@smart-ls.com" }), found).reason).toBe("own_domain");
  });

  test("anything we sent", () => {
    expect(trust.decide(msg({ direction: "OUT" }), NONE)).toEqual({ trusted: true, reason: "sent" });
  });

  test.each(["SUSPICIOUS", "LIKELY_IMPERSONATION"])(
    "a %s verdict overrides every list: the From line is what a spoofer controls",
    (verdict) => {
      const found = {
        mine: new Set(["ops@maersk.cm"]), parties: new Set(["ops@maersk.cm"]), own: new Set(["maersk.cm"]),
        contacts: new Set(["ops@maersk.cm"]), written: new Set(["ops@maersk.cm"]),
      };
      expect(trust.decide(msg({ from_address: "ops@maersk.cm", auth_verdict: verdict }), found))
        .toEqual({ trusted: false, reason: "held" });
    },
  );

  test("consumer domains can never be 'our own'", () => {
    for (const d of ["gmail.com", "yahoo.fr", "outlook.com", "orange.fr"]) expect(trust.CONSUMER.has(d)).toBe(true);
  });
});

describe("annotate", () => {
  const thread = () => ({
    email_thread_id: "t1",
    email_connection_id: "box-1",
    messages: [
      msg({ from_address: "ops@maersk.cm" }),
      msg({ from_address: "a@gmail.com" }),
      msg({ from_address: "me@smart-ls.com" }),
      msg({ direction: "OUT", from_address: "me@smart-ls.com" }),
      msg({ from_address: "jean.mbarga@maersk.cm" }),
      msg({ from_address: "ceo@smartlsgroup.com" }),
    ],
  });

  const fakeClient = () => ({
    query: jest.fn(async (sql) => {
      if (/FROM email_image_trust/.test(sql)) return { rows: [] };
      if (/client_master/.test(sql)) {
        return { rows: [{ address: "ops@maersk.cm", kind: "party" }, { address: "jean.mbarga@maersk.cm", kind: "contact" }] };
      }
      if (/FROM email_message m/.test(sql)) return { rows: [{ address: "ceo@smartlsgroup.com" }] };
      if (/FROM email_connection/.test(sql)) return { rows: [{ domain: "smart-ls.com" }, { domain: "gmail.com" }] };
      return { rows: [] };
    }),
  });

  test("stamps every message from four batched lookups, never one per message", async () => {
    const client = fakeClient();
    const out = await trust.annotate(client, { user_id: "u1" }, thread());
    expect(out.messages.map((m) => m.image_trust.reason))
      .toEqual(["party", null, "own_domain", "sent", "contact", "written_to"]);
    expect(client.query).toHaveBeenCalledTimes(4);
  });

  test("'written to' asks about this mailbox and this reader, through the indexed recipient expression", async () => {
    const client = fakeClient();
    await trust.annotate(client, { user_id: "u1" }, thread());
    const [sql, params] = client.query.mock.calls.find(([q]) => /FROM email_message m/.test(q));
    // The exact expression 14850 indexes, or the index is never used.
    expect(sql).toContain("(m.to_address || m.cc_address || m.bcc_address) @> ARRAY[a.address::citext]");
    expect(sql).toMatch(/m\.direction = 'OUT'/);
    expect(sql).toMatch(/m\.folder <> 'DRAFTS'/);
    expect(params[1]).toBe("box-1");
    expect(params[2]).toBe("u1");
    // One query for every sender in the conversation, deduplicated and lowercased.
    expect(params[0]).toEqual(["ops@maersk.cm", "a@gmail.com", "me@smart-ls.com", "jean.mbarga@maersk.cm", "ceo@smartlsgroup.com"]);
  });

  test("contacts come from the three contact tables, and leads are still not trusted", async () => {
    const client = fakeClient();
    await trust.annotate(client, { user_id: "u1" }, thread());
    const [sql] = client.query.mock.calls.find(([q]) => /client_master/.test(q));
    for (const table of ["client_contact", "supplier_contact", "entity_contact"]) expect(sql).toContain(`FROM ${table}`);
    expect(sql).not.toMatch(/FROM lead\b/);
  });

  test("a sender we wrote to who fails verification is still held", async () => {
    const client = fakeClient();
    const t = thread();
    t.messages[5].auth_verdict = "LIKELY_IMPERSONATION";
    const out = await trust.annotate(client, { user_id: "u1" }, t);
    expect(out.messages[5].image_trust).toEqual({ trusted: false, reason: "held" });
  });

  test("a lookup failure costs the images, never the conversation", async () => {
    const client = { query: jest.fn(async () => { throw new Error("relation does not exist"); }) };
    const out = await trust.annotate(client, { user_id: "u1" }, thread());
    expect(out.messages.filter((m) => m.direction === "IN").every((m) => m.image_trust.trusted === false)).toBe(true);
    expect(out.messages[3].image_trust.reason).toBe("sent");
  });
});

describe("the list", () => {
  test("add lowercases, so one sender is one row", async () => {
    const client = { query: jest.fn(async (_sql, params) => ({ rows: [{ sender_address: params[1] }] })) };
    const row = await trust.add(client, { user_id: "u1" }, { sender: " Lola@Beautiful-Fabrics.COM " });
    expect(row.sender_address).toBe("lola@beautiful-fabrics.com");
  });

  test("remove is scoped to the caller: someone else's id is a 404", async () => {
    const client = { query: jest.fn(async (sql, params) => ({ rowCount: params[1] === "u1" ? 0 : 1 })) };
    await expect(trust.remove(client, { user_id: "u1" }, "other-users-row")).rejects.toMatchObject({ status: 404 });
    expect(client.query.mock.calls[0][0]).toMatch(/AND user_id = \$2/);
  });
});
