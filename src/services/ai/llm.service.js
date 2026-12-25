/**
 * LLM chat + function-calling. Vendor-agnostic, platform-first: creds/endpoint/
 * model come from the ONE shared, encrypted platform.ai_vendor_credential set via
 * platformVendors.getConfig(vendor). If a vendor isn't configured there, we fall
 * back to .env (BUILD_CONVENTIONS §7: DB-first, env-fallback). If
 * neither is set, the call degrades to a clear stub. All vendors here speak the
 * OpenAI-compatible /chat/completions shape.
 *
 * WHICH VENDOR IS TRIED FIRST is the platform's choice, not this file's. The
 * console marks one `ai_vendor_credential` row `is_chat_primary` (Integrations
 * → AI providers → "Use as primary"); `resolveChain` reads it and puts that
 * vendor at the head of the chain, with the rest of `DEFAULT_CHAIN` behind it
 * as the fallback. Same DB-first/env-fallback rule as the credentials: no row
 * flagged, or a platform DB that cannot be asked, means `DEFAULT_PRIMARY` —
 * exactly what every deployment ran on before the choice existed.
 */
"use strict";

const axios = require("axios");
const { config } = require("../../config/env");
const platformVendors = require("../platform/ai-vendor.service");
const { logger } = require("../../config/logger");
const { KINDS } = require("./health.service");
const { CHAT_VENDORS, DEFAULT_PRIMARY, DEFAULT_FALLBACK, chainFrom } = require("./chat-vendors");
const claude = require("./claude.provider");
const vendorStatus = require("./vendor-status");

// Kept under their old names for the callers and docs that read them; they
// are the DEFAULTS now, not the chain. The chain comes from `resolveChain`.
const PRIMARY = DEFAULT_PRIMARY;
const FALLBACK = DEFAULT_FALLBACK;

// Gemini speaks the OpenAI /chat/completions shape ONLY through Google's
// compatibility gateway, never its native endpoint (audit B2 — the native API
// is a different shape, so a fallback pointed there resolves but every call
// fails). This is the compat base for the .env fallback; a
// platform.ai_vendor_credential row for "gemini" (the intended source) overrides
// it when ops configure one.
const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

// .env fallback vendors (OpenAI-compatible endpoints only).
const ENV_VENDORS = {
  // Claude speaks its own Messages API, not /chat/completions; `callVendor`
  // routes it to `claude.provider`, which translates both ways.
  anthropic: { vendor: "anthropic", api_key: config.ANTHROPIC_API_KEY, endpoint_url: config.ANTHROPIC_BASE_URL, model: config.ANTHROPIC_MODEL },
  deepseek: { vendor: "deepseek", api_key: config.DEEPSEEK_API_KEY, endpoint_url: config.DEEPSEEK_BASE_URL, model: config.DEEPSEEK_MODEL },
  openai: { vendor: "openai", api_key: config.OPENAI_API_KEY, endpoint_url: config.OPENAI_BASE_URL, model: config.OPENAI_MODEL },
  // FALLBACK (audit B2). Before this entry existed resolveVendor("gemini")
  // returned null — so a primary outage degraded straight to the stub instead of
  // to a working fallback. Reuses the existing GEMINI_API_KEY / GEMINI_MODEL
  // against the OpenAI-compat gateway above (no new env knobs).
  gemini: { vendor: "gemini", api_key: config.GEMINI_API_KEY, endpoint_url: GEMINI_OPENAI_BASE_URL, model: config.GEMINI_MODEL },
};

/** Platform-first, env-fallback vendor config for a chat vendor, or null. Keys
 *  are the ONE shared deploy-wide set (platform.ai_vendor_credential); `client`
 *  is kept for signature compatibility but no longer sources the key. */
async function resolveVendor(client, name) {
  const db = await platformVendors.getConfig(name);
  // Switched off in the console means off: not "try the .env key instead".
  // Without this, deactivating a vendor (DeepSeek, retired 3 Dec 2026) left it
  // answering on any server whose .env still carried its key.
  if (db && db.is_active === false) return null;
  if (db && db.api_key && db.endpoint_url) return db;
  const env = ENV_VENDORS[name];
  if (env && env.api_key && env.endpoint_url) return env;
  return null;
}

/**
 * The platform's chosen primary chat vendor, or null when none is chosen, the
 * choice names something that cannot answer a chat call, or the platform DB
 * cannot be asked. Null is never an error here: the chain has a default, and
 * the boot health check (`checkVendorHealth`) is where a lookup failure is
 * reported — a chat turn should answer from the default rather than fail on a
 * preference lookup.
 */
async function preferredPrimary() {
  try {
    const chosen = await platformVendors.getChatPrimary();
    return CHAT_VENDORS.includes(chosen) ? chosen : null;
  } catch (err) {
    logger.debug({ err }, "chat primary preference unavailable — using the default chain");
    return null;
  }
}

/**
 * The ordered vendor chain for one call: `[primary, fallback]`.
 *
 *   · An explicit `vendorName` wins — the caller asked for that vendor first.
 *   · Otherwise the platform's `is_chat_primary` row, if it names a chat vendor.
 *   · Otherwise `DEFAULT_PRIMARY`.
 *
 * The fallback is always the rest of `DEFAULT_CHAIN` with the primary removed,
 * so swapping the primary swaps the chain: choose Gemini and DeepSeek becomes
 * the fallback, not a second Gemini and not nothing. `singleVendor` drops the
 * fallback hop (see `chat`).
 *
 * Returns `{ chain, source }` — `source` says whether the head came from the
 * platform's choice or the default, so the health check and the boot log can
 * tell an operator WHY the primary is what it is.
 */
async function resolveChain({ vendorName, fallbackVendor, singleVendor = false } = {}) {
  let chain;
  let source;
  if (vendorName) {
    // A caller that pins a vendor keeps the pre-console contract exactly:
    // `[vendorName, fallbackVendor ?? DEFAULT_FALLBACK]`, de-duplicated — so
    // `vendorName: "gemini"` alone is Gemini alone (pinned by
    // ai-llm-fallback-vendor.test.js), and summaries pass `fallbackVendor`.
    source = "explicit";
    chain = [...new Set([vendorName, fallbackVendor || DEFAULT_FALLBACK])];
  } else {
    const chosen = await preferredPrimary();
    source = chosen ? "platform" : "default";
    chain = chainFrom(chosen || DEFAULT_PRIMARY);
    if (fallbackVendor) chain = [...new Set([chain[0], fallbackVendor])];
  }
  return { chain: singleVendor ? [chain[0]] : chain, source };
}

/**
 * Prompt caching (audit B5). The orchestrator marks the first system message
 * with `cachePrefix` — the large, STABLE rules block that repeats verbatim every
 * turn — so a provider can cache it instead of re-reading 2–3 KB on every call.
 * How that is expressed depends on the vendor, and an unknown request field 400s
 * some of them, so we check support first and degrade cleanly:
 *   · "explicit" — Anthropic-style: the prefix becomes its own content part with
 *     a `cache_control` breakpoint; the dynamic tail is a second, uncached part.
 *   · "auto"     — OpenAI, DeepSeek (context cache on disk), the Gemini gateway:
 *     no request flag exists — the provider caches a stable PREFIX on its own, so
 *     we simply keep sending the plain string with the rules first.
 *   · "none"     — unknown vendor: send plain, rely on nothing.
 */
