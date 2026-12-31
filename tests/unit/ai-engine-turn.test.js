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

test("asked for one department, a list that never looked at it is not used: the model is told, and so is the person", async () => {
  llm.chat
    .mockResolvedValueOnce(reply({ toolCalls: [toolCall("t1", "list_employees", { departement: "Finance" })] }))
    .mockResolvedValueOnce(reply({ toolCalls: [toolCall("t2", "list_employees")] }))
    .mockResolvedValueOnce(reply({ text: "Finance has 46 people." }));
  const deaf = {
    list_employees: jest.fn(async (asked) => {
      const { departement: said } = asked.payload;
      return { ...(await registry.list_employees(asked)), ...(said ? { unused: ["departement"], takes: ["department", "status"] } : {}) };
    }),
  };

  const out = await orchestrator.ask({ client: fakeClient(), user: ceo, message: "Who is in Finance?", registry: deaf });

  const answers = (call) => llm.chat.mock.calls[call][0].messages.filter((m) => m.role === "tool").map((m) => m.content);
  const [refused] = answers(1);
  expect(refused).toMatch(/this read does not take departement\. It can be asked with department, status\./);
  expect(refused).not.toMatch(/"rows":137/);
  // Asked again without it, the list is the first dataset there is.
  expect(JSON.parse(answers(2)[1])).toMatchObject({ dataset: "d1", rows: 137 });
  expect(JSON.stringify(out.trace)).toMatch(/Read employees[^"]*: it cannot be narrowed that way/);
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
  // The answer read 137 records and drew nothing, so ONE non-streamed Overview
  // call follows (it returns nothing here); the streamed answer is untouched.
  expect(llm.chat).toHaveBeenCalledTimes(1);
  const overview = llm.chat.mock.calls[0][0].messages;
  expect(overview[overview.length - 1]).toMatchObject({ role: "system", content: expect.stringMatching(/^Your written answer is already on the person's screen/) });
  expect(overview[overview.length - 2]).toMatchObject({ role: "assistant", content: "There are 137." });
  expect(events.filter((e) => e.type === "delta").map((e) => e.text).join("")).toBe("There are 137.");
  expect(events.find((e) => e.type === "status").text).toBe("Reading employees");
  expect(events.find((e) => e.type === "answer").text).toBe("There are 137.");
});

describe("answers with data: Overview and Table pages", () => {
  test("a reply that writes the answer AND draws its charts and table is the last round", async () => {
    llm.chat
      .mockResolvedValueOnce(reply({ toolCalls: [toolCall("t1", "list_employees")] }))
      .mockResolvedValueOnce(reply({ toolCalls: [toolCall("a1", "aggregate_data", { dataset: "d1", group_by: ["department"], date_bucket: null, metrics: [{ op: "count", column: null }], filters: null, sort_by: null, descending: null, limit: null })] }))
      .mockResolvedValueOnce(reply({
        text: "SmartLS has 137 employees, most of them in Operations.",
        toolCalls: [
          toolCall("v1", "show_figures", { figures: [{ label: "Employees", dataset: "d1", op: "count", column: null, filters: null, unit: null }] }),
          toolCall("v2", "show_chart", { title: "Employees by department", dataset: "d1a1", kind: "bar", x: "department", series: [{ column: "count", label: "Employees" }], unit: null }),
          toolCall("v3", "show_table", { title: "Employees", dataset: "d1", columns: ["full_name", "department"], filters: null, sort_by: null, descending: null }),
          toolCall("v4", "suggest_follow_ups", { questions: ["Break this down by job title", "Who joined this year?"] }),
        ],
      }));

    const out = await orchestrator.ask({ client: fakeClient(), user: ceo, message: "How many employees, by department?", registry });

    expect(llm.chat).toHaveBeenCalledTimes(3); // no fourth call to repeat the answer
    expect(out.answer).toBe("SmartLS has 137 employees, most of them in Operations.");
    expect(out.visuals.figures).toEqual([expect.objectContaining({ label: "Employees", value: 137 })]);
    expect(out.visuals.charts[0].points.reduce((a, p) => a + p.s0, 0)).toBe(137);
    expect(out.visuals.tables[0]).toMatchObject({ total: 137, title: "Employees" });
    expect(out.visuals.follow_ups).toHaveLength(2);
  });

  test("streaming: the answer's text stays on screen and the visuals follow it", async () => {
    const rounds = [
      [{ done: true, ...reply({ toolCalls: [toolCall("t1", "list_employees")] }) }],
      [
        { delta: "137 employees.", done: false },
        { done: true, ...reply({ text: "137 employees.", toolCalls: [toolCall("v1", "show_figures", { figures: [{ label: "Employees", dataset: "d1", op: "count", column: null, filters: null, unit: null }] })] }) },
      ],
    ];
    llm.chatStream.mockImplementation(async function* () {
      for (const c of rounds.shift()) yield c;
    });
    const events = [];
    for await (const e of orchestrator.askStream({ client: fakeClient(), user: ceo, message: "How many employees?", registry })) events.push(e);

    expect(llm.chatStream).toHaveBeenCalledTimes(2);
    const kinds = events.map((e) => e.type);
    // No reset after the final text: it is the answer, not narration.
    expect(kinds.lastIndexOf("reset")).toBeLessThan(kinds.indexOf("delta"));
    const visuals = events.find((e) => e.type === "visuals");
    expect(visuals.visuals.figures[0].value).toBe(137);
    expect(kinds.indexOf("visuals")).toBeGreaterThan(kinds.indexOf("answer"));
  });

  test("streaming: a turn that drew its chart but wrote no words gets one more pass, told to answer now", async () => {
    // Live on Gemini 2.5, 4 Dec 2026: the chart arrived and no sentence did.
    const seen = [];
    const rounds = [
      [{ done: true, ...reply({ toolCalls: [toolCall("t1", "list_employees")] }) }],
      [{ done: true, ...reply({ toolCalls: [toolCall("v1", "show_chart", { title: "Employees by department", dataset: "d1", kind: "bar", x: "department", series: [{ column: "employee_id", label: "Employees" }], unit: "" })] }) }],
      [{ done: true, ...reply({ text: "" }) }],
      [
        { delta: "SmartLS has 137 employees.", done: false },
        { done: true, ...reply({ text: "SmartLS has 137 employees." }) },
      ],
    ];
    llm.chatStream.mockImplementation(async function* (opts) {
      seen.push(opts);
      for (const c of rounds.shift()) yield c;
    });
    const events = [];
    for await (const e of orchestrator.askStream({ client: fakeClient(), user: ceo, message: "How many employees, by department?", registry })) events.push(e);

    expect(llm.chatStream).toHaveBeenCalledTimes(4);
    const last = seen[3];
    expect(last.toolChoice).toBe("none");
    expect(last.messages[last.messages.length - 1]).toMatchObject({ role: "system", content: expect.stringMatching(/^You have no more actions available/) });
    expect(events.find((e) => e.type === "answer").text).toBe("SmartLS has 137 employees.");
  });

  test("an answer in words alone gets its Overview drawn: aggregate, then chart, a failed call corrected", async () => {
    // Live on Claude, 4 Dec 2026: a correct answer about employees by
    // department, and no figures or charts.
    const rounds = [
      [{ done: true, ...reply({ toolCalls: [toolCall("t1", "list_employees")] }) }],
      [
        { delta: "SmartLS has 137 employees, most in Operations.", done: false },
        { done: true, ...reply({ text: "SmartLS has 137 employees, most in Operations." }) },
      ],
    ];
    llm.chatStream.mockImplementation(async function* () {
      for (const c of rounds.shift()) yield c;
    });
    llm.chat
      // A chart straight on the raw rows: refused, "Aggregate first".
      .mockResolvedValueOnce(reply({ toolCalls: [toolCall("o1", "show_chart", { title: "Employees by department", dataset: "d1", kind: "bar", x: "department", series: [{ column: "full_name", label: "Employees" }], unit: "" })] }))
      .mockResolvedValueOnce(reply({ toolCalls: [
        toolCall("o2", "aggregate_data", { dataset: "d1", group_by: ["department"], date_bucket: "none", metrics: [{ op: "count", column: "" }], filters: [], sort_by: "", order: "default", limit: 0 }),
        toolCall("o3", "show_figures", { figures: [{ label: "Employees", dataset: "d1", op: "count", column: "", filters: [], unit: "" }] }),
      ] }))
      .mockResolvedValueOnce(reply({ toolCalls: [toolCall("o4", "show_chart", { title: "Employees by department", dataset: "d1a1", kind: "bar", x: "department", series: [{ column: "count", label: "Employees" }], unit: "" })] }));

    const events = [];
    for await (const e of orchestrator.askStream({ client: fakeClient(), user: ceo, message: "How many employees, by department?", registry })) events.push(e);

    expect(llm.chat).toHaveBeenCalledTimes(3);
    // The model saw its refused chart's error before correcting it.
    const second = llm.chat.mock.calls[1][0].messages;
    expect(second.find((m) => m.role === "tool" && m.tool_call_id === "o1").content).toMatch(/not a number column/);
    expect(events.find((e) => e.type === "answer").text).toBe("SmartLS has 137 employees, most in Operations.");
    const visuals = events.find((e) => e.type === "visuals").visuals;
    expect(visuals.figures).toEqual([expect.objectContaining({ label: "Employees", value: 137 })]);
    expect(visuals.charts[0].points.reduce((a, p) => a + p.s0, 0)).toBe(137);
  });

  test("follow-up suggestions are offered only while the thread has had fewer than two", async () => {
    const client = fakeClient();
    const base = client.query.getMockImplementation();
    client.query.mockImplementation(async (sql, params) => {
      if (/visuals \? 'follow_ups'/.test(sql)) return { rows: [{ n: 2 }] };
      if (/FROM ai_conversation|currentConversation|INSERT INTO ai_conversation/.test(sql)) return { rows: [{ conversation_id: "c1" }] };
      return base(sql, params);
    });
    llm.chat.mockResolvedValueOnce(reply({ text: "Hello." }));
    await orchestrator.ask({ client, user: ceo, message: "hello", registry });
    const offered = llm.chat.mock.calls[0][0].tools.map((t) => t.function.name);
    expect(offered).toContain("show_chart");
    expect(offered).not.toContain("suggest_follow_ups");
  });
});
