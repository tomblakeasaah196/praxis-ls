/** Notification repository. Everything is scoped to the caller's user_id — a
 *  user only ever reads/marks their OWN notifications. All SQL lives here. */
"use strict";
const { page, TOTAL_COL, splitTotal } = require("../../shared/db/query-helpers");
const { predicate } = require("./notification.access");
const { isSandboxClient, LIVE_SCHEMA } = require("../smartcomm/smartcomm.env");
const { LIVE_IN_BOTH_MODES } = require("../../shared/notifications/categories");
const { acrossTheWall } = require("../../shared/db/viewer");
const { asRead } = require("../../shared/db/wall-words");

/** The rows a person in TEST reads and marks in LIVE. Our own keys, never a caller's words. */
const REAL_IN_TEST = `category IN (${LIVE_IN_BOTH_MODES.map((c) => `'${c}'`).join(", ")})`;

/**
 * The bell's rows. In TEST that is the TEST rows PLUS the person's chat and
 * call rows from LIVE, because Chat and Calls are real in both modes (owner
 * decision, 08/12/2026, smartcomm.env.js): a colleague's message rings the bell
 * whichever mode is on screen. So do the answers to the company's tickets
 * (LIVE_IN_BOTH_MODES). Everything else in TEST stays TEST.
 *
 * Both schemas sit in the same database and the request's one connection can
 * read both, so the merge is one UNION ALL and the paging, filters and totals
 * below stay exact. The two tables are built by the same migrations, so `*`
 * lines up column for column.
 */
const bellSource = (client) => (isSandboxClient(client)
  ? `(SELECT * FROM notification UNION ALL SELECT * FROM ${LIVE_SCHEMA}.notification WHERE ${REAL_IN_TEST}) notification`
  : "notification");

/** Escape LIKE metacharacters so a search for "100%" or "a_b" matches literally. */
const likeEscape = (v) => String(v).replace(/[\\%_]/g, (c) => "\\" + c);

/**
 * The caller's own inbox, newest first, one page at a time.
 *
 * Filters: `unread`, `channel`, `category`, `priority` (HIGH | NORMAL),
 * `q` (title and body in either language, event type or category) and a created-at window the SERVICE has
 * already turned into instants (`createdFrom` inclusive, `createdBefore` exclusive),
 * because "a day" is a wall-clock idea that belongs to the workplace timezone.
 *
 * The returned array carries the true match count on a non-enumerable `_total`
 * (same shape as hr_discipline) so the controller can send `meta.total`: `page()`
 * clamps every list to 50 rows, and a screen that counts what it was handed is
 * counting a prefix.
 */
