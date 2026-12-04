/**
 * Claude (Anthropic) as a chat vendor, behind the same shape `llm.service`
 * hands back for every other vendor.
 *
 * WHY AN ADAPTER AND NOT A REWRITE OF THE CALLERS.
 * Everything above `llm.service` (the assistant's tool loop, the drafting
 * helpers, the call summariser, mail assist) speaks the OpenAI chat shape:
 * `{ role: "system" | "user" | "assistant" | "tool" }` messages, `tool_calls`
 * on the assistant, `{ type: "function", function }` tools. Gemini, the
 * fallback, speaks it too. Translating at this one seam keeps one conversation
 * format in the orchestrator, so a turn can move from Claude to Gemini mid-way
 * (a refusal, an outage) without anyone above this file noticing.
 *
 * WHAT THE TRANSLATION HAS TO RESPECT (Claude Haiku 5.5):
 *   · No `temperature` / `top_p` / `top_k`: SDK 1.x sends API version
 *     2026-10-21, where any of them is a 400. Callers still pass a temperature
 *     for the other vendors; it is dropped here.
 *   · No assistant prefill: `messages` must end on a user turn (or on a
 *     mid-conversation system message that follows one).
 *   · Adaptive thinking is on, so a tool round's assistant content starts with
 *     `thinking` blocks that MUST be sent back unchanged with the tool results.
 *     The orchestrator carries them on the message as `_claude`; this file
 *     replays them verbatim when they are present.
 *   · Leading system messages become the top-level `system`; a system message
 *     that arrives mid-conversation (the final-pass note) stays where it is, as
 *     `role: "system"`. Moving it up into `system` would rewrite the prefix and
 *     invalidate every thinking block before it.
 *   · Turning tools off for a final pass is `tool_choice: none`, never removing
 *     `tools`: the tool list is part of the prefix the thinking blocks are bound
 *     to, and part of the cached prefix.
 *   · `stop_reason: "refusal"` has NO server-side fallback on Haiku 5.5. It is
 *     reported as `finishReason: "refusal"` and `llm.service` moves the turn to
 *     the next vendor.
 *
 * CACHING (owner decision 3 Dec 2026: 5-minute cache). The stable system rules
 * get an explicit breakpoint (`cachePrefix`, which the orchestrator already
 * marks), so tools + rules are read at 0.1x on every call within five minutes.
 * A caller that will come back with the same conversation (the assistant's
 * tool loop) also asks for `cacheTail`, the top-level automatic breakpoint, so
 * round N+1 reads rounds 1..N from cache. One-shot callers do not: writing a
 * tail nobody reads back is a 25% surcharge on bytes that are never reused.
 */
"use strict";

const crypto = require("crypto");
const Anthropic = require("@anthropic-ai/sdk");
const { config } = require("../../config/env");
const pricing = require("./claude-pricing");

const DEFAULT_MODEL = "claude-haiku-5-5";
const DEFAULT_BASE_URL = "https://api.anthropic.com";

/** What a JSON-mode caller (`responseFormat: json_object`) is told instead of a prefill. */
const JSON_ONLY =
  "Reply with exactly one JSON object and nothing else: no prose before or after it, and no code fences.";

/**
 * Said in place of an assistant prefill when a caller's messages end on the
 * assistant (the post-action narration replays history that ends on a note the
 * assistant wrote). Claude Haiku 5.5 rejects a prefill outright.
 */
const CONTINUE = "Reply now, following the instructions above.";

/** The SDK's base URL is the host, without `/v1`; an operator may paste either. */
function baseUrlOf(endpoint) {
  const raw = String(endpoint || "").trim().replace(/\/+$/, "");
  if (!raw) return DEFAULT_BASE_URL;
  return raw.replace(/\/v1$/i, "");
}

// One client per key and endpoint. Keyed by a hash so the key itself is not a
// Map key someone could dump; bounded because a key rotation leaves the old
// entry behind.
const clients = new Map();
const CLIENT_CACHE_MAX = 8;

