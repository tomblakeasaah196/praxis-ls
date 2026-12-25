/**
 * Finds the statuses a record can take that have no French. Called by
 * scripts/check-french.js.
 *
 * A status is stored as a code ("APPROVED_LOCKED") and a screen shows its words
 * through enumLabel() (client/src/lib/format.ts). Nobody writes those words
 * anywhere, so a new status would reach a French reader in English without a
 * sound. It is read where it is born: the list of values its column accepts, in
 * migrations/tenant. Only columns called status, state or stage are read. The
 * other codes have a label of their own on the screen, which the check reads there.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const FOLDER = path.join("migrations", "tenant");
/** `status IN ('DRAFT', 'POSTED')`, `"vat_state"::text = ANY (ARRAY['OPEN'])`. */
const LISTS = /\w*(?:status|state|stage)\w*"?\)?(?:::\w+)?\s*(?:IN|=\s*ANY)\s*\((?:[^()]|\([^()]*\))*\)/gi;

/** Every such list inside a CHECK, wherever it stands in it: `CHECK (status IS NULL OR status IN ('OPEN'))`. */
function* listsOf(sql) {
  for (const check of sql.matchAll(/CHECK\s*\(/gi)) {
    const start = check.index + check[0].length;
    let end = start;
    for (let open = 1; open && end < sql.length; end += 1) open += { "(": 1, ")": -1 }[sql[end]] || 0;
    for (const list of sql.slice(start, end).matchAll(LISTS)) yield { text: list[0], index: start + list.index };
  }
}

/** "APPROVED_LOCKED" → "Approved locked", as enumLabel() spells it. Null for one it shows as it is ("OK"). */
function wordsOf(code) {
  if (!code.includes("_") && code.length < 4) return null;
  const words = code.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function readMigrations(root) {
  const folder = path.join(root, FOLDER);
  return Object.fromEntries(fs.readdirSync(folder).filter((f) => f.endsWith(".sql")).map((f) => [path.join(folder, f), fs.readFileSync(path.join(folder, f), "utf8")]));
}

/** The statuses with no French, each where it first appears, as `[{ file, rule: "status", line, text }]`. */
function scanStatuses({ root, french, sources = readMigrations(root) }) {
  const met = new Set();
  const found = [];
  for (const file of Object.keys(sources).sort()) {
    const lines = sources[file].split("\n");
    const kept = new Set(lines.flatMap((line, i) => (/--.*@french:keep\s+\S/.test(line) ? [i + 1, i + 2] : [])));
    // Same length without its comments, so that a place in it is still a place in the file.
    const sql = lines.map((line) => line.replace(/--.*$/, (comment) => " ".repeat(comment.length))).join("\n");
    for (const list of listsOf(sql)) {
      for (const code of list.text.matchAll(/'([A-Z][A-Z0-9_]*)'/g)) {
        const text = wordsOf(code[1]);
        if (!text || met.has(text)) continue;
        met.add(text);
        const line = sql.slice(0, list.index + code.index).split("\n").length;
        if (!kept.has(line) && !french.hasWords(text)) found.push({ file: path.relative(root, file).split(path.sep).join("/"), rule: "status", line, text });
      }
    }
  }
  return found;
}

module.exports = { scanStatuses };
