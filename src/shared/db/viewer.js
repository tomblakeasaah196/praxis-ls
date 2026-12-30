/**
 * Who is reading, told to the database (the company wall, ACC-09).
 *
 * The row rules of migration 16500 decide what a query returns from one
 * connection setting, `praxis.viewer`:
 *
 *   a user id   that person: themselves, their company, the CEOs
 *   "system"    background work, and pages with no signed-in reader
 *   ""          nobody. With the wall on, nobody sees nothing.
 *
 * CONNECTIONS ARE SHARED. The one a request is given was somebody else's a
 * moment ago, so the setting is written at EVERY checkout, before the caller
 * holds the connection (registry.acquire), and never on the way back: a reset
 * that fails or is skipped would hand the last reader's eyes to the next one,
 * while a write that fails refuses the checkout.
 *
 * `client[VIEWER]` remembers what was written, to save a round trip when the
 * same reader gets the same connection again. It is only ever trusted when this
 * file wrote it last with no transaction open.
 */
"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const requestContext = require("../../config/request-context");

const VIEWER = Symbol.for("praxis.conn.viewer");
const SYSTEM = "system";
const NOBODY = "";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** A viewer the database understands. Anything unknown is nobody. */
function normalise(v) {
  if (v === SYSTEM) return SYSTEM;
  return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NOBODY;
}

/**
 * Who the current request or job reads as, for a caller that did not say.
 * No context means nobody was named, which is `NOBODY`.
 */
function ambientViewer() {
  const ctx = requestContext.get();
  return normalise(ctx && ctx.viewer);
}

/** Write the viewer on a connection. `also` adds more settings to the trip. */
async function setViewer(client, viewer, { local = false } = {}) {
  const v = normalise(viewer);
  if (!local && client[VIEWER] === v) return v;
  client[VIEWER] = null; // unknown until the write has answered
  await client.query("SELECT set_config('praxis.viewer', $1, $2)", [v, local]);
  client[VIEWER] = v;
  // Inside a transaction a rollback undoes the write, so it is not remembered
  // beyond this holder: `release` makes the next checkout write again.
  if (statusOf(client) === "T") client[MUST_REWRITE] = true;
  return v;
}

/** Forget what was written, so the next checkout writes again. */
function forget(client) {
  if (client) client[VIEWER] = null;
}

/** Who the connection reads as; null when nobody ever said (a test's own client). */
const viewerOf = (client) => (client && client[VIEWER] !== undefined ? client[VIEWER] : null);
const statusOf = (client) => (typeof client.getTransactionStatus === "function" ? client.getTransactionStatus() : null);

/** The turn as the system the work now running belongs to; `client[BUSY]` is the one its connection is in. */
const running = new AsyncLocalStorage();
const BUSY = Symbol("praxis.viewer.busy");

const ASK_SYSTEM = `SELECT CASE WHEN EXISTS (
    SELECT 1 FROM live.feature_state WHERE feature_key = 'company_wall' AND state = 'on')
  THEN set_config('praxis.viewer', $1, false) END AS viewer`;

/**
 * Run `fn(client)` with everybody visible, inside a request made by one person,
 * then put that person back.
 *
 * For work that must reach both sides whoever set it off: finding who approves,
 * writing somebody's notification, checking an address is free. Never for
 * something whose answer goes back to the reader: what `fn` returns must not
 * name, count or describe anybody.
 *
 * With the wall off it costs one short question and changes nothing. A
 * connection nobody was named on (a script, a test's own client), and a job,
 * which is already `system`, run `fn` as they are.
 *
 * Two pieces of work may share the connection at the same time (a Promise.all).
 * Whatever `fn` did not send itself waits until the reader is back, so nothing
 * else is ever read as the system by accident.
 */
async function asSystem(client, fn) {
  const mine = () => Boolean(client[BUSY]) && running.getStore() === client[BUSY];
  if (viewerOf(client) === null || mine()) return fn(client);
  while (client[BUSY]) await client[BUSY].over;
  const reader = viewerOf(client);
  if (reader === SYSTEM) return fn(client);

  const turn = {};
  turn.over = new Promise((resolve) => { turn.end = resolve; });
  client[BUSY] = turn;
  const own = Object.prototype.hasOwnProperty.call(client, "query");
  const send = client.query;
  client.query = function mineOnly(...args) {
    if (!client[BUSY] || mine()) return send.apply(client, args);
    return client[BUSY].over.then(() => client.query(...args));
  };
  try {
    return await running.run(turn, async () => {
      const wasIdle = statusOf(client) === "I";
      const { rows } = await client.query(ASK_SYSTEM, [SYSTEM]);
      if (!rows || !rows[0] || rows[0].viewer !== SYSTEM) return fn(client);
      client[VIEWER] = SYSTEM;
      try {
        return await fn(client);
      } finally {
        await putBack(client, reader, wasIdle);
      }
    });
  } finally {
    if (own) client.query = send;
    else delete client.query;
    client[BUSY] = null;
    turn.end();
  }
}

/** `fn(client, ...)` as the system: for a lookup whose answer is only who to tell. */
const acrossTheWall = (fn) => (client, ...args) => asSystem(client, () => fn(client, ...args));

async function putBack(client, before, wasIdle) {
  // A transaction `fn` opened and left broken: end it, or the write below is
  // refused and the connection stays open to everybody.
  if (wasIdle && statusOf(client) === "E") await client.query("ROLLBACK");
  try {
    await client.query("SELECT set_config('praxis.viewer', $1, false)", [before]);
    client[VIEWER] = before;
  } catch (err) {
    // The CALLER's transaction is broken. The setting made in it goes with its
    // rollback, which puts the reader back; until then no statement runs at all.
    if (err && err.code === "25P02" && !wasIdle) {
      client[VIEWER] = before;
      client[MUST_REWRITE] = true;
      return;
    }
    // Anything else: this connection can no longer be trusted by anybody.
    client[POISONED] = true;
    throw err;
  }
}

/** Set when a rollback decides what the setting is: write it again next time. */
const MUST_REWRITE = Symbol.for("praxis.conn.viewerRewrite");
/** Set when the reader could not be put back: close it, never reuse it. */
const POISONED = Symbol.for("praxis.conn.viewerPoisoned");

/**
 * Give a connection back to its pool. One that still has a transaction open, or
 * whose reader could not be put back, is closed instead: a rollback issued by
 * its NEXT holder would bring this holder's reader back to life.
 */
function release(client) {
  const status = statusOf(client);
  const unsafe = client[POISONED] === true || status === "T" || status === "E";
  if (client[MUST_REWRITE]) {
    client[MUST_REWRITE] = false;
    forget(client);
  }
  return unsafe ? client.release(true) : client.release();
}

module.exports = { VIEWER, SYSTEM, NOBODY, normalise, ambientViewer, setViewer, asSystem, acrossTheWall, viewerOf, forget, release };