async function mine(client, userId, q = {}, gate = null) {
  const { limit, offset } = page(q);
  const params = [userId, limit, offset];
  const wh = ["user_id = $1"];
  // Rows about a module the reader can no longer open (notification.access.js).
  const visible = predicate(gate, params);
  if (visible) wh.push(visible);
  const add = (sql, value) => { params.push(value); wh.push(sql.replace("?", "$" + params.length)); };
  if (q.unread === "true" || q.unread === true) wh.push("read_at IS NULL");
  if (q.channel) add("channel = ?", q.channel);
  if (q.category) add("category = ?", q.category);
  const priority = String(q.priority || "").toUpperCase();
  if (priority === "HIGH" || priority === "NORMAL") add("priority = ?", priority);
  if (q.createdFrom) add("created_at >= ?::timestamptz", q.createdFrom);
  if (q.createdBefore) add("created_at < ?::timestamptz", q.createdBefore);
  const text = typeof q.q === "string" ? q.q.trim().slice(0, 100) : "";
  if (text) {
    params.push("%" + likeEscape(text) + "%");
    const n = "$" + params.length;
    wh.push(
      `(title ILIKE ${n} OR body ILIKE ${n} OR title_fr ILIKE ${n} OR body_fr ILIKE ${n} OR category ILIKE ${n}` +
      ` OR replace(replace(event_type_key, '.', ' '), '_', ' ') ILIKE ${n})`,
    );
  }
  const { rows } = await client.query(
    `SELECT *, ${TOTAL_COL} FROM ${bellSource(client)} WHERE ${wh.join(" AND ")} ORDER BY created_at DESC, notification_id DESC LIMIT $2 OFFSET $3`,
    params,
  );
  const split = splitTotal(rows);
  // An alert older than the company wall may name somebody now behind it.
  await asRead(client, split.rows, ["title", "body", "title_fr", "body_fr"]);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

/** The three figures above the inbox, in one pass: whole inbox, never the filter. */
async function summary(client, userId, gate = null) {
  const params = [userId];
  const visible = predicate(gate, params);
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE read_at IS NULL)::int AS unread,
            COUNT(*) FILTER (WHERE priority = 'HIGH')::int AS high
       FROM ${bellSource(client)} WHERE user_id = $1${visible ? ` AND ${visible}` : ""}`,
    params,
  );
  return rows[0];
}

/**
 * Insert a single IN_APP notification targeted at ONE user. Used by
 * security-flow producers (e.g. password reset) that need to notify the affected
 * user directly, rather than the Watch-the-Watcher CEO/MANAGEMENT fan-out in
 * shared/events/emit.js. Runs on the caller's connection so it can join the
 * triggering transaction.
 */
async function insertForUser(client, { userId, eventTypeKey = null, title, body = null, entityRef = null, priority = "NORMAL", category = null, linkUrl = null, titleFr = null, bodyFr = null }) {
  const { rows } = await client.query(
    `INSERT INTO notification (user_id, channel, event_type_key, title, body, entity_ref, priority, category, link_url, title_fr, body_fr)
     VALUES ($1, 'IN_APP', $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING notification_id, created_at`,
    [userId, eventTypeKey, title, body, entityRef, priority === "HIGH" ? "HIGH" : "NORMAL", category, linkUrl, titleFr, titleFr ? bodyFr : null],
  );
  return rows[0];
}

async function unreadCount(client, userId, gate = null) {
  const params = [userId];
  const visible = predicate(gate, params);
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM ${bellSource(client)} WHERE user_id = $1 AND read_at IS NULL${visible ? ` AND ${visible}` : ""}`,
    params,
  );
  return rows[0].n;
}
/** In TEST a row the bell showed may be a LIVE one (bellSource), so a miss in
 *  TEST tries that one, and only a row of those kinds, in LIVE. */
