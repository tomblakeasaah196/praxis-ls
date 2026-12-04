"use strict";
/**
 * The Claude adapter (`src/services/ai/claude.provider.js`): what goes over the
 * wire to Claude Haiku 5.5, and what comes back to the callers.
 *
 * Every rule here is one Claude enforces with a 400 or a silent loss, and every
 * one is pinned on the request body the adapter builds, without a network call:
 *   · no temperature (API 2026-10-21 rejects it on every model);
 *   · no assistant prefill (Haiku 5.5 rejects a trailing assistant turn);
 *   · leading system messages → top-level `system`, the static prefix carrying
 *     the cache breakpoint; a mid-conversation system message stays in place;
 *   · tool results of one round in ONE user message;
 *   · Claude's own content (thinking blocks) replayed verbatim;
 *   · a final pass keeps its tools declared, with tool_choice none;
 *   · a refusal is reported, priced, and never mistaken for an answer.
 */
const claude = require("../../src/services/ai/claude.provider");
const pricing = require("../../src/services/ai/claude-pricing");

const vendor = { vendor: "anthropic", model: "claude-haiku-5-5", api_key: "k", endpoint_url: "https://api.anthropic.com" };
const tool = (name, extra = {}) => ({ type: "function", function: { name, description: `${name} tool`, parameters: { type: "object", properties: { q: { type: "string" } } }, ...extra } });

describe("buildParams: the request Claude receives", () => {
  test("system prompt goes top-level, the static rules carry the cache breakpoint, and nothing unsupported is sent", () => {
    const p = claude.buildParams(vendor, {
      messages: [
        { role: "system", content: "RULES. TAIL", cachePrefix: "RULES. " },
        { role: "system", content: "EARLIER IN THIS CONVERSATION: a summary" },
        { role: "user", content: "How many employees?" },
      ],
      maxTokens: 4096,
    });
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.system).toEqual([
      { type: "text", text: "RULES. ", cache_control: { type: "ephemeral" } },
      { type: "text", text: "TAIL" },
      { type: "text", text: "EARLIER IN THIS CONVERSATION: a summary" },
    ]);
    expect(p.messages).toEqual([{ role: "user", content: [{ type: "text", text: "How many employees?" }] }]);
    expect(p).not.toHaveProperty("temperature");
    expect(p).not.toHaveProperty("top_p");
    expect(p.thinking).toEqual({ type: "adaptive" });
    // Thinking counts against max_tokens, so a 4 096 ceiling is lifted.
    expect(p.max_tokens).toBeGreaterThanOrEqual(16000);
    // One-shot callers do not pay to cache a tail nobody reads back.
    expect(p).not.toHaveProperty("cache_control");
  });

  test("a tool loop asks for the automatic tail breakpoint and the chosen effort", () => {
    const p = claude.buildParams(vendor, { messages: [{ role: "user", content: "hi" }], cacheTail: true, effort: "medium" });
    expect(p.cache_control).toEqual({ type: "ephemeral" });
    expect(p.output_config).toEqual({ effort: "medium" });
  });

  test("tools are translated WITHOUT strict (Haiku 5.5 refused the compiled grammar), and a final pass keeps them declared with tool_choice none", () => {
    const tools = [tool("query_data", { strict: true }), tool("list_employees")];
    const live = claude.buildParams(vendor, { messages: [{ role: "user", content: "x" }], tools });
    expect(live.tools.map((t) => [t.name, t.strict === true])).toEqual([["query_data", false], ["list_employees", false]]);
    expect(live.tools[1].input_schema).toEqual({ type: "object", properties: { q: { type: "string" } } });
    expect(live.tool_choice).toEqual({ type: "auto" });

    const final = claude.buildParams(vendor, { messages: [{ role: "user", content: "x" }], tools, toolChoice: "none" });
    // Same tools (the prefix Claude's thinking is bound to), no calls allowed.
    expect(final.tools).toEqual(live.tools);
    expect(final.tool_choice).toEqual({ type: "none" });
  });

  test("a tool round: Claude's own content replayed verbatim, every result in ONE user message, the final note left in place", () => {
    const raw = [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "tool_use", id: "toolu_1", name: "list_employees", input: {} },
      { type: "tool_use", id: "toolu_2", name: "list_departments", input: {} },
    ];
    const p = claude.buildParams(vendor, {
      messages: [
        { role: "system", content: "RULES" },
        { role: "user", content: "headcount by department" },
        { role: "assistant", content: null, tool_calls: [], _claude: raw },
        { role: "tool", tool_call_id: "toolu_1", content: "{\"rows\":3}" },
        { role: "tool", tool_call_id: "toolu_2", content: "{\"rows\":2}" },
        { role: "system", content: "FINAL PASS: answer now." },
      ],
    });
    expect(p.messages[1]).toEqual({ role: "assistant", content: raw });
    expect(p.messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "{\"rows\":3}" },
        { type: "tool_result", tool_use_id: "toolu_2", content: "{\"rows\":2}" },
      ],
    });
    expect(p.messages[3]).toEqual({ role: "system", content: "FINAL PASS: answer now." });
  });

  test("a round from another vendor (no Claude content) is rebuilt as tool_use blocks with safe ids", () => {
    const p = claude.buildParams(vendor, {
      messages: [
        { role: "user", content: "x" },
        { role: "assistant", content: "Reading.", tool_calls: [{ id: "call:1/a", function: { name: "list_clients", arguments: "{\"q\":\"SODE\"}" } }] },
        { role: "tool", tool_call_id: "call:1/a", content: "[]" },
      ],
    });
    expect(p.messages[1].content).toEqual([
      { type: "text", text: "Reading." },
      { type: "tool_use", id: "call_1_a", name: "list_clients", input: { q: "SODE" } },
    ]);
    expect(p.messages[2].content[0].tool_use_id).toBe("call_1_a");
  });

  test("never a prefill, never an assistant first turn", () => {
    const p = claude.buildParams(vendor, {
      messages: [
        { role: "system", content: "Narrate." },
        { role: "assistant", content: "✓ Executed create_client." },
      ],
    });
    expect(p.messages[0].role).toBe("user");
    expect(p.messages[p.messages.length - 1].role).toBe("user");
  });

  test("JSON mode is an instruction, not a prefill, and a fenced reply is unfenced", () => {
    const p = claude.buildParams(vendor, { messages: [{ role: "user", content: "x" }], responseFormat: { type: "json_object" } });
    expect(p.system[p.system.length - 1].text).toMatch(/exactly one JSON object/);
    const out = claude.fromMessage(vendor, { content: [{ type: "text", text: "```json\n{\"a\":1}\n```" }], usage: {}, stop_reason: "end_turn" }, { json: true });
    expect(JSON.parse(out.text)).toEqual({ a: 1 });
  });
});

