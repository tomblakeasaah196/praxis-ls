"use strict";
/**
 * Claude Haiku 5.5 has NO server-side fallback for a refusal
 * (`stop_reason: "refusal"`): a declined request stays declined unless the
 * client moves it. `llm.service` moves it to Gemini, records the event, and
 * keeps the declined call's bill (it was charged) on `spent`, so the ledger and
 * the cap see it.
 */
jest.mock("axios");
jest.mock("../../src/services/ai/claude.provider", () => ({
  call: jest.fn(),
  stream: jest.fn(),
  statusOf: (err) => (err && typeof err.status === "number" ? err.status : err && err.response ? err.response.status : null),
  isTimeout: () => false,
}));
jest.mock("../../src/services/platform/ai-vendor.service", () => ({
  getConfig: jest.fn(async (name) => ({ vendor: name, api_key: "k", endpoint_url: `https://${name}.example`, model: `${name}-model`, is_active: true })),
  getChatPrimary: jest.fn(async () => null),
}));

const axios = require("axios");
const claude = require("../../src/services/ai/claude.provider");
const llm = require("../../src/services/ai/llm.service");
const { logger } = require("../../src/config/logger");

const refused = {
  provider: "anthropic", model: "claude-haiku-5-5", text: "", toolCalls: [], raw: [],
  finishReason: "refusal", refusal: { type: "refusal", category: "general_harms" },
  usage: { prompt_tokens: 900, completion_tokens: 0, cost_usd: 0.00009 },
};
const gemini = (text) => ({ data: { choices: [{ message: { content: text }, finish_reason: "stop" }], model: "gemini-2.5-flash", usage: { prompt_tokens: 5, completion_tokens: 5 } } });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(logger, "warn").mockImplementation(() => {});
  jest.spyOn(logger, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("a Claude refusal is answered by Gemini, and the declined call is still metered", async () => {
  claude.call.mockResolvedValueOnce(refused);
  axios.post.mockResolvedValueOnce(gemini("Answer from Gemini."));

  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "hi" }] });

  expect(res.provider).toBe("gemini");
  expect(res.text).toBe("Answer from Gemini.");
  expect(res.health.map((e) => e.kind)).toEqual(expect.arrayContaining(["refusal", "fallback"]));
  expect(res.health.find((e) => e.kind === "refusal").detail).toEqual({ category: "general_harms" });
  expect(res.spent).toEqual([{ provider: "anthropic", model: "claude-haiku-5-5", usage: refused.usage, refused: true }]);
});

test("when every vendor declines, the person is told so plainly, and nothing is invented", async () => {
  claude.call.mockResolvedValueOnce(refused);
  axios.post.mockRejectedValueOnce({ response: { status: 503 } });

  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "hi" }] });

  expect(res.text).toMatch(/cannot help with that request/);
  expect(res.toolCalls).toEqual([]);
  expect(res.refusal).toBeTruthy();
  expect(res.spent).toHaveLength(1);
});

test("streaming: text Claude streamed before declining is retracted with a reset, then Gemini answers", async () => {
  claude.stream.mockImplementationOnce(async function* () {
    yield { delta: "Partial ", done: false };
    yield { ...refused, delta: "", done: true };
  });
  // Gemini's stream: the mocked axios answers a non-stream body, so the
  // generic path falls back to a single complete chunk.
  axios.post.mockRejectedValueOnce(new Error("no stream")).mockResolvedValueOnce(gemini("Streamed by Gemini."));

  const chunks = [];
  for await (const c of llm.chatStream({ client: {}, messages: [{ role: "user", content: "hi" }] })) chunks.push(c);

  const resetAt = chunks.findIndex((c) => c.reset);
  expect(chunks[0]).toMatchObject({ delta: "Partial " });
  expect(resetAt).toBeGreaterThan(0);
  const last = chunks[chunks.length - 1];
  expect(last).toMatchObject({ done: true, provider: "gemini", text: "Streamed by Gemini." });
  expect(last.spent).toHaveLength(1);
});
