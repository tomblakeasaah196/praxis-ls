"use strict";
/**
 * Praxis AI's tools, by meaning.
 *
 *   nearest(vec, q)   the tools nearest a question, best first, or null
 *   refresh()         the worker's `ai-tool-index` tick: embed what has no vector
 *                     on the current model, drop what no tool says any more
 *
 * The words choose most of a turn's tools (tool-selection.js). This finds the
 * ones no word names: a question in a person's own words, or in French, of a
 * tool described in English. Each tool is embedded as what it is, the screen
 * it is reached from and its area, in both languages (`describe`).
 *
 * Built like the Help Center's index (modules/help/help-meaning.js), and for
 * the same reasons: the texts ship with the release and are the same for every
 * company, so one platform table (`platform.ai_tool_passage`, migration 0151)
 * holds a hash, the model and the vector, and this file maps a hash back to
 * its tools in memory.
 *
 * A QUESTION COSTS NOTHING MORE. The vector is the one the turn already has
 * for the knowledge search (retrieval.service.js hands it over); it is not
 * embedded a second time, and it is kept nowhere.
 *
 * NOTHING HERE MAY FAIL A TURN. No vendor, a table that is not there yet, a
 * database that does not answer: `nearest` answers null and the words choose
 * alone, as they did before.
 */
const crypto = require("node:crypto");
const platformDb = require("../platform/db");
const embeddings = require("./embeddings.service");
const { describe } = require("./tool-selection");
const { LITTLE } = require("@praxis/shared/guide/search");
const { fold } = require("@praxis/shared/schemas/search");
const { logger } = require("../../config/logger");

/** How many nearest tools a lookup reads: more than the places kept for them, because some are not this person's. */
const NEAREST = 48;
/**
 * Below this a neighbour is only the closest thing there is, not a match. A
 * junk filter like retrieval's, deliberately low: a place given to a weak
 * match costs one of the weakest word matches, a floor set too high would
 * switch the meaning off.
 */
const MIN_SIMILARITY = 0.15;
/** Texts per embeddings call, and the most characters of one text sent. */
const BATCH = 64;
const MAX_CHARS = 2000;

const hashOf = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");
const toVec = (arr) => `[${arr.join(",")}]`;
const clip = (text) => String(text || "").slice(0, MAX_CHARS);

/**
 * Every tool of this release that the assistant may be handed, as
 * `{ key, text }`. Built once: the catalogue comes from the modules' own
 * manifests (action-registrar), which ship with the release.
 */
let cached = null;
function units() {
  if (cached) return cached;
  // Required here, not at the top: it loads every module's manifest.
  const { buildCatalogue } = require("./action-registrar");
  cached = buildCatalogue()
    .filter((t) => t.ai_enabled)
    .map((t) => ({ key: t.action_key, text: clip(describe(t)) }));
  return cached;
}

/** hash → the tools that say that text (two tools may say the same). */
let byHash = null;
function keysByHash() {
  if (byHash) return byHash;
  byHash = new Map();
  for (const u of units()) {
    const h = hashOf(u.text);
    byHash.set(h, [...(byHash.get(h) || []), u.key]);
  }
  return byHash;
}

/** A question worth reading by meaning: two words of substance ("oui", "ok go ahead" say nothing a tool is near to). */
function worthAsking(q) {
  const words = fold(q || "").match(/[a-z]{2,}/g) || [];
  return words.filter((w) => !LITTLE.has(w)).length >= 2;
}

/**
 * The action keys nearest the question, best first, or null when the meaning
 * takes no part (the caller then chooses by words alone).
 *
 * @param {number[]} vec  the question's vector, as the knowledge search embedded it
 * @param {string}   q    the question, only to tell whether it says enough
 */
async function nearest(vec, q) {
  if (!Array.isArray(vec) || !vec.length || !worthAsking(q)) return null;
  try {
    const model = await embeddings.currentModel(null);
    if (!model) return null;
    // Exact: the table has no vector index (0151), so every row is scored.
    const { rows } = await platformDb.query(
      `SELECT text_hash, 1 - (embedding <=> $1::vector) AS similarity
         FROM platform.ai_tool_passage
        WHERE model = $2
        ORDER BY embedding <=> $1::vector
        LIMIT ${NEAREST}`,
      [toVec(vec), model],
    );
    const known = keysByHash();
    const keys = [];
    for (const r of rows) {
      if (Number(r.similarity) < MIN_SIMILARITY) break;
      for (const k of known.get(r.text_hash) || []) keys.push(k);
    }
    return keys.length ? keys : null;
  } catch (err) {
    // taxonomy: degraded-optional: the meaning is a second opinion; without it the words choose.
    // The question is NOT in this line, nor anywhere else.
    logger.warn({ err: { message: err && err.message, code: err && err.code } }, "[ai] tools by meaning unavailable: chosen by words alone");
    return null;
  }
}

/**
 * The worker's tick: every tool of the release with a vector on the current
 * model, and nothing more. A tick with nothing new costs two queries and no
 * vendor call. Returns what it did.
 */
async function refresh(list = units()) {
  const model = await embeddings.currentModel(null);
  if (!model) return { skipped: "no embeddings vendor" };
  const wanted = new Map();
  for (const u of list) {
    const text = clip(u.text);
    if (text.trim()) wanted.set(hashOf(text), text);
  }
  const { rows } = await platformDb.query("SELECT text_hash FROM platform.ai_tool_passage WHERE model = $1", [model]);
  const have = new Set(rows.map((r) => r.text_hash));
  const missing = [...wanted].filter(([h]) => !have.has(h));

  let embedded = 0;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const vecs = await embeddings.embedBatch(null, slice.map(([, t]) => t));
    // The vendor failed or is gone: stop here, the next tick carries on from what is in.
    if (!Array.isArray(vecs) || vecs.length !== slice.length) break;
    const values = [];
    const params = [model];
    slice.forEach(([h], k) => {
      if (!Array.isArray(vecs[k]) || vecs[k].length !== embeddings.dim) return;
      params.push(h, toVec(vecs[k]));
      values.push(`($${params.length - 1}, $1, $${params.length}::vector)`);
    });
    if (!values.length) continue;
    await platformDb.query(
      `INSERT INTO platform.ai_tool_passage (text_hash, model, embedding) VALUES ${values.join(", ")}
       ON CONFLICT (text_hash, model) DO NOTHING`,
      params,
    );
    embedded += values.length;
  }

  // What no tool says any more, and every vector of another model, once this
  // model's are all in (so a model change never leaves fewer vectors than before).
  const stale = await platformDb.query(
    "DELETE FROM platform.ai_tool_passage WHERE model = $1 AND NOT (text_hash = ANY($2::text[]))",
    [model, [...wanted.keys()]],
  );
  let others = { rowCount: 0 };
  if (embedded === missing.length) others = await platformDb.query("DELETE FROM platform.ai_tool_passage WHERE model <> $1", [model]);
  return { model, tools: wanted.size, embedded, missing: missing.length - embedded, dropped: (stale.rowCount || 0) + (others.rowCount || 0) };
}

module.exports = { nearest, refresh, units, worthAsking, hashOf, NEAREST, MIN_SIMILARITY };
