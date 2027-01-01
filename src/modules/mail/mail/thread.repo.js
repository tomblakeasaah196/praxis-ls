/**
 * SQL for the thread/message model.
 *
 * Split from mail.repo.js, which keeps the connection and identity access it has
 * always had. This file owns conversations, messages, per-user state, folders and
 * labels — the things 10731 and 10732 introduced.
 *
 * ── EVERY citext[] READ IS CAST TO text[] — THIS IS NOT OPTIONAL ────────────
 *
 * `participants`, `to_address` and `cc_address` are `citext[]`, which buys
 * case-insensitive comparison on addresses. The cost is that node-postgres has
 * no type parser for it: `citext` comes from an extension, so its array OID is
 * not one of the built-ins pg knows how to decode, and it hands back the RAW
 * POSTGRES LITERAL as a string — `"{a@b.cm,c@d.cm}"` — instead of an array.
 *
 * Nothing complains. The row looks fine in a log. Then the first `.filter` or
 * `.join` on it throws, and because these feed the inbox list, one uncast
 * SELECT takes down the entire Mailbox screen behind an error boundary. That is
 * exactly what happened after PR-1A shipped.
 *
 * So: `::text[]` on every read of one of these columns, including inside
 * `SELECT t.*`, where the cast is appended as a same-named column because
 * Postgres allows the duplicate and node-postgres keeps the LAST one. Writes
 * need no cast — pg sends a JS array as `text[]` and Postgres coerces it going
 * in. `scripts/check-citext-arrays.js` fails the build on a read that forgets.
 *
 * ── ONE PLACE DECIDES WHAT A USER MAY SEE ───────────────────────────────────
 *
 * `accessibleConnections` is the single predicate for "which mailboxes is this
 * person allowed to read" — their own personal one, plus every shared or
 * delegated mailbox they hold a live grant on. Every list, get, search and count
 * in this file goes through it. A second copy of that rule is a leak, so there
 * is not one.
 */
"use strict";

const { updateOne, getById } = require("../../../shared/db/query-helpers");
const { atomically } = require("../../../shared/db/tx");
const visibility = require("../triage/visibility");
const { asSystem } = require("../../../shared/db/viewer");
const { UNKNOWN_SENDER } = require("./sender");
const setAside = require("./set-aside");

/**
 * The name Praxis knows an address by, as a scalar subquery over the SQL
 * expression `expr`, or NULL.
 *
 * For a sender whose mail carries no display name (`log1@cvci-export.com`):
 * the owner's rule, 21 Dec 2026, is "if the address belongs to anyone in our
 * system, use the name we have for them; if not, the full address", because a
 * bare "log1" reads as nobody. The person before the company: a colleague,
 * then a client's or supplier's contact, then the client or supplier record,
 * then a lead, then the mailbox itself: mail from our own `operations@` reads
 * "Operations", and from a colleague's connected mailbox, the colleague
 * (MAI-05). Last, the address the app itself sends from, which is often no
 * mailbox at all: its name is the one in Email Setup. Matched
 * case-insensitively, as `knownParty` is, on the
 * `lower(email)` indexes of 10736 and 15630.
 */
const partyNameOf = (expr) => `(
  SELECT k.n FROM (
    SELECT e.full_name AS n, 1 AS r FROM employee e
     WHERE lower(e.email) = lower(${expr}::text) AND e.is_active
    UNION ALL
    SELECT au.full_name, 2 FROM app_user au WHERE au.email = ${expr}::citext
    UNION ALL
    SELECT cc.name, 3 FROM client_contact cc
     WHERE lower(cc.email) = lower(${expr}::text) AND cc.is_active
    UNION ALL
    SELECT sc.name, 4 FROM supplier_contact sc
     WHERE lower(sc.email) = lower(${expr}::text) AND sc.is_active
    UNION ALL
    SELECT cm.name, 5 FROM client_master cm
     WHERE lower(cm.email) = lower(${expr}::text) AND cm.is_active
    UNION ALL
    SELECT sm.name, 6 FROM supplier_master sm
     WHERE lower(sm.email) = lower(${expr}::text) AND sm.is_active
    UNION ALL
    SELECT COALESCE(NULLIF(btrim(l.contact_name), ''), l.company_name), 7 FROM lead l
     WHERE lower(l.email) = lower(${expr}::text)
    UNION ALL
    SELECT CASE WHEN mb.kind = 'PERSONAL' THEN COALESCE(ow.full_name, mb.display_name) ELSE mb.display_name END, 8
      FROM email_connection mb LEFT JOIN person_seen ow ON ow.user_id = mb.owner_user_id
     WHERE mb.email_address = ${expr}::citext
    UNION ALL
    SELECT st.value ->> 'from_name', CASE st.section WHEN 'email' THEN 9 ELSE 10 END FROM setting st
     WHERE ((st.section = 'email' AND st.key = 'default') OR (st.section = 'website_messages' AND st.key = 'delivery'))
       AND lower(COALESCE(st.value ->> 'from', st.value ->> 'from_address')) = lower(${expr}::text)
  ) k
  WHERE NULLIF(btrim(k.n), '') IS NOT NULL
  ORDER BY k.r LIMIT 1)`;

/**
 * ── AND THE SECOND PREDICATE: PER-THREAD VISIBILITY (PR-5 §9.5) ─────────────
 *
 * `accessible` answers "which MAILBOXES may this person open".
 * `vis` answers the finer question "which THREADS inside those mailboxes may
 * they see" — Private / Team / Company. They are different rules and both are
 * required: a colleague can legitimately hold a grant on a shared mailbox and
 * still have no business reading a thread its owner marked Private.
 *
 * The predicate is defined ONCE, in `../triage/visibility.js`, and applied here
 * at every read: list, get, stream counts, label-apply and the CRM timeline.
 * `tests/security/mail-visibility-wiring.test.js` asserts each of those call
 * sites still carries it, because the failure mode is silent — a query that
 * drops the clause returns MORE rows, never an error, and every unit test that
 * exercises the predicate directly keeps passing while the product leaks.
 *
 * Every query using it must have `email_connection` joined as `c`, since
 * PRIVATE resolves through `c.owner_user_id`.
 */
const vis = (n) => visibility.clause(`$${n}`);

/**
 * ── THE TRIAGE FIELDS, UNDER THE NAMES THE CLIENT READS ─────────────────────
 *
 * `TriageBar` renders the SLA due line, who holds the composer lock, and the
 * assignee's name. Every one of those was `undefined` at runtime, for two
 * separate reasons, and neither produced an error — the bar just quietly drew
 * nothing and offered "Claim this" on a thread somebody had already claimed.
 *
 *   · `listThreads` selected an explicit column list that included none of the
 *     §9.2 columns at all. The whole triage bar was blank in the list.
 *   · `getThread` uses `SELECT t.*`, so it returned the columns — under their
 *     DATABASE names. `assigned_user_id`, `first_response_due_at` and
 *     `sla_breached_at` are not `assigned_to`, `sla_due_at` and `sla_breached`,
 *     and an optional field that never arrives is indistinguishable in TypeScript
 *     from one that is legitimately absent.
 *
 * Neither the client tests nor the server tests could see it: the client mocks
 * the API, so it was asserting my invented shape against my invented shape.
 * `scripts/check-response-contract.js` is what caught it, which is exactly the
 * job it exists to do.
 *
 * Defined once and shared by both queries, because the bar renders from the
 * list AND from the detail, and the two disagreeing is how this started.
 *
 * The lock join is deliberately `expires_at > now()` — an expired lock is not a
 * lock. §9.2 is emphatic that it is advisory, and showing "Thierry is writing a
 * reply" twenty minutes after Thierry closed his laptop is worse than showing
 * nothing.
 */
const TRIAGE_COLUMNS = `
            t.assigned_user_id AS assigned_to,
            au.full_name       AS assigned_to_name,
            t.work_status,
            t.visibility,
            t.first_response_due_at AS sla_due_at,
            (t.sla_breached_at IS NOT NULL) AS sla_breached,
            lk.user_id    AS locked_by,
            lu.full_name  AS locked_by_name,
            lk.expires_at AS lock_expires_at`;

const TRIAGE_JOINS = `
       LEFT JOIN person_seen au ON au.user_id = t.assigned_user_id
       LEFT JOIN email_thread_lock lk
              ON lk.email_thread_id = t.email_thread_id AND lk.expires_at > now()
       LEFT JOIN person_seen lu ON lu.user_id = lk.user_id`;

/**
 * The mailboxes this user may read, as a scalar subquery. Inlined rather than
 * fetched because it belongs inside the same plan as the query that uses it —
 * fetching a list of ids and passing it back in turns one query into two and
 * grows unbounded with the number of shared mailboxes.
 */
const ACCESSIBLE = `(
  SELECT c.email_connection_id FROM email_connection c
   WHERE c.status <> 'ARCHIVED'
     AND ( (c.kind = 'PERSONAL' AND c.owner_user_id = $USER)
        OR c.owner_user_id = $USER
        OR EXISTS (SELECT 1 FROM email_connection_member m
                    WHERE m.email_connection_id = c.email_connection_id
                      AND m.user_id = $USER AND m.revoked_at IS NULL) )
)`;
const accessible = (n) => ACCESSIBLE.replace(/\$USER/g, `$${n}`);

/**
 * The caller ($1) has not read a message of conversation `t`, in `folder` when
 * one is named. No state row is unread too: nobody has opened it.
 *
 * One definition, for the list's Unread filter and for the numbers in the rail
 * (MLB-04): the button says 7, so the list behind it holds 7. The unread message
 * is the one that has to be in the folder. Asked as two questions, "has a message
 * in the Inbox" and "has an unread message", a conversation read in the Inbox
 * with an unread copy in Sent or Spam was listed as unread Inbox mail.
 */
const hasUnread = (folder = null) => `EXISTS (
          SELECT 1 FROM email_message mr
           WHERE mr.email_thread_id = t.email_thread_id
             ${folder ? `AND mr.folder = ${folder}` : ""}
             AND NOT EXISTS (SELECT 1 FROM email_message_state sr
                              WHERE sr.email_message_id = mr.email_message_id AND sr.user_id = $1 AND sr.is_read))`;

/* ── Threads ──────────────────────────────────────────────────────────────── */

/**
 * The orders the list can be put in (MAI-03), over the whole folder: the list
 * loads more by asking for a longer one, so the order is the database's.
 *
 * A subject sorts without its `Re:` and `Tr:`, or every answer would sit under
 * R. VIP comes first only in the default order, newest first: in a list
 * arranged by sender, a name out of its place reads as a fault.
 */
const SUBJECT_KEY = "lower(btrim(regexp_replace(COALESCE(t.subject, ''), '^\\s*((re|fw|fwd|tr|rép|aw|wg)\\s*(\\[\\d+\\])?\\s*:\\s*)+', '', 'i')))";
const NEWEST = "t.last_message_at DESC";
const ORDER = {
  date: { desc: `t.is_vip DESC, ${NEWEST}`, asc: "t.last_message_at ASC" },
  from: { key: "lower(COALESCE(last.last_sender_name, last.last_from_address::text))", first: "asc" },
  to: { key: "lower(last_to.name)", first: "asc" },
  subject: { key: SUBJECT_KEY, first: "asc" },
  attachment: { desc: `t.has_attachment DESC, ${NEWEST}`, asc: `t.has_attachment ASC, ${NEWEST}` },
};

/** Only the words above reach the SQL; anything else is the default order. */
function orderBy(sort, dir) {
  const o = Object.prototype.hasOwnProperty.call(ORDER, String(sort)) ? ORDER[sort] : ORDER.date;
  const way = dir === "asc" || dir === "desc" ? dir : o.first || "desc";
  return o.key ? `NULLIF(${o.key}, '') ${way.toUpperCase()} NULLS LAST, ${NEWEST}` : o[way];
}

/**
 * Start a list arranged by name or subject at a letter: "press B and it goes to
 * B" (the owner's CEO, 22/12/2026). The database compares by the same rule it
 * sorts by, so É stands with E, and the letters after it follow.
 */
function startsAt(sort, dir, letter, add) {
  const o = Object.prototype.hasOwnProperty.call(ORDER, String(sort)) ? ORDER[sort] : null;
  if (!o || !o.key || !/^[a-z]$/.test(letter || "")) return null;
  if ((dir || o.first) === "asc") return `NULLIF(${o.key}, '') >= ${add(letter)}`;
  // Z to A: from the last name of that letter, which is before the next one.
  return letter === "z" ? null : `NULLIF(${o.key}, '') < ${add(String.fromCharCode(letter.charCodeAt(0) + 1))}`;
}

