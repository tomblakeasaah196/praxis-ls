"use strict";
/**
 * Fault 79317dda (10/12/2026): "Invalid `signature` in `thinking` block. The
 * block is bound to a different conversation."
 *
 * Claude's thinking is bound to the exact conversation it was written after,
 * and the API refuses a thinking block replayed anywhere else. The fake model
 * below enforces that rule: it remembers the conversation each reply was
 * written after, and refuses (as Claude does) a later request that replays the
 * reply's thinking after a different one.
 *
 * The turn that failed: the model announced an action without taking it ("Let
 * me find the assignee"), the server nudged it, the retry called a tool, and
 * the next round replayed the retry's thinking after the question alone, the
 * stalled reply and the nudge having been dropped.
 */
const { logger } = require("../../src/config/logger");

jest.mock("../../src/services/ai/llm.service", () => ({ chat: jest.fn(), chatStream: jest.fn() }));
jest.mock("../../src/services/ai/retrieval.service", () => ({ retrieve: jest.fn(async () => []), toContextBlock: () => "" }));

const llm = require("../../src/services/ai/llm.service");
const governance = require("../../src/modules/ai/governance/governance.service");
const orchestrator = require("../../src/services/ai/orchestrator.service");

const ceo = { user_id: "11111111-1111-1111-1111-111111111111", is_ceo: true, display_name: "Ada" };

function fakeClient() {
  return {
    query: jest.fn(async (sql) => {
      if (/FROM feature_state/.test(sql)) return { rows: [{ state: "on" }] };
      if (/FROM ai_action_catalogue/.test(sql)) {
        return {
          rows: [
            { action_key: "list_employees", title: "list employees", description: null, payload_schema: {}, is_write: false, required_permission: null, requires_confirmation: false },
          ],
        };
      }
      return { rows: [] };
    }),
  };
}

const registry = { list_employees: jest.fn(async () => ({ data: [{ employee_id: "e1", full_name: "Ada" }, { employee_id: "e2", full_name: "Bo" }] })) };
const toolCall = (id, name, args = {}) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

/** The conversation as Claude reads it: who said what, in order. */
const shape = (messages) => JSON.stringify(messages.map((m) => [m.role, m.content || "", (m.tool_calls || []).map((t) => t.id)]));

/**
 * A model with Claude's binding rule. `script` is the replies, in order; each
 * gets its own thinking block, bound to the conversation it was asked with.
 */
function claudeLike(script) {
  const boundTo = new Map();
  let n = 0;
  return (messages) => {
    messages.forEach((m, i) => {
      if (m.role !== "assistant" || !Array.isArray(m._claude)) return;
      for (const block of m._claude) {
        if (block.type !== "thinking") continue;
        if (boundTo.get(block.signature) !== shape(messages.slice(0, i))) {
          const err = new Error(`messages.${i}.content.0: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`);
          err.status = 400;
          throw err;
        }
      }
    });
    const next = script[n++];
    const signature = `sig-${n}`;
    boundTo.set(signature, shape(messages));
    return {
      provider: "anthropic", model: "claude-haiku-5-5", text: "", toolCalls: [], usage: {}, health: [], spent: [],
      ...next,
      raw: [{ type: "thinking", thinking: "", signature }],
    };
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(logger, "warn").mockImplementation(() => {});
  jest.spyOn(logger, "error").mockImplementation(() => {});
  jest.spyOn(governance, "recordUsage").mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

const SCRIPT = [
  { text: "Let me check the employees." }, // the stall
  { toolCalls: [toolCall("t1", "list_employees")] }, // the nudge retry acts
  { text: "There are 2 employees: Ada and Bo." }, // the answer
];

test("streaming: after a nudge, the next round replays the retry's thinking where it was written", async () => {
  const model = claudeLike(SCRIPT);
  llm.chatStream.mockImplementation(async function* ({ messages }) {
    const r = model(messages);
    if (r.text) yield { delta: r.text, done: false };
    yield { done: true, ...r };
  });
  llm.chat.mockImplementation(async ({ messages }) => model(messages));

  const events = [];
  for await (const e of orchestrator.askStream({ client: fakeClient(), user: ceo, message: "How many employees?", registry })) events.push(e);

  expect(registry.list_employees).toHaveBeenCalledTimes(1);
  expect(events.find((e) => e.type === "answer").text).toBe("There are 2 employees: Ada and Bo.");
  // The nudge is the model's business, never the person's.
  expect(events.filter((e) => e.type === "delta").map((e) => e.text).join("")).not.toMatch(/Proceed NOW/);
});

test("non-streaming: the same turn answers instead of being refused", async () => {
  const model = claudeLike(SCRIPT);
  llm.chat.mockImplementation(async ({ messages }) => model(messages));

  const out = await orchestrator.ask({ client: fakeClient(), user: ceo, message: "How many employees?", registry });

  expect(registry.list_employees).toHaveBeenCalledTimes(1);
  expect(out.answer).toBe("There are 2 employees: Ada and Bo.");
  expect(out.answer).not.toMatch(/Proceed NOW/);
});
