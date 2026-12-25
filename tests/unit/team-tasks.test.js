"use strict";
/**
 * The tasks Praxis gives a team (LED-09): their words in both languages, what
 * Task Settings accepts, who is asked, and that a new kind arrives complete.
 * What a database decides is in tests/integration/team-tasks.test.js.
 */
const { workspaceTask } = require("@praxis/shared");
const { TODO, describe: say, wordsFor } = require("../../src/modules/dashboard/workspace/team-task.words");
const notes = require("../../src/modules/dashboard/workspace/task-notice.words");
const team = require("../../src/modules/dashboard/workspace/team-task.service");
const { canTake, shape } = require("../../src/modules/dashboard/workspace/task-card");
const { titlesOn } = require("../../src/modules/dashboard/workspace/own-titles");

const KINDS = workspaceTask.AUTO_KINDS;
const FACTS = {
  company: "Towers Import", contact: "Paul Client", phone: "+237 699 11 22 33", email: "paul@towers.test", number: "SQ-2026-0042",
  service: { en: "Sea Freight", fr: "Fret maritime" }, route: "Shanghai to Douala",
  lines: [{ en: ["Weight", "1,200 kg"], fr: ["Poids", "1 200 kg"] }], note: "Please call in the morning.",
};

describe("what an automatic task says", () => {
  test.each(KINDS)("%s: what to do first, then what is known, in both languages", (kind) => {
    const en = say(kind, FACTS, "en");
    const fr = say(kind, FACTS, "fr");
    expect(en.startsWith(TODO[kind].en)).toBe(true);
    expect(fr.startsWith(TODO[kind].fr)).toBe(true);
    expect(en).toContain("Company: Towers Import\nContact: Paul Client\nPhone: +237 699 11 22 33");
    expect(en).toContain("Service: Sea Freight\nRoute: Shanghai to Douala\nWeight: 1,200 kg\nIn their words: Please call in the morning.");
    expect(fr).toContain("Service\u00a0: Fret maritime\nTrajet\u00a0: Shanghai to Douala\nPoids\u00a0: 1 200 kg");
    for (const text of [en, fr]) expect(text).not.toMatch(/undefined|null|\[object|\{|—|--/);
  });

  test("a fact nobody gave is left out, and a very long message is cut", () => {
    expect(say("ENQUIRY", { contact: "Paul", phone: "", note: null }, "en")).toBe(`${TODO.ENQUIRY.en}\n\nContact: Paul`);
    expect(say("ENQUIRY", {}, "en")).toBe(TODO.ENQUIRY.en);
    const long = say("ENQUIRY", { note: "word ".repeat(400) }, "en");
    expect(long.length).toBeLessThan(TODO.ENQUIRY.en.length + 800);
    expect(long.endsWith("…")).toBe(true);
  });

  test("it is read in the reader's language until somebody rewrites it", () => {
    const words = wordsFor("LEAD_NEW", FACTS);
    expect(words.say(say("LEAD_NEW", FACTS, "en"), "fr")).toBe(say("LEAD_NEW", FACTS, "fr"));
    expect(words.say("Call Paul before noon.", "fr")).toBe("Call Paul before noon.");
  });

  test("a task a person made has none of these words", () => {
    expect(say(null, {}, "en")).toBeNull();
    expect(wordsFor(null, null).say("Mine", "fr")).toBe("Mine");
  });
});

describe("the note left when the work is done", () => {
  const at = { day: "21/12/2026", time: "10:42" };
  test("says how, by whom and when, in the reader's language", () => {
    const auto = { kind: "EMAILED", facts: { by: "Marie Boss", at } };
    expect(notes.say(auto, "en")).toBe("Answered by email by Marie Boss on 21/12/2026 at 10:42.");
    expect(notes.say(auto, "fr")).toBe("Réponse envoyée par e-mail par Marie Boss le 21/12/2026 à 10:42.");
  });

  test.each(Object.keys(notes.NOTES))("%s is a sentence with and without a name", (kind) => {
    for (const facts of [{ by: "Marie Boss", at }, { at }, {}]) {
      for (const lang of ["en", "fr"]) expect(notes.say({ kind, facts }, lang)).toMatch(/^\p{Lu}[^{}]+\.$/u);
    }
  });
});

describe("a kind arrives complete", () => {
  const ON = { ENQUIRY: "contact_enquiry", QUOTATION_ACCEPTED: "dossier", PAYMENT_PROOF: "payment_proof", CLIENT_DOCUMENT: "client_request" };
  test.each(KINDS)("%s has its team, its time and its words", (kind) => {
    expect(team.TEAMS[kind]).toEqual({ module: expect.stringMatching(/^MOD-/), action: expect.stringMatching(/^(edit|create)$/) });
    expect(team.WITHIN_HOURS[kind]).toBeGreaterThan(0);
    expect(TODO[kind]).toEqual({ en: expect.any(String), fr: expect.any(String) });
    if (ON[kind]) expect(titlesOn(ON[kind])).toBeTruthy();
  });

  test("a new lead waits four working hours, and starts on High", () => {
    expect(team.WITHIN_HOURS.LEAD_NEW).toBe(4);
    expect(workspaceTask.autoDefault("LEAD_NEW")).toEqual({ on: true, receivers: "TEAM", user_ids: [], priority: "HIGH" });
  });
});

describe("what Task Settings accepts", () => {
  const id = (n) => `${n}1111111-1111-4111-8111-111111111111`;
  const parse = (kinds) => workspaceTask.settings.safeParse({ senders: [], kinds });
  const one = (over) => ({ on: true, receivers: "TEAM", user_ids: [], priority: "NORMAL", ...over });

  test("a new lead cannot be switched off; the others can", () => {
    expect(parse({ LEAD_NEW: one({ on: false }) }).success).toBe(false);
    expect(parse({ ENQUIRY: one({ on: false }) }).success).toBe(true);
  });

  test("people by name means at least one, each once", () => {
    expect(parse({ ENQUIRY: one({ receivers: "PEOPLE" }) }).success).toBe(false);
    expect(parse({ ENQUIRY: one({ receivers: "PEOPLE", user_ids: [id(1), id(1), id(2)] }) }).data.kinds.ENQUIRY.user_ids).toEqual([id(1), id(2)]);
  });

  test("a kind nobody knows, and a priority nobody has, are refused", () => {
    expect(parse({ SOMETHING: one() }).success).toBe(false);
    expect(parse({ ENQUIRY: one({ priority: "NOW" }) }).success).toBe(false);
  });
});

describe("the card in Smart Comms", () => {
  const task = (over = {}) => ({
    task_id: "t-1", title: "Answer the website request from Towers Import", status: "TO_DO", priority: "HIGH", auto_kind: "LEAD_NEW",
    auto_facts: FACTS, assigned_to: null, created_by: "u-chief", offered_to: ["u-1", "u-2"], entity_type: "lead", entity_id: "l-1", ...over,
  });

  test("Take It is for somebody it was asked of, while it is open and nobody has it", () => {
    expect(canTake(task(), "u-1")).toBe(true);
    expect(canTake(task(), "u-9")).toBe(false);
    expect(canTake(task({ assigned_to: "u-2" }), "u-1")).toBe(false);
    expect(canTake(task({ status: "DONE" }), "u-1")).toBe(false);
    expect(canTake(task({ auto_kind: null }), "u-1")).toBe(false);
  });

  test("it carries what they want and who to call, and nothing to somebody it was not sent to", () => {
    expect(shape(task(), { reader: { user_id: "u-1" } })).toMatchObject({
      can_take: true, asked: 2, facts: { service: FACTS.service, route: FACTS.route, contact: "Paul Client", phone: "+237 699 11 22 33" },
    });
    const other = shape(task(), { reader: { user_id: "u-9" } });
    expect(other).toMatchObject({ redacted: true });
    expect(JSON.stringify(other)).not.toMatch(/Paul|699/);
  });
});
