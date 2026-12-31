"use strict";
/**
 * A few colleagues with Praxis open, for the tests of group calls.
 *
 * A PERSON DOES THINGS BY REQUESTS, and by nothing else: `ann.post("/calls/…")`
 * goes from the address of the workspace to the answer through the real tenant
 * lookup, sign-in, rights, switches, validators, controllers and services, to
 * the real database under a login its row rules bind.
 *
 * TIME PASSES WITHOUT WAITING. `pass(90)` is ninety seconds later: every open
 * page has said every 20 seconds that it is there, every job that came due in
 * between has run in its order (the real handlers), and what the database and
 * Redis remember is ninety seconds older.
 *
 * What is written is really saved, and `close()` takes it out again.
 */
// First, as in src/server.js: a refusal thrown by a middleware is an answer.
require("../../../src/shared/http/async-safe");
const express = require("express");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { config } = require("../../../src/config/env");
const requestContext = require("../../../src/config/request-context");
const { state, redis, sfu } = require("./group-call-stand-ins");
const { ensureRole } = require("./company-wall");
const tones = require("../../helpers/spoken-tones");

const HANDLERS = {
  "comms-call-clock": () => require("../../../src/jobs/handlers/comms-call-clock"),
  "comms-call-ring-escalate": () => require("../../../src/jobs/handlers/comms-call-ring-escalate"),
  "call-transcribe-part": () => require("../../../src/jobs/handlers/call-transcribe-part"),
  "call-finalise": () => require("../../../src/jobs/handlers/call-finalise"),
  "call-summary-regenerate": () => require("../../../src/jobs/handlers/call-summary-regenerate"),
};
const APP = require("../../../src/modules/smartcomm/smartcomm.call.vocab").APP_LEVELS.groupCalls;
const BEAT_MS = 20_000;

/** The router a workspace has, without the rest of the product. */
function theApp() {
  const app = express();
  app.use(express.json());
  const { hostTenantResolver } = require("../../../src/middleware/host-tenent-resolver");
  const { tenantContext } = require("../../../src/middleware/tenant-context");
  app.use(hostTenantResolver, tenantContext, require("../../../src/modules/smartcomm/smartcomm.routes").router);
  app.use(require("../../../src/middleware/error-handler").errorHandler);
  return app;
}