const PROMPT_CACHE_STYLE = { anthropic: "explicit", openai: "auto", deepseek: "auto", gemini: "auto" };
function promptCacheStyle(vendorName) {
  return PROMPT_CACHE_STYLE[String(vendorName || "").toLowerCase()] || "none";
}
function supportsPromptCache(vendorName) {
  return promptCacheStyle(vendorName) !== "none";
}

/**
 * Drop the internal hints so they never reach an OpenAI-shaped vendor over the
 * wire: the cache hints, and `_claude` (Claude's own content blocks for a tool
 * round, carried so they can be replayed to Claude; meaningless to Gemini).
 */
function stripCacheHints(m) {
  if (!("cache" in m) && !("cachePrefix" in m) && !("_claude" in m)) return m;
  const copy = { ...m };
  delete copy.cache;
  delete copy.cachePrefix;
  delete copy._claude;
  return copy;
}

/**
 * Apply a message's `cachePrefix` hint for this vendor's caching style, and
 * ALWAYS strip the hint. Only an explicit-style vendor whose string content
 * actually begins with the prefix is rewritten into cached + uncached parts;
 * every other case sends the plain string unchanged (identical bytes to before
 * caching existed), so correctness never depends on cache support.
 */
function prepareMessages(vendor, messages) {
  const style = promptCacheStyle(vendor && vendor.vendor);
  const gemini = Boolean(vendor && vendor.vendor === "gemini" && needsGeminiSignature(vendor.model));
  return messages.map((raw) => {
    const m = gemini ? signForGemini(raw) : raw;
    const canSplit = m.cachePrefix && typeof m.content === "string" && m.content.startsWith(m.cachePrefix);
    if (style !== "explicit" || !canSplit) return stripCacheHints(m);
    const base = stripCacheHints(m);
    const rest = m.content.slice(m.cachePrefix.length);
    const content = [{ type: "text", text: m.cachePrefix, cache_control: { type: "ephemeral" } }];
    if (rest) content.push({ type: "text", text: rest });
    return { ...base, content };
  });
}

// ── Gemini request shaping ──────────────────────────────────────────────────
// Two things DeepSeek never needed, and that only surface once Gemini answers
// first (the console's "Use as primary").
//
// 1. THINKING. Gemini 2.5+ models think by default, and thinking tokens count
//    against `max_tokens`. With AI_MAX_TOKENS at 4096 a dynamic budget can
//    eat most of the ceiling and return a cut-off or empty reply — worst on
//    long JSON (service_page_copy). DeepSeek-chat does not think, so the
//    parity setting is thinking OFF: `reasoning_effort: "none"`, which Google
//    documents for 2.5 Flash / Flash-Lite. 2.5 Pro and Gemini 3 cannot turn
//    thinking off and reject "none", so they get "low" (the smallest budget).
//    Non-Gemini vendors get nothing — the field would be unknown to them.
//
// 2. TOOL SCHEMAS. Gemini's function declarations take an OpenAPI subset. The
//    manifests' zod-generated schemas use `exclusiveMinimum` (not in it) and
//    string `format`s such as uuid/email/date (only date-time/enum are); one
//    unsupported keyword fails the WHOLE request, so every tool turn would
//    drop to the fallback. The schema offered to the model is only a hint —
//    the payload is validated against the real zod schema on confirm — so
//    stripping these for Gemini loses nothing that is enforced.
function geminiReasoningEffort(model) {
  const m = String(model || "").toLowerCase();
  return /^(models\/)?gemini-2\.5-flash/.test(m) ? "none" : "low";
}

const GEMINI_STRING_FORMATS = new Set(["date-time", "enum"]);
const GEMINI_NUMBER_FORMATS = new Set(["float", "double", "int32", "int64"]);

function geminiSchema(node) {
  if (Array.isArray(node)) return node.map(geminiSchema);
  if (!node || typeof node !== "object") return node;
  // Our own strict tools spell "optional" as `anyOf: [X, { type: "null" }]`
  // (Claude's strict mode wants every field required). Gemini's schema subset
  // has no null type; its word for the same thing is `nullable`.
  if (Array.isArray(node.anyOf)) {
    const nonNull = node.anyOf.filter((s) => !(s && s.type === "null"));
    if (nonNull.length < node.anyOf.length) {
      const { anyOf, ...rest } = node;
      void anyOf;
      const base = nonNull.length === 1 ? geminiSchema(nonNull[0]) : { anyOf: nonNull.map(geminiSchema) };
      return { ...geminiSchema(rest), ...base, nullable: true };
    }
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "properties" && v && typeof v === "object") {
      out.properties = Object.fromEntries(Object.entries(v).map(([p, s]) => [p, geminiSchema(s)]));
    } else if (k === "exclusiveMinimum" || k === "exclusiveMaximum") {
      // Keep the bound as an inclusive one when no explicit bound exists — a
      // near-enough hint; zod still enforces the exclusive bound on confirm.
      const inc = k === "exclusiveMinimum" ? "minimum" : "maximum";
      if (typeof v === "number" && node[inc] === undefined) out[inc] = v;
    } else if (k === "format") {
      const ok = node.type === "string" ? GEMINI_STRING_FORMATS : GEMINI_NUMBER_FORMATS;
      if (ok.has(v)) out.format = v;
    } else if (k === "$schema" || k === "additionalProperties") {
      // not part of Gemini's schema subset
    } else {
      out[k] = geminiSchema(v);
    }
  }
  return out;
}

/**
 * `strict` is Claude's: it marks our own chart/table/data tools for
 * schema-guaranteed arguments. An OpenAI-compatible gateway may not know the
 * field, and one unknown field fails the whole request, so it is dropped for
 * every vendor that is not Claude (Claude's tools never pass through here).
 */
function withoutStrict(t) {
  if (!t || !t.function || !("strict" in t.function)) return t;
  const fn = { ...t.function };
  delete fn.strict;
  return { ...t, function: fn };
}

function prepareTools(vendor, tools) {
  if (!tools || !tools.length) return tools;
  const plain = tools.map(withoutStrict);
  if (!vendor || vendor.vendor !== "gemini") return plain;
  return plain.map((t) => (t && t.function && t.function.parameters
    ? { ...t, function: { ...t.function, parameters: geminiSchema(t.function.parameters) } }
    : t));
}

/** Vendor-specific top-level fields for a /chat/completions body. */
function vendorExtras(vendor) {
  if (vendor && vendor.vendor === "gemini") return { reasoning_effort: geminiReasoningEffort(vendor.model) };
  return {};
}