async function markRead(client, id, userId) {
  const { rows } = await client.query("UPDATE notification SET read_at = now() WHERE notification_id = $1 AND user_id = $2 AND read_at IS NULL RETURNING notification_id", [id, userId]);
  if (rows[0] || !isSandboxClient(client)) return rows[0] || null;
  const live = await client.query(
    `UPDATE ${LIVE_SCHEMA}.notification SET read_at = now() WHERE notification_id = $1 AND user_id = $2 AND ${REAL_IN_TEST} AND read_at IS NULL RETURNING notification_id`,
    [id, userId],
  );
  return live.rows[0] || null;
}
async function markAllRead(client, userId) {
  const { rowCount } = await client.query("UPDATE notification SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [userId]);
  if (!isSandboxClient(client)) return rowCount;
  const live = await client.query(
    `UPDATE ${LIVE_SCHEMA}.notification SET read_at = now() WHERE user_id = $1 AND ${REAL_IN_TEST} AND read_at IS NULL`,
    [userId],
  );
  return rowCount + live.rowCount;
}

/**
 * One person has read a conversation: their own alerts that open it, or open one
 * message in it, are read with it (owner, 31/12/2026: an email or a chat already
 * read stayed in the bell count until its alert was pressed as well). Theirs
 * only: a colleague who has not looked keeps the alert.
 *
 * An alert that asks for something is not answered by reading. A call summary
 * still to be reviewed opens at `&summary=`, which is not matched here, and
 * `eventTypeKeys` narrows it for a caller whose alerts share one address.
 */
async function markConversationRead(client, { userId, link, eventTypeKeys = null }) {
  if (!userId || !link) return 0;
  const { rowCount } = await client.query(
    `UPDATE notification SET read_at = now()
      WHERE user_id = $1 AND read_at IS NULL AND category = 'comms'
        AND (link_url = $2 OR starts_with(link_url, $2 || '&message='))
        AND ($3::text[] IS NULL OR event_type_key = ANY($3::text[]))`,
    [userId, link, eventTypeKeys],
  );
  return rowCount || 0;
}

/**
 * What a chat message's alerts say, after the message itself changed. An alert
 * keeps its own copy of the text, so a message deleted from the conversation
 * stayed readable under the bell (25/12/2026: a password somebody had taken
 * back). `category` keeps this to the chat's own rows. `body_fr` follows the
 * rule insertForUser keeps: French words only beside a French title.
 */
async function rewordMessageAlerts(client, { messageId, body, bodyFr }) {
  const { rowCount } = await client.query(
    `UPDATE notification SET body = $2, body_fr = CASE WHEN title_fr IS NULL THEN NULL ELSE $3 END
      WHERE entity_ref = $1 AND category = 'comms'`,
    [`comms_message:${messageId}`, body, bodyFr],
  );
  return rowCount;
}

// ── Preferences (1.2) — a user manages their own opt-outs. Missing row = enabled. ──
/**
 * INTERRUPT is a pseudo-channel. It reads and writes through this same endpoint
 * so the API, the validator and the Preferences grid need no separate path, but
 * it is backed by its own table — `notification_preference` is pre-existing and
 * migrations above 13791 may not widen its channel CHECK without breaking
 * fresh-tenant provisioning (see migration 13795).
 */
const INTERRUPT = "INTERRUPT";

async function getPreferences(client, userId) {
  const [base, interrupt] = await Promise.all([
    client.query(
      "SELECT channel, category, enabled, updated_at FROM notification_preference WHERE user_id = $1 ORDER BY channel, category",
      [userId]),
    client.query(
      "SELECT category, enabled, updated_at FROM notification_interrupt_preference WHERE user_id = $1 ORDER BY category",
      [userId]),
  ]);
  return [
    ...base.rows,
    ...interrupt.rows.map((r) => ({ channel: INTERRUPT, ...r })),
  ];
}
async function putPreferences(client, userId, prefs) {
  const out = [];
  for (const p of prefs) {
    if (p.channel === INTERRUPT) {
       
      const { rows } = await client.query(
        "INSERT INTO notification_interrupt_preference (user_id, category, enabled) VALUES ($1,$2,$3) " +
          "ON CONFLICT (user_id, category) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now() " +
          "RETURNING category, enabled, updated_at",
        [userId, p.category, p.enabled]);
      out.push({ channel: INTERRUPT, ...rows[0] });
      continue;
    }
     
    const { rows } = await client.query(
      "INSERT INTO notification_preference (user_id, channel, category, enabled) VALUES ($1,$2,$3,$4) " +
        "ON CONFLICT (user_id, channel, category) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now() " +
        "RETURNING channel, category, enabled, updated_at",
      [userId, p.channel, p.category, p.enabled]);
    out.push(rows[0]);
  }
  return out;
}
// ── Recipient lookups (for producers that fan a notification to a group) ──
/** Active user_ids holding a given role (approval task assignees). */
/**
 * Active holders of a role. Roles and who holds them are identity data in the
 * LIVE schema; in TEST the business client sits on `sandbox`, whose `user_role`
 * is empty, so this read nobody and approvers in TEST were never told (APR-02).
 */
async function roleRecipients(client, roleId) {
  if (!roleId) return [];
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id
       FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
      WHERE ur.role_id = $1 AND u.status = 'ACTIVE'`,
    [roleId],
  );
  return rows.map((r) => r.user_id);
}
/**
 * Active holders of any of these role CODES, oldest login first: only for a role
 * the product itself defines (CEO), never for a department. A tenant names its
 * own Finance and Sales roles (ACCT and FINCON at one company), so a list of codes
 * for those finds nobody; ask `recipientsWithPermission` who may do the work
 * (E2E-44). A list the company ticked itself, from its own roles, is safe too
 * (`lateMilestones.alsoTold`). Read in the live schema, as `roleRecipients` above.
 */
async function roleCodeRecipients(client, codes) {
  const wanted = (codes || []).map((c) => String(c).toUpperCase());
  if (!wanted.length) return [];
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT u.user_id
       FROM ${id}app_user u
      WHERE u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM ${id}user_role ur JOIN ${id}role r ON r.role_id = ur.role_id
                     WHERE ur.user_id = u.user_id AND upper(r.code::text) = ANY($1::text[]))
      ORDER BY u.created_at, u.user_id`,
    [wanted],
  );
  return rows.map((r) => r.user_id);
}
/** The names of these people, in the order given, as the app shows them. */
async function namesOf(client, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, COALESCE(NULLIF(full_name, ''), email) AS name FROM ${id}app_user WHERE user_id = ANY($1::uuid[])`,
    [ids],
  );
  const by = new Map(rows.map((r) => [String(r.user_id), r.name]));
  return ids.map((u) => by.get(String(u))).filter(Boolean);
}
// action → permission column. Fixed whitelist: the column is interpolated into
// SQL below, so it must NEVER come from an untrusted/free-form source.
const PERMISSION_COLUMN = {
  view: "can_read", read: "can_read",
  create: "can_create",
  edit: "can_update", update: "can_update",
  delete: "can_delete",
  approve: "can_approve",
  validate: "can_validate",
};
/** Active users whose roles grant `action` permission on `moduleKey` — i.e. the
 *  people entitled to that action, who should be told when it happens. */
async function recipientsWithPermission(client, moduleKey, action = "view") {
  if (!moduleKey) return [];
  const col = PERMISSION_COLUMN[action] || "can_read";
  // People, roles and grants are identity data, in the live schema whatever
  // mode the request runs in: on a TEST client the unqualified tables are the
  // sandbox's empty copies, and everyone told "by permission" in TEST was
  // nobody (the same trap roleRecipients fell into, APR-02).
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id
       FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
       JOIN ${id}permission p  ON p.role_id  = ur.role_id
      WHERE u.status = 'ACTIVE' AND p.module_key = $1 AND p.${col} = true`,
    [moduleKey],
  );
  return rows.map((r) => r.user_id);
}

