"use strict";
/**
 * A refused database rule is explained in words (Empower QA HIR-47).
 *
 * The migrations are the list of rules. A CHECK comparing two columns has no
 * column of its own for Postgres to name, so each needs its sentence; adding
 * one without it fails here, not on somebody's screen.
 */
const fs = require("fs");
const path = require("path");
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: jest.fn(async () => ({ reported: false })) }));
const { errorHandler } = require("../../src/middleware/error-handler");
const { explain, MESSAGES } = require("../../src/shared/errors/constraint-messages");

const DIR = path.resolve(__dirname, "../../migrations/tenant");
const NOT_COLUMNS = new Set(["null", "now", "current_date", "char_length", "length", "and", "or", "not"]);

/** Every CHECK that compares two columns, by the name Postgres reports. */
function pairedChecks() {
  const found = new Map();
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(path.join(DIR, file), "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(/CHECK\s*\(/g)) {
      let depth = 1;
      let i = m.index + m[0].length;
      const start = i;
      for (; depth && i < sql.length; i += 1) depth += (sql[i] === "(") - (sql[i] === ")");
      const body = sql.slice(start, i - 1).replace(/\s+/g, " ");
      const pair = /\b([a-z_]+)\s*(?:>=|>|<=|<)\s*([a-z_]+)\b(?!\s*\()/.exec(body);
      if (!pair || NOT_COLUMNS.has(pair[1]) || NOT_COLUMNS.has(pair[2])) continue;
      const before = sql.slice(0, m.index);
      const named = /CONSTRAINT\s+([a-z_0-9]+)\s*$/.exec(before);
      const table = [...before.matchAll(/(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE(?: IF EXISTS)?(?: ONLY)?)\s+([a-z_0-9]+)/g)].pop();
      if (!table) continue;
      const name = named ? named[1] : `${table[1]}_check`;
      if (!found.has(name)) found.set(name, `${file}: ${body.slice(0, 90)}`);
    }
  }
  return found;
}

test("the scan finds the rules it is here to find", () => {
  const names = [...pairedChecks().keys()];
  expect(names).toEqual(expect.arrayContaining(["ck_training_window", "tax_code_check", "calendar_event_range"]));
});

test("every rule that compares two boxes has its own sentence", () => {
  const missing = [...pairedChecks()].filter(([name]) => !MESSAGES[name]).map(([name, where]) => `${name}  (${where})`);
  expect(missing).toEqual([]);
});

test("no sentence reads like a database", () => {
  for (const [name, [sentence, field]] of Object.entries(MESSAGES)) {
    expect(`${name}: ${sentence}`).toMatch(/: [A-Z].*\.$/);
    expect(sentence).not.toMatch(/constraint|violat|column|_|--|—/);
    expect(field).toMatch(/^[a-z_]+$/);
  }
});

test("a rule on one box names the box", () => {
  expect(explain({ table: "employee", constraint: "employee_marital_status_check" }).fields).toHaveProperty("marital_status");
  expect(explain({ table: "employee", constraint: "employee_marital_status_check" }).message).toContain("\"Marital status\"");
  expect(explain({ table: "x", constraint: "ck_something" }).message).toBe("One of the values on this form is not accepted. Check them and try again.");
  // A name that is also a property of every object must not be looked up as one.
  expect(explain({ table: "x", constraint: "constructor" }).fields).toBeNull();
});

test("what the person receives says it and marks the box, never the value", () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const err = Object.assign(new Error("new row violates check constraint"), {
    code: "23514", table: "training", constraint: "ck_training_window", detail: "Failing row contains (secret value)",
  });
  errorHandler(err, { method: "POST", originalUrl: "/api/x", path: "/x", request_id: "r" }, res, () => {});
  expect(res.status).toHaveBeenCalledWith(400);
  const { error } = res.json.mock.calls[0][0];
  expect(error).toMatchObject({ code: "INVALID_VALUE", message: "The end must be after the start.", fields: { ends_at: ["The end must be after the start."] } });
  expect(JSON.stringify(res.json.mock.calls)).not.toContain("secret value");
});
