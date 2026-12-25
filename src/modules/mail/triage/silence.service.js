/**
 * Forty-eight hours of silence (MAI-09, owner 23/12/2026).
 *
 * The Care Business Partner asked for it in the mail survey, both ways round:
 *
 *   · we wrote to a client and they have not answered: the person who wrote is
 *     told, with a follow-up to send;
 *   · a client wrote and nobody here has answered: the person who should is told.
 *
 * ── WHAT KEEPS IT FROM BECOMING NOISE ───────────────────────────────────────
 *
 * On 25 Nov 2026 connecting one mailbox sent its owner 100+ notifications in
 * minutes (sla.service header). So:
 *
 *   1. ONLY CLIENTS AND LEADS: the conversation is filed under one, or under a
 *      file and that client's own people are on it. Never a newsletter, never a
 *      carrier's notice.
 *   2. ONLY A FRESH SILENCE: the last message is between 48 hours and seven days
 *      old. Mail imported or filed later never comes back as a reminder.
 *   3. ONCE PER SILENCE, held by an `email_followup` row, and never beside a
 *      reminder somebody set on the conversation themselves.
 *   4. IN OFFICE HOURS. Friday's silence is Monday morning's reminder.
 *   5. ONE SUMMARY when several fall due together.
 *
 * Like every follow-up, it reminds a person and never sends mail (Q24).
 */
"use strict";

const world = require("../binding/binding.world");
const sla = require("./sla.service");
const clock = require("./sla-clock");
const notify = require("../../notification/notification.service");
const { getSetting } = require("../../../shared/config/settings");
const { logger } = require("../../../config/logger");

const HOURS = 48;
const OLDEST_DAYS = 7;
const OPENS = 8;
const CLOSES = 18;
/** More than this for one person at once is a summary, not a list of alerts. */
const ONE_BY_ONE = 3;
const NOTE = "AUTO_48H";

/**
 * Conversations whose last message to or from the outside is the last word.
 *
 * $1 now, $2 hours, $3 days, $4 our addresses, $5 our domains. A colleague's
 * answer inside the conversation is not an answer to the client, and forwarding
 * it to a colleague is not writing to them, so only mail that crosses the
 * company's edge counts.
 */
const OUTSIDE = (address) => `(NOT lower(${address}::text) = ANY($4::text[]) AND NOT split_part(lower(${address}::text), '@', 2) = ANY($5::text[]))`;
const SILENT = `
  SELECT t.email_thread_id, t.subject, last.email_message_id, last.message_id_header, last.direction, last.received_at,
         COALESCE(
           CASE WHEN last.direction = 'OUT' THEN (SELECT u.user_id FROM app_user u WHERE u.user_id = last.origin_user_id AND u.status = 'ACTIVE') END,
           (SELECT u.user_id FROM app_user u WHERE u.user_id = t.assigned_user_id AND u.status = 'ACTIVE'),
           (SELECT u.user_id FROM app_user u WHERE u.user_id = c.owner_user_id AND c.kind = 'PERSONAL' AND u.status = 'ACTIVE'),
           (SELECT u.user_id FROM email_message mo JOIN app_user u ON u.user_id = mo.origin_user_id AND u.status = 'ACTIVE'
             WHERE mo.email_thread_id = t.email_thread_id ORDER BY mo.received_at DESC LIMIT 1)
         ) AS user_id,
         ARRAY(SELECT mm.user_id FROM email_connection_member mm JOIN app_user u ON u.user_id = mm.user_id AND u.status = 'ACTIVE'
                WHERE mm.email_connection_id = t.email_connection_id AND mm.member_role = 'MANAGER' AND mm.revoked_at IS NULL) AS managers,
         COALESCE(cm.name, l.company_name, l.contact_name) AS company
    FROM email_thread t
    JOIN email_connection c ON c.email_connection_id = t.email_connection_id AND c.status <> 'ARCHIVED'
    LEFT JOIN dossier_visible d ON t.entity_ref = 'dossier:' || d.dossier_id::text
    LEFT JOIN lead l ON t.entity_ref = 'lead:' || l.lead_id::text
    LEFT JOIN client_master cm ON cm.client_id = COALESCE(d.client_id, l.client_id)
                               OR t.entity_ref = 'client:' || cm.client_id::text
    JOIN LATERAL (
      SELECT m.email_message_id, m.message_id_header, m.direction, m.received_at, m.origin_user_id
        FROM email_message m
       WHERE m.email_thread_id = t.email_thread_id AND m.folder NOT IN ('TRASH', 'SPAM', 'DRAFTS')
         AND CASE WHEN m.direction = 'IN' THEN ${OUTSIDE("m.from_address")}
                  ELSE EXISTS (SELECT 1 FROM unnest(m.to_address) AS a(address) WHERE ${OUTSIDE("a.address")}) END
       ORDER BY m.received_at DESC LIMIT 1) last ON true
   WHERE t.entity_ref ~ '^(client|lead|dossier):'
     AND t.work_status = 'OPEN' AND t.stream IS DISTINCT FROM 'SYSTEM'
     AND t.last_message_at > $1::timestamptz - make_interval(days => $3)
     AND last.received_at <= $1::timestamptz - make_interval(hours => $2)
     AND last.received_at > $1::timestamptz - make_interval(days => $3)
     AND (d.dossier_id IS NULL OR t.participants && ARRAY(
           SELECT x.email::citext FROM (SELECT cm.email::text AS email
             UNION SELECT cc.email::text FROM client_contact cc WHERE cc.client_id = cm.client_id) x WHERE x.email IS NOT NULL))
     AND NOT EXISTS (SELECT 1 FROM email_followup f
                      WHERE f.email_thread_id = t.email_thread_id
                        AND (f.status = 'PENDING' OR (f.status = 'FIRED' AND f.created_at > last.received_at)))
   ORDER BY last.received_at
   LIMIT 200`;