async function open() {
  const { Client } = require("pg");
  const url = process.env.DATABASE_URL;
  const su = new Client({ connectionString: url });
  await su.connect();
  await ensureRole(su);
  const slug = (await su.query("SELECT current_database() AS db")).rows[0].db.replace(/^tenant_/, "");
  const host = `${slug}.${config.APP_BASE_DOMAIN}`;
  const app = theApp();
  const tag = Date.now().toString(36);
  const made = { users: [], chats: [], roles: [], staff: [], companies: [] };
  const one = async (sql, params) => (await su.query(sql, params)).rows[0];

  await redis.set("presence:serving", String(Date.now() - 3_600_000));
  const switched = (await su.query("SELECT feature_key, state FROM feature_state WHERE feature_key IN ('calls', 'group_calls', 'call_recording')")).rows;
  const flip = (key, on) => su.query("UPDATE feature_state SET state = $2 WHERE feature_key = $1", [key, on ? "on" : "off"]);
  await flip("calls", true);
  await flip("group_calls", true);
  await flip("call_recording", true);
  const settings = (await su.query("SELECT value FROM setting WHERE section = 'comms' AND key = 'call_recording'")).rows[0];
  const setRecords = (value) => su.query("UPDATE setting SET value = $1::jsonb WHERE section = 'comms' AND key = 'call_recording'", [JSON.stringify(value)]);
  /** Whether this company records its calls: it does not until a test says so.
   *  `more` are the other settings of it. */
  const records = (on = true, more = {}) => setRecords({ enabled: on, ...more });
  await records(false);

  async function role(code, rights) {
    const r = await one("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`${code}_${tag}`, code]);
    made.roles.push(r.role_id);
    for (const [moduleKey, can] of Object.entries(rights)) {
      await su.query("INSERT INTO permission (role_id, module_key, can_read, can_create) VALUES ($1, $2, $3, $4)", [r.role_id, moduleKey, can.includes("read"), can.includes("create")]);
    }
    return r.role_id;
  }
  const staff = await role("CALLS", { "MOD-64T": ["read", "create"], "MOD-64V": ["read", "create"] });

  /* ── People and their pages ─────────────────────────────────────────────── */

  const people = [];
  const pages = [];

  /** One request of one person. `ok` throws unless it was answered. */
  async function send(who, method, path, body, { key = null } = {}) {
    const token = key || who.token;
    let r = request(app)[method](path).set("Host", host).set("Authorization", `Bearer ${token}`);
    if (body !== undefined) r = r.send(body);
    const res = await r;
    return { status: res.status, data: res.body.data, code: res.body.error && res.body.error.code, error: res.body.error || null };
  }
  const ok = async (...args) => {
    const res = await send(...args);
    if (res.status >= 300) throw new Error(`${args[1]} ${args[2]}: ${res.status} ${res.code} ${res.error && res.error.message}`);
    return res.data;
  };

  async function person(name, { rights = staff, employee = null } = {}) {
    const u = await one(
      "INSERT INTO app_user (email, full_name, password_hash, employee_id, status) VALUES ($1, $2, 'x', $3, 'ACTIVE') RETURNING user_id",
      [`${name.toLowerCase()}.${tag}.${people.length}@example.test`, name, employee]);
    made.users.push(u.user_id);
    if (rights) await su.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [u.user_id, rights]);
    return known({ id: u.user_id, name });
  }
  /** Several, one after the other: they are made on one connection. */
  async function hire(...names) {
    const out = [];
    for (const n of names) out.push(await person(n));
    return out;
  }
  /** Somebody who is already in the database. */
  function known({ id, name }) {
    const who = { id, name, token: jwt.sign({ sub: id, typ: "access" }, config.JWT_ACCESS_SECRET, { expiresIn: "2h" }) };
    Object.assign(who, {
      get: (path) => send(who, "get", path),
      post: (path, body = {}) => send(who, "post", path, body),
      del: (path) => send(who, "delete", path),
      ok: { get: (p) => ok(who, "get", p), post: (p, b = {}) => ok(who, "post", p, b), del: (p) => ok(who, "delete", p) },
      /** Start a call from a conversation, on a page that is open and stays open. */
      start: async (from, ring = [], more = {}) => page(who, await ok(who, "post", "/calls/group", { app: APP, group_id: from, ring: ring.map((p) => p.id), ...more })),
      join: async (callId, more = {}) => page(who, await ok(who, "post", `/calls/${callId}/join`, { app: APP, ...more })),
    });
    people.push(who);
    return who;
  }

  /** A page on a group call: in the room, and saying so every 20 seconds. */
  async function page(who, entry, { enter = true } = {}) {
    for (const p of pages) if (p.who === who) p.beats = false;
    const p = {
      who, entry, callId: entry.call_id, stay: entry.stay, beats: false, nextBeat: 0,
      /** Into the room with the pass, and the first word from inside it. */
      async enter() {
        sfu().enter(entry.pass);
        p.beats = true;
        return p.alive();
      },
      async alive() {
        p.nextBeat = Date.now() + BEAT_MS;
        return ok(who, "post", `/calls/${p.callId}/alive`, { app: APP, stay: p.stay });
      },
      async leave(more = {}) {
        p.dies();
        return ok(who, "post", `/calls/${p.callId}/leave`, { stay: p.stay, ...more });
      },
      /** The browser is gone: out of the room, and nothing said. */
      dies() { p.beats = false; sfu().gone(p.callId, who.id); },
      side: `p${entry.seat}`,
      /**
       * Piece `n` of what this page recorded, `at` seconds into the call and
       * `seconds` long, sent as its recorder sends it. `said`: `[[tone, when, how
       * long, how loud], ...]`, in seconds of the piece.
       */
      async part(n, { at = 0, seconds = 10, said = [], as = null, more = {} } = {}) {
        const audio = tones.record({ seconds, said: said.map(([tone, when, length = 1.5, gain = 1]) => ({ tone, at: when, for: length, gain })) });
        const fields = {
          side: p.side, part_index: (p.stay - 1) * 100 + n, part_count: n, duration_ms: seconds * 1000, started_ms: Math.round(at * 1000), ...more,
        };
        let r = request(app).post(as ? "/held-call/recording" : `/calls/${p.callId}/recording`).set("Host", host).set("Authorization", `Bearer ${as || who.token}`);
        for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
        const res = await r.attach("file", audio, { filename: "part.webm", contentType: "audio/webm" });
        return { status: res.status, data: res.body.data, code: res.body.error && res.body.error.code };
      },
      /** The recorder has stopped, and says how many pieces it made. */
      declare: (parts) => send(who, "post", `/calls/${p.callId}/recording/complete`, { side: p.side, stay: p.stay, parts }),
    };
    pages.push(p);
    if (enter) await p.enter();
    return p;
  }

  /** A one-to-one call, answered: its id, with both pages saying they are there. */
  async function talking(a, b, { apps = [APP, APP] } = {}) {
    const call = await ok(a, "post", "/calls", { group_id: await direct(a, b), app: apps[0] });
    await ok(b, "post", `/calls/${call.call_id}/accept`, { app: apps[1] });
    for (const [i, who] of [a, b].entries()) {
      const p = {
        who, callId: call.call_id, beats: true, nextBeat: 0,
        alive: async () => { p.nextBeat = Date.now() + BEAT_MS; return send(who, "post", `/calls/${call.call_id}/alive`, { app: apps[i] }); },
        dies: () => { p.beats = false; },
      };
      pages.push(p);
      await p.alive();
    }
    return call.call_id;
  }

  /* ── Conversations ──────────────────────────────────────────────────────── */

  async function chat(name, members, kind = "DEPARTMENT") {
    const g = await one("INSERT INTO comms_group (name, kind) VALUES ($1, $2) RETURNING group_id", [name, kind]);
    made.chats.push(g.group_id);
    for (const m of members) await su.query("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [g.group_id, m.id]);
    return g.group_id;
  }
  const direct = (a, b) => chat("direct", [a, b], "DIRECT");

  /* ── Time ───────────────────────────────────────────────────────────────── */

  const CLOCKS = {
    comms_call: ["started_at", "connected_at", "ended_at", "caller_away_since", "callee_away_since", "ring_push_sent_at", "ring_ack_at", "recording_on_at", "finalised_at", "transcription_updated_at"],
    comms_call_participant: ["state_at", "invited_at", "joined_at", "removed_at"],
    comms_call_stay: ["created_at", "in_room_at", "left_at", "first_in_room_at"],
    comms_call_recording: ["created_at", "transcribe_started_at", "transcribed_at"],
  };
  const STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
  const older = (v, ms) => {
    if (typeof v === "string" && STAMP.test(v)) return new Date(Date.parse(v) - ms).toISOString();
    if (typeof v === "number" && v > 1e12) return v - ms;
    return v;
  };
  /** Everything that is remembered is `ms` older. */
  async function age(ms) {
    if (ms <= 0) return;
    const calls = (await su.query("SELECT call_id FROM comms_call WHERE group_id = ANY($1::uuid[])", [made.chats])).rows.map((r) => r.call_id);
    for (const [table, columns] of Object.entries(CLOCKS)) {
      const set = columns.map((c) => `${c} = ${c} - make_interval(secs => $2)`).join(", ");
      await su.query(`UPDATE ${table} SET ${set} WHERE call_id = ANY($1::uuid[])`, [calls, ms / 1000]);
    }
    const kept = redis._dump();
    for (const [k, v] of kept.strings) if (/^1\d{12}$/.test(v) && k !== "presence:serving") kept.strings.set(k, String(Number(v) - ms));
    for (const set of kept.zsets.values()) for (const [k, v] of set) if (v > 1e12) set.set(k, v - ms);
    for (const [k, v] of kept.expiry) kept.expiry.set(k, v - ms);
    await redis.set("presence:serving", String(Number(await redis.get("presence:serving")) - ms));
    for (const j of state.jobs.filter((x) => !x.done)) {
      j.data = Object.fromEntries(Object.entries(j.data).map(([k, v]) => [k, older(v, ms)]));
    }
    for (const j of state.jobs) j.due -= ms;
    for (const p of pages) p.nextBeat -= ms;
  }

  /** As the job runner does it (src/jobs/workers.js): for its tenant, as the system. */
  async function run(job) {
    job.done = true;
    const handler = HANDLERS[job.queue];
    if (!handler) return null;
    const { tenantMeta, env = "live" } = job.data;
    const asked = {
      name: job.name, data: job.data, id: job.id,
      updateData: async (data) => { job.data = data; },
      moveToDelayed: async (due) => { job.due = due; job.done = false; },
    };
    try {
      return await requestContext.run({ tenant: tenantMeta && tenantMeta.slug, env, viewer: "system" }, () => handler()(asked, "token"));
    } catch (err) {
      if (err.name === "DelayedError") return null;
      throw err;
    }
  }

  /** Whatever is due now: rings that go out, rooms that close, a second look. */
  async function settle() {
    for (;;) {
      const due = state.jobs.filter((j) => !j.done && j.due <= Date.now() + 5).sort((a, b) => a.due - b.due)[0];
      if (!due) return;
      await run(due);
    }
  }

  /** `seconds` later. What the work itself takes is part of them: on a busy
   *  machine half an hour of beats is half a minute of real time, and a call must
   *  not be older at the end of it than the test says. */
  async function pass(seconds) {
    let until = Date.now() + seconds * 1000;
    for (;;) {
      const jobs = state.jobs.filter((j) => !j.done).map((j) => ({ due: j.due, go: () => run(j) }));
      const beats = pages.filter((p) => p.beats).map((p) => ({ due: p.nextBeat, go: () => p.alive() }));
      const next = [...jobs, ...beats].sort((a, b) => a.due - b.due)[0];
      const wait = next ? Math.max(0, next.due - Date.now()) : Infinity;
      const left = Math.max(0, until - Date.now());
      if (wait > left) { await age(left); return; }
      await age(wait);
      until -= wait;
      await next.go();
    }
  }

  /* ── What can be looked at ──────────────────────────────────────────────── */

  const row = (callId) => one("SELECT * FROM comms_call WHERE call_id = $1", [callId]);
  const nameOf = (id) => (people.find((p) => p.id === id) || {}).name;
  /** `{ Ann: "JOINED", Bob: "RINGING" }`. */
  const states = async (callId) => Object.fromEntries((await su.query(
    "SELECT user_id, state FROM comms_call_participant WHERE call_id = $1 ORDER BY seat", [callId])).rows.map((r) => [nameOf(r.user_id), r.state]));
  /** Who was sent this, and what the last of them read. */
  const told = (event, where = () => true) => [...new Set(state.events.filter((e) => e.event === event && where(e.payload)).map((e) => nameOf(e.userId)))].sort();
  const lastTo = (who, event) => state.events.filter((e) => e.userId === who.id && e.event === event).map((e) => e.payload).pop() || null;
  const forget = () => { state.events.length = 0; state.pushes.length = 0; };

  /** Every call of the last test is over, and every page closed. */
  async function clean() {
    for (const p of pages.splice(0)) p.beats = false;
    await su.query("DELETE FROM comms_call WHERE group_id = ANY($1::uuid[])", [made.chats]);
    await su.query("DELETE FROM comms_message WHERE group_id = ANY($1::uuid[])", [made.chats]);
    await su.query("DELETE FROM notification WHERE user_id = ANY($1::uuid[])", [made.users]);
    state.jobs.length = 0;
    state.objects.clear();
    state.heard.length = 0;
    state.asked.length = 0;
    state.down.clear();
    state.full.clear();
    Object.assign(state, { meanwhile: async () => {}, refuses: () => false, unopened: () => false });
    forget();
    sfu().reset();
    redis._reset();
    await redis.set("presence:serving", String(Date.now() - 3_600_000));
  }

  async function close() {
    await clean();
    for (const f of switched) await flip(f.feature_key, f.state === "on");
    if (settings) await setRecords(settings.value);
    // The audit names these people and nobody may delete from it: without the
    // constraints, as the test of the company wall's switch does.
    await su.query("SET session_replication_role = replica");
    for (const [table, column, ids] of [
      ["notification", "user_id", made.users], ["comms_member", "group_id", made.chats], ["comms_group", "group_id", made.chats],
      ["user_role", "user_id", made.users], ["permission", "role_id", made.roles], ["role", "role_id", made.roles],
    ]) await su.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    for (const schema of ["live", "sandbox"]) {
      await su.query(`DELETE FROM ${schema}.app_user WHERE user_id = ANY($1::uuid[])`, [made.users]);
      await su.query(`DELETE FROM ${schema}.employee WHERE employee_id = ANY($1::uuid[])`, [made.staff]);
    }
    await su.query("DELETE FROM corporate_entity WHERE entity_id = ANY($1::uuid[])", [made.companies]);
    await su.end();
    await require("../../../src/services/tenant/registry.service").closeAll();
    await require("../../../src/services/platform/db").close();
  }

  return {
    su, slug, one, records, person, hire, known, role, chat, direct, page, talking, send, ok, pass, settle, run, row, states, told, lastTo, forget, clean, close, flip, nameOf,
    people, pages, sfu: sfu(), state, redis, made,
  };
}

module.exports = { open, APP };
