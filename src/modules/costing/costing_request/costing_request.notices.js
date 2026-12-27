/**
 * Telling people about a costing request (CST-02, LED-07).
 *
 * ── TWICE, BY BELL AND BY CHAT ─────────────────────────────────────────────
 *
 * Everyone concerned is told when a costing is asked and again when it comes
 * back: whoever will price it, whoever asked, and every colleague Sales picked
 * under Also Tell. Each gets the bell, and a direct message in Smart Comms from
 * the person who acted, because that is who is asking.
 *
 * ── WHO GETS WHICH LINK ────────────────────────────────────────────────────
 *
 * The same request is read in two places: Operations in the Costing Requests
 * queue (MOD-46), Sales on the lead (MOD-20). A colleague may have only one of
 * the two, so the link is the one THEY can open, and none at all for somebody
 * who has neither: a link that answers "access denied" is worse than no link.
 *
 * ── WHAT IS KEPT ───────────────────────────────────────────────────────────
 *
 * One row per person (`costing_request_notice`) with what really went. A
 * channel that fails is logged and stays false on the row, so the lead says
 * "not reached" instead of naming somebody who heard nothing. It never fails
 * the act itself: the request is already saved when this runs, and `create`
 * and `markPriced` call it after their transaction for that reason (posting a
 * chat message opens a transaction of its own).
 *
 * The email somebody may ask for on top (their own preference) has its words in
 * shared/notifications/mail/words.js, with a telling of its own ("told") for a
 * reader who has nothing to do about it.
 *
 * Chat is real in both modes and TEST is practice, so in TEST the bell rings
 * and no chat message is posted (smartcomm/smartcomm.env.js).
 */
"use strict";

const repo = require("./costing_request.repo");
const events = require("./costing_request.events");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { logger } = require("../../../config/logger");

/**
 * How each telling reads. `side` is whose screen the link prefers when a
 * reader can open both; `salesNext` is a last line for a reader sent to the
 * lead, who is the one with something to do next, and `salesAgain` the same line
 * when the costing was reopened and approved again. The bell knows both by their
 * words (UNDER_A_NOTE, client/src/lib/server-words.ts): change them in both.
 */
const KINDS = {
  REQUESTED: { event: events.REQUESTED, key: "costing-request-new", title: "Costing requested", side: "COSTING" },
  ASSIGNED: { event: events.ASSIGNED, key: "costing-request-assigned", title: "Costing to price", side: "COSTING" },
  REMINDER: { event: events.REMINDED, key: "costing-request-reminder", title: "Reminder: costing to price", side: "COSTING" },
  PRICED: {
    event: events.PRICED, key: "costing-request-priced", title: "Costing ready", side: "SALES", dueSays: "Was needed by",
    salesNext: "Create the quotation from the request.",
    salesAgain: "The costing changed and was approved again. Check the quotation made from it.",
  },
  WITHDRAWN: { event: events.CANCELLED, key: "costing-request-cancelled", title: "Costing request withdrawn", side: "COSTING" },
};

/** "SQ-2026-0012 · Company": what it is about, as a person names it. */
const nameOf = (request) => [request.public_ref, request.company_name || request.title].filter(Boolean).join(" · ");

/** A moment on the tenant's clock, day first: "24/12/2026 17:00". */
function momentText(value, timeZone) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(at).replace(",", "");
}

/** The link this reader can open, or null. */
function linkFor(userId, { reach, side, request, id }) {
  const costing = reach.costing.has(userId) ? `/costing/requests?focus=${id}` : null;
  const sales = reach.sales.has(userId) && request.lead_id
    ? `/sales/leads/${request.lead_id}?request=${request.quote_request_id}` : null;
  return side === "SALES" ? sales || costing : costing || sales;
}

/** Who may open which side: a grant, or the CEO, who passes every check without one. */
async function reachOf(client) {
  const { recipientsWithPermission, roleCodeRecipients } = require("../../notification/notification.repo");
  const costing = await recipientsWithPermission(client, events.COSTING_MODULE, "view");
  const sales = await recipientsWithPermission(client, events.SALES_MODULE, "view");
  const ceo = await roleCodeRecipients(client, ["CEO"]);
  return { costing: new Set([...costing, ...ceo]), sales: new Set([...sales, ...ceo]) };
}

/** The people among these who may open Sales' side, and everyone who may work on it. */
async function salesAmong(client, userIds) {
  const { sales } = await reachOf(client);
  return (userIds || []).filter((u) => u && sales.has(u));
}
const salesTeam = (client) => require("../../notification/notification.repo").recipientsWithPermission(client, events.SALES_MODULE, "edit");

/**
 * Which telling of the email this reader gets. "told" is for a colleague Sales
 * wanted to know (nobody asks them to price it), and for whoever hears that a
 * costing is ready without being the one who can quote from it.
 */
function variantFor({ kind, url, info, again }) {
  if (kind === "REQUESTED" && info) return "told";
  if (kind === "PRICED" && !(url || "").startsWith("/sales/")) return "told";
  if (kind === "PRICED" && again) return "again";
  return null;
}

