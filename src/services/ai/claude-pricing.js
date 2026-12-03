/**
 * What one Claude call cost, in US dollars, from the `usage` block the API
 * returns. The governance ledger converts it to the tenant's base currency at
 * the day's rate (`governance.service.nativeToBase`), so this file deals in the
 * vendor's own currency only and rounds nothing.
 *
 * WHY THE PRICE LIVES IN CODE AND NOT ON THE VENDOR ROW.
 * Every other vendor is priced from `ai_vendor_credential.cost_per_1k_*`: two
 * flat numbers. A Claude call is five numbers that depend on each other:
 *
 *   · uncached input, cache reads (0.1x) and cache writes (1.25x for the
 *     5-minute cache) are billed at different rates;
 *   · Claude Haiku 5.5 has TWO rate cards, chosen by the size of the whole
 *     prompt: up to 100K tokens it is $0.10 in / $0.50 out per million, above it
 *     $0.50 / $2.50, for every token of that call.
 *
 * Two flat per-1K columns cannot say either, and a vendor row nobody priced
 * meters every call at zero, which is a cap that never trips. So the rate card
 * is here, keyed by model, and an unknown Claude model is priced at the dearest
 * card we know rather than at nothing: overstating spend stops a tenant a
 * little early, understating it lets the cap lie.
 *
 * Source: the Anthropic price list as of November 2026 (cached in the
 * claude-api reference). Re-check it when the default model changes.
 */
"use strict";

/** Cache multipliers on the INPUT rate: reads and the two write lifetimes. */
const CACHE_READ_DEFAULT = 0.1;
const CACHE_WRITE_5M = 1.25;
const CACHE_WRITE_1H = 2;

/**
 * USD per million tokens. `tiers` are tried in order; a tier applies when the
 * call's whole prompt (uncached + cache read + cache write) is at or under
 * `upTo`. The last tier has no ceiling.
 */
const RATE_CARDS = Object.freeze({
  "claude-haiku-5-5": {
    tiers: [
      { upTo: 100_000, input: 0.1, output: 0.5 },
      { upTo: Infinity, input: 0.5, output: 2.5 },
    ],
    cacheRead: CACHE_READ_DEFAULT,
  },
  "claude-sonnet-5-5": { tiers: [{ upTo: Infinity, input: 2, output: 10 }], cacheRead: 0.05 },
  "claude-opus-5-5": { tiers: [{ upTo: Infinity, input: 4, output: 20 }], cacheRead: 0.05 },
  "claude-haiku-4-5": { tiers: [{ upTo: Infinity, input: 1, output: 5 }], cacheRead: CACHE_READ_DEFAULT },
});

/** The card used for a Claude model this file does not know: the dearest. */
const UNKNOWN_MODEL_CARD = RATE_CARDS["claude-opus-5-5"];

/** The prompt size above which Haiku 5.5 bills on its higher card. */
const LONG_PROMPT_TOKENS = 100_000;

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The rate card for `model`, matching an id that carries a platform prefix too. */
function cardFor(model) {
  const id = String(model || "").replace(/^anthropic\./, "").toLowerCase();
  return { card: RATE_CARDS[id] || UNKNOWN_MODEL_CARD, known: Boolean(RATE_CARDS[id]) };
}

/**
 * Split a Claude `usage` block into the token counts the ledger stores.
 *
 * `cache_creation` breaks the write down by lifetime when the API sends it; a
 * response without the breakdown is treated as all 5-minute writes, which is
 * the only lifetime this product asks for.
 */
function tokensOf(usage = {}) {
  const input = n(usage.input_tokens);
  const cacheRead = n(usage.cache_read_input_tokens);
  const cacheWrite = n(usage.cache_creation_input_tokens);
  const byTtl = usage.cache_creation || {};
  const write1h = n(byTtl.ephemeral_1h_input_tokens);
  const write5m = byTtl.ephemeral_5m_input_tokens !== undefined ? n(byTtl.ephemeral_5m_input_tokens) : cacheWrite - write1h;
  return {
    input,
    output: n(usage.output_tokens),
    cacheRead,
    cacheWrite,
    write5m: Math.max(0, write5m),
    write1h,
    prompt: input + cacheRead + cacheWrite,
  };
}

/**
 * Cost of one call in USD (unrounded), plus what it was priced on so a ledger
 * row can be explained later: which card, and whether the long-prompt rate
 * applied.
 */
function costOf(model, usage) {
  const t = tokensOf(usage);
  const { card, known } = cardFor(model);
  const tier = card.tiers.find((x) => t.prompt <= x.upTo) || card.tiers[card.tiers.length - 1];
  const perToken = (rate) => rate / 1_000_000;
  const usd =
    t.input * perToken(tier.input) +
    t.cacheRead * perToken(tier.input) * card.cacheRead +
    t.write5m * perToken(tier.input) * CACHE_WRITE_5M +
    t.write1h * perToken(tier.input) * CACHE_WRITE_1H +
    t.output * perToken(tier.output);
  return { usd, tokens: t, longPrompt: t.prompt > LONG_PROMPT_TOKENS && card.tiers.length > 1, knownModel: known };
}

module.exports = { costOf, tokensOf, cardFor, RATE_CARDS, LONG_PROMPT_TOKENS };