/**
 * The longest list a request may ask for. "Load older" asks for a longer one each
 * time, so this is also where it stops: at 200 it left somebody with 350 unread
 * emails looking at 200 of them, and the rail saying 350 (MLB-04).
 */
const MOST_ROWS = 1000;

/** The words of a person's own name, which is what somebody types after an @. */
const namesOf = (client, userId) =>
  client.query("SELECT full_name FROM app_user WHERE user_id = $1", [userId])
    .then(({ rows }) => String((rows[0] && rows[0].full_name) || "").split(/[^\p{L}]+/u).filter((w) => w.length > 2));

/**
 * The inbox list.
 *
 * Read state is computed per user here rather than stored on the thread, because
 * "unread for me" is the whole point of the model: two people looking at the same
 * shared mailbox must see different counts from the same rows.
 */
async function listThreads(client, userId, q = {}) {
  const p = [userId];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  const where = [`t.email_connection_id IN ${accessible(1)}`, vis(1)];

  if (q.connectionId) where.push(`t.email_connection_id = ${add(q.connectionId)}`);
  if (q.threadId) where.push(`t.email_thread_id = ${add(q.threadId)}`);
  if (q.stream) where.push(`t.stream = ${add(q.stream)}`);
  if (q.vip) where.push("t.is_vip");
  if (q.entityRef) where.push(`t.entity_ref = ${add(q.entityRef)}`);
  // citext[], so the match is case-insensitive without lower() defeating the
  // column's own comparison. Still inside `accessible(1)` and `vis(1)` above:
  // a filter can only ever narrow what this caller may already read.
  if (q.participant) where.push(`${add(q.participant)}::citext = ANY(t.participants)`);
  const folder = q.folder ? add(q.folder) : null;
  if (folder) {
    where.push(`EXISTS (SELECT 1 FROM email_message m2 WHERE m2.email_thread_id = t.email_thread_id AND m2.folder = ${folder})`);
  }
  if (q.hasAttachment) where.push("t.has_attachment");
  if (q.before) where.push(`t.last_message_at < ${add(q.before)}`);
  if (q.after) where.push(`t.last_message_at > ${add(q.after)}`);
  if (q.from && q.from.length) {
    where.push(`EXISTS (SELECT 1 FROM email_message m3 WHERE m3.email_thread_id = t.email_thread_id
                         AND m3.from_address::text ILIKE ANY (${add(q.from.map((f) => `%${f}%`))}))`);
  }
  if (q.to && q.to.length) {
    where.push(`EXISTS (SELECT 1 FROM email_message m4 WHERE m4.email_thread_id = t.email_thread_id
                         AND array_to_string(m4.to_address::text[], ' ') ILIKE ANY (${add(q.to.map((f) => `%${f}%`))}))`);
  }
  if (q.subject && q.subject.length) {
    for (const s of q.subject) where.push(`t.subject ILIKE ${add(`%${s}%`)}`);
  }
  if (q.client) {
    // `client:` binds by NAME against the entity the thread is bound to. It is
    // deliberately not a participant match: a client whose accounting address
    // is cc'd on someone else's thread has not sent that mail. A lead counts:
    // the company is one before it is the other.
    const name = add(`%${q.client}%`);
    where.push(`t.entity_ref IN (SELECT 'client:' || cm.client_id::text FROM client_master cm WHERE cm.name ILIKE ${name}
                                  UNION SELECT 'lead:' || l.lead_id::text FROM lead l WHERE l.company_name ILIKE ${name})`);
  }
  // The conversations of one record: linked to it, or with its people on them.
  if (q.concerning) {
    const refs = add(q.concerning.refs || []);
    where.push(`(t.entity_ref = ANY(${refs}::text[]) OR t.participants && ${add(q.concerning.addresses || [])}::text[]::citext[])`);
  }
  if (q.theirsAlone) where.push(visibility.theirsAlone("$1"));
  // Only what a reply can be written in: not a draft of its own, nor thrown away.
  if (q.toAnswer) {
    where.push(`EXISTS (SELECT 1 FROM email_message m WHERE m.email_thread_id = t.email_thread_id AND ${READABLE})`);
  }
  if (q.tsquery) {
    // THE QUERY IS FOLDED TOO, with the same function that folded the document.
    //
    // 10733 stores `Déclaration` as the token `declaration`. Without folding
    // here, a user typing the word the way it is actually spelled in French —
    // with the accent — produces the token `déclaration`, which matches nothing.
    // The half of the corpus that most needs accent handling is exactly the half
    // that would have been broken, and it fails silently: no error, no results,
    // indistinguishable from "there is no such mail".
    const found = [`EXISTS (SELECT 1 FROM email_message m5 WHERE m5.email_thread_id = t.email_thread_id
                         AND m5.search_tsv @@ to_tsquery('simple', unaccent_safe(${add(q.tsquery)})))`];
    // Or the words name a record (MAI-10): a client, a lead, a reference, a
    // container. Then the mail about it is what was meant, whatever its text.
    const about = q.about || {};
    if (about.refs && about.refs.length) found.push(`t.entity_ref = ANY(${add(about.refs)}::text[])`);
    if (about.addresses && about.addresses.length) found.push(`t.participants && ${add(about.addresses)}::text[]::citext[]`);
    where.push(`(${found.join(" OR ")})`);
  }
  // Somebody wrote "@Estelle" to this reader, in an email as Outlook does or in
  // a note on the conversation. The word index finds the emails with the name
  // in them; the pattern then asks for the @ in front of it, which an address
  // (estelle@…, name@estelle.cm) never has. Only the start of the email is
  // read: what its writer typed, not a mention quoted from an older one.
  if (q.mentioned) {
    const noted = "EXISTS (SELECT 1 FROM mention mn WHERE mn.mentioned_user_id = $1 AND mn.context_ref = 'email_thread:' || t.email_thread_id::text)";
    const names = (q.myNames || []).filter((n) => /^\p{L}{3,}$/u.test(n));
    const plain = names.map((n) => n.normalize("NFD").replace(/\p{M}/gu, ""));
    where.push(names.length
      ? `(${noted} OR t.email_thread_id IN (SELECT mm.email_thread_id FROM email_message mm
                       WHERE mm.search_tsv @@ to_tsquery('simple', ${add([...new Set(plain)].join(" | ").toLowerCase())})
                         ${q.connectionId ? `AND mm.email_connection_id = ${add(q.connectionId)}` : ""}
                         AND left(mm.body_text, 4000) ~* ${add(`(^|[\\s(>,;:])@(${[...new Set([...names, ...plain])].join("|")})\\M`)}))`
      : noted);
  }
  const from = startsAt(q.sort, q.dir, q.startsAt, add);
  if (from) where.push(from);
  // Unread and starred are per user, so they filter on the state rows.
  if (q.unread === true) where.push(hasUnread(folder));
  if (q.unread === false) where.push(`NOT ${hasUnread(folder)}`);
  if (q.starred) {
    where.push(`EXISTS (SELECT 1 FROM email_message m8 JOIN email_message_state s8 ON s8.email_message_id = m8.email_message_id
                         WHERE m8.email_thread_id = t.email_thread_id AND s8.user_id = $1 AND s8.is_starred)`);
  }

  // Whose message the row speaks for: the newest one somebody really wrote. An
  // unfinished draft, or one deleted in another program (it comes back with no
  // sender), is not a word in the conversation: 41 rows read "Unknown sender"
  // for it (MAI-17). In Drafts, the draft is what the reader is looking for.
  const lastWord = (m) => (q.folder === "DRAFTS"
    ? `${m}.received_at DESC`
    : `(${m}.folder IS NOT DISTINCT FROM 'DRAFTS' OR ${m}.from_address = '${UNKNOWN_SENDER}'), ${m}.received_at DESC`);

  const limit = add(Math.min(Math.max(Number(q.limit) || 50, 1), MOST_ROWS));
  const { rows } = await client.query(
    `SELECT t.email_thread_id, t.email_connection_id, t.thread_key, t.subject,
            t.participants::text[] AS participants,
            t.message_count, t.has_attachment, t.stream, t.stream_reason, t.is_vip, t.entity_ref,
            t.first_message_at, t.last_message_at,
            c.email_address AS mailbox_address, c.kind AS mailbox_kind,
            (SELECT count(*) FROM email_message mu
              WHERE mu.email_thread_id = t.email_thread_id
                AND NOT EXISTS (SELECT 1 FROM email_message_state su
                                 WHERE su.email_message_id = mu.email_message_id
                                   AND su.user_id = $1 AND su.is_read))::int AS unread_count,
            EXISTS (SELECT 1 FROM email_message ms JOIN email_message_state ss ON ss.email_message_id = ms.email_message_id
                     WHERE ms.email_thread_id = t.email_thread_id AND ss.user_id = $1 AND ss.is_starred) AS is_starred,
            (SELECT m9.body_preview FROM email_message m9
              WHERE m9.email_thread_id = t.email_thread_id ORDER BY ${lastWord("m9")} LIMIT 1) AS preview,
            (SELECT m10.from_address FROM email_message m10
              WHERE m10.email_thread_id = t.email_thread_id ORDER BY ${lastWord("m10")} LIMIT 1) AS last_from,
            -- The name the other side signs with, so the list reads "Estelle Ngo Bikai", not "estelle.ngobikai".
            (SELECT m11.from_name FROM email_message m11
              WHERE m11.email_thread_id = t.email_thread_id AND m11.direction = 'IN' AND m11.from_name IS NOT NULL
              ORDER BY m11.received_at DESC LIMIT 1) AS last_from_name,
            -- WHO WROTE LAST (MBX-02, owner decision 16 Dec 2026): the row names
            -- the writer of the newest message, as Outlook does. Our side is
            -- "You" when the reader sent it (in Praxis, or with their own
            -- mailbox anywhere else), otherwise the colleague who sent it.
            last.last_direction, last.last_sender_name, last_to.name AS last_to_name,
            (last.last_direction = 'OUT' AND (last.last_origin_user_id = $1
              OR (last.last_origin_user_id IS NULL AND c.kind = 'PERSONAL' AND c.owner_user_id = $1))) AS last_sender_is_me,
            ${TRIAGE_COLUMNS.trim()}
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
       LEFT JOIN LATERAL (
         -- The name their mail carried, else the colleague who sent it from
         -- Praxis, else the name our records have for the address (owner,
         -- 21 Dec 2026). COALESCE stops at the first name, so the records are
         -- only looked up for a sender who sent none. Ours too: mail sent from
         -- operations@ in another program names nobody (MAI-05).
         SELECT ml.direction AS last_direction, ml.origin_user_id AS last_origin_user_id,
                ml.from_address AS last_from_address, ml.to_address::text[] AS last_to_address,
                COALESCE(NULLIF(btrim(ml.from_name), ''), ul.full_name,
                         ${partyNameOf("ml.from_address")}) AS last_sender_name
           FROM email_message ml
           LEFT JOIN person_seen ul ON ul.user_id = ml.origin_user_id
          WHERE ml.email_thread_id = t.email_thread_id
          ORDER BY ${lastWord("ml")} LIMIT 1) last ON true
       -- Who the newest message was written to, by name, only for a list
       -- arranged by it: no other list draws it, and it is a lookup per row.
       LEFT JOIN LATERAL (
         SELECT COALESCE(${partyNameOf("last.last_to_address[1]")}, last.last_to_address[1]::text) AS name
          WHERE ${q.sort === "to" ? "true" : "false"}) last_to ON true
       ${TRIAGE_JOINS.trim()}
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy(q.sort, q.dir)}
      LIMIT ${limit}`,
    p,
  );
  return rows;
}

/** One conversation with every message on it, in order. */
async function getThread(client, userId, threadId) {
  const { rows: head } = await client.query(
    // `t.*` first, then the aliases — a later same-named column wins in
    // node-postgres, so the client-facing names below override the raw ones
    // rather than colliding with them.
    `SELECT t.*, t.participants::text[] AS participants,
            c.email_address AS mailbox_address, c.kind AS mailbox_kind,
            ${TRIAGE_COLUMNS.trim()}
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
       ${TRIAGE_JOINS.trim()}
      WHERE t.email_thread_id = $2 AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}`,
    [userId, threadId],
  );
  if (!head[0]) return null;
  const { rows: messages } = await client.query(
    `SELECT m.email_message_id, m.direction, m.folder, m.from_address, m.from_name,
            m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            -- Only on what this mailbox sent: nobody else ever receives a Bcc.
            CASE WHEN m.direction = 'OUT' THEN m.bcc_address::text[] END AS bcc_address,
            m.subject, m.body_html, m.body_text, m.body_preview,
            m.received_at, m.has_attachment, m.sent_via, m.origin_send_point,
            -- body_policy tells the pane a stored body predates 14410 and can
            -- be repaired on open; auth_verdict feeds the verdict pill and the
            -- image-trust rule. Never body_html_original: it is not rendered.
            m.body_policy, m.auth_verdict,
            u.full_name AS origin_user_name,
            -- What the reader shows beside an address that came with no name.
            CASE WHEN NULLIF(btrim(m.from_name), '') IS NULL THEN ${partyNameOf("m.from_address")} END AS from_party_name,
            COALESCE(s.is_read, false) AS is_read, COALESCE(s.is_starred, false) AS is_starred
       FROM email_message m
       LEFT JOIN email_message_state s ON s.email_message_id = m.email_message_id AND s.user_id = $1
       LEFT JOIN person_seen u ON u.user_id = m.origin_user_id
      WHERE m.email_thread_id = $2
      ORDER BY m.received_at`,
    [userId, threadId],
  );
  return { ...head[0], messages, names: await namesByAddress(client, messages) };
}

/**
 * The name behind each address of a conversation, for its To, Cc and Bcc lines
 * (MAI-01): what their own mail calls them in this conversation, else what our
 * records do. An address nobody knows is left out, and shown as it is.
 */
async function namesByAddress(client, messages) {
  const names = {};
  for (const m of messages) {
    const name = String(m.from_name || "").trim();
    if (name && !name.includes("@")) names[String(m.from_address).toLowerCase()] = name;
  }
  const wanted = [...new Set(messages.flatMap((m) => [m.to_address, m.cc_address, m.bcc_address]).flatMap((l) => l || [])
    .map((a) => String(a).toLowerCase()))].filter((a) => !names[a]).slice(0, 100);
  if (!wanted.length) return names;
  const { rows } = await client.query(
    `SELECT a.address, ${partyNameOf("a.address")} AS name FROM unnest($1::text[]) AS a(address)`,
    [wanted],
  );
  for (const r of rows) if (r.name) names[r.address] = r.name;
  return names;
}

/**
 * The ONE read that skips both predicates — break-glass (§9.5), and nothing else.
 *
 * It is named `Unrestricted` rather than given an `{ all: true }` option on
 * `getThread`, so that a grep for what bypasses visibility returns exactly one
 * function and its call sites. `tests/security/mail-visibility-wiring.test.js`
 * asserts that the only caller is the CEO-gated break-glass route, which writes
 * the `immutable_ledger` row before it reads.
 */
async function getThreadUnrestricted(client, threadId) {
  const { rows: head } = await client.query(
    `SELECT t.*, t.participants::text[] AS participants,
            c.email_address AS mailbox_address, c.kind AS mailbox_kind
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.email_thread_id = $1`,
    [threadId],
  );
  if (!head[0]) return null;
  const { rows: messages } = await client.query(
    `SELECT m.email_message_id, m.direction, m.folder, m.from_address, m.from_name,
            m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            m.subject, m.body_html, m.body_text, m.body_preview, m.received_at,
            m.has_attachment, m.sent_via, m.origin_send_point, m.body_policy,
            CASE WHEN NULLIF(btrim(m.from_name), '') IS NULL THEN ${partyNameOf("m.from_address")} END AS from_party_name
       FROM email_message m
      WHERE m.email_thread_id = $1
      ORDER BY m.received_at`,
    [threadId],
  );
  return { ...head[0], messages };
}

const getThreadById = (client, id) => getById(client, "email_thread", "email_thread_id", id);
const updateThread = (client, id, patch) => updateOne(client, "email_thread", "email_thread_id", id, patch);

/**
 * Upsert a conversation on (connection, thread_key) and return it.
 *
 * `visibility` is set on INSERT from the mailbox (`visibility.initialFor`): a
 * shared mailbox's mail is born TEAM, a personal one's PRIVATE. Leaving it to
 * the column default made every shared mailbox private to whoever connected
 * it. The conflict clause leaves it alone: a later message never re-files a
 * conversation.
 */
const upsertThread = (client, row) =>
  client.query(
    `INSERT INTO email_thread
       (email_connection_id, thread_key, subject, participants, message_count, has_attachment,
        stream, stream_reason, is_vip, entity_ref, first_message_at, last_message_at, visibility)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, ${visibility.initialFor("$1")})
     ON CONFLICT (email_connection_id, thread_key) DO UPDATE
        SET subject          = COALESCE(email_thread.subject, EXCLUDED.subject),
            -- UNIONED, not overwritten. Every other field on this clause is
            -- written defensively — COALESCE, OR, LEAST, GREATEST — because a
            -- later message must not clobber what the conversation already
            -- knows. Participants was the one exception, and it is the field
            -- that most obviously has to accumulate: the upsert runs with only
            -- THIS message's addresses, so an assignment dropped everyone who
            -- had written earlier. A thread would end up listing whoever spoke
            -- last, which is exactly the "who is in this?" question the column
            -- exists to answer.
            --
            -- DISTINCT over citext folds case, so Client@Maersk.CM and
            -- client@maersk.cm collapse to one — the reason the column is
            -- citext in the first place. Sorted for a stable order.
            participants     = ARRAY(
              SELECT DISTINCT p FROM unnest(email_thread.participants || EXCLUDED.participants) AS p
               ORDER BY p),
            has_attachment   = email_thread.has_attachment OR EXCLUDED.has_attachment,
            first_message_at = LEAST(email_thread.first_message_at, EXCLUDED.first_message_at),
            last_message_at  = GREATEST(email_thread.last_message_at, EXCLUDED.last_message_at),
            -- entity_ref and stream are decided once, on the first message. A
            -- later message must not silently re-file a conversation somebody
            -- has already bound or corrected.
            entity_ref       = COALESCE(email_thread.entity_ref, EXCLUDED.entity_ref)
      RETURNING *, participants::text[] AS participants`,
    [row.email_connection_id, row.thread_key, row.subject || null, row.participants || [],
     row.message_count || 0, row.has_attachment === true, row.stream || "HUMAN",
     row.stream_reason || null, row.is_vip === true, row.entity_ref || null,
     row.first_message_at || new Date(), row.last_message_at || new Date()],
  ).then((r) => r.rows[0]);

/** Recount after an insert, so message_count is derived and cannot drift. */
const refreshThreadCounts = (client, threadId) =>
  client.query(
    `UPDATE email_thread t
        SET message_count  = agg.n,
            has_attachment = agg.att,
            last_message_at = COALESCE(agg.last, t.last_message_at),
            first_message_at = COALESCE(agg.first, t.first_message_at)
       FROM (SELECT count(*)::int AS n, COALESCE(bool_or(has_attachment), false) AS att,
                    max(received_at) AS last, min(received_at) AS first
               FROM email_message WHERE email_thread_id = $1) agg
      WHERE t.email_thread_id = $1
      RETURNING t.message_count`,
    [threadId],
  ).then((r) => r.rows[0] || null);

/* ── Messages ─────────────────────────────────────────────────────────────── */

/**
 * Dedup-insert. Returns null when the message was already stored.
 *
 * `duplicate_of` stores it as the second copy of an email that is here already
 * (second-copy.service.js): in no conversation, so nothing shows or counts it,
 * and still the row its id is found under when the folder is read again.
 *
 * Anything else is refused without its conversation (set-aside.js).
 */
const insertMessage = async (client, row) => {
  const at = setAside.place(row);
  return client.query(
    `INSERT INTO email_message
       (email_thread_id, email_connection_id, email_identity_id, external_message_id, message_id_header,
        direction, folder, provider_folder, from_address, from_name, to_address, cc_address,
        subject, body_html, body_text, body_preview, in_reply_to, references_header,
        size_bytes, has_attachment, sent_via, origin_user_id, origin_send_point, received_at,
        body_html_original, body_policy, thread_index, thread_index_guid, bcc_address,
        duplicate_of, set_aside_thread_id, set_aside_reason, set_aside_at, alt_message_ids)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,
        $30::uuid, $31::uuid, $32, CASE WHEN $32::text IS NOT NULL THEN now() END, $33::text[])
     ON CONFLICT (email_connection_id, external_message_id) WHERE external_message_id IS NOT NULL DO NOTHING
     RETURNING email_message_id, email_thread_id, received_at`,
    [at.threadId, row.email_connection_id, row.email_identity_id || null,
     row.external_message_id || null, row.message_id_header || null,
     row.direction || "IN", row.folder || "INBOX", row.provider_folder || null,
     row.from_address || UNKNOWN_SENDER, row.from_name || null,
     row.to_address || [], row.cc_address || [],
     row.subject || null, row.body_html || null, row.body_text || null,
     String(row.body_text || row.body_preview || "").slice(0, 500),
     row.in_reply_to || null, row.references_header || null,
     row.size_bytes || null, row.has_attachment === true,
     row.sent_via || null, row.origin_user_id || null, row.origin_send_point || null,
     row.received_at || new Date(),
     row.body_html_original || null, Number.isInteger(row.body_policy) ? row.body_policy : null,
     row.thread_index || null, row.thread_index_guid || null, row.bcc_address || [],
     row.duplicate_of || null, at.asideFrom, at.reason, row.alt_message_ids || null],
  ).then((r) => r.rows[0] || null);
};

/**
 * A sent message copied into a conversation of ANOTHER mailbox, files included
 * (MAI-14). The copy has no server id: it exists only here, so moving or
 * deleting that conversation never looks for it on a mail server, and its
 * sender stays the mailbox it really left from. One copy per conversation.
 *
 * Bcc is left out: the other mailbox has readers of its own, and a person copied
 * in secret would be named to all of them. The sender's own copy keeps it.
 */
async function copyMessageInto(client, messageId, thread) {
  const { rows } = await client.query(
    `INSERT INTO email_message
       (email_thread_id, email_connection_id, email_identity_id, message_id_header, direction, folder,
        from_address, from_name, to_address, cc_address, subject, body_html, body_html_original,
        body_policy, body_text, body_preview, in_reply_to, references_header, size_bytes, has_attachment,
        sent_via, origin_user_id, origin_send_point, received_at, thread_index, thread_index_guid)
     SELECT $2, $3, $4, m.message_id_header, m.direction, m.folder,
            m.from_address, m.from_name, m.to_address::text[], m.cc_address::text[], m.subject, m.body_html, m.body_html_original,
            m.body_policy, m.body_text, m.body_preview, m.in_reply_to, m.references_header, m.size_bytes,
            EXISTS (SELECT 1 FROM email_attachment a WHERE a.email_message_id = m.email_message_id AND a.disposition = 'attachment'),
            m.sent_via, m.origin_user_id, m.origin_send_point, m.received_at, m.thread_index, m.thread_index_guid
       FROM email_message m
      WHERE m.email_message_id = $1
        AND NOT EXISTS (SELECT 1 FROM email_message o
                         WHERE o.email_thread_id = $2 AND o.message_id_header = m.message_id_header)
     RETURNING email_message_id, origin_user_id`,
    [messageId, thread.email_thread_id, thread.email_connection_id, thread.email_identity_id || null],
  );
  if (!rows[0]) return null;
  await client.query(
    `INSERT INTO email_attachment
       (email_message_id, vault_id, filename, content_type, size_bytes, direction, disposition, content_id, checksum_sha256, created_by)
     SELECT $2, vault_id, filename, content_type, size_bytes, direction, disposition, content_id, checksum_sha256, created_by
       FROM email_attachment WHERE email_message_id = $1 ORDER BY created_at`,
    [messageId, rows[0].email_message_id],
  );
  return rows[0];
}

const getMessage = (client, userId, id) =>
  client.query(
    `SELECT m.*, m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            m.bcc_address::text[] AS bcc_address,
            COALESCE(s.is_read,false) AS is_read, COALESCE(s.is_starred,false) AS is_starred
       FROM email_message m
       LEFT JOIN email_message_state s ON s.email_message_id = m.email_message_id AND s.user_id = $1
      WHERE m.email_message_id = $2 AND m.email_connection_id IN ${accessible(1)}`,
    [userId, id],
  ).then((r) => r.rows[0] || null);

/**
 * The mail server holds two of an email a program filed twice (16420), and
 * Praxis shows one. What is done to the one is done to both, or the other is
 * left behind in Outlook. `second_copy` marks it, so that it is not counted.
 */
const onThread = (param) =>
  `(m.email_thread_id = ${param} OR m.duplicate_of IN (SELECT k.email_message_id FROM email_message k WHERE k.email_thread_id = ${param}))`;

const moveThread = (client, userId, threadId, folder) =>
  client.query(
    `UPDATE email_message m SET folder = $3
      WHERE ${onThread("$2")} AND m.email_connection_id IN ${accessible(1)}
      RETURNING m.email_message_id, m.external_message_id, m.provider_folder, (m.duplicate_of IS NOT NULL) AS second_copy`,
    [userId, threadId, folder],
  ).then((r) => r.rows);

/* ── Per-user state ───────────────────────────────────────────────────────── */

/**
 * Mark every message on a thread read (or unread) FOR THIS USER only. Answers how
 * many it changed: opening an email that was read already changes none.
 */
const setThreadRead = (client, userId, threadId, isRead = true) =>
  client.query(
    `INSERT INTO email_message_state (email_message_id, user_id, is_read, read_at)
     SELECT m.email_message_id, $1, $3, CASE WHEN $3 THEN now() ELSE NULL END
       FROM email_message m
      WHERE m.email_thread_id = $2 AND m.email_connection_id IN ${accessible(1)}
     ON CONFLICT (email_message_id, user_id)
     DO UPDATE SET is_read = EXCLUDED.is_read, read_at = EXCLUDED.read_at
      WHERE email_message_state.is_read <> EXCLUDED.is_read
      RETURNING email_message_id`,
    [userId, threadId, isRead],
  ).then((r) => r.rows.length);

const setThreadStarred = (client, userId, threadId, isStarred = true) =>
  client.query(
    `INSERT INTO email_message_state (email_message_id, user_id, is_starred)
     SELECT m.email_message_id, $1, $3 FROM email_message m
      WHERE m.email_thread_id = $2 AND m.email_connection_id IN ${accessible(1)}
     ON CONFLICT (email_message_id, user_id) DO UPDATE SET is_starred = EXCLUDED.is_starred
      RETURNING email_message_id`,
    [userId, threadId, isStarred],
  ).then((r) => r.rows.length);

/**
 * Seed read state for a newly synced message, for everyone who can see it.
 *
 * `isRead` is what the mail server says. It used to be ignored and every synced
 * message started unread, which was invisible while a sync only brought in new
 * mail and is not once a first sync reads a whole Sent or Archive folder: ten
 * years of mail somebody read long ago would arrive as ten thousand unread.
 */
const seedStateForMembers = (client, messageId, connectionId, { isRead = false } = {}) =>
  client.query(
    `INSERT INTO email_message_state (email_message_id, user_id, is_read, read_at)
     SELECT $1, u.user_id, $3, CASE WHEN $3 THEN now() ELSE NULL END FROM (
       SELECT c.owner_user_id AS user_id FROM email_connection c
        WHERE c.email_connection_id = $2 AND c.owner_user_id IS NOT NULL
       UNION
       SELECT m.user_id FROM email_connection_member m
        WHERE m.email_connection_id = $2 AND m.revoked_at IS NULL
     ) u
     ON CONFLICT (email_message_id, user_id) DO NOTHING`,
    [messageId, connectionId, isRead === true],
  );

/**
 * A message the mailbox's owner read somewhere else (Outlook, the Gmail app).
 * Personal mailboxes only: on a shared one, "read on the server" says that
 * somebody read it, not that each member did, and marking it read for all of
 * them would hide it from the colleague who has not.
 *
 * Answers `true` when that left the owner nothing unread in the conversation.
 */
const markReadForOwner = async (client, messageId, connectionId) => {
  const { rows } = await client.query(
    `INSERT INTO email_message_state (email_message_id, user_id, is_read, read_at)
     SELECT $1, c.owner_user_id, true, now()
       FROM email_connection c
      WHERE c.email_connection_id = $2 AND c.kind = 'PERSONAL' AND c.owner_user_id IS NOT NULL
     ON CONFLICT (email_message_id, user_id) DO UPDATE
        SET is_read = true, read_at = COALESCE(email_message_state.read_at, now())
      WHERE NOT email_message_state.is_read
     RETURNING user_id`,
    [messageId, connectionId],
  );
  if (!rows.length) return false;
  const left = await client.query(
    `SELECT 1 FROM email_message m JOIN email_message o ON o.email_thread_id = m.email_thread_id
      WHERE m.email_message_id = $1 AND NOT EXISTS (
        SELECT 1 FROM email_message_state s
         WHERE s.email_message_id = o.email_message_id AND s.user_id = $2 AND s.is_read) LIMIT 1`,
    [messageId, rows[0].user_id],
  );
  return left.rows.length === 0;
};

/**
 * Every message on a thread with what the mail server knows it by.
 *
 * `getThread` is the reading pane's read and deliberately carries neither the
 * provider id nor the folder, so the server calls that were handed its messages
 * (mark read, move) skipped every one of them on `!m.external_message_id`: a
 * move or a read in Praxis never reached Outlook, Gmail or the IMAP server.
 */
const messagesForServer = (client, threadId) =>
  client.query(
    `SELECT m.email_message_id, m.external_message_id, m.provider_folder, m.folder
       FROM email_message m WHERE ${onThread("$1")} AND m.external_message_id IS NOT NULL`,
    [threadId],
  ).then((r) => r.rows);

/** After a server move: where the message is now, and its id if the server changed it. */
const setMessageLocation = (client, messageId, { providerPath = null, externalMessageId = null } = {}) =>
  client.query(
    `UPDATE email_message
        SET provider_folder = COALESCE($2, provider_folder),
            external_message_id = CASE
              WHEN $3::text IS NULL OR $3 = external_message_id THEN external_message_id
              WHEN EXISTS (SELECT 1 FROM email_message o
                            WHERE o.email_connection_id = email_message.email_connection_id
                              AND o.external_message_id = $3) THEN external_message_id
              ELSE $3 END
      WHERE email_message_id = $1`,
    [messageId, providerPath, externalMessageId],
  );

/** The stored copy of a provider message, if there is one. */
const findMessageByExternal = (client, connectionId, externalMessageId) =>
  client.query(
    `SELECT email_message_id, email_thread_id, folder, provider_folder, direction, message_id_header, set_aside_reason
       FROM email_message WHERE email_connection_id = $1 AND external_message_id = $2`,
    [connectionId, externalMessageId],
  ).then((r) => r.rows[0] || null);

/**
 * A sent email takes the Message-ID the server filed it under, and keeps the
 * one we wrote in `alt_message_ids` (31/12/2026). What was sent for a record, a
 * document request for one, is remembered by OUR id; a reply names the
 * server's. Overwriting ours left nothing to join the two by, so a client's
 * answer was never recognised as the answer.
 */
const sentUnder = (id) => `
            alt_message_ids = CASE
              WHEN ${id}::text IS NULL OR message_id_header IS NULL OR message_id_header = ${id} THEN alt_message_ids
              ELSE ARRAY(SELECT DISTINCT i FROM unnest(COALESCE(alt_message_ids, '{}') || message_id_header) AS i
                          WHERE i <> '' AND i <> ${id} ORDER BY i) END,
            message_id_header = COALESCE(${id}, message_id_header)`;

/**
 * Correct the Message-ID recorded for something Praxis sent (MBX-05): the one
 * the provider sent under, which a reply names. Only ever for our own mail.
 */
const setSentMessageId = (client, messageId, messageIdHeader) =>
  client.query(
    `UPDATE email_message SET ${sentUnder("$2")}
      WHERE email_message_id = $1 AND direction = 'OUT'
        AND message_id_header IS DISTINCT FROM $2`,
    [messageId, messageIdHeader],
  ).then((r) => r.rowCount);

/**
 * Put a stored message where the mail server now says it is.
 *
 * `refresh` carries the message's content when it is coming OUT of Drafts: a
 * draft is saved over and over before it is sent, so the stored copy is
 * whatever it said at the first sync that saw it, not what was sent.
 */
const relocateMessage = (client, messageId, { folder, providerPath = null, direction = null, refresh = null }) =>
  client.query(
    `UPDATE email_message
        SET folder = $2,
            provider_folder = COALESCE($3, provider_folder),
            direction = COALESCE($4, direction),
            subject = CASE WHEN $5 THEN $6 ELSE subject END,
            body_html = CASE WHEN $5 THEN $7 ELSE body_html END,
            body_html_original = CASE WHEN $5 THEN $8 ELSE body_html_original END,
            body_text = CASE WHEN $5 THEN $9 ELSE body_text END,
            body_preview = CASE WHEN $5 THEN left(COALESCE($9, ''), 500) ELSE body_preview END,
            to_address = CASE WHEN $5 THEN $10::citext[] ELSE to_address END,
            cc_address = CASE WHEN $5 THEN $11::citext[] ELSE cc_address END,
            received_at = CASE WHEN $5 THEN COALESCE($12, received_at) ELSE received_at END
      WHERE email_message_id = $1
      RETURNING email_message_id, email_thread_id`,
    [messageId, folder, providerPath, direction, Boolean(refresh),
     refresh ? refresh.subject || null : null,
     refresh ? refresh.body_html || null : null,
     refresh ? refresh.body_html_original || null : null,
     refresh ? refresh.body_text || null : null,
     refresh ? refresh.to_address || [] : [],
     refresh ? refresh.cc_address || [] : [],
     refresh ? refresh.received_at || null : null],
  ).then((r) => r.rows[0] || null);

/**
 * The row Praxis wrote when it SENT this message, if the server's Sent copy is
 * arriving under an id that row does not carry.
 *
 * A copy of an answer sent from another mailbox (`copyMessageInto`) has no server
 * copy here to wait for, so it is never the one adopted.
 *
 * Matched on what both copies are guaranteed to share: the Message-ID when the
 * provider kept ours, otherwise the subject, a recipient, and a send time
 * within ten minutes. Only rows Praxis wrote itself (no `provider_folder`) and
 * only outbound, so an incoming reply with the same subject is never taken.
 * The nearest in time wins when two fit.
 */
const adoptLocalSend = (client, connectionId, { externalMessageId, messageIdHeader, subject, to, receivedAt, providerPath }) =>
  client.query(
    `UPDATE email_message SET external_message_id = $2, provider_folder = $7,${sentUnder("$3")}
      WHERE email_message_id = (
        SELECT m.email_message_id FROM email_message m
         WHERE m.email_connection_id = $1 AND m.direction = 'OUT' AND m.provider_folder IS NULL
           AND m.external_message_id IS DISTINCT FROM $2
           AND NOT (m.external_message_id IS NULL AND m.from_address IS DISTINCT FROM
                    (SELECT c.email_address FROM email_connection c WHERE c.email_connection_id = $1))
           AND (
             ($3::text IS NOT NULL AND m.message_id_header = $3)
             OR (lower(COALESCE(m.subject, '')) = lower(COALESCE($4, ''))
                 AND m.to_address && $5::citext[]
                 AND m.received_at BETWEEN $6::timestamptz - interval '10 minutes'
                                       AND $6::timestamptz + interval '10 minutes')
           )
         ORDER BY ($3::text IS NOT NULL AND m.message_id_header = $3) DESC,
                  abs(extract(epoch FROM (m.received_at - $6::timestamptz)))
         LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM email_message o WHERE o.email_connection_id = $1 AND o.external_message_id = $2)
      RETURNING email_message_id, email_thread_id`,
    [connectionId, externalMessageId, messageIdHeader || null, subject || null, to || [],
     receivedAt || new Date(), providerPath || null],
  ).then((r) => r.rows[0] || null);

/**
 * A copy stored by the inbox-only Microsoft adapter, under a mutable id that
 * `translateExternalIds` could not move. Those rows carry the literal
 * `provider_folder = 'INBOX'` the old adapter wrote, which no Microsoft folder
 * id ever is, and an exact `received_at`, `from` and subject together are not
 * something two different messages share.
 */
const adoptLegacyCopy = (client, connectionId, { externalMessageId, from, subject, receivedAt, providerPath }) =>
  client.query(
    `UPDATE email_message SET external_message_id = $2, provider_folder = $6
      WHERE email_message_id = (
        SELECT m.email_message_id FROM email_message m
         WHERE m.email_connection_id = $1 AND m.provider_folder = 'INBOX'
           AND m.external_message_id IS DISTINCT FROM $2
           AND m.received_at = $5::timestamptz
           AND lower(m.from_address) = lower($3)
           AND COALESCE(m.subject, '') = COALESCE($4, '')
         LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM email_message o WHERE o.email_connection_id = $1 AND o.external_message_id = $2)
      RETURNING email_message_id, email_thread_id`,
    [connectionId, externalMessageId, from || "", subject || null, receivedAt || null, providerPath || null],
  ).then((r) => r.rows[0] || null);

/**
 * Old ids → new ids, for one mailbox, in one statement. A new id some other row
 * already holds is skipped: that row is the message, and this one was a
 * duplicate the old ids had let in.
 */
const translateExternalIds = (client, connectionId, pairs) => {
  if (!pairs.length) return Promise.resolve(0);
  return client.query(
    `UPDATE email_message m SET external_message_id = t.new_id
       FROM unnest($2::text[], $3::text[]) AS t(old_id, new_id)
      WHERE m.email_connection_id = $1 AND m.external_message_id = t.old_id AND t.old_id <> t.new_id
        AND NOT EXISTS (SELECT 1 FROM email_message o
                         WHERE o.email_connection_id = $1 AND o.external_message_id = t.new_id)`,
    [connectionId, pairs.map((p) => p[0]), pairs.map((p) => p[1])],
  ).then((r) => r.rowCount || 0);
};

const externalIdsFor = (client, connectionId) =>
  client.query(
    "SELECT external_message_id FROM email_message WHERE email_connection_id = $1 AND external_message_id IS NOT NULL",
    [connectionId],
  ).then((r) => r.rows.map((x) => x.external_message_id));

/** A thread by id, only if it belongs to this mailbox. */
const threadInConnection = (client, threadId, connectionId) =>
  client.query(
    "SELECT * FROM email_thread WHERE email_thread_id = $1 AND email_connection_id = $2",
    [threadId, connectionId],
  ).then((r) => r.rows[0] || null);

/** A conversation by the key the sync gave it. */
const threadByKey = (client, connectionId, threadKey) =>
  client.query(
    "SELECT email_thread_id, thread_key FROM email_thread WHERE email_connection_id = $1 AND thread_key = $2",
    [connectionId, threadKey],
  ).then((r) => r.rows[0] || null);

/**
 * Nothing has been done to this thread by a person or a workflow, so a message
 * in it can move to its conversation and the thread can go. Anything that
 * hangs off a thread on purpose keeps it: a record link, an assignee, a status,
 * a label, a note, a follow-up, a share, a draft or a send written in it, a
 * certified copy, a lock. What is left (an AI summary, open binding suggestions) is a cache or
 * moves with the message.
 */
// Notes are asked about through their own module, the only reader of that
// table (mail-notes-containment.test.js). Required here, not at the top: it
// brings the notification stack, which a repo has no other use for.
const plainThread = () => `(t.entity_ref IS NULL AND t.assigned_user_id IS NULL AND t.work_status = 'OPEN'
  AND NOT EXISTS (SELECT 1 FROM email_thread_label x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT ${require("../binding/notes.service").threadHasNotesSql("t.email_thread_id")}
  AND NOT EXISTS (SELECT 1 FROM email_followup x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT EXISTS (SELECT 1 FROM email_thread_share x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT EXISTS (SELECT 1 FROM email_draft x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT EXISTS (SELECT 1 FROM email_send_queue x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT EXISTS (SELECT 1 FROM email_certified_copy x WHERE x.email_thread_id = t.email_thread_id)
  AND NOT EXISTS (SELECT 1 FROM email_thread_lock x WHERE x.email_thread_id = t.email_thread_id))`;

/**
 * Put one stored message in the conversation `threadKey` names (14430).
 *
 *   - Its thread already has that key: nothing to do.
 *   - The conversation has no thread yet: the message's thread BECOMES it, by
 *     its key alone. Nothing moves and nothing a person did to the thread is
 *     touched, and later replies join it. Only for a thread of one message:
 *     a thread holding other mail was keyed that way by its own headers.
 *   - The conversation has a thread: the message moves there, and its old
 *     thread goes, only if that old thread is PLAIN (see above), holds this
 *     one message, and is visible to the same people. Otherwise it is left
 *     exactly as it was.
 *
 * One transaction, with the conversation's thread locked, so two syncs cannot
 * both make a home for the same conversation.
 */
async function joinConversation(client, connectionId, { externalMessageId, threadKey }) {
  if (!externalMessageId || !threadKey) return null;
  const { rows } = await client.query(
    `SELECT m.email_message_id, t.email_thread_id, t.thread_key, t.message_count, t.visibility,
            m.from_address, m.to_address::text[] AS to_address, ${plainThread()} AS plain
       FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
      WHERE m.email_connection_id = $1 AND m.external_message_id = $2`,
    [connectionId, externalMessageId],
  );
  const cur = rows[0];
  if (!cur || cur.thread_key === threadKey) return null;

  return atomically(client, async () => {
    const { rows: homes } = await client.query(
      `SELECT email_thread_id, visibility FROM email_thread
        WHERE email_connection_id = $1 AND thread_key = $2 FOR UPDATE`,
      [connectionId, threadKey],
    );
    const home = homes[0];
    if (!home) {
      if (Number(cur.message_count) !== 1) return { joined: false, reason: "shared" };
      await client.query(
        "UPDATE email_thread SET thread_key = $2, updated_at = now() WHERE email_thread_id = $1",
        [cur.email_thread_id, threadKey],
      );
      return { joined: true, rekeyed: true };
    }
    if (!cur.plain) return { joined: false, reason: "kept" };
    if (Number(cur.message_count) !== 1) return { joined: false, reason: "shared" };
    if (home.visibility !== cur.visibility) return { joined: false, reason: "visibility" };

    await client.query(
      "UPDATE email_message SET email_thread_id = $2 WHERE email_message_id = $1",
      [cur.email_message_id, home.email_thread_id],
    );
    await client.query(
      "UPDATE email_binding_suggestion SET email_thread_id = $2 WHERE email_thread_id = $1",
      [cur.email_thread_id, home.email_thread_id],
    );
    // Its people join the conversation's, unioned as upsertThread does.
    await client.query(
      `UPDATE email_thread h
          SET participants = ARRAY(SELECT DISTINCT p FROM unnest(h.participants || $2::citext[]) AS p ORDER BY p),
              updated_at = now()
        WHERE h.email_thread_id = $1`,
      [home.email_thread_id, [cur.from_address, ...(cur.to_address || [])].filter(Boolean).map((a) => String(a).toLowerCase())],
    );
    await refreshThreadCounts(client, home.email_thread_id);
    await deleteThreadIfEmpty(client, cur.email_thread_id);
    return { joined: true, moved: true, into: home.email_thread_id };
  });
}

/* ── The Outlook rule (MBX-01, MBX-03) ────────────────────────────────────── */

/**
 * The stored messages of one mailbox related to an arriving one, for
 * `threading.pickConversation`: the messages it answers, the stored replies to
 * it or to the same messages, and its Thread-Index kin. `ids` is
 * `threading.lookupIds`. Newest first and capped: a conversation of thousands
 * is still answered by its latest few hundred.
 */
const conversationCandidates = (client, connectionId, ids = [], threadIndexGuid = null) => {
  if (!ids.length && !threadIndexGuid) return Promise.resolve([]);
  return client.query(
    `SELECT m.email_message_id, m.email_thread_id, m.message_id_header, m.external_message_id, m.alt_message_ids,
            m.in_reply_to, m.references_header, m.subject, m.thread_index_guid, m.thread_index, m.received_at
       FROM email_message m
      WHERE m.email_connection_id = $1 AND m.email_thread_id IS NOT NULL
        AND (m.message_id_header = ANY($2::text[]) OR m.external_message_id = ANY($2::text[])
             OR m.alt_message_ids && $2::text[] OR m.in_reply_to = ANY($2::text[]) OR m.references_header && $2::text[]
             OR ($3::text IS NOT NULL AND m.thread_index_guid = $3::text))
      ORDER BY m.received_at DESC
      LIMIT 300`,
    [connectionId, ids, threadIndexGuid],
  ).then((r) => r.rows);
};

/** The stored message a reply answers, for the headers Praxis writes (MBX-04). */
const replyParent = (client, connectionId, messageId) =>
  client.query(
    `SELECT email_message_id, email_thread_id, message_id_header, external_message_id, alt_message_ids,
            references_header, subject, thread_index
       FROM email_message WHERE email_message_id = $1 AND email_connection_id = $2`,
    [messageId, connectionId],
  ).then((r) => r.rows[0] || null);

/** Everything the re-sort reads for one mailbox: no bodies. */
async function resortSnapshot(client, connectionId) {
  const { rows: messages } = await client.query(
    `SELECT email_message_id, email_thread_id, message_id_header, external_message_id, alt_message_ids, in_reply_to,
            references_header, subject, thread_index_guid, received_at
       FROM email_message WHERE email_connection_id = $1 AND email_thread_id IS NOT NULL
      ORDER BY received_at, email_message_id`,
    [connectionId],
  );
  const { rows: threads } = await client.query(
    `SELECT t.email_thread_id, t.visibility, NOT ${plainThread()} AS worked
       FROM email_thread t WHERE t.email_connection_id = $1`,
    [connectionId],
  );
  return {
    messages,
    threads: new Map(threads.map((t) => [t.email_thread_id, { worked: t.worked === true, visibility: t.visibility }])),
  };
}

/**
 * These conversations hold other messages than they did: recounted, their
 * people recomputed, their subject taken from their first message again, and
 * their AI summary (a cache of the old contents) dropped. One left with no
 * message at all is recounted to zero and keeps its people and its subject.
 */
async function recomputeThreads(client, threadIds) {
  if (!threadIds.length) return;
  await client.query("DELETE FROM email_thread_summary WHERE email_thread_id = ANY($1::uuid[])", [threadIds]);
  await client.query(
    `UPDATE email_thread t
        SET message_count = agg.n, has_attachment = agg.att,
            first_message_at = agg.first, last_message_at = agg.last,
            participants = agg.people, subject = COALESCE(agg.subject, t.subject), updated_at = now()
       FROM (SELECT m.email_thread_id, count(*)::int AS n, bool_or(m.has_attachment) AS att,
                    min(m.received_at) AS first, max(m.received_at) AS last,
                    (array_agg(m.subject ORDER BY m.received_at, m.email_message_id))[1] AS subject,
                    ARRAY(SELECT DISTINCT lower(a)::citext FROM email_message p,
                                 unnest(ARRAY[p.from_address::text] || p.to_address::text[] || p.cc_address::text[]) AS a
                           WHERE p.email_thread_id = m.email_thread_id AND a <> '' ORDER BY 1) AS people
               FROM email_message m WHERE m.email_thread_id = ANY($1::uuid[])
              GROUP BY m.email_thread_id) agg
      WHERE t.email_thread_id = agg.email_thread_id`,
    [threadIds],
  );
  // The subject is shown without its `RE:`, as everywhere else.
  const { rows: subjects } = await client.query(
    "SELECT email_thread_id, subject FROM email_thread WHERE email_thread_id = ANY($1::uuid[])",
    [threadIds],
  );
  const { baseSubject } = require("./threading");
  for (const r of subjects) {
    const clean = baseSubject(r.subject) || null;
    if (clean !== r.subject) await client.query("UPDATE email_thread SET subject = $2 WHERE email_thread_id = $1", [r.email_thread_id, clean]);
  }
  await client.query(
    `UPDATE email_thread t SET message_count = 0, has_attachment = false, updated_at = now()
      WHERE t.email_thread_id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m.email_thread_id = t.email_thread_id)`,
    [threadIds],
  );
}

/**
 * Carry out `threading.planResort` for one mailbox, in one transaction.
 *
 * A conversation it starts copies its source's stream, VIP flag, visibility
 * and shares (who may see the mail is not "work", and nobody loses sight of a
 * message by it moving), and nothing else: no record link, label, note or
 * assignee (owner decision, 16 Dec 2026). A share on a message's old
 * conversation is added to the one it moves to, for the same reason. Every
 * move is written to email_rethread_move. Conversations it empties go; the
 * plan only empties ones nobody worked on. Every conversation it touched is
 * recounted, its people recomputed and its subject taken from its first
 * message again, and its AI summary (a cache of the old contents) dropped.
 */
async function applyResort(client, connectionId, plan) {
  if (!plan.moves.length) return { moved: 0, created: 0, removed: 0 };
  return atomically(client, async () => {
    const ids = new Map();
    for (const c of plan.created) {
      const { rows } = await client.query(
        `INSERT INTO email_thread
           (email_connection_id, thread_key, subject, participants, message_count, has_attachment,
            stream, stream_reason, is_vip, first_message_at, last_message_at, visibility)
         SELECT s.email_connection_id, 'c:' || COALESCE(m.message_id_header, m.external_message_id, m.email_message_id::text) || ':' || gen_random_uuid(),
                s.subject, '{}', 0, false, s.stream, s.stream_reason, s.is_vip, m.received_at, m.received_at, s.visibility
           FROM email_thread s, email_message m
          WHERE s.email_thread_id = $1 AND m.email_message_id = $2
         RETURNING email_thread_id`,
        [c.source, c.messages[0]],
      );
      ids.set(c.ref, rows[0].email_thread_id);
    }
    const to = (ref) => ids.get(ref) || ref;
    const messageIds = plan.moves.map((mv) => mv.message);
    const fromIds = plan.moves.map((mv) => mv.from);
    const toIds = plan.moves.map((mv) => to(mv.to));
    await client.query(
      `UPDATE email_message m SET email_thread_id = x.to_id
         FROM unnest($2::uuid[], $3::uuid[]) AS x(msg_id, to_id)
        WHERE m.email_message_id = x.msg_id AND m.email_connection_id = $1 AND m.email_thread_id IS NOT NULL`,
      [connectionId, messageIds, toIds],
    );
    await client.query(
      `INSERT INTO email_rethread_move (email_connection_id, email_message_id, from_thread_id, to_thread_id)
       SELECT $1, x.msg_id, x.from_id, x.to_id FROM unnest($2::uuid[], $3::uuid[], $4::uuid[]) AS x(msg_id, from_id, to_id)`,
      [connectionId, messageIds, fromIds, toIds],
    );
    await client.query(
      `INSERT INTO email_thread_share (email_thread_id, user_id, granted_by, granted_at)
       SELECT DISTINCT ON (x.to_id, sh.user_id) x.to_id, sh.user_id, sh.granted_by, sh.granted_at
         FROM unnest($1::uuid[], $2::uuid[]) AS x(from_id, to_id)
         JOIN email_thread_share sh ON sh.email_thread_id = x.from_id
       ON CONFLICT DO NOTHING`,
      [fromIds, toIds],
    );
    const touched = [...new Set([...fromIds, ...toIds])];
    await recomputeThreads(client, touched);
    let removed = 0;
    for (const t of plan.emptied) {
      const r = await deleteThreadIfEmpty(client, t);
      removed += (r && r.rowCount) || 0;
    }
    return { moved: plan.moves.length, created: plan.created.length, removed };
  });
}

const countConversations = (client, connectionId) =>
  client.query(
    `SELECT (SELECT count(*) FROM email_thread WHERE email_connection_id = $1)::int AS threads,
            (SELECT count(*) FROM email_message WHERE email_connection_id = $1 AND email_thread_id IS NOT NULL)::int AS messages`,
    [connectionId],
  ).then((r) => r.rows[0] || { threads: 0, messages: 0 });

/** A thread the dedup left empty: created for a message that turned out to be stored already. */
const deleteThreadIfEmpty = (client, threadId) =>
  client.query(
    `DELETE FROM email_thread t WHERE t.email_thread_id = $1
        AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m.email_thread_id = t.email_thread_id)`,
    [threadId],
  );

/* ── Folders ──────────────────────────────────────────────────────────────── */

/**
 * The mailbox a person means when they have not said which.
 *
 * The rail is mailbox-scoped — `listFolders` fails closed on a missing
 * connection id — so "no mailbox chosen" used to render as "no folders yet",
 * which reads as a broken sync rather than as an unmade choice. Nobody with one
 * mailbox should ever see that: their one mailbox IS the answer.
 *
 * The order is the order a person would give it:
 *   1. the one they marked default (`is_default`),
 *   2. their own personal address, which is the mailbox they own rather than
 *      one they were granted,
 *   3. a mailbox that is actually connected, over one that is broken or
 *      pending — a rail on a dead mailbox helps nobody,
 *   4. the oldest, so the answer is stable across calls.
 *
 * Scoped by the same `accessible` predicate as everything else here: this can
 * only ever resolve to a mailbox the caller may already open.
 */
const defaultConnectionFor = (client, userId) => {
  if (!userId) return Promise.resolve(null);
  return client.query(
    `SELECT c.email_connection_id
       FROM email_connection c
      WHERE c.email_connection_id IN ${accessible(1)}
      ORDER BY COALESCE(c.is_default, false) DESC,
               (c.kind = 'PERSONAL' AND c.owner_user_id = $1) DESC,
               (c.status = 'CONNECTED') DESC,
               c.created_at
      LIMIT 1`,
    [userId],
  ).then((r) => (r.rows[0] ? r.rows[0].email_connection_id : null));
};

const listFolders = (client, connectionId, userId = null) => {
  // P1A-2. A connection_id with no accessible-connection check enumerated
  // folder names and message counts for any mailbox in the tenant. Fail
  // closed: no caller, or no mailbox, is an empty rail — not a tenant-wide
  // listing and not a 403 that confirms the mailbox exists.
  if (!userId || !connectionId) return Promise.resolve([]);
  return client.query(
    // `unread_count`, spelled the same as in listThreads. The rail and the list
    // show the same number and the client should not have to remember which
    // endpoint calls it what.
    //
    // Ordered by the product's own sequence, not alphabetically: a rail that
    // opens with Archive, Drafts, Inbox is sorted correctly and reads wrongly.
    // The user's own folders follow, alphabetically, after the canonical six.
    `SELECT f.*,
            (SELECT count(*) FROM email_message m
              WHERE m.email_connection_id = f.email_connection_id AND m.folder = f.canonical
                AND m.email_thread_id IS NOT NULL)::int AS total,
            (SELECT count(*) FROM email_message m
              WHERE m.email_connection_id = f.email_connection_id AND m.folder = f.canonical
                AND m.email_thread_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM email_message_state s
                                 WHERE s.email_message_id = m.email_message_id AND s.user_id = $2 AND s.is_read))::int AS unread_count
       FROM email_folder f
      WHERE f.email_connection_id = $1
        AND f.email_connection_id IN ${accessible(2)}
      ORDER BY COALESCE(array_position(ARRAY['INBOX','SENT','DRAFTS','ARCHIVE','SPAM','TRASH'], f.canonical), 99),
               f.display_name, f.provider_path`,
    [connectionId, userId],
  ).then((r) => r.rows);
};

/**
 * Unread Inbox conversations of every mailbox this person may open, per mailbox
 * and per stream, in one query (MLB-03): the number beside each address, folded
 * or open. The rule is `hasUnread`, the one the list's Unread filter uses, so a
 * number and the list behind it cannot disagree. Counted here and not in the
 * client, which holds one page of rows: a badge computed from a page stops at 50.
 *
 * Only mailboxes with something unread come back, and only ones inside
 * `accessible` and `vis`: a person never learns of a mailbox they cannot open.
 */
const unreadByMailbox = (client, userId, connectionId = null) =>
  client.query(
    `SELECT t.email_connection_id, t.stream, count(*)::int AS unread
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}
        AND ($2::uuid IS NULL OR t.email_connection_id = $2)
        AND ${hasUnread("'INBOX'")}
      GROUP BY t.email_connection_id, t.stream`,
    [userId, connectionId],
  ).then((r) => r.rows);

/** The two numbers of one mailbox's rail: Inbox (people) and Notices. */
const streamUnread = async (client, userId, connectionId = null) => {
  const out = { HUMAN: 0, SYSTEM: 0 };
  for (const row of await unreadByMailbox(client, userId, connectionId)) out[row.stream] += row.unread;
  return out;
};

/**
 * Record a folder the server reported, and return its row.
 *
 * ── A ROLE BELONGS TO ONE ROW ───────────────────────────────────────────────
 *
 * `ux_email_folder_canonical` allows one Sent per mailbox, and two kinds of row
 * can already hold a role under a different path when discovery finds the real
 * folder: the placeholder `ensureCanonicalFolder` writes when mail is moved to a
 * folder the server never advertised, and the `INBOX` row written for an adapter
 * with no folder listing (every Microsoft and Google mailbox before 14420).
 * Inserting the real folder beside either violated the index and failed the
 * whole sync. The real folder CLAIMS the row instead: same row, so the mail
 * already filed under that role stays where it is, now pointing at the server's
 * path, and its cursor starts again because a cursor belongs to a path.
 *
 * A path that already has a row of its own keeps it, and is given the role
 * only if no other row holds it, for the same reason.
 */
async function upsertFolder(client, connectionId, row) {
  const canonical = row.canonical || null;
  if (canonical) {
    const { rows } = await client.query(
      `UPDATE email_folder f
          SET provider_path = $3, display_name = COALESCE($4, f.display_name),
              is_syncable = f.is_syncable OR $5, sync_cursor = NULL, last_error = NULL, updated_at = now()
        WHERE f.email_connection_id = $1 AND f.canonical = $2 AND f.provider_path <> $3
          AND NOT EXISTS (SELECT 1 FROM email_folder o WHERE o.email_connection_id = $1 AND o.provider_path = $3)
        RETURNING *`,
      [connectionId, canonical, row.provider_path, row.display_name || null, row.is_syncable === true],
    );
    if (rows[0]) return rows[0];
  }
  const { rows } = await client.query(
    `WITH role AS (
       SELECT CASE WHEN $2::text IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM email_folder o
                 WHERE o.email_connection_id = $1 AND o.canonical = $2 AND o.provider_path <> $3)
              THEN $2::text END AS canonical)
     INSERT INTO email_folder (email_connection_id, canonical, provider_path, display_name, is_syncable)
     SELECT $1, role.canonical, $3, $4, $5 AND role.canonical IS NOT NULL FROM role
     ON CONFLICT (email_connection_id, provider_path) DO UPDATE
        SET canonical = COALESCE(email_folder.canonical, EXCLUDED.canonical),
            display_name = EXCLUDED.display_name,
            is_syncable = email_folder.is_syncable OR EXCLUDED.is_syncable
      RETURNING *`,
    [connectionId, canonical, row.provider_path, row.display_name || null, row.is_syncable === true],
  );
  return rows[0];
}

/** Every folder row for a mailbox, synced or not, keyed by the server's path. */
const foldersByPath = (client, connectionId) =>
  client.query("SELECT * FROM email_folder WHERE email_connection_id = $1", [connectionId])
    .then((r) => new Map(r.rows.map((f) => [f.provider_path, f])));

/**
 * Guarantee a row for a canonical folder, whether or not the server has one.
 *
 * A user can move mail to Archive on a mailbox whose server advertises no
 * Archive folder — the move is ours to record either way. Without a row the
 * messages land in a folder the rail cannot draw, which reads to the user as
 * "the mail is gone". `is_syncable` stays false: there is nothing on the server
 * to pull from, and marking it syncable would have the loop fetch a path that
 * does not exist.
 *
 * Keyed on the canonical role rather than the path, because that is the thing
 * being guaranteed. If discovery later finds a real server folder for the role,
 * upsertFolder claims it and this row is the one it updates.
 */
const ensureCanonicalFolder = (client, connectionId, canonical) =>
  client.query(
    `INSERT INTO email_folder (email_connection_id, canonical, provider_path, display_name, is_syncable)
     VALUES ($1, $2, $2, initcap(lower($2)), false)
     ON CONFLICT (email_connection_id, canonical) WHERE canonical IS NOT NULL
       DO UPDATE SET updated_at = now()
     RETURNING *`,
    [connectionId, canonical],
  ).then((r) => r.rows[0]);

const syncableFolders = (client, connectionId) =>
  client.query(
    "SELECT * FROM email_folder WHERE email_connection_id = $1 AND is_syncable ORDER BY (canonical <> 'INBOX'), canonical",
    [connectionId],
  ).then((r) => r.rows);

const setFolderCursor = (client, folderId, cursor) =>
  client.query(
    "UPDATE email_folder SET sync_cursor = $2, last_sync_at = now(), last_error = NULL WHERE email_folder_id = $1",
    [folderId, cursor || null],
  );

const setFolderError = (client, folderId, message) =>
  client.query(
    "UPDATE email_folder SET last_error = $2, last_sync_at = now() WHERE email_folder_id = $1",
    [folderId, String(message || "").slice(0, 500)],
  );

/* ── Senders stored as unknown (the sender pass, 15630) ───────────────────── */

/**
 * The next messages of one mailbox stored with no sender, after `afterId` in id
 * order, which is the pass's cursor: each row is asked about once.
 */
const unknownSenderBatch = (client, connectionId, afterId, limit) =>
  client.query(
    `SELECT email_message_id, email_thread_id, external_message_id, provider_folder, direction
       FROM email_message
      WHERE email_connection_id = $1 AND from_address = $2 AND email_thread_id IS NOT NULL
        AND ($3::uuid IS NULL OR email_message_id > $3::uuid)
      ORDER BY email_message_id
      LIMIT $4`,
    [connectionId, UNKNOWN_SENDER, afterId || null, limit],
  ).then((r) => r.rows);

/**
 * Put the sender the provider named on a message stored without one, and add
 * them to its conversation's participants. Only over the placeholder: a row a
 * later sync already corrected is left as it is. The search vector follows by
 * itself (10733's trigger fires on `from_address`).
 */
async function setRecoveredSender(client, messageId, { from, fromName }) {
  const { rows } = await client.query(
    `UPDATE email_message
        SET from_address = $2, from_name = COALESCE(NULLIF(btrim(from_name), ''), $3)
      WHERE email_message_id = $1 AND from_address = $4
      RETURNING email_thread_id`,
    [messageId, from, fromName || null, UNKNOWN_SENDER],
  );
  if (!rows[0]) return false;
  await client.query(
    `UPDATE email_thread
        SET participants = ARRAY(SELECT DISTINCT p FROM unnest(participants || ARRAY[$2::citext]) AS p ORDER BY p)
      WHERE email_thread_id = $1 AND NOT ($2::citext = ANY(participants))`,
    [rows[0].email_thread_id, String(from).toLowerCase()],
  );
  return true;
}

/* ── Classification inputs ────────────────────────────────────────────────── */

const streamRules = (client) =>
  client.query("SELECT * FROM email_stream_rule WHERE is_active ORDER BY priority, email_stream_rule_id")
    .then((r) => r.rows);

/**
 * Does this sender belong to somebody we know? The override that keeps a client's
 * mail out of the System stream, and the VIP flag in one lookup.
 */
const knownParty = (client, address) => {
  // LOWERCASED ON BOTH SIDES, and this is not a nicety.
  //
  // The address arrives exactly as the sender's client wrote it in the header —
  // `Client@Maersk.CM` is a perfectly ordinary From line — while the CRM row was
  // typed by whoever created the record. A case-sensitive `=` therefore fails on
  // real mail from real clients, and the failure is invisible: the override does
  // not fire, the message is classified on its headers alone, and a client's
  // correspondence quietly lands in the stream nobody watches. That is precisely
  // the outcome stream.js exists to prevent.
  //
  // Matched by the functional indexes in migration 10736, so this stays an index
  // scan rather than reading four tables per new conversation.
  if (!address) return Promise.resolve(null);
  const addr = String(address).trim().toLowerCase();
  if (!addr) return Promise.resolve(null);
  return client.query(
    `SELECT 'CLIENT' AS kind, name, is_vip FROM client_master   WHERE lower(email) = $1 AND is_active
     UNION ALL
     SELECT 'SUPPLIER', name, is_vip FROM supplier_master WHERE lower(email) = $1 AND is_active
     UNION ALL
     SELECT 'EMPLOYEE', full_name, false FROM employee     WHERE lower(email) = $1 AND is_active
     UNION ALL
     SELECT 'LEAD', COALESCE(contact_name, company_name), false FROM lead WHERE lower(email) = $1
     LIMIT 1`,
    [addr],
  ).then((r) => r.rows[0] || null);
};

/**
 * All mail on an entity, newest first — the CRM timeline.
 *
 * `userId` is REQUIRED and is not optional politeness: this is the read path
 * that shows a client's correspondence on a screen outside the mailbox, so it
 * is the easiest place in the product to see a thread you were never meant to.
 * It carries both predicates — the mailboxes the caller may open, and the
 * per-thread visibility inside them (§9.10 criterion 7 names the timeline
 * explicitly). A caller with no user id gets nothing rather than everything.
 */
const timelineByEntity = (client, entityRef, { limit = 100, userId = null } = {}) => {
  if (!userId) return Promise.resolve([]);
  return client.query(
    `SELECT m.email_message_id, m.email_connection_id, t.thread_key, m.direction, m.from_address,
            array_to_string(m.to_address::text[], ', ') AS to_address, m.subject, m.body_preview,
            t.entity_ref, m.received_at, m.sent_via
       FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.entity_ref = $1
        AND t.email_connection_id IN ${accessible(3)}
        AND ${vis(3)}
      ORDER BY m.received_at DESC LIMIT $2`,
    [entityRef, Math.min(Math.max(Number(limit) || 100, 1), 500), userId],
  ).then((r) => r.rows);
};

/**
 * The moment of the latest email on a record, of those this person may open, or
 * null: a client's or a supplier's last activity (record_details). The same two
 * predicates as the timeline above, for the same reason. What was deleted, set
 * aside or not sent yet does not count.
 */
const lastOnEntity = (client, entityRef, { userId = null } = {}) => {
  if (!userId) return Promise.resolve(null);
  return client.query(
    `SELECT max(m.received_at) AS at
       FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.entity_ref = $1 AND ${READABLE}
        AND t.email_connection_id IN ${accessible(2)}
        AND ${vis(2)}`,
    [entityRef, userId],
  ).then((r) => (r.rows[0] && r.rows[0].at) || null);
};

/* ── A record's own correspondence ─────────────────────────────────────────
 *
 * LED-03, the owner's decision of 23/12/2026: whoever can open a lead can READ
 * the emails linked to it, and only the people of a mailbox can answer from it.
 * So these two do not apply `accessible` or `vis`, on purpose. What stands in
 * their place is the link: a conversation is returned only while it is linked
 * to the record, and the caller's right to that record was checked by the route
 * that built `scope` (sales/lead/lead.mail.js). Unlinking takes it away again.
 *
 * `can_open` says whether this person may also open it in the mailbox, with the
 * two predicates every other read carries.
 *
 * `scope.refs` are the record and its other rows (a lead and the client it
 * became). `scope.files` are its operations files, whose mail is shown only
 * when one of `scope.addresses`, the company's own people, is on it: a carrier
 * writing about the file is not the client's correspondence.
 */
const LINKED = `(t.entity_ref = ANY($1::text[])
       OR (t.entity_ref = ANY($2::text[]) AND t.participants && $3::text[]::citext[]))`;
const READABLE = "m.folder NOT IN ('TRASH', 'SPAM', 'DRAFTS') AND m.set_aside_reason IS NULL";
const scopeParams = (scope) => [scope.refs || [], scope.files || [], scope.addresses || []];

const linkedThreads = (client, scope, { userId, limit = 50 }) =>
  client.query(
    `SELECT t.email_thread_id, t.subject, t.entity_ref, c.email_address AS mailbox_address,
            n.message_count, n.has_attachment, last.direction AS last_direction, last.from_address AS last_from_address,
            COALESCE(NULLIF(btrim(last.from_name), ''), ${partyNameOf("last.from_address")}, u.full_name) AS last_from_name,
            last.to_address::text[] AS last_to_address, last.body_preview AS last_preview, last.received_at AS last_message_at,
            (t.email_connection_id IN ${accessible(4)} AND ${vis(4)}) AS can_open
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
       JOIN LATERAL (SELECT count(*)::int AS message_count, bool_or(m.has_attachment) AS has_attachment
                       FROM email_message m WHERE m.email_thread_id = t.email_thread_id AND ${READABLE}) n ON n.message_count > 0
       JOIN LATERAL (SELECT m.direction, m.from_address, m.from_name, m.to_address::text[] AS to_address,
                            m.body_preview, m.received_at, m.origin_user_id
                       FROM email_message m
                      WHERE m.email_thread_id = t.email_thread_id AND ${READABLE}
                      ORDER BY m.received_at DESC LIMIT 1) last ON true
       LEFT JOIN person_seen u ON u.user_id = last.origin_user_id
      WHERE ${LINKED}
      ORDER BY last.received_at DESC LIMIT $5`,
    [...scopeParams(scope), userId, Math.min(Math.max(Number(limit) || 50, 1), 200)],
  ).then((r) => r.rows);

/**
 * The first email somebody here wrote to these people after an instant: when,
 * and who. For the lead's own first answer (sales/lead/lead.answers.js), which
 * asks whether a company that wrote in has been written to since.
 *
 * To count, it was written by a person (from the app, or from the mailbox's own
 * program) and went to one of `scope.addresses`, or into a conversation linked
 * to the record in which the person it went to had written. What the app sends
 * by itself (an acknowledgement, an alert) is nobody's answer.
 */
async function firstWrittenTo(client, scope, { since }) {
  const { rows } = await client.query(
    `SELECT m.received_at AS at, NULLIF(btrim(m.from_name), '') AS from_name,
            COALESCE(m.origin_user_id, CASE WHEN c.kind = 'PERSONAL' THEN c.owner_user_id END) AS user_id
       FROM email_message m
       JOIN email_connection c ON c.email_connection_id = m.email_connection_id
       LEFT JOIN email_thread t ON t.email_thread_id = m.email_thread_id
      WHERE m.direction = 'OUT' AND ${READABLE} AND m.received_at > $4
        AND (m.origin_send_point IS NULL OR m.origin_send_point = 'user.compose')
        AND ((m.to_address || m.cc_address || m.bcc_address) && $3::text[]::citext[]
             OR (${LINKED} AND EXISTS (SELECT 1 FROM email_message i
                                        WHERE i.email_thread_id = m.email_thread_id AND i.direction = 'IN'
                                          AND i.from_address = ANY(m.to_address))))
      ORDER BY m.received_at LIMIT 1`,
    [...scopeParams(scope), since],
  );
  return rows[0] || null;
}

async function linkedThread(client, scope, threadId, { userId }) {
  const { rows: head } = await client.query(
    `SELECT t.email_thread_id, t.email_connection_id, t.subject, t.entity_ref, c.email_address AS mailbox_address,
            (t.email_connection_id IN ${accessible(4)} AND ${vis(4)}) AS can_open
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE ${LINKED} AND t.email_thread_id = $5`,
    [...scopeParams(scope), userId, threadId],
  );
  if (!head[0]) return null;
  const { rows: messages } = await client.query(
    `SELECT m.email_message_id, m.direction, m.from_address,
            COALESCE(NULLIF(btrim(m.from_name), ''), ${partyNameOf("m.from_address")}, u.full_name) AS from_name,
            m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            m.subject, m.body_html, m.body_text, m.body_policy, m.received_at, m.auth_verdict,
            COALESCE((SELECT json_agg(json_build_object('email_attachment_id', a.email_attachment_id, 'vault_id', a.vault_id,
                               'filename', a.filename, 'content_type', a.content_type, 'size_bytes', a.size_bytes, 'content_id', a.content_id)
                               ORDER BY a.created_at)
                        FROM email_attachment a
                       WHERE a.email_message_id = m.email_message_id AND a.disposition IS DISTINCT FROM 'inline'), '[]'::json) AS attachments,
            COALESCE((SELECT json_agg(json_build_object('email_attachment_id', a.email_attachment_id, 'filename', a.filename, 'content_id', a.content_id)
                               ORDER BY a.created_at)
                        FROM email_attachment a
                       WHERE a.email_message_id = m.email_message_id AND a.disposition = 'inline' AND a.vault_id IS NOT NULL), '[]'::json) AS inline_parts
       FROM email_message m
       LEFT JOIN person_seen u ON u.user_id = m.origin_user_id
      WHERE m.email_thread_id = $1 AND ${READABLE}
      ORDER BY m.received_at`,
    [threadId],
  );
  return { ...head[0], messages, names: await namesByAddress(client, messages) };
}

/**
 * A lead became a client: its conversations, and those of the rows merged into
 * it, are the client's from now on. As the system: a conversation behind the
 * company wall is the client's all the same (ACC-09).
 */
const leadBecameClient = (client, { leadId, clientId }) =>
  asSystem(client, (c) => c.query(
    `UPDATE email_thread SET entity_ref = 'client:' || $2::text, updated_at = now()
      WHERE entity_ref IN (SELECT 'lead:' || l.lead_id::text FROM lead l WHERE l.lead_id = $1 OR l.merged_into_lead_id = $1)`,
    [leadId, clientId],
  ));

/** Whether one email is in a linked conversation, for the same readers. */
const linkedMessage = (client, scope, messageId) =>
  client.query(
    `SELECT m.email_message_id FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
      WHERE ${LINKED} AND m.email_message_id = $4 AND ${READABLE}`,
    [...scopeParams(scope), messageId],
  ).then((r) => r.rows[0] || null);

/** One attachment of a linked conversation, for the same readers. */
const linkedAttachment = (client, scope, attachmentId) =>
  client.query(
    `SELECT a.email_attachment_id, a.vault_id, a.filename, a.content_type
       FROM email_attachment a
       JOIN email_message m ON m.email_message_id = a.email_message_id AND ${READABLE}
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
      WHERE ${LINKED} AND a.email_attachment_id = $4 AND a.vault_id IS NOT NULL`,
    [...scopeParams(scope), attachmentId],
  ).then((r) => r.rows[0] || null);

/* ── §9.5 gate reads ───────────────────────────────────────────────────────
 *
 * The cheap half of `getThread`, for `./visible.js` to run as route middleware.
 *
 * `getThread` reads the head AND every message body on the thread, which is the
 * right shape for the reading pane and the wrong shape for a gate that now runs
 * on ~30 routes, most of which then read something else entirely. These return
 * the smallest row that answers "may this caller see it", carrying just enough
 * (connection, visibility, entity_ref) that a handler needing those does not pay
 * for a second read.
 *
 * All of them apply BOTH predicates — `accessible` (which mailboxes may this
 * person open) and `vis` (which threads inside them) — because either alone is
 * a hole. `accessible` alone is what the legacy detail read and `getMessage`
 * had, and it lets a member of a shared mailbox open a colleague's PRIVATE
 * thread. `vis` alone would let a non-member read a COMPANY thread in a mailbox
 * they hold no grant on.
 */

/**
 * Thread head if this caller may see it; null if it is invisible OR absent —
 * deliberately the same answer, see the 404 note in `./visible.js`.
 *
 * DELIBERATELY MINIMAL. It briefly also selected `assigned_user_id` and
 * `work_status`, as a convenience for handlers. That is the wrong shape for a
 * gate, and `mail-shared-inbox.test.js` says so: it asserts that nothing on the
 * claim path selects `assigned_user_id`, because a claim that pre-reads the
 * assignment is one refactor from read-then-write, and read-then-write is how
 * two agents both win the race and both answer one customer.
 *
 * (That assertion did not actually fire on the wider version — its regex cannot
 * span the newline the column list wrapped on. A tripwire that misses by an
 * accident of formatting is worth removing the hazard for anyway.)
 */
const headIfVisible = (client, userId, threadId) =>
  client.query(
    `SELECT t.email_thread_id, t.email_connection_id, t.subject, t.visibility,
            t.entity_ref, c.owner_user_id, ${visibility.theirsAlone("$1")} AS theirs_alone
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.email_thread_id = $2
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}`,
    [userId, threadId],
  ).then((r) => r.rows[0] || null);

/**
 * The message a new reply in this conversation answers: the newest one. One
 * written in TEST never left, so nobody's mail program knows it: it is answered
 * only when there is nothing else. Callers check the thread first (`headIfVisible`).
 */
const newestToAnswer = (client, threadId) =>
  client.query(
    `SELECT m.email_message_id
       FROM email_message m
      WHERE m.email_thread_id = $1 AND ${READABLE}
      ORDER BY COALESCE(m.external_message_id LIKE 'sandbox-sink:%', false), m.received_at DESC
      LIMIT 1`,
    [threadId],
  ).then((r) => r.rows[0] || null);

/** The message each of these conversations would be answered on: who wrote it, and to whom. */
const lastToAnswer = (client, threadIds) =>
  (threadIds.length ? client.query(
    `SELECT DISTINCT ON (m.email_thread_id) m.email_thread_id, m.direction, m.from_address::text AS from_address,
            m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address
       FROM email_message m
      WHERE m.email_thread_id = ANY($1::uuid[]) AND ${READABLE}
      ORDER BY m.email_thread_id, COALESCE(m.external_message_id LIKE 'sandbox-sink:%', false), m.received_at DESC`,
    [threadIds],
  ).then((r) => r.rows) : Promise.resolve([]));

/** What was received in these conversations, newest first. Callers have checked the threads. */
const received = (client, threadIds, limit) =>
  client.query(
    `SELECT m.email_message_id, m.subject, m.from_name, m.from_address, m.received_at, c.email_address AS mailbox,
            left(COALESCE(m.body_preview, m.body_text, ''), 160) AS preview
       FROM email_message m
       JOIN email_connection c ON c.email_connection_id = m.email_connection_id
      WHERE m.email_thread_id = ANY($1::uuid[]) AND m.direction = 'IN' AND ${READABLE}
      ORDER BY m.received_at DESC LIMIT $2`,
    [threadIds, limit],
  ).then((r) => r.rows);

/** One message as it prints. Callers check it first (`messageIfVisible`). */
const messageHead = (client, messageId) =>
  client.query(
    `SELECT email_message_id, subject, from_name, from_address, to_address::text[] AS to_address, cc_address::text[] AS cc_address,
            received_at, body_text, body_preview
       FROM email_message WHERE email_message_id = $1`,
    [messageId],
  ).then((r) => r.rows[0] || null);

/** Message → its thread → the same predicate. */
const messageIfVisible = (client, userId, messageId) =>
  client.query(
    `SELECT m.email_message_id, m.email_thread_id, m.email_connection_id, m.subject
       FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE m.email_message_id = $2
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}`,
    [userId, messageId],
  ).then((r) => r.rows[0] || null);

/**
 * Attachment → whichever owner it has.
 *
 * The one-owner CHECK from 10737 guarantees exactly one of `email_message_id` /
 * `email_draft_id` is set, so the two arms of this UNION are mutually exclusive
 * and it cannot return two rows for one attachment.
 *
 * An INBOUND attachment resolves through its message's thread. A DRAFT
 * attachment has no thread and never did — it is reachable only by the person
 * composing, so it resolves through `email_draft.user_id`, the same rule
 * `attachment.service.assertOwnDraft` already enforces on the draft routes.
 * Anything owned by neither is not found.
 */
const attachmentIfVisible = (client, userId, attachmentId) =>
  client.query(
    `SELECT a.email_attachment_id, a.email_message_id, a.email_draft_id, a.vault_id,
            a.filename, a.content_type, a.size_bytes, a.direction, a.disposition,
            a.checksum_sha256, m.email_thread_id
       FROM email_attachment a
       JOIN email_message m ON m.email_message_id = a.email_message_id
       JOIN email_thread t  ON t.email_thread_id = m.email_thread_id
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE a.email_attachment_id = $2
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}
      UNION ALL
     SELECT a.email_attachment_id, a.email_message_id, a.email_draft_id, a.vault_id,
            a.filename, a.content_type, a.size_bytes, a.direction, a.disposition,
            a.checksum_sha256, NULL::uuid AS email_thread_id
       FROM email_attachment a
       JOIN email_draft d ON d.email_draft_id = a.email_draft_id
      WHERE a.email_attachment_id = $2
        AND d.user_id = $1`,
    [userId, attachmentId],
  ).then((r) => r.rows[0] || null);

/**
 * Narrow a caller-supplied list of thread ids to the ones they may see.
 *
 * For the batch endpoints. Returns the visible subset rather than refusing the
 * batch, so the endpoint cannot be walked as an existence oracle; the caller is
 * told how many were dropped, not which.
 */
const filterVisibleThreadIds = (client, userId, ids) =>
  client.query(
    `SELECT t.email_thread_id
       FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.email_thread_id = ANY($2::uuid[])
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}`,
    [userId, ids],
  ).then((r) => r.rows.map((x) => x.email_thread_id));

/* ── Deletion (H-1) ────────────────────────────────────────────────────────
 *
 * §9.6: a message that has been sealed into the archive chain cannot be
 * deleted — the chain covers its body hash, so removing the row would break
 * verification for every message after it. The audit's point was that the
 * service-layer "block" was vacuous because no deletion path existed at all;
 * these are the reads and writes that make it real.
 */

/** Which of these messages are sealed into the archive, and therefore undeletable. */
const archivedMessageIds = (client, messageIds) =>
  client.query(
    `SELECT DISTINCT a.email_message_id
       FROM email_archive a
      WHERE a.email_message_id = ANY($1::uuid[])`,
    [messageIds],
  ).then((r) => r.rows.map((x) => x.email_message_id));

/**
 * Delete every message on a thread that this caller may see and that is not
 * archived. Visibility rides inside the statement, not only on the gate, so a
 * thread made PRIVATE between gate and delete is still refused.
 */
const deleteThreadMessages = (client, userId, threadId, { skipIds = [] } = {}) =>
  client.query(
    `DELETE FROM email_message m
      USING email_thread t, email_connection c
      WHERE m.email_thread_id = $2
        AND t.email_thread_id = m.email_thread_id
        AND c.email_connection_id = t.email_connection_id
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}
        AND NOT (m.email_message_id = ANY($3::uuid[]))
      RETURNING m.email_message_id, m.external_message_id, m.provider_folder, m.folder`,
    [userId, threadId, skipIds],
  ).then((r) => r.rows);

/**
 * Every message the caller may see in one folder of ONE mailbox: the
 * empty-trash read. The mailbox is required (audit M1): this used to read the
 * folder across every mailbox the caller could open.
 */
/** The second copies of these messages that may be deleted with them (a sealed one stays). */
const secondCopiesOf = (client, messageIds) =>
  client.query(
    `SELECT m.email_message_id FROM email_message m
      WHERE m.duplicate_of = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM email_archive a WHERE a.email_message_id = m.email_message_id)`,
    [messageIds],
  ).then((r) => r.rows.map((x) => x.email_message_id));

/** Remove second copies whose email was deleted, and say where the server keeps them. */
const deleteSecondCopies = (client, ids) =>
  client.query(
    `DELETE FROM email_message WHERE email_message_id = ANY($1::uuid[]) AND set_aside_reason = 'DUPLICATE'
      RETURNING email_message_id, external_message_id, provider_folder, folder`,
    [ids],
  ).then((r) => r.rows);

/** A second copy that stays (it is sealed) no longer names an email that is gone. */
const untieSecondCopies = (client, deletedIds) =>
  client.query("UPDATE email_message SET duplicate_of = NULL WHERE duplicate_of = ANY($1::uuid[])", [deletedIds]);

const messagesInFolder = (client, userId, folder, connectionId) =>
  client.query(
    `SELECT m.email_message_id, m.email_thread_id, m.external_message_id, m.provider_folder
       FROM email_message m
       JOIN email_thread t ON t.email_thread_id = m.email_thread_id
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE m.folder = $2
        AND t.email_connection_id = $3
        AND t.email_connection_id IN ${accessible(1)}
        AND ${vis(1)}`,
    [userId, folder, connectionId],
  ).then((r) => r.rows);

module.exports = {
  accessible,
  listThreads, namesOf, getThread, getThreadUnrestricted, getThreadById, updateThread, upsertThread, refreshThreadCounts,
  insertMessage, copyMessageInto, getMessage, moveThread,
  setThreadRead, setThreadStarred, seedStateForMembers,
  listFolders, defaultConnectionFor, unreadByMailbox, streamUnread, upsertFolder, foldersByPath, ensureCanonicalFolder, syncableFolders, setFolderCursor, setFolderError,
  markReadForOwner, messagesForServer, setMessageLocation, findMessageByExternal, setSentMessageId, relocateMessage,
  adoptLocalSend, adoptLegacyCopy, translateExternalIds, externalIdsFor, deleteThreadIfEmpty,
  threadInConnection, threadByKey, joinConversation, plainThread, READABLE,
  conversationCandidates, replyParent, resortSnapshot, applyResort, recomputeThreads, countConversations,
  streamRules, knownParty, timelineByEntity, lastOnEntity, linkedThreads, linkedThread, linkedAttachment, linkedMessage, leadBecameClient, firstWrittenTo,
  unknownSenderBatch, setRecoveredSender, partyNameOf,
  headIfVisible, newestToAnswer, lastToAnswer, received, messageHead, UNKNOWN_SENDER, messageIfVisible, attachmentIfVisible, filterVisibleThreadIds,
  archivedMessageIds, deleteThreadMessages, secondCopiesOf, deleteSecondCopies, untieSecondCopies,
  messagesInFolder,
};
