"use strict";

/**
 * Calls audit H1, against a real schema: a recorded call goes through the real
 * routes, the real part and finalise job handlers, and the real SQL, from the
 * first uploaded part to a sent summary.
 *
 * Real here: Postgres (every call, part, transcript, summary, message and
 * notification row), the smartcomm router with multer, the controller, the
 * pipeline, the repo, the job handlers and the notification service. Faked:
 * login and permissions (a header names the user), object storage (a Map),
 * the queue (jobs are collected and run by the test, in order), and the two
 * outside vendors. The transcription stub REJECTS HEADERLESS AUDIT: a part
 * must start with a container header and, where ffmpeg is installed, decode on
 * its own, which is what a real provider needs. That is what the old recorder
 * got wrong (A3), so it cannot come back unnoticed.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const express = require("express");
const request = require("supertest");

const { record } = require("../helpers/spoken-tones");

const mockHasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const mockState = { pool: null, objects: new Map(), jobs: [], vendorCalls: [], llmCalls: 0, failAudio: new Set(), said: {} };

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: req.headers["x-user-id"] || null, display_name: "Test" };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  requireCeo: () => (_req, _res, next) => next(),
  // The thread's ERP cards resolve against these; none are on this thread.
  readPermissions: async (_req, specs = []) => specs.map(() => false),
}));
jest.mock("../../src/middleware/feature-gate", () => ({
  requireFeature: () => (_req, _res, next) => next(),
}));
jest.mock("../../src/services/storage.service", () => ({
  put: async (buffer, { key }) => { mockState.objects.set(key, Buffer.from(buffer)); },
  get: async (key) => {
    if (!mockState.objects.has(key)) throw new Error(`no object ${key}`);
    return mockState.objects.get(key);
  },
  delete: async (key) => { mockState.objects.delete(key); },
}));
jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: async (queue, name, data, opts = {}) => {
    mockState.jobs.push({ queue, name, data, opts });
    return { id: opts.jobId || `${queue}-${mockState.jobs.length}` };
  },
}));
jest.mock("../../src/services/tenant/registry.service", () => ({
  withTenantConnection: async (meta, env, fn) => {
    const c = await mockState.pool.connect();
    try {
      return await fn(c);
    } finally {
      c.release();
    }
  },
}));
// Calls ring the comms room (live in both modes), so the stand-in needs it too.
jest.mock("../../src/realtime", () => ({ publishToUser: jest.fn(), publishToCommsUser: jest.fn(), publish: jest.fn() }));
jest.mock("../../src/services/platform/ai-vendor.service", () => ({ getConfig: async () => null }));
jest.mock("../../src/services/platform/alert-routing.service", () => ({ raise: jest.fn(async () => {}) }));
jest.mock("../../src/modules/ai/governance/governance.service", () => ({
  canUseFeature: async () => ({ allowed: true }),
  recordUsage: async () => {},
  // The real budget read, against the real ledger (PR-5).
  audioBudget: (...a) => jest.requireActual("../../src/modules/ai/governance/governance.service").audioBudget(...a),
}));
// PR-5: the provider limiters, fair share and signals are in Redis.
jest.mock("../../src/config/redis", () => {
  const fake = require("../helpers/fake-redis").createFakeRedis();
  return { getClient: () => fake, __fake: fake };
});
jest.mock("../../src/services/ai/llm.service", () => ({
  chat: async () => {
    mockState.llmCalls += 1;
    return {
      provider: "gemini",
      text: JSON.stringify({
        summary: "They agreed the Friday delivery.",
        key_points: [{ text: "livraison vendredi", raised_by: "callee" }],
        follow_ups: [],
      }),
    };
  },
}));

/** A decoder's opinion of a part, as the providers have it. */
function mockAssertDecodable(audio, label) {
  const b = Buffer.from(audio);
  const header = (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    || b.toString("latin1", 4, 8) === "ftyp" || b.toString("latin1", 0, 4) === "OggS";
  if (!header) throw Object.assign(new Error(`${label}: invalid audio, no container header`), { status: 400 });
  if (mockHasFfmpeg) {
    const probe = require("child_process").spawnSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", "null", "-"], { input: b });
    if (probe.status !== 0) throw Object.assign(new Error(`${label}: could not decode`), { status: 400 });
  }
}
jest.mock("../../src/services/ai/transcription.service", () => ({
  transcribe: async ({ audio }) => {
    mockState.vendorCalls.push("groq");
    const key = [...mockState.objects.entries()].find(([, v]) => v.equals(audio))?.[0] || "";
    if ([...mockState.failAudio].some((k) => key.endsWith(k))) throw new Error("groq: 503");
    mockAssertDecodable(audio, "groq");
    const said = mockState.said[require("path").basename(key, ".webm")];
    if (said) return { text: said.map((x) => x.text).join(" "), segments: said, detected_language: "english", provider: "groq", audio_seconds: 2 };
    return { text: `words of ${require("path").basename(key)}`, detected_language: "english", provider: "groq", audio_seconds: 2 };
  },
}));
jest.mock("../../src/services/ai/gemini-transcription.service", () => ({
  transcribe: async ({ audio }) => {
    mockState.vendorCalls.push("gemini");
    const key = [...mockState.objects.entries()].find(([, v]) => v.equals(audio))?.[0] || "";
    if ([...mockState.failAudio].some((k) => key.endsWith(k))) throw new Error("gemini: 500");
    mockAssertDecodable(audio, "gemini");
    return { text: `gemini words of ${require("path").basename(key)}`, detected_language: "en", provider: "gemini" };
  },
}));

const FIXTURES = path.join(__dirname, "..", "fixtures", "audio");
const HEADERLESS = fs.readFileSync(path.join(FIXTURES, "chrome-opus-headerless.webm"));

/** Distinct, complete WebM/Opus files; the committed Chromium recording when
 *  ffmpeg is not installed — made distinct by a trailing tag, because the
 *  provider stubs find a part by its BYTES (which key holds this buffer), and
 *  identical parts made "the part that fails" land on whichever came first
 *  (calls audit PR-7, the leftover PR-5 recorded). The tag sits after the
 *  WebM's last cluster, where a header check never looks. */
function recording(i) {
  if (!mockHasFfmpeg) {
    return Buffer.concat([fs.readFileSync(path.join(FIXTURES, "chrome-opus-3s.webm")), Buffer.from(`part-${i}`)]);
  }
  const out = path.join(os.tmpdir(), `praxis-call-part-${process.pid}-${i}.webm`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${300 + i * 40}:duration=2`,
    "-ac", "1", "-c:a", "libopus", "-b:a", "32k", out]);
  const bytes = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  return bytes;
}

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("a recorded call, end to end on a real schema (audit H1)", () => {
  let app;
  let caller;
  let callee;
  let groupId;
  const tenantMeta = { slug: "citenant", db_name: "tenant_citenant" };
  const handlers = {
    "call-transcribe-part": require("../../src/jobs/handlers/call-transcribe-part"),
    "call-finalise": require("../../src/jobs/handlers/call-finalise"),
  };

  const q = (sql, params) => mockState.pool.query(sql, params);

  /** Run every queued part and finalise job, in order, until none are left. */
  async function runJobs() {
    const ran = [];
    for (let guard = 0; guard < 50; guard += 1) {
      const i = mockState.jobs.findIndex((j) => handlers[j.queue] && !(j.opts.delay > 0));
      if (i === -1) break;
      const [job] = mockState.jobs.splice(i, 1);
      ran.push(job.opts.jobId);
      await handlers[job.queue]({ data: job.data });
    }
    return ran;
  }

  const as = (userId) => ({
    post: (url) => request(app).post(url).set("x-user-id", userId),
    get: (url) => request(app).get(url).set("x-user-id", userId),
  });

  async function newCall() {
    const { rows } = await q(
      `INSERT INTO comms_call (group_id, caller_id, callee_id, status, connected_at)
       VALUES ($1, $2, $3, 'IN_CALL', now() - interval '5 minutes') RETURNING call_id`,
      [groupId, caller, callee],
    );
    return rows[0].call_id;
  }

  async function upload(userId, callId, side, index, bytes, more = {}) {
    return as(userId).post(`/calls/${callId}/recording`)
      .field({ duration_ms: "2000", ...more, side })
      .field("part_index", String(index))
      .field("part_count", String(index))
      .field("language", "en")
      .attach("file", bytes, { filename: `${side}-${index}.webm`, contentType: "audio/webm" });
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    mockState.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
    const stamp = `${Date.now()}-${process.pid}`;
    const users = await q(
      `INSERT INTO app_user (email, full_name, password_hash)
       VALUES ($1, 'Awa Diallo', 'x'), ($2, 'Bruno Kamga', 'x') RETURNING user_id`,
      [`h1-caller-${stamp}@example.test`, `h1-callee-${stamp}@example.test`],
    );
    [caller, callee] = users.rows.map((r) => r.user_id);
    const g = await q("INSERT INTO comms_group (kind, name) VALUES ('DIRECT', 'h1 call') RETURNING group_id");
    groupId = g.rows[0].group_id;
    await q("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2), ($1, $3)", [groupId, caller, callee]);
    await q(
      `INSERT INTO feature_state (feature_key, state, source) VALUES ('call_recording', 'on', 'default')
       ON CONFLICT (feature_key) DO UPDATE SET state = 'on'`,
    );
    // PR-6 (audit G1): recording is also the tenant's own opt-in, off for a
    // tenant provisioned after 14090 (CI's is), so switch it on as an admin would.
    await q(
      `INSERT INTO setting (section, key, value) VALUES ('comms', 'call_recording', '{"retention_days": 30, "enabled": true}'::jsonb)
       ON CONFLICT (section, key) DO UPDATE SET value = setting.value || '{"enabled": true}'::jsonb`,
    );

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.tenant = tenantMeta;
      req.env = "live";
      req.tenantDb = async (fn) => {
        const c = await mockState.pool.connect();
        try {
          return await fn(c);
        } finally {
          c.release();
        }
      };
      // Chat and Calls run on the live schema in both modes (smartcomm.env.js),
      // through the request's live lease. This harness has one schema, so the
      // two are the same pool.
      req.identityDb = req.tenantDb;
      next();
    });
    app.use(require("../../src/modules/smartcomm/smartcomm.routes").router);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code, message: err.message }));
  });

  afterAll(async () => {
    if (!mockState.pool) return;
    try {
      await q("DELETE FROM comms_message WHERE group_id = $1", [groupId]);
      await q("DELETE FROM comms_call WHERE group_id = $1", [groupId]);
      await q("DELETE FROM comms_group WHERE group_id = $1", [groupId]);
      await q("DELETE FROM notification WHERE user_id = ANY($1::uuid[])", [[caller, callee]]);
    } catch {
      /* @silent:teardown — a leftover test row in a throwaway CI database */
    }
    await mockState.pool.end();
  });

  beforeEach(() => {
    mockState.jobs = [];
    mockState.vendorCalls = [];
    mockState.llmCalls = 0;
    mockState.failAudio = new Set();
    mockState.said = {};
  });

  it("the stub is a real check: it refuses a headerless part (control for A3)", () => {
    expect(() => mockAssertDecodable(HEADERLESS, "stub")).toThrow(/no container header|could not decode/);
    expect(() => mockAssertDecodable(recording(0), "stub")).not.toThrow();
  });

  it("a part keeps where it began, and one from an older page has none (16510)", async () => {
    const callId = await newCall();
    expect((await upload(caller, callId, "caller", 1, recording(41), { started_ms: "0" })).status).toBe(201);
    expect((await upload(caller, callId, "caller", 2, recording(42), { started_ms: "190250" })).status).toBe(201);
    expect((await upload(callee, callId, "callee", 1, recording(43))).status).toBe(201);
    const { rows } = await q("SELECT side, part_index, started_ms FROM comms_call_recording WHERE call_id = $1 ORDER BY side DESC, part_index", [callId]);
    expect(rows.map((r) => [r.side, r.part_index, r.started_ms])).toEqual([["caller", 1, 0], ["caller", 2, 190250], ["callee", 1, null]]);
    await q("DELETE FROM comms_call WHERE call_id = $1", [callId]);
    mockState.jobs.length = 0;
    mockState.objects.clear();
  });

  /** Settings, Calls: "Send each summary by itself". On for a company that never chose. */
  const autoSend = (on) => q(
    `UPDATE setting SET value = (value - 'summary_send') || $1::jsonb WHERE section = 'comms' AND key = 'call_recording'`,
    [on ? "{}" : '{"summary_send":"review"}'],
  );

  it("parts transcribe as they upload; both sides declare; one certified transcript, one notification, a readable summary; one message for a double tap", async () => {
    // A company that chose to have each summary reviewed before it goes.
    await autoSend(false);
    const callId = await newCall();

    // A3: the server refuses a headerless part before storing anything.
    const bad = await upload(caller, callId, "caller", 1, HEADERLESS);
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("RECORDING_NOT_AUDIO");
    expect(mockState.objects.size).toBe(0);

    // During the call: three caller parts and two callee parts, each a
    // complete file, each transcribed as soon as it lands (A2).
    for (const i of [1, 2, 3]) expect((await upload(caller, callId, "caller", i, recording(i))).status).toBe(201);
    for (const i of [1, 2]) expect((await upload(callee, callId, "callee", i, recording(10 + i))).status).toBe(201);
    expect(mockState.jobs.map((j) => j.opts.jobId)).toEqual([
      `callpart-${callId}-caller-1`, `callpart-${callId}-caller-2`, `callpart-${callId}-caller-3`,
      `callpart-${callId}-callee-1`, `callpart-${callId}-callee-2`,
    ]);
    await runJobs();
    expect(mockState.vendorCalls).toEqual(["groq", "groq", "groq", "groq", "groq"]);

    // Hang up: the deadline finalise is queued ten minutes out.
    expect((await as(caller).post(`/calls/${callId}/hangup`).send({})).status).toBe(200);
    const deadline = mockState.jobs.find((j) => j.opts.jobId === `callfinaldl-${callId}`);
    expect(deadline.opts.delay).toBe(10 * 60 * 1000);

    // Both sides declare; the second declaration starts finalise at once.
    expect((await as(caller).post(`/calls/${callId}/recording/complete`).send({ side: "caller", parts: 3 })).body.data)
      .toEqual({ call_id: callId, side: "caller", parts: 3, received: 3 });
    expect(mockState.jobs.some((j) => j.opts.jobId === `callfinal-${callId}`)).toBe(false);
    await as(callee).post(`/calls/${callId}/recording/complete`).send({ side: "callee", parts: 2 });
    expect(mockState.jobs.some((j) => j.opts.jobId === `callfinal-${callId}`)).toBe(true);
    await runJobs();

    const call = (await q("SELECT * FROM comms_call WHERE call_id = $1", [callId])).rows[0];
    expect(call.transcription_state).toBe("CERTIFIED");
    const transcript = await q(
      "SELECT side, part_index, provider, certified FROM comms_call_transcript WHERE call_id = $1 AND is_current ORDER BY side, part_index",
      [callId],
    );
    expect(transcript.rows).toHaveLength(5);
    expect(transcript.rows.every((r) => r.certified && r.provider === "groq")).toBe(true);
    const notes = await q(
      "SELECT user_id, link_url FROM notification WHERE event_type_key = 'comms.call_summary_ready' AND entity_ref = $1",
      [`comms_call:${callId}`],
    );
    expect(notes.rows).toEqual([expect.objectContaining({ user_id: caller })]);
    expect(notes.rows[0].link_url).toContain(`summary=${callId}`);
    expect(mockState.llmCalls).toBe(1);

    // Readable: the caller's draft, and it is pinned in the conversation (O3).
    const summary = await as(caller).get(`/calls/${callId}/summary`);
    expect(summary.body.data.summary).toEqual(expect.objectContaining({
      summary_text: "They agreed the Friday delivery.", draft_status: "PENDING_REVIEW",
    }));
    const thread = await as(caller).get(`/channels/${groupId}/messages`);
    expect(thread.status).toBe(200);
    expect(thread.body.data.pending_call_summaries.map((p) => p.call_id)).toEqual([callId]);
    const calleeThread = await as(callee).get(`/channels/${groupId}/messages`);
    expect(calleeThread.body.data.pending_call_summaries).toEqual([]);

    // Re-running finalise, as the deadline job will: no provider, no LLM.
    mockState.vendorCalls = [];
    await handlers["call-finalise"]({ data: { ...deadline.data } });
    expect(mockState.vendorCalls).toEqual([]);
    expect(mockState.llmCalls).toBe(1);

    // B7: a double tap posts one message.
    const sends = await Promise.all([
      as(caller).post(`/calls/${callId}/summary/send`).send({ summary_text: "They agreed the Friday delivery." }),
      as(caller).post(`/calls/${callId}/summary/send`).send({ summary_text: "They agreed the Friday delivery." }),
    ]);
    expect(sends.map((r) => r.status).sort()).toEqual([200, 409]);
    const posted = await q(
      `SELECT m.message_id FROM comms_message m JOIN comms_attachment a ON a.message_id = m.message_id
       WHERE a.call_id = $1`,
      [callId],
    );
    expect(posted.rows).toHaveLength(1);
    const sent = (await q("SELECT draft_status, sent_message_id FROM comms_call_summary WHERE call_id = $1", [callId])).rows[0];
    expect(sent).toEqual({ draft_status: "SENT", sent_message_id: posted.rows[0].message_id });
    const after = (await as(caller).get(`/channels/${groupId}/messages`)).body.data;
    expect(after.pending_call_summaries).toEqual([]);

    // C4 on real SQL: the posted message carries the card...
    const cardOf = (page, messageId) => {
      const m = (page.messages || page.items || page).find((x) => x.message_id === messageId);
      return m && m.attachments.find((a) => a.attachment_kind === "CALL");
    };
    expect(cardOf(after, posted.rows[0].message_id).call_card)
      .toEqual(expect.objectContaining({ summary_text: "They agreed the Friday delivery." }));
    // ...a stranger cannot post one naming this call...
    const stamp = `${Date.now()}-c4`;
    const [stranger] = (await q(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Eve', 'x') RETURNING user_id",
      [`c4-${stamp}@example.test`],
    )).rows.map((r) => r.user_id);
    const own = (await q("INSERT INTO comms_group (kind, name) VALUES ('PROJECT', 'c4') RETURNING group_id")).rows[0].group_id;
    await q("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [own, stranger]);
    const forged = await as(stranger).post(`/channels/${own}/messages`)
      .send({ body: "look", attachments: [{ attachment_kind: "CALL", call_id: callId }] });
    expect(forged.status).toBe(422);
    // ...and a CALL row that got in some other way resolves to nothing.
    const m = (await q(
      "INSERT INTO comms_message (group_id, sender_user_id, body) VALUES ($1, $2, 'x') RETURNING message_id",
      [own, stranger],
    )).rows[0].message_id;
    await q("INSERT INTO comms_attachment (message_id, attachment_kind, call_id) VALUES ($1, 'CALL', $2)", [m, callId]);
    const theirs = (await as(stranger).get(`/channels/${own}/messages`)).body.data;
    expect(cardOf(theirs, m).call_card).toBeNull();
  });

  it("PPL-12: a call written down in full posts its summary by itself, once, marked automatic", async () => {
    await autoSend(true);
    const callId = await newCall();
    await upload(caller, callId, "caller", 1, recording(40));
    await upload(callee, callId, "callee", 1, recording(41));
    await as(caller).post(`/calls/${callId}/hangup`).send({});
    const deadline = mockState.jobs.find((j) => j.opts.jobId === `callfinaldl-${callId}`);
    await runJobs();
    await as(caller).post(`/calls/${callId}/recording/complete`).send({ side: "caller", parts: 1 });
    await as(callee).post(`/calls/${callId}/recording/complete`).send({ side: "callee", parts: 1 });
    await runJobs();
    // The deadline job runs later over a call that is finished: nothing more is posted.
    await handlers["call-finalise"]({ data: { ...deadline.data } });

    const posted = await q(
      `SELECT m.message_id, m.sender_user_id, m.auto FROM comms_message m JOIN comms_attachment a ON a.message_id = m.message_id
       WHERE a.call_id = $1`,
      [callId],
    );
    expect(posted.rows).toEqual([
      { message_id: expect.any(String), sender_user_id: caller, auto: expect.objectContaining({ kind: "CALL_SUMMARY" }) },
    ]);
    const kept = (await q("SELECT draft_status, sent_message_id FROM comms_call_summary WHERE call_id = $1", [callId])).rows[0];
    expect(kept).toEqual({ draft_status: "SENT", sent_message_id: posted.rows[0].message_id });

    // No card waits, and the caller is told it went rather than asked to send it.
    const thread = (await as(caller).get(`/channels/${groupId}/messages`)).body.data;
    expect(thread.pending_call_summaries.map((p) => p.call_id)).not.toContain(callId);
    const notes = await q(
      "SELECT user_id, title, link_url FROM notification WHERE event_type_key = 'comms.call_summary_ready' AND entity_ref = $1",
      [`comms_call:${callId}`],
    );
    expect(notes.rows).toEqual([{ user_id: caller, title: "Call summary sent", link_url: `/comms?channel=${groupId}` }]);
    // Pressing Send on an old screen finds it gone already.
    expect((await as(caller).post(`/calls/${callId}/summary/send`).send({})).status).toBe(409);
  });

  it("the company switches recording off later: the call stays recorded, certified and sent", async () => {
    await autoSend(true);
    const callId = await newCall();
    await q("UPDATE comms_call SET recording_on = true WHERE call_id = $1", [callId]);
    await upload(caller, callId, "caller", 1, recording(44));
    await upload(callee, callId, "callee", 1, recording(45));
    await as(caller).post(`/calls/${callId}/hangup`).send({});
    const deadline = mockState.jobs.find((j) => j.opts.jobId === `callfinaldl-${callId}`);
    await runJobs();
    for (const [who, side] of [[caller, "caller"], [callee, "callee"]]) await as(who).post(`/calls/${callId}/recording/complete`).send({ side, parts: 1 });
    await runJobs();
    const stands = async () => [
      (await q("SELECT * FROM comms_call WHERE call_id = $1", [callId])).rows, (await q("SELECT * FROM comms_call_summary WHERE call_id = $1", [callId])).rows,
      (await q("SELECT * FROM comms_call_transcript WHERE call_id = $1 ORDER BY transcript_id", [callId])).rows,
    ];
    const before = await stands();
    expect([before[0][0].transcription_state, before[1][0].draft_status, before[2].length]).toEqual(["CERTIFIED", "SENT", 2]);
    const enabled = (on) => q("UPDATE setting SET value = value || $1::jsonb WHERE section = 'comms' AND key = 'call_recording'", [JSON.stringify({ enabled: on })]);
    await enabled(false);
    try {
      expect(await handlers["call-finalise"]({ data: { ...deadline.data } })).toEqual({ skipped: "recording_off" });
      expect(await stands()).toEqual(before);
      for (const who of [caller, callee]) {
        expect((await as(who).get(`/calls/${callId}`)).body.data).toMatchObject({ recording_enabled: true, transcription_state: "CERTIFIED", draft_status: "SENT" });
      }
    } finally {
      await enabled(true);
    }
  });

  it("O1: a part both providers fail is named in the draft and never retried automatically", async () => {
    const callId = await newCall();
    for (const i of [1, 2]) await upload(caller, callId, "caller", i, recording(20 + i));
    await upload(callee, callId, "callee", 1, recording(30));
    mockState.failAudio = new Set(["caller_002.webm"]);
    await runJobs();
    expect(mockState.vendorCalls.filter((v) => v === "gemini")).toHaveLength(1);

    await as(caller).post(`/calls/${callId}/hangup`).send({});
    await as(caller).post(`/calls/${callId}/recording/complete`).send({ side: "caller", parts: 2 });
    await as(callee).post(`/calls/${callId}/recording/complete`).send({ side: "callee", parts: 1 });
    await runJobs();

    const call = (await q("SELECT transcription_state FROM comms_call WHERE call_id = $1", [callId])).rows[0];
    expect(call.transcription_state).toBe("TRANSCRIPTION_FAILED");
    const draft = (await q("SELECT summary_text FROM comms_call_summary WHERE call_id = $1", [callId])).rows[0];
    expect(draft.summary_text).toMatch(/Not transcribed: 00:02–00:04 \(Awa Diallo\)\.$/);

    // A summary with a hole in it is never posted by itself: it waits on its
    // card, and Later puts the card away without losing the draft (PPL-12).
    const waiting = async () => (await as(caller).get(`/channels/${groupId}/messages`)).body.data
      .pending_call_summaries.find((p) => p.call_id === callId);
    expect(await waiting()).toEqual(expect.objectContaining({ put_away_at: null }));
    expect((await as(callee).post(`/calls/${callId}/summary/later`).send({})).status).toBe(403);
    expect((await as(caller).post(`/calls/${callId}/summary/later`).send({})).status).toBe(200);
    expect(await waiting()).toEqual(expect.objectContaining({ put_away_at: expect.any(String) }));

    // The sweep restarts only work that never ran: nothing for this part.
    mockState.jobs = [];
    mockState.vendorCalls = [];
    const pipeline = require("../../src/modules/smartcomm/smartcomm.call.pipeline.service");
    const c = await mockState.pool.connect();
    try {
      await pipeline.sweepStalled(c, { tenantMeta, env: "live" });
    } finally {
      c.release();
    }
    expect(mockState.jobs.filter((j) => j.data.callId === callId)).toEqual([]);
    const part = (await q(
      "SELECT transcript_status, job_runs FROM comms_call_recording WHERE call_id = $1 AND side = 'caller' AND part_index = 2",
      [callId],
    )).rows[0];
    expect(part).toEqual({ transcript_status: "FAILED", job_runs: 1 });
  });

  it("the caller decides (G0): unticked, a part is refused and nothing is kept; turned on during the call, the transcript starts there", async () => {
    await autoSend(false);
    const dialled = await as(caller).post("/calls").send({ group_id: groupId, app: 1 });
    expect(dialled.status).toBe(201);
    const { call_id: callId, recording_enabled: ticked } = dialled.body.data;
    expect(ticked).toBe(true);
    const row = async () => (await q("SELECT * FROM comms_call WHERE call_id = $1", [callId])).rows[0];

    // An old page's "no recording" is refused, and the call goes on ringing.
    const old = await as(callee).post(`/calls/${callId}/accept`).send({ record: false });
    expect([old.status, old.body.code]).toEqual([409, "CALL_IS_RECORDED"]);
    expect((await row()).status).toBe("RINGING");

    // Both ways while it rings; the caller only.
    expect((await as(callee).post(`/calls/${callId}/record`).send({ on: false })).body.code).toBe("NOT_CALLER");
    for (const on of [false, true, false]) {
      expect((await as(caller).post(`/calls/${callId}/record`).send({ on })).status).toBe(200);
      expect((await row()).recording_on).toBe(on);
    }
    expect((await as(callee).post(`/calls/${callId}/accept`).send({ app: 1 })).body.data.recording_enabled).toBe(false);

    const refused = await upload(caller, callId, "caller", 1, recording(30));
    expect([refused.status, refused.body.code]).toEqual([409, "CALL_NOT_RECORDED"]);
    expect([...mockState.objects.keys()].filter((k) => k.includes(callId))).toEqual([]);
    expect((await q("SELECT 1 FROM comms_call_recording WHERE call_id = $1", [callId])).rows).toHaveLength(0);

    // Two minutes in, the caller turns it on. Then it stays on.
    await q("UPDATE comms_call SET connected_at = now() - interval '2 minutes' WHERE call_id = $1", [callId]);
    expect((await as(caller).post(`/calls/${callId}/record`).send({ on: true })).status).toBe(200);
    expect((await as(caller).post(`/calls/${callId}/record`).send({ on: false })).body.code).toBe("RECORDING_STAYS_ON");
    expect(await row()).toMatchObject({ recording_on: true, recording_on_by: caller, recording_on_at: expect.any(Date) });

    expect((await upload(caller, callId, "caller", 1, recording(31))).status).toBe(201);
    expect((await upload(callee, callId, "callee", 1, recording(32))).status).toBe(201);
    await runJobs();
    await as(caller).post(`/calls/${callId}/hangup`).send({});
    await as(caller).post(`/calls/${callId}/recording/complete`).send({ side: "caller", parts: 1 });
    await as(callee).post(`/calls/${callId}/recording/complete`).send({ side: "callee", parts: 1 });
    await runJobs();

    const { data } = (await as(caller).get(`/calls/${callId}/transcript`)).body;
    expect(data.state).toBe("CERTIFIED");
    expect(data.recording_started_s).toBeGreaterThanOrEqual(120);
    expect(data.recording_started_s).toBeLessThan(125);
    expect(data.text).toMatch(/^Recording started at 02:0\d\n/);
    // The two minutes before are not a hole in the recording: nobody recorded.
    expect(data.gaps).toEqual([]);
  });

  it("the times (G0): turned on at 04:12, then a hold, then a refresh and another device: every sentence stands where it was said", async () => {
    await autoSend(false);
    const callId = (await as(caller).post("/calls").send({ group_id: groupId, app: 1 })).body.data.call_id;
    const ask = async (who, what, body) => {
      const res = await as(who).post(`/calls/${callId}/${what}`).send(body);
      expect([what, res.status]).toEqual([what, 200]);
      return res.body.data;
    };
    await ask(caller, "record", { on: false });
    await ask(callee, "accept", { app: 1 });
    // The clock of this call: 252 seconds before the button is pressed.
    await q("UPDATE comms_call SET connected_at = now() - interval '252 seconds' WHERE call_id = $1", [callId]);
    await ask(caller, "record", { on: true });
    await q("UPDATE comms_call SET connected_at = recording_on_at - interval '252 seconds' WHERE call_id = $1", [callId]);

    /** A part, from and to in seconds of the call, with its sentences at theirs. */
    const part = async (who, side, index, [from, to], said) => {
      mockState.said[`${side}_${String(index).padStart(3, "0")}`] = said.map(([at, text]) => ({ start: at - from, end: at - from + 2, text }));
      const res = await upload(who, callId, side, index, recording(100 + index + (side === "caller" ? 0 : 20)), {
        started_ms: String(from * 1000), duration_ms: String((to - from) * 1000),
      });
      expect(res.status).toBe(201);
    };

    // To 05:00. Then the callee's phone rings and has the microphone for 30 s.
    await part(caller, "caller", 1, [252, 300], [[253, "First question."], [280, "Second question."]]);
    await part(callee, "callee", 1, [253, 300], [[262, "First answer."], [290, "Second answer."]]);
    expect(await ask(callee, "hold", {})).toMatchObject({ callee_away_since: expect.any(String) });
    expect(await ask(callee, "resume", {})).toMatchObject({ callee_away_since: null });
    await part(caller, "caller", 2, [330, 350], [[331, "Are you there?"]]);
    await part(callee, "callee", 2, [331, 352], [[336, "I am back."]]);

    // The caller's page is refreshed, and goes on with its own next number.
    const back = await ask(caller, "rejoin", { device: "caller-page-2", app: 1 });
    expect(back).toMatchObject({ recording_enabled: true, recording_available: true, last_part: 2 });
    // The callee takes the call up on another device: two numbers are left free.
    const moved = await ask(callee, "rejoin", { device: "callee-phone", app: 1 });
    expect(moved).toMatchObject({ recording_enabled: true, last_part: 2, next_part: 5 });
    expect(moved.recording_available).toBeFalsy();
    await part(caller, "caller", 3, [354, 380], [[356, "Friday, then?"], [370, "Good."]]);
    await part(callee, "callee", 5, [353, 380], [[362, "Friday morning."]]);

    await runJobs();
    await ask(caller, "hangup", {});
    await ask(caller, "recording/complete", { side: "caller", parts: 3 });
    await ask(callee, "recording/complete", { side: "callee", parts: 5 });
    await runJobs();

    const { data } = (await as(callee).get(`/calls/${callId}/transcript`)).body;
    expect(data).toMatchObject({ state: "CERTIFIED", recording_started_s: 252, timed: true, gaps: [] });
    expect(data.text.split("\n")[0]).toBe("Recording started at 04:12");
    const clock = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
    expect(data.turns.map((t) => `${clock(t.at_s)} ${t.side}: ${t.text}`)).toEqual([
      "04:13 caller: First question.",
      "04:22 callee: First answer.",
      "04:40 caller: Second question.",
      "04:50 callee: Second answer.",
      "05:31 caller: Are you there?",
      "05:36 callee: I am back.",
      "05:56 caller: Friday, then?",
      "06:02 callee: Friday morning.",
      "06:10 caller: Good.",
    ]);
    // The draft's reader is told the same, and of nothing missing.
    const { data: draft } = (await as(caller).get(`/calls/${callId}/summary`)).body;
    expect(draft.gaps || []).toEqual([]);
  });

  /* The words nobody said (30/12/2026). The stand-in answers with sentences where
     the recording is silent, as the real service does. */
  const itHears = mockHasFfmpeg ? it : it.skip;
  /** A call of a minute in which each side recorded one part: the sound, and what the service says is in it. */
  async function minuteOf(sides) {
    // The company's turns of the calls before this one are used up.
    require("../../src/config/redis").__fake._reset();
    await autoSend(true);
    const callId = await newCall();
    for (const [side, { said, answer = null, bytes = record({ seconds: 60, said }) }] of Object.entries(sides)) {
      if (answer) mockState.said[`${side}_001`] = answer.map(([start, end, text]) => ({ start, end, text }));
      const res = await upload(side === "caller" ? caller : callee, callId, side, 1, bytes, { started_ms: "0", duration_ms: "60000" });
      expect(res.status).toBe(201);
    }
    await runJobs();
    await as(caller).post(`/calls/${callId}/hangup`).send({});
    for (const [side, who] of [["caller", caller], ["callee", callee]]) {
      await as(who).post(`/calls/${callId}/recording/complete`).send({ side, parts: 1 });
    }
    await runJobs();
    const { data } = (await as(callee).get(`/calls/${callId}/transcript`)).body;
    return { callId, data, turns: (data.turns || []).map((t) => `${t.at_s} ${t.side}: ${t.text}`) };
  }

  itHears("a sentence in a long silence is left out, and a short 'Oui.' stays where it was said", async () => {
    const { callId, data, turns } = await minuteOf({
      caller: { said: [{ tone: 2, at: 3, for: 2 }], answer: [[3, 5, "Le camion est là ?"], [25, 27, "Thank you for watching!"], [45, 45.5, "you"]] },
      callee: { said: [{ tone: 5, at: 8, for: 0.25, gain: 0.1 }], answer: [[0, 2, "Thank you."], [8, 8.3, "Oui."], [52, 53, "you"]] },
    });
    expect(turns).toEqual(["3 caller: Le camion est là ?", "8 callee: Oui."]);
    expect(data).toMatchObject({ state: "CERTIFIED", certified: true, gaps: [] });
    // The words the summary is written from are the same ones.
    const { rows } = await q("SELECT side, text, segments FROM comms_call_transcript WHERE call_id = $1 ORDER BY side DESC", [callId]);
    expect(rows.map((r) => [r.side, r.text, r.segments.length])).toEqual([["caller", "Le camion est là ?", 1], ["callee", "Oui.", 1]]);
  });

  itHears("somebody who says nothing: no service is asked about them, and nothing is missing", async () => {
    const { data, turns } = await minuteOf({
      caller: { said: [{ tone: 2, at: 3, for: 2 }], answer: [[3, 5, "Is anybody there?"]] },
      callee: { said: [], answer: [[0, 29, "Thank you for watching!"]] },
    });
    expect(mockState.vendorCalls).toEqual(["groq"]);
    expect(turns).toEqual(["3 caller: Is anybody there?"]);
    expect(data).toMatchObject({ state: "CERTIFIED", gaps: [] });
    expect(data.recording.map((p) => [p.side, p.status])).toEqual(expect.arrayContaining([["callee", "OK"]]));
    expect(mockState.llmCalls).toBe(1);
  });

  itHears("nobody says a word: no service is asked, no summary is made up, and nothing is posted", async () => {
    const { callId, data } = await minuteOf({ caller: { said: [], answer: [[0, 2, "you"]] }, callee: { said: [], answer: [[0, 2, "you"]] } });
    expect(mockState.vendorCalls).toEqual([]);
    expect(mockState.llmCalls).toBe(0);
    expect(data).toMatchObject({ state: "CERTIFIED", parts: [], gaps: [] });
    const { summary } = (await as(caller).get(`/calls/${callId}/summary`)).body.data;
    expect(summary).toMatchObject({ draft_status: "PENDING_REVIEW", provenance: "transcript-only" });
    expect(summary.summary_text).toBe("No speech was transcribed for this call.");
  });

  itHears("a recording of which only the beginning opens keeps every sentence", async () => {
    const whole = record({ seconds: 60, said: [{ tone: 2, at: 3, for: 2 }, { tone: 4, at: 45, for: 2 }] });
    const { turns } = await minuteOf({
      caller: { bytes: whole.subarray(0, Math.round(whole.length / 2)), answer: [[3, 5, "First."], [45, 47, "Last."]] },
      callee: { said: [{ tone: 5, at: 8, for: 1 }], answer: [[8, 9, "Yes."]] },
    });
    expect(turns).toEqual(["3 caller: First.", "8 callee: Yes.", "45 caller: Last."]);
  });
});