describe("fromMessage: what the callers get back", () => {
  test("text, tool calls in the shared shape, the raw content, and a price", () => {
    const out = claude.fromMessage(vendor, {
      model: "claude-haiku-5-5",
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "", signature: "s" },
        { type: "text", text: "Let me read that." },
        { type: "tool_use", id: "toolu_9", name: "aggregate_data", input: { dataset: "d1" } },
      ],
      usage: { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 10000, cache_creation_input_tokens: 1000 },
    });
    expect(out.provider).toBe("anthropic");
    expect(out.text).toBe("Let me read that.");
    expect(out.toolCalls).toEqual([{ id: "toolu_9", type: "function", function: { name: "aggregate_data", arguments: "{\"dataset\":\"d1\"}" } }]);
    expect(out.raw).toHaveLength(3);
    expect(out.finishReason).toBe("tool_calls");
    expect(out.usage).toMatchObject({ prompt_tokens: 13000, completion_tokens: 300, cache_read_tokens: 10000, cache_write_tokens: 1000 });
    expect(out.usage.cost_usd).toBeCloseTo(pricing.costOf("claude-haiku-5-5", { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 10000, cache_creation_input_tokens: 1000 }).usd, 12);
  });

  test("a refusal is reported as one, with its category", () => {
    const out = claude.fromMessage(vendor, { stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" }, content: [], usage: { input_tokens: 10, output_tokens: 0 } });
    expect(out.finishReason).toBe("refusal");
    expect(out.refusal).toMatchObject({ category: "cyber" });
  });

  test("max_tokens is a truncation, as on every other vendor", () => {
    expect(claude.fromMessage(vendor, { stop_reason: "max_tokens", content: [], usage: {} }).finishReason).toBe("length");
  });
});

test("the SDK base URL is the host, whichever way an operator pasted it", () => {
  expect(claude.baseUrlOf("https://api.anthropic.com/v1/")).toBe("https://api.anthropic.com");
  expect(claude.baseUrlOf("https://api.anthropic.com")).toBe("https://api.anthropic.com");
  expect(claude.baseUrlOf("")).toBe("https://api.anthropic.com");
});
