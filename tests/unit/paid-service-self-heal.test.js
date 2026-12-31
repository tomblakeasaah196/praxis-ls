"use strict";
/**
 * A paid service that stops answering (owner's decision 4, audit of
 * 08/12/2026, Backend 7): one fault, one alert that says what to do, a re-test
 * every 15 minutes, the safe work redone once it answers, then the fault closed
 * with an All Clear. Meanwhile THAT feature answers the calm SERVICE_PAUSED.
 *
 * Until this, embeddings returned [], transcription null, OCR a FAILED row and
 * a bucket fault a 404, and none of it reached anyone.
 *
 * The two tables are stood in for by a small in-memory fake that understands
 * exactly the statements service-health.service.js sends.
 */

const mockState = { health: new Map(), redo: [], closed: [], now: Date.now() };
const MIN = 60_000;

function mockQuery(sql, p = []) {
  const s = sql.replace(/\s+/g, " ").trim();
  const H = mockState.health;
  const now = mockState.now;
  const iso = (t) => new Date(t).toISOString();
  const row = (svc) => H.get(svc);
  const out = (rows) => Promise.resolve({ rows: rows.filter(Boolean).map((r) => ({ ...r })), rowCount: rows.filter(Boolean).length });

  if (s.startsWith("SELECT * FROM platform.service_health WHERE service = $1")) return out([row(p[0])]);
  if (s.startsWith("SELECT * FROM platform.service_health")) return out([...H.values()]);
  if (s.startsWith("INSERT INTO platform.service_health AS s")) {
    const r = row(p[0]) || { service: p[0], state: "ok", failures: 0, window_start: null, tests: 0 };
    const inWindow = r.window_start && Date.parse(r.window_start) > now - p[2] * MIN;
    r.failures = inWindow ? r.failures + 1 : 1;
    r.window_start = inWindow ? r.window_start : iso(now);
    r.last_error = p[1];
    r.last_failure_at = iso(now);
    H.set(p[0], r);
    return out([r]);
  }
  if (s.includes("SET state = 'paused'")) {
    const r = row(p[0]);
    if (!r || r.state !== "ok") return out([]);
    Object.assign(r, { state: "paused", paused_at: iso(now), recovered_at: null, tests: 0, next_test_at: iso(now + p[1] * MIN) });
    return out([r]);
  }
  if (s.includes("SET next_test_at = now() + make_interval")) {
    const r = row(p[0]);
    if (!r || r.state !== "paused" || (r.next_test_at && Date.parse(r.next_test_at) > now)) return out([]);
    Object.assign(r, { next_test_at: iso(now + p[1] * MIN), tests: r.tests + 1 });
    return out([r]);
  }
  if (s.includes("SET state = 'ok'")) {
    const r = row(p[0]);
    if (!r || r.state !== "paused") return out([]);
    Object.assign(r, { state: "ok", failures: 0, window_start: null, recovered_at: iso(now), next_test_at: null });
    return out([r]);
  }
  if (s.includes("SET failures = 0, window_start = NULL, last_ok_at")) {
    const r = row(p[0]);
    Object.assign(r, { failures: 0, window_start: null });
    return out([r]);
  }
  if (s.startsWith("UPDATE platform.error_event")) {
    mockState.closed.push({ sql: s, route: p[0] });
    return out([]);
  }
  if (s.startsWith("INSERT INTO platform.service_redo")) {
    const [service, queue, job_name, payload, dedupe_key, tenant] = p;
    const have = mockState.redo.find((r) => r.service === service && r.dedupe_key === dedupe_key);
    if (have) Object.assign(have, { payload: JSON.parse(payload), redone_at: null });
    else mockState.redo.push({ redo_id: mockState.redo.length + 1, service, queue, job_name, payload: JSON.parse(payload), dedupe_key, tenant, redone_at: null });
    return out([]);
  }
  if (s.startsWith("UPDATE platform.service_redo SET redone_at = now()")) {
    const pending = mockState.redo.filter((r) => r.service === p[0] && !r.redone_at).slice(0, p[1]);
    pending.forEach((r) => { r.redone_at = iso(now); });
    return out(pending);
  }
  if (s.startsWith("UPDATE platform.service_redo SET redone_at = NULL")) return out([]);
  if (s.startsWith("SELECT count(*)::int AS n FROM platform.service_redo")) {
    return out([{ n: mockState.redo.filter((r) => r.service === p[0] && !r.redone_at).length }]);
  }
  throw new Error(`unexpected SQL in test: ${s.slice(0, 80)}`);
}

