/**
 * Real-time layer (Smart Comms, MOD-64 / PRD §11.5).
 *
 * A socket.io server attached to the HTTP server. It authenticates every socket
 * the same way the HTTP stack does — verify the JWT access token, resolve the
 * tenant from the handshake Host (registry), and confirm the user is active in
 * that tenant's identity schema — then lets a client subscribe to the channels
 * it belongs to. Membership is re-checked on the server for every join, so a
 * socket can never listen to a channel the user isn't a member of.
 *
 * Rooms are namespaced per tenant, environment and channel:
 * `t:<slug>:<env>:c:<groupId>`, so there is no cross-tenant bleed even if two
 * tenants ever shared a channel UUID. Since 08/12/2026 the env of a channel
 * room is always `live`: Chat and Calls are real in both modes, and a socket
 * opened in TEST joins the live room after a live membership check (calls
 * audit N1's sandbox channel no longer exists to bleed).
 *
 * Services publish through `publish(tenantSlug, env, groupId, event, payload)` after
 * a committed DB write (see smartcomm.service). Delivery is best-effort: if the
 * socket server isn't up (tests, workers) publish is a no-op.
 *
 * Handshake (client → server), all under `socket.handshake.auth`:
 *   { token: "<access jwt>", host?: "<tenant host>", env?: "live"|"sandbox" }
 * `host` is optional; the Origin/Host header is used when omitted.
 */
"use strict";

const jwt = require("jsonwebtoken");
const { config } = require("../config/env");
const { logger } = require("../config/logger");
const appBuild = require("../shared/http/app-build");
// Long enough for the other replicas' sockets to have reconnected after a
// rolling restart, short enough to stay inside the owner's 5 to 10 seconds.
const ANNOUNCE_DELAY_MS = 3000;
const registry = require("../services/tenant/registry.service");
const identityCache = require("../shared/cache/identity-cache");
const { envFor } = require("../middleware/tenant-context");

let io = null;

const room = (slug, env, groupId) => `t:${slug}:${env}:c:${groupId}`;
const mailRoom = (slug, env) => `t:${slug}:${env}:mail`;
/**
 * One room per USER and ENVIRONMENT, for what is addressed to a person
 * (notifications, calls). Derived from the socket's authenticated user id and
 * env, never from anything the client sends. The env is in the name because a
 * user's live and sandbox (training) tabs are different audiences: without it
 * a sandbox call rang live devices (calls audit A9).
 */
const ENVS = new Set(["live", "sandbox"]);
const userRoom = (slug, env, uid) => `t:${slug}:${env}:u:${uid}`;
/**
 * One room per USER for Smart Comms, with NO environment in its name: calls,
 * call signalling, presence and chat notifications. Chat and Calls are live in
 * both modes (owner decision 08/12/2026, smartcomm.env.js), so a socket opened
 * in TEST must hear a colleague's call exactly as a LIVE one does. The env-named
 * `userRoom` above stays for what IS per environment: business notifications.
 */
const commsUserRoom = (slug, uid) => `t:${slug}:comms:u:${uid}`;
/**
 * The room of ONE person on ONE call, for a page that holds the call's key and
 * nothing else: Praxis was locked during the call, which ended the session
 * (smartcomm.call.key.js). It hears what is said about that call and no other
 * thing. A signed-in page is never in it: it has its comms room.
 */
const callKeyRoom = (slug, callId, userId) => `t:${slug}:call:${callId}:u:${userId}`;
/** What a page holding only the key hears. */
const CALL_KEY_EVENTS = new Set([
  "call:offer", "call:answer", "call:ice", "call:ready", "call:rejoin", "call:mute",
  "call:accepted", "call:ended", "call:declined", "call:cancelled", "call:no_answer",
  "call:hold", "call:view", "call:moved", "call:recording",
  "call:group_state", "call:group_notice", "call:group_ended",
]);
/** Of a group call it hears who is there by number: a locked screen shows no
 *  name and no face, so none is sent to it. */
const FOR_A_LOCKED_PAGE = {
  "call:group_state": (p) => require("../modules/smartcomm/smartcomm.group-call.rules").nameless(p),
  "call:group_notice": ({ call_id: callId, what, at }) => ({ call_id: callId, what, at }),
};

/** Chat and Calls live here, whatever the socket's own env (see above). */
const COMMS_ENV = "live";

