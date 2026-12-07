"use strict";
/**
 * The Help Center's meaning index (doc/HELP_CENTER.md §8.3).
 *
 *   rank(q, units)   the nearest pieces of Help to a question, best first, or null
 *   refresh(units)   the worker's `help-index` tick: embed what has no vector on the
 *                    current model, drop what nothing says any more
 *
 * `units` is the running release's Help text, `{ key, text }` each (help.service
 * builds it from the guide's passages and the manifests' lines). The platform
 * table `platform.help_passage` (migration 0136) holds only `text_hash`, `model`
 * and the vector: a lookup returns hashes, and this file maps them back to the
 * release's own keys in memory.
 *
 * NOTHING HERE MAY FAIL A SEARCH. No vendor, AI off for the tenant, a vendor that
 * takes more than two seconds or answers with an error, a database that does not
 * answer: `rank` answers null and the words answer alone. Nothing a person typed
 * is logged, kept or cached (§8.5): the question goes to the embeddings vendor
 * (strict-redacted by embeddings.service) and nowhere else.
 */
const crypto = require("node:crypto");
const platformDb = require("../../services/platform/db");
const embeddings = require("../../services/ai/embeddings.service");
const { words, LITTLE } = require("@praxis/shared/guide/search");
const { logger } = require("../../config/logger");

/** Two seconds at most for the question's vector, no retry (§8.3). */
const QUERY_TIMEOUT_MS = 2000;
/** How many nearest vectors a lookup reads. */
const NEAREST = 80;
/**
 * Below this cosine similarity a neighbour is not an answer, only the closest
 * thing in a small corpus: without a floor, any string at all would return
 * something.
 */
const MIN_SIMILARITY = Number(process.env.HELP_MEANING_MIN_SIMILARITY || 0.3);
/** Texts per embeddings call, and the most characters of one text sent. */
const BATCH = 64;
const MAX_CHARS = 6000;

const hashOf = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");
const toVec = (arr) => `[${arr.join(",")}]`;

/**
 * Whether a question is worth embedding, and how much its meaning counts (§8.3):
 * three words or more are embedded; the meaning counts fully when three of them
 * are words of substance, half when the rest are the little words a question is
 * wrapped in ("how do I post an entry").
 */
function weightOf(q) {
  const all = words(q).filter((w) => w.length >= 2);
  if (all.length < 3) return 0;
  const substance = all.filter((w) => !LITTLE.has(w)).length;
  if (!substance) return 0;
  return substance >= 3 ? 1 : 0.5;
}

/** hash → keys, for the units of this release (several keys may share a text). */
function keysByHash(units) {
  const out = new Map();
  for (const u of units) {
    const h = hashOf(clip(u.text));
    const list = out.get(h);
    if (list) list.push(u.key);
    else out.set(h, [u.key]);
  }
  return out;
}

const clip = (text) => String(text || "").slice(0, MAX_CHARS);

/** Resolve within `ms`, else with `fallback`: the vendor's own timeout is the first guard, this the second. */
function within(ms, promise, fallback) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

/**
 * The meaning ranking of a question: the keys of the nearest units, best first,
 * and how much they count. Null when the meaning does not take part, for any
 * reason; the caller then ranks by words alone.
 *
 * @param {string} q
 * @param {{units: () => {key: string, text: string}[], byHash?: Map}} index  the release's units
 * @param {{on: boolean}} opts  `on`: AI is on for this tenant (the assistant switch and budget)
 */
async function rank(q, index, opts = {}) {
  if (!opts.on) return null;
  const weight = weightOf(q);
  if (!weight) return null;
  try {
    const model = await embeddings.currentModel(null);
    if (!model) return null;
    const vec = await within(QUERY_TIMEOUT_MS + 250, embeddings.embedOne(null, q, { timeoutMs: QUERY_TIMEOUT_MS }), undefined);
    if (!Array.isArray(vec) || !vec.length) return null;
    const { rows } = await platformDb.query(
      `SELECT text_hash, 1 - (embedding <=> $1::vector) AS similarity
         FROM platform.help_passage
        WHERE model = $2
        ORDER BY embedding <=> $1::vector
        LIMIT ${NEAREST}`,
      [toVec(vec), model],
    );
    const byHash = index.byHash();
    const keys = [];
    for (const r of rows) {
      if (Number(r.similarity) < MIN_SIMILARITY) continue;
      for (const k of byHash.get(r.text_hash) || []) keys.push(k);
    }
    return keys.length ? { keys, weight } : null;
  } catch (err) {
    // taxonomy: degraded-optional: the meaning is a second opinion; without it the words answer.
    // The question is NOT in this line, nor anywhere else (§8.5).
    logger.warn({ err: { message: err && err.message, code: err && err.code } }, "[help] meaning search unavailable: words alone");
    return null;
  }
}

/**
 * The worker's tick: every unit of the release with a vector on the current
 * model, and nothing more. A tick with nothing new costs two queries and no
 * vendor call. Returns what it did.
 */
async function refresh(units) {
  const model = await embeddings.currentModel(null);
  if (!model) return { skipped: "no embeddings vendor" };
  const wanted = new Map();
  for (const u of units) {
    const text = clip(u.text);
    if (text.trim()) wanted.set(hashOf(text), text);
  }
  const { rows } = await platformDb.query("SELECT text_hash FROM platform.help_passage WHERE model = $1", [model]);
  const have = new Set(rows.map((r) => r.text_hash));
  const missing = [...wanted].filter(([h]) => !have.has(h));

  let embedded = 0;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const vecs = await embeddings.embedBatch(null, slice.map(([, t]) => t));
    // The vendor failed or is gone: stop here, the next tick carries on from what is in.
    if (vecs.length !== slice.length) break;
    const values = [];
    const params = [model];
    slice.forEach(([h], k) => {
      if (!Array.isArray(vecs[k]) || vecs[k].length !== embeddings.dim) return;
      params.push(h, toVec(vecs[k]));
      values.push(`($${params.length - 1}, $1, $${params.length}::vector)`);
    });
    if (!values.length) continue;
    await platformDb.query(
      `INSERT INTO platform.help_passage (text_hash, model, embedding) VALUES ${values.join(", ")}
       ON CONFLICT (text_hash, model) DO NOTHING`,
      params,
    );
    embedded += values.length;
  }

  // What nothing in this release says any more, and every vector of another model, once this
  // model's are all in (so a model change never leaves the search with fewer vectors than before).
  const complete = embedded === missing.length;
  const hashes = [...wanted.keys()];
  const stale = await platformDb.query(
    "DELETE FROM platform.help_passage WHERE model = $1 AND NOT (text_hash = ANY($2::text[]))",
    [model, hashes],
  );
  let others = { rowCount: 0 };
  if (complete) others = await platformDb.query("DELETE FROM platform.help_passage WHERE model <> $1", [model]);
  return { model, units: wanted.size, embedded, missing: missing.length - embedded, dropped: (stale.rowCount || 0) + (others.rowCount || 0) };
}

module.exports = { rank, refresh, weightOf, keysByHash, hashOf, QUERY_TIMEOUT_MS, MIN_SIMILARITY };
