#!/usr/bin/env node
/**
 * Every document type has its family of papers (LAN-01, owner answer of
 * 26/12/2026: "a gate for any new document so a chat building a new document
 * type asks, or any engineer fits it into a category").
 *
 * ── WHY A GATE ─────────────────────────────────────────────────────────────
 *
 * A company is allowed English, French or both for each of four families of
 * papers (admin console, the company's page). A type with no family follows no
 * choice, so an English-only company would send it in French, and nobody would
 * see that until a client did.
 *
 * ── WHAT FAILS ─────────────────────────────────────────────────────────────
 *
 *   1. A template in services/documents/templates/registry.js with no family.
 *   2. A type in document_vault.types.js that is neither a paper with a family
 *      nor listed as a file people bring in.
 *   3. A source file that prints a page and is not listed with what it prints:
 *      the payment list and the organisation chart are papers too, and neither
 *      is captured under a type of its own.
 *   4. A line that names a family, a type or a file that does not exist.
 *
 *   node scripts/check-document-families.js          # the gate
 *   node scripts/check-document-families.js --list   # the papers, by family
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = "src/services/documents/templates/families.js";
/** What printing a page looks like, whoever does it. */
const PRINTS = /\b(?:k|kit)\.shell\(|\bpdf(?:Service|\.service"\))?\.(?:renderHtml|renderAndStore)\(|\brenderPdfFromData\(|\bwithPage\(/;

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function sources(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

/** The files under src/ that print a page, repo-relative. */
const printers = (root = ROOT) =>
  sources(path.join(root, "src"))
    .filter((f) => PRINTS.test(stripComments(fs.readFileSync(f, "utf8"))))
    .map((f) => path.relative(root, f).split(path.sep).join("/"));

/** What is wrong, one sentence each. Pure: the test hands it types of its own. */
function problems({ families, knownFamilies, templates, vaultTypes, files }) {
  const { PAPERS, OWN_WORDS, BROUGHT_IN, MAKERS } = families;
  const out = [];
  const named = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
  for (const t of templates) {
    if (!named(PAPERS, t)) out.push(`The template ${t} has no family.`);
  }
  for (const t of vaultTypes) {
    if (!named(PAPERS, t) && !BROUGHT_IN.has(t)) out.push(`The document type ${t} has no family, and is not listed as a file people bring in.`);
    if (named(PAPERS, t) && BROUGHT_IN.has(t)) out.push(`${t} is listed both as a paper and as a file people bring in.`);
  }
  for (const f of files) {
    if (!named(MAKERS, f)) out.push(`${f} prints a page and is not listed in MAKERS with what it prints.`);
  }
  const printed = new Set(Object.values(MAKERS).flat());
  for (const [t, family] of Object.entries(PAPERS)) {
    if (!knownFamilies.includes(family)) out.push(`${t} names the family ${family}, which does not exist.`);
    if (!templates.includes(t) && !vaultTypes.includes(t) && !printed.has(t)) out.push(`${t} has a family and nothing prints it any more. Take the line out.`);
  }
  for (const t of printed) if (!named(PAPERS, t)) out.push(`MAKERS says a file prints ${t}, which has no family.`);
  for (const f of Object.keys(MAKERS)) if (!files.includes(f)) out.push(`${f} is listed in MAKERS and prints nothing any more. Take the line out.`);
  for (const t of OWN_WORDS) if (!named(PAPERS, t)) out.push(`${t} is listed in OWN_WORDS and has no family.`);
  for (const t of BROUGHT_IN) if (!vaultTypes.includes(t)) out.push(`${t} is listed as a file people bring in and the vault does not know it. Take the line out.`);
  return out;
}

/** The repository as it stands. */
function inputs() {
  return {
    families: require(path.join(ROOT, FILE)),
    knownFamilies: [...require("@praxis/shared").paperLanguages.PAPER_FAMILIES],
    templates: Object.keys(require("../src/services/documents/templates/registry").TEMPLATES),
    vaultTypes: Object.keys(require("../src/modules/vault/document_vault/document_vault.types").DOC_TYPES),
    files: printers(),
  };
}

const HELP = `
Each paper belongs to one of four families, and the family decides which
language a real person receives:

  OFFICIAL  an authority asks for it (financial statements, tax returns)
  STAFF     an employee signs it or receives it
  BUSINESS  a client, a supplier, a bank or a judge reads it
  INTERNAL  only the company's own people read it

Add the new paper to ${FILE}.
A client, a supplier or a bank reads it: BUSINESS. Only the company's own people
do: INTERNAL. If you are a chat, ask the owner when neither clearly fits, or when
the paper is OFFICIAL or STAFF.`;

function main() {
  const found = inputs();
  if (process.argv.includes("--list")) {
    for (const family of found.knownFamilies) {
      const own = Object.entries(found.families.PAPERS).filter(([, f]) => f === family).map(([t]) => t);
      process.stdout.write(`${family} (${own.length})\n  ${own.join("\n  ")}\n`);
    }
    return 0;
  }
  const wrong = problems(found);
  if (!wrong.length) {
    process.stdout.write(`Every document type has its family (${Object.keys(found.families.PAPERS).length} papers).\n`);
    return 0;
  }
  console.error(`Document families: ${wrong.length} to settle\n`);
  for (const w of wrong) console.error(`  - ${w}`);
  console.error(HELP);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = { problems, printers, inputs, PRINTS };
