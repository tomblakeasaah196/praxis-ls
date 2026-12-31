/**
 * Which of its tools Praxis AI is handed for one question.
 *
 * The catalogue holds several hundred actions. A model handed all of them on
 * every turn pays for them and starts calling ones that do not exist, so a turn
 * is handed TOOL_LIMIT, chosen five ways:
 *
 *   the core      a short list that is always there;
 *   the words     the question's words against each tool's own words and the
 *                 words its screen and its area go by, in English and French;
 *   the question  what the question itself names (`namingWords`) is offered
 *                 whatever the conversation so far was about.
 *   the meaning   the tools nearest the question by meaning (tool-meaning.js)
 *                 may take the last MEANING_SEATS places, when a ranking is
 *                 given, but never the place of a tool the question names;
 *   the lists     the list a chosen read takes its record from is offered with
 *                 it (`withTheirLists`), so "the applicants" can be asked which
 *                 vacancy.
 *
 * ── WHY THE WORDS ARE IN TWO LANGUAGES (24/12/2026) ─────────────────────────
 *
 * A tool is named and described in English ("list delivery notes"), and the
 * choice used to be made on those words alone. A question in French shared
 * none of them: "le bon de livraison de ce dossier" was not handed one delivery
 * note tool, and "reçu" was cut in two at its accent. Three lists that already
 * exist, and are already kept in step by a gate, now say what a tool is called:
 *
 *   · the one synonym list, `packages/shared/schemas/search.js` (the words ⌘K
 *     and the Help Center understand): "bon de livraison" is a delivery note,
 *     "facture" an invoice, "paie" payroll;
 *   · the screen registry: the French title and the other names of the screen
 *     a tool is reached from (a screen cannot ship without `title_fr`);
 *   · the module names of `@praxis/shared`, English and French, with the line
 *     that says what each area holds.
 *
 * Nothing here is a list of its own, so a renamed screen renames what its
 * tools answer to.
 *
 * This only chooses what is OFFERED. Whether the person may run a tool is
 * decided before (tool-access.js) and again when it runs (action-authz.js).
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { moduleNames } = require("@praxis/shared");
const shared = require("@praxis/shared/schemas/search");
const { LITTLE } = require("@praxis/shared/guide/search");
const { parseRequirement } = require("./action-authz");
const { logger } = require("../../config/logger");

const TOOL_LIMIT = 64;

/**
 * The most places the tools nearest the question by meaning may take: the last
 * quarter of the list, where the words' weakest choices are. The words still
 * decide most of it (they also carry the conversation so far, which is what
 * finds the tool a bare "yes, go ahead" is about), and the meaning brings in
 * what no word names. It never takes the place of a core tool, nor of a tool
 * the question itself names (see `selectTools`): the offer may gain from the
 * meaning, and cannot lose to it what the question asked for by name.
 */
const MEANING_SEATS = 16;

/**
 * The most places the lists behind the chosen reads may take, for the same
 * reason. A read is asked with a record's id, the id comes from a list
 * (read-facts.js), and the two do not always share a word: `list_attendees`
 * takes a training, `get_income_statement` a company.
 */
const LIST_SEATS = 12;

/**
 * A word in the names of more of a person's tools than this is a general word
 * ("request", "client"), not the name of a thing. The things with the most
 * tools have a little over thirty (a lead, an employee, an account); with the
 * core, what one word names still fits in what a turn is offered.
 */
const NAME_REACH = 40;
/**
 * What tools DO, which names none of them: "set it to delivered" is about the
 * delivery note the conversation is on, not about every tool that sets
 * something. The verbs most tool names begin with.
 */
const VERBS = new Set(["list", "get", "create", "update", "set", "add", "remove", "delete", "send", "save", "show"]);
/** What a tool the question names gains: under the core (100), over anything the conversation's words add up to. */
const NAMED_BONUS = 50;

/** A word the question did not use, brought in by the synonym list. */
const SYNONYM_WEIGHT = 0.7;
/** A word of the tool's AREA (its module, its module's screens) and not of the tool itself. */
const AREA_WEIGHT = 0.6;

