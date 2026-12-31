#!/usr/bin/env node
/**
 * What scripts/group-calls-setup.sh asks of the running app, and what a person
 * can ask by hand (doc/GROUP_CALLS_SERVER_SETUP.md):
 *
 *   docker compose exec -T api node scripts/group-calls-server.js <question>
 *
 *   check    does the call server answer, with our key pair?  exit 0 = yes
 *   calls    how many calls are live, on every organisation (one number)
 *   rooms    how many group calls have somebody in them (one number)
 *   pause    no new group call for an hour at most (before an update)
 *   resume   group calls may start again
 *
 * `calls` and `rooms` print a number and nothing else on their last line, so a
 * shell can read it. An answer it could not get is an error (exit 1), never 0:
 * a script that waits for "nobody" must not take a failure for it.
 */
"use strict";

const LIVE_CALLS = `SELECT count(*)::int AS n FROM comms_call
  WHERE status IN ('RINGING', 'IN_CALL') AND started_at > now() - interval '2 hours'`;

async function liveCalls(registry = require("../src/services/tenant/registry.service")) {
  const { SYSTEM } = require("../src/shared/db/viewer");
  let n = 0;
  for (const t of await registry.listActiveTenants()) {
    for (const env of t.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      const { rows } = await registry.withTenantConnection(t, env, (c) => c.query(LIVE_CALLS), { viewer: SYSTEM });
      n += rows[0].n;
    }
  }
  return n;
}

async function answer(what, { room = require("../src/modules/smartcomm/smartcomm.room.service"), redis = null, registry = undefined } = {}) {
  switch (what) {
    case "check": {
      if (!room.configured()) return { ok: false, text: "no: the key pair is not set (SFU_API_KEY, SFU_API_SECRET)" };
      const ok = await room.answering();
      return { ok, text: ok ? "yes: the call server answers" : "no: the call server does not answer, or refuses our key pair" };
    }
    case "calls":
      return { ok: true, text: String(await liveCalls(registry)) };
    case "rooms":
      return { ok: true, text: String((await room.rooms()).filter((r) => r.people > 0).length) };
    case "pause":
      await room.pause(true, redis);
      return { ok: true, text: "no new group call will start (for an hour at most)" };
    case "resume":
      await room.pause(false, redis);
      return { ok: true, text: "group calls may start again" };
    default:
      return { ok: false, text: "say one of: check, calls, rooms, pause, resume" };
  }
}

async function main() {
  const what = process.argv[2];
  if (what === "pause" || what === "resume") await require("../src/config/redis").initRedis();
  const out = await answer(what);
  // eslint-disable-next-line no-console -- a command's answer is its output
  console.log(out.text);
  process.exit(out.ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`could not answer: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { answer, liveCalls };
