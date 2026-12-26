#!/usr/bin/env node
/**
 * The French gate: whoever adds a text adds its French, in the same change.
 *
 * WHY. `tr()` looks a sentence up by its exact English and shows the English
 * when it finds nothing. Nothing throws and no test goes red, so 2,400 texts of
 * the Configure screens alone were English for a French reader before anybody
 * counted (December 2026). The rules for writing, with examples, are in
 * doc/TRANSLATION_GUIDE.md. This reads:
 *
 *   1. the tenant app (scripts/french/screens.js): a text that is drawn without
 *      going through tr(), or that goes through it and has no French;
 *   2. the API and the shared rules (scripts/french/server.js): a sentence said
 *      to a person that has no French;
 *   3. the statuses the database accepts (scripts/french/statuses.js): one whose
 *      words have no French;
 *   4. the dictionary itself: a value the French dropped, English copied over, a
 *      missing space before « : », a word the glossary has settled otherwise.
 *
 * THE LIST. scripts/french-baseline.json holds the gaps that were there before
 * this gate. They block nobody. A text that is not on it fails, and the list can
 * only get shorter: `--update-baseline` takes off what has been translated and
 * never puts anything on, and a branch that adds a line by hand fails.
 *
 *   npm run check:french                     the gate
 *   npm run check:french -- --list <path>    what is not French yet, under a path
 *   npm run check:french -- --add <file>     write { "English": "French" } pairs
 *                                            into the dictionary, both halves
 *   npm run check:french -- --update-baseline
 *
 * A text that is right as it is (a product's name, a sample) says so on its line
 * or the one above: `// @french:keep <reason>`.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readDictionary, frenchOf, addPairs } = require("./french/dictionary");
const { scanScreens } = require("./french/screens");
const { scanServer } = require("./french/server");
const { scanStatuses } = require("./french/statuses");

const ROOT = path.join(__dirname, "..");
const BASELINE = "scripts/french-baseline.json";
const DICTIONARY = "client/src/lib/i18n-dict.ts";

/** What to do about each kind of finding, in one line. */
const FIX = {
  raw: "drawn as typed: wrap it in tr(), or tv() when it has a value in it, and give it French",
  drawn: "a constant's words drawn without tr(): wrap it where it is drawn",
  twice: "translated twice: enumLabel() and labelOf() already answer in French",
  memo: "stays in the first language: keep the English in a constant and translate it where it is drawn; in a useMemo write trIn(lang, …), with `const lang = screenLang()` in its dependencies",
  missing: "no French in the dictionary",
  label: "no French in the dictionary",
  server: "no French in the dictionary",
  status: "a status with no French: give it to these words, or to the same words with _state at the end when they mean something else elsewhere",
};

/* ── the dictionary's own rules ──────────────────────────────────────────── */

const LETTER = "\\p{L}";
const word = (source) => new RegExp(`(?<!${LETTER})(${source})(?!${LETTER})`, "iu");

/** Settled words (doc/BRAND_GLOSSARY_FR_EN.md §2). The French on the left is never written. */
const SETTLED = [
  [word("dossiers? d['’]exploitation"), "dossier d'opérations"],
  [word("circuits? de validation|chaînes? d['’]approbation"), "circuit d'approbation"],
  [word("(fiche|étude|calcul)s? de coûts?|costings?"), "chiffrage"],
  [word("pistes? d['’]audit"), "journal d'audit"],
  [word("demandes? de paiement"), "demande de décaissement"],
  [word("demandes? de fonds"), "demande de décaissement"],
  [word("commandes? fournisseurs?"), "bon de commande"],
  [word("(gestionnaire|chargé)s? de compte"), "chargé de clientèle"],
  [word("Praxis AI"), "IA Praxis"],
  [word("locataires?"), "entreprise: a locataire rents a flat"],
  [word("sandbox|bacs? à sable"), "données de test"],
  [word("tu|toi|tes"), "vous: Praxis never says tu"],
];

/** The words an English sentence cannot do without, and a French one never has. */
const ENGLISH_WORDS = /\b(the|of|your|you|and|with|this|that|are|is|was|were|has|have|not|cannot|for)\b/i;

