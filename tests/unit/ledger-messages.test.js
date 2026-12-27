"use strict";
/**
 * A refusal of the ledger is said in words (E2E-120).
 *
 * The migrations are the list: every sentence the three triggers can raise is
 * read from their last definition, so one added there without its words fails
 * here, and not on the day somebody pays.
 */
const fs = require("fs");
const path = require("path");
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: jest.fn(async () => ({ reported: false })) }));
const { errorHandler } = require("../../src/middleware/error-handler");
const { explain } = require("../../src/shared/errors/ledger-messages");

const DIR = path.resolve(__dirname, "../../migrations/tenant");
const TRIGGERS = ["assert_line_valid", "assert_no_compensation", "assert_one_exit"];

/** What `name` raises, as its newest migration writes it, before that file's undo note. */
function raisedBy(name) {
  let last = null;
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
    const sql = fs.readFileSync(path.join(DIR, file), "utf8").split(/^-- DOWN/m)[0];
    const at = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION ${name}()`);
    if (at < 0) continue;
    const open = sql.indexOf("$$", at);
    last = sql.slice(open, sql.indexOf("$$", open + 2));
  }
  return [...(last || "").matchAll(/RAISE EXCEPTION\s+'([^']+)'/g)].map((m) => m[1]);
}

/** As Postgres sends it: the account where the first gap is, the entry's id in the others. */
const sent = (raised) => { let gap = 0; return raised.replace(/%/g, () => (gap++ ? "0f3c1d52-7f0e-4a7e-9a55-2f1f6a0f7c11" : "6055")); };

test("the scan finds what it is here to find", () => {
  expect(raisedBy("assert_line_valid")).toHaveLength(5);
  expect(raisedBy("assert_no_compensation")).toHaveLength(1);
  expect(raisedBy("assert_one_exit")).toHaveLength(1);
});

test.each(TRIGGERS.flatMap((t) => raisedBy(t).map((raised) => [raised])))("%s has its words", (raised) => {
  const said = explain({ code: "P0001", message: sent(raised) });
  expect(said).not.toBeNull();
  expect(said.message).toMatch(/^[A-Z].*\.$/);
  // No id, no paragraph of the knowledge base, no name of ours.
  expect(said.message).not.toMatch(/0f3c1d52|KB|§|_|--|—|class|entry_|dossier/);
});

test("the account is the one refused", () => {
  expect(explain({ message: "unknown account 6055" }).message).toContain("Account 6055 is not in your chart of accounts");
  expect(explain({ message: "account 605 is not postable (KB §23.3)" }).message).toContain("Account 605 is a heading");
  expect(explain({ message: "account 6111 requires a dossier_id (analytical completeness, KB §23.10)" }).message).toContain("Account 6111 is followed file by file");
});

function answered(message) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  errorHandler(Object.assign(new Error(message), { code: "P0001" }), { method: "POST", originalUrl: "/api/x", path: "/x", request_id: "r" }, res, () => {});
  expect(res.status).toHaveBeenCalledWith(409);
  return res.json.mock.calls[0][0].error;
}

test("the person reads the reason, under the same code", () => {
  expect(answered("unknown account 6055")).toEqual({
    code: "ACTION_BLOCKED", message: "Account 6055 is not in your chart of accounts, so nothing can be recorded on it.",
  });
});

test("a rule that is not the ledger's keeps the general sentence, and never its own text", () => {
  expect(answered("dictionary item 0f3c1d52 is in the recycle bin and cannot be used")).toEqual({
    code: "ACTION_BLOCKED", message: "That action was blocked by a business rule",
  });
  expect(explain({})).toBeNull();
  expect(explain(null)).toBeNull();
});
