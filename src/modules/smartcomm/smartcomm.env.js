/**
 * Smart Comms is real in both modes: Chat and Calls always read and write the
 * LIVE schema, whatever the LIVE/TEST chip says.
 *
 * Owner decision, 08/12/2026. People talking are real people talking. A
 * colleague's message must not vanish because somebody switched to TEST, and a
 * call must ring whichever mode the person it is for has on screen. TEST
 * changes BUSINESS records only. Mail has worked this way since it was written
 * (mail.controller.js, "Mail is LIVE-ONLY, on purpose"); this is the same rule
 * for the rest of Comms.
 *
 * What the audit of 08/12 found when it was not: a person in TEST asked the
 * sandbox schema for a channel that only existed in live, got 403 every 8
 * seconds, and 1,091 refused requests piled up in two days.
 *
 * The company's call settings (recording, noise filter, relay, call screen) are
 * LIVE's too: the settings service reads and writes them there in both modes,
 * because a value saved in TEST is one no call would ever read.
 *
 * What still follows the chip, on purpose:
 *   - a record card inside a message (an invoice, a file, a client) is looked
 *     up in the reader's environment, because the record is business data.
 *     A record the other side does not hold shows the "not available" card;
 *   - the Client Inbox (portal chat), which belongs to clients, and TEST
 *     clients are test data;
 *   - Comms Setup (the WhatsApp and email provider settings) and Test calls,
 *     which test the environment they are run in.
 */
"use strict";

const requestContext = require("../../config/request-context");
const { AppError } = require("../../utils/errors");

/** The one environment Chat and Calls live in. */
const COMMS_ENV = "live";

const CONN_ENV = Symbol.for("praxis.conn.env");
const CONN_SCHEMA = Symbol.for("praxis.conn.schema");
// The live schema is called `live` on every tenant today (registry:
// td.live_schema). Named once here so a rename has one place to change.
const LIVE_SCHEMA = "live";
const SAFE_SCHEMA = /^[a-z_][a-z0-9_]{0,62}$/;

/** True when this connection is pointed at the TEST (sandbox) schema. */
const isSandboxClient = (client) => Boolean(client && client[CONN_ENV] === "sandbox");

/**
 * Run `fn` with the ambient request context saying LIVE, so everything that
 * reads the environment from the context (the realtime publish, a
 * notification's announce, a call counter) agrees with the schema the work is
 * being done in.
 */
function inCommsContext(fn) {
  const ctx = requestContext.get() || {};
  return requestContext.run({ ...ctx, env: COMMS_ENV }, fn);
}

/**
 * The HTTP handlers' database for Chat and Calls: the LIVE schema, under a
 * LIVE context. `req.identityDb` is the request's own lease pinned to live, the
 * same one Mail uses.
 */
function commsDb(req, fn) {
  return inCommsContext(() => req.identityDb(fn));
}

/**
 * For a caller that holds an environment client it did not choose (the AI
 * runtime hands every manifest the TEST client while the person is in TEST):
 * point that same connection at live for `fn`, then put it back.
 *
 * The same pin-and-restore `tenant-context.withPinned` does for nested
 * `tenantDb`/`identityDb` calls. A client already on live is used as it is.
 */
async function onLive(client, fn) {
  if (!isSandboxClient(client)) return inCommsContext(() => fn(client));
  const back = client[CONN_SCHEMA] || "sandbox";
  if (!SAFE_SCHEMA.test(back)) throw new Error(`refusing to restore an invalid schema name: ${String(back).slice(0, 40)}`);
  await client.query(`SET search_path = ${LIVE_SCHEMA}, public`);
  client[CONN_SCHEMA] = LIVE_SCHEMA;
  client[CONN_ENV] = COMMS_ENV;
  try {
    return await inCommsContext(() => fn(client));
  } finally {
    await client.query(`SET search_path = ${back}, public`);
    client[CONN_SCHEMA] = back;
    client[CONN_ENV] = "sandbox";
  }
}

/**
 * The backstop for business code that posts into chat. A TEST connection
 * writing chat rows writes into a schema nobody reads any more, so the message
 * would vanish silently. Refused out loud instead, with words a person can act
 * on. Callers that can decide for themselves (a task blockage) check
 * `isSandboxClient` first and never reach this.
 */
function assertNotSandbox(client) {
  if (isSandboxClient(client)) {
    throw new AppError(
      "COMMS_LIVE_ONLY",
      "Chat is real in both modes, so work done in TEST is not posted to it",
      409,
    );
  }
}

module.exports = { COMMS_ENV, LIVE_SCHEMA, isSandboxClient, inCommsContext, commsDb, onLive, assertNotSandbox };