/** The person who asked for a decision on this record: told when it is
 *  approved or rejected, and kept from deciding it (maker-checker). A record
 *  with several chains in turn (a cash request: requested, then validated,
 *  then approved) has ONE requester, the person who asked the first time:
 *  the approver whose decision opened the next leg did not ask for it.
 *
 *  The approval itself says, since 15190 (`approval_task.requested_by`, set
 *  from whoever submitted when the chain opened). Before that the answer was
 *  the earliest attributed event_log actor, which is still the fallback for a
 *  record with no approval yet, or one raised before the column existed.
 *  Migrations run before the app starts, so the column is there on every
 *  tenant the code serves; the catch is for repository doubles in tests. */
async function requesterFor(client, entityRef) {
  if (!entityRef) return null;
  try {
    // The next version of an approved costing (15872) was asked for by whoever
    // proposed it, not by whoever first submitted the sheet.
    if (String(entityRef).startsWith("costing:")) {
      const next = await client.query(
        "SELECT requested_by FROM costing_version WHERE costing_id::text = $1 AND status = 'PENDING'",
        [String(entityRef).slice("costing:".length)],
      );
      if (next && next.rows && next.rows[0] && next.rows[0].requested_by) return next.rows[0].requested_by;
    }
    const own = await client.query(
      `SELECT requested_by FROM approval_task
        WHERE entity_ref = $1 AND requested_by IS NOT NULL
        ORDER BY created_at ASC LIMIT 1`,
      [entityRef],
    );
    if (own && own.rows && own.rows[0] && own.rows[0].requested_by) return own.rows[0].requested_by;
  } catch {
    /* @silent:storage no requested_by column yet (pre-15190): the event log answers. */
  }
  const { rows } = await client.query(
    `SELECT actor_user_id FROM event_log
      WHERE entity_ref = $1 AND actor_user_id IS NOT NULL
      ORDER BY created_at ASC LIMIT 1`,
    [entityRef],
  );
  return rows[0] ? rows[0].actor_user_id : null;
}

// ── Web-Push subscriptions (0473) — a user's opted-in browsers/devices. ──
/**
 * Register (or refresh) one device.
 *
 * `vapidKeyHash` (12770) is the fingerprint of the public key the browser
 * subscribed with. It is what lets a later send recognise a subscription that
 * belongs to a key this deployment has since rotated away from — the failure
 * that produced a permanent, silent push outage, because push services answer
 * that case with 403 and every safety net here was watching for 404/410.
 *
 * `last_used_at` is deliberately NOT set here any more. It was, by both this
 * and the rotation below, and nothing else ever wrote it — so the one column
 * that could say "has this device ever actually received anything" only ever
 * said "when did it register". The send path writes it now; `created_at`
 * already records the registration.
 */
