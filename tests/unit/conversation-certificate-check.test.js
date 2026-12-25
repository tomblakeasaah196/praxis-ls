"use strict";

/**
 * The rule behind a certified conversation (migration 15800): what the thread
 * shows today is held against its locked history, and one message that does
 * not match is enough to refuse. Every way a message can be interfered with is
 * a case here, each beside the honest change it could be mistaken for.
 */

const { check, stateOf } = require("../../src/modules/smartcomm/smartcomm.certificate.check");

const AT = "2026-12-22 08:41:12.123456";
const facts = (over = {}) => ({ sender_user_id: "u-1", reply_to: null, ...over });
const file = (over = {}) => ({ attachment_id: "a-1", name: "yard.jpg", mime: "image/jpeg", bytes: 10, sha256: "f1", ...over });

const message = (over = {}) => ({
  message_id: "m-1", created_at: `${AT}Z`, at_us: AT, body: "Please send the truck.",
  edited_us: null, deleted_us: null, facts: facts(), ...over,
});
const row = (kind, over = {}) => ({
  message_id: "m-1", kind, body: null, happened_at: `${AT}Z`, at_us: AT, detail: {}, sound: true,
  base_edited_us: null, base_deleted_us: null, ...over,
});
const sent = (over = {}) => row("SENT", { body: "Please send the truck.", detail: facts(), ...over });

const reasons = (o) => check({ files: [], ...o }).problems.map((p) => p.reason);

describe("a conversation held against its locked history", () => {
  it("passes a message that is as it was sent", () => {
    const out = check({ messages: [message()], files: [], history: [sent()] });
    expect(out.problems).toEqual([]);
    expect(out.states.get("m-1")).toMatchObject({ baseline: false, edits: [], deleted_at: null });
  });

  it("passes an edit made in the product, and remembers when", () => {
    const later = "2026-12-22 09:00:00.000001";
    const out = check({
      messages: [message({ body: "Please send two trucks.", edited_us: later })],
      files: [],
      history: [sent(), row("EDITED", { body: "Please send two trucks.", at_us: later, happened_at: `${later}Z` })],
    });
    expect(out.problems).toEqual([]);
    expect(out.states.get("m-1").edits).toEqual([`${later}Z`]);
  });

  it("passes a deletion made in the product, and keeps no words for the page", () => {
    const later = "2026-12-22 09:00:00.000001";
    const out = check({
      messages: [message({ body: null, deleted_us: later })],
      files: [],
      history: [sent(), row("DELETED", { at_us: later, happened_at: `${later}Z` })],
    });
    expect(out.problems).toEqual([]);
    expect(out.states.get("m-1")).toMatchObject({ body: null, deleted_at: `${later}Z` });
  });

  // Praxis writes some messages in a person's name (15780). Which words nobody
  // typed is part of what is certified, so nothing may change it but an edit.
  it("passes a message the app wrote once its sender makes the words their own, and only then", () => {
    const auto = '{"kind": "ASSIGNED"}';
    const later = "2026-12-22 09:00:00.000001";
    const written = sent({ detail: facts({ auto }) });
    expect(reasons({ messages: [message({ facts: facts({ auto }) })], history: [written] })).toEqual([]);
    const edited = row("EDITED", { body: "Mine now.", at_us: later, happened_at: `${later}Z`, detail: facts({ auto: null }) });
    expect(reasons({ messages: [message({ body: "Mine now.", edited_us: later, facts: facts({ auto: null }) })], history: [written, edited] })).toEqual([]);
    expect(reasons({ messages: [message({ facts: facts({ auto: null }) })], history: [written] })).toEqual(["DIFFERENT"]);
    expect(reasons({ messages: [message({ facts: facts({ auto }) })], history: [sent({ detail: facts({ auto: null }) })] })).toEqual(["DIFFERENT"]);
  });

  it.each([
    ["words changed with no edit recorded", { body: "Do not send the truck." }],
    ["the sender swapped", { facts: facts({ sender_user_id: "u-2" }) }],
    ["the time moved by 400 microseconds", { at_us: "2026-12-22 08:41:12.123856" }],
    ["the message it answers changed", { facts: facts({ reply_to: "m-9" }) }],
    ["an edit mark nobody made", { edited_us: "2026-12-22 09:00:00.000001" }],
    ["a deletion undone", { deleted_us: "2026-12-22 09:00:00.000001", body: null }],
  ])("refuses %s", (_what, over) => {
    expect(reasons({ messages: [message(over)], history: [sent()] })).toEqual(["DIFFERENT"]);
  });

  it("refuses a change the database itself recorded as made outside the product", () => {
    expect(reasons({ messages: [message({ body: "x" })], history: [sent(), row("ALTERED", { body: "x" })] })).toEqual(["ALTERED"]);
  });

  it("refuses a message removed from the thread, and says which", () => {
    const out = check({ messages: [], files: [], history: [sent()] });
    expect(out.problems).toEqual([{ message_id: "m-1", at: `${AT}Z`, reason: "MISSING" }]);
  });

  it("refuses a message its history does not know", () => {
    expect(reasons({ messages: [message()], history: [] })).toEqual(["NO_HISTORY"]);
  });

  it("refuses a history whose own chain does not hold, whatever the message says", () => {
    expect(reasons({ messages: [message()], history: [sent({ sound: false })] })).toEqual(["BROKEN"]);
  });

  it("holds the files to the ones sent with it", () => {
    const one = { message_id: "m-1", facts: file() };
    const history = [sent(), row("FILE_ADDED", { detail: file() })];
    expect(reasons({ messages: [message()], files: [one], history })).toEqual([]);
    expect(reasons({ messages: [message()], files: [], history })).toEqual(["DIFFERENT"]);
    expect(reasons({ messages: [message()], files: [{ ...one, facts: file({ name: "other.jpg" }) }], history })).toEqual(["DIFFERENT"]);
    expect(reasons({ messages: [message()], files: [one], history: [sent()] })).toEqual(["DIFFERENT"]);
  });

  it("marks a message from before the history began, with the last edit it had", () => {
    const edited = "2026-12-01T10:00:00.000Z";
    const state = stateOf([row("BASELINE", { body: "Old", detail: facts({ edited_at: edited }), base_edited_us: "e" })]);
    expect(state).toMatchObject({ baseline: true, body: "Old", edits: [edited], edited_us: "e" });
  });

  it("lists the problems oldest first", () => {
    const early = row("SENT", { message_id: "m-0", happened_at: "2026-12-21T08:00:00Z" });
    const out = check({ messages: [message({ body: "x" })], files: [], history: [sent(), early] });
    expect(out.problems.map((p) => p.message_id)).toEqual(["m-0", "m-1"]);
  });
});
