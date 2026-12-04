"use strict";
/**
 * What a Claude call costs (`claude-pricing.js`). The ledger converts this to
 * CFA at the day's rate and counts it against the organisation's cap, so a
 * wrong number here is a cap that trips early or never.
 *
 * Claude Haiku 5.5, Nov 2026: $0.10 in / $0.50 out per million tokens while the
 * whole prompt is 100K tokens or less, $0.50 / $2.50 above; cache reads 0.1x
 * the input rate, 5-minute cache writes 1.25x.
 */
const { costOf, tokensOf } = require("../../src/services/ai/claude-pricing");

const M = 1_000_000;

test("an ordinary question is priced on the short-prompt card", () => {
  const { usd, longPrompt } = costOf("claude-haiku-5-5", { input_tokens: 20_000, output_tokens: 1_000 });
  expect(longPrompt).toBe(false);
  expect(usd).toBeCloseTo((20_000 * 0.1 + 1_000 * 0.5) / M, 12);
});

test("cache reads cost a tenth, cache writes a quarter more", () => {
  const { usd } = costOf("claude-haiku-5-5", { input_tokens: 1_000, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 4_000, output_tokens: 500 });
  expect(usd).toBeCloseTo((1_000 * 0.1 + 30_000 * 0.1 * 0.1 + 4_000 * 0.1 * 1.25 + 500 * 0.5) / M, 12);
});

test("a prompt over 100K tokens moves EVERY token of that call to the higher card", () => {
  const { usd, longPrompt, tokens } = costOf("claude-haiku-5-5", { input_tokens: 60_000, cache_read_input_tokens: 50_000, output_tokens: 2_000 });
  expect(tokens.prompt).toBe(110_000);
  expect(longPrompt).toBe(true);
  expect(usd).toBeCloseTo((60_000 * 0.5 + 50_000 * 0.5 * 0.1 + 2_000 * 2.5) / M, 12);
});

test("exactly 100K stays on the short card", () => {
  expect(costOf("claude-haiku-5-5", { input_tokens: 100_000, output_tokens: 0 }).longPrompt).toBe(false);
});

test("an unknown Claude model is priced at the dearest card, never at zero", () => {
  const { usd, knownModel } = costOf("claude-future-9", { input_tokens: 1_000, output_tokens: 1_000 });
  expect(knownModel).toBe(false);
  expect(usd).toBeCloseTo((1_000 * 4 + 1_000 * 20) / M, 12);
});

test("the 1-hour cache write lifetime is priced at 2x when the API reports it", () => {
  const t = tokensOf({ input_tokens: 0, cache_creation_input_tokens: 3_000, cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 2_000 } });
  expect(t.write5m).toBe(1_000);
  expect(t.write1h).toBe(2_000);
  const { usd } = costOf("claude-haiku-5-5", { cache_creation_input_tokens: 3_000, cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 2_000 } });
  expect(usd).toBeCloseTo((1_000 * 0.1 * 1.25 + 2_000 * 0.1 * 2) / M, 12);
});
