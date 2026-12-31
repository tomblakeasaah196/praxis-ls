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
const tones = require("../../helpers/spoken-tones");

const state = {
  jobs: [],
  events: [],
  pushes: [],
  /** The recordings that are stored, by key. */
  objects: new Map(),
  /** What each speech service was given: `{ by, seconds, said }`. */
  heard: [],
  /** What each tone says (helpers/spoken-tones.js), and in which language. */
  words: [],
  french: () => false,
  /** The services that are down: "groq", "gemini", "writer". */
  down: new Set(),
  /** The services whose hour is full, and for how many seconds: `["groq", 90]`. */
  full: new Map(),
  /** What happens in the world while one of them ("groq", "gemini", "writer") is at work. */
  meanwhile: async () => {},
  /** What one of them cannot do, given the sentences in it. */
  refuses: () => false,
  /** The recordings this server cannot open itself. */
  unopened: () => false,
  /** What the model was asked, and what it answers. */
  asked: [],
  answer: () => ({ summary: "A short call.", key_points: [], follow_ups: [] }),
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
  // A job that is taken away once it has run leaves its id free.
  if (opts.jobId && state.jobs.some((j) => sameJob(j, opts.jobId, due) && !(j.done && opts.removeOnComplete === true))) return null;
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
/** A service that is down answers 503, one that is full 429 and until when. */
function answersAt(by) {
  if (state.down.has(by)) throw Object.assign(new Error(`${by}: 503`), { status: 503 });
  if (state.full.has(by)) throw Object.assign(new Error(`${by}: 429 rate limit`), { status: 429, headers: { "retry-after": String(state.full.get(by)) } });
}
async function onItsWay(by, sentences) {
  await state.meanwhile(by, sentences);
  if (state.refuses(by, sentences)) throw Object.assign(new Error(`${by}: 500`), { status: 500 });
}
const languageOf = (said) => (said.segments.some((x) => state.french(x.text)) ? "french" : "english");

/** Each word with its time, as the first service gives them when asked. */
const wordsOf = (segments) => segments.flatMap(({ start, end, text }) => {
  const words = text.split(" ");
  const each = (end - start) / words.length;
  return words.map((word, i) => ({ word, start: start + i * each, end: start + (i + 1) * each }));
});

/** A speech service hears what is in the sound it is given, and nothing else. */
function speech(by) {
  return async ({ audio, wordTimes = false }) => {
    answersAt(by);
    const said = tones.hear(audio, state.words);
    await onItsWay(by, said.segments.map((x) => x.text));
    state.heard.push({ by, seconds: said.audio_seconds, said: said.segments.map((x) => x.text) });
    return {
      text: said.text, provider: by, model: by, audio_seconds: said.audio_seconds, usage: {}, detected_language: languageOf(said),
      // Only the first of the two says when each sentence was said.
      ...(by === "groq" ? { segments: said.segments, ...(wordTimes ? { words: wordsOf(said.segments) } : {}) } : {}),
    };
  };
}

/** The second service, asked for several clips at once: words, and no times. */
async function clipByClip({ clips }) {
  answersAt("gemini");
  const heard = clips.map((c) => tones.hear(c, state.words));
  await onItsWay("gemini", heard.flatMap((h) => h.segments.map((x) => x.text)));
  const seconds = Math.round(heard.reduce((n, h) => n + h.audio_seconds, 0) * 100) / 100;
  state.heard.push({ by: "gemini", seconds, clips: clips.length, said: heard.flatMap((h) => h.segments.map((x) => x.text)) });
  return { clips: heard.map((h) => ({ text: h.text, detected_language: languageOf(h) })), provider: "gemini", model: "gemini", audio_seconds: seconds, usage: {} };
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
    storage: () => ({
      put: async (buffer, { key }) => { state.objects.set(key, Buffer.from(buffer)); },
      get: async (key) => {
        if (!state.objects.has(key)) throw new Error(`no object ${key}`);
        return state.objects.get(key);
      },
      delete: async (key) => { state.objects.delete(key); },
    }),
    groq: () => ({ transcribe: speech("groq") }),
    gemini: () => ({ transcribe: speech("gemini"), transcribeClips: clipByClip }),
    writer: () => ({
      chat: async ({ messages }) => {
        const said = messages.map((m) => m.content).join("\n");
        state.asked.push(said);
        await state.meanwhile("writer", said);
        return state.down.has("writer") ? { provider: null, text: "" } : { provider: "gemini", model: "m", usage: {}, text: JSON.stringify(state.answer(said)) };
      },
    }),
    vendors: () => ({ getConfig: async () => null }),
    sound: () => {
      const actual = jest.requireActual("../../../src/services/ai/speech-audio.service");
      return { ...actual, samplesOf: async (audio, o) => { if (state.unopened(audio)) throw new Error("ffmpeg exited SIGKILL"); return actual.samplesOf(audio, o); } };
    },
    alerts: () => ({ raise: async () => {} }),
    /** What the company's own plan allows is tested apart. */
    allowance: () => ({
      ...jest.requireActual("../../../src/modules/ai/governance/governance.service"),
      canUseFeature: async () => ({ allowed: true }),
      recordUsage: async () => {},
      audioBudget: async () => ({ allowed: true }),
    }),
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