jest.mock("../../src/services/platform/db", () => ({ query: (s, p) => mockQuery(s, p), opsQuery: (s, p) => mockQuery(s, p) }));
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: jest.fn() }));
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => ({})) }));
jest.mock("../../src/services/platform/monitoring-alerts.service", () => ({
  track: jest.fn(async () => null),
  lagosTime: (at) => new Date(at).toISOString().slice(11, 16),
}));

const express = require("express");
const request = require("supertest");
const health = require("../../src/services/platform/service-health.service");
const { report } = require("../../src/shared/observability/error-reporter");
const { enqueue } = require("../../src/jobs/queue-producer");
const { track } = require("../../src/services/platform/monitoring-alerts.service");

const http = (status, message = "") => Object.assign(new Error(message || `HTTP ${status}`), { response: { status, data: { error: { message } } } });
const pausedFaults = () => report.mock.calls.filter(([e]) => e.name === "ServicePaused");

beforeEach(() => {
  mockState.health.clear();
  mockState.redo.length = 0;
  mockState.closed.length = 0;
  mockState.now = 1_796_000_000_000;
  // One clock for the service and the fake tables.
  jest.spyOn(Date, "now").mockImplementation(() => mockState.now);
  health.__reset();
  report.mockClear();
  enqueue.mockClear();
  track.mockClear();
});

afterEach(() => jest.restoreAllMocks());

describe("which failures are the provider's", () => {
  test.each([
    [http(503), "provider"],
    [http(529, "Overloaded"), "provider"],
    [http(401), "provider"],
    [http(429), "provider"],
    [Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }), "provider"],
    [Object.assign(new Error("421 try later"), { responseCode: 421 }), "provider"],
    [http(400, "Your credit balance is too low to access the Anthropic API"), "credit"],
    [http(402), "credit"],
    [http(400, "messages: field required"), "ours"],
    [new TypeError("cannot read properties of undefined"), "ours"],
    [Object.assign(new Error("gone"), { name: "NoSuchKey" }), "ignore"],
    [Object.assign(new Error("550 no such user"), { responseCode: 550 }), "ignore"],
    [Object.assign(new Error("too big"), { name: "AppError", status: 413 }), "ignore"],
  ])("%s is %s", (err, kind) => {
    expect(health.classify(err)).toBe(kind);
  });
});

describe("pausing", () => {
  test("three provider failures in 5 minutes pause it, with ONE fault that says what to do", async () => {
    expect((await health.failure("ai", http(503))).paused).toBe(false);
    expect((await health.failure("ai", http(503))).paused).toBe(false);
    expect(pausedFaults()).toHaveLength(0);
    expect((await health.failure("ai", http(503))).paused).toBe(true);
    await health.failure("ai", http(503));
    expect(pausedFaults()).toHaveLength(1);
    const [err, meta] = pausedFaults()[0];
    expect(err.message).toMatch(/Praxis AI \(Claude\) is paused/);
    expect(err.message).toMatch(/top it up/);
    expect(meta).toMatchObject({ severity: "error", route: "service/ai", extra: { service: "ai", cause: "paid_service" } });
  });

  test("failures more than 5 minutes apart do not add up", async () => {
    await health.failure("ocr", http(503));
    await health.failure("ocr", http(503));
    mockState.now += 6 * MIN;
    expect((await health.failure("ocr", http(503))).paused).toBe(false);
  });

  test("out of credit pauses at once", async () => {
    expect((await health.failure("ai", http(400, "Your credit balance is too low"))).paused).toBe(true);
    expect(pausedFaults()).toHaveLength(1);
  });

  test("our own bad request is a fault for a code fix and never pauses anything", async () => {
    for (let i = 0; i < 5; i += 1) await health.failure("embeddings", http(400, "bad input"));
    expect(pausedFaults()).toHaveLength(0);
    expect(report.mock.calls.filter(([e]) => e.name === "ServiceCallFailed").length).toBe(5);
    expect(await health.isPaused("embeddings")).toBe(false);
  });
});

