"use strict";
/**
 * The facts a read is asked with: which vacancy, which company, which days.
 *
 * THE FAULT THIS CLOSES (owner, 31/12/2026). Praxis AI asks every read the same
 * way, one flat object of snake_case names: `{ vacancy_id }`, `{ entity_id, from }`.
 * The services take what they take: one id, `{ clientId, asOf }`, a query. The
 * adapter guessed from the KEY of the read (`get_` = one id), so 39 of the 353
 * reads lost on the way what they were asked with, and nothing said so:
 *
 *   · handed the whole object where the service takes one id: a vacancy's
 *     applicants, a place's tax codes, an order's lines. The database refused;
 *   · handed one id where it takes several facts: the result of one company in
 *     December came back as every company's, all years together;
 *   · handed names it does not read (`client_id` for `clientId`): a file 535
 *     million over its budget was "0 spent";
 *   · asked whose notifications, when the answer is always the person asking.
 *
 * And the model was never told any of it: a read with no `schema` was offered
 * with no parameters at all. So it guessed, and a guess the read had no use for
 * (`client` for `client_id`) was dropped: every file came back, counted as that
 * client's.
 *
 * THE RULE. A read that takes a fact DECLARES it, as `schema: asks({ ... })`.
 * What is declared is told to the model (its name, its shape, the read an id
 * comes from), checked here before the service runs, and handed over whole: the
 * manifest maps it to what the service takes. A read that declares nothing is a
 * page with nothing to ask, a list whose filters its description names, or a
 * `get_` of one record by its id (`oneRecordFrom`, told and checked for it).
 * What a read has no use for is never dropped in silence (`notTaken`): a read
 * that declares refuses it before it runs, and one that does not is watched
 * (`watched`), so its answer is not used when it never looked at what was said.
 * `read-contract.js` holds every read to this, and
 * `tests/integration/ai-reads-answer.test.js` asks each one on a real database.
 *
 * WHICH ONE (owner, 31/12/2026: "Ask me which one"). A question that does not say
 * which record it means is not guessed at. The read is not run: the model is told
 * to look at the list, to answer at once when only one fits, and otherwise to
 * name them and ask. The same rule is in the assistant's standing instructions
 * (`SYSTEM_RULES`), for the reads the model does not get this far with.
 */
const { z } = require("zod");
const { uuid, isoDate } = require("@praxis/shared/schemas/common");
const { payloadProblems } = require("@praxis/shared/rules/ai-payload-check");
const { AppError } = require("../../utils/errors");

/** The facts of one read, as the model is told them. */
const asks = (facts) => z.object(facts);

/** How an id is told to the model: it is read from a list, never written by hand. */
const aboutId = (from) => `The id ${from} gives for it, never a name or a number.`;

/** A record's id, and the read it comes from: `idFrom("list_vacancies")`. */
const idFrom = (from) => uuid.meta({ from, description: aboutId(from) });

/** A page's own rules, for a read of the same: `lists` says which list each of its ids comes from (`{ lead_id: "list_leads" }`). */
const withLists = (rules, lists) =>
  rules.extend(Object.fromEntries(Object.entries(lists).map(([key, from]) => {
    const id = idFrom(from);
    return [key, rules.shape[key].isOptional() ? id.optional() : id];
  })));

/** Several of them. */
const ids = (about) => z.array(uuid).min(1).max(50).meta({ description: `${about}.` });

/** A calendar day. */
const day = (about) => isoDate.meta({ description: `${about}, YYYY-MM-DD.` });

/** A word the read matches exactly: an account's code, a document type. `from`: the read that gives it; `like`: what it looks like. */
const word = (about, { from, max = 120, like = null } = {}) =>
  (like ? z.string().min(1).max(max).regex(like) : z.string().min(1).max(max)).meta({ description: from ? `${about}, as ${from} gives it.` : `${about}.`, ...(from ? { from } : {}) });

/** An amount of money, or a number of anything. */
const amount = (about) => z.number().nonnegative().meta({ description: `${about}.` });

/** Yes or no. */
const flag = (about) => z.boolean().meta({ description: `${about}.` });

/** One of a few words. */
const oneOf = (words, about) => z.enum(words).meta({ description: `${about}.` });

/** What a `get_` with no `schema` takes: one record's id, from the list named (or, when none matches, "its list"). */
const oneRecordFrom = (list) => ({
  type: "object",
  properties: { id: { type: "string", format: "uuid", description: list ? aboutId(list) : "The record's id, as its list gives it, never a name or a number." } },
  required: ["id"],
});