/**
 * A resolved endpoint that is Gemini's NATIVE API rather than its OpenAI-compat
 * gateway (audit B2). The native host does not speak /chat/completions, so a
 * "gemini" vendor pointed there resolves but every call fails — the health check
 * flags it so the misconfig is visible before the first request.
 *
 * Parses the URL and matches the HOST exactly (not a substring of the whole URL
 * string): a substring check would both miss a legitimately different host and
 * mis-flag a look-alike like `generativelanguage.googleapis.com.example.com`
 * (CodeQL js/incomplete-url-substring-sanitization). The OpenAI-compat gateway
 * is the same host under a `/…/openai` path, so the path decides compat.
 */
function looksLikeNativeGemini(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return false; // not a parseable URL — nothing to flag
  }
  const isGoogleGenAiHost = parsed.hostname.toLowerCase() === "generativelanguage.googleapis.com";
  const hasOpenAiCompatPath = /(^|\/)openai(\/|$)/i.test(parsed.pathname);
  return isGoogleGenAiHost && !hasOpenAiCompatPath;
}

// Some models (notably DeepSeek, esp. when handed a large tool list) emit their
// tool-call markup as TEXT in `content` instead of the structured `tool_calls`
// field — e.g. `<｜…DSML…｜>invoke name="…"<parameter name="…">…`. Left as-is it
// leaks raw markup to the user and the real action never runs. This recovers any
// parsable calls and, either way, strips the markup so the user never sees it.
// Anchored on the actual markup characters — the full-width pipe (｜), the ▁
// token DeepSeek uses, the literal DSML marker, or an `invoke name="` tag — so it
// never false-triggers on prose that merely says "tool calls".
const TOOLCALL_MARKUP = /[｜▁]|DSML|invoke\s+name="/i;

function extractInlineToolCalls(content) {
  if (!content || !TOOLCALL_MARKUP.test(content)) return { toolCalls: [], text: content || "" };
  const calls = [];
  const invokeRe = /invoke\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/[^>]*?invoke\s*>/gi;
  let m;
  while ((m = invokeRe.exec(content))) {
    const args = {};
    const paramRe = /parameter\s+name="([^"]+)"[^>]*?>([\s\S]*?)<\/[^>]*?parameter\s*>/gi;
    let pm;
    while ((pm = paramRe.exec(m[2]))) args[pm[1]] = pm[2].trim();
    calls.push({ id: `inline_${calls.length}`, type: "function", function: { name: m[1], arguments: JSON.stringify(args) } });
  }
  // Cut everything from the first markup marker to the end, then remove any
  // residual angle-bracket/pipe tokens, so the visible text is clean prose.
  const text = content
    .replace(/(?:<[^>]*)?(?:[｜▁]{1,2}\s*DSML|invoke\s+name="|[｜▁]\s*tool)[\s\S]*$/i, "")
    .replace(/<\/?[^>]*>/g, "")
    .replace(/[｜▁]/g, "")
    .trim();
  return { toolCalls: calls, text };
}

/** True for the vendor that speaks Anthropic's Messages API rather than /chat/completions. */
const isClaude = (vendor) => Boolean(vendor && vendor.vendor === "anthropic");

async function callVendor(vendor, { messages, tools, temperature, responseFormat, maxTokens, timeoutMs, effort, toolChoice, cacheTail }) {
  if (isClaude(vendor)) {
    return claude.call(vendor, { messages, tools, responseFormat, maxTokens, timeoutMs, effort, toolChoice, cacheTail });
  }
  const base = String(vendor.endpoint_url).replace(/\/$/, "");
  const body = { model: vendor.model, messages: prepareMessages(vendor, messages), temperature, ...vendorExtras(vendor) };
  // Explicit output ceiling — without it the vendor default (often short) caps
  // the reply mid-sentence (audit B1). See config.AI_MAX_TOKENS.
  if (maxTokens) body.max_tokens = maxTokens;
  if (responseFormat) body.response_format = responseFormat;
  // `toolChoice: "none"` is how a final pass says "answer, do not reach": for
  // Claude that must be tool_choice none with the tools still declared (they
  // are part of the prefix its thinking is bound to). These vendors have no
  // such binding, so the tools are simply not sent, exactly as before.
  if (tools && tools.length && toolChoice !== "none") { body.tools = prepareTools(vendor, tools); body.tool_choice = "auto"; }
  const { data } = await axios.post(`${base}/chat/completions`, body, {
    headers: { Authorization: `Bearer ${vendor.api_key}`, "Content-Type": "application/json" },
    // Generous + configurable (audit E1): an `ask` makes several sequential
    // calls, so a tight cap trips a slow multi-hop turn and is misread as a
    // transient failure.
    //
    // `timeoutMs` lets ONE caller buy a tighter budget than the default. It
    // exists for the background summariser, which is not on the answer's
    // critical path and must not be allowed to spend the full 120 s twice
    // before the user's actual question is sent — see AI_SUMMARY_TIMEOUT_MS.
    timeout: timeoutMs || config.AI_REQUEST_TIMEOUT_MS,
  });
  const choice = (data.choices && data.choices[0]) || {};
  const msg = choice.message || {};
  let toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  let text = msg.content || "";
  // Only salvage from text when the provider didn't already return structured calls.
  if (!toolCalls.length && TOOLCALL_MARKUP.test(text)) {
    const inline = extractInlineToolCalls(text);
    toolCalls = inline.toolCalls;
    text = inline.text;
  }
  // `model` rides along so the usage ledger records WHICH model was billed —
  // the vendor row can be re-pointed at a cheaper/newer model at any time, and
  // a ledger that only names the vendor cannot explain a change in spend.
  // `finish_reason` is how a vendor says WHY it stopped, and nothing read it
  // until audit H2. "length" means the reply was cut off at `max_tokens` — the
  // exact defect B1 raised `max_tokens` to fix, still silent afterwards because
  // a truncated answer looks like a short one. Carried out so the orchestrator
  // can count it (`health.KINDS.TRUNCATION`).
  return {
    provider: vendor.vendor,
    model: data.model || vendor.model || null,
    text,
    toolCalls,
    usage: data.usage || {},
    finishReason: choice.finish_reason || null,
  };
}

/**
 * Streaming vendor call — yields `{ delta, done, toolCalls, text, usage }` chunks
 * as the model generates them. The caller (orchestrator) forwards `delta` events
 * to the client over SSE so the answer renders word-by-word instead of waiting
 * for the full completion.
 *
 * WHY THIS EXISTS. The user's most consistent performance complaint is that the
 * assistant "thinks" for 5–15 seconds and then dumps the whole answer at once.
 * Streaming starts rendering the first token within ~500ms, which is the
 * difference between "this is slow" and "this is typing". Tool calls (reads,
 * proposed writes) are still buffered — they arrive as discrete events once the
 * model finishes generating, because the client needs the full call to render
 * an action card or execute a read.
 *
 * FALLBACK. When the vendor does not support streaming (or the stream errors),
 * we fall back to the non-streaming `callVendor` and emit a single chunk with
 * the complete text. The orchestrator treats this identically to a stream that
 * produced one delta.
 */
/**
 * A tool call's arguments as ONE valid JSON object, whatever the stream did.
 *
 * Arguments assembled from streamed pieces are sent back to the vendor on the
 * next round, and a string that is not valid JSON there is refused outright
 * (Gemini: 400 "Request contains an invalid argument", 4 Dec 2026). A vendor
 * that repeats a complete call in a later chunk leaves `{...}{...}`; a cut
 * stream leaves half an object. The first complete object is kept (it is the
 * one the tool ran with, see `argsOf`), and anything unreadable becomes
 * `{}`, which is what the tool was answered for.
 */
function cleanArguments(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return JSON.stringify(raw);
  const text = String(raw || "").trim();
  if (!text) return "{}";
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : "{}";
  } catch {
    /* @silent:parse — not one JSON value; the first balanced object is tried below, then {}. */
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  const start = text.indexOf("{");
  if (start < 0) return "{}";
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.stringify(JSON.parse(text.slice(start, i + 1)));
        } catch {
          /* @silent:parse — the balanced span is still not JSON; the call is answered as having no arguments. */
          return "{}";
        }
      }
    }
  }
  return "{}";
}

