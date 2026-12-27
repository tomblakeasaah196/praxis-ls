/**
 * The client's French, read and written: `client/src/lib/i18n-dict.ts`.
 *
 * `tr()` looks a sentence up by its exact English text, so every text needs a
 * line in BOTH halves of that file: `en` (the English, same as the key) and `fr`
 * (the French). TypeScript refuses a half that is missing a line. `addPairs()`
 * writes both, so nobody has to scroll 13,000 lines between them.
 *
 * Read by scripts/check-french.js (the gate, and its `--add`). It parses the file
 * instead of running it: the root has no TypeScript, only @babel/parser.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");

const DICTIONARY = path.join(__dirname, "..", "..", "client", "src", "lib", "i18n-dict.ts");

/** The object literal behind `export const en = {…}`, whatever its type is written as. */
function objectOf(node) {
  let value = node;
  while (value && /^TS/.test(value.type)) value = value.expression;
  return value && value.type === "ObjectExpression" ? value : null;
}

const keyOf = (property) => (property.key.type === "Identifier" ? property.key.name : property.key.value);

/**
 * `{ en, fr }`, each `{ section: { entries: Map(key → { value, start, end }), end } }`.
 * `start` and `end` are where the VALUE stands in the file; the section's `end`
 * is where its closing brace does.
 */
function readDictionary(source = fs.readFileSync(DICTIONARY, "utf8")) {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  const halves = {};
  for (const node of ast.program.body) {
    const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (!declaration || declaration.type !== "VariableDeclaration") continue;
    const { id, init } = declaration.declarations[0];
    const half = objectOf(init);
    if (!half || !["en", "fr"].includes(id.name)) continue;
    halves[id.name] = {};
    for (const section of half.properties) {
      const block = objectOf(section.value);
      if (!block) throw new Error(`${id.name}.${keyOf(section)} is not a plain list of texts`);
      const entries = new Map();
      for (const property of block.properties) {
        if (property.value.type !== "StringLiteral") {
          throw new Error(`${id.name}.${keyOf(section)}."${keyOf(property)}" is not a plain text (line ${property.loc.start.line})`);
        }
        entries.set(keyOf(property), {
          value: property.value.value,
          start: property.value.start,
          end: property.value.end,
          line: property.loc.start.line,
        });
      }
      halves[id.name][keyOf(section)] = { entries, end: block.end - 1 };
    }
  }
  if (!halves.en || !halves.fr) throw new Error("i18n-dict.ts no longer exports `en` and `fr`");
  return halves;
}

/** Words English titles leave small: the same list as in client/src/lib/i18n.ts. */
const SMALL = new Set("a an the and but or nor for so yet as at by in of off on per to up via with from into over vs".split(" "));

/** What `tr()` finds: the `strings` section, then the menu's names in `nav`, plus the dotted keys `t()` takes ("hr.title"). */
function frenchOf(halves) {
  const strings = halves.fr.strings.entries;
  const nav = halves.fr.nav.entries;
  return {
    strings,
    nav,
    has: (text) => strings.has(text) || nav.has(text),
    hasNav: (text) => nav.has(text),
    /** The words of a code: "Open_state", "In progress", or the label a screen gives them (trWords in i18n.ts). */
    hasWords: (words) => {
      const title = words.split(" ").map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
      return [`${words}_state`, words, title].some((text) => strings.has(text));
    },
    texts: () => [...strings.keys()],
    hasKey: (dotted) => {
      const at = dotted.indexOf(".");
      const section = halves.fr[dotted.slice(0, at)];
      return !!section && section.entries.has(dotted.slice(at + 1));
    },
  };
}

/**
 * Where a new text's line goes: under the text that comes just before it in the
 * alphabet. Everybody adds French to this one file, often on several branches at
 * once; when each wrote at the end of the list, every two of them collided there.
 */
function placeOf(source, { entries, end }, key) {
  let before = null;
  for (const [known, entry] of entries) if (known < key && (!before || known > before.key)) before = { key: known, entry };
  const line = before ? source.indexOf("\n", before.entry.end) : -1;
  if (line > 0 && /^,[ \t]*(\/\/.*)?$/.test(source.slice(before.entry.end, line))) return line + 1;
  // The closing brace sits after two spaces of its own; the new line goes before them.
  return source.lastIndexOf("\n", end) + 1;
}

/**
 * Writes `{ "English": "French" }` pairs into both halves of `strings`. A text
 * that is already there gets the new French in place; a new one gets a line of
 * its own (placeOf). `section` is "strings" (the default) or "nav".
 * Returns what it did, and writes nothing when nothing changed.
 */
function addPairs(pairs, { file = DICTIONARY, section = "strings" } = {}) {
  const source = fs.readFileSync(file, "utf8");
  const halves = readDictionary(source);
  const edits = [];
  const fresh = [];
  const done = { added: [], changed: [], same: 0 };
  for (const [english, french] of Object.entries(pairs)) {
    if (typeof french !== "string" || !french.trim()) throw new Error(`No French given for "${english}"`);
    const known = halves.fr[section].entries.get(english);
    if (!known) {
      fresh.push([english, french]);
      done.added.push(english);
    } else if (known.value !== french) {
      edits.push({ start: known.start, end: known.end, text: JSON.stringify(french) });
      done.changed.push(english);
    } else done.same += 1;
  }
  if (fresh.length) {
    // "Open_state" is "Open" to an English reader, and "Delete_hidden_field" is "Delete": the part
    // after the _ is for tr's French only. "client_id" is a column, and "legal_name_label" one with its context.
    const english = (key) => key.replace(/^[a-z]/.test(key) ? /_(?!(?:id|ids|at|by|key|ref|url)$)[a-z]+$/ : /_(?!(?:id|ids|at|by|key|ref|url)$)[a-z][a-z_]*$/, "");
    const inOrder = fresh.sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [half, value] of [["en", (p) => english(p[0])], ["fr", (p) => p[1]]]) {
      const places = new Map();
      for (const pair of inOrder) {
        const at = placeOf(source, halves[half][section], pair[0]);
        places.set(at, `${places.get(at) || ""}    ${JSON.stringify(pair[0])}: ${JSON.stringify(value(pair))},\n`);
      }
      for (const [at, text] of places) edits.push({ start: at, end: at, text });
    }
  }
  if (!edits.length) return done;
  let out = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  readDictionary(out); // a file that no longer parses is never written
  fs.writeFileSync(file, out);
  return done;
}

module.exports = { DICTIONARY, readDictionary, frenchOf, addPairs };