function clientFor(vendor) {
  const baseURL = baseUrlOf(vendor.endpoint_url);
  const id = crypto.createHash("sha256").update(`${baseURL}\n${vendor.api_key}`).digest("hex");
  let c = clients.get(id);
  if (!c) {
    if (clients.size >= CLIENT_CACHE_MAX) clients.delete(clients.keys().next().value);
    c = new Anthropic({
      apiKey: vendor.api_key,
      baseURL,
      // The SDK retries 408/409/429/5xx and connection drops itself. Two is its
      // default and is kept: a third retry on a long turn is time the user
      // spends staring at a spinner when Gemini could already be answering.
      maxRetries: 2,
      timeout: config.AI_REQUEST_TIMEOUT_MS,
    });
    clients.set(id, c);
  }
  return c;
}

/** Tool ids must match ^[a-zA-Z0-9_-]+$. Gemini's may not; both ends get the same mapping. */
function toolId(id) {
  const s = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return s || "tool";
}

/** Parse a tool call's arguments into the object Claude wants as `input`. */
function argsOf(tc) {
  const raw = tc && tc.function ? tc.function.arguments : null;
  if (raw && typeof raw === "object") return raw;
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    /* @silent:parse — a malformed argument string replays as an empty input; the tool result already says what happened. */
    return {};
  }
}

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : p && typeof p.text === "string" ? p.text : ""))
      .join("");
  }
  return content === null || content === undefined ? "" : String(content);
};

/** Strip what JSON Schema keys Claude's tool contract has no use for. */
function inputSchemaOf(parameters) {
  const schema = parameters && typeof parameters === "object" ? { ...parameters } : {};
  delete schema.$schema;
  if (schema.type !== "object") return { type: "object", properties: {} };
  if (!schema.properties) schema.properties = {};
  return schema;
}

/** OpenAI `{ type: "function", function }` tools → Claude tools. */
function toClaudeTools(tools) {
  return (tools || [])
    .filter((t) => t && t.function && t.function.name)
    .map((t) => {
      const fn = t.function;
      const out = {
        name: fn.name,
        description: String(fn.description || fn.name).slice(0, 4000),
        input_schema: inputSchemaOf(fn.parameters),
      };
      // `strict` is NOT sent, even on our own tools that are written for it.
      // Live on 4 Dec 2026 every Claude Haiku 5.5 request was refused with
      // 400 "The compiled grammar is too large, which would cause performance
      // issues. Simplify your tool schemas or reduce the number of strict
      // tools": the eight answer tools together were over the limit, so every
      // question fell through to Gemini. The server checks every tool's
      // arguments itself (`data-tools.normalise`, `answer-visuals.run`), and
      // MyCity's engine, which works on Claude, sends no strict tools either.
      return out;
    });
}

/**
 * OpenAI-shaped messages → `{ system, messages }` for Claude.
 *
 * Exported for the unit test that pins each rule in the header.
 */
function toClaudeConversation(messages, { json = false } = {}) {
  const system = [];
  const out = [];
  let i = 0;

  // Leading system messages → top-level `system`, the first one split at its
  // cache prefix so the stable rules carry their own breakpoint.
  for (; i < messages.length && messages[i] && messages[i].role === "system"; i++) {
    const m = messages[i];
    const text = textOf(m.content);
    if (m.cachePrefix && text.startsWith(m.cachePrefix)) {
      system.push({ type: "text", text: m.cachePrefix, cache_control: { type: "ephemeral" } });
      const rest = text.slice(m.cachePrefix.length);
      if (rest.trim()) system.push({ type: "text", text: rest });
    } else if (text.trim()) {
      system.push({ type: "text", text });
    }
  }
  if (json) system.push({ type: "text", text: JSON_ONLY });

  const push = (role, blocks) => {
    const last = out[out.length - 1];
    // Consecutive same-role turns merge, so tool results from several tools
    // land in ONE user message: splitting them teaches the model to stop
    // calling tools in parallel.
    if (last && last.role === role && role !== "system") {
      last.content = [...last.content, ...blocks];
    } else {
      out.push({ role, content: blocks });
    }
  };

  for (; i < messages.length; i++) {
    const m = messages[i];
    if (!m || !m.role) continue;
    if (m.role === "system") {
      const text = textOf(m.content);
      if (!text.trim()) continue;
      const prev = out[out.length - 1];
      // A mid-conversation system message must follow a user turn. After an
      // assistant turn it cannot stand on its own, so it is said as the user.
      if (prev && prev.role === "user") out.push({ role: "system", content: text });
      else push("user", [{ type: "text", text }]);
      continue;
    }
    if (m.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: toolId(m.tool_call_id), content: textOf(m.content) || "(empty)" }]);
      continue;
    }
    if (m.role === "assistant") {
      if (Array.isArray(m._claude) && m._claude.length) {
        // Claude's own content from this turn, thinking blocks included,
        // exactly as it was returned.
        push("assistant", m._claude);
        continue;
      }
      const blocks = [];
      const text = textOf(m.content);
      if (text.trim()) blocks.push({ type: "text", text });
      for (const tc of m.tool_calls || []) {
        if (!tc || !tc.function || !tc.function.name) continue;
        blocks.push({ type: "tool_use", id: toolId(tc.id), name: tc.function.name, input: argsOf(tc) });
      }
      if (blocks.length) push("assistant", blocks);
      continue;
    }
    // user
    const text = textOf(m.content);
    if (text.trim()) push("user", [{ type: "text", text }]);
  }

  // The first turn must be the user's.
  if (!out.length || out[0].role !== "user") {
    out.unshift({ role: "user", content: [{ type: "text", text: "(Earlier in this conversation.)" }] });
  }
  // And the last must not be the assistant's: that would be a prefill.
  const last = out[out.length - 1];
  if (last.role === "assistant") out.push({ role: "user", content: [{ type: "text", text: CONTINUE }] });

  return { system, messages: out };
}