const blank = (v) => v === undefined || v === null || v === "";

/** How much of a list to read at a time: set by read-runner.js, held to its limits by the service. Not a fact. */
const PAGING = new Set(["limit", "offset", "page", "page_size", "per_page"]);

/** What was said: an object, without the facts left empty. */
function said(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  return Object.fromEntries(Object.entries(payload).filter(([, v]) => !blank(v)));
}

/**
 * A fact as the type it declares: models write "true" and "1000" for true and
 * 1000 (and `Boolean("false")` is true), "incoterm" for INCOTERM, and 6 for "6".
 */
function typed(prop, v) {
  if (!prop || (typeof v !== "string" && typeof v !== "number")) return v;
  if (Array.isArray(prop.enum)) return prop.enum.find((w) => String(w).toLowerCase() === String(v).trim().toLowerCase()) ?? v;
  if (typeof v !== "string") return v;
  if (prop.type === "boolean") return /^(true|yes|1)$/i.test(v) ? true : /^(false|no|0)$/i.test(v) ? false : v;
  if (prop.type === "number" || prop.type === "integer") return v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v;
  return v;
}

/** "outbound_order_id" is an outbound order. */
const nameOf = (key) => (key === "id" ? "one" : key.replace(/_id$/, "").replace(/_/g, " "));

/** The read a fact comes from, from its `idFrom("list_…")`; `sources` is `{ fact: read }`. */
function sourcesOf(schema) {
  const out = {};
  for (const [key, field] of Object.entries((schema && schema.shape) || {})) {
    for (let t = field; t; t = t._zod && t._zod.def && t._zod.def.innerType) {
      const from = typeof t.meta === "function" && (t.meta() || {}).from;
      if (from) { out[key] = from; break; }
    }
  }
  return out;
}

/**
 * What a read says when it is asked with too little, or with something it does
 * not take; `UNKNOWN_FILTER` is the shared list's own (shared/crud/resource.js).
 * All of it is written for the MODEL, with the names of its fields. Whoever runs
 * a read for a person instead says something else in its place.
 */
const NOT_ASKED_RIGHT = new Set(["WHICH_ONE", "NOT_SAID", "NOT_TAKEN", "UNKNOWN_FILTER"]);
const isForTheModel = (err) => Boolean(err) && NOT_ASKED_RIGHT.has(err.code);

/**
 * The question did not say which record: the person is asked in the model's own
 * words, in their language.
 * @french:keep for the model
 */
function whichOne(keys, sources = {}) {
  const lists = [...new Set(keys.map((k) => sources[k]).filter(Boolean))];
  return new AppError(
    "WHICH_ONE",
    [
      `Nothing was read: this read needs ${keys.join(" and ")}, and was not told which ${keys.map(nameOf).join(" and which ")}.`,
      lists.length ? `Read ${lists.join(" and ")} first.` : "Read the matching list first.",
      "If only one fits the question, call this again with it and answer.",
      "If several fit, do not choose and do not answer for all: name them to the user and ask which one they mean.",
    ].join(" "),
    422,
  );
}

/**
 * Something else is missing: a day, a word to search for.
 * @french:keep for the model
 */
function notSaid(keys, props = {}) {
  const needed = keys.map((k) => (props[k] && props[k].description ? `${k} (${props[k].description.replace(/\.$/, "")})` : k));
  return new AppError("NOT_SAID", `Nothing was read: this read needs ${needed.join(" and ")}. Take it from what the user said, or ask them for it.`, 422);
}

/**
 * Something was said that the read has no use for: a filter it does not have, an
 * order it does not know. Its answer would be the answer to another question.
 */
function notTaken(keys, takes = []) {
  const it = keys.length > 1 ? "them" : "it";
  return new AppError(
    "NOT_TAKEN",
    [
      `Nothing was read: this read does not take ${keys.join(" or ")}.`,
      takes.length ? `It can be asked with ${takes.join(", ")}.` : "",
      `Ask it again ${takes.length ? `with one of those, or ` : ""}without ${it}, then filter or sort its rows with query_data.`,
      "Never give its answer as if it had been narrowed.",
    ].filter(Boolean).join(" "),
    422,
  );
}

/** For a read whose facts depend on one of them (which report): refuse what this one has no use for. */
function only(facts, takes) {
  const more = Object.keys(facts).filter((k) => !takes.includes(k) && !PAGING.has(k));
  if (more.length) throw notTaken(more, takes);
  return facts;
}

