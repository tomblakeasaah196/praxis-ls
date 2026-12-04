/**
 * The chat vendor chain — which providers can answer a chat call, and the
 * order they are tried in when nobody has chosen otherwise.
 *
 * WHY THIS IS ITS OWN FILE. `llm.service` (the runtime) needs the list to build
 * the chain, and `platform/ai-vendor.service` (the console's store) needs it to
 * refuse "make `groq` the primary chat provider" — Groq is voice-to-text and
 * would resolve, be tried first on every turn, 404, and fall back, forever.
 * The runtime requires the store, so the store cannot require the runtime
 * without a cycle; the list lives beneath both.
 *
 * CLAUDE FIRST, GEMINI BEHIND IT (owner decision, 3 Dec 2026). Claude Haiku 5.5
 * (`anthropic`) is the primary; Google Gemini is the fallback, used when Claude
 * is down, refuses a request, or has no key yet. DeepSeek is no longer a chat
 * vendor: it is not offered as primary and no chain reaches it. Its credential
 * row stays in the platform table (deactivated by platform migration 0133) so
 * the history of what it cost remains readable.
 *
 * Adding a chat vendor means adding it HERE and to `ENV_VENDORS` in
 * `llm.service` (the .env-fallback shape); the console can then offer it as
 * primary once its `ai_vendor_credential` row exists. A vendor that does not
 * speak OpenAI's /chat/completions also needs an adapter in `callVendor`, as
 * Claude has (`claude.provider`).
 */
"use strict";

/** Vendors that can answer a chat call, i.e. can be primary. */
const CHAT_VENDORS = Object.freeze(["anthropic", "gemini", "openai"]);

/**
 * The chain used when the platform has not chosen a primary (or cannot be
 * asked — the platform DB is unreachable at boot). Order matters: the first
 * is tried first.
 */
const DEFAULT_CHAIN = Object.freeze(["anthropic", "gemini"]);
const DEFAULT_PRIMARY = DEFAULT_CHAIN[0];
const DEFAULT_FALLBACK = DEFAULT_CHAIN[1];

/**
 * The ordered chain for a given first choice: `first`, then the default chain
 * with `first` removed. A chosen primary therefore always keeps a DISTINCT
 * fallback behind it (audit B2: a chain whose primary equals its fallback has
 * nothing to fall back to), and choosing the default primary yields the
 * default chain exactly.
 *
 * `first` is NOT checked against `CHAT_VENDORS` here. A caller that pins a
 * vendor by name (`llm.chat({ vendorName: "gemini" })`) is asking for exactly
 * that vendor first. The check belongs where the name is untrusted:
 * `setChatPrimary` at write time and `preferredPrimary` at read time, both on
 * the platform flag.
 */
function chainFrom(first) {
  const head = first || DEFAULT_PRIMARY;
  return [head, ...DEFAULT_CHAIN.filter((v) => v !== head)];
}

module.exports = { CHAT_VENDORS, DEFAULT_CHAIN, DEFAULT_PRIMARY, DEFAULT_FALLBACK, chainFrom };
