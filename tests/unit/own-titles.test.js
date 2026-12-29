"use strict";
/**
 * WSP-02: the tasks and calendar entries Praxis makes by itself were titled in
 * English and read in English on a French screen ("Price SQ-2026-0042 for
 * Towers Import"). Their titles are said in the reader's language as the answer
 * leaves, and a title a person typed is never touched.
 *
 * The last block is the gate: a title built anywhere but own-titles.js fails.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");
const { TITLES, write, titlesOn } = require("../../src/modules/dashboard/workspace/own-titles");
const { readerSteps } = require("../../src/middleware/reader-steps");

const FACTS = {
  PRICE_FOR: { request: "SLAS-SQ-2026-0042", company: "Towers Test Import & Co: Douala" },
  PRICE: { request: "SLAS-SQ-2026-0042" },
  FOLLOW_UP: { person: "Awa N'Diaye-Biya de Souza" },
  INTERVIEW_FOR: { person: "Awa N'Diaye", post: "Agent de transit for the port" },
  INTERVIEW: { person: "NGONO Élodie" },
  ENQUIRY: { party: "Awa N'Diaye" },
  NEW_FILE: { file: "SLAS-2026-0042", party: "Towers Test Import & Co: Douala" },
  PAYMENT: { party: "Towers Test Import" },
  DOCUMENT: { party: "Towers Test Import" },
  ANSWER: { party: "Towers Test Import" },
  READ_AGAIN: { document: "Code des douanes" },
  READ_PAGES: { document: "Code des douanes, titre II", pages: "12-15" },
  READ: { document: "Code des douanes" },
};
const on = (key) => titlesOn(TITLES[key].on, { event: Boolean(TITLES[key].event) });

describe("the titles", () => {
  test.each(Object.keys(TITLES))("%s reads in both languages, there and back", (key) => {
    const { read, say } = on(key);
    const en = write(key, FACTS[key]);
    const fr = say(en, "fr");
    expect(fr).not.toBe(en);
    expect(fr).not.toMatch(/undefined|null|\{/);
    expect(say(fr, "fr")).toBe(fr);
    expect(say(fr, "en")).toBe(en);
    expect(read(en)).toEqual({ key, facts: FACTS[key] });
  });

  test("they read as they should in French", () => {
    expect(on("PRICE_FOR").say("Price SLAS-SQ-2026-0042 for Towers Test Import", "fr")).toBe("Chiffrer SLAS-SQ-2026-0042 pour Towers Test Import");
    expect(on("FOLLOW_UP").say("Follow up with Awa Biya", "fr")).toBe("Relancer Awa Biya");
    expect(on("INTERVIEW_FOR").say("Interview: Awa Biya for Accountant", "fr")).toBe("Entretien : Awa Biya pour Accountant");
  });

  test("a request with no reference is still a sentence", () => {
    const en = write("PRICE_FOR", { company: "Towers Import" });
    expect(en).toBe("Price a request for Towers Import");
    expect(on("PRICE_FOR").say(en, "fr")).toBe("Chiffrer une demande pour Towers Import");
    expect(on("PRICE_FOR").say("Chiffrer une demande pour Towers Import", "en")).toBe(en);
  });

  test("a very long title still fits its column", () => {
    expect(write("PRICE_FOR", { request: "SQ-1", company: "A".repeat(400) })).toHaveLength(300);
  });

  test.each([
    ["costing_request", "Price the Douala job for Towers"],
    ["costing_request", "Price SLAS-SQ-2026-0042 for the second time"],
    ["costing_request", "price SLAS-SQ-2026-0042"],
    ["applicant", "Follow up with Awa Biya about the visa"],
    ["applicant", "Follow up with the referee"],
    ["applicant", "Interview: Awa Biya"],
    ["applicant", ""],
  ])("a person's own words come back as they are: %s, %j", (entityType, title) => {
    expect(titlesOn(entityType).say(title, "fr")).toBe(title);
  });

  test("a record with no title of ours has no words", () => {
    expect(titlesOn("invoice")).toBeNull();
    expect(titlesOn("costing_request", { event: true })).toBeNull();
    expect(titlesOn(undefined)).toBeNull();
  });
});

describe("the answers", () => {
  const PRICE = "Price SQ-2026-0042 for Towers Import";
  const CHIFFRER = "Chiffrer SQ-2026-0042 pour Towers Import";
  const answer = async (data, language = "fr") => {
    const app = express();
    app.use((req, _res, next) => {
      req.user = { user_id: "u-1" };
      req.identityDb = (fn) => fn({ query: async () => ({ rows: [{ key: "code", value: language }] }) });
      next();
    });
    app.use(readerSteps);
    app.get("/", (_req, res) => res.json({ data }));
    return (await request(app).get("/").expect(200)).body.data;
  };

  test("the board, a step, a parent and a task that is waited for", async () => {
    const out = await answer({
      TO_DO: [{ task_id: "t-1", entity_type: "costing_request", title: PRICE }],
      items: [{ kind: "subtask", entity_type: "costing_request", title: PRICE, task_title: PRICE }],
      parent: { task_id: "t-1", entity_type: "costing_request", title: PRICE },
      dependencies: [{ depends_on_entity_type: "costing_request", depends_on_title: PRICE }],
      unfiled: { title: PRICE },
      elsewhere: { entity_type: "dossier", title: PRICE },
    });
    expect(out.TO_DO[0].title).toBe(CHIFFRER);
    expect(out.items[0]).toMatchObject({ title: PRICE, task_title: CHIFFRER });
    expect(out.parent.title).toBe(CHIFFRER);
    expect(out.dependencies[0].depends_on_title).toBe(CHIFFRER);
    expect(out.unfiled.title).toBe(PRICE);
    expect(out.elsewhere.title).toBe(PRICE);
  });

  test("an interview in the calendar, and never the subject of somebody's meeting", async () => {
    const out = await answer({
      day: { kind: "event", entity_type: "applicant", title: "Interview: Awa Biya" },
      month: { calendar_event_id: "e-1", entity_type: "applicant", title: "Interview: Awa Biya for Accountant" },
      meeting: { calendar_event_id: "e-2", entity_type: "lead", title: "Call back" },
    });
    expect(out.day.title).toBe("Entretien : Awa Biya");
    expect(out.month.title).toBe("Entretien : Awa Biya pour Accountant");
    expect(out.meeting.title).toBe("Call back");
  });

  test("an English colleague reads English, also after a French one saved the title back", async () => {
    const out = await answer([{ entity_type: "costing_request", title: CHIFFRER }], "en");
    expect(out[0].title).toBe(PRICE);
  });
});

describe("no automatic title is built outside own-titles.js", () => {
  const SRC = path.join(__dirname, "../../src");
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name)) files.push(file);
    }
  })(SRC);

  /** A title given in words, not from a variable, to whatever makes a task or a calendar entry. */
  const built = (source) =>
    [...source.matchAll(/\b(?:insertTask|createTask|insertEvent|createEvent|linked\.create)\(/g)]
      .map((m) => /\btitle:\s*(?:String\()?(["'`])((?:(?!\1).)+)\1/.exec(source.slice(m.index, m.index + 400)))
      .filter(Boolean)
      .map((m) => m[2]);

  test("nothing in the code builds one", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files.flatMap((f) => built(fs.readFileSync(f, "utf8")).map((t) => [path.basename(f), t]))).toEqual([]);
  });

  test("the ones that do ask for theirs by name", () => {
    const asks = files.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/ownTitles\.write\(([^)]*)/g)].map((m) => [path.basename(f), m[1]]));
    expect(asks.map(([f]) => f).sort()).toEqual([
      "candidate.controller.js", "candidate.service.js", "costing_request.service.js", "inbound_intake.service.js",
      "operations_file.to_complete.js", "portal_client.tasks.js", "portal_client.tasks.js",
    ]);
  });

  test("the scan catches a new one", () => {
    expect(built("await tasksRepo.insertTask(client, { title: `Chase ${name}`, status })")).toEqual(["Chase ${name}"]);
    expect(built('workspace.createTask(c, ctx, { title: "Chase the deposit" })')).toEqual(["Chase the deposit"]);
    expect(built("insertTask(client, { title, status })")).toEqual([]);
  });
});