const gapsIn = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);

/** What is wrong with one French text, or null. */
function wrongWith(english, french) {
  const [asked, given] = [new Set(gapsIn(english)), new Set(gapsIn(french))];
  for (const name of given) if (!asked.has(name)) return `{{${name}}} is not in the English, so it would show as {{${name}}}`;
  // "Expected number, received {{got}}": what a program calls the value helps nobody.
  if (!/^(Expected|Invalid (enum|literal) value|Unrecognized key|No permission for)/.test(english)) for (const name of asked) if (!given.has(name)) return `the value {{${name}}} is lost`;
  const words = french.replace(/\{\{\w+\}\}/g, "{{}}");
  if (french === english && /\s/.test(english) && ENGLISH_WORDS.test(words)) return "the English copied over";
  const bare = french.replace(/\b\w+:\/\/\S*|\bmailto:|\b(from|to|subject|has|is|in):\S*|\d{1,2}:\d\d/g, "");
  if (/[\p{L}\d)}\]»%"'’][:;!?](?=\s|$)/u.test(bare)) return "French puts a space before : ; ! and ?";
  if (/«(?!\s)|(?<!\s)»/.test(french)) return "French puts a space after « and before »";
  if (/[\u00a0\u202f]/.test(french)) return "type an ordinary space: the app makes it a no-break one";
  for (const [never, instead] of SETTLED) if (never.test(words)) return `"${words.match(never)[0]}" is settled as ${instead}`;
  return null;
}

function checkDictionary(halves) {
  const wrong = [];
  for (const [section, { entries }] of Object.entries(halves.fr)) {
    for (const [key, { value, line }] of entries) {
      const english = halves.en[section].entries.get(key)?.value ?? key;
      const why = wrongWith(english, value);
      if (why) wrong.push({ file: DICTIONARY, line, text: value, why });
    }
  }
  return wrong;
}

/* ── the list of old gaps ────────────────────────────────────────────────── */

/** How a text is written in the list: whole when it is short, its start and a mark of the whole when it is long. */
function listed(text) {
  if (text.length <= 72) return text;
  return `${text.slice(0, 60).trimEnd()}… #${createHash("sha1").update(text).digest("hex").slice(0, 8)}`;
}

/** Which findings are not on the list. A file that is gone lends its lines to wherever its texts went. */
function newOnes(findings, baseline, exists) {
  const moved = new Set(Object.entries(baseline).filter(([file]) => !exists(file)).flatMap(([, texts]) => texts));
  const known = new Map(Object.entries(baseline).map(([file, texts]) => [file, new Set(texts)]));
  return findings.filter((f) => !known.get(f.file)?.has(listed(f.text)) && !moved.has(listed(f.text)));
}

/** Findings as the list writes them: `{ file: [text, …] }`, in a fixed order. */
function asList(findings) {
  const out = {};
  for (const f of findings) (out[f.file] ||= new Set()).add(listed(f.text));
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, texts]) => [file, [...texts].sort()]));
}

/** The list again, without what has been translated since. */
function shorter(findings, baseline, exists) {
  const added = new Set(newOnes(findings, baseline, exists));
  return asList(findings.filter((f) => !added.has(f)));
}

/** Lines of the list that were not on it before, for the same file or for one that is gone: `[file, text]`. */
function grown(now, before, exists) {
  const moved = new Set(Object.entries(before).filter(([file]) => !exists(file)).flatMap(([, texts]) => texts));
  return Object.entries(now).flatMap(([file, texts]) => {
    const had = new Set(before[file] ?? []);
    return texts.filter((t) => !had.has(t) && !moved.has(t)).map((t) => [file, t]);
  });
}

const say = (line) => process.stdout.write(`${line}\n`);
const count = (texts) => Object.values(texts).reduce((n, here) => n + here.length, 0);

