/**
 * Smart Comms chat receipts: sent, delivered, read (owner decisions, 8 Dec 2026).
 *
 *   ✓   SENT       stored on the server.
 *   ✓✓  DELIVERED  reached every other member's device: Praxis open on any
 *                  screen (the comms socket connects at app boot, not when chat
 *                  is opened), or the moment they next open it.
 *   ✓✓  READ       every other member has SEEN it: the conversation open, the
 *       (accent)   tab in front and the thread at the bottom. The client decides
 *                  "seen" and calls mark-read only then; a chat left open in a
 *                  background tab reads nothing.
 *
 * In a group the ticks move when EVERY member has it (WhatsApp's rule), counting
 * only the members who were in the conversation when the message was sent: a
 * person added later was never meant to receive it and must not hold the ticks
 * back forever.
 *
 * State is derived from two per-member watermarks rather than stored on the
 * message, because one column cannot say "delivered to whom" in a group. The
 * schema and its reasons are in migrations/tenant/15030_comms_chat_receipts.sql.
 *
 * Kept apart from smartcomm.service on purpose: the socket layer marks a user's
 * messages delivered when their device connects, and smartcomm.service requires
 * the socket layer, so the socket layer cannot require it back.
 */
"use strict";

const repo = require("./smartcomm.repo");
const presence = require("./smartcomm.presence");
const { logger } = require("../../config/logger");

/** The one event a sender's open thread listens to for its ticks. */
const RECEIPT_EVENT = "comms:receipt";

const ms = (v) => {
  if (!v) return -Infinity;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? -Infinity : t;
};

/**
 * Set `delivery` on the viewer's OWN messages of a page from the members'
 * watermarks. Other people's messages are returned untouched: a tick on
 * somebody else's message would be telling the viewer about themselves.
 */
function deriveDelivery(messages, members, viewerId) {
  if (!viewerId) return messages;
  return messages.map((m) => {
    if (m.sender_user_id !== viewerId || m.deleted_at) return m;
    const at = ms(m.created_at);
    const others = members.filter((x) => x.user_id !== m.sender_user_id && ms(x.joined_at) <= at);
    // Alone in a conversation (everyone else left): stored is all there is.
    if (!others.length) return { ...m, delivery: "SENT" };
    const read = others.every((x) => ms(x.last_read_at) >= at);
    const delivered =
      read || others.every((x) => Math.max(ms(x.last_delivered_at), ms(x.last_read_at)) >= at);
    return { ...m, delivery: read ? "READ" : delivered ? "DELIVERED" : "SENT" };
  });
}

/**
 * A message was just posted: deliver it now to every recipient whose device is
 * reachable, and tell the conversation so the sender's ticks move.
 *
 * Best-effort throughout. Redis being away costs the second tick until the
 * recipient's next connect or seen beat, never the message.
 */
async function deliverToOnline(client, { groupId, recipients, slug, env, publish }) {
  if (!slug || !recipients || !recipients.length) return [];
  let online = {};
  try {
    const redis = require("../../config/redis").getClient();
    online = await presence.onlineMap(redis, { slug, env, userIds: recipients });
  } catch (err) {
    logger.warn({ err, groupId }, "receipts: presence unavailable, delivery waits for the next connect");
    return [];
  }
  const reached = [];
  for (const uid of recipients) {
    if (!online[uid]) continue;
    const moved = await repo.markDelivered(client, uid, groupId);
    if (moved.length) {
      reached.push(uid);
      publish(groupId, RECEIPT_EVENT, { group_id: groupId, user_id: uid, kind: "DELIVERED" });
    }
  }
  return reached;
}

/**
 * A person's device came online (socket connect, or the seen beat): every
 * message waiting for them has now reached them.
 */
async function deliverAll(client, { userId, publish }) {
  const ids = await repo.markDelivered(client, userId);
  for (const gid of ids) publish(gid, RECEIPT_EVENT, { group_id: gid, user_id: userId, kind: "DELIVERED" });
  return ids;
}

module.exports = { RECEIPT_EVENT, deriveDelivery, deliverToOnline, deliverAll };
