/**
 * Everything Praxis AI can do and read has its French.
 *
 * The panel names an action by its key and a card's fields by theirs, which is
 * near enough to words in English ("Praxis wants to create task", "Bl Mawb") and
 * nothing at all in French. Their French is in
 * client/src/components/ai/ai-words.fr.json, outside the dictionary because no
 * screen but the panel draws it, so `check:french` does not see it. This does:
 * it reads the live catalogue, and a new action, read, field or choice that
 * comes without its French fails here, named.
 *
 *   actions   "create_task": an infinitive, after « Praxis veut »
 *   reads     "open work orders": a noun, after « Lecture : »
 *   fields    by field ("due_on"), or by action and field where one word means
 *             two things ("create_invoice.due_on"); or the dictionary's own
 *   choices   the same, then the choice's English label
 */
"use strict";

const { buildCatalogue } = require("../../src/services/ai/action-registrar");
const { buildFieldMeta } = require("../../src/services/ai/action-fields");
const { phrase } = require("../../src/services/ai/answer-sources");
const { readDictionary } = require("../../scripts/french/dictionary");
const WORDS = require("../../client/src/components/ai/ai-words.fr.json");

const dictionary = readDictionary().fr.strings.entries;
const inDictionary = (label) => [`${label}_state`, label].some((k) => dictionary.has(k));
const catalogue = buildCatalogue();
const writes = catalogue.filter((a) => a.is_write);

/** Every field of every card: [action, path, meta], the lines of a list included. */
function fields() {
  const known = new Set(catalogue.map((a) => a.action_key));
  const out = [];
  const walk = (action, meta, under = "") => {
    for (const [field, m] of Object.entries(meta)) {
      out.push([action, under + field, m]);
      if (m.item_fields) walk(action, m.item_fields, `${under}${field}.`);
    }
  };
  for (const a of writes) if (a.payload_schema) walk(a.action_key, buildFieldMeta(a.payload_schema, known));
  return out;
}

describe("Praxis AI in French", () => {
  it("says every action it can propose", () => {
    expect(writes.map((a) => a.action_key).filter((k) => !WORDS.actions[k])).toEqual([]);
  });

  it("follows « Praxis veut » with an infinitive", () => {
    // créer, établir, rendre, avoir: and « s'inscrire », « ne plus suivre ».
    const wrong = Object.entries(WORDS.actions).filter(([, v]) => !/^(ne (plus|pas) )?(s['’]|se )?\p{L}+(er|ir|re|oir)\b/u.test(v));
    expect(wrong).toEqual([]);
  });

  it("says every list it can read", () => {
    const missing = catalogue
      .filter((a) => !a.is_write)
      .map((a) => phrase(a.action_key).toLowerCase())
      .filter((p) => !WORDS.reads[p] && !inDictionary(p));
    expect([...new Set(missing)]).toEqual([]);
  });

  it("names every field of every card", () => {
    const missing = fields()
      .filter(([action, path, m]) => !WORDS.fields[`${action}.${path}`] && !WORDS.fields[path.split(".").pop()] && !inDictionary(m.label))
      .map(([action, path, m]) => `${action}.${path}: ${m.label}`);
    expect(missing).toEqual([]);
  });

  it("names every choice of every field", () => {
    const missing = [];
    for (const [action, path, m] of fields()) {
      const field = path.split(".").pop();
      // The eleven Incoterms are the same in every language.
      if (field === "incoterm") continue;
      for (const o of m.options || []) {
        const own = (WORDS.choices[`${action}.${path}`] || {})[o.label] || (WORDS.choices[field] || {})[o.label];
        if (!own && !inDictionary(o.label)) missing.push(`${action}.${path}: ${o.label}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("keeps no French for an action that is gone", () => {
    const known = new Set(catalogue.map((a) => a.action_key));
    expect(Object.keys(WORDS.actions).filter((k) => !known.has(k))).toEqual([]);
  });
});