/**
 * Which buffered call a streamed tool-call delta belongs to. OpenAI sends an
 * `index`; Gemini's compatible stream has sent calls without one, and
 * keying on `undefined` glued two calls into one ("list_alist_b",
 * `{...}{...}`). Without an index: the same id is the same call, a new id
 * or a name with no id starts a new call, and a bare piece continues the last.
 */
function toolCallIndex(buffers, tc) {
  if (typeof tc.index === "number") return tc.index;
  if (tc.id) {
    for (const [k, v] of buffers) if (v.id === tc.id) return k;
    return buffers.size;
  }
  if (tc.function && tc.function.name) return buffers.size;
  return buffers.size ? Array.from(buffers.keys())[buffers.size - 1] : 0;
}

/** A streamed tool call, assembled: the OpenAI shape plus any vendor extra (Gemini's signature). */
const finishToolCall = (tc) => ({
  id: tc.id,
  type: tc.type || "function",
  function: { name: tc.function.name, arguments: cleanArguments(tc.function.arguments) },
  ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
});

/**
 * Gemini 3 validates the thought signature on the function calls of the turn
 * in progress and answers 400 ("... is missing a thought_signature") when one
 * is absent. A call Gemini made carries its own (kept by the parsers above); a
 * call another vendor made earlier in the same turn (Claude, before a refusal
 * or an outage moved the turn) has none, and for exactly that case Google
 * documents a placeholder that skips the check.
 *
 * Gemini 3 and later ONLY. Gemini 2.5 does not require signatures, and the
 * placeholder is documented for Gemini 3; sending it to 2.5 was not verified
 * (4 Dec 2026: gemini-2.5-flash answered a second step with "Request contains
 * an invalid argument" once it carried the placeholder). A call 2.5 signed
 * itself still goes back with its own signature, untouched.
 */
const GEMINI_UNSIGNED = "skip_thought_signature_validator";
/**
 * Every Gemini model EXCEPT one named as 1.x or 2.x.
 *
 * FAULT 79317dda (10/12/2026): this used to ask the opposite question, "is the
 * name gemini-3 or later?", so a model configured under an alias that names no
 * version (`gemini-flash-latest`, `gemini-pro-latest`, which Google points at
 * the current generation) got no placeholder, and Gemini refused to take over
 * a turn Claude had started: "Function call is missing a thought_signature".
 * The models known NOT to want the placeholder are the old ones, and those are
 * always named with their version, so that is the list to keep.
 */
const needsGeminiSignature = (model) => {
  const name = String(model || "").replace(/^models\//i, "");
  return /^gemini-/i.test(name) && !/^gemini-[12](\b|[.-])/i.test(name);
};
function signForGemini(m) {
  if (!m || m.role !== "assistant" || !Array.isArray(m.tool_calls) || !m.tool_calls.length) return m;
  return {
    ...m,
    tool_calls: m.tool_calls.map((tc) => {
      const sig = tc && tc.extra_content && tc.extra_content.google && tc.extra_content.google.thought_signature;
      return sig ? tc : { ...tc, extra_content: { ...(tc.extra_content || {}), google: { ...((tc.extra_content && tc.extra_content.google) || {}), thought_signature: GEMINI_UNSIGNED } } };
    }),
  };
}

async function* callVendorStream(vendor, { messages, tools, temperature, maxTokens, effort, toolChoice, cacheTail }) {
  if (isClaude(vendor)) {
    // No silent drop to a non-streaming retry here: a Claude stream that fails
    // to open is a vendor failure, and `chatStream` hands the turn to the next
    // vendor, which is the faster way to an answer.
    yield* claude.stream(vendor, { messages, tools, maxTokens, effort, toolChoice, cacheTail });
    return;
  }
  const base = String(vendor.endpoint_url).replace(/\/$/, "");
  // `stream_options.include_usage` makes OpenAI-compatible vendors emit a final
  // usage chunk on a stream; without it token usage is unknown for every
  // streamed turn and the budget/spend ledger under-counts (audit B4).
  const body = { model: vendor.model, messages: prepareMessages(vendor, messages), temperature, stream: true, stream_options: { include_usage: true }, ...vendorExtras(vendor) };
  if (maxTokens) body.max_tokens = maxTokens;
  if (tools && tools.length && toolChoice !== "none") { body.tools = prepareTools(vendor, tools); body.tool_choice = "auto"; }

  let response;
  try {
    response = await axios.post(`${base}/chat/completions`, body, {
      headers: { Authorization: `Bearer ${vendor.api_key}`, "Content-Type": "application/json" },
      // Time-to-first-response ceiling for the stream (audit E1); once bytes
      // flow, the SSE heartbeat and client-disconnect abort govern the body, so
      // a long-but-live answer is never cut off.
      timeout: config.AI_STREAM_TIMEOUT_MS,
      responseType: "stream",
    });
  } catch (err) {
    // Stream not supported or network error — fall back to non-streaming.
    logger.warn({ err, vendor: vendor.vendor }, "streaming vendor call failed, falling back");
    const result = await callVendor(vendor, { messages, tools, temperature, maxTokens });
    yield { delta: result.text, done: true, toolCalls: result.toolCalls, text: result.text, usage: result.usage, provider: vendor.vendor, model: result.model || vendor.model || null };
    return;
  }

  let text = "";
  const toolCallBuffers = new Map(); // index → { id, type, function: { name, arguments } }
  let usage = {};

  // Why the model stopped, accumulated across frames — see the note below.
  let finishReason = null;
  // Parse SSE lines from the response stream.
  //
  // A network chunk ends wherever the network ended it, not at a line break, so
  // the last partial line of each chunk is carried into the next one. Splitting
  // each chunk on its own dropped any `data:` line that straddled two packets:
  // a tool call's arguments arriving in two halves were both unparseable and
  // were silently skipped, leaving the call with broken JSON.
  const stream = response.data;
  let carry = "";
  const frames = async function* () {
    for await (const rawChunk of stream) {
      carry += typeof rawChunk === "string" ? rawChunk : rawChunk.toString("utf8");
      const parts = carry.split("\n");
      carry = parts.pop();
      yield parts;
    }
    if (carry) yield [carry];
  };
  for await (const lines of frames()) {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === "[DONE]") {
        // Finalize tool calls from buffers.
        const toolCalls = Array.from(toolCallBuffers.values()).map(finishToolCall);
        // If no structured tool calls, try to recover inline ones from text.
        const finalToolCalls = toolCalls.length ? toolCalls : (TOOLCALL_MARKUP.test(text) ? extractInlineToolCalls(text).toolCalls : []);
        const finalText = toolCalls.length ? text : (TOOLCALL_MARKUP.test(text) ? extractInlineToolCalls(text).text : text);
        yield { delta: "", done: true, toolCalls: finalToolCalls, text: finalText, usage, provider: vendor.vendor, model: vendor.model || null, finishReason };
        return;
      }
      try {
        const json = JSON.parse(payload);
        const choice = (json.choices && json.choices[0]) || {};
        const delta = choice.delta || {};
        if (json.usage) usage = json.usage;
        // Arrives on its own frame, near the end and BEFORE [DONE] — so it is
        // held rather than read at the terminal frame, which has no choices.
        if (choice.finish_reason) finishReason = choice.finish_reason;

        // Text delta — yield immediately for client rendering.
        if (delta.content) {
          text += delta.content;
          yield { delta: delta.content, done: false };
        }

        // Tool call deltas — buffer until complete.
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = toolCallIndex(toolCallBuffers, tc);
            if (!toolCallBuffers.has(idx)) {
              toolCallBuffers.set(idx, { id: tc.id || `tc_${idx}`, type: "function", function: { name: "", arguments: "" } });
            }
            const buf = toolCallBuffers.get(idx);
            if (tc.id) buf.id = tc.id;
            // Gemini 3 signs its function calls (`extra_content.google.
            // thought_signature`) and refuses the next request with a 400 when
            // the signature is not sent back with the call. Kept as received.
            if (tc.extra_content) buf.extra_content = tc.extra_content;
            if (tc.function) {
              // A vendor that sends a complete call again (name and all) is
              // repeating it, not continuing it: the repeat is not appended.
              const repeat = Boolean(tc.function.name) && buf.function.name === tc.function.name;
              if (tc.function.name && !repeat) buf.function.name += tc.function.name;
              if (tc.function.arguments && !(repeat && tc.function.arguments === buf.function.arguments)) {
                buf.function.arguments += tc.function.arguments;
              }
            }
          }
        }
      } catch {
        /* @silent:parse — one malformed SSE frame is isolated; subsequent frames remain usable. */
        // Malformed SSE line — skip silently (common with some vendors).
      }
    }
  }

  // Stream ended without [DONE] — emit what we have.
  const toolCalls = Array.from(toolCallBuffers.values()).map(finishToolCall);
  // A stream that ends without [DONE] never sent a finish_reason either. That
  // is itself a truncation — the connection stopped mid-answer — so it is
  // reported as one rather than as "we do not know".
  yield { delta: "", done: true, toolCalls, text, usage, provider: vendor.vendor, model: vendor.model || null, finishReason: finishReason || "length" };
}

