#!/usr/bin/env node
/**
 * A push to the admin app from the ops server (doc/STANDBY_RUNBOOK.md).
 *
 * The standby agent runs this inside the live copy's app container, so it uses
 * the app's own push code, VAPID keys and subscriptions (from the copied
 * platform database) and reaches the owner's phone even while the main server,
 * which normally sends these, is the thing that is down.
 *
 *   node scripts/ops/standby-push.js '{"title":"…","body":"…","url":"/#/ops/server","tag":"standby"}'
 *
 * Every person who can read Ops (ops.read) gets it. On the copy the database is
 * read-only, so pruning a dead subscription fails quietly there; the push itself
 * goes. Prints how many devices were tried; never fails the caller.
 */
"use strict";

async function main() {
  const msg = JSON.parse(process.argv[2] || "{}");
  if (!msg.title) throw new Error("a push needs a title");
  const notifications = require("../../src/services/platform/notifications.service");
  const push = require("../../src/shared/push/push.service");
  const ids = await notifications.capableUserIds("ops.read");
  let tried = 0;
  for (const id of ids) {
    await push.sendToPlatformUser({
      platform_user_id: id,
      title: String(msg.title).slice(0, 120),
      body: String(msg.body || "").slice(0, 400),
      url: msg.url || "/#/ops/server",
      tag: msg.tag || "standby",
      renotify: true,
      requireInteraction: Boolean(msg.requireInteraction),
      urgency: "high",
    });
    tried += 1;
  }
  console.warn(`[standby-push] sent to ${tried} person(s)`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`[standby-push] not sent: ${err.message}`);
    process.exit(0);
  },
);
