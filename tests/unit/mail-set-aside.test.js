/**
 * The two rules migration 16420 could not give the database (set-aside.js): an
 * email is in no conversation exactly when it was set aside for a reason, and
 * what became of a sent draft is one of four words.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { REASONS, OUTCOMES, outcome, takeOut, place } = require("../../src/modules/mail/mail/set-aside");
const threadRepo = require("../../src/modules/mail/mail/thread.repo");
const draftRepo = require("../../src/modules/mail/mail/server-draft.repo");

describe("where an email is stored", () => {
  test("in its conversation, or beside it as a second copy, and nowhere else", () => {
    expect(place({ email_thread_id: "t" })).toEqual({ threadId: "t", reason: null, asideFrom: null });
    expect(place({ email_thread_id: "t", duplicate_of: "m" })).toEqual({ threadId: null, reason: "DUPLICATE", asideFrom: "t" });
    expect(() => place({})).toThrow("needs its conversation");
    expect(() => place({ email_thread_id: null, duplicate_of: null })).toThrow("needs its conversation");
  });

  test("insertMessage writes nothing for an email without either", async () => {
    const client = { query: jest.fn(async () => ({ rows: [] })) };
    await expect(threadRepo.insertMessage(client, { subject: "Lost" })).rejects.toThrow("needs its conversation");
    expect(client.query).not.toHaveBeenCalled();
  });

  test("taken out of it only for a known reason, which is written in the same statement", () => {
    expect(REASONS).toEqual(["DRAFT", "DUPLICATE"]);
    for (const reason of REASONS) {
      expect(takeOut(reason)).toContain(`set_aside_reason = '${reason}'`);
      expect(takeOut(reason)).toContain("email_thread_id = NULL");
      expect(takeOut(reason)).toContain("set_aside_thread_id = email_thread_id");
    }
    expect(() => takeOut("OTHER")).toThrow("not one of");
    expect(() => takeOut()).toThrow("not one of");
  });
});

describe("what became of the draft of a sent email", () => {
  test("is one of four words, whoever writes it", async () => {
    expect(OUTCOMES.map(outcome)).toEqual(["PENDING", "TRASHED", "CHANGED", "GONE"]);
    for (const word of ["", "pending", "DELETED", null, undefined]) expect(() => outcome(word)).toThrow("not one of");
    const client = { query: jest.fn(async () => ({ rows: [] })) };
    await expect(draftRepo.setOutcome(client, "q", "DELETED")).rejects.toThrow("not one of");
    expect(client.query).not.toHaveBeenCalled();
    await draftRepo.setOutcome(client, "q", "GONE");
    expect(client.query.mock.calls[0][1]).toEqual(["q", "GONE"]);
  });
});

describe("no other statement writes these columns", () => {
  const SRC = path.join(__dirname, "..", "..", "src");
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));

  const having = (re) => files(SRC).filter((f) => re.test(fs.readFileSync(f, "utf8"))).map((f) => path.basename(f)).sort();

  test("a row leaves its conversation, with its reason, only through set-aside.js", () => {
    expect(having(/\bemail_thread_id\s*=\s*NULL/)).toEqual(["set-aside.js"]);
    expect(having(/\bset_aside_at\s*=/)).toEqual(["set-aside.js"]);
  });

  test("the outcome is written in two places, both through set-aside.js", () => {
    expect(having(/SET\s+server_draft_outcome\s*=|,\s*server_draft_outcome\s*=/)).toEqual(["outbox.repo.js", "server-draft.repo.js"]);
    expect(having(/THEN '(PENDING|TRASHED|CHANGED|GONE)'/)).toEqual([]);
  });
});
