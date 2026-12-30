"use strict";
/**
 * A group call on a certified conversation: who started it, how it went and who
 * was on it. The paper is evidence, so whoever was called and never came is not
 * said to have been there.
 */
const template = require("../../src/services/documents/templates/conversation-certificate");
const { composeChat } = require("../../src/modules/smartcomm/smartcomm.certificate.compose");

const T = "2026-12-30T08:00:00.000Z";
const NAMES = { ann: "Ann Mbah", bob: "Bob Tagne", cat: "Cat Ndi" };

const compose = (call) => composeChat({
  messages: [{ message_id: "m-1", created_at: T, sender_user_id: "ann", body: "Hello", facts: {} }],
  files: [], states: new Map([["m-1", { baseline: false, edits: [], deleted_at: null, files: new Map() }]]),
  group: { group_id: "g-1", kind: "DEPARTMENT", name: "Operations" },
  members: [{ user_id: "ann", joined_at: "2026-01-01T00:00:00Z" }, { user_id: "bob", joined_at: "2026-01-01T00:00:00Z" }],
  staff: Object.entries(NAMES).map(([user_id, full_name]) => ({ user_id, full_name, name: full_name })),
  reactions: [], marks: [], events: [],
  calls: [{ call_id: "c-1", kind: "GROUP", caller_id: "ann", callee_id: null, started_at: T, ...call }],
});
const page = (call, language = "en") => template
  .build({ ...template.sampleData, language, ...compose(call) }, { language, time_zone: "Africa/Douala" },
    { entity_id: "e-1", legal_name: "Demo Transit SARL" }, { code: "ABCD-EFGH-JKMN", url: "https://example.test/v/x", qr: "data:image/png;base64,AA==" })
  .replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, " ");

const on = (...ids) => ids.map((user_id) => ({ user_id, state: "LEFT", joined_at: T }));
const missed = (user_id) => ({ user_id, state: "MISSED", joined_at: null });

test("a call that took place names everybody who came in, also from outside the conversation", () => {
  const took = { status: "ENDED", connected_at: T, ended_at: "2026-12-30T08:10:00.000Z", duration_seconds: 600, people: [...on("ann", "cat"), missed("bob")] };
  expect(page(took)).toMatch(/Group call: started by Ann Mbah at 09:00, lasted 10:00, with Ann Mbah, Cat Ndi/);
  expect(page(took, "fr")).toMatch(/Appel de groupe : lancé par Ann Mbah à 09:00, durée 10:00, avec Ann Mbah, Cat Ndi/);
  // She was never in the conversation, so she did not leave it either.
  expect(page(took)).toContain("Cat Ndi on a group call 0");
  expect(page(took, "fr")).toContain("Cat Ndi à un appel de groupe 0");
});

test("nobody came: it says so, and names nobody as having been there", () => {
  const out = page({ status: "NO_ANSWER", connected_at: null, ended_at: null, duration_seconds: null, people: [...on("ann"), missed("bob")] });
  expect(out).toMatch(/Group call: started by Ann Mbah at 09:00, not answered/);
  expect(out).not.toMatch(/not answered, with/);
});
