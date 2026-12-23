"use strict";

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

describe("ingest never writes entity_ref while auto-accept is off", () => {
  test("suggestions are inserted; thread.entity_ref is not updated for a new match", async () => {
    const updates = [];
    const inserts = [];
    const c = client([
      [/FROM setting|getSetting/, () => ({ rows: [{ value: { auto_accept_threshold: null } }] })],
      [/FROM dossier/, () => ({ rows: [{ dossier_id: "d1", ref: "SLAS-2026-0042" }] })],
      [/FROM invoice/, () => ({ rows: [] })],
      [/client_master|client_contact/, () => ({ rows: [] })],
      [/FROM email_thread WHERE/, () => ({ rows: [{ entity_ref: null }] })],
      [/INSERT INTO email_binding_suggestion/, (_s, p) => { inserts.push(p); return { rows: [{}] }; }],
      [/UPDATE email_thread SET entity_ref/, (_s, p) => { updates.push(p); return { rows: [{}] }; }],
    ]);

    jest.spyOn(require("../../src/shared/config/settings"), "getSetting")
      .mockResolvedValue({ auto_accept_threshold: null });

    await binding.suggestOnIngest(c, {
      threadId: "t1",
      fromAddress: "x@y.cm",
      subject: "SLAS-2026-0042",
    });

    expect(inserts.length).toBeGreaterThan(0);
    expect(updates.filter((p) => p[1] && p[1].startsWith("dossier:"))).toHaveLength(0);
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
