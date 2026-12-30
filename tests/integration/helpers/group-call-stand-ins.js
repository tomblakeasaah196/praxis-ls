"use strict";
/**
 * What the tests of group calls put in place of the outside: Redis, the queue,
 * the live connections, the phones' notifications and the call server.
 *
 * Each `jest.mock` names one of these, and the test reads what went through it
 * on `state`. Nothing of the app is loaded here, or a mock would load what it
 * stands for.
 */
const { createFakeRedis } = require("../../helpers/fake-redis");

const state = {
  jobs: [],
  events: [],
  pushes: [],
};
const redis = createFakeRedis();

/**
 * One job per id, as BullMQ has it, and each at the moment it is due. The id of
 * a clock ends with the second it is for. The tests move the rows and not the
 * computer's clock, so two such ids are one when the two jobs are due at once.
 */
const SECOND = /-\d{10}$/;
const sameJob = (j, id, due) => (SECOND.test(id)
  ? j.id.replace(SECOND, "") === id.replace(SECOND, "") && Math.abs(j.due - due) < 1000
  : j.id === id);
async function enqueue(queue, name, data, opts = {}) {
  const due = Date.now() + (opts.delay || 0);
  if (opts.jobId && state.jobs.some((j) => sameJob(j, opts.jobId, due))) return null;
  const job = { id: opts.jobId || `job-${state.jobs.length}`, queue, name, data, due, done: false };
  state.jobs.push(job);
  return job;
}

const say = (slug, userId, event, payload) => { state.events.push({ slug, userId, event, payload }); };

/**
 * The call server: rooms, who is in them, what each may send, and the passes
 * that open them. It refuses what LiveKit refuses (a cancelled pass, a room that
 * is not there or full), and `up = false` is a server that does not answer.
 */
function callServer() {
  const actual = jest.requireActual("../../../src/modules/smartcomm/smartcomm.room.service");
  const { TrackSource } = actual;
  let count = 0;
  const s = {
    up: true, open: new Map(), cancelled: new Map(), asked: [],
    reset() { s.up = true; s.open.clear(); s.cancelled.clear(); s.asked.length = 0; },
    /** A browser comes in with its pass, and its microphone if it may. */
    enter(pass) {
      const p = JSON.parse(Buffer.from(pass, "base64").toString());
      if (!s.up) throw new Error("the call server does not answer");
      const room = s.open.get(p.callId);
      if (!room) throw new Error("no such room");
      if ((s.cancelled.get(`${p.callId}:${p.userId}`) || 0) >= p.n) throw new Error("this pass was cancelled");
      if (!room.people.has(p.userId) && room.people.size >= room.max) throw new Error("the room is full");
      const may = p.rights.canPublish ? p.rights.canPublishSources : [];
      room.people.set(p.userId, { may, mic: may.includes(TrackSource.MICROPHONE) ? "open" : null, picture: false, by: p.n });
      return p;
    },
    /** Their page sends a picture. False: the call server does not take it. */
    show(callId, userId) {
      const p = s.open.has(callId) && s.open.get(callId).people.get(userId);
      if (!p || !p.may.includes(TrackSource.SCREEN_SHARE)) return false;
      p.picture = true;
      return true;
    },
    /** Whose picture is in the room. */
    pictures(callId) { const r = s.open.get(callId); return r ? [...r.people].filter(([, p]) => p.picture).map(([id]) => id) : []; },
    gone(callId, userId) { const r = s.open.get(callId); if (r) r.people.delete(userId); },
    inside(callId) { const r = s.open.get(callId); return r ? [...r.people.keys()] : null; },
    mic(callId, userId) { const r = s.open.get(callId); return r && r.people.has(userId) ? r.people.get(userId).mic : null; },
  };
  const ask = (what, more = {}) => { s.asked.push({ what, ...more }); if (!s.up) throw actual.unavailable(); };
  s.service = {
    ...actual,
    configured: () => true,
    healthy: async () => s.up,
    answering: async () => s.up,
    publicUrl: () => null,
    passFor: async ({ callId, userId, rights }) => {
      count += 1;
      return Buffer.from(JSON.stringify({ n: count, callId, userId, rights })).toString("base64");
    },
    makeRoom: async ({ callId, maxPeople }) => {
      ask("makeRoom", { callId });
      if (!s.open.has(callId)) s.open.set(callId, { people: new Map(), since: new Date(), max: maxPeople });
    },
    rooms: async (ids) => {
      ask("rooms");
      return [...s.open].filter(([id]) => !ids || ids.includes(id)).map(([callId, r]) => ({ callId, people: r.people.size, since: r.since }));
    },
    people: async (callId) => {
      ask("people", { callId });
      const room = s.open.get(callId);
      return room ? [...room.people].map(([userId, p]) => ({
        userId, since: new Date(), tracks: p.picture ? [{ sid: "TR_1", source: TrackSource.SCREEN_SHARE, muted: false }] : [], may: p.may,
      })) : null;
    },
    setRights: async ({ callId, userId, rights }) => {
      ask("setRights", { callId, userId });
      const p = s.open.has(callId) && s.open.get(callId).people.get(userId);
      if (!p) return false;
      p.may = rights.canPublish ? rights.canPublishSources : [];
      if (!p.may.includes(TrackSource.MICROPHONE)) p.mic = null;
      if (!p.may.includes(TrackSource.SCREEN_SHARE)) p.picture = false;
      return true;
    },
    mute: async ({ callId, userId }) => {
      ask("mute", { callId, userId });
      const p = s.open.has(callId) && s.open.get(callId).people.get(userId);
      if (!p) return false;
      if (p.mic) p.mic = "muted";
      return true;
    },
    remove: async ({ callId, userId }) => {
      ask("remove", { callId, userId });
      s.cancelled.set(`${callId}:${userId}`, count);
      const r = s.open.get(callId);
      return !!r && r.people.delete(userId);
    },
    closeRoom: async (callId) => { ask("closeRoom", { callId }); return s.open.delete(callId); },
  };
  return s;
}
let sfu = null;
const theCallServer = () => { sfu = sfu || callServer(); return sfu; };

module.exports = {
  state, redis,
  sfu: theCallServer,
  mocks: {
    redis: () => ({ getClient: () => redis }),
    queue: () => ({ enqueue }),
    realtime: () => ({ publish: () => {}, publishToUser: say, publishToCommsUser: say }),
    push: () => ({
      ...jest.requireActual("../../../src/shared/push/push.service"),
      sendToUser: async (_client, push) => { state.pushes.push(push); return { sent: 1 }; },
    }),
    room: () => theCallServer().service,
    /** The database login a tenant has on LIVE, which row rules bind. */
    login: () => ({
      ...jest.requireActual("../../../src/services/tenant/db-credential.service"),
      resolveCredential: async () => {
        const { ROLE, PASSWORD } = require("./company-wall");
        return { user: ROLE, password: PASSWORD, source: "vault" };
      },
    }),
    /** A test lives through half an hour in a second: limits are tested apart. */
    limits: () => ({
      ...jest.requireActual("../../../src/shared/http/rate-limit"),
      makeLimiter: () => (_req, _res, next) => next(),
    }),
  },
};
