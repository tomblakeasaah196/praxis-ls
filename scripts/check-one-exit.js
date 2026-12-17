#!/usr/bin/env node
/**
 * check-one-exit — money leaves a tenant only through a payment request
 * (BUILD_CONVENTIONS §1.1, Transact restructure §2.1 layer 2).
 *
 * The ledger trigger `assert_one_exit()` (migration 15530) refuses a class-5
 * credit that no approved payment request explains, at commit. This is the same
 * rule caught earlier, in review rather than in production: it fails on
 *
 *   1. `accountFor(client, "treasury" | "cash", ...)`, the role lookup every
 *      old side door used to find the account it credited; and
 *   2. a journal line whose `account_code` is a treasury account (a literal
 *      5xx code, or a value named like one: treasury, cash, bank, paying,
 *      creditAccount, coa_code) and whose `credit` is not a literal 0,
 *
 * anywhere under src/ except the services allowed to move money: the payment
 * request service itself, and the services that only move cash INSIDE class 5
 * or bring money IN (named, each with its reason, in ALLOW below).
 *
 * A new entry in ALLOW is a design decision, not a fix: it says "this file may
 * credit a treasury account", and the reviewer reads the reason. One line can
 * be exempted with `// @one-exit:allow <reason>` on the line above it.
 *
 * Usage: node scripts/check-one-exit.js [--json]
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");

/** file (repo-relative) → why it may credit, or name, a treasury account. */
const ALLOW = {
  "src/modules/costing/cash_request/cash_request.service.js":
    "the payment request service: the one exit (§2.1)",
  "src/modules/costing/cash_request/cash_request.rules.js":
    "directPaymentLines, the payment request's own posting (§2.2)",
  "src/modules/costing/regie/regie.service.js":
    "a cash advance is paid out only from disburseWithin (PAYMENT_REQUEST_REQUIRED); its other postings move cash inside class 5 (Dr 57x / Cr 581)",
  "src/modules/costing/regie/regie.rules.js":
    "retirement lines: Dr 57x / Cr 581 is a move inside class 5",
  "src/modules/costing/dossier_reconciliation/dossier_reconciliation.service.js":
    "a file's unspent cash returned to the box that paid it: Dr 57x / Cr 581, inside class 5",
  "src/modules/finance/debt/debt.service.js":
    "drawdown is money IN (Dr bank / Cr 162); a repayment is a payment request",
  "src/modules/finance/debt/debt.rules.js":
    "drawdown lines, money IN",
  "src/modules/finance/proforma/proforma.service.js":
    "a client paying a proforma is money IN (Dr bank / Cr 4191)",
  "src/modules/finance/smart_receivables/smart_receivables.service.js":
    "a client receipt is money IN (Dr bank / Cr 411)",
  "src/modules/finance/journal_entry/journal_entry.service.js":
    "the ledger itself: reversals of an allowed entry are allowed (§2.1)",
  "src/modules/treasury/treasury_transfer/treasury_transfer.rules.js":
    "a transfer moves cash inside class 5 (Dr 585 / Cr source, Dr target / Cr 585); its fee and a counted shortfall are payment requests (15550)",
  "src/modules/treasury/treasury_transfer/treasury_transfer.service.js":
    "posts only the two transfer legs from treasury_transfer.rules, inside class 5; the trigger admits nothing else under treasury_transfer: (15550)",
  "src/shared/config/finance-accounts.js":
    "the role map; resolving a role is not posting",
};

const TREASURY_ROLE = /accountFor\(\s*[\w.]+\s*,\s*["'`](treasury|cash)["'`]/;
const TREASURY_NAME = /(treasury|cash|bank|paying|creditaccount|coa_code|\b5\d{2,}\b)/i;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === "__tests__") continue;
      walk(p, out);
    } else if (e.name.endsWith(".js") && !/\.test\.js$/.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

/** The text of the object literal around `index`, or null if there is none. */
function enclosingObject(src, index) {
  let depth = 0;
  let start = -1;
  for (let i = index; i >= 0 && index - i < 600; i -= 1) {
    const ch = src[i];
    if (ch === "}") depth += 1;
    else if (ch === "{") {
      if (depth === 0) { start = i; break; }
      depth -= 1;
    }
  }
  if (start < 0) return null;
  depth = 0;
  for (let i = start; i < src.length && i - start < 1200; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

const lineOf = (src, index) => src.slice(0, index).split("\n").length;

function check(file) {
  const rel = path.relative(ROOT, file).split(path.sep).join("/");
  if (ALLOW[rel]) return [];
  const src = fs.readFileSync(file, "utf8");
  const found = [];

  src.split("\n").forEach((text, i) => {
    if (text.trim().startsWith("*") || text.trim().startsWith("//")) return;
    if (TREASURY_ROLE.test(text)) {
      found.push({ file: rel, line: i + 1, rule: "treasury-role", text: text.trim() });
    }
  });

  const re = /account_code\s*:\s*([^,}\n]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const expr = m[1].trim();
    if (!TREASURY_NAME.test(expr)) continue;
    const obj = enclosingObject(src, m.index);
    if (!obj) continue;
    const credit = /\bcredit\s*:\s*([^,}\n]+)/.exec(obj);
    if (!credit) continue;
    const value = credit[1].trim();
    if (/^0(\.0+)?$/.test(value)) continue;
    // A line-level exemption names its reason where the reviewer reads it.
    const before = src.slice(Math.max(0, src.lastIndexOf("\n", src.lastIndexOf("\n", m.index) - 1)), m.index);
    if (/@one-exit:allow\s+\S/.test(before) || /@one-exit:allow\s+\S/.test(obj)) continue;
    found.push({ file: rel, line: lineOf(src, m.index), rule: "class-5-credit", text: obj.replace(/\s+/g, " ").slice(0, 160) });
  }
  return found;
}

function main() {
  const problems = walk(SRC).flatMap(check);
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(problems, null, 2) + "\n");
  }
  if (problems.length) {
    console.error("check-one-exit: money may leave only through a payment request (BUILD_CONVENTIONS §1.1).\n");
    for (const p of problems) {
      console.error(`  ${p.file}:${p.line}  [${p.rule}]  ${p.text}`);
    }
    console.error(
      "\nRaise a payment request instead (cash_request.sources.js + requestPayment), or, for a move\n" +
        "inside class 5 or money coming in, add the file to ALLOW in scripts/check-one-exit.js with its reason.",
    );
    process.exit(1);
  }
  process.stdout.write(`check-one-exit clean: no treasury credit outside the ${Object.keys(ALLOW).length} allowed services.` + "\n");
}

if (require.main === module) main();

module.exports = { check, enclosingObject, ALLOW };
