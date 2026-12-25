"use strict";
/**
 * LED-10: the next steps Praxis writes by itself were stored in English and
 * read in English on a French screen. They are now said in the reader's
 * language as the answer leaves, and a person's own words are never touched.
 *
 * The last block is the gate: a new automatic step with no French, or one
 * written outside lead.step-words.js, fails here.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");
const { STEPS, write, read, say } = require("../../src/modules/sales/lead/lead.step-words");
const { readerSteps, mapSteps } = require("../../src/middleware/reader-steps");

const REASON = "Price too high: went with 2 others";
const factsOf = (key) => ({
  what: STEPS[key].en.includes("{what}") ? "SQ-2026-0042" : null,
  reason: STEPS[key].reason ? REASON : null,
  company: STEPS[key].en.includes("{company}") ? "Towers Test & Co: Douala" : null,
});

describe("the sentences", () => {
  test.each(Object.keys(STEPS))("%s reads in both languages, there and back", (key) => {
    const en = write(key, factsOf(key));
    const fr = say(en, "fr");
    expect(STEPS[key].fr).toBeTruthy();
    expect(fr).not.toBe(en);
    expect(fr).not.toMatch(/undefined|null|\{/);
    expect(say(fr, "fr")).toBe(fr);
    expect(say(fr, "en")).toBe(en);
    expect(read(en)).toEqual({ key, ...factsOf(key) });
  });

  test("the reference and the client's reason are kept as they are", () => {
    expect(say(`Follow up the refusal of SLAS-SQ-2026-0004: ${REASON}`, "fr")).toBe(`Donner suite au refus de SLAS-SQ-2026-0004 : ${REASON}`);
    expect(say("Follow up the refusal of SLAS-SQ-2026-0004", "fr")).toBe("Donner suite au refus de SLAS-SQ-2026-0004");
  });

  test("a request with no company's name on it is still a sentence", () => {
    expect(write("ANSWER_WEBSITE_FROM")).toBe("Answer the website request from this company");
    expect(say("Answer the website request from this company", "fr")).toBe("Répondre à la demande du site web de cette société");
  });

  test("a request with no reference is still a sentence", () => {
    expect(write("COSTING_REQUESTED")).toBe("Follow up the costing for the request");
    expect(say("Follow up the costing for the request", "fr")).toBe("Relancer le chiffrage de la demande");
  });

  test.each([
    "Follow up the costing for the Douala job",
    "Follow up the costing for SQ-2026-0042 before noon",
    "please Call back",
    "Call back Marie",
    "Follow up with Marie",
    "call back",
    "",
  ])("a person's own words come back as they are: %j", (title) => {
    expect(say(title, "fr")).toBe(title);
  });

  test("the forms propose the same French", () => {
    const dict = fs.readFileSync(path.join(__dirname, "../../client/src/lib/i18n-dict.ts"), "utf8");
    expect(dict).toContain(`"${STEPS.CALL_BACK.en}": "${STEPS.CALL_BACK.fr}"`);
  });
});

describe("the answers", () => {
  const EN = "Follow up the costing for SQ-2026-0042";
  const FR = "Relancer le chiffrage de SQ-2026-0042";
  const due = new Date("2026-12-28T16:00:00.000Z");

  /** `language`: what they picked. `before`: they used Praxis before it followed the company's language. */
  const appFor = (body, { language, before, company = "en", fail = false, status = 200 } = {}) => {
    const asked = jest.fn(async (sql) => {
      if (fail) throw new Error("no database");
      if (/corporate_entity/.test(sql)) return { rows: [{ default_language: company }] };
      return { rows: [["code", language], ["before", before]].filter(([, value]) => value).map(([key, value]) => ({ key, value })) };
    });
    const app = express();
    app.use((req, _res, next) => {
      req.user = { user_id: "u-1" };
      req.identityDb = (fn) => fn({ query: asked });
      next();
    });
    app.use(readerSteps);
    app.get("/", (_req, res) => res.status(status).json(body));
    return { app, asked };
  };

  test("the leads list, the record, the tasks and the day are said in French", async () => {
    const { app } = appFor({
      data: {
        rows: [{ company_name: "Call back", next_step_action: EN, created_at: due }],
        next_step: { action: EN, due_at: due },
        tasks: [{ entity_type: "lead", title: EN }, { entity_type: "dossier", title: EN }, { title: EN }],
        items: [
          { kind: "task", entity_type: "lead", title: EN, task_title: null },
          { kind: "subtask", entity_type: "lead", title: EN, task_title: EN },
          { kind: "event", entity_type: "lead", title: EN },
        ],
        dependencies: [{ depends_on_entity_type: "lead", depends_on_title: EN }],
      },
    }, { language: "fr" });
    const { body } = await request(app).get("/").expect(200);
    expect(body.data.rows[0]).toEqual({ company_name: "Call back", next_step_action: FR, created_at: due.toISOString() });
    expect(body.data.next_step).toEqual({ action: FR, due_at: due.toISOString() });
    expect(body.data.tasks.map((t) => t.title)).toEqual([FR, EN, EN]);
    expect(body.data.items.map((t) => t.title)).toEqual([FR, EN, EN]);
    expect(body.data.items[1].task_title).toBe(FR);
    expect(body.data.dependencies[0].depends_on_title).toBe(FR);
  });

  test("a step saved back in French reads English to an English colleague, and to somebody who never chose", async () => {
    for (const language of ["en", undefined]) {
      const { app } = appFor({ data: { next_step: { action: FR } } }, { language });
      const { body } = await request(app).get("/");
      expect(body.data.next_step.action).toBe(EN);
    }
  });

  test("somebody who never chose reads it in the language their screen is in", async () => {
    const said = async (person) => {
      const { app } = appFor({ data: { next_step: { action: EN } } }, person);
      return (await request(app).get("/")).body.data.next_step.action;
    };
    expect(await said({ company: "fr" })).toBe(FR);
    expect(await said({ company: "fr", before: "en" })).toBe(EN);
    expect(await said({ company: "fr", before: "en", language: "fr" })).toBe(FR);
  });

  test("the status is kept, and an answer with no automatic step asks nothing", async () => {
    const created = appFor({ data: { next_step: { action: EN } } }, { language: "fr", status: 201 });
    const { body } = await request(created.app).get("/").expect(201);
    expect(body.data.next_step.action).toBe(FR);
    const own = appFor({ data: { next_step: { action: "Visit on Friday" } } }, { language: "fr" });
    await request(own.app).get("/").expect(200, { data: { next_step: { action: "Visit on Friday" } } });
    expect(own.asked).not.toHaveBeenCalled();
  });

  test("when the language cannot be read the answer still goes out, as stored", async () => {
    const { app } = appFor({ data: { next_step: { action: EN } } }, { fail: true });
    await request(app).get("/").expect(200, { data: { next_step: { action: EN } } });
  });

  test("the rows a service handed over are not changed in place", () => {
    const row = Object.freeze({ next_step_action: EN });
    expect(mapSteps([row], () => FR)).toEqual([{ next_step_action: FR }]);
    expect(row.next_step_action).toBe(EN);
  });

  test.each(["sales/lead/lead.routes.js", "dashboard/workspace/workspace.routes.js"])("%s answers through it", (file) => {
    const { router } = require(`../../src/modules/${file}`);
    expect(router.stack.some((layer) => layer.handle === readerSteps)).toBe(true);
  });
});

