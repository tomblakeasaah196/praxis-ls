/**
 * "Ask the Client": a document or an answer wanted from a client, by email and
 * in their portal at once (MAI-40).
 *
 * It used to be written in the portal alone, and the portal tells only people
 * who have signed in to it at least once: a new client's request reached nobody
 * while the screen said "Sent" (31/12/2026). So it is an EMAIL now, to somebody
 * the sender names, with the window every other email has, and the request stands
 * in the portal too for a client who answers there.
 *
 * ONE STEP. The request and its email are one transaction: an email that does
 * not leave takes the request with it, and nothing says it was asked.
 *
 * ONCE. Whoever this email went to is not written to again by the portal's own
 * sender a few minutes later; their phone, and their colleagues, still hear.
 */
"use strict";

const service = require("./portal_client.service");
const notify = require("./portal_notify.service");
const requests = require("../vault/compliance_flag/compliance_request.service");
const emailWindow = require("../mail/mail/email-window");
const { atomically } = require("../../shared/db/tx");

const MODULE = "MOD-29";

/** What the window opens on: who can be written to, and the top of the window. `send` is `sendContext(req)`. */
async function options(c, { clientId, send }) {
  const contacts = await requests.addressesOf(c, { kind: "client", partyId: clientId });
  return {
    contacts,
    email: {
      subject: (await notify.askWords(c, { clientId })).subject,
      ...(await emailWindow.opening(c, {
        ctx: send, sendPoint: notify.SEND_POINT, purpose: "NOTIFICATIONS", file: `client:${clientId}`, addresses: contacts.map((p) => p.email),
      })),
    },
  };
}

/**
 * `to` is who it is written to, `window` what was chosen in the email window.
 * Without a `to` (the assistant) the portal tells them, and it is refused when
 * the portal would tell nobody.
 */
async function ask(c, { to = null, window = null, tenant = null, ...input }) {
  if (!to) return service.createRequest(c, { ...input, mustReach: true });
  return atomically(c, async () => {
    const request = await service.createRequest(c, input);
    const email = await notify.askEmail(c, { clientId: input.clientId, requestId: request.client_request_id, to, tenant });
    const sent = await emailWindow.post(c, {
      ...window,
      sendPoint: notify.SEND_POINT,
      about: `client:${input.clientId}`,
      signed: true,
      email: { to, ...email.message },
      through: {
        purpose: "NOTIFICATIONS", moduleKey: MODULE, entityRef: `client_request:${request.client_request_id}`,
        actorUserId: (input.actor && input.actor.user_id) || null, signature: "auto", language: email.language,
      },
    });
    await notify.emailedRequests(c, { clientId: input.clientId, requestIds: [request.client_request_id], emails: [to] });
    return { ...request, emailed_to: to, test_mode: sent.suppressed };
  });
}

module.exports = { options, ask };