/** The request body for one call. Exported for the unit tests. */
function buildParams(vendor, { messages, tools, maxTokens, responseFormat, effort, toolChoice, cacheTail }) {
  const json = Boolean(responseFormat && responseFormat.type === "json_object");
  const { system, messages: msgs } = toClaudeConversation(messages || [], { json });
  const claudeTools = toClaudeTools(tools);
  const params = {
    model: vendor.model || DEFAULT_MODEL,
    // Thinking counts against max_tokens on this model. A ceiling sized for
    // the answer alone (the old 4096) can be spent thinking and cut the reply
    // off, which is the defect B1 raised it to fix. Unused headroom costs
    // nothing: only generated tokens are billed.
    max_tokens: Math.max(Number(maxTokens) || 0, config.AI_CLAUDE_MAX_TOKENS),
    thinking: { type: "adaptive" },
    output_config: { effort: effort || config.AI_CLAUDE_EFFORT },
    messages: msgs,
  };
  if (system.length) params.system = system;
  if (claudeTools.length) {
    params.tools = claudeTools;
    params.tool_choice = { type: toolChoice === "none" ? "none" : "auto" };
  }
  if (cacheTail) params.cache_control = { type: "ephemeral" };
  return params;
}

const FINISH = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", model_context_window_exceeded: "length", tool_use: "tool_calls", refusal: "refusal", pause_turn: "pause" };

/** A JSON-mode answer that came back fenced anyway is unfenced, nothing else. */
function unfence(text) {
  const m = String(text || "").trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1] : text;
}

/**
 * A finished Claude message → the shape every `llm.service` caller reads.
 *
 * `usage` keeps the OpenAI names the ledger already reads (`prompt_tokens` is
 * the WHOLE prompt, cached or not, so a token count on the usage screen means
 * the same for every vendor) and adds what only Claude reports: cache reads and
 * writes, and the price computed from them (`cost_usd`), which the ledger takes
 * as given rather than re-deriving from a flat per-1K rate.
 */
function fromMessage(vendor, msg, { json = false } = {}) {
  const content = Array.isArray(msg && msg.content) ? msg.content : [];
  let text = content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (json) text = unfence(text);
  const toolCalls = content
    .filter((b) => b.type === "tool_use")
    .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
  const model = (msg && msg.model) || vendor.model || DEFAULT_MODEL;
  const priced = pricing.costOf(model, (msg && msg.usage) || {});
  const t = priced.tokens;
  return {
    provider: vendor.vendor,
    model,
    text,
    toolCalls,
    raw: content,
    finishReason: FINISH[msg && msg.stop_reason] || (msg && msg.stop_reason) || null,
    refusal: msg && msg.stop_reason === "refusal" ? (msg.stop_details || { type: "refusal" }) : null,
    usage: {
      prompt_tokens: t.prompt,
      completion_tokens: t.output,
      uncached_input_tokens: t.input,
      cache_read_tokens: t.cacheRead,
      cache_write_tokens: t.cacheWrite,
      long_prompt: priced.longPrompt,
      cost_usd: priced.usd,
    },
  };
}