/** A vendor's name as an administrator reads it in the admin console. */
const VENDOR_LABEL = { anthropic: "Claude", gemini: "Gemini", openai: "OpenAI", deepseek: "DeepSeek", groq: "Groq", embeddings: "Embeddings" };

/**
 * What a person reads when the chain ran out on a configuration error. It said
 * the key "was refused" when no key was saved at all, and named the vendor by its
 * code ("anthropic"); a configuration error is either, and says so (audit A13,
 * 09/12/2026). It also says a retry will not help, which the client used to add
 * as a second line under the same message.
 */
function configText(name) {
  const label = VENDOR_LABEL[name] || name;
  return `Praxis AI cannot answer right now: the ${label} key is missing or was refused, and no other AI provider answered. A Praxis administrator fixes it in the admin console, under Integrations, AI providers. Trying again will not help until then.`;
}

const STUB = {
  provider: null,
  model: null,
  text: "Praxis AI is not connected yet. A Praxis administrator connects it in the admin console, under Integrations, AI providers.",
  toolCalls: [],
  usage: {},
};

/**
 * The vendor's own words for a failed call, short and on one line: the
 * `{ error: { message } }` an OpenAI-shaped API returns (Gemini sends it as a
 * one-item array), the Anthropic SDK's parsed error, or the error's message.
 */
function vendorErrorText(err) {
  const pick = (d) => {
    const one = Array.isArray(d) ? d[0] : d;
    return one && one.error && typeof one.error.message === "string" ? one.error.message : null;
  };
  const words =
    (err && err.response && pick(err.response.data)) ||
    (err && err.error && pick(err.error)) ||
    (err && err.message) ||
    "unknown error";
  return String(words).replace(/\s+/g, " ").trim().slice(0, 240);
}

/**
 * What the person reads when every vendor that was tried FAILED (owner's rule:
 * an error says what happened). Before this, a vendor that answered 400 and an
 * assistant that was never connected read the same ("not connected yet"),
 * which sends whoever reads it to fix the wrong thing.
 */
const saidBy = ({ vendor, status, message: words }) => {
  const label = VENDOR_LABEL[vendor] || vendor;
  return status ? `${label} returned an error (${status}): ${words}` : `${label} returned an error: ${words}`;
};

/**
 * Every vendor's words, not only the last one's: with Claude first and Gemini
 * behind it, "Gemini said X" alone hid why Claude never answered (4 Dec 2026).
 */
function failedText(failures) {
  const list = (Array.isArray(failures) ? failures : [failures]).filter(Boolean);
  const why = list.map((f) => saidBy(f).replace(/[.\s]+$/, "")).join(". ");
  return (
    `Praxis AI could not answer this question: ${why}. Please try again. If it happens again, a Praxis administrator should check the AI providers in the admin console, under Integrations.`
  );
}

/**
 * Put vendor failures where the operator looks: the Faults page.
 *
 * Until 4 Dec 2026 a vendor failure was a `logger.warn` line and nothing else,
 * because the chain "handled" it by moving to the next vendor. So Claude could
 * refuse every request for hours, and Gemini fail every second step, while the
 * error monitor showed nothing at all. Now:
 *   · the turn got NO answer → `error` (someone asked and was failed);
 *   · a later vendor answered → `warning` (degraded: slower, a different
 *     model, and the primary is broken).
 * The vendor's own words are in the message, so the fault explains itself, and
 * the fingerprint folds repeats of the same refusal into one row with a count.
 */