const waitingOnThem = (r) => r.direction === "OUT";

/** What one silence says. The company is named; an unnamed one is "The client". */
function words(r, hours) {
  const who = r.company || "The client";
  const subject = String(r.subject || "").trim().slice(0, 120);
  return waitingOnThem(r)
    ? { title: `${who} has not answered for ${hours} hours`, body: `Your email ${subject ? `«${subject}»` : "with no subject"} has no answer yet. Open it to send a follow-up.` }
    : { title: `${who} is waiting for an answer`, body: `Nobody has answered ${subject ? `«${subject}»` : "an email with no subject"} for ${hours} hours.` };
}

/** Several at once: how many of each, and who. */
function summary(rows) {
  const names = [...new Set(rows.map((r) => r.company).filter(Boolean))];
  const theirs = rows.filter(waitingOnThem).length;
  const ours = rows.length - theirs;
  const more = names.length - 6;
  return {
    title: `${rows.length} client conversations are waiting`,
    body: [
      theirs === 1 ? "1 email of yours has no answer." : theirs ? `${theirs} emails of yours have no answer.` : null,
      ours === 1 ? "1 client email waits for your answer." : ours ? `${ours} client emails wait for your answer.` : null,
      names.length ? `Clients: ${names.slice(0, 6).join(", ")}${more > 0 ? `, and ${more} more` : ""}.` : null,
    ].filter(Boolean).join(" "),
  };
}

/** The same silence as the email says it (shared/notifications/mail/words.js), in the reader's language. */
const about = (r, hours) => ({
  variant: waitingOnThem(r) ? "NO_ANSWER" : "WAITING",
  client: r.company || null,
  title: r.subject || null,
  count: hours,
});

/** How many conversations one email lists. */
const LISTED = 8;
/** One of several: who, about what, and whose turn it is, as `[English, French]`. */
function listed(r) {
  const who = [r.company, r.subject].filter(Boolean).join(", ");
  return waitingOnThem(r)
    ? [`${who || "A client"}: no answer from them`, `${who || "Un client"}\u00a0: pas de réponse de leur part`]
    : [`${who || "A client"}: waiting for your answer`, `${who || "Un client"}\u00a0: attend votre réponse`];
}

async function sweep(client, { now = new Date() } = {}) {
  const setting = (await getSetting(client, "mail", "reply_reminder", {})) || {};
  const hours = setting.hours === undefined || setting.hours === null ? HOURS : Number(setting.hours);
  if (!(hours > 0)) return { reminded: 0, skipped: "off" };

  const cal = await sla.calendar(client);
  const tz = (cal.hours[0] && cal.hours[0].timezone) || undefined;
  const local = sla.localClock(now, tz);
  const open = !cal.hours.length ? local.weekday <= 5 : cal.hours.some((h) => Number(h.day_of_week) === local.weekday);
  if (!open || local.hour < OPENS || local.hour >= CLOSES || clock.isHoliday(now, cal.holidays, tz)) {
    return { reminded: 0, skipped: "office closed" };
  }

  const own = await world.ours(client);
  const { rows } = await client.query(SILENT, [now, Math.round(hours), OLDEST_DAYS, own.addresses, own.domains]);

  const perPerson = new Map();
  const told = new Set();
  for (const r of rows) {
    const people = r.user_id ? [r.user_id] : r.managers || [];
    for (const userId of people) {
      // One email that reached two of our mailboxes is two conversations here
      // and one silence to the person who reads both.
      const key = `${userId}:${r.message_id_header || r.email_message_id}`;
      // The row is written first: it is what stops the next sweep, so a
      // reminder that then fails to go out is lost, not repeated for ever.
      await client.query(
        `INSERT INTO email_followup (email_thread_id, user_id, kind, due_at, note, status)
         VALUES ($1, $2, 'NO_REPLY', $3, $4, 'FIRED')`,
        [r.email_thread_id, userId, now, NOTE],
      );
      if (told.has(key)) continue;
      told.add(key);
      if (!perPerson.has(userId)) perPerson.set(userId, []);
      perPerson.get(userId).push(r);
    }
  }

  let reminded = 0;
  for (const [userId, mine] of perPerson) {
    const one = mine.length <= ONE_BY_ONE;
    const messages = one
      ? mine.map((r) => ({
        ...words(r, Math.round(hours)),
        about: about(r, Math.round(hours)),
        entityRef: `email_thread:${r.email_thread_id}`,
        url: `/comms/mail?thread=${r.email_thread_id}${waitingOnThem(r) ? "&followup=1" : ""}`,
        dedupeKey: `SILENCE:${r.email_message_id}:${userId}`,
      }))
      : [{ ...summary(mine), about: { variant: "SEVERAL", count: mine.length, items: mine.slice(0, LISTED).map(listed) }, url: "/comms/mail", dedupeKey: `SILENCE:${local.date}:${local.hour}:${userId}` }];
    for (const m of messages) {
      try {
        await notify.notify(client, { userId, eventTypeKey: "mail.followup.due", ...m });
        reminded += 1;
      } catch (err) {
        logger.warn({ err, userId }, "[mail] 48-hour reminder not delivered");
      }
    }
  }
  return { reminded, conversations: rows.length };
}

module.exports = { sweep, words, summary, HOURS, NOTE };