/** Looked for on any object, or the screens' own: not worth telling the model. */
const NOT_TOLD = new Set(["focus", "then", "toJSON", "toPostgres", "constructor", "length"]);

/**
 * The facts handed to a read that declares none (a list, whose service takes the
 * filters it takes). Once it has run: `unused()` is what was said and it never
 * looked at (nothing, when it copied the lot and cannot be followed), `takes()`
 * what it does look for.
 */
function watched(facts) {
  const looked = new Set();
  let copied = false;
  const look = (k) => { if (typeof k === "string") looked.add(k); };
  return {
    facts: new Proxy(facts, {
      get(t, k, r) { look(k); return Reflect.get(t, k, r); },
      has(t, k) { look(k); return Reflect.has(t, k); },
      ownKeys(t) { copied = true; return Reflect.ownKeys(t); },
    }),
    unused: () => (copied ? [] : Object.keys(facts).filter((k) => !PAGING.has(k) && !looked.has(k))),
    takes: () => [...looked].filter((k) => !PAGING.has(k) && !NOT_TOLD.has(k)),
  };
}

/**
 * What the declared rules themselves refuse, once the contract has nothing to
 * say: a word where a number is wanted, one bad id in a list. A card has its
 * form and its module's rules behind the contract; a read has the database.
 */
function refusedBy(schema, facts, props) {
  if (!schema) return [];
  const told = schema.safeParse(Object.fromEntries(Object.entries(facts).filter(([k]) => props[k])));
  return told.success ? [] : told.error.issues.map((i) => `${i.path.length ? `'${i.path[0]}': ` : ""}${i.message}`);
}

/**
 * What the read is handed: the facts, checked against what it declares (its
 * `contract`, as the model is told it, then the `schema` it was made from).
 * Throws before anything reaches the database: in TEST a whole turn can be one
 * transaction (registry.service.js), which one malformed id used to end.
 * @french:keep for the model
 */
function check(contract, sources, payload, schema = null) {
  const facts = said(payload);
  const props = (contract && contract.properties) || {};
  const required = (contract && contract.required) || [];
  // `id` is how a model names the record a read is about, whatever the read calls it.
  const [record, ...others] = required.filter((k) => k.endsWith("_id"));
  if (record && !others.length && !props.id && facts.id !== undefined) {
    if (facts[record] === undefined) facts[record] = facts.id;
    delete facts.id;
  }
  const strange = Object.keys(facts).filter((k) => !props[k] && !PAGING.has(k));
  if (strange.length) throw notTaken(strange, Object.keys(props).filter((k) => !PAGING.has(k)));
  for (const key of Object.keys(facts)) facts[key] = typed(props[key], facts[key]);
  const problems = payloadProblems(contract, facts).filter((p) => !PAGING.has(p.field));
  if (!problems.length) {
    const refused = refusedBy(schema, facts, props);
    if (refused.length) throw new AppError("NOT_TAKEN", `Nothing was read: ${refused.join("; ")}.`, 422);
    return facts;
  }
  const wrong = [...new Set(problems.map((p) => p.field))];
  const isId = (k) => Boolean((sources && sources[k]) || (props[k] && props[k].format === "uuid"));
  const records = wrong.filter((k) => isId(k) && (blank(facts[k]) || props[k].format === "uuid"));
  if (records.length) throw whichOne(records, sources || {});
  const missing = wrong.filter((k) => blank(facts[k]));
  if (missing.length) throw notSaid(missing, props);
  throw new AppError("NOT_TAKEN", `Nothing was read: ${problems.map((p) => p.message).join("; ")}.`, 422);
}

/**
 * The one record an undeclared `get_` is about: `id`, or the name it had where
 * the model read it (`po_id` on a receipt), checked. Anything else said with it
 * (a period, another record) is not something a record is opened with.
 */
function recordOf(contract, sources, payload) {
  const facts = said(payload);
  const id = facts[facts.id !== undefined ? "id" : Object.keys(facts).find((k) => k.endsWith("_id"))];
  check(contract, sources, { id });
  const more = Object.keys(facts).filter((k) => !PAGING.has(k) && facts[k] !== id);
  if (more.length) throw notTaken(more, ["id"]);
  return id;
}

module.exports = { asks, idFrom, withLists, ids, day, word, amount, flag, oneOf, check, only, said, recordOf, oneRecordFrom, sourcesOf, watched, whichOne, notSaid, notTaken, isForTheModel };