function reportFailures(failures, { answeredBy = null, streaming = false, probe = false } = {}) {
  if (probe) return;
  noteHealth(failures, answeredBy);
  if (!failures || !failures.length) return;
  try {
    const said = failures.map((f) => saidBy(f).replace(/[.\s]+$/, "")).join("; ");
    const err = new Error(
      answeredBy
        ? `AI provider failed, ${VENDOR_LABEL[answeredBy] || answeredBy} answered instead: ${said}`
        : `Praxis AI gave no answer, every AI provider failed: ${said}`,
    );
    err.name = "AiProviderError";
    // Required here, not at the top: the reporter pulls in the log scrubber,
    // which every module that loads this one would then load at import time.
    require("../../shared/observability/error-reporter").report(err, {
      origin: "server",
      severity: answeredBy ? "warning" : "error",
      route: streaming ? "ai/chat-stream" : "ai/chat",
      extra: { failures, answered_by: answeredBy, streaming },
    });
  } catch (err) {
    logger.warn({ err }, "could not report the AI provider failure to the error monitor");
  }
}

/**
 * Tell the paid-service health (services/platform/service-health.service.js)
 * what the chain did. An answer is a success, whoever gave it. A chain that
 * gave none counts toward pausing Praxis AI only when the PROVIDERS were at
 * fault (credit, a refused key, 5xx, timeouts); a request of ours they
 * rejected is already the fault reported below, and never pauses anything.
 */
function noteHealth(failures, answeredBy) {
  try {
    const health = require("../platform/service-health.service");
    if (answeredBy || !failures || !failures.length) {
      health.success("ai");
      return;
    }
    const last = failures[failures.length - 1] || {};
    const err = new Error(failures.map((f) => saidBy(f)).join("; "));
    if (typeof last.status === "number") err.status = last.status;
    const kind = health.classify(err);
    if (kind === "provider" || kind === "credit") health.failure("ai", err, { what: "chat" });
  } catch (err) {
    logger.debug({ err }, "AI service health not noted");
  }
}

/** What a person reads while Praxis AI is paused (decision 4). */
const PAUSED_TEXT = "Praxis AI is temporarily unavailable, we're on it. Please try again in a few minutes.";

/** Paused, and this turn is not the 15-minute re-test: the calm answer. */
async function pausedNow(probe) {
  if (probe) return false;
  try {
    return await require("../platform/service-health.service").isPaused("ai");
  } catch {
    /* @silent:degraded-optional the health table unreadable means not paused: the call is made as before. */
    return false;
  }
}

/** What the person reads when every vendor declined the request. */
const REFUSED_TEXT =
  "I cannot help with that request. If you think this is a mistake, rephrase the question or ask an administrator.";

/**
 * Classify a vendor error as transient (timeout, 5xx, network → safe to
 * fallback) or configuration (401, 403, 404 → the key/endpoint is wrong and
 * falling back hides it). Audit 3.6: the old code silently fell back on
 * every error, so a misconfigured primary key was invisible — every call
 * quietly used the fallback vendor with a different cost structure.
 *
 * Returns "transient" for errors that should trigger fallback, "config" for
 * errors that should be logged loudly and NOT fall back (the operator needs
 * to see this).
 */
/**
 * A timeout, specifically.
 *
 * `classifyVendorError` folds it into "transient" because that is the right
 * ROUTING decision — fall back and answer the question. But for audit H2 it is
 * its own signal: a 5xx is the vendor's problem and a timeout is usually ours,
 * meaning the caps in `AI_REQUEST_TIMEOUT_MS` / `AI_STREAM_TIMEOUT_MS` are
 * tighter than real multi-hop turns need (audit E1). The two want different
 * responses, so they are counted separately even though they route the same.
 */
function isTimeoutError(err) {
  if (claude.isTimeout(err)) return true;
  return err.code === "ECONNABORTED" || err.code === "ETIMEDOUT" || /timeout/i.test(err.message || "");
}

/** The HTTP status of an axios error or an Anthropic SDK error, or null. */
const statusOf = (err) => claude.statusOf(err);

function classifyVendorError(err) {
  const status = statusOf(err);
  // 401/403 = bad key; 404 = wrong endpoint/model. These are config errors.
  if (status === 401 || status === 403 || status === 404) return "config";
  // 429 = rate limited — transient but worth logging distinctly.
  if (status === 429) return "rate_limited";
  // 5xx, timeouts, network errors → transient, safe to fallback.
  return "transient";
}

/**
 * A call that was billed but whose output was thrown away: a Claude refusal.
 * Haiku 5.5 has no server-side fallback, so a declined request is retried on
 * the next vendor here, and the declined call's tokens still cost money. They
 * ride out on the result as `spent` so the ledger counts them; hiding them
 * would make the cap lie, exactly as an unpriced vendor would.
 */
const spentOf = (out) => ({ provider: out.provider, model: out.model, usage: out.usage || {}, refused: true });

/**
 * One chat call, walking the vendor chain until a vendor answers.
 *
 * Claude-only options, ignored by the other vendors:
 *   effort      "low" | "medium" | "high" (default `AI_CLAUDE_EFFORT`).
 *   toolChoice  "none" to keep the tools declared but forbid calling them.
 *   cacheTail   true when the caller will send this conversation again (a tool
 *               loop), so the growing tail is cached too.
 */
