"use strict";
/**
 * Telling Praxis's own people that an organisation wrote to Support.
 *
 * WHY THIS EXISTS. Until 8 Dec 2026 a ticket an organisation raised landed on
 * the console's Support board and nowhere else: no bell line, no phone alert,
 * no email. Somebody had to think of opening the board to find it (internal
 * note on the "captions off" ticket: "no notifications on the ops come in").
 *
 * WHAT IS SENT
 *
 *   A new ticket  -> a bell line, the phone alert (notifications.create does
 *                    both), and one email to the alert recipients (and the
 *                    alert webhook, when one is set).
 *   A reply from  -> a bell line and the phone alert only. A conversation of
 *   the organisation  ten messages is not ten emails; the bell is where a
 *                    thread is followed.
 *
 * WHO. Everyone who can read Support (`support.read`, Root Admins always), from
 * the console's roles, so granting the capability is the one step that puts a
 * person on the list. The email goes to the alert recipients (Integrations →
 * Ops alerts), the same list every platform email uses.
 *
 * NEVER THROWS. It runs after the ticket is saved: the organisation's ticket is
 * the record, and an alert that cannot be delivered must not turn a saved
 * ticket into an error on their screen. Failures are logged.
 *
 * The tenant side (modules/dashboard/support) calls this and nothing else on
 * the platform side, so the rule that the two support services never share
 * code holds: this file reads the ticket's organisation and nothing of the
 * tenant's.
 */
const db = require("./db");
const { logger } = require("../../config/logger");

/** The console page a line opens: the board, with this ticket open. */
const pathFor = (ticketId) => `/#/support?id=${encodeURIComponent(ticketId)}`;

const clip = (s, n) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** "Smart Logistics" for the ticket's organisation, or its id when it cannot be read. */
async function organisationOf(tenantId) {
  try {
    const { rows } = await db.query(
      "SELECT slug, display_name FROM platform.tenant WHERE tenant_id = $1",
      [tenantId],
    );
    if (rows[0]) return { name: rows[0].display_name || rows[0].slug, slug: rows[0].slug };
  } catch (err) {
    logger.warn({ err: err.message, tenantId }, "support alert: could not read the organisation's name");
  }
  return { name: String(tenantId), slug: null };
}

/** One bell line (and phone alert) to each person who can read Support. */
async function ringBell({ title, body, ticket }) {
  const notifications = require("./notifications.service");
  const people = await notifications.capableUserIds("support.read");
  let sent = 0;
  for (const toUserId of people) {
    try {
      await notifications.create({
        toUserId,
        type: "system",
        title,
        body,
        metadata: { path: pathFor(ticket.ticket_id), ticket_id: ticket.ticket_id, source: "support" },
      });
      sent += 1;
    } catch (err) {
      logger.warn({ err: err.message, toUserId, ticket: ticket.ticket_id }, "support alert: one bell line not written");
    }
  }
  return sent;
}

/**
 * An organisation raised a ticket. Resolves with what was delivered; never rejects.
 * @param {{ticket_id: string, tenant_id: string, kind: string, title: string, body?: string, raised_by_email?: string}} ticket
 */
async function newTicket(ticket) {
  const out = { bell: 0, email: false };
  try {
    const org = await organisationOf(ticket.tenant_id);
    const word = String(ticket.kind || "SUPPORT").toLowerCase();
    const kind = word.charAt(0).toUpperCase() + word.slice(1);
    const title = `New ${word} ticket from ${org.name}`;
    const body = clip(ticket.title, 200);
    out.bell = await ringBell({ title, body, ticket });

    const routing = require("./alert-routing.service");
    const consoleUrl = routing.consoleUrl();
    const r = await routing.raise({
      event: "support.ticket",
      severity: "notify",
      // A person must hear this now, and every ticket is its own message: the
      // 8am summary and the once-a-day rule are for repeating alerts.
      stateful: true,
      tone: "notice",
      subject: `New ticket from ${org.name}: ${clip(ticket.title, 120)}`,
      headline: title,
      tenant: org.slug,
      // An OBJECT, never a string: a string detail is read line by line and a
      // line such as "open: <address>" becomes the button, and these words
      // are the organisation's. As an object every value is printed as text.
      detail: {
        ticket: clip(ticket.title, 300),
        kind,
        raised_by: ticket.raised_by_email || null,
        details: ticket.body ? [clip(ticket.body, 1500)] : [],
      },
      action: { label: "Open the Ticket", url: `${consoleUrl}${pathFor(ticket.ticket_id)}` },
    });
    out.email = Boolean(r && r.delivered);
  } catch (err) {
    logger.warn({ err: err.message, ticket: ticket && ticket.ticket_id }, "support alert: new ticket not announced");
  }
  return out;
}

/**
 * An organisation added to a ticket's thread. Bell and phone only. Resolves; never rejects.
 * @param {{ticket_id: string, tenant_id: string, title: string}} ticket
 * @param {{body: string, reopened?: boolean}} reply
 */
async function tenantReply(ticket, { body, reopened = false }) {
  const out = { bell: 0 };
  try {
    const org = await organisationOf(ticket.tenant_id);
    const title = reopened
      ? `${org.name} reopened a ticket: ${clip(ticket.title, 120)}`
      : `${org.name} replied: ${clip(ticket.title, 120)}`;
    out.bell = await ringBell({ title, body: clip(body, 200), ticket });
  } catch (err) {
    logger.warn({ err: err.message, ticket: ticket && ticket.ticket_id }, "support alert: reply not announced");
  }
  return out;
}

module.exports = { newTicket, tenantReply, pathFor };