/** The active accounts among these ids, by name, once each, never the person acting. */
async function recipientsAmong(client, userIds, actorId) {
  const wanted = [...new Set((userIds || []).filter(Boolean))].filter((u) => u !== actorId);
  if (!wanted.length) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, COALESCE(full_name, email) AS name FROM ${id}app_user WHERE user_id = ANY($1::uuid[]) AND status = 'ACTIVE'`,
    [wanted],
  );
  const active = new Map(rows.map((r) => [r.user_id, r]));
  return wanted.filter((u) => active.has(u)).map((u) => active.get(u));
}

/**
 * A direct message from the person who acted. True when it was posted. Their
 * first conversation is made here, and a conversation is never saved without a
 * name: the app gives it the other person's, and so does this.
 */
async function postDirect(client, { from, to, name, body, id }) {
  const comms = require("../../smartcomm/smartcomm.service");
  try {
    const dm = await comms.createChannel(client, { data: { kind: "DIRECT", name, member_ids: [to] }, actor: { user_id: from } });
    // The bell has already told them: a second one for the same sentence is noise.
    await comms.postMessage(client, { groupId: dm.group_id, body, actor: { user_id: from }, notifyMembers: false });
    return true;
  } catch (err) {
    logger.error({ err, costing_request_id: id, user_id: to }, "[costing-request] chat message not sent");
    return false;
  }
}

/** The bell. True when this person now has it. */
async function ring(client, { to, kind, id, title, body, url, rowId, about, again }) {
  const { notify } = require("../../notification/notification.service");
  try {
    const bell = await notify(client, {
      userId: to, eventTypeKey: KINDS[kind].event, title, body, entityRef: "costing_request:" + id, about,
      ...(url ? { url } : {}),
      // One telling, one bell. A second reminder, or a second approval, is a telling of its own.
      dedupeKey: `${KINDS[kind].key}:${id}:${to}${kind === "REMINDER" || again ? `:${rowId}` : ""}`,
    });
    return Boolean(bell);
  } catch (err) {
    logger.error({ err, costing_request_id: id, user_id: to }, "[costing-request] notice not sent");
    return false;
  }
}

/**
 * Write down who is about to be told. Separate from `send` so Remind can do it
 * under the request's lock: two people pressing at once then make one reminder.
 */
async function open(client, { row, kind, userIds, actorId = null }) {
  const people = await recipientsAmong(client, userIds, actorId);
  const names = new Map(people.map((p) => [p.user_id, p.name]));
  const rows = await repo.insertNotices(client, { id: row.costing_request_id, kind, userIds: [...names.keys()], sentBy: actorId });
  return rows.map((r) => ({ ...r, name: names.get(r.user_id) }));
}

/**
 * Ring and write to each of them. Call it OUTSIDE a transaction. `forInfo` are
 * the ones among them who are only being kept informed.
 */
async function send(client, { row, request, kind, notices, actorId = null, chat = true, forInfo = [], again = false }) {
  if (!notices.length) return [];
  const { isSandboxClient } = require("../../smartcomm/smartcomm.env");
  const id = row.costing_request_id;
  const about = nameOf(request);
  const title = about ? `${KINDS[kind].title}: ${about}` : KINDS[kind].title;
  const due = momentText(row.due_at, await timezoneOf(client));
  const { dueSays = "Needed by", side } = KINDS[kind];
  const salesNext = again ? KINDS[kind].salesAgain : KINDS[kind].salesNext;
  const facts = kind === "WITHDRAWN" ? [] : [due && `${dueSays} ${due}`, row.note && `Note: ${row.note}`].filter(Boolean);
  const reach = await reachOf(client);
  const canChat = chat && Boolean(actorId) && !isSandboxClient(client);
  const out = [];
  for (const n of notices) {
    const url = linkFor(n.user_id, { reach, side, request, id });
    const lines = salesNext && url && url.startsWith("/sales/") ? [...facts, salesNext] : facts;
    const bell = await ring(client, {
      to: n.user_id, kind, id, title, body: lines.join("\n") || null, url, rowId: n.costing_request_notice_id, again,
      about: { actorUserId: actorId, variant: variantFor({ kind, url, info: forInfo.includes(n.user_id), again }) },
    });
    const posted = canChat
      ? await postDirect(client, { from: actorId, to: n.user_id, name: n.name, id, body: [title, ...lines, url].filter(Boolean).join("\n") })
      : false;
    if (bell || posted) await repo.markNotice(client, n.costing_request_notice_id, { bell, chat: posted });
    out.push({ ...n, bell, chat: posted });
  }
  return out;
}

/** Tell them, and keep who was told. Never throws: the act is already done. `userIds` may be the work of finding them. */
async function tell(client, { row, request, kind, userIds, alsoTell = [], actorId = null, chat = true, again = false }) {
  try {
    const people = typeof userIds === "function" ? await userIds() : userIds;
    const notices = await open(client, { row, kind, userIds: [...people, ...alsoTell], actorId });
    const forInfo = alsoTell.filter((u) => !people.includes(u));
    return await send(client, { row, request, kind, notices, actorId, chat, forInfo, again });
  } catch (err) {
    logger.error({ err, costing_request_id: row.costing_request_id, kind }, "[costing-request] nobody was told");
    return [];
  }
}

module.exports = { KINDS, open, send, tell, salesAmong, salesTeam, linkFor, momentText, nameOf };
