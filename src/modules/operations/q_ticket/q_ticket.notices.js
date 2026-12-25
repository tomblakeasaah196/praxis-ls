/**
 * Who hears that something was written on a client's query (owner, 25/12/2026).
 *
 * A query is opened against a file, in the client portal or by a colleague who
 * took the call, and everybody answers in one thread. Until then nothing on it
 * reached anybody: `q_ticket.raised` and `q_ticket.replied` were written to the
 * event log, and a client's question waited for somebody to open the file.
 *
 *   A COLLEAGUE'S answer or internal note is a note like any other (notify-note.js):
 *   the bell and the phone, and an email for whoever it names with an @.
 *
 *   WHAT THE CLIENT WROTE is client activity, as their messages and documents are:
 *   the same switch in Preferences, whose email is on (notify-client-team.js).
 *
 * The person in charge of the file is told, with whoever answered on the thread
 * before. A file nobody is in charge of, or whose person has left, must not lose
 * a client's question: it goes to that client's people, the one list everything
 * else they send goes to (account_manager.service `audience`). Sales cannot open
 * an operations file on most teams, and a bell that leads to one is hidden from
 * whoever cannot (notification.access.js), so those of them get the client's
 * words without the link, to pass on.
 *
 * Best effort, in a savepoint: the query is saved whether or not anybody hears.
 */
"use strict";

const repo = require("./q_ticket.repo");
const { tellNote, worded, EMAIL_WINDOW_SECONDS } = require("../../../shared/notifications/notify-note");
const { guarded } = require("../../../shared/notifications/record-label");
const { readersOf, NOTE_MODULES } = require("../../../shared/people/readers");

const urlOf = (ticket) => `/operations/files/${ticket.dossier_id}?tab=queries`;

/** An answer the client will read, or a note only the team sees. */
async function tellReply(client, { ticket, body, internal, actor = {} }) {
  await tellNote(client, {
    moduleKey: NOTE_MODULES.q_ticket, entityRef: `q_ticket:${ticket.q_ticket_id}`, url: urlOf(ticket),
    title: ticket.subject, text: body, actorId: actor.user_id || null,
    on: (await guarded(client, () => repo.peopleOn(client, ticket.q_ticket_id))) || [],
    // An answer is addressed to the client: an @ in it is not somebody's name.
    ...(internal ? {} : { named: [], variant: "ANSWER" }),
  });
}

/**
 * The client asked, or wrote back. `actor` is the colleague who wrote it down for
 * them, and is not told; without one it came from the portal.
 */
async function tellClientWrote(client, { ticket, eventTypeKey, body, actor = {} }) {
  await guarded(client, async () => {
    const can = async (ids) => (await readersOf(client, NOTE_MODULES.q_ticket, { ids })).map((r) => r.user_id);
    let opens = await can(await repo.peopleOn(client, ticket.q_ticket_id));
    let others = [];
    if (!opens.length) {
      const clientId = await repo.clientOf(client, ticket.dossier_id);
      const { all } = clientId ? await require("../../master/client_master/account_manager.service").audience(client, { clientId }) : { all: [] };
      opens = await can(all);
      others = all.filter((u) => !opens.includes(u));
    }
    const entityRef = `q_ticket:${ticket.q_ticket_id}`;
    const about = { title: ticket.subject, actorUserId: actor.user_id || null, ...(actor.user_id ? { variant: "STAFF" } : {}) };
    const alert = await worded(client, { key: eventTypeKey, entityRef, about, text: String(body || "").trim() });
    const send = async (ids, where) => {
      const to = ids.filter((u) => u !== actor.user_id);
      if (!to.length) return;
      await require("../../notification/notification.service").notifyMany(client, to, {
        eventTypeKey, ...alert, ...where,
        category: "clients",
        pushTag: `note:${entityRef}`,
        renotify: true,
        confirmCommitted: true,
        emailOnceEvery: { key: entityRef, seconds: EMAIL_WINDOW_SECONDS },
      });
    };
    await send(opens, { entityRef, url: urlOf(ticket) });
    await send(others, { entityRef: null, url: null, about: { ...alert.about, ref: entityRef } });
  });
}

module.exports = { tellReply, tellClientWrote };