async function savePushSubscription(client, userId, { endpoint, p256dh, auth, userAgent, vapidKeyHash = null }) {
  const { rows } = await client.query(
    `INSERT INTO push_subscription (user_id, endpoint, p256dh, auth, user_agent, vapid_key_hash)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
           user_agent = EXCLUDED.user_agent,
           vapid_key_hash = COALESCE(EXCLUDED.vapid_key_hash, push_subscription.vapid_key_hash),
           last_error = NULL, last_failed_at = NULL
     RETURNING subscription_id`,
    [userId, endpoint, p256dh, auth, userAgent || null, vapidKeyHash],
  );
  return rows[0];
}
/**
 * Store a rotation token against a subscription, by endpoint.
 *
 * Only the SHA-256 lands in the table. The plaintext is returned to the caller
 * once, handed to the browser, and kept in IndexedDB where the service worker
 * can read it without a session — see migration 12752 for why possession of a
 * token, rather than of the old endpoint, is what proves same-device.
 */
async function setRotationToken(client, endpoint, tokenHash) {
  const { rowCount } = await client.query(
    "UPDATE push_subscription SET rotation_token_hash = $2 WHERE endpoint = $1",
    [endpoint, tokenHash],
  );
  return rowCount;
}

/**
 * Move a subscription onto its new endpoint, proven by a rotation token.
 *
 * The token is the WHOLE authorisation: this runs unauthenticated, because the
 * service worker making the call has no session. So the statement is written to
 * be the entire check — it matches on the hash and nothing else, and it clears
 * the token in the same UPDATE, which makes it single-use even against two
 * concurrent callers (the second matches no row). The new token is written by
 * the caller afterwards.
 *
 * Returns the owning user_id when a row moved, or null when the token was
 * unknown, already spent, or the subscription is gone.
 */
async function rotatePushSubscription(client, { tokenHash, endpoint, p256dh, auth, vapidKeyHash = null }) {
  const { rows } = await client.query(
    `UPDATE push_subscription
        SET endpoint = $2, p256dh = $3, auth = $4,
            vapid_key_hash = COALESCE($5, vapid_key_hash),
            rotation_token_hash = NULL, last_error = NULL, last_failed_at = NULL
      WHERE rotation_token_hash = $1
      RETURNING user_id, subscription_id`,
    [tokenHash, endpoint, p256dh, auth, vapidKeyHash],
  );
  return rows[0] || null;
}

/** How many devices this user currently has registered. */
async function countPushSubscriptions(client, userId) {
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS n FROM push_subscription WHERE user_id = $1",
    [userId],
  );
  return rows[0].n;
}

/**
 * One row per registered device, for the Settings panel and the self-test.
 *
 * The ENDPOINT never leaves the server. It is a capability URL: anyone holding
 * it can push to that device, which is exactly why 12752 refused to use it as
 * proof of identity. Its host is enough to tell an Android phone from a
 * desktop Firefox, and the user agent names the rest.
 */
async function listPushSubscriptions(client, userId) {
  const { rows } = await client.query(
    `SELECT endpoint, user_agent, vapid_key_hash, created_at,
            last_used_at, last_failed_at, last_error
       FROM push_subscription
      WHERE user_id = $1
      ORDER BY created_at`,
    [userId],
  );
  return rows;
}

/**
 * Claim the right to tell this user their last device went quiet, at most once
 * per COOLDOWN.
 *
 * `ON CONFLICT ... WHERE` makes the claim atomic: two workers pruning two of
 * the same user's devices in the same moment cannot both send the notice. A
 * cooldown rather than a one-time flag because a device CAN lapse again months
 * later, and that is worth saying again — just not twice in an afternoon.
 *
 * Returns true when this caller won the claim and should send.
 */
async function claimDeviceLapseNotice(client, userId, endpoint, cooldownHours = 24) {
  const { rows } = await client.query(
    `INSERT INTO push_device_lapse (user_id, notified_at, last_endpoint)
     VALUES ($1, now(), $2)
     ON CONFLICT (user_id) DO UPDATE
       SET notified_at = now(), last_endpoint = EXCLUDED.last_endpoint
     WHERE push_device_lapse.notified_at < now() - ($3 || ' hours')::interval
     RETURNING user_id`,
    [userId, endpoint || null, String(cooldownHours)],
  );
  return rows.length > 0;
}

/** A user who registers a device again is no longer lapsed. */
async function clearDeviceLapse(client, userId) {
  await client.query("DELETE FROM push_device_lapse WHERE user_id = $1", [userId]);
}