async function chat({ client, messages, tools, temperature = 0.2, vendorName, fallbackVendor, responseFormat, maxTokens = config.AI_MAX_TOKENS, timeoutMs, singleVendor = false, effort, toolChoice, cacheTail = false, probe = false }) {
  // Praxis AI paused (out of credit, refused): the calm answer, no call made.
  // `paused` lets a background job park itself to be redone (workers.js).
  if (await pausedNow(probe)) return { ...STUB, text: PAUSED_TEXT, paused: "ai", health: [], spent: [] };
  // `singleVendor` drops the fallback hop. Only for calls that are OPTIONAL to
  // the turn (the summariser): trying a second vendor doubles the worst-case
  // wait for work whose failure costs nothing but a retry next turn.
  // `vendorName` is undefined unless a caller pins a vendor: the head of the
  // chain is the platform's choice (`resolveChain`), read per call so a switch
  // made in the console takes effect on the next turn, no restart.
  // `fallbackVendor` lets a caller that pins a vendor still choose its second
  // hop (call summaries: gemini → anthropic).
  const { chain } = await resolveChain({ vendorName, fallbackVendor, singleVendor });
  let configError = null;
  // Audit H2. This layer is the ONLY one that can see a fallback happen — by
  // the time the orchestrator has a result, a degraded turn and a clean one
  // look identical. It has no client-scoped context to persist with, though,
  // so it collects and the orchestrator records (`health.recordAll`).
  const events = [];
  const spent = [];
  let refused = null;
  let lastError = null;
  const failures = [];
  let attempted = 0;
  for (const name of chain) {
    const vendor = await resolveVendor(client, name);
    if (!vendor) continue;
    attempted += 1;
    try {
      const out = await callVendor(vendor, { messages, tools, temperature, responseFormat, maxTokens, timeoutMs, effort, toolChoice, cacheTail });
      if (out.finishReason === "refusal") {
        events.push({ kind: KINDS.REFUSAL, provider: vendor.vendor, model: out.model, detail: { category: (out.refusal && out.refusal.category) || null } });
        spent.push(spentOf(out));
        refused = out;
        // @french:keep read by a Praxis administrator in the admin console, never by a tenant
        vendorStatus.noteFailure(name, { message: `declined the request (refusal${out.refusal && out.refusal.category ? ": " + out.refusal.category : ""})` });
        logger.warn({ vendor: name, category: out.refusal && out.refusal.category }, "LLM vendor declined the request, trying the fallback");
        continue;
      }
      // Anything tried before the vendor that answered means the turn degraded:
      // this answer, and its cost model, belong to the fallback (audit B2).
      if (attempted > 1) events.push({ kind: KINDS.FALLBACK, provider: vendor.vendor, model: out.model, detail: { after: chain.slice(0, chain.indexOf(name)), failures } });
      if (out.finishReason === "length") {
        events.push({ kind: KINDS.TRUNCATION, provider: vendor.vendor, model: out.model, detail: { max_tokens: maxTokens } });
      }
      vendorStatus.noteSuccess(vendor.vendor);
      reportFailures(failures, { answeredBy: vendor.vendor, probe });
      return { ...out, health: events, spent };
    } catch (err) {
      const kind = classifyVendorError(err);
      lastError = { vendor: name, status: statusOf(err), message: vendorErrorText(err) };
      failures.push(lastError);
      vendorStatus.noteFailure(name, { status: lastError.status, message: lastError.message, streaming: false });
      if (isTimeoutError(err)) events.push({ kind: KINDS.TIMEOUT, provider: name, detail: { timeout_ms: timeoutMs || config.AI_REQUEST_TIMEOUT_MS, streaming: false } });
      if (kind === "config") {
        events.push({ kind: KINDS.VENDOR_CONFIG_ERROR, provider: name, detail: { status: statusOf(err) } });
        // A bad key/endpoint must be LOUD (audit 3.6 — the operator has to know),
        // but it must NOT strand the turn on the stub while a working fallback
        // exists (audit B2 — "killing the primary key degrades to a WORKING
        // fallback, not the stub"). So log at ERROR and fall THROUGH to the next
        // vendor; visibility comes from this log + the startup health check, not
        // from denying the user an answer.
        logger.error({ err, vendor: name, errorKind: kind },
          `LLM vendor "${name}" CONFIGURATION ERROR (${statusOf(err) || "connection"}) — API key or endpoint is invalid. ` +
          "Fix it in the admin console, Integrations, AI providers. Trying the fallback so the turn still answers.");
        configError = name;
        continue;
      }
      // Transient or rate-limited — fallback is appropriate.
      logger.warn({ err, vendor: name, errorKind: kind }, "LLM vendor failed, trying fallback");
    }
  }
  // Every vendor that answered declined: say so plainly, and keep the bill.
  if (refused) {
    return { ...refused, text: REFUSED_TEXT, toolCalls: [], usage: {}, health: events, spent };
  }
  // The whole chain is exhausted. If the failures were configuration errors, say
  // so in the stub rather than the generic "no provider configured" message.
  events.push({ kind: KINDS.PROVIDER_EXHAUSTED, detail: { chain, config_error: configError || null, last_error: lastError, failures } });
  reportFailures(failures, { probe });
  if (configError) {
    return { ...STUB, provider: null, health: events, spent, text: configText(configError) };
  }
  if (lastError) return { ...STUB, health: events, spent, text: failedText(failures) };
  return { ...STUB, health: events, spent };
}

/**
 * Streaming chat — yields `{ delta, done, toolCalls, text, usage, provider }`
 * chunks. Tries PRIMARY then FALLBACK, same as `chat`. The orchestrator's
 * `askStream` forwards deltas to the client over SSE.
 *
 * `onDelta` is called with each text delta so the orchestrator can accumulate
 * the full text for conversation persistence. The generator also yields the
 * same data, so callers can use either interface.
 *
 * A `{ reset: true }` chunk means "throw away the text streamed so far": the
 * vendor that produced it declined the request partway, and the next vendor is
 * about to start the answer again.
 */
async function* chatStream({ client, messages, tools, temperature = 0.2, vendorName, onDelta, maxTokens = config.AI_MAX_TOKENS, effort, toolChoice, cacheTail = false }) {
  if (await pausedNow(false)) {
    yield { delta: PAUSED_TEXT, done: true, toolCalls: [], text: PAUSED_TEXT, usage: {}, provider: null, paused: "ai", health: [], spent: [] };
    return;
  }
  const { chain } = await resolveChain({ vendorName });
  let configError = null;
  // Audit H2 — same collect-here, record-there split as `chat`. The events ride
  // out on the TERMINAL chunk rather than a return value, because a generator's
  // return value is invisible to `for await`, which is how every caller reads
  // this. A fallback mid-stream is the case that makes it worth carrying: the
  // user saw tokens from a vendor that then died, and the answer they kept came
  // from a different one.
  const events = [];
  const spent = [];
  let refused = null;
  let lastError = null;
  const failures = [];
  let attempted = 0;
  for (const name of chain) {
    const vendor = await resolveVendor(client, name);
    if (!vendor) continue;
    attempted += 1;
    let streamed = false;
    try {
      let declined = false;
      for await (const chunk of callVendorStream(vendor, { messages, tools, temperature, maxTokens, effort, toolChoice, cacheTail })) {
        if (!chunk.done) {
          if (chunk.delta) {
            streamed = true;
            if (onDelta) onDelta(chunk.delta);
          }
          yield chunk;
          continue;
        }
        if (chunk.finishReason === "refusal") {
          events.push({ kind: KINDS.REFUSAL, provider: vendor.vendor, model: chunk.model, detail: { category: (chunk.refusal && chunk.refusal.category) || null, streaming: true } });
          spent.push(spentOf(chunk));
          refused = chunk;
          declined = true;
          // @french:keep read by a Praxis administrator in the admin console, never by a tenant
          vendorStatus.noteFailure(name, { message: `declined the request (refusal${chunk.refusal && chunk.refusal.category ? ": " + chunk.refusal.category : ""})`, streaming: true });
          if (streamed) yield { reset: true, delta: "", done: false };
          break;
        }
        if (attempted > 1) events.push({ kind: KINDS.FALLBACK, provider: vendor.vendor, model: chunk.model, detail: { after: chain.slice(0, chain.indexOf(name)), failures, streaming: true } });
        if (chunk.finishReason === "length") events.push({ kind: KINDS.TRUNCATION, provider: vendor.vendor, model: chunk.model, detail: { max_tokens: maxTokens, streaming: true } });
        vendorStatus.noteSuccess(vendor.vendor);
        reportFailures(failures, { answeredBy: vendor.vendor, streaming: true });
        yield { ...chunk, health: events, spent };
        return;
      }
      if (declined) continue;
      return;
    } catch (err) {
      // Text from a vendor that then failed is not the answer; the next vendor
      // starts again, so the screen must too.
      if (streamed) yield { reset: true, delta: "", done: false };
      const kind = classifyVendorError(err);
      lastError = { vendor: name, status: statusOf(err), message: vendorErrorText(err) };
      failures.push(lastError);
      vendorStatus.noteFailure(name, { status: lastError.status, message: lastError.message, streaming: true });
      if (isTimeoutError(err)) events.push({ kind: KINDS.TIMEOUT, provider: name, detail: { timeout_ms: config.AI_STREAM_TIMEOUT_MS, streaming: true } });
      if (kind === "config") {
        events.push({ kind: KINDS.VENDOR_CONFIG_ERROR, provider: name, detail: { status: statusOf(err), streaming: true } });
        // Loud, but fall THROUGH to the fallback — same reasoning as chat()
        // (audit 3.6 visibility + audit B2 working fallback, not the stub).
        logger.error({ err, vendor: name, errorKind: kind },
          `LLM streaming vendor "${name}" CONFIGURATION ERROR — trying the fallback so the turn still answers.`);
        configError = name;
        continue;
      }
      logger.warn({ err, vendor: name, errorKind: kind }, "LLM streaming vendor failed, trying fallback");
    }
  }
  if (refused) {
    yield { delta: REFUSED_TEXT, done: true, toolCalls: [], text: REFUSED_TEXT, usage: {}, provider: refused.provider, model: refused.model, refusal: refused.refusal || { type: "refusal" }, health: events, spent };
    return;
  }
  // Chain exhausted — emit a single terminal chunk. A configuration error gets a
  // clearer message than the generic "no provider configured" stub.
  const text = configError
    ? configText(configError)
    : lastError
      ? failedText(failures)
      : STUB.text;
  events.push({ kind: KINDS.PROVIDER_EXHAUSTED, detail: { chain, config_error: configError || null, last_error: lastError, failures, streaming: true } });
  reportFailures(failures, { streaming: true });
  yield { delta: text, done: true, toolCalls: [], text, usage: {}, provider: null, health: events, spent };
}

