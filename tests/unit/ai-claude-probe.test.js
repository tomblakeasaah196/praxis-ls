"use strict";
/**
 * The admin console's Test for Claude sends what Praxis AI really sends
 * (4 Dec 2026: listing models said "Connected" while every question was
 * refused). Driven through the REAL Anthropic SDK against a local stand-in for
 * the API, so the request on the wire is what is checked, not a mock's idea of
 * it.
 */
const http = require("http");
const probe = require("../../src/services/ai/claude-probe");
const { buildCatalogue } = require("../../src/services/ai/action-registrar");

let server;
let base;
let reply; // (path, body) => [status, json]
const seen = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ path: req.url, body });
      const [status, json] = reply(req.url, body);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  seen.length = 0;
});

const vendor = () => ({ vendor: "anthropic", api_key: "test-key", endpoint_url: base, model: "claude-haiku-5-5" });
const message = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content: [{ type: "tool_use", id: "toolu_1", name: "list_employees", input: {} }],
  stop_reason: "tool_use",
  stop_sequence: null,
  usage: { input_tokens: 9000, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
};

test("it validates EVERY tool for free, then asks one real, turn-sized question", async () => {
  reply = (path) => (path.startsWith("/v1/messages/count_tokens") ? [200, { input_tokens: 41000 }] : [200, message]);

  const res = await probe.run(vendor());

  const catalogue = buildCatalogue();
  expect(res).toMatchObject({ ok: true, tools_checked: 8 + catalogue.length, input_tokens: 41000, stop_reason: "tool_use" });
  expect(res.cost_usd).toBeGreaterThan(0);

  const [counted, asked] = seen;
  expect(counted.path).toMatch(/^\/v1\/messages\/count_tokens/);
  expect(counted.body.tools).toHaveLength(8 + catalogue.length);
  expect(counted.body.system[0].text).toMatch(/\S/);
  expect(counted.body.messages).toEqual([{ role: "user", content: [{ type: "text", text: probe.QUESTION }] }]);

  expect(asked.path).toMatch(/^\/v1\/messages/);
  expect(asked.body.tools.length).toBeLessThanOrEqual(64);
  expect(asked.body.tools.filter((t) => t.strict)).toHaveLength(8);
  expect(asked.body).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "adaptive" }, output_config: { effort: "low" }, tool_choice: { type: "auto" } });
});

test("a tool Anthropic will not take is named, in Anthropic's words, without paying for a question", async () => {
  reply = () => [400, { type: "error", error: { type: "invalid_request_error", message: "tools.12.custom.input_schema: JSON schema is invalid" } }];

  const res = await probe.run(vendor());

  expect(res).toEqual({ ok: false, stage: "tools", status: 400, error: "Claude refused the Praxis AI tools: tools.12.custom.input_schema: JSON schema is invalid" });
  expect(seen).toHaveLength(1);
});

test("a question Anthropic refuses is reported with its reason", async () => {
  reply = (path) => (path.startsWith("/v1/messages/count_tokens")
    ? [200, { input_tokens: 41000 }]
    : [400, { type: "error", error: { type: "invalid_request_error", message: "Schema is too complex for compilation." } }]);

  const res = await probe.run(vendor());

  expect(res).toEqual({ ok: false, stage: "question", status: 400, error: "Claude refused a real Praxis AI question: Schema is too complex for compilation." });
});