// Always-retained tools (scored +100 below), so a turn never loses the actions
// it is most often about. Kept deliberately small — every pinned slot is one
// fewer for query-relevant tools — but with token-boundary scoring now stricter
// (audit D4), the set is widened by one primary list read per MAJOR module
// (suppliers, POs, HR, fleet, WMS, costing) so a cross-module question surfaces
// the right area even when the user never names the module. All keys verified
// present in the manifests.
const CORE_TOOLS = new Set([
  // The Help Center's search: the first read for any how-to question (doc/HELP_CENTER.md §10).
  "search_help",
  // Their own notes: "what did we agree with the transporter?" names no module at all.
  "search_my_notes",
  // Learning: "how long can a trial period last?" names no law and no screen.
  "find_in_learning",
  "create_client", "open_dossier", "list_dossiers", "list_clients", "list_leads",
  "list_quote_requests", "list_quotations", "list_final_invoices", "receivables_ageing", "get_trial_balance",
  "list_suppliers", "list_purchase_orders", "list_employees", "list_vehicles", "list_inventory", "list_costings",
]);

// ── Domain abbreviations ──
// THE TOOL SCOPING FIX. The old tokenizer dropped all words < 3 characters,
// which excluded domain abbreviations (PO, GRN, BL, VAT, NIU). A user asking
// "create a PO for supplier X" would tokenize to ["create", "supplier"] and
// `draft_purchase_order` would rely on description matching alone. These map
// common abbreviations to their full tool-key equivalents so the scoring finds
// the right actions. The words of the two languages are NOT here: they come
// from the shared synonym list (see `weighted`).
const SYNONYMS = {
  po: "purchase_order", grn: "goods_received", bl: "bill_of_lading",
  vat: "tax", tva: "tax", niu: "tax", irpp: "tax",
  ops: "operations", dossier: "operations_file", file: "operations_file",
  proforma: "proforma", quote: "quotation", quotation: "quotation",
  invoice: "final_invoice", billing: "final_invoice",
  pr: "purchase_request", rfq: "purchase_request",
  si: "supplier_invoice", "supplier invoice": "supplier_invoice",
  hr: "employee", staff: "employee", personnel: "employee",
  wms: "warehouse", stock: "inventory", warehouse: "inventory",
  fleet: "vehicle", truck: "vehicle", car: "vehicle",
  cr: "cash_request", cash: "cash_request",
  costing: "costing", cost: "costing",
  lead: "lead", prospect: "lead",
  // Since the Sales lean revamp (PR 2) a deal is its request: there is no
  // opportunity record to scope to.
  opportunity: "quote_request", deal: "quote_request", pipeline: "quote_request", request: "quote_request",
  driver: "driver", fuel: "fuel_log",
  compliance: "compliance_flag", document: "document_vault",
  // What people did, for the people who did it: "Who applied?" names the
  // applicants, and nothing else (31/12/2026). Not a name, so not in the shared
  // list, where a word at the end of a search narrows it.
  applied: "applicant", postule: "applicant",
};

