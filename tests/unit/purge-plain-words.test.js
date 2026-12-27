"use strict";
/**
 * The purge speaks to an owner, not a database (PRG-07 follow-up): a refusal
 * names what could not go and what still points at it in plain words, every
 * table read in a preview has a plain label, and a row keyed by several
 * columns is picked out by all of them.
 */
const labels = require("../../src/services/platform/purge/labels");
const catalogue = require("../../src/services/platform/purge/catalogue");
const { refusal } = require("../../src/services/platform/purge/execute");

describe("purge in plain words", () => {
  test("a refusal names the record and what still points at it, never a table name", () => {
    const err = Object.assign(new Error("update or delete violates foreign key"), {
      code: "23503",
      detail: 'Key (client_id)=(1f0c) is still referenced from table "client_message_cursor".',
      constraint: "client_message_cursor_client_id_fkey",
    });
    const e = refusal({ what: "Client", number: "Testing Freight SARL", table: "client_master" }, err);
    expect(e.message).toBe("Client Testing Freight SARL could not be removed: portal chat read markers still point at it. Nothing was removed.");
    expect(e.message).not.toMatch(/client_master|client_message_cursor|Key \(/);
    // The raw answer is kept for whoever debugs it.
    expect(e.details.detail).toContain("client_message_cursor");
  });

  test("the tables the owner saw Title-Cased have plain labels", () => {
    expect(labels.words("email_binding_suggestion")).toBe("suggested email links");
    expect(labels.words("portal_notify_sent")).toBe("portal updates sent");
    expect(labels.words("party_change_request", 1)).toBe("requested change to their details");
    expect(labels.words("portal_login_code")).toBe("portal sign-in codes");
    expect(labels.what("client_message_cursor")).toBe("Portal chat read marker");
    // Unknown tables still read as words, not snake_case.
    expect(labels.words("some_new_table")).toBe("some new table");
  });

  test("every label is lower case words with no dash used as punctuation", () => {
    for (const [table, pair] of Object.entries(labels.WORDS)) {
      for (const w of pair) {
        expect([table, /[—_]/.test(w)]).toEqual([table, false]);
      }
    }
  });

  test("every kind a purge starts from has a plain name of its own, for a request of several", () => {
    const { TYPES } = require("../../src/services/platform/purge/types");
    expect(Object.values(TYPES).filter((t) => !labels.WORDS[t.table]).map((t) => t.table)).toEqual([]);
  });

  test("what the preview adds without asking reaches the CEO's email, and an older request has none", () => {
    const mail = require("../../src/services/platform/purge/purge-mail");
    const plan = {
      root: { type: "comms_group", id: "g", what: "Chat Group", number: "Launch rehearsal" }, total: 1, counts: { comms_group: 1 }, nodes: [], numbers: [], journal: [], files: [], unlink: [], warnings: [], blockers: [],
      notes: [{ code: "note", message: "Chat Group Launch rehearsal disappears from the app." }],
    };
    const write = (p) => mail.approvalRequest({
      request: { ref: "PG-2026-0001", root_label: "Chat Group Launch rehearsal", requested_by_name: "Ada Admin", reason: "Made while testing.", approval_expires_at: "2026-12-29T09:00:00Z" },
      tenant: { display_name: "Acme Freight" }, plan: p, link: "https://example.test/x", consoleUrl: "https://example.test",
    });
    expect(write(plan).text).toMatch(/Good to Know[\s\S]*disappears from the app/i);
    expect(write({ ...plan, notes: undefined }).text).not.toMatch(/Good to Know/i);
  });

  test("a row keyed by several columns is picked out by all of them", () => {
    const pk = ["client_id", "portal_user_id", "thread_key"];
    const row = { client_id: "c1", portal_user_id: "u1", thread_key: "general", last_read_at: new Date("2026-12-10T08:00:00Z") };
    const id = catalogue.idOf(pk, row);
    expect(id).toEqual(["c1", "u1", "general"]);
    expect(catalogue.keyPart(id)).toBe("c1|u1|general");
    expect(catalogue.whereKey(pk, id)).toEqual({ sql: '"client_id" = $1 AND "portal_user_id" = $2 AND "thread_key" = $3', params: ["c1", "u1", "general"] });
    // A single-column key is unchanged.
    expect(catalogue.whereKey("client_id", "c1")).toEqual({ sql: '"client_id" = $1', params: ["c1"] });
    expect(catalogue.keyPart(["a", new Date("2026-12-10T08:00:00Z")])).toBe("a|2026-12-10T08:00:00.000Z");
  });
});