describe("a rate limit is a wobble, never out of credit (fault 59d8520d)", () => {
  // Groq's real answer of 17/12/2026, as the OpenAI SDK throws it: a 429 whose
  // last words link to the billing page. The word "billing" in that link read
  // as out of credit, so ONE short wait paused transcription and told the
  // owner to check the credit; the next part that answered unpaused it, and
  // the next 429 paused it again: the fault Came Back.
  const groq429 = () => Object.assign(
    new Error("429 Rate limit reached for model `whisper-large-v3` in organization `org_x` service tier `on_demand` on seconds of audio per hour (ASPH): Limit 1800, Used 1788, Requested 22. Please try again in 20s. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing"),
    { status: 429, code: "rate_limit_exceeded", name: "RateLimitError" },
  );

  test("Groq's 429 with a billing link is the provider's wobble, not credit", () => {
    expect(health.classify(groq429())).toBe("provider");
    expect(health.isRateLimited(groq429())).toBe(true);
  });

  test("the monthly amount set at Groq is a limit reached, not a mistake of ours (a 400)", () => {
    const blocked = Object.assign(new Error("400 API access is blocked for this organization"), {
      status: 400, code: "blocked_api_access", name: "BadRequestError",
    });
    expect(health.isRateLimited(blocked)).toBe(true);
    expect(health.classify(blocked)).toBe("provider");
    expect(health.classify(http(400, "file is too short"))).toBe("ours");
  });

  test("a 429 that says the quota is gone is still out of credit", () => {
    expect(health.classify(http(429, "You exceeded your current quota, please check your plan and billing details"))).toBe("credit");
  });

  test("one rate limit does not pause; the third in 5 minutes does, and the fault names the limit", async () => {
    expect((await health.failure("transcription", groq429())).paused).toBe(false);
    expect((await health.failure("transcription", groq429())).paused).toBe(false);
    expect(pausedFaults()).toHaveLength(0);
    expect((await health.failure("transcription", groq429())).paused).toBe(true);
    expect(pausedFaults()).toHaveLength(1);
    const [err, meta] = pausedFaults()[0];
    expect(err.message).toMatch(/Voice transcription is paused: the provider's usage limit was reached/);
    expect(err.message).toMatch(/Gemini transcribes instead/);
    expect(err.message).not.toMatch(/credit/);
    expect(meta.extra).toMatchObject({ service: "transcription", limit: true });
  });
});

describe("while paused", () => {
  async function pause(svc) {
    await health.failure(svc, http(402));
    expect(await health.isPaused(svc)).toBe(true);
  }

  test("the calm SERVICE_PAUSED: 424, Retry-After 900, the agreed body", async () => {
    await pause("transcription");
    const app = express();
    app.get("/x", async (_req, _res, next) => {
      try {
        await health.assertAvailable("transcription");
      } catch (e) {
        next(e);
      }
    });
    app.use(require("../../src/middleware/error-handler").errorHandler);
    const res = await request(app).get("/x");
    expect(res.status).toBe(424);
    expect(res.headers["retry-after"]).toBe("900");
    expect(res.body.error).toEqual({
      code: "SERVICE_PAUSED",
      message: "Temporarily unavailable, we're on it.",
      details: expect.objectContaining({ service: "transcription", retryable: true, retry_after_s: 900, since: expect.any(String) }),
    });
    expect(res.body.error.fields).toBeUndefined();
  });

  test("once the re-test is due, exactly one call goes through as the trial", async () => {
    await pause("ai");
    mockState.now += 16 * MIN;
    health.__reset();
    expect(await health.isPaused("ai")).toBe(false); // the trial
    health.__reset();
    expect(await health.isPaused("ai")).toBe(true); // everyone else, for 15 more minutes
  });

  test("only work safe to repeat is ever parked: never an email, a push or a message", async () => {
    await pause("ai");
    expect(await health.deferRedo("ai", { queue: "email", jobName: "send", data: { to: "x" } })).toBe(false);
    expect(await health.deferRedo("ai", { queue: "notification-deliver", jobName: "d", data: {} })).toBe(false);
    expect(await health.deferRedo("ai", { queue: "comms-send-flush", jobName: "d", data: {} })).toBe(false);
    for (const q of ["email", "notification-deliver", "portal-notify-deliver", "payslip-mail", "site-enquiry-mail", "comms-send-flush", "mail-send-flush"]) {
      expect(health.SAFE_REDO.has(q)).toBe(false);
    }
    expect(await health.deferRedo("ai", { queue: "call-summary-regenerate", jobName: "regenerate", data: { callId: "c1" }, key: "k1" })).toBe(true);
    expect(await health.deferRedo("ai", { queue: "call-summary-regenerate", jobName: "regenerate", data: { callId: "c1" }, key: "k1" })).toBe(true);
    expect(mockState.redo).toHaveLength(1);
  });
});

describe("healing", () => {
  test("a success while paused closes the fault and redoes the parked work, once", async () => {
    await health.failure("ocr", http(402));
    await health.deferRedo("ocr", { queue: "mail-ocr-extract", jobName: "extract", data: { attachmentId: "a1", __ctx: { tenant: "t" } }, key: "a1" });
    await health.deferRedo("ocr", { queue: "mail-ocr-extract", jobName: "extract", data: { attachmentId: "a2" }, key: "a2" });
    expect(await health.success("ocr")).toBe(true);
    expect(mockState.closed).toHaveLength(1);
    expect(mockState.closed[0].sql).toMatch(/resolved_via = 'service'/);
    expect(mockState.closed[0].sql).toMatch(/name = 'ServicePaused'/);
    expect(mockState.closed[0].route).toBe("service/ocr");
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenCalledWith("mail-ocr-extract", "extract", { attachmentId: "a1" });
    expect(await health.success("ocr")).toBe(false);
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  test("the sweep re-tests a due service with its probe, and recovers it", async () => {
    const probe = jest.fn(async () => true);
    health.registerProbe("embeddings", probe);
    await health.failure("embeddings", http(402));
    mockState.now += 16 * MIN;
    const out = await health.sweep();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(out.recovered).toEqual(["embeddings"]);
    expect(mockState.health.get("embeddings").state).toBe("ok");
  });

  test("a probe that still fails keeps it paused and books the next test in 15 minutes", async () => {
    health.registerProbe("ai", async () => { throw http(402); });
    await health.failure("ai", http(402));
    mockState.now += 16 * MIN;
    await health.sweep();
    const row = mockState.health.get("ai");
    expect(row.state).toBe("paused");
    expect(Date.parse(row.next_test_at)).toBe(mockState.now + 15 * MIN);
    expect(pausedFaults()).toHaveLength(1);
  });

  test("the alert follows the rules: tracked per service, held 15 minutes, All Clear on recovery", async () => {
    await health.failure("ai", http(402));
    await health.sweep();
    const first = track.mock.calls.find(([a]) => a.key === "service.paused.ai")[0];
    expect(first).toMatchObject({ kind: "service.paused", active: true, holdMs: 15 * MIN, title: "Praxis AI (Claude) is paused" });
    expect(first.detail).toMatch(/^What to do: Check the Claude credit balance/);
    expect(first.cleared).toBe("Praxis AI (Claude) is working again");
    track.mockClear();
    await health.success("ai");
    await health.sweep();
    expect(track.mock.calls.find(([a]) => a.key === "service.paused.ai")[0].active).toBe(false);
  });
});
