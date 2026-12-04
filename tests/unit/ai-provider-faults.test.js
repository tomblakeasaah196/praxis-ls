"use strict";
/**
 * AI provider failures reach the operator (4 Dec 2026).
 *
 * Claude was refused on every question and Gemini failed every second step,
 * and the Faults page showed nothing: a vendor failure was a `logger.warn`
 * line, "handled" by moving to the next vendor. And the person read only the
 * LAST vendor's words, so why Claude never answered was invisible.
 *
 *   · every vendor's words are in the failure text, not only the last one's;
 *   · a turn with no answer is an `error` on the Faults page, a turn another
 *     vendor rescued is a `warning`, both carrying the vendor's own words;
 *   · the admin console's card learns when each vendor last answered or failed;
 *   · Gemini 2.5 no longer gets the Gemini 3 placeholder signature.
 */
jest.mock("axios");
jest.mock("../../src/services/ai/claude.provider", () => require("../helpers/claude-as-openai"));
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: jest.fn() }));
jest.mock("../../src/services/ai/vendor-status", () => ({ noteSuccess: jest.fn(), noteFailure: jest.fn(), read: jest.fn(async () => ({})) }));
jest.mock("../../src/services/platform/ai-vendor.service", () => ({
  getConfig: jest.fn(async (name) => {
    if (name === "anthropic") return { vendor: "anthropic", api_key: "k", endpoint_url: "https://api.anthropic.com", model: "claude-haiku-5-5", is_active: true };
    if (name === "gemini") return { vendor: "gemini", api_key: "k", endpoint_url: "https://gemini.example/v1beta/openai", model: "gemini-2.5-flash", is_active: true };
    return null;
  }),
  getChatPrimary: jest.fn(async () => null),
}));

const axios = require("axios");
const llm = require("../../src/services/ai/llm.service");
const { report } = require("../../src/shared/observability/error-reporter");
const vendorStatus = require("../../src/services/ai/vendor-status");
const { logger } = require("../../src/config/logger");

const refused = (status, message) => ({ response: { status, data: { error: { message } } }, message: `Request failed with status code ${status}` });
const answer = (text) => ({ data: { choices: [{ message: { content: text }, finish_reason: "stop" }], usage: {}, model: "gemini-2.5-flash" } });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(logger, "warn").mockImplementation(() => {});
  jest.spyOn(logger, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("when every vendor fails, the person reads EACH vendor's words and the Faults page gets an error", async () => {
  axios.post
    .mockRejectedValueOnce(refused(400, "tools.3.custom.input_schema: bad schema"))
    .mockRejectedValueOnce(refused(400, "Request contains an invalid argument."));

  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "How many employees?" }] });

  expect(res.provider).toBeNull();
  expect(res.text).toBe(
    "Praxis AI could not answer this question: Claude returned an error (400): tools.3.custom.input_schema: bad schema. " +
      "Gemini returned an error (400): Request contains an invalid argument. Please try again. " +
      "If it happens again, a Praxis administrator should check the AI providers in the admin console, under Integrations.",
  );
  expect(res.text).not.toMatch(/—/);
  expect(report).toHaveBeenCalledTimes(1);
  const [err, meta] = report.mock.calls[0];
  expect(err.name).toBe("AiProviderError");
  expect(err.message).toMatch(/^Praxis AI gave no answer, every AI provider failed: Claude returned an error \(400\): tools\.3/);
  expect(err.message).toMatch(/Gemini returned an error \(400\): Request contains an invalid argument$/);
  expect(meta).toMatchObject({ origin: "server", severity: "error", route: "ai/chat", extra: { answered_by: null } });
  expect(meta.extra.failures.map((f) => f.vendor)).toEqual(["anthropic", "gemini"]);
  expect(vendorStatus.noteFailure).toHaveBeenCalledWith("anthropic", expect.objectContaining({ status: 400, message: "tools.3.custom.input_schema: bad schema" }));
  expect(vendorStatus.noteFailure).toHaveBeenCalledWith("gemini", expect.objectContaining({ status: 400 }));
  expect(vendorStatus.noteSuccess).not.toHaveBeenCalled();
});

test("when Claude fails and Gemini answers, the answer stands and the Faults page gets a warning with Claude's words", async () => {
  axios.post
    .mockRejectedValueOnce(refused(400, "messages.1: system message not allowed here"))
    .mockResolvedValueOnce(answer("There are 8 employees."));

  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "How many employees?" }] });

  expect(res.provider).toBe("gemini");
  expect(res.text).toBe("There are 8 employees.");
  expect(report).toHaveBeenCalledTimes(1);
  const [err, meta] = report.mock.calls[0];
  expect(err.message).toBe("AI provider failed, Gemini answered instead: Claude returned an error (400): messages.1: system message not allowed here");
  expect(meta).toMatchObject({ severity: "warning", extra: { answered_by: "gemini" } });
  expect(res.health.find((e) => e.kind === "fallback").detail.failures).toEqual([
    { vendor: "anthropic", status: 400, message: "messages.1: system message not allowed here" },
  ]);
  expect(vendorStatus.noteSuccess).toHaveBeenCalledWith("gemini");
});