async function deletePushSubscription(client, userId, endpoint) {
  const { rowCount } = await client.query(
    "DELETE FROM push_subscription WHERE user_id = $1 AND endpoint = $2",
    [userId, endpoint],
  );
  return rowCount;
}

/**
 * Enforcement helper: is (channel, category) delivery allowed for this user?
 * When the user has set no explicit preference row, fall back to `defaultEnabled`
 * — IN_APP defaults ON (cheap, in-product), while outbound channels like EMAIL
 * default OFF so we never message someone who never opted in.
 * Any non-security notification path MUST consult this before delivering
 * (security-critical alerts are unconditional).
 */
async function isChannelEnabled(client, userId, channel, category, defaultEnabled = true) {
  if (channel === INTERRUPT) {
    const { rows } = await client.query(
      "SELECT enabled FROM notification_interrupt_preference WHERE user_id = $1 AND category = $2",
      [userId, category]);
    return rows[0] ? rows[0].enabled === true : defaultEnabled;
  }
  const { rows } = await client.query(
    "SELECT enabled FROM notification_preference WHERE user_id = $1 AND channel = $2 AND category = $3",
    [userId, channel, category]);
  return rows[0] ? rows[0].enabled === true : defaultEnabled;
}
/**
 * PERF S5. Channel preferences for MANY users in one round-trip.
 *
 * `isChannelEnabled` above is one query per (user, channel). The fan-out called
 * it twice per recipient — IN_APP and EMAIL — so notifying 50 finance users of
 * one posted invoice issued 100 preference queries before it inserted anything.
 *
 * Absence of a row means the caller's default (the table stores explicit
 * overrides only), so this returns just the rows that exist and lets the caller
 * apply its own default. Returning a fully-populated map would require knowing
 * the default here, and the two channels disagree about it.
 */
async function preferencesFor(client, userIds, channels, category) {
  if (!userIds || userIds.length === 0) return new Map();
  // One UNION rather than a second round-trip: the batch fan-out reads these
  // once for every recipient of one event, and PERF S5 exists because this path
  // used to issue a query per user per channel.
  const wantsInterrupt = (channels || []).includes(INTERRUPT);
  const { rows } = await client.query(
    `SELECT user_id, channel, enabled
       FROM notification_preference
      WHERE user_id = ANY($1::uuid[]) AND channel = ANY($2::text[]) AND category = $3
     UNION ALL
     SELECT user_id, $5::text AS channel, enabled
       FROM notification_interrupt_preference
      WHERE $4::boolean AND user_id = ANY($1::uuid[]) AND category = $3`,
    // Bound, not interpolated. It is a module constant today, but this file
    // already carries a warning about a column name reaching SQL by
    // concatenation, and the shape is what review and CodeQL read — not the
    // provenance of this particular string.
    [userIds, channels, category, wantsInterrupt, INTERRUPT],
  );
  const map = new Map();
  for (const r of rows) map.set(`${r.user_id}:${r.channel}`, r.enabled === true);
  return map;
}

/**
 * PERF S5. Insert one notification per user in a single statement.
 *
 * A multi-row INSERT … SELECT unnest() rather than N inserts: same rows, one
 * round-trip, one WAL flush. `unnest` keeps it parameterised — the alternative,
 * building a VALUES list, means N placeholders and a statement whose text
 * changes with the recipient count, which defeats the plan cache.
 */
async function insertForUsers(client, userIds, { eventTypeKey = null, title, body = null, entityRef = null, priority = "NORMAL", category = null, linkUrl = null, titleFr = null, bodyFr = null }) {
  if (!userIds || userIds.length === 0) return [];
  const { rows } = await client.query(
    `INSERT INTO notification (user_id, channel, event_type_key, title, body, entity_ref, priority, category, link_url, title_fr, body_fr)
     SELECT u, 'IN_APP', $2, $3, $4, $5, $6, $7, $8, $9, $10 FROM unnest($1::uuid[]) AS u
     RETURNING notification_id, user_id, created_at`,
    [userIds, eventTypeKey, title, body, entityRef, priority === "HIGH" ? "HIGH" : "NORMAL", category, linkUrl, titleFr, titleFr ? bodyFr : null],
  );
  return rows;
}

