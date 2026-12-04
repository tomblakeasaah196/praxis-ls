/**
 * The admin console's Test for Claude, made to test what Praxis AI actually
 * sends.
 *
 * Listing models (the old Test) proves the key is accepted and nothing else:
 * on 4 Dec 2026 it said "Connected" while every real question was refused and
 * fell through to Gemini. This sends the real thing, in two steps:
 *
 *   1. Token counting (free) with the real rules, the eight answer tools and
 *      EVERY catalogue action as a tool. Anthropic validates the whole request
 *      to count it, so one tool schema it will not take is named here, with
 *      Anthropic's own words, without paying for a question.
 *   2. One real question, small, with the rules, the eight answer tools and a
 *      turn-sized slice of the catalogue (the assistant offers at most 64
 *      tools a turn). It proves the key may generate, the model answers, and
 *      the strict answer tools compile. Costs about a fifth of a US cent.
 *
 * A failure says which step and what Anthropic said, so the card can show it.
 */
"use strict";

const claude = require("./claude.provider");

const QUESTION = "How many employees are there? Use a tool if you need one.";
/** The orchestrator's per-turn ceiling (`TOOL_LIMIT`), so step 2 is turn-sized. */
const TURN_TOOLS = 64;

/** Catalogue action → the OpenAI-shaped tool the orchestrator offers (`toOpenAiTool`). */
const asTool = (a) => ({
  type: "function",
  function: {
    name: a.action_key,
    description: a.title + (a.description ? `: ${a.description}` : ""),
    parameters: a.payload_schema && Object.keys(a.payload_schema).length ? a.payload_schema : { type: "object", properties: {} },
  },
});

/** The rules and tools a real turn carries, assembled from the same modules. */
function turnShape() {
  const { SYSTEM_RULES } = require("./orchestrator.service");
  const { DATA_TOOLS } = require("./data-tools");
  const { visualTools } = require("./answer-visuals");
  const { buildCatalogue } = require("./action-registrar");
  const own = [...DATA_TOOLS, ...visualTools({ followUps: true })];
  // Reads first: a question about data reaches for them, and they are what
  // every role is offered.
  const rows = buildCatalogue();
  const catalogue = [...rows.filter((r) => !r.is_write), ...rows.filter((r) => r.is_write)].map(asTool);
  return { system: SYSTEM_RULES, own, catalogue };
}

/**
 * Run both steps. Resolves `{ ok: true, tools_checked, input_tokens, cost_usd }`
 * or `{ ok: false, stage, status, error }`; never throws.
 */
async function run(vendor) {
  let shape;
  try {
    shape = turnShape();
  } catch (err) {
    return { ok: false, stage: "setup", status: null, error: `the Praxis AI tools could not be assembled: ${err.message}` };
  }
  const all = [...shape.own, ...shape.catalogue];
  let counted;
  try {
    counted = await claude.countTokens(vendor, { system: shape.system, tools: all, question: QUESTION });
  } catch (err) {
    return { ok: false, stage: "tools", status: claude.statusOf(err), error: `Claude refused the Praxis AI tools: ${claude.errorText(err)}` };
  }
  const slice = [...shape.own, ...shape.catalogue.slice(0, Math.max(0, TURN_TOOLS - shape.own.length))];
  try {
    const answered = await claude.ask(vendor, { system: shape.system, tools: slice, question: QUESTION });
    return { ok: true, tools_checked: all.length, input_tokens: counted, stop_reason: answered.stop_reason, cost_usd: answered.cost_usd };
  } catch (err) {
    return { ok: false, stage: "question", status: claude.statusOf(err), error: `Claude refused a real Praxis AI question: ${claude.errorText(err)}` };
  }
}

module.exports = { run, QUESTION };
