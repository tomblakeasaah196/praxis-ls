/**
 * In-house notifications for the platform console (spec §3.3, §5.3).
 *
 * The spec asks for `POST /api/admin/notifications/push` with a `to_user_id`.
 * That is the SHARE case — one admin deliberately sending one error to one
 * colleague — and it is the easy half. The half that matters is escalation:
 * nobody names a recipient at 3am, so `notifyCapable()` resolves the audience
 * from the RBAC matrix instead.
 *
 * TWO DELIVERY LEGS, AND BOTH ARE REQUIRED
 *
 *   The row is the notification. The socket push is a courtesy.
 *
 *   Before this module, escalation's in-house channel was ONLY the socket push.
 *   A socket reaches whoever has the console open at that instant, which for the
 *   rule that exists to catch an overnight outage is nobody — and the event is
 *   gone, because socket.io does not queue for absent clients. The whole feature
 *   worked perfectly in a demo and delivered nothing in production.
 *
 *   So `create()` writes first and pushes second, and a push failure is
 *   swallowed. The inverse — pushing first and treating the write as optional —
 *   is the arrangement that produced the gap.
 *
 * NEVER THROWS ON THE ESCALATION PATH. `notifyCapable()` is called from the
 * escalation evaluator, which runs on a timer and must survive a bad row: a
 * notification failure has to leave the email and webhook channels working. The
 * HTTP path (`send`) does throw, because there a human is waiting for an answer
 * and silently succeeding is worse than a 500.
 */

"use strict";

const db = require("./db");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");

const MAX_LIMIT = 100;
/**
 * How long an escalation notification suppresses another for the same signature
 * and recipient. Independent of the rule's `repeat_interval_minutes` on purpose:
 * that interval governs whether the RULE fires, and several rules can match one
 * signature. Without a per-recipient floor, three overlapping rules produce
 * three identical bells for one incident and the bell stops meaning anything.
 */
const ESCALATION_QUIET_MINUTES = 30;

const COLUMNS = `
  n.notification_id AS id,
  n.to_user_id,
  n.from_user_id,
  f.full_name       AS from_name,
  n.type,
  n.title,
  n.body,
  n.metadata,
  n.read_at,
  n.created_at`;

const FROM = `
  FROM platform.notification n
  LEFT JOIN platform.platform_user f ON f.platform_user_id = n.from_user_id`;

/**
 * Write one notification and push it to the recipient's console if they happen
 * to be connected.
 *
 * @param {object} input
 * @param {string} input.toUserId    recipient platform_user_id
 * @param {string|null} [input.fromUserId] sender, NULL for system-generated
 * @param {string} [input.type]      error_escalation | error_share | system
 * @param {string} input.title
 * @param {string} input.body
 * @param {object} [input.metadata]
 */
async function create({ toUserId, fromUserId = null, type = "system", title, body, metadata = {} }) {
  const { rows } = await db.query(
    `INSERT INTO platform.notification (to_user_id, from_user_id, type, title, body, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING notification_id AS id, to_user_id, type, title, body, metadata, read_at, created_at`,
    [toUserId, fromUserId, type, String(title).slice(0, 300), String(body).slice(0, 4000), JSON.stringify(metadata)],
  );

  const row = rows[0];

  // Best-effort, and required lazily: the realtime layer requires this module
  // back through the escalation service, and a top-level require would close the
  // cycle at load time.
  try {

    require("../../realtime/platform-ns").pushNotification(toUserId, row);
  } catch {
    /* The row is the delivery. A console that is not connected will see it on
       its next poll, which is the entire reason the row exists. */
  }

  // The third leg: every device this user installed the console on (0120). The
  // socket reaches an open console; this reaches the phone in a pocket, which
  // is the only leg that works for an overnight outage. Not awaited: a slow
  // push service must not hold up the escalation evaluator that called us.
  pushToDevices(toUserId, row);

  return row;
}

/**
 * ONE bell line per problem (owner, 8 Dec 2026), rewritten at each step:
 * "Urgent: X", then "Still happening, 2 days: X", then "All clear: ...".
 *
 * WHY. The restore test failed on 6 Dec and every hourly reminder was a new
 * notification: 108 lines for one problem in 2.5 days, burying everything
 * else in the bell. The line is found by the problem's key (the monitor_alert
 * row) and this time it happened (`episode`, when it started), both kept in
 * its metadata, so a problem that comes back next week gets a line of its
 * own and a restart or a deploy finds the same line again.
 *
 * A rewrite marks the line unread and moves it to the top (created_at is the
 * time it last changed, which is what the bell sorts and shows), and reaches
 * the phone: a daily reminder and the All Clear are worth one tap each.
 *
 * Migration 0092 says a notification is never updated except read_at, as a
 * record of what someone was told. The owner's decision of 8 Dec 2026 is the
 * exception, for the system's own alert lines only (monitoring alerts, and a
 * fault escalation, one line per fault): what each person was told and when
 * stays recorded in platform.monitor_alert (first_at, last_sent_at, sends),
 * the escalation log and the emails. A share from a colleague, or any other
 * notification, is never rewritten.
 */
