"use strict";
/**
 * My Notes is private (15820, 15830): nobody can ask for anybody else's, and nothing a
 * note says is written where somebody else reads.
 *
 * These are properties of the code as a whole and not of one call, so they are
 * checked on every function and every file, the ones added later included.
 */
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "../../src/modules/dashboard/notes");
const repo = require("../../src/modules/dashboard/notes/notes.repo");
const { router, feature } = require("../../src/modules/dashboard/notes/notes.routes");

const ME = "11111111-1111-4111-8111-111111111111";
const NOTE = "22222222-2222-4222-8222-222222222222";
const WORDS = { title: "", doc: {}, label: "", snippet: "", text: "", starred_lines: [], todo_total: 0, todo_done: 0 };

/** Every function a person reaches, called the way the service calls it. */
const REACHED = {
  list: [{ limit: 10, q: "a", before: `2026-12-25T10:00:00.000000Z_${NOTE}` }],
  starredNotes: [10],
  starredLines: [10],
  get: [NOTE],
  insert: [NOTE, WORDS],
  update: [NOTE, WORDS, 1],
  same: [NOTE, WORDS],
  setStarred: [NOTE, true],
  setDeleted: [NOTE, true],
  erase: [NOTE],
  count: [],
  linkedTo: [`dossier:${NOTE}`, 5],
  findByWords: [{ words: ["kribi", "bl"], limit: 5 }],
  tidy: [NOTE, WORDS, 1],
  originalOf: [NOTE],
  settleTidy: [NOTE, { putBack: true }],
  setReminder: [NOTE, "2026-12-25T10:00:00.000Z"],
};
const NIGHTLY = ["syncClosures", "purge"];
/** The minute sweep: the one statement that reads a note's name for no asker. */
const SWEEP = ["takeDueReminders"];

const code = (file) => fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function recorder() {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ n: 0 }], rowCount: 0 }; } };
}

describe("every statement is about the person asking", () => {
  test("no function of the repo is missing from this list", () => {
    const functions = Object.keys(repo).filter((k) => typeof repo[k] === "function").sort();
    expect(functions).toEqual([...Object.keys(REACHED), ...NIGHTLY, ...SWEEP].sort());
  });

  test.each(Object.entries(REACHED))("%s binds user_id to the person", async (name, args) => {
    const c = recorder();
    await repo[name](c, ME, ...args);
    expect(c.calls.length).toBeGreaterThan(0);
    for (const { sql, params } of c.calls) {
      expect(params[0]).toBe(ME);
      if (name === "insert") expect(sql).toMatch(/INSERT INTO user_note \(user_id,[^)]*\)\s*VALUES \(\$1,/);
      else expect(sql).toMatch(/WHERE user_id = \$1\b/);
      expect(sql).not.toMatch(/\bOR\b/);
    }
  });

  test("the nightly statements return no word of a note", async () => {
    const c = recorder();
    for (const name of NIGHTLY) await repo[name](c);
    for (const { sql } of c.calls) expect(sql).not.toMatch(/RETURNING|title|doc|label|snippet|body_text/);
  });

  test("the reminder sweep takes a note's name, beside whose it is, and none of its words", async () => {
    const c = recorder();
    await repo.takeDueReminders(c, 10);
    const returning = c.calls[0].sql.split("RETURNING")[1];
    expect(returning).toMatch(/n\.user_id/);
    expect(returning).not.toMatch(/title|doc|snippet|body_text|starred|\*/);
  });
});

describe("the routes", () => {
  const routes = router.stack.filter((l) => l.route).map((l) => l.route.path);

  test("name a note at most, never a person", () => {
    expect(routes.length).toBeGreaterThan(5);
    for (const p of routes) expect((p.match(/:\w+/g) || []).filter((x) => x !== ":id")).toEqual([]);
  });

  test("ask only for a sign-in: no permission and no feature decides who has a notebook", () => {
    expect(feature).toBeNull();
    const source = fs.readFileSync(path.join(DIR, "notes.routes.js"), "utf8");
    expect(source).toMatch(/router\.use\(authMiddleware\)/);
    expect(source).not.toMatch(/requirePermission|requireFeature/);
  });
});

describe("nothing a note says is written anywhere else", () => {
  const files = fs.readdirSync(DIR).map((f) => [f, code(path.join(DIR, f))]);

  test.each(files)("%s emits no event, no audit row and no log line", (_name, source) => {
    expect(source).not.toMatch(/emitEvent|event-bus|eventBus|audit|logger|console\./i);
  });

  test.each(files)("%s never reads the TEST or LIVE data on screen", (_name, source) => {
    expect(source).not.toMatch(/tenantDb/);
  });

  test("the nightly job logs how many, and nothing it read", () => {
    const source = code(path.join(__dirname, "../../src/jobs/handlers/notes-retention.js"));
    expect(source).not.toMatch(/title|label|snippet|body_text/);
  });
});
