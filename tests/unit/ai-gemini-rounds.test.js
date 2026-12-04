"use strict";
/**
 * Gemini answering a multi-round question (found live on SmartLS TEST,
 * 4 Dec 2026: with no Claude key yet, Gemini read the 8 employees, then the
 * second round failed and the person read "not connected yet").
 *
 *   · Gemini 3 signs each function call (extra_content.google.thought_signature)
 *     and answers 400 when the next request does not send it back. The streaming
 *     parser dropped it. It is now kept, and a call another vendor made gets
 *     Google's documented placeholder.
 *   · The SSE parser split each network chunk on its own newlines, so a `data:`
 *     line straddling two packets was lost (a tool call's arguments in two
 *     halves). Partial lines now carry over.
 *   · When every vendor that was tried FAILS, the person reads the vendor's own
 *     error, not "not connected yet" (the owner's rule: errors say what happened).
 */
jest.mock("axios");
jest.mock("../../src/services/ai/claude.provider", () => require("../helpers/claude-as-openai"));
jest.mock("../../src/services/platform/ai-vendor.service", () => ({
  getConfig: jest.fn(async (name) => (name === "gemini"
    ? { vendor: "gemini", api_key: "k", endpoint_url: "https://gemini.example/v1beta/openai", model: "gemini-3-flash", is_active: true }
    : null)),
  getChatPrimary: jest.fn(async () => null),
}));

const axios = require("axios");
const llm = require("../../src/services/ai/llm.service");
const { logger } = require("../../src/config/logger");

async function* chunks(parts) {
  for (const p of parts) yield Buffer.from(p);
}
const drain = async (gen) => {
  const out = [];
  for await (const c of gen) out.push(c);
  return out;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(logger, "warn").mockImplementation(() => {});
  jest.spyOn(logger, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("a streamed tool call keeps Gemini's signature, even when its data line is split across two packets", async () => {
  const frame = JSON.stringify({
    choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "list_employees", arguments: "{\"active\":true}" }, extra_content: { google: { thought_signature: "SIG-abc" } } }] } }],
  });
  const line = `data: ${frame}\n\n`;
  const cut = Math.floor(line.length / 2);
  axios.post.mockResolvedValueOnce({
    data: chunks([line.slice(0, cut), line.slice(cut), "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\n", "data: [DONE]\n\n"]),
  });

  const out = await drain(llm.chatStream({ client: {}, messages: [{ role: "user", content: "How many employees?" }], tools: [] }));
  const last = out[out.length - 1];

  expect(last.provider).toBe("gemini");
  expect(last.toolCalls).toEqual([
    { id: "call_1", type: "function", function: { name: "list_employees", arguments: "{\"active\":true}" }, extra_content: { google: { thought_signature: "SIG-abc" } } },
  ]);
});

test("round two sends the signature back to Gemini, and signs a call Gemini did not make with Google's placeholder", async () => {
  axios.post.mockResolvedValueOnce({ data: { choices: [{ message: { content: "There are 8 employees." }, finish_reason: "stop" }], usage: {} } });
  await llm.chat({
    client: {},
    messages: [
      { role: "user", content: "How many employees?" },
      { role: "assistant", content: null, tool_calls: [
        { id: "call_1", type: "function", function: { name: "list_employees", arguments: "{}" }, extra_content: { google: { thought_signature: "SIG-abc" } } },
        { id: "toolu_9", type: "function", function: { name: "aggregate_data", arguments: "{}" } },
      ], _claude: [{ type: "thinking", thinking: "", signature: "claude" }] },
      { role: "tool", tool_call_id: "call_1", content: "{\"rows\":8}" },
      { role: "tool", tool_call_id: "toolu_9", content: "{\"rows\":1}" },
    ],
  });
  const sent = axios.post.mock.calls[0][1].messages[1];
  expect(sent.tool_calls[0].extra_content.google.thought_signature).toBe("SIG-abc");
  expect(sent.tool_calls[1].extra_content.google.thought_signature).toBe("skip_thought_signature_validator");
  expect(sent).not.toHaveProperty("_claude");
});

test("when the vendor fails, the person reads what it said, not 'not connected yet'", async () => {
  axios.post.mockRejectedValueOnce({
    response: { status: 400, data: [{ error: { message: "Function call is missing a thought_signature in functionCall parts." } }] },
    message: "Request failed with status code 400",
  });
  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "hi" }] });
  expect(res.provider).toBeNull();
  expect(res.text).toMatch(/^Praxis AI could not answer this question: Gemini returned an error \(400\): Function call is missing a thought_signature/);
  expect(res.text).not.toMatch(/not connected/);
  expect(res.health.find((e) => e.kind === "provider_exhausted").detail.last_error).toMatchObject({ vendor: "gemini", status: 400 });
});

test("with nothing configured at all, it still says so plainly", async () => {
  const platform = require("../../src/services/platform/ai-vendor.service");
  platform.getConfig.mockResolvedValue(null);
  const res = await llm.chat({ client: {}, messages: [{ role: "user", content: "hi" }] });
  expect(res.text).toMatch(/not connected yet/);
});