async function alertLine({ toUserId, alertKey, episode, type = "system", title, body, metadata = {} }) {
  const meta = { ...metadata, alert_key: String(alertKey), episode: String(episode) };
  const { rows } = await db.query(
    `UPDATE platform.notification
        SET title = $4, body = $5, metadata = metadata || $6::jsonb, read_at = NULL, created_at = now()
      WHERE notification_id = (
              SELECT notification_id FROM platform.notification
               WHERE to_user_id = $1 AND metadata->>'alert_key' = $2 AND metadata->>'episode' = $3
               ORDER BY created_at DESC LIMIT 1)
      RETURNING notification_id AS id, to_user_id, type, title, body, metadata, read_at, created_at`,
    [toUserId, meta.alert_key, meta.episode, String(title).slice(0, 300), String(body).slice(0, 4000), JSON.stringify(meta)],
  );
  if (!rows[0]) return create({ toUserId, type, title, body, metadata: meta });
  try {
    require("../../realtime/platform-ns").pushNotification(toUserId, rows[0]);
  } catch {
    /* @silent:teardown the row is the delivery; an open console sees it on its next poll */
  }
  pushToDevices(toUserId, rows[0]);
  return rows[0];
}

/**
 * Merge the bell lines the hourly reminders left behind (one-off, safe to run
 * again; the worker runs it at start and with the daily purge).
 *
 * Touches ONLY the alert lines monitoring wrote (type `system`, an
 * `alert_kind` and a step of urgent or still): a person's own notifications,
 * shares and fault escalations are never read here.
 *
 *  1. Each problem still OPEN (platform.monitor_alert): its Urgent and Still
 *     lines since it began become ONE line, the newest, which is tagged with
 *     the problem's key so its next reminder and its All Clear rewrite it.
 *  2. Anything older: the Still lines of one problem collapse to the newest.
 *
 * "The same problem" is the same kind and the same words, numbers ignored
 * (the restore test names a new backup every night).
 * @returns {Promise<{merged: number, removed: number}>}
 */
async function mergeAlertRepeats() {
  const BASE = `regexp_replace(regexp_replace(n.title, '^(Urgent|Still happening[^:]*|All clear): ', ''), '[0-9]+', '#', 'g')`;
  // 1. Open problems: keep the newest line of the episode, tag it, drop the rest.
  const tagged = await db.query(
    `WITH open_alert AS (
       SELECT alert_key, kind, first_at,
              regexp_replace(title, '[0-9]+', '#', 'g') AS base
         FROM platform.monitor_alert
        WHERE cleared_at IS NULL AND NOT one_shot AND sends > 0
     ), lines AS (
       SELECT n.notification_id, n.to_user_id, a.alert_key, a.first_at, n.created_at,
              row_number() OVER (PARTITION BY n.to_user_id, a.alert_key ORDER BY n.created_at DESC) AS rn
         FROM platform.notification n
         JOIN open_alert a ON a.kind = n.metadata->>'alert_kind' AND a.base = ${BASE}
        WHERE n.type = 'system' AND n.metadata->>'step' IN ('urgent', 'still')
          AND NOT (n.metadata ? 'alert_key')
          AND n.created_at >= a.first_at - interval '5 minutes'
     ), gone AS (
       DELETE FROM platform.notification d USING lines l
        WHERE d.notification_id = l.notification_id AND l.rn > 1
        RETURNING d.notification_id
     )
     UPDATE platform.notification u
        SET metadata = u.metadata || jsonb_build_object('alert_key', l.alert_key,
              'episode', to_char(l.first_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       FROM lines l
      WHERE u.notification_id = l.notification_id AND l.rn = 1
      RETURNING (SELECT count(*) FROM gone) AS removed`,
  );
  const removedOpen = tagged.rows.length ? Number(tagged.rows[0].removed) : 0;
  // 2. Older problems: one Still line each, the newest.
  const older = await db.query(
    `WITH lines AS (
       SELECT n.notification_id,
              row_number() OVER (PARTITION BY n.to_user_id, n.metadata->>'alert_kind', ${BASE}
                                 ORDER BY n.created_at DESC) AS rn
         FROM platform.notification n
        WHERE n.type = 'system' AND n.metadata->>'step' = 'still' AND NOT (n.metadata ? 'alert_key')
     )
     DELETE FROM platform.notification d USING lines l
      WHERE d.notification_id = l.notification_id AND l.rn > 1`,
  );
  return { merged: tagged.rows.length, removed: removedOpen + (older.rowCount || 0) };
}

