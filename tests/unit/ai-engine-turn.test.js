"use strict";
/**
 * One assistant turn through the orchestrator, on the new engine.
 *
 *   · B-13: a 137-employee read reaches the model as a complete dataset summary
 *     (rows: 137), not 6 000 characters cut inside the fourth employee;
 *   · the data tools are offered first, every tool call gets a result (a
 *     proposed write included), and a turn's calls share one ledger turn id;
 *   · a role without Create or Edit on Praxis AI is not offered writes;
 *   · the streaming path streams every round and makes no extra "write the
 *     answer" call when the last round already answered (I-09).
 */
const { logger } = require("../../src/config/logger");

jest.mock("../../src/services/ai/llm.service", () => ({ chat: jest.fn(), chatStream: jest.fn() }));
jest.mock("../../src/services/ai/retrieval.service", () => ({ retrieve: jest.fn(async () => []), toContextBlock: () => "" }));

const llm = require("../../src/services/ai/llm.service");
const governance = require("../../src/modules/ai/governance/governance.service");
const orchestrator = require("../../src/services/ai/orchestrator.service");

const ceo = { user_id: "11111111-1111-1111-1111-111111111111", is_ceo: true, display_name: "Ada" };
const DEPTS = ["Operations", "Finance", "Sales"];
const employees = Array.from({ length: 137 }, (_, i) => ({
  employee_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  full_name: `Employee ${i + 1}`,
  job_title: "Officer",
  department: DEPTS[i % 3],
  base_salary: "250000.00",
  notes: "n".repeat(900),
}));

function fakeClient() {
  return {
    query: jest.fn(async (sql) => {
      if (/FROM feature_state/.test(sql)) return { rows: [{ state: "on" }] };
      if (/FROM ai_action_catalogue/.test(sql)) {
        return {
          rows: [
            { action_key: "list_employees", title: "list employees", description: null, payload_schema: {}, is_write: false, required_permission: null, requires_confirmation: false },
            { action_key: "create_employee", title: "create employee", description: null, payload_schema: { type: "object", properties: { full_name: { type: "string" } }, required: ["full_name"] }, is_write: true, required_permission: null, requires_confirmation: true },
          ],
        };
      }
      if (/INSERT INTO ai_action_run/.test(sql)) return { rows: [{ action_run_id: "run-1" }] };
      return { rows: [] };
    }),
  };
}

const registry = {
  list_employees: jest.fn(async ({ payload }) => {
    const limit = Math.min(Number(payload.limit) || 50, 200);
    const offset = Number(payload.offset) || 0;
    return { data: employees.slice(offset, offset + limit) };
  }),
};
const toolCall = (id, name, args = {}) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const reply = (over) => ({ provider: "anthropic", model: "claude-haiku-5-5", text: "", toolCalls: [], raw: [], usage: { prompt_tokens: 1000, completion_tokens: 50, cost_usd: 0.0001 }, health: [], spent: [], ...over });

let usage;
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(logger, "warn").mockImplementation(() => {});
  jest.spyOn(logger, "error").mockImplementation(() => {});
  usage = jest.spyOn(governance, "recordUsage").mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

test("B-13: the employee list reaches the model whole, as a summary with the count", async () => {
  llm.chat
    .mockResolvedValueOnce(reply({ toolCalls: [toolCall("t1", "list_employees")] }))
    .mockResolvedValueOnce(reply({ text: "SmartLS has 137 employees." }));

  const out = await orchestrator.ask({ client: fakeClient(), user: ceo, message: "How many employees does SmartLS have?", registry });

  expect(out.answer).toBe("SmartLS has 137 employees.");
  expect(registry.list_employees).toHaveBeenCalledTimes(1); // 137 < 200: one page
  const second = llm.chat.mock.calls[1][0];
  const toolMsg = second.messages.find((m) => m.role === "tool");
  const digest = JSON.parse(toolMsg.content); // valid JSON, not a cut string
  expect(digest).toMatchObject({ dataset: "d1", rows: 137, complete: true });
  expect(toolMsg.content).not.toContain("n".repeat(900));
  // The data tools lead the tool list, and the effort is the data level.
  expect(second.tools.slice(0, 2).map((t) => t.function.name)).toEqual(["query_data", "aggregate_data"]);
  expect(second.effort).toBe("medium");
  expect(second.cacheTail).toBe(true);
  // Every call of this question carries the same turn id in the ledger.
  const turnIds = new Set(usage.mock.calls.map((c) => c[1].turnId));
  expect(turnIds.size).toBe(1);
  expect([...turnIds][0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(usage.mock.calls[0][1]).toMatchObject({ provider: "anthropic", costNative: 0.0001, costNativeCurrency: "USD" });
});

test("a proposed write gets a tool result too, and becomes an action card", async () => {
  llm.chat.mockResolvedValueOnce(reply({ text: "I've prepared the employee for you to confirm.", toolCalls: [toolCall("w1", "create_employee", { full_name: "Ada N." })] }));
  const out = await orchestrator.ask({ client: fakeClient(), user: ceo, message: "Add Ada N. as an employee", registry });
  expect(out.actions).toHaveLength(1);
  expect(out.actions[0]).toMatchObject({ action_key: "create_employee", payload: { full_name: "Ada N." } });
  expect(out.answer).toMatch(/prepared/);
});

test("a role without Create or Edit on Praxis AI is not offered writes", async () => {
  llm.chat.mockResolvedValueOnce(reply({ text: "Here you are." }));
  await orchestrator.ask({ client: fakeClient(), user: ceo, message: "hello", registry, allowWrites: false });
  const offered = llm.chat.mock.calls[0][0].tools.map((t) => t.function.name);
  expect(offered).toContain("list_employees");
  expect(offered).not.toContain("create_employee");
});

test("streaming: every round streams, and no extra final call is made when the last round answered", async () => {
  const rounds = [
    [{ done: true, ...reply({ toolCalls: [toolCall("t1", "list_employees")] }) }],
    [
      { delta: "There are ", done: false },
      { delta: "137.", done: false },
      { done: true, ...reply({ text: "There are 137." }) },
    ],
  ];
  llm.chatStream.mockImplementation(async function* () {
    for (const c of rounds.shift()) yield c;
  });

  const events = [];
  for await (const e of orchestrator.askStream({ client: fakeClient(), user: ceo, message: "How many employees?", registry })) events.push(e);

  expect(llm.chatStream).toHaveBeenCalledTimes(2); // no third "write the answer" pass
  expect(llm.chat).not.toHaveBeenCalled();
  expect(events.filter((e) => e.type === "delta").map((e) => e.text).join("")).toBe("There are 137.");
  expect(events.find((e) => e.type === "status").text).toBe("Reading employees");
  expect(events.find((e) => e.type === "answer").text).toBe("There are 137.");
});
