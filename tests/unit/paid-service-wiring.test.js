"use strict";
/**
 * The paid-service health (service-health.service.js) reaches the places that
 * used to fail in silence (audit of 08/12/2026, Backend 7):
 *   - a background job that hits a paused service is PARKED to be redone, not
 *     failed, and only when it is safe to repeat;
 *   - Praxis AI paused answers calmly and calls no provider;
 *   - embeddings paused fall back to words and call no provider; a provider
 *     failure is counted instead of vanishing into [].
 */
const mockWorkers = [];
jest.mock("bullmq", () => {
  const actual = jest.requireActual("bullmq");
  return {
    ...actual,
    Worker: class {
      constructor(name, processor) {
        this.name = name;
        this.processor = processor;
        mockWorkers.push(this);
      }
      on() { return this; }
    },
  };
});
jest.mock("../../src/config/redis", () => ({ createConnection: () => ({}), initRedis: async () => {}, closeRedis: async () => {}, getClient: () => null }));
jest.mock("../../src/config/logger", () => ({
  ...jest.requireActual("../../src/config/logger"),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock("axios", () => ({ post: jest.fn(), get: jest.fn(), create: jest.fn(() => ({ post: jest.fn(), get: jest.fn() })) }));
jest.mock("../../src/services/platform/ai-vendor.service", () => ({
  getConfig: jest.fn(async () => ({ api_key: "k", endpoint_url: "https://vendor.example/v1", model: "m", is_active: true })),
  getChatPrimary: jest.fn(async () => null),
}));

const axios = require("axios");
const health = require("../../src/services/platform/service-health.service");
const { logger } = require("../../src/config/logger");

afterEach(() => jest.restoreAllMocks());

describe("a job that meets a paused service", () => {
  const workers = require("../../src/jobs/workers");
  const run = async (queue, data) => {
    const entry = workers.PROCESSORS.find((p) => p.name === queue);
    entry.handler = async () => { throw health.pausedError("ai"); };
    if (!mockWorkers.find((x) => x.name === queue)) workers.startWorkers();
    const w = mockWorkers.find((x) => x.name === queue);
    return w.processor({ id: "j1", name: "regenerate", data }, "tok");
  };

  test("is parked when it is safe to repeat, and is not a failure", async () => {
    const defer = jest.spyOn(health, "deferRedo").mockResolvedValue(true);
    const data = { callId: "c1", language: "fr", tenantMeta: { slug: "acme" }, env: "live" };
    await expect(run("call-summary-regenerate", data)).resolves.toEqual({ parked: "ai" });
    expect(defer).toHaveBeenCalledWith("ai", expect.objectContaining({ queue: "call-summary-regenerate", jobName: "regenerate", data, tenant: "acme" }));
    expect(logger.error.mock.calls.filter((c) => c[1] === "job threw")).toHaveLength(0);
  });

  test("fails as before when it is not safe to repeat (deferRedo refuses it)", async () => {
    jest.spyOn(health, "deferRedo").mockResolvedValue(false);
    await expect(run("email", { to: "x" })).rejects.toMatchObject({ code: "SERVICE_PAUSED" });
  });
});

describe("Praxis AI paused", () => {
  test("answers calmly, says it is paused, and calls no provider", async () => {
    jest.spyOn(health, "isPaused").mockResolvedValue(true);
    const llm = require("../../src/services/ai/llm.service");
    const out = await llm.chat({ client: null, messages: [{ role: "user", content: "hello" }] });
    expect(out.paused).toBe("ai");
    expect(out.provider).toBeNull();
    expect(out.text).toBe("Praxis AI is temporarily unavailable, we're on it. Please try again in a few minutes.");
    expect(axios.post).not.toHaveBeenCalled();
  });

  test("the streaming answer is the same calm line", async () => {
    jest.spyOn(health, "isPaused").mockResolvedValue(true);
    const llm = require("../../src/services/ai/llm.service");
    const chunks = [];
    for await (const c of llm.chatStream({ client: null, messages: [{ role: "user", content: "hello" }] })) chunks.push(c);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ done: true, paused: "ai", text: llm.PAUSED_TEXT });
  });

  test("its re-test probe is registered, and is never itself held back", async () => {
    const llm = require("../../src/services/ai/llm.service");
    const paused = jest.spyOn(health, "isPaused").mockResolvedValue(true);
    await expect(llm.probe()).rejects.toThrow();
    expect(paused).not.toHaveBeenCalled();
  });
});

describe("embeddings", () => {
  const emb = require("../../src/services/ai/embeddings.service");

  test("paused: words instead of vectors, and no provider call", async () => {
    jest.spyOn(health, "isPaused").mockResolvedValue(true);
    axios.post.mockClear();
    expect(await emb.embedBatch(null, ["a"])).toEqual([]);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test("a provider failure is counted, not swallowed into []", async () => {
    jest.spyOn(health, "isPaused").mockResolvedValue(false);
    const failure = jest.spyOn(health, "failure").mockResolvedValue({ kind: "provider" });
    const err = Object.assign(new Error("Service Unavailable"), { response: { status: 503 } });
    axios.post.mockRejectedValueOnce(err);
    expect(await emb.embedBatch(null, ["a"])).toEqual([]);
    expect(failure).toHaveBeenCalledWith("embeddings", err, { what: "embed" });
  });

  test("a timeout inside the Help Center's tight budget is not counted as the provider down", async () => {
    jest.spyOn(health, "isPaused").mockResolvedValue(false);
    const failure = jest.spyOn(health, "failure").mockResolvedValue({ kind: "provider" });
    axios.post.mockRejectedValueOnce(Object.assign(new Error("timeout of 2000ms exceeded"), { code: "ECONNABORTED" }));
    expect(await emb.embedBatch(null, ["a"], { timeoutMs: 2000 })).toEqual([]);
    expect(failure).not.toHaveBeenCalled();
  });
});