/** The rooms every authenticated socket joins on connect. */
function joinPersonalRooms(socket) {
  const { tenantSlug, env, userId, onlyCall } = socket.data;
  if (onlyCall) {
    socket.join(callKeyRoom(tenantSlug, onlyCall, userId));
    return;
  }
  if (!ENVS.has(env)) return;
  socket.join(mailRoom(tenantSlug, env));
  // Mail is live-only (mail.controller.js) and its bus publishes to the live
  // mail room, so a TEST socket joins that one too, or new mail would not
  // arrive while somebody is in TEST.
  if (env !== "live") socket.join(mailRoom(tenantSlug, "live"));
  if (userId) {
    socket.join(userRoom(tenantSlug, env, userId));
    socket.join(commsUserRoom(tenantSlug, userId));
  }
}

/** Same origin policy as the HTTP CORS: base domain + its subdomains, explicit
 *  extras, and localhost in development. */
function corsOrigin(origin, cb) {
  if (!origin) return cb(null, true);
  const base = config.APP_BASE_DOMAIN.toLowerCase();
  const extra = new Set(config.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean));
  let host;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return cb(new Error("Bad origin"), false);
  }
  const onBase = host === base || host.endsWith("." + base);
  const devLocal = config.NODE_ENV !== "production" && (host === "localhost" || host === "127.0.0.1");
  if (onBase || devLocal || extra.has(origin)) return cb(null, true);
  return cb(new Error("Not allowed by CORS"), false);
}

async function authenticate(socket, next) {
  try {
    const auth = socket.handshake.auth || {};
    const token = auth.token || (socket.handshake.headers.authorization || "").replace(/^Bearer /, "");
    if (!token) return next(new Error("AUTH_REQUIRED"));

    let payload;
    try {
      payload = jwt.verify(token, config.JWT_ACCESS_SECRET);
    } catch {
      return next(new Error("INVALID_TOKEN"));
    }
    // The key to one call, from a page that Praxis locked (point 14h).
    const callKey = payload.typ === "call" ? require("../modules/smartcomm/smartcomm.call.key").read(token) : null;
    if (payload.typ && payload.typ !== "access" && !callKey) return next(new Error("INVALID_TOKEN"));

    // SEC-M4. The HANDSHAKE HEADER, never `auth.host`.
    //
    // This read `auth.host || headers.host`, so a client CHOSE which tenant its
    // token was resolved against — the one input in the handshake that must not
    // be client-supplied. It failed closed today only because a user id from
    // tenant A does not exist in tenant B's `app_user`, i.e. the isolation was
    // resting on UUID non-collision rather than on a check. That stops being
    // true the moment any tenant database is restored, cloned or seeded from
    // another — a staging refresh or a support copy — and it would fail OPEN
    // then, silently, with a valid token reading another tenant's live stream.
    //
    // The HTTP path resolves the tenant from Host alone; production now matches
    // it, which is the actual fix: one rule for which request belongs to whom.
    //
    // NOT removed outright, because `auth.host` is a documented DEVELOPMENT
    // affordance — comms-socket.ts says "in dev, pass host/url overrides", and
    // it exists because the Vite dev server proxies the socket, so the Host
    // header is the dev server's and not the tenant subdomain's. Deleting it
    // would have closed the hole and broken every developer's local socket.
    // Gated on NODE_ENV instead, exactly as the origin check above already
    // gates `devLocal` — same rule, same place, one thing to reason about.
    const devHostOverride = config.NODE_ENV !== "production" ? auth.host : null;
    const host = String(devHostOverride || socket.handshake.headers.host || "")
      .toLowerCase()
      .split(":")[0];
    const tenant = await registry.resolveByHost(host);
    if (!tenant || tenant.status !== "LIVE") return next(new Error("TENANT_UNAVAILABLE"));

    // Identity is env-independent — resolve the user against the live schema.
    const user = await registry.withTenantConnection(tenant, "live", (c) => identityCache.getAuthUser(c, payload.sub), { viewer: payload.sub });
    if (!user || user.status !== "ACTIVE") return next(new Error("USER_INACTIVE"));

    if (callKey) {
      if (callKey.slug !== tenant.slug) return next(new Error("INVALID_TOKEN"));
      const callRepo = require("../modules/smartcomm/smartcomm.call.repo");
      const groupRepo = require("../modules/smartcomm/smartcomm.group-call.repo");
      const mine = { callId: callKey.call, userId: user.user_id };
      const live = await registry.withTenantConnection(tenant, COMMS_ENV, async (c) =>
        (await callRepo.liveCounterpart(c, mine)) || groupRepo.onLiveGroup(c, mine), { viewer: user.user_id });
      if (!live) return next(new Error("CALL_OVER"));
      socket.data = { tenant, tenantSlug: tenant.slug, env: COMMS_ENV, userId: user.user_id, onlyCall: callKey.call };
      return next();
    }

    // The same rule as HTTP (middleware/tenant-context envFor), so a socket and
    // the page that opened it can never disagree about where they are.
    const env = envFor(tenant, auth.env);
    socket.data = { tenant, tenantSlug: tenant.slug, env, userId: user.user_id };
    return next();
  } catch {
    return next(new Error("AUTH_FAILED"));
  }
}