// Fold a naive plural so a singular query token still matches a plural tool
// token and vice versa ("invoice" ↔ "invoices", "facture" ↔ "factures").
// Conservative on purpose: only words of 4+ letters that end in a single "s"
// are folded, so "address" (ends in "ss") is left whole and never folds toward
// "add", and short words like "is" are untouched. Applied to BOTH sides, so
// matching stays consistent even for a word it folds oddly ("status" → "statu").
const singularize = (w) => (w.length >= 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** The words of a text, lower case and without accents ("Reçus" → "recus"), two letters or more. */
const lettersOf = (s) => shared.fold(s || "").match(/[a-z]{2,}/g) || [];

// Plain content tokens: folded words split on non-letters (so a snake_case key
// like `draft_purchase_order` splits into its parts), each folded to a naive
// singular. This is the HAYSTACK tokeniser — no synonym expansion, so a tool is
// scored on the words it actually carries. Memoised: a tool's words are the
// same on every turn.
const wordsMemo = new Map();
const wordsOf = (s) => {
  const text = s || "";
  const known = wordsMemo.get(text);
  if (known) return known;
  const out = new Set();
  for (const w of lettersOf(text)) if (!LITTLE.has(w)) out.add(singularize(w));
  if (wordsMemo.size > 5000) wordsMemo.clear();
  wordsMemo.set(text, out);
  return out;
};

/** The longest run of words the synonym list is asked about ("demande de devis" is three). */
const PHRASE_WORDS = 4;

/**
 * The words a question is scored on, each with what it is worth: its own
 * words (1), and what they mean in the one synonym list.
 *
 * A run of words the list knows ("bon de livraison", "supplier invoice") is
 * read as ONE thing, longest first, and its words are not then looked up one
 * by one: "facture fournisseur" is a supplier invoice, not an invoice and a
 * supplier. What it means is added as the parts of the list's key (`delivery`,
 * `note`: the words the tools themselves are named with) at full weight, and
 * the list's other single words for it at SYNONYM_WEIGHT ("shipment" also
 * finds what is called a "dossier").
 */
function weighted(text) {
  const out = new Map();
  const add = (w, weight) => {
    const t = singularize(w);
    if (t.length < 2 || LITTLE.has(t)) return;
    if ((out.get(t) || 0) < weight) out.set(t, weight);
  };
  const means = (key) => {
    for (const part of key.split(/[^a-z]+/)) add(part, 1);
    const group = groupOf(key);
    for (const w of group) add(w, SYNONYM_WEIGHT);
  };

  // Split on spaces only, so "l'employé" and "pro-forma" reach the list as written.
  const spaced = shared.fold(text || "").replace(/[^a-z0-9'\- ]+/g, " ").split(/\s+/).filter(Boolean);
  for (let i = 0; i < spaced.length;) {
    let took = 0;
    for (let n = Math.min(PHRASE_WORDS, spaced.length - i); n >= 1 && !took; n -= 1) {
      const key = shared.conceptOf(spaced.slice(i, i + n).join(" "));
      if (key) {
        means(key);
        took = n;
      }
    }
    for (const part of spaced.slice(i, i + (took || 1))) {
      for (const w of lettersOf(part)) {
        add(w, 1);
        // Inside a run the list read as one thing, a word is not read again on
        // its own: the "request" of "cash request" is not a quote request.
        if (took > 1) continue;
        const abbr = SYNONYMS[w] || SYNONYMS[singularize(w)];
        if (abbr) for (const p of abbr.split(/[^a-z]+/)) add(p, 1);
        // A word the list knows inside a longer token ("l'employé" is "employé").
        const inner = took ? null : shared.conceptOf(w);
        if (inner) means(inner);
      }
    }
    i += took || 1;
  }
  return out;
}

/** key → the single words the synonym list has for it (a phrase is matched whole, never by its words). */
let groups = null;
function groupOf(key) {
  if (!groups) {
    groups = new Map();
    for (const g of shared.SYNONYMS) {
      groups.set(g.key, g.words.map((w) => shared.fold(w)).filter((w) => /^[a-z]{2,}$/.test(w)));
    }
  }
  return groups.get(key) || [];
}

/**
 * QUERY tokens: the content tokens PLUS what they mean, so "PO" and "bon de
 * commande" both reach `purchase_order`'s tools though neither is their name.
 */
const tokenize = (s) => new Set(weighted(s).keys());

/** The module a tool's permission names ("MOD-32:view" → "MOD-32"), or null. */
function moduleOf(tool) {
  const req = parseRequirement(tool && tool.required_permission);
  return req ? String(req.moduleKey).toUpperCase() : null;
}

const REGISTRY_PATH = path.resolve(__dirname, "../../../client/src/app/screen-registry.json");

/**
 * What the screens and the areas are called: `byAction` for a screen that
 * lists the tool, `byModule` for the tool's module (its name and the line
 * about it, English and French, and the names of its screens).
 *
 * Built once at first use: the registry and the module names ship with the
 * release. Best-effort like the rest of the AI layer's file reads: a server
 * without `client/` loses the screens' names, not the tools.
 */
let names = null;
function vocabulary() {
  if (names) return names;
  const byAction = new Map();
  const byModule = new Map();
  const put = (map, key, text) => {
    if (!key || !text) return;
    const set = map.get(key) || new Set();
    for (const w of wordsOf(text)) set.add(w);
    map.set(key, set);
  };
  let screens = [];
  try {
    screens = JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8")).screens || [];
  } catch (err) {
    // taxonomy: degraded-optional: without the registry a tool answers to its own words and its module's.
    logger.warn({ err: { message: err && err.message } }, "[ai] screen registry unreadable: tools are chosen without the screens' names");
  }
  for (const s of screens) {
    const said = [s.title, s.title_fr, ...(s.synonyms || [])].filter(Boolean).join(" ");
    for (const key of s.actions || []) put(byAction, key, said);
    if (s.module_key) put(byModule, String(s.module_key).toUpperCase(), said);
  }
  for (const key of Object.keys(moduleNames.MODULE_NAMES)) {
    const t = moduleNames.moduleText(key);
    if (t) put(byModule, String(key).toUpperCase(), [t.name, t.name_fr, t.about, t.about_fr].filter(Boolean).join(" "));
  }
  names = { byAction, byModule, screens };
  return names;
}

/**
 * What a tool is, in the words of both languages: the text that is embedded
 * for the meaning index (tool-meaning.js), so a question in French lands near
 * a tool that is described in English.
 */
function describe(tool) {
  const voc = vocabulary();
  const lines = [`${tool.title || String(tool.action_key).replace(/_/g, " ")}. ${tool.description || ""}`.trim()];
  const on = voc.screens.filter((s) => (s.actions || []).includes(tool.action_key));
  for (const s of on.slice(0, 2)) {
    const also = (s.synonyms || []).length ? `; also called ${s.synonyms.join(", ")}` : "";
    lines.push(`Screen: ${s.title}${s.title_fr && s.title_fr !== s.title ? ` (${s.title_fr})` : ""}${also}.`);
  }
  const area = moduleNames.moduleText(moduleOf(tool) || "");
  if (area) {
    lines.push(`Area: ${area.name}${area.name_fr && area.name_fr !== area.name ? ` (${area.name_fr})` : ""}. ${[area.about, area.about_fr].filter(Boolean).join(" ")}`.trim());
  }
  return lines.join("\n");
}

/** What `tool` scores on the words `q` (word → weight): its own words and its screen's count whole, its area's less. */
function scoreOf(tool, q, voc) {
  // Score by TOKEN-SET MEMBERSHIP, not substring (audit D4). The old
  // `hay.includes(word)` matched any substring, so "add" scored on "address"
  // and "is" on "list" — spurious hits that pushed genuinely relevant tools
  // out of the offered set. Tokenising the haystack the same way as the query
  // makes a hit mean "they share a whole word", which is what was intended.
  const own = wordsOf(`${tool.action_key} ${tool.title} ${tool.description || ""}`);
  const screen = voc.byAction.get(tool.action_key);
  const area = voc.byModule.get(moduleOf(tool));
  let s = 0;
  for (const [w, weight] of q) {
    if (own.has(w) || (screen && screen.has(w))) s += weight;
    else if (area && area.has(w)) s += weight * AREA_WEIGHT;
  }
  return s;
}

/**
 * The words of the question that NAME something: a word the question uses (or
 * the thing that word means, never a looser synonym) that is in a tool's own
 * name or its screen's, for no more than NAME_REACH of this person's tools.
 * "dossier" names about twenty tools; a verb ("create", "set") or a general
 * word ("request") names nothing. A word found only in descriptions is a
 * mention, not a name: over a hundred tools mention a dossier.
 *
 * @returns {Set<string>}
 */
function namingWords(tools, question, voc) {
  const naming = new Set();
  for (const [w, weight] of weighted(question || "")) {
    if (weight < 1 || VERBS.has(w)) continue;
    let reach = 0;
    for (const t of tools) {
      if (namedBy(t, w, voc)) reach += 1;
      if (reach > NAME_REACH) break;
    }
    if (reach > 0 && reach <= NAME_REACH) naming.add(w);
  }
  return naming;
}

/** Is `word` in the tool's own name, or in its screen's? */
function namedBy(tool, word, voc) {
  if (wordsOf(`${tool.action_key} ${tool.title}`).has(word)) return true;
  const screen = voc.byAction.get(tool.action_key);
  return Boolean(screen && screen.has(word));
}

/**
 * @param {object[]} tools        what this person may be handed (already cut to their rights)
 * @param {string}   contextText  the question, the screen and the conversation so far
 * @param {number}   [limit]
 * @param {{ question?: string, near?: string[], lists?: Map<string, string[]> }} [turn]
 *        `question`: the question itself, without the conversation; the tools
 *        it names are offered whatever the conversation was about.
 *        `near`: action keys nearest the question by meaning, best first
 *        (tool-meaning.nearest), or null when the meaning takes no part.
 *        `lists`: read key → the reads its records come from
 *        (action-registrar.listsBehind).
 */
function selectTools(tools, contextText, limit = TOOL_LIMIT, turn = null) {
  if (tools.length <= limit) return tools;
  const q = weighted(contextText); // normalised query tokens (+ what they mean) → weight
  const voc = vocabulary();
  // What the question itself names. The ranking below reads the question and
  // the conversation as one text, so after a few turns about invoices and
  // payroll the tools of a dossier the person now asks about were ranked under
  // those of the earlier turns, and out (seen on a local copy, 24/12/2026).
  const asked = namingWords(tools, turn && turn.question, voc);
  const named = (t) => [...asked].some((w) => namedBy(t, w, voc));
  const scored = tools.map((t) => {
    let s = scoreOf(t, q, voc);
    if (CORE_TOOLS.has(t.action_key)) s += 100; // core is always retained
    if (asked.size && named(t)) s += NAMED_BONUS; // then what the question names
    if (!t.is_write) s += 0.5; // gentle tie-break toward reads (answering needs them)
    return { t, s };
  });
  scored.sort((a, b) => b.s - a.s);
  const chosen = scored.slice(0, limit).map((x) => x.t);

  // The meaning: the nearest tools the words did not choose, best first.
  const byKey = new Map(tools.map((t) => [t.action_key, t]));
  const has = new Set(chosen);
  const nearest = ((turn && turn.near) || []).map((key) => byKey.get(key)).filter((t) => t && !has.has(t));

  // They take the places of the words' weakest choices, from the bottom up,
  // within the last MEANING_SEATS. A core tool keeps its place, and so does a
  // tool the question names: the meaning may add to what was asked for by
  // name, and must never be what removes it.
  const kept = (t) => CORE_TOOLS.has(t.action_key) || named(t);
  const floor = Math.max(0, limit - MEANING_SEATS);
  let next = 0;
  for (let i = chosen.length - 1; i >= floor && next < nearest.length; i -= 1) {
    if (kept(chosen[i])) continue;
    chosen[i] = nearest[next];
    next += 1;
  }
  return turn && turn.lists ? withTheirLists({ chosen, byKey, lists: turn.lists, kept, byMeaning: nearest.slice(0, next) }) : chosen;
}

/**
 * The same offer, with the list each chosen read takes its record from.
 *
 * What the question names comes first, then what is nearest it by meaning, best
 * first. Each list takes the place of the words' weakest choice left, and when
 * there is none, of the farthest by meaning: never of a tool that is `kept` (the
 * core, what the question names), never of a list another choice is waiting for.
 * With no such place the read stays without its list, and the assistant asks the
 * person in words.
 */
function withTheirLists({ chosen, byKey, lists, kept, byMeaning }) {
  const near = new Set(byMeaning);
  const words = chosen.filter((t) => !kept(t) && !near.has(t));
  const needed = new Set([...chosen.filter(kept), ...byMeaning, ...words].flatMap((t) => lists.get(t.action_key) || []));
  const offered = new Set(chosen.map((t) => t.action_key));
  const missing = [...needed].filter((key) => !offered.has(key) && byKey.has(key)).slice(0, LIST_SEATS);
  const spare = [...words].reverse().concat([...byMeaning].reverse()).filter((t) => !needed.has(t.action_key));
  const instead = new Map(missing.slice(0, spare.length).map((key, i) => [spare[i], byKey.get(key)]));
  return chosen.map((t) => instead.get(t) || t);
}

module.exports = { selectTools, tokenize, weighted, describe, moduleOf, namingWords, vocabulary, CORE_TOOLS, TOOL_LIMIT, MEANING_SEATS, LIST_SEATS, NAME_REACH };