describe("no automatic step is written without its French", () => {
  const SRC = path.join(__dirname, "../../src");
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name)) files.push(file);
    }
  })(SRC);

  /** Every sentence given as a step's `action` in a file that sets a lead's next step. */
  const literals = (source) =>
    /setNextStep|ensureStepBy|stepForArrival|advanceStep|pointAt/.test(source)
      ? [...source.matchAll(/\baction:\s*(["'`])((?:(?!\1).)+)\1\s*,\s*(?:due_at|dueAt|assigned_to|assignedTo)\b/g)].map((m) => m[2])
      : [];

  test("every sentence in the code is one this file knows", () => {
    const written = files.flatMap((f) => literals(fs.readFileSync(f, "utf8")).map((s) => [path.basename(f), s]));
    // The scan sees something: the quotation's Send writes its step as a literal.
    expect(written).toContainEqual(["quotation.send.js", "Follow up quotation"]);
    expect(written.filter(([, s]) => !read(s))).toEqual([]);
  });

  test("the one a migration gave every older company is known too", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/14515_lead_next_steps.sql"), "utf8");
    const [, title] = /SELECT '([^']+)', 'TO_DO'/.exec(sql);
    expect(say(title, "fr")).toBe("Relancer");
  });

  test("the scan catches a new one", () => {
    expect(literals('setNextStep(c, { step: { action: "Chase the deposit", due_at: x } })')).toEqual(["Chase the deposit"]);
    expect(literals("pointAt(c, { step: { action: `Chase ${ref}`, due_at: x } })")).toEqual(["Chase ${ref}"]);
    expect(read("Chase the deposit")).toBeNull();
  });
});