test("a turn that simply works reports nothing", async () => {
  axios.post.mockResolvedValueOnce(answer("Hello."));
  await llm.chat({ client: {}, messages: [{ role: "user", content: "hi" }] });
  expect(report).not.toHaveBeenCalled();
  expect(vendorStatus.noteSuccess).toHaveBeenCalledWith("anthropic");
});

test("the streaming path reports the same way", async () => {
  axios.post.mockImplementation(async (url) => {
    throw refused(400, String(url).includes("anthropic") ? "claude said no" : "gemini said no");
  });
  const out = [];
  for await (const c of llm.chatStream({ client: {}, messages: [{ role: "user", content: "hi" }] })) out.push(c);
  const last = out[out.length - 1];
  expect(last.text).toMatch(/Claude returned an error \(400\): claude said no\. Gemini returned an error \(400\): gemini said no\. Please try again/);
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0][1]).toMatchObject({ severity: "error", route: "ai/chat-stream" });
});

test("Gemini 2.5 gets a call another vendor made WITHOUT the Gemini 3 placeholder signature", async () => {
  const platform = require("../../src/services/platform/ai-vendor.service");
  platform.getConfig.mockImplementation(async (name) => (name === "gemini"
    ? { vendor: "gemini", api_key: "k", endpoint_url: "https://gemini.example/v1beta/openai", model: "gemini-2.5-flash", is_active: true }
    : null));
  axios.post.mockResolvedValueOnce(answer("There are 8 employees."));
  await llm.chat({
    client: {},
    messages: [
      { role: "user", content: "How many employees?" },
      { role: "assistant", content: null, tool_calls: [
        { id: "toolu_1", type: "function", function: { name: "list_employees", arguments: "{}" } },
        { id: "call_2", type: "function", function: { name: "aggregate_data", arguments: "{}" }, extra_content: { google: { thought_signature: "OWN-SIG" } } },
      ] },
      { role: "tool", tool_call_id: "toolu_1", content: "{\"rows\":8}" },
      { role: "tool", tool_call_id: "call_2", content: "{\"rows\":1}" },
    ],
  });
  const sent = axios.post.mock.calls[0][1].messages[1];
  expect(sent.tool_calls[0]).not.toHaveProperty("extra_content");
  // Its own signature still goes back untouched.
  expect(sent.tool_calls[1].extra_content.google.thought_signature).toBe("OWN-SIG");
});

describe("a streamed tool call always goes back as valid JSON", () => {
  async function* chunks(parts) {
    for (const p of parts) yield Buffer.from(p);
  }
  const frame = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
  const streamOf = async (parts) => {
    const platform = require("../../src/services/platform/ai-vendor.service");
    platform.getConfig.mockImplementation(async (name) => (name === "gemini"
      ? { vendor: "gemini", api_key: "k", endpoint_url: "https://gemini.example/v1beta/openai", model: "gemini-2.5-flash", is_active: true }
      : null));
    axios.post.mockResolvedValueOnce({ data: chunks(parts) });
    const out = [];
    for await (const c of llm.chatStream({ client: {}, messages: [{ role: "user", content: "How many employees?" }], tools: [] })) out.push(c);
    return out[out.length - 1].toolCalls;
  };

  test("a call the vendor repeats in a later chunk is not glued into `{...}{...}`", async () => {
    const call = { index: 0, id: "c1", type: "function", function: { name: "list_employees", arguments: "{\"active\":true}" } };
    const calls = await streamOf([frame({ tool_calls: [call] }), frame({ tool_calls: [call] }), frame({}, "tool_calls"), "data: [DONE]\n\n"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].function).toEqual({ name: "list_employees", arguments: "{\"active\":true}" });
  });

  test("calls streamed WITHOUT an index stay separate calls, each with its own arguments", async () => {
    const calls = await streamOf([
      frame({ tool_calls: [{ id: "c1", type: "function", function: { name: "list_employees", arguments: "{\"active\":true}" } }] }),
      frame({ tool_calls: [{ id: "c2", type: "function", function: { name: "list_departments", arguments: "{}" } }] }),
      frame({}, "tool_calls"),
      "data: [DONE]\n\n",
    ]);
    expect(calls.map((c) => [c.id, c.function.name, c.function.arguments])).toEqual([
      ["c1", "list_employees", "{\"active\":true}"],
      ["c2", "list_departments", "{}"],
    ]);
  });

  test("a cut or unreadable argument string goes back as {}", async () => {
    const calls = await streamOf([
      frame({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "list_employees", arguments: "{\"active\":tr" } }] }),
      frame({}, "tool_calls"),
      "data: [DONE]\n\n",
    ]);
    expect(calls[0].function.arguments).toBe("{}");
  });
});