/**
 * Unread counts for many users in one round-trip — the number the phone's app
 * icon shows.
 *
 * The badge is what makes a missed notification recoverable: a user who swiped
 * a banner away, or whose phone was off when it expired, still sees a "4" on
 * the home screen. Sent with the push rather than computed in the service
 * worker, because the worker has no session and cannot ask.
 *
 * Users with nothing unread are absent from the map, not zero — the caller
 * knows its own default and a row per user would be a row per user.
 */
async function unreadCountsFor(client, userIds) {
  if (!userIds || userIds.length === 0) return new Map();
  const { rows } = await client.query(
    `SELECT user_id, COUNT(*)::int AS n
       FROM notification
      WHERE user_id = ANY($1::uuid[]) AND read_at IS NULL
      GROUP BY user_id`,
    [userIds],
  );
  return new Map(rows.map((r) => [r.user_id, r.n]));
}

/**
 * Who among these has the app in French, for the phone: `appLanguage` for many
 * people at once (shared/notifications/mail/language.js). The switch they
 * pressed, else what they had before Praxis followed the company's language,
 * else the company's.
 */
async function frenchReaders(client, userIds) {
  if (!userIds || userIds.length === 0) return new Set();
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const { known, readOrganisationLanguage } = require("../../shared/notifications/mail/language");
  const at = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, key, value FROM ${at}user_preference
      WHERE user_id = ANY($1::uuid[]) AND section = 'language' AND key IN ('code', 'before')`,
    [userIds],
  );
  const saved = new Map();
  for (const r of rows) {
    const lang = known(r.value);
    if (lang && (r.key === "code" || !saved.has(r.user_id))) saved.set(r.user_id, lang);
  }
  const company = userIds.every((id) => saved.has(id)) ? null : await readOrganisationLanguage(client);
  return new Set(userIds.filter((id) => (saved.get(id) || company) === "fr"));
}

/**
 * PERF S5. Deliverable addresses for many users in one round-trip.
 *
 * `email` is the WORK address on the person's staff record, and the sign-in
 * address only when there is none (EML-05, owner 22/12/2026: "sign-in stays,
 * alerts move"). A sign-in is chosen once and kept; the mailbox somebody reads
 * changes with the company's domain, and alerts were still going to the old one.
 * `sign_in_email` stays beside it for the notices about the account itself.
 */
async function activeEmailsFor(client, userIds) {
  if (!userIds || userIds.length === 0) return new Map();
  const { rows } = await client.query(
    `SELECT u.user_id, COALESCE(NULLIF(btrim(e.email::text), ''), u.email::text) AS email,
            u.email::text AS sign_in_email, u.full_name, p.value #>> '{}' AS language
       FROM app_user u
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id AND e.is_active
       LEFT JOIN user_preference p
         ON p.user_id = u.user_id AND p.section = 'language' AND p.key = 'code'
      WHERE u.user_id = ANY($1::uuid[]) AND u.status = 'ACTIVE'`,
    [userIds],
  );
  return new Map(rows.map((r) => [r.user_id, r]));
}

/** Which of these people the approval of this record has just answered: the module's own news of it follows. */
async function answeredBy(client, { userIds, entityRef, answer }) {
  const { rows } = await client.query(
    `SELECT DISTINCT user_id FROM notification
      WHERE user_id = ANY($1::uuid[]) AND category = 'approvals' AND event_type_key = $2 AND entity_ref = $3
        AND created_at > now() - interval '15 minutes'`,
    [userIds, answer, entityRef],
  );
  return rows.map((r) => r.user_id);
}

module.exports = {
  mine, summary, insertForUser, unreadCount, markRead, markAllRead, markConversationRead, rewordMessageAlerts,
  getPreferences, putPreferences, isChannelEnabled,
  preferencesFor, insertForUsers, activeEmailsFor, unreadCountsFor, frenchReaders,
  savePushSubscription, deletePushSubscription,
  setRotationToken, rotatePushSubscription, countPushSubscriptions, listPushSubscriptions,
  claimDeviceLapseNotice, clearDeviceLapse,
  // Who to tell is the same list whoever set the alert off, so these read past
  // the company wall; what each of them is told is decided one by one
  // (shared/db/wall-words.js). `namesOf` answers a reader, and does not.
  roleRecipients: acrossTheWall(roleRecipients), roleCodeRecipients: acrossTheWall(roleCodeRecipients),
  requesterFor: acrossTheWall(requesterFor), recipientsWithPermission: acrossTheWall(recipientsWithPermission),
  namesOf, answeredBy,
};
