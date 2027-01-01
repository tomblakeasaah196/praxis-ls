/**
 * The From list of a window that sends an email to somebody outside, and the
 * one it opens on (owner and CEO, 26/12/2026; MAIL-1, MAIL-2).
 *
 *   mailboxes  the ones this person may send from
 *   company    the company's own outgoing address for this kind of email, which
 *              is what everybody could send from before the choice existed.
 *              Null when it is one of the mailboxes: one address, one line.
 *   selected   the mailbox to open on; null = the company's address
 *
 * ── THE ONE IT OPENS ON ─────────────────────────────────────────────────────
 *
 *   1. the mailbox an administrator chose for this kind of email (send points)
 *   2. for a quotation, the company's sales mailbox (`prefer: "SALES"`, the key
 *      the shared mailbox was made with), unless an address was chosen in 1
 *   3. otherwise as before: the company's outgoing address
 *
 * A mailbox this person may not send from is never offered, so none of these
 * can open the window on a refusal. With `alone`, nor is one that colleagues
 * read: the email states somebody's pay (email-window.js). A conversation chosen later decides for
 * itself: it is answered from its own mailbox (record-conversations.js).
 */
"use strict";

const { systemEmail } = require("@praxis/shared");
const mailboxRepo = require("./mailbox.repo");
const sendPoints = require("./sendpoint.service");
const { logger } = require("../../../config/logger");

const lower = (a) => String(a || "").trim().toLowerCase();
/** As the composer's own list (client, can-write-from.ts): a failed sync does not stop a send. */
const sends = (m) => (m.status === "CONNECTED" || m.status === "ERROR") && m.access_role !== "VIEWER";

/** The address the company's outgoing email leaves from, or null when none is set up. */
async function companyAddress(client, { sendPoint, entityId, purpose }) {
  try {
    const { from, config_error: broken } = await require("../../../services/email.service").resolveMail(client, { purpose, sendPoint, entityId });
    return broken ? null : systemEmail.addressOf(from);
  } catch (err) {
    // The window still opens: this address only names what the send will use.
    logger.warn({ err: err && err.message, send_point: sendPoint }, "[mail] the company's outgoing address could not be read for a From list");
    return null;
  }
}

/** The mailbox to open on, when one is called for. */
async function called(client, boxes, { sendPoint, entityId, prefer }) {
  const point = await sendPoints.resolve(client, { sendPointKey: sendPoint, entityId });
  if (point.connection) return boxes.find((m) => m.email_connection_id === point.connection.email_connection_id || lower(m.email_address) === lower(point.connection.email_address)) || null;
  const chosen = point.source === sendPoints.SOURCE.ENTITY_BINDING || point.source === sendPoints.SOURCE.TENANT_BINDING;
  if (!prefer || chosen) return null;
  const theirs = boxes.filter((m) => m.catalogue_key === prefer);
  return theirs.find((m) => entityId && m.entity_id === entityId) || theirs.find((m) => !m.entity_id) || theirs[0] || null;
}

/**
 * @param client  the environment the record is in: whose send points answer
 * @param mail    the way to the mailboxes, null for somebody who may not write from one
 * @param purpose the one the company's own email is sent for, as the sender of it passes it
 */
async function choices(client, { mail, actor, sendPoint, entityId = null, prefer = null, purpose = "DOCUMENTS", alone = false }) {
  const company = await companyAddress(client, { sendPoint, entityId, purpose });
  if (!mail || !actor || !actor.user_id) return { mailboxes: [], company, selected: null };
  const boxes = (await mail((m) => mailboxRepo.listForUser(m, actor.user_id))).filter((m) => sends(m) && (!alone || m.kind === "PERSONAL"));
  const twin = boxes.find((m) => m.status === "CONNECTED" && lower(m.email_address) === lower(company)) || null;
  const open = (await called(client, boxes, { sendPoint, entityId, prefer })) || twin;
  return {
    mailboxes: boxes.map((m) => ({ id: m.email_connection_id, address: m.email_address, is_default: Boolean(m.is_default) })),
    company: twin ? null : company,
    selected: open ? open.email_connection_id : null,
  };
}

module.exports = { choices };
