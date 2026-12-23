"use strict";

let mockSetting = null;
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn(async (_c, _s, _k, fallback) => mockSetting || fallback) }));

const binding = require("../../src/modules/mail/binding/binding.service");

function client(handlers) {
  return {
    query: jest.fn(async (sql, params) => {
      for (const [re, fn] of handlers) {
        if (re.test(sql)) return fn(sql, params);
      }
      return { rows: [] };
    }),
  };
}

const LEAD_1 = "lead:5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10";
const LEAD_2 = "lead:6c1f4a52-0c1d-4a55-9a53-1f2c1c5b7f11";

describe("a conversation links itself when it is certain (LED-02)", () => {
  /** A mail store with one shared mailbox of ours, and what the lookups find. */
  const store = ({ linked = null, quotes = [], leads = [], free = true } = {}) => {
    const wrote = { links: [], suggested: [], closed: [] };
    const c = client([
      [/INSERT INTO email_binding_suggestion/, (_s, p) => { wrote.suggested.push(p); return { rows: [] }; }],
      [/UPDATE email_binding_suggestion/, (_s, p) => { wrote.closed.push(p); return { rows: [] }; }],
      [/UPDATE email_thread SET entity_ref/, (sql, p) => { wrote.links.push({ sql, p }); return { rows: free ? [{ email_thread_id: p[0], entity_ref: p[1] }] : [] }; }],
      [/SELECT entity_ref FROM email_thread/, () => ({ rows: [{ entity_ref: linked }] })],
      [/FROM email_connection$/, () => ({ rows: [{ address: "commercial@ours.cm", shared: true }, { address: "ceo@gmail.com", shared: false }] })],
      [/FROM quotation q/, () => ({ rows: quotes })],
      [/JOIN lead l ON lower/, () => ({ rows: leads })],
    ]);
    return { c, wrote };
  };
  afterEach(() => { mockSetting = null; });

  test("a reply quoting a request number goes to that request's lead", async () => {
    const { c, wrote } = store({ quotes: [{ doc_number: "ACME-SQ-2026-0004", entity_ref: LEAD_1, label: "Kribi Foods" }] });
    await binding.suggestOnIngest(c, { threadId: "t1", messageId: "m1", fromAddress: "someone@new.cm", subject: "Re: ACME-SQ-2026-0004" });
    expect(wrote.links).toHaveLength(1);
    expect(wrote.links[0].p).toEqual(["t1", LEAD_1]);
    // Only an empty link is filled, and a refusal somebody gave is respected.
    expect(wrote.links[0].sql).toMatch(/entity_ref IS NULL/);
    expect(wrote.links[0].sql).toMatch(/status = 'REJECTED'/);
  });

  test("so does a message from the address the lead gave us, and one we send to it", async () => {
    for (const mail of [
      { fromAddress: "Buyer <buyer@kribi.cm>", direction: "IN" },
      { fromAddress: "commercial@ours.cm", toAddresses: ["buyer@kribi.cm", "commercial@ours.cm"], direction: "OUT" },
    ]) {
      const { c, wrote } = store({ leads: [{ email: "buyer@kribi.cm", entity_ref: LEAD_1, label: "Kribi Foods" }] });
      await binding.suggestOnIngest(c, { threadId: "t1", messageId: "m1", subject: "Hello", ...mail });
      expect(wrote.links.map((l) => l.p[1])).toEqual([LEAD_1]);
    }
  });

  test("SEVERAL MATCHES ARE SUGGESTED, AND NOTHING IS LINKED", async () => {
    const { c, wrote } = store({ leads: [{ email: "buyer@kribi.cm", entity_ref: LEAD_1 }, { email: "buyer@kribi.cm", entity_ref: LEAD_2 }] });
    await binding.suggestOnIngest(c, { threadId: "t1", fromAddress: "buyer@kribi.cm", subject: "Hello" });
    expect(wrote.links).toHaveLength(0);
    expect(wrote.suggested.map((p) => p[2]).sort()).toEqual([LEAD_1, LEAD_2]);
  });

  test("OUR OWN MAIL ABOUT A REQUEST IS NOT THE CLIENT'S: an internal notice links nothing", async () => {
    const { c, wrote } = store({ quotes: [{ doc_number: "ACME-SQ-2026-0004", entity_ref: LEAD_1 }] });
    await binding.suggestOnIngest(c, { threadId: "t1", fromAddress: "news@ours.cm", subject: "New request ACME-SQ-2026-0004" });
    expect(wrote.links).toHaveLength(0);
  });

  test("a conversation somebody has filed keeps its record", async () => {
    const { c, wrote } = store({ linked: LEAD_2, quotes: [{ doc_number: "ACME-SQ-2026-0004", entity_ref: LEAD_1 }] });
    await binding.suggestOnIngest(c, { threadId: "t1", fromAddress: "x@new.cm", subject: "ACME-SQ-2026-0004" });
    expect(wrote.links).toHaveLength(0);
  });

  test("the company can turn it off, and is back to suggestions", async () => {
    mockSetting = { auto_link: false };
    const { c, wrote } = store({ quotes: [{ doc_number: "ACME-SQ-2026-0004", entity_ref: LEAD_1 }] });
    await binding.suggestOnIngest(c, { threadId: "t1", fromAddress: "x@new.cm", subject: "ACME-SQ-2026-0004" });
    expect(wrote.links).toHaveLength(0);
    expect(wrote.suggested).toHaveLength(1);
  });

  test("Unlink is remembered, or the next reply would link it again", async () => {
    const { c, wrote } = store({ linked: LEAD_1 });
    await binding.unbind(c, { threadId: "t1", actor: { user_id: "u1" } });
    expect(wrote.suggested).toEqual([["t1", LEAD_1, "u1"]]);
    expect(c.query.mock.calls.some(([sql]) => /'REJECTED'/.test(sql) && /INSERT/.test(sql))).toBe(true);
  });
});