/** One non-streaming call. Throws the SDK's typed errors; `llm.service` classifies them. */
async function call(vendor, opts) {
  const params = buildParams(vendor, opts);
  const msg = await clientFor(vendor).messages.create(params, opts.timeoutMs ? { timeout: opts.timeoutMs } : undefined);
  return fromMessage(vendor, msg, { json: Boolean(opts.responseFormat && opts.responseFormat.type === "json_object") });
}

/**
 * One streamed call. Yields `{ delta }` for each piece of answer text as it is
 * generated, then one `{ done: true, ...result }` with the same shape `call`
 * returns. Thinking is never streamed to the user: it is not the answer.
 */
async function* stream(vendor, opts) {
  const params = buildParams(vendor, opts);
  const s = clientFor(vendor).messages.stream(params, { timeout: config.AI_STREAM_TIMEOUT_MS });
  for await (const event of s) {
    if (event.type === "content_block_delta" && event.delta && event.delta.type === "text_delta" && event.delta.text) {
      yield { delta: event.delta.text, done: false };
    }
  }
  const msg = await s.finalMessage();
  yield { done: true, delta: "", ...fromMessage(vendor, msg) };
}

/** A live key check for the console's Test button: lists the models the key can use. */
async function check(vendor) {
  const page = await clientFor(vendor).models.list({ limit: 100 });
  const ids = (page && Array.isArray(page.data) ? page.data : []).map((m) => m.id);
  return { models: ids.length, hasModel: ids.includes(vendor.model || DEFAULT_MODEL) };
}

/**
 * The admin console's real-request Test (`claude-probe.js`), step 1: count
 * the tokens of a Praxis AI-shaped request. Free, and Anthropic validates the
 * whole request (every tool schema included) to count it.
 */
async function countTokens(vendor, { system, tools, question }) {
  const { system: sys, messages } = toClaudeConversation([
    { role: "system", content: system },
    { role: "user", content: question },
  ]);
  const res = await clientFor(vendor).messages.countTokens({
    model: vendor.model || DEFAULT_MODEL,
    system: sys,
    tools: toClaudeTools(tools),
    messages,
  });
  return res && typeof res.input_tokens === "number" ? res.input_tokens : null;
}

/**
 * Step 2: one real question, built by the same `buildParams` a turn uses, so
 * the Test exercises what the assistant actually sends. Effort low: the point
 * is that Claude takes the request, not the quality of the answer.
 */
async function ask(vendor, { system, tools, question }) {
  const params = buildParams(vendor, {
    messages: [{ role: "system", content: system, cachePrefix: system }, { role: "user", content: question }],
    tools,
    maxTokens: 0,
    effort: "low",
  });
  const msg = await clientFor(vendor).messages.create(params);
  const out = fromMessage(vendor, msg);
  return { stop_reason: (msg && msg.stop_reason) || null, cost_usd: out.usage.cost_usd };
}

/** Anthropic's own words for a failed call, on one line (the SDK keeps the parsed body on `err.error`). */
function errorText(err) {
  const body = err && err.error;
  const words = (body && body.error && typeof body.error.message === "string" && body.error.message) || (err && err.message) || "unknown error";
  return String(words).replace(/\s+/g, " ").trim().slice(0, 400);
}

/** HTTP status of an SDK error (or an axios one, for symmetry), or null. */
function statusOf(err) {
  if (!err) return null;
  if (typeof err.status === "number") return err.status;
  return err.response && typeof err.response.status === "number" ? err.response.status : null;
}

const isTimeout = (err) => err instanceof Anthropic.APIConnectionTimeoutError;

module.exports = {
  call,
  stream,
  check,
  countTokens,
  ask,
  errorText,
  buildParams,
  toClaudeConversation,
  toClaudeTools,
  fromMessage,
  statusOf,
  isTimeout,
  baseUrlOf,
  DEFAULT_MODEL,
  DEFAULT_BASE_URL,
};