function readIfPresent(file) {
  try {
    return fs.readFileSync(path.join(ROOT, file), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/** The list as main has it, or null where git cannot say (a shallow checkout) or main has none yet. */
function listOnMain() {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  try {
    const base = process.env.GUIDE_BASE || git("merge-base", process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : "origin/main", "HEAD").trim();
    return JSON.parse(git("show", `${base}:${BASELINE}`));
  } catch {
    /* @silent:parse nothing to compare with; the list is still held to what is on it */
    return null;
  }
}

/* ── the commands ────────────────────────────────────────────────────────── */

function findAll(halves) {
  const french = frenchOf(halves);
  return [...scanScreens({ root: ROOT, french }), ...scanServer({ root: ROOT, french }), ...scanStatuses({ root: ROOT, french })];
}

function list(findings, under) {
  const want = under.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  const here = findings.filter((f) => f.file === want || f.file.startsWith(`${want}/`));
  let file = "";
  for (const f of here) {
    if (f.file !== file) say(`\n${(file = f.file)}`);
    say(`  ${String(f.line).padStart(5)}  ${f.rule.padEnd(8)} ${f.text}`);
  }
  say(`\n${here.length} texts under ${want} are not French yet.`);
  for (const rule of new Set(here.map((f) => f.rule))) say(`  ${rule.padEnd(8)} ${FIX[rule]}`);
}

function add(file) {
  const pairs = JSON.parse(fs.readFileSync(file, "utf8"));
  const wrong = Object.entries(pairs).map(([english, french]) => [english, french, wrongWith(english, String(french))]).filter(([, , why]) => why);
  if (wrong.length) {
    for (const [english, french, why] of wrong) console.error(`  "${english}"\n    → "${french}"\n    ${why}`);
    console.error(`\nNothing written: ${wrong.length} of these need another look.`);
    process.exit(1);
  }
  const done = addPairs(pairs);
  say(`${done.added.length} added, ${done.changed.length} changed, ${done.same} already there.`);
}

function main(argv) {
  const value = (flag) => argv[argv.indexOf(flag) + 1];
  if (argv.includes("--add")) return add(value("--add"));

  const halves = readDictionary();
  const findings = findAll(halves);
  if (argv.includes("--list")) return list(findings, value("--list") || "client/src");

  const exists = (file) => fs.existsSync(path.join(ROOT, file));
  const source = readIfPresent(BASELINE);
  const baseline = source === null ? {} : JSON.parse(source);
  if (argv.includes("--update-baseline")) {
    // The first list is everything there is; after that, only what is left of it.
    const next = source === null ? asList(findings) : shorter(findings, baseline, exists);
    fs.writeFileSync(path.join(ROOT, BASELINE), `${JSON.stringify(next, null, 1)}\n`);
    say(`${BASELINE}: ${count(next)} texts in ${Object.keys(next).length} files${source === null ? "" : `, ${count(baseline) - count(next)} fewer than before`}.`);
    return undefined;
  }

  const wrong = checkDictionary(halves);
  const fresh = newOnes(findings, baseline, exists);
  const before = listOnMain();
  const longer = before ? grown(baseline, before, exists) : [];
  for (const f of fresh.slice(0, 60)) console.error(`  ${f.file}:${f.line}  "${f.text}"\n      ${FIX[f.rule]}`);
  if (fresh.length > 60) console.error(`  … and ${fresh.length - 60} more`);
  for (const w of wrong.slice(0, 60)) console.error(`  ${w.file}:${w.line}  "${w.text}"\n      ${w.why}`);
  for (const [file, text] of longer.slice(0, 20)) console.error(`  ${BASELINE}  ${file}: "${text}"\n      the list can only get shorter: give it its French instead`);
  if (fresh.length || wrong.length || longer.length) {
    console.error(`\n${fresh.length + wrong.length + longer.length} to fix for French. How, with examples: doc/TRANSLATION_GUIDE.md`);
    process.exit(1);
  }
  const left = count(shorter(findings, baseline, exists));
  const closed = count(baseline) - left;
  say(`check:french clean: ${left} older texts still have no French, none added.${closed ? ` ${closed} are done: take them off with \`npm run check:french -- --update-baseline\`.` : ""}`);
  return undefined;
}

module.exports = { wrongWith, listed, newOnes, shorter, grown };
if (require.main === module) main(process.argv.slice(2));
