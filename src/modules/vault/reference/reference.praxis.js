/**
 * Praxis AI reads a page of a scan our own server could not (reference.scan.js):
 * the picture goes to the service that reads documents, and its text comes back.
 * The texts every company reads are read once and paid once, by us. A company's
 * own count in its AI budget and stop at its limit; the page then stays marked.
 *
 * Every refusal is null, never an error: the page keeps what we read of it.
 */
"use strict";
const { logger } = require("../../../config/logger");
const vision = require("../../../services/ai/vision.service");
const platformVendors = require("../../../services/platform/ai-vendor.service");
const health = require("../../../services/platform/service-health.service");
const governance = require("../../ai/governance/governance.service");

const FEATURE = "learning.scan";

/** `{ text, provider, model, inputTokens, outputTokens }`, or null when the service does not answer. */
async function read(picture) {
  if (await health.isPaused("ocr")) return null;
  try {
    const out = await vision.transcribe({ image: picture, vendor: await platformVendors.getConfig("gemini") });
    health.success("ocr");
    return out;
  } catch (err) {
    logger.warn({ err: err.message }, "[reference] Praxis AI did not read a page of a scan");
    await health.failure("ocr", err, { what: "learning-scan" });
    return null;
  }
}

async function forEveryone(picture) {
  const out = await read(picture);
  if (out) logger.info({ tokens: out.inputTokens + out.outputTokens }, "[reference] Praxis AI read a page of an included text");
  return out && out.text;
}

async function forCompany(withDb, picture) {
  const gate = await withDb((c) => governance.canUseFeature(c, { featureKey: FEATURE }));
  if (!gate.allowed) return null;
  const began = Date.now();
  const out = await read(picture);
  await withDb((c) => governance.recordUsage(c, {
    featureKey: FEATURE, callType: "learning.scan_page", latencyMs: Date.now() - began, wasSuccessful: Boolean(out),
    ...(out ? { provider: out.provider, model: out.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens } : {}),
  }));
  return out && out.text;
}

module.exports = { forEveryone, forCompany };
