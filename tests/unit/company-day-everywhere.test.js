"use strict";

/**
 * The server's clock is the world's: between midnight and one in the morning in
 * Douala it still says yesterday (APP-21). A day that lands on a record, its
 * number, its rate or a count of days late is the company's:
 * `companyToday(client, entityId)` in JavaScript, `(SELECT company_today())` in
 * SQL. This reads the code, so the next one written is caught here rather than
 * at midnight. A day that is not the company's business is named below, with why.
 */

const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "../../src");
const WORLD_DAY = [
  /\bcurrent_date\b/i,
  /\bnow\(\)\s*::\s*date\b/i,
  /new Date\((?:Date\.now\(\))?\)\.toISOString\(\)\.(?:slice|substring)\(0, ?(?:4|7|10)\)/,
  // A day column given the server's moment, and a day read off it.
  /(?:_on|_date)\s*[=:]\s*new Date\(\)/,
  /\b(?:dayOf|isoDay)\(new Date\(\)\)/,
  /\bnow\.toISOString\(\)\.slice\(0, ?(?:4|7|10)\)/,
];

const FILE_NAME = "the day in the name of a downloaded file";
const PASSED = "a rule with no database: whoever calls it passes the company's day";
const PLATFORM = "Praxis's own database, which belongs to no company";
const ALLOWED = {
  "modules/sales/inbound_intake/inbound_intake.controller.js": FILE_NAME,
  "modules/sales/quote_request/quote_request.controller.js": FILE_NAME,
  "modules/platform/errors/errors.controller.js": FILE_NAME,
  "modules/mail/signature/signature.controller.js": FILE_NAME,
  "modules/master/corporate_entity/corporate_entity.rules.js": PASSED,
  "modules/master/corporate_entity/corporate_entity.renewals.js": PASSED,
  "modules/master/employees/employees.import.rules.js": PASSED,
  "modules/master/employees/employees.papers.rules.js": PASSED,
  "modules/master/treasury-360.service.js": PASSED,
  "modules/commercial/quotation/quotation.rules.js": PASSED,
  "modules/master/financial_dictionary/financial_dictionary.rules.js": PASSED,
  "modules/ai/governance/governance.service.js": "the AI cap is counted by the UTC month, as the platform's plan meter does",
  "modules/vault/reference/reference.platform.js": PLATFORM,
  "modules/dashboard/support/feature-survey.service.js": PLATFORM,
  "services/platform/feature-feedback.service.js": PLATFORM,
  "jobs/handlers/sandbox-wipe-scheduler.js": "the name of a nightly job",
};

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(at);
    else if (entry.name.endsWith(".js")) yield at;
  }
}

/** Code only: a comment may speak of CURRENT_DATE. */
const codeOf = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|\s)\/\/.*$/gm, "$1");

const found = new Map();
for (const file of sources(SRC)) {
  codeOf(fs.readFileSync(file, "utf8")).split("\n").forEach((line, i) => {
    if (!WORLD_DAY.some((re) => re.test(line))) return;
    const name = path.relative(SRC, file).split(path.sep).join("/");
    found.set(name, [...(found.get(name) || []), `${name}:${i + 1}  ${line.trim()}`]);
  });
}

test("no record takes its day from the world's clock", () => {
  expect([...found].filter(([file]) => !ALLOWED[file]).flatMap(([, lines]) => lines)).toEqual([]);
});

test("every exception named here is still one", () => {
  expect(Object.keys(ALLOWED).filter((file) => !found.has(file))).toEqual([]);
});
