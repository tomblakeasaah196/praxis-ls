/**
 * Embeddings — OpenAI-compatible endpoint. Platform-first: creds/endpoint/model
 * from the shared platform.ai_vendor_credential "embeddings" row; falls back to .env
 * (OPENAI_API_KEY/OPENAI_BASE_URL/EMBEDDINGS_MODEL) per BUILD_CONVENTIONS §7. The
 * pgvector dimension is a schema constant. With no vendor configured at all we
 * return empty vectors and the chunk embedding stays NULL — retrieval finds no
 * vector hits.
 *
 * ── EVERY TEXT IS STRICT-REDACTED HERE (audit A1) ───────────────────────────
 *
 * This is the one choke point the embeddings vendor is reached through, so the
 * scrub lives here rather than at each caller. It covers BOTH sides on purpose:
 * `ingest.service` embeds the corpus through `embedBatch` and `retrieval`
 * embeds the query through `embedOne`, so corpus and query are masked
 * identically and a query still matches what was indexed. Masking only one side
 * would have been a privacy gain of nothing and a recall loss of a great deal.
 *
 * `redactExternal` is the right class here: the vendor sees every chunk of the
 * tenant's corpus, and a vector derived from it is stored. Amounts and ERP
 * references survive the scrub, so "receivables over 100,000,000" still embeds
 * as the question the user asked.
 */
"use strict";

const axios = require("axios");
const { config } = require("../../config/env");
const platformVendors = require("../platform/ai-vendor.service");
const { logger } = require("../../config/logger");
const { redactExternal } = require("./redact");

async function resolveVendor(_client) {
  // Shared deploy-wide key (platform.ai_vendor_credential), env fallback.
  const db = await platformVendors.getConfig("embeddings");
  if (db && db.is_active !== false && db.api_key && db.endpoint_url) return db;
  if (config.OPENAI_API_KEY && config.OPENAI_BASE_URL) {
    return { api_key: config.OPENAI_API_KEY, endpoint_url: config.OPENAI_BASE_URL, model: config.EMBEDDINGS_MODEL };
  }
  return null;
}

/**
 * `opts.timeoutMs` bounds one call: the Help Center's question is embedded with
 * two seconds at most, no retry (doc/HELP_CENTER.md §8.3), where the corpus
 * keeps the minute it always had. A failure of either is an empty answer, never
 * a throw, so a caller falls back to words.
 */
async function embedBatch(client, texts, opts = {}) {
  if (!texts || texts.length === 0) return [];
  let vendor = null;
  try {
    vendor = await resolveVendor(client);
  } catch (err) {
    // taxonomy: degraded-optional: the platform DB did not answer for the vendor row, so no vectors this time.
    logger.warn({ err }, "embeddings vendor unresolved -> skipping vectors");
    return [];
  }
  if (!vendor) return [];
  const health = require("../platform/service-health.service");
  // Paused (out of credit, refused): answer from words, as with no vendor,
  // and do not knock on a door that is shut (decision 4, audit 08/12).
  if (await health.isPaused("embeddings")) return [];
  try {
    const vectors = await callVendor(vendor, texts, opts.timeoutMs || 60000);
    health.success("embeddings");
    return vectors;
  } catch (err) {
    logger.warn({ err }, "embeddings call failed -> skipping vectors");
    // Audit 08/12: this returned [] and nothing else, so knowledge-base
    // grounding could be off for days unseen. A provider failure counts toward
    // pausing it (one fault, one alert); our own bad request is a fault. A
    // timeout inside a tight budget (the Help Center's 2 seconds) says the
    // budget was tight, not that the provider is down, so it is not counted.
    const tight = opts.timeoutMs && opts.timeoutMs < 10000 && health.classify(err) === "provider" && !(err.response && err.response.status);
    if (!tight) health.failure("embeddings", err, { what: "embed" });
    return [];
  }
}

async function callVendor(vendor, texts, timeout) {
  const base = String(vendor.endpoint_url).replace(/\/$/, "");
  const { data } = await axios.post(
    `${base}/embeddings`,
    { model: vendor.model || config.EMBEDDINGS_MODEL, input: texts.map(redactExternal) },
    { headers: { Authorization: `Bearer ${vendor.api_key}`, "Content-Type": "application/json" }, timeout },
  );
  return (data.data || []).map((d) => d.embedding);
}

/** The 15-minute re-test while embeddings are paused: one word. */
async function probe() {
  const vendor = await resolveVendor(null);
  if (!vendor) return true;
  await callVendor(vendor, ["ping"], 20000);
  return true;
}

try {
  require("../platform/service-health.service").registerProbe("embeddings", probe);
} catch (err) {
  // Without the probe, a real call still re-tests embeddings every 15 minutes.
  logger.warn({ err }, "embeddings re-test probe not registered");
}

const embedOne = async (client, text, opts) => (await embedBatch(client, [text], opts))[0];

/**
 * The model the vendor embeds with now, or null when there is no vendor. A
 * stored vector is only comparable with one of the same model, so the Help
 * Center's index keys every vector by it.
 */
async function currentModel(client) {
  try {
    const vendor = await resolveVendor(client);
    return vendor ? vendor.model || config.EMBEDDINGS_MODEL || null : null;
  } catch {
    // taxonomy: degraded-optional: no vendor row readable means no meaning search; the words answer alone.
    return null;
  }
}

/**
 * Resolution-only health of the embeddings vendor (audit E4). `retrieve()`
 * returns [] when no embeddings vendor is configured, so the assistant silently
 * runs with ZERO knowledge-base grounding (tool reads only) and nothing says so.
 * This makes that state legible — surfaced at boot (a one-time WARN) and
 * available to a future AI Control panel. No external call: it only checks that a
 * usable credential + endpoint resolve, mirroring the chat-vendor health check.
 */
async function checkEmbeddingsHealth(client) {
  let vendor = null;
  try {
    vendor = await resolveVendor(client);
  } catch {
    /* @silent:boot — platform DB may not answer yet; report unresolved. */
    vendor = null;
  }
  const resolved = Boolean(vendor && vendor.api_key && vendor.endpoint_url);
  return {
    // ok === grounding is available; when false, the assistant answers from tool
    // reads alone, with no knowledge-base recall.
    ok: resolved,
    groundingEnabled: resolved,
    model: (vendor && vendor.model) || config.EMBEDDINGS_MODEL || null,
    checkedAt: new Date().toISOString(),
  };
}

module.exports = { embedBatch, embedOne, currentModel, checkEmbeddingsHealth, dim: config.EMBEDDINGS_DIM };