function initSocket(httpServer) {
  let Server;
  try {
     
    ({ Server } = require("socket.io"));
  } catch {
    logger.warn("socket.io not installed — real-time disabled");
    return null;
  }
  // Every client event is small: chat goes over HTTP, and the largest socket
  // payload is a call's SDP (≤ 64 KB). socket.io's 1 MB default let one
  // socket push megabytes per event (calls audit C5).
  io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
    maxHttpBufferSize: SIGNAL_LIMITS.bufferBytes,
  });

  /**
   * PERF S12. Attach the Redis adapter so `publish()` reaches every replica.
   *
   * `config/redis.js` documents "Pub/Sub coordination across Socket.io workers
   * (redis adapter)" and creates the publisher/subscriber pair for it. No
   * adapter was ever attached. Only mail-bus.js used the publisher.
   *
   * Without it `io.to(room).emit(...)` reaches only sockets connected to THIS
   * Node process. That is invisible on a single replica and becomes a silent
   * correctness failure the moment there are two: a Smart Comms message is
   * delivered to the subset of recipients who happen to be on the sending
   * process, with no error anywhere.
   *
   * Which matters now specifically because the PERF S1 fix makes running more
   * replicas the answer to the tenant ceiling — so the change that relieves one
   * problem would have quietly created this one.
   *
   * DEDICATED pub/sub connections, not the shared client: a connection in
   * subscriber mode can issue nothing but (P)SUBSCRIBE/UNSUBSCRIBE, so handing
   * the adapter a shared socket would break every other user of it. Same reason
   * as S11, different symptom.
   *
   * Degrades rather than fails: if the adapter package is absent, realtime
   * keeps working per-process and says so loudly, because a warning beats a
   * chat feature that will not start.
   */
  try {
     
    const { createAdapter } = require("@socket.io/redis-adapter");
     
    const { createConnection } = require("../config/redis");
    const pub = createConnection("socketio:pub");
    const sub = createConnection("socketio:sub");
    io.adapter(createAdapter(pub, sub));
    logger.info("socket.io redis adapter attached — realtime is cross-process");
  } catch (err) {
    logger.warn(
      { err },
      "socket.io redis adapter NOT attached — realtime events reach only this process; " +
        "install @socket.io/redis-adapter before running more than one API replica (PERF S12)",
    );
  }

  io.use(authenticate);

  // APP-01: and once, a few seconds after this process starts, to EVERY
  // connected app, through the redis adapter, so an app still held by another
  // process hears of the release too. Unref'd: it must never hold a shutdown.
  const announced = appBuild.currentBuild();
  if (announced) {
    const t = setTimeout(() => {
      try {
        if (io) io.emit("app:build", { build: announced });
      } catch (err) {
        logger.warn({ err }, "could not announce the app build");
      }
    }, ANNOUNCE_DELAY_MS);
    if (typeof t.unref === "function") t.unref();
  }

  io.on("connection", (socket) => {
    const { tenantSlug, userId, tenant, onlyCall } = socket.data;

    if (onlyCall) {
      // The key opens this call's signals and nothing else: no chat, no
      // presence, no mail, no rings.
      joinPersonalRooms(socket);
      attachCallSignals(socket);
      return;
    }

    // APP-01: which build this server serves. An app that was on the process a
    // deploy stopped connects again within a second or two, because that
    // process closes its connections rather than telling them to go
    // (shared/http/drain.js, step 2), so this is how an open app learns of a
    // release without waiting for its five-minute poll. The
    // app compares it with its own and, when they differ, asks its service
    // worker to fetch the new build; the banner follows. Nothing reloads.
    const build = appBuild.currentBuild();
    if (build) socket.emit("app:build", { build });

    // The tenant mail room (inbound-mail events) and the user's own room for
    // their env. Joined here, not on request, so there is no client-supplied
    // id to get wrong. The 60-second badge poll stays as the reconciler.
    joinPersonalRooms(socket);

    socket.on("channel:join", async (groupId, ack) => {
      try {
         
        const repo = require("../modules/smartcomm/smartcomm.repo");
        // Channels are live in both modes: membership is checked there and the
        // room is the live one, so a socket opened in TEST is in the same room
        // as its colleagues in LIVE.
        const member = await registry.withTenantConnection(tenant, COMMS_ENV, async (c) => {
          await hearOnly(socket, c);
          return repo.findMember(c, groupId, userId);
        }, { viewer: userId });
        if (!member) return typeof ack === "function" && ack({ ok: false, error: "NOT_A_MEMBER" });
        socket.join(room(tenantSlug, COMMS_ENV, groupId));
        return typeof ack === "function" && ack({ ok: true });
      } catch (err) {
        // Audit 08/12: not even logged. The chat then never receives live
        // messages for that channel and quietly falls back to polling.
        logger.warn({ err, groupId }, "socket channel join failed");
        require("../shared/observability/capture").captureIfOurs(err, { route: "socket/channel:join" });
        return typeof ack === "function" && ack({ ok: false, error: "JOIN_FAILED" });
      }
    });

    socket.on("channel:leave", (groupId) => socket.leave(room(tenantSlug, COMMS_ENV, groupId)));

    // Ephemeral typing indicator — broadcast to others in the room, not persisted.
    socket.on("channel:typing", (groupId) =>
      socket.to(room(tenantSlug, COMMS_ENV, groupId)).except(deafRoom(tenantSlug, userId)).emit("channel:typing", { group_id: groupId, user_id: userId }),
    );

    attachCallSignals(socket);
    attachPresence(socket);
  });

  attachMailBridge();
  announceServing(httpServer);

  // Error Command Center. A SEPARATE namespace, not another handler on `/`:
  // the connection handler above authenticates tenant users (typ="access",
  // tenant resolved from Host), and a platform token satisfies neither check.
  // See realtime/platform-ns.js for why loosening those checks instead would
  // punch a hole in the tenant/platform boundary.
  try {
    require("./platform-ns").initPlatformNamespace(io);
  } catch (err) {
    logger.warn({ err }, "platform error-feed namespace failed to attach — console falls back to polling");
  }

  logger.info("real-time (socket.io) ready");
  return io;
}