/** Where a tap on the alert opens the console: the fault, or the home page. */
function consolePath(row) {
  const meta = (row && row.metadata) || {};
  // Monitoring alerts name the page to open (Status, a fault). Only a console
  // hash path is honoured, so a stored value can never send a phone elsewhere.
  if (typeof meta.path === "string" && /^\/#\/[\w\-/?=&%.]*$/.test(meta.path)) return meta.path;
  const errorId = meta.error_id;
  return errorId ? `/#/error-center?id=${encodeURIComponent(errorId)}` : "/#/overview";
}

function pushToDevices(toUserId, row) {
  try {
    const push = require("../../shared/push/push.service");
    Promise.resolve(
      push.sendToPlatformUser({
        platform_user_id: toUserId,
        title: row.title,
        body: row.body,
        url: consolePath(row),
        // Escalations are the reason the console is installed on a phone at
        // all, so they ask the push service to wake the device now.
        // A monitoring alert (metadata.alert_kind, monitoring-alerts.service)
        // is the other thing that must wake a phone: the app or a disk.
        urgency: row.type === "error_escalation" || (row.metadata && row.metadata.alert_kind) ? "high" : "normal",
        data: { kind: "platform_notification", notification_id: row.id, type: row.type },
      }),
    ).catch(() => {
      /* @silent:teardown push is a courtesy leg; the row is already written */
    });
  } catch {
    /* @silent:teardown push is a courtesy leg; the row is already written */
  }
}

/**
 * Register this browser for alerts (the console's Alerts on This Device).
 * Upserts on the endpoint: a browser profile has one endpoint, and when a
 * different console user signs in on it the device becomes theirs.
 */
async function subscribeDevice(userId, { endpoint, keys }, userAgent = null) {
  const push = require("../../shared/push/push.service");
  const hash = await push.currentKeyFingerprint().catch(() => null);
  await db.query(
    `INSERT INTO platform.push_subscription (endpoint, platform_user_id, p256dh, auth, vapid_key_hash, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (endpoint) DO UPDATE
        SET platform_user_id = EXCLUDED.platform_user_id,
            p256dh = EXCLUDED.p256dh,
            auth = EXCLUDED.auth,
            vapid_key_hash = EXCLUDED.vapid_key_hash,
            user_agent = EXCLUDED.user_agent,
            last_error = NULL,
            last_failed_at = NULL`,
    [endpoint, userId, keys.p256dh, keys.auth, hash, userAgent ? String(userAgent).slice(0, 300) : null],
  );
  return { subscribed: true };
}

/** Stop alerts on this browser. Only the signed-in user's own row is removed. */
async function unsubscribeDevice(userId, endpoint) {
  const { rowCount } = await db.query(
    `DELETE FROM platform.push_subscription WHERE endpoint = $1 AND platform_user_id = $2`,
    [endpoint, userId],
  );
  return { removed: rowCount || 0 };
}

/** The public half of the deploy's VAPID key, or null when push is not set up. */
async function devicePublicKey() {
  const push = require("../../shared/push/push.service");
  return { public_key: (await push.getPublicKey()) || null };
}

/**
 * Who should be told about a platform-wide event.
 *
 * Resolved from the RBAC matrix rather than a configured recipient list, so
 * granting someone `errors.read` in the console is the single action that puts
 * them on call — there is no second list to forget to update. Root Admins are
 * included unconditionally because `requireCap` lets them bypass the capability
 * check, and an audience that excluded the people who can see everything would
 * be the wrong audience.
 */
async function capableUserIds(capability = "errors.read") {
  const { rows } = await db.query(
    `SELECT DISTINCT u.platform_user_id
       FROM platform.platform_user u
       LEFT JOIN platform.platform_role r  ON r.code = u.role
       LEFT JOIN platform.platform_role_permission rp
              ON rp.role_id = r.role_id AND rp.capability = $1
      WHERE u.is_active
        AND (u.role = 'PLATFORM_ROOT_ADMIN' OR rp.capability IS NOT NULL)`,
    [capability],
  );
  return rows.map((r) => r.platform_user_id);
}

/**
 * Has this recipient already been told about this signature recently?
 *
 * The dedupe key is (recipient, signature), NOT (rule, signature) — the rule is
 * an implementation detail of why they were told, and being told twice about one
 * outage because two rules matched is exactly the noise that gets a channel
 * ignored.
 */
async function recentlyNotified(userId, signature) {
  if (!signature) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM platform.notification
      WHERE to_user_id = $1
        AND type = 'error_escalation'
        AND metadata->>'error_signature' = $2
        AND created_at > now() - make_interval(mins => $3::int)
      LIMIT 1`,
    [userId, signature, ESCALATION_QUIET_MINUTES],
  );
  return rows.length > 0;
}

/**
 * Fan an escalation out to everyone who can act on it.
 *
 * Returns a summary rather than throwing, because the caller is the escalation
 * evaluator: a failure here must not prevent the email and webhook channels from
 * firing for the same incident. Losing one channel is a degradation; losing all
 * three because one of them threw is the outage going unreported.
 */
async function notifyCapable({ title, body, metadata = {}, capability = "errors.read" }) {
  try {
    const userIds = await capableUserIds(capability);
    if (!userIds.length) {
      logger.warn({ capability }, "[notifications] escalation had no eligible recipient");
      return { sent: 0, suppressed: 0, recipients: 0 };
    }

    let sent = 0;
    let suppressed = 0;
    for (const userId of userIds) {
      try {

        if (await recentlyNotified(userId, metadata.error_signature)) {
          suppressed += 1;
          continue;
        }

        // One bell line per fault (owner, 8 Dec 2026): its next escalation
        // rewrites the line rather than adding one under it.
        if (metadata.error_signature) {
          await alertLine({ toUserId: userId, alertKey: `fault:${metadata.error_signature}`, episode: "fault", type: "error_escalation", title, body, metadata });
        } else {
          await create({ toUserId: userId, type: "error_escalation", title, body, metadata });
        }
        sent += 1;
      } catch (err) {
        logger.warn({ err, userId }, "[notifications] could not notify one recipient");
      }
    }

    return { sent, suppressed, recipients: userIds.length };
  } catch (err) {
    logger.warn({ err }, "[notifications] escalation fan-out failed");
    return { sent: 0, suppressed: 0, recipients: 0, error: String(err.message || err) };
  }
}

/** GET /notifications — the bell's list. Always scoped to the caller. */
async function list(userId, { status = "all", limit = 30, before } = {}) {
  const lim = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || 30));
  const where = ["n.to_user_id = $1"];
  const params = [userId];

  if (status === "unread") where.push("n.read_at IS NULL");
  else if (status === "read") where.push("n.read_at IS NOT NULL");

  if (before) {
    params.push(before);
    where.push(`n.created_at < $${params.length}`);
  }

  params.push(lim);
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE ${where.join(" AND ")}
      ORDER BY n.created_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/** GET /notifications/unread-count — polled, so it is a COUNT and nothing else. */
async function unreadCount(userId) {
  const { rows } = await db.query(
    "SELECT COUNT(*)::int AS unread FROM platform.notification WHERE to_user_id = $1 AND read_at IS NULL",
    [userId],
  );
  return { unread: rows[0] ? rows[0].unread : 0 };
}

/**
 * Mark read. The `to_user_id = $2` predicate is the authorisation check, not a
 * filter — without it any authenticated platform user could mark another user's
 * notification read by guessing a uuid, which is a small thing that quietly
 * makes the unread count untrustworthy.
 *
 * COALESCE keeps the FIRST read time: when someone saw it is the interesting
 * question, and re-opening the bell should not rewrite that answer.
 */
async function markRead(id, userId) {
  const { rows } = await db.query(
    `UPDATE platform.notification
        SET read_at = COALESCE(read_at, now())
      WHERE notification_id = $1 AND to_user_id = $2
      RETURNING notification_id AS id, read_at`,
    [id, userId],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "Notification not found", 404);
  return rows[0];
}

async function markAllRead(userId) {
  const { rowCount } = await db.query(
    "UPDATE platform.notification SET read_at = now() WHERE to_user_id = $1 AND read_at IS NULL",
    [userId],
  );
  return { marked: rowCount };
}

/**
 * Retention. Read notifications older than the window are noise; UNREAD ones are
 * kept whatever their age, on the same reasoning as an unresolved error group —
 * something nobody has looked at is not something to delete on a schedule.
 */
async function purge({ days = 90 } = {}) {
  const { rowCount } = await db.query(
    `DELETE FROM platform.notification
      WHERE read_at IS NOT NULL AND created_at < now() - make_interval(days => $1::int)`,
    [days],
  );
  return { deleted: rowCount, days };
}

module.exports = {
  create,
  notifyCapable,
  capableUserIds,
  recentlyNotified,
  list,
  unreadCount,
  markRead,
  markAllRead,
  alertLine,
  mergeAlertRepeats,
  purge,
  subscribeDevice,
  unsubscribeDevice,
  devicePublicKey,
  ESCALATION_QUIET_MINUTES,
};