describe("mail from before the rule, read by the same rule (LED-04)", () => {
  const past = (messages) => {
    const wrote = [];
    const c = client([
      [/FROM email_message m/, () => ({ rows: messages.map((m, i) => ({ email_message_id: `m${i}`, direction: "IN", filenames: [], body_text: "", ...m })) })],
      [/^\s*(INSERT|UPDATE)/, (sql, p) => { wrote.push({ sql, p }); return { rows: /UPDATE email_thread/.test(sql) ? [{ entity_ref: p[1] }] : [] }; }],
      [/FROM quotation q/, (_s, [numbers]) => ({ rows: [["ACMESQ20260001", LEAD_1], ["ACMESQ20260002", LEAD_2]].filter(([n]) => numbers.includes(n)).map(([doc_number, entity_ref]) => ({ doc_number, entity_ref })) })],
    ]);
    return { c, wrote };
  };
  const own = { addresses: ["commercial@ours.cm"], domains: ["ours.cm"] };

  test("the count writes nothing", async () => {
    const { c, wrote } = past([{ from_address: "x@new.cm", subject: "ACME-SQ-2026-0001" }]);
    expect(await binding.readPast(c, { threadId: "t1", own })).toEqual({ ref: LEAD_1, asks: false });
    expect(wrote).toHaveLength(0);
  });

  test("applied, it links as a new message would", async () => {
    const { c, wrote } = past([{ from_address: "x@new.cm", subject: "ACME-SQ-2026-0001" }, { from_address: "x@new.cm", subject: "thanks" }]);
    await binding.readPast(c, { threadId: "t1", own, apply: true });
    expect(wrote.find((w) => /UPDATE email_thread/.test(w.sql)).p).toEqual(["t1", LEAD_1]);
  });

  test("MESSAGES THAT DISAGREE ARE A QUESTION: suggested, not linked", async () => {
    const { c, wrote } = past([{ from_address: "x@new.cm", subject: "ACME-SQ-2026-0001" }, { from_address: "x@new.cm", subject: "ACME-SQ-2026-0002" }]);
    expect(await binding.readPast(c, { threadId: "t1", own, apply: true })).toEqual({ ref: null, asks: true });
    expect(wrote.some((w) => /UPDATE email_thread/.test(w.sql))).toBe(false);
    expect(wrote.filter((w) => /INSERT INTO email_binding_suggestion/.test(w.sql))).toHaveLength(2);
  });

  test("mail between colleagues about a client is not the client's", async () => {
    const { c } = past([{ from_address: "news@ours.cm", subject: "ACME-SQ-2026-0001" }]);
    expect(await binding.readPast(c, { threadId: "t1", own })).toEqual({ ref: null, asks: false });
  });
});

describe("a message written from a record links its conversation (LED-01)", () => {
  const LEAD = "lead:5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10";
  const world = (free) => {
    const seen = [];
    const c = client([
      [/UPDATE email_thread/, (sql, p) => { seen.push({ sql, p }); return { rows: free ? [{ email_thread_id: "t1", entity_ref: p[1] }] : [] }; }],
      [/UPDATE email_binding_suggestion/, (sql, p) => { seen.push({ sql, p }); return { rows: [] }; }],
    ]);
    return { c, seen };
  };

  test("an unlinked conversation takes the lead, and its other suggestions close", async () => {
    const { c, seen } = world(true);
    const out = await binding.linkWritten(c, { threadId: "t1", entityRef: LEAD, actor: { user_id: "u1" } });
    expect(out).toMatchObject({ entity_ref: LEAD });
    expect(seen[0].sql).toMatch(/entity_ref IS NULL/);
    expect(seen[1].sql).toMatch(/SUPERSEDED/);
  });

  test("A CONVERSATION SOMEBODY HAS FILED STAYS WHERE IT IS", async () => {
    const { c, seen } = world(false);
    expect(await binding.linkWritten(c, { threadId: "t1", entityRef: LEAD })).toBeNull();
    expect(seen).toHaveLength(1);
  });

  test("a record the inbox cannot name is not linked", async () => {
    for (const ref of ["employee:5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10", "lead:12", "", null]) {
      const { c } = world(true);
      expect(await binding.linkWritten(c, { threadId: "t1", entityRef: ref })).toBeNull();
      expect(c.query).not.toHaveBeenCalled();
    }
  });
});