/**
 * 1:1 call signalling — relay only: SDP and ICE candidates between the two
 * participants, never stored or interpreted. The state machine is on the REST
 * paths.
 *
 * Bounded (calls audit C5, D7):
 *   - relayed only while the call is RINGING or IN_CALL;
 *   - the counterpart is looked up once per call per socket and cached, not
 *     once per candidate; the cache entry goes when a terminal call event
 *     reaches this socket (on whichever replica holds it) or after
 *     `cacheMs`, whichever is first;
 *   - an SDP is a string of at most 64 KB; a candidate is its four known
 *     fields, at most 2 KB, or null; a mute state is one boolean; the round of
 *     a description is a whole number;
 *   - a token bucket per socket, shared by every call event;
 *   - what one side sent in an order arrives in that order.
 * A dropped signal gets no reply: an error would tell a prober there is a
 * call it is not in.
 */
const SIGNAL_LIMITS = Object.freeze({
  sdpBytes: 64 * 1024,
  candidateBytes: 2048,
  bufferBytes: 128 * 1024,
  burst: 120,
  refillPerSecond: 20,
  cacheMs: 30_000,
  cacheEntries: 8,
});
const TERMINAL_CALL_EVENTS = new Set(["call:ended", "call:declined", "call:cancelled", "call:no_answer"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanSdp(sdp) {
  if (typeof sdp !== "string" || !sdp || Buffer.byteLength(sdp) > SIGNAL_LIMITS.sdpBytes) return undefined;
  return sdp;
}

/** `{ round }` for a whole number, else nothing: an old tab sends no round, and
 *  its descriptions are taken as they are. */
function roundOf(round) {
  return Number.isInteger(round) && round >= 0 && round < 1e9 ? { round } : {};
}

/** null (end of candidates), the candidate's known fields, or undefined (drop). */
function cleanCandidate(c) {
  if (c === null || c === undefined) return null;
  if (typeof c !== "object" || Array.isArray(c)) return undefined;
  const out = {};
  if (typeof c.candidate === "string") out.candidate = c.candidate;
  if (typeof c.sdpMid === "string" || c.sdpMid === null) out.sdpMid = c.sdpMid;
  if (Number.isInteger(c.sdpMLineIndex) || c.sdpMLineIndex === null) out.sdpMLineIndex = c.sdpMLineIndex;
  if (typeof c.usernameFragment === "string" || c.usernameFragment === null) out.usernameFragment = c.usernameFragment;
  if (Buffer.byteLength(JSON.stringify(out)) > SIGNAL_LIMITS.candidateBytes) return undefined;
  return out;
}

function tokenBucket({ burst, refillPerSecond }, now = () => Date.now()) {
  let tokens = burst;
  let last = now();
  return () => {
    const t = now();
    tokens = Math.min(burst, tokens + ((t - last) / 1000) * refillPerSecond);
    last = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

/** A client event's payload as an object. `null`, an array or a primitive
 *  becomes `{}`: destructuring `null` throws inside socket.io's listener, and
 *  an uncaught exception there exits the API process (server.js). */
const asObject = (p) => (p && typeof p === "object" && !Array.isArray(p) ? p : {});

function attachCallSignals(socket) {
  // Calls are live in both modes: the socket's own env plays no part here.
  const { tenant, tenantSlug, userId, onlyCall } = socket.data;
  const env = COMMS_ENV;
  const allow = tokenBucket(SIGNAL_LIMITS);
  const counterparts = new Map(); // callId → { at, other: Promise<user id | null> }
  const mayAsk = (callId) => typeof callId === "string" && UUID.test(callId) && (!onlyCall || callId === onlyCall) && allow();

  if (typeof socket.onAnyOutgoing === "function") {
    socket.onAnyOutgoing((event, payload) => {
      if (TERMINAL_CALL_EVENTS.has(event) && payload && payload.call_id) counterparts.delete(payload.call_id);
    });
  }

  /**
   * Who the other person is. The QUESTION is kept, not its answer: an offer and
   * its candidates arrive together, and while each asked the database for itself
   * a candidate could pass its offer on the way. It then belonged to nothing and
   * was lost, on a new connection above all, which is when a call is trying to
   * come back (point 14c).
   */
  function counterpartFor(callId) {
    const hit = counterparts.get(callId);
    if (hit && Date.now() - hit.at < SIGNAL_LIMITS.cacheMs) return hit.other;
    counterparts.delete(callId);
    const callRepo = require("../modules/smartcomm/smartcomm.call.repo");
    const asked = {
      at: Date.now(),
      other: registry
        .withTenantConnection(tenant, env, (c) => callRepo.liveCounterpart(c, { callId, userId }), { viewer: userId })
        .then((row) => (row ? row.user_id : null)),
    };
    const forget = () => {
      if (counterparts.get(callId) === asked) counterparts.delete(callId);
    };
    asked.other.then((other) => (other ? undefined : forget()), forget);
    if (counterparts.size >= SIGNAL_LIMITS.cacheEntries) counterparts.delete(counterparts.keys().next().value);
    counterparts.set(callId, asked);
    return asked.other;
  }

  function relay(event, callId, extra) {
    if (!mayAsk(callId)) return;
    counterpartFor(callId)
      .then((other) => {
        if (other) publishToCommsUser(tenantSlug, other, event, { call_id: callId, ...extra });
      })
      .catch((err) => logger.warn({ err, callId }, `${event} relay failed`));
  }

  socket.on("call:offer", (p) => {
    const { callId, sdp, round } = asObject(p);
    const clean = cleanSdp(sdp);
    if (clean !== undefined) relay("call:offer", callId, { sdp: clean, ...roundOf(round) });
  });
  socket.on("call:answer", (p) => {
    const { callId, sdp, round } = asObject(p);
    const clean = cleanSdp(sdp);
    if (clean !== undefined) relay("call:answer", callId, { sdp: clean, ...roundOf(round) });
  });
  socket.on("call:ice", (p) => {
    const { callId, candidate } = asObject(p);
    const clean = cleanCandidate(candidate);
    if (clean !== undefined) relay("call:ice", callId, { candidate: clean });
  });
  // PR-4 (E3): the callee's engine is listening, or asks for a new offer
  // because its sound is gone: only the caller makes them (point 14a). No
  // payload beyond the call id.
  socket.on("call:ready", (p) => {
    relay("call:ready", asObject(p).callId, {});
  });
  // This side is back on the call with a new connection, after a refresh, a
  // crash or a change of device: the other side builds a new one too (point 15).
  socket.on("call:rejoin", (p) => {
    relay("call:rejoin", asObject(p).callId, {});
  });
  // The sender's microphone is muted or live, for the other party's call
  // screen. Relayed like every signal above: only a party to the live call,
  // only to the other party, never stored. `muted` must be a boolean and is
  // the only state that travels; `sync: true` asks the receiver to answer
  // with its own state (a socket that was away missed the last one).
  socket.on("call:mute", (p) => {
    const { callId, muted, sync } = asObject(p);
    if (typeof muted !== "boolean") return;
    relay("call:mute", callId, sync === true ? { muted, sync: true } : { muted });
  });
  socket.on("call:ring_ack", (p) => {
    const { callId, channel } = asObject(p);
    // Which channel a ring landed on, for the ring-channel metric only: it
    // stops no push and no other device (audit A12). Through the service,
    // which holds the rules (only the callee acks; the first ack counts).
    // A failure is swallowed: it costs a metric row, never the call.
    if (!mayAsk(callId)) return;
    const callService = require("../modules/smartcomm/smartcomm.call.service");
    registry
      .withTenantConnection(tenant, env, (c) =>
        callService.ackRing(c, {
          id: callId,
          actor: { user_id: userId },
          channel: typeof channel === "string" ? channel : "socket",
        }),
        { viewer: userId },
      )
      .catch(
        /* @silent:db — see above. */
        () => {},
      );
  });
}

/**
 * This process is here to hear a call's "my sound is up" beats. The liveness
 * check counts a call's silence only from when one was (field note FN-5), so
 * that both API processes being down does not end the calls going on meanwhile.
 */
function announceServing(httpServer) {
  const presence = require("../modules/smartcomm/smartcomm.presence");
  // Taken once: a beat that looks it up again could do so after this module's
  // test file has ended, and fail the next one.
  const redis = require("../config/redis");
  const say = async () => {
    try {
      await presence.markServing(redis.getClient());
    } catch (err) {
      logger.warn({ err }, "presence: could not say this process is serving");
    }
  };
  void say();
  const beat = setInterval(say, presence.PRESENCE.servingBeatMs);
  beat.unref();
  // Closed, it hears nobody any more.
  if (typeof httpServer?.once === "function") httpServer.once("close", () => clearInterval(beat));
}

/**
 * Presence + last seen (guide §4.11; calls audit B3, C9, D6, D8, E12).
 *
 * "Online now" is kept in Redis per user (smartcomm.presence.js): one entry
 * per live socket, refreshed by this replica every 30 s and gone 90 s after
 * the last refresh, so it is right across replicas and after a crash.
 *
 *   - On connect, the socket gets a snapshot of its user's DIRECT contacts
 *     (`comms:presence_snapshot`), and the contacts hear `comms:presence`
 *     in their own user rooms when this is the user's first live socket.
 *   - On the last socket's disconnect, the contacts hear the user go
 *     offline, and a live call gets its liveness check at +60 s.
 *   - `last_seen_at` is written at most once per user per 5 minutes, and a
 *     socket's `comms:seen` beats are ignored inside 30 s (C9).
 *
 * Every Redis or database failure here is logged and absorbed: presence is
 * advisory, and the 30-minute cap stays the backstop for a call.
 */
const PRESENCE_SEEN_MIN_MS = 30_000;

function attachPresence(socket) {
  const { tenant, tenantSlug, userId } = socket.data;
  if (!userId || !ENVS.has(socket.data.env)) return;
  // One presence per person, not one per mode: a colleague in TEST is online
  // for the people they chat with, who are the same people in LIVE.
  const env = COMMS_ENV;
  const presence = require("../modules/smartcomm/smartcomm.presence");
  const callRepo = require("../modules/smartcomm/smartcomm.call.repo");
  const redis = () => require("../config/redis").getClient();
  const who = { slug: tenantSlug, env, userId, socketId: socket.id };
  let lastSeenBeat = 0;

  const contacts = () => presence.contactsFor(redis(), {
    ...who,
    load: () => registry.withTenantConnection(tenant, env, (c) => callRepo.directContacts(c, userId), { viewer: userId }),
  });

  const announce = async (online) => {
    const list = await contacts();
    if (!list.length || !io) return;
    io.to(list.map((uid) => commsUserRoom(tenantSlug, uid))).emit("comms:presence", { user_id: userId, online });
  };

  const flushLastSeen = async () => {
    if (!(await presence.claimLastSeenFlush(redis(), who))) return;
    await registry.withTenantConnection(tenant, env, (c) => callRepo.touchPresence(c, userId), { viewer: userId });
  };

  const warn = (what) => (err) => logger.warn({ err, userId }, `presence: ${what} failed`);

  /* The second tick (Smart Comms receipts, 15030). This device is reachable,
   * so every message that was waiting for this person has now reached them,
   * and each conversation that moved is told so its senders' ticks turn. On
   * connect, and on the seen beat as the reconciler for a send whose online
   * check missed (Redis away, a replica restarting). The beat is throttled
   * client and server side, and the UPDATE touches only conversations with
   * something new in them. */
  const deliverWaiting = async () => {
    const receipts = require("../modules/smartcomm/smartcomm.receipts");
    await registry.withTenantConnection(tenant, env, (c) => receipts.deliverAll(c, {
      userId,
      publish: (groupId, event, payload) => publish(tenantSlug, env, groupId, event, payload),
    }), { viewer: userId });
  };

  const joined = (async () => {
    const before = await presence.join(redis(), who);
    const list = await contacts();
    const users = await presence.onlineMap(redis(), { slug: tenantSlug, env, userIds: list });
    socket.emit("comms:presence_snapshot", { users });
    if (before === 0) await announce(true);
    await flushLastSeen();
    await deliverWaiting();
  })().catch(warn("connect"));

  const heartbeat = setInterval(() => {
    presence.beat(redis(), who).catch(warn("heartbeat"));
  }, presence.PRESENCE.heartbeatMs);
  if (typeof heartbeat.unref === "function") heartbeat.unref();

  socket.on("comms:seen", () => {
    const now = Date.now();
    if (now - lastSeenBeat < PRESENCE_SEEN_MIN_MS) return;
    lastSeenBeat = now;
    flushLastSeen().catch(warn("last seen"));
    deliverWaiting().catch(warn("delivered"));
  });

  socket.on("disconnect", () => {
    clearInterval(heartbeat);
    // After the join has landed, so a quick disconnect cannot leave this
    // socket's entry behind it (it would count as online for 90 s).
    joined.then(async () => {
      const left = await presence.leave(redis(), who);
      if (left > 0) return;
      await announce(false);
      await flushLastSeen();
    }).catch(warn("disconnect"));
  });
}

/**
 * Subscribe to the Redis mail bus and re-emit inbound-mail events to each tenant's
 * mail room. Retries until Redis is ready (initRedis resolves shortly after boot).
 * G-7: retries indefinitely with capped backoff instead of giving up after 20
 * tries — if Redis comes up even briefly after boot, live `mail:new` resumes
 * (interval polling remains the safety net regardless).
 */
function attachMailBridge(attempt = 0, redis = require("../config/redis")) {
  let subscriber;
  try {
    subscriber = redis.getSubscriber();
  } catch {
    const delay = Math.min(500 * 2 ** Math.min(attempt, 5), 15000); // 500ms → 16s, capped
    setTimeout(() => attachMailBridge(attempt + 1, redis), delay).unref();
    return;
  }
  subscriber.on("error", () => { /* redis will retry via its own reconnect logic */ });
  const { CHANNEL } = require("./mail-bus");
  subscriber.subscribe(CHANNEL).catch((err) => logger.warn({ err }, "[mail-bus] subscribe failed"));
  subscriber.on("message", (channel, message) => {
    if (channel !== CHANNEL || !io) return;
    try {
      const { slug, env, payload, wall } = JSON.parse(message);
      if (wall) {
        rehear(slug).catch((err) => logger.warn({ err }, "realtime: who hears whom could not be read again"));
        return;
      }
      // Every replica receives the bus message and re-emits it, so each must
      // reach only its OWN sockets (io.local): through the redis adapter,
      // `io.to` sent one duplicate `mail:new` per replica (calls audit N2).
      if (slug) io.local.to(mailRoom(slug, ENVS.has(env) ? env : "live")).emit("mail:new", payload || {});
    } catch {
      /* @silent:parse — a malformed message on the bus is not something this
         subscriber can act on, and throwing would detach it from every LATER
         message. */
    }
  });
  logger.info("[mail-bus] realtime bridge attached");
}

/**
 * The company wall, in a conversation both companies are in (ACC-09).
 *
 * What is sent there goes to one room, and some of its members may not see
 * whoever sent it. So a socket also sits in one room per login its person may
 * NOT see, and an event leaves out the rooms of everybody it names: its sender,
 * the author of the words it quotes, the people who reacted. Somebody left out
 * is not told live; their next read brings what they may see.
 */
const deafRoom = (tenantSlug, userId) => `${tenantSlug}:deaf:${userId}`;

/** Put the socket in the rooms of the people hidden from it. Throws when that cannot be known. */
async function hearOnly(socket, client) {
  const { tenantSlug, userId } = socket.data;
  const { rows } = await client.query("SELECT live.company_wall_strangers($1) AS ids", [userId]);
  const want = new Set((rows[0].ids || []).map((id) => deafRoom(tenantSlug, id)));
  for (const r of [...socket.rooms]) if (r.startsWith(deafRoom(tenantSlug, "")) && !want.has(r)) socket.leave(r);
  if (want.size) socket.join([...want]);
}

/** Everybody an event names, from its own ids, however deep. */
function named(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => named(v, out));
  else if (value && typeof value === "object" && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string" && /(^|_)user_ids?$|_by$/.test(k)) out.add(v);
      else if (Array.isArray(v) && /(^|_)(user_ids|users)$/.test(k) && v.every((id) => typeof id === "string")) v.forEach((id) => out.add(id));
      else named(v, out);
    }
  }
  return out;
}

/**
 * The switch, a role or somebody's company changed: who hears whom is asked
 * again for every open app of the tenant. A conversation they can no longer see
 * is left. Every replica hears of it on the bus (mail-bus.js), from the worker too.
 */
async function rehear(tenantSlug) {
  const repo = require("../modules/smartcomm/smartcomm.repo");
  const { rooms } = io.of("/").adapter;
  const here = [...ENVS].flatMap((env) => [...(rooms.get(mailRoom(tenantSlug, env)) || [])]);
  for (const id of here) {
    const socket = io.of("/").sockets.get(id);
    if (!socket) continue;
    const prefix = room(tenantSlug, COMMS_ENV, "");
    const open = [...socket.rooms].filter((r) => r.startsWith(prefix));
    if (!open.length) continue;
    try {
      await registry.withTenantConnection(socket.data.tenant, COMMS_ENV, async (c) => {
        await hearOnly(socket, c);
        for (const r of open) if (!(await repo.findMember(c, r.slice(prefix.length), socket.data.userId))) socket.leave(r);
      }, { viewer: socket.data.userId });
    } catch (err) {
      // Not knowing is not hearing: it joins again, and asks again, when it reconnects.
      logger.warn({ err }, "realtime: who hears whom could not be read again; the app is asked to reconnect");
      socket.disconnect(true);
    }
  }
}

/** Emit an event to everyone subscribed to a channel in one env, but those who
 *  may not see somebody it names, or `by`. No-op if not initialised or without
 *  a valid env. */
function publish(tenantSlug, env, groupId, event, payload, by = null) {
  if (!io || !tenantSlug || !groupId || !ENVS.has(env)) return;
  const deaf = [...named([payload, { by_user_ids: [].concat(by || []).filter(Boolean) }])].map((id) => deafRoom(tenantSlug, id));
  const to = io.to(room(tenantSlug, env, groupId));
  (deaf.length ? to.except(deaf) : to).emit(event, payload);
}

/**
 * The worker has no socket server, so it publishes through the Redis emitter
 * onto the same channels the API's redis adapter subscribes to (calls audit
 * A6: `call:summary_ready` from the pipeline job reached nobody). Created on
 * first use from the shared Redis client.
 */
let emitter = null;
function getEmitter() {
  if (!emitter) {
    const { Emitter } = require("@socket.io/redis-emitter");
    emitter = new Emitter(require("../config/redis").getClient());
  }
  return emitter;
}

/**
 * Emit to ONE user's room for ONE environment, on every app instance: through
 * the socket server in the API, through the Redis emitter in the worker. `env`
 * is required; a publish without a valid one goes nowhere rather than to the
 * live room. Best-effort and never awaited inside a transaction: the row is
 * committed and the badge poll reconciles, so a missed event costs latency.
 */
function publishToUser(tenantSlug, env, userId, event, payload) {
  if (!tenantSlug || !userId || !ENVS.has(env)) return;
  const target = userRoom(tenantSlug, env, userId);
  try {
    if (io) io.to(target).emit(event, payload);
    else getEmitter().to(target).emit(event, payload);
  } catch (err) {
    logger.warn({ err, event }, "realtime: publish to user failed");
  }
}

/**
 * Emit to ONE user's comms room (calls, presence, chat notifications), on
 * every app instance. Every socket of theirs is in it, LIVE or TEST: see
 * `commsUserRoom`. A signal about a call goes to the page that holds only that
 * call's key as well (`callKeyRoom`). Best-effort, like `publishToUser`.
 */
function publishToCommsUser(tenantSlug, userId, event, payload) {
  if (!tenantSlug || !userId) return;
  const target = [commsUserRoom(tenantSlug, userId)];
  const locked = CALL_KEY_EVENTS.has(event) && payload && payload.call_id && callKeyRoom(tenantSlug, payload.call_id, userId);
  const without = FOR_A_LOCKED_PAGE[event];
  if (locked && !without) target.push(locked);
  try {
    const out = io || getEmitter();
    out.to(target).emit(event, payload);
    if (locked && without) out.to(locked).emit(event, without(payload));
  } catch (err) {
    logger.warn({ err, event }, "realtime: publish to comms user failed");
  }
}

module.exports = {
  initSocket,
  publish,
  rehear,
  hearOnly,
  publishToUser,
  publishToCommsUser,
  callKeyRoom,
  COMMS_ENV,
  joinPersonalRooms,
  attachCallSignals,
  attachPresence,
  attachMailBridge,
  rooms: { room, mailRoom, userRoom, commsUserRoom },
  setIoForTests: (server) => { io = server; },
  SIGNAL_LIMITS,
  isReady: () => io !== null,
  resetEmitterForTests: () => { emitter = null; },
};