/**
 * Resolve one role's vendor for the health check WITHOUT throwing, returning
 * diagnostics rather than just the config. Mirrors resolveVendor's precedence
 * (platform credential first, then the .env fallback) so it reports exactly what
 * the runtime would use, and it survives an unreachable platform DB at boot
 * (`lookupError`) instead of masquerading a transient outage as "unconfigured".
 */
async function inspectVendor(client, role, name) {
  let db = null;
  let lookupError = false;
  try {
    db = await platformVendors.getConfig(name);
  } catch {
    /* @silent:boot — platform DB may not answer yet; fall through to .env. */
    lookupError = true;
  }
  let source = null;
  let cfg = null;
  if (db && db.is_active !== false && db.api_key && db.endpoint_url) { source = "platform"; cfg = db; }
  else {
    const env = ENV_VENDORS[name];
    if (env && env.api_key && env.endpoint_url) { source = "env"; cfg = env; }
  }
  const endpoint = (cfg && cfg.endpoint_url) || null;
  return {
    role,
    name,
    resolved: Boolean(cfg),
    source, // "platform" | "env" | null
    hasKey: Boolean(cfg && cfg.api_key),
    endpoint,
    model: (cfg && cfg.model) || null,
    // false ONLY when a resolved endpoint looks like Gemini's native API.
    openaiCompatible: endpoint ? !looksLikeNativeGemini(endpoint) : null,
    // Only meaningful when it PREVENTED resolution — a platform hiccup, not a
    // definite "not configured".
    lookupError: lookupError && !cfg,
  };
}

/**
 * Startup / on-demand health of the AI chat provider chain (audit B2).
 *
 * The declared PRIMARY and FALLBACK must BOTH resolve to a usable, OpenAI-
 * /chat/completions-compatible vendor, or a primary outage degrades to "AI has
 * no provider configured". This reports resolution ONLY (no external call, so it
 * is safe to run at boot), and flags the three ways the chain is silently broken:
 * a vendor that does not resolve, a "gemini" pointed at its native (non-compat)
 * endpoint, and a primary that equals the fallback (no distinct provider to fall
 * back to). `ok` is false on any DEFINITE problem; `inconclusive` marks the case
 * where a platform-DB hiccup left resolution unknown so a caller can log softly.
 */
async function checkVendorHealth({ client } = {}) {
  // The SAME resolution the runtime performs, so this reports the chain a turn
  // will actually walk — including a primary chosen in the console — rather
  // than the constants. `source` lets the log say "gemini (chosen in the
  // platform console)" instead of leaving an operator to wonder why the
  // primary is not the documented default.
  const { chain, source } = await resolveChain();
  const [primaryName, fallbackName] = chain;
  const primary = await inspectVendor(client, "primary", primaryName);
  const fallback = await inspectVendor(client, "fallback", fallbackName);
  const distinct = primaryName !== fallbackName;
  const issues = [];
  for (const v of [primary, fallback]) {
    if (v.resolved) {
      if (v.openaiCompatible === false) {
        issues.push(`${v.role} chat vendor "${v.name}" endpoint (${v.endpoint}) looks like Gemini's NATIVE API, which is not OpenAI /chat/completions-shaped — point it at the OpenAI-compatible gateway (…/v1beta/openai) or every call will fail.`);
      }
    } else if (!v.lookupError) {
      issues.push(`${v.role} chat vendor "${v.name}" is not configured — no active credential in platform.ai_vendor_credential and no usable .env fallback (needs a key + endpoint).`);
    }
  }
  if (!distinct) issues.push(`primary and fallback are both "${primaryName}" — a primary failure has no distinct provider to fall back to.`);
  const inconclusive = (primary.lookupError || fallback.lookupError) && issues.length === 0;
  return { ok: issues.length === 0, inconclusive, distinct, primary, fallback, chain, source, issues, checkedAt: new Date().toISOString() };
}

/**
 * The 15-minute re-test while Praxis AI is paused: the smallest real request,
 * because listing models succeeds on a key with no credit (4 Dec 2026).
 */
async function runProbe() {
  const out = await chat({ client: null, messages: [{ role: "user", content: "Reply with the single word OK." }], maxTokens: 5, probe: true });
  if (!out || !out.provider) {
    const last = out && out.health && out.health.find((h) => h.kind === KINDS.PROVIDER_EXHAUSTED);
    const err = new Error((last && last.detail && last.detail.last_error && last.detail.last_error.message) || "no AI provider answered");
    const status = last && last.detail && last.detail.last_error && last.detail.last_error.status;
    if (typeof status === "number") err.status = status;
    throw err;
  }
  return true;
}

try {
  require("../platform/service-health.service").registerProbe("ai", runProbe);
} catch (err) {
  // Without the probe, a real call still re-tests Praxis AI every 15 minutes.
  logger.warn({ err }, "AI re-test probe not registered");
}

module.exports = {
  probe: runProbe,
  PAUSED_TEXT,
  chat,
  chatStream,
  // Test seams: the OpenAI-shaped transport on its own, so a suite can stand a
  // fake Claude on the same mocked HTTP layer (tests/helpers/claude-as-openai.js).
  _callVendor: callVendor,
  _callVendorStream: callVendorStream,
  resolveVendor,
  resolveChain,
  checkVendorHealth,
  supportsPromptCache,
  prepareTools,
  vendorExtras,
  PRIMARY,
  FALLBACK,
  DEFAULT_PRIMARY,
  DEFAULT_FALLBACK,
  CHAT_VENDORS,
};
