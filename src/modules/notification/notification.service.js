/**
 * Notifications — the caller's own inbox. Rows are written by the event engine
 * (Watch-the-Watcher fan-out targets user_id); this module only READS the
 * caller's own notifications and marks them read. Never returns another user's
 * notifications (the previous generic CRUD leaked every tenant row). SQL in repo.
 */
"use strict";
const repo = require("./notification.repo");
const pushService = require("../../shared/push/push.service");
const emailService = require("../../services/email.service");
const { systemMailHtml } = require("../../services/mail-layout");
const alertMail = require("./notification.mail");
const { logger } = require("../../config/logger");
const { CATEGORIES, LIVE_IN_BOTH_MODES, categoryFor, isSecurityCategory } = require("../../shared/notifications/categories");
const events = require("./notification.events");
const { entityRoute, notificationInterrupt, notificationEmailDefault } = require("@praxis/shared");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const { AppError } = require("../../utils/errors");
const { inTransaction, afterCommit } = require("../../shared/db/tx");
const viewers = require("../../shared/db/viewer");
const wallWords = require("../../shared/db/wall-words");
const { plainly } = require("../../shared/notifications/plain-line");

const { timezoneOf, zonedWallClockToUtc } = require("../dashboard/workspace/workspace.time");

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A bare `YYYY-MM-DD` as midnight at the start of that day in the workplace zone. */
function dayStart(value, tz, field) {
  const m = DAY.exec(String(value));
  if (!m) throw new AppError("VALIDATION_ERROR", "Choose a valid date.", 422, { [field]: ["Use YYYY-MM-DD"] });
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new AppError("VALIDATION_ERROR", "That date does not exist.", 422, { [field]: ["Not a real date"] });
  }
  return { year, month, day, tz };
}

/**
 * The caller's inbox page. `from` / `to` are inclusive calendar days; they become
 * a half-open window of instants on the WORKPLACE clock, so "today" means the
 * tenant's today, not UTC's (a Lagos 00:30 notification is still today there).
 */
async function mine(client, actor, q = {}, gate = null) {
  const query = { ...q };
  if (q.from || q.to) {
    const tz = await timezoneOf(client);
    if (q.from) query.createdFrom = zonedWallClockToUtc(dayStart(q.from, tz, "from"), tz);
    if (q.to) {
      const d = dayStart(q.to, tz, "to");
      // Day AFTER `to`, exclusive: Date.UTC rolls month and year ends for us.
      const next = new Date(Date.UTC(d.year, d.month - 1, d.day + 1));
      query.createdBefore = zonedWallClockToUtc(
        { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() }, tz);
    }
  }
  return repo.mine(client, actor.user_id, query, gate);
}
// `gate`: what this reader may not see (notification.access.js), or null.
const summary = (client, actor, gate = null) => repo.summary(client, actor.user_id, gate);

/**
 * The words of a producer's own email (`notify({ mail })`), in the frame every
 * system email wears. Only these keys reach the frame: the spec rides the job
 * queue as JSON, and the frame escapes every one of them.
 */
function producerMailHtml(mail, brand) {
  return systemMailHtml({
    brand,
    heading: String(mail.heading || mail.subject || ""),
    preheader: String(mail.preheader || ""),
    lead: Array.isArray(mail.lead) ? mail.lead.map(String) : [],
    facts: Array.isArray(mail.facts) ? mail.facts.map((f) => ({ label: String(f.label), value: String(f.value) })) : [],
    list: mail.list && Array.isArray(mail.list.items) ? { title: String(mail.list.title || ""), items: mail.list.items.map(String) } : null,
    action: mail.action && mail.action.href ? { href: String(mail.action.href), label: String(mail.action.label || "") } : null,
    linkIntro: String(mail.linkIntro || ""),
    notes: Array.isArray(mail.notes) ? mail.notes.map(String) : [],
    footer: String(mail.footer || ""),
    lang: mail.lang === "fr" ? "fr" : "en",
  });
}

/**
 * Send ONE notification email, via the tenant's NOTIFICATIONS identity. NEVER
 * throws — a missing SMTP config, no address, or a send failure must not affect
 * the in-app notification or the caller's transaction.
 *
 * ── WHY IT NEITHER CHECKS THE PREFERENCE NOR LOOKS UP THE ADDRESS ───────────
 *
 * Both were done here, once per recipient, which put the per-user preference
 * query and a per-user `app_user` SELECT back on a path that PERF S5 had
 * deliberately batched — a fan-out to fifty finance users meant a hundred extra
 * round-trips. The decision and the address now arrive with the delivery plan,
 * resolved in one query each by the producer, and this function does the one
 * thing its name says.
 *
 * NOTE: this performs a network (SMTP) call. Transactional producers should call
 * notify() AFTER their commit so the DB transaction isn't held open across it —
 * or pass `ctx.tenantMeta`, which moves the whole of delivery onto the queue.
 */
/** A producer's own words, framed. The company ends the subject, as in every alert. */
function ownMail(mail, brand) {
  const company = alertMail.companyOf(brand);
  return {
    subject: company ? `${mail.subject} · ${company}` : String(mail.subject),
    html: producerMailHtml(mail, brand),
    text: String(mail.text || mail.subject),
    language: mail.lang === "en" || mail.lang === "fr" ? mail.lang : null,
  };
}

/** `alertMail.setting`, read at most once however many people a delivery emails. */
function onceFor(client) {
  let reading = null;
  return () => (reading ||= alertMail.setting(client));
}

/**
 * Where one notification goes. An ordinary alert goes to the work address. A
 * notice about the ACCOUNT (a new password, a new sign-in) goes to the sign-in
 * address as well when the two differ: the staff record is edited by HR, and
 * changing it must not be a way to hide such a notice from the account's owner.
 */
function addressesFor(person, isSecurity) {
  const work = person && person.email;
  if (!work) return null;
  const own = person.sign_in_email;
  return isSecurity && own && own.toLowerCase() !== work.toLowerCase() ? [work, own] : work;
}

async function deliverEmail(client, { userId, person, notification, why = "preference", on }) {
  try {
    const { mail = null, isSecurity = false } = notification;
    const to = addressesFor(person, isSecurity);
    if (!to) return false;
    // Whose mail it is, where the app opens, and the clock: read once for the
    // whole delivery (`shared`), not once per reader.
    const shared = await on();
    // A producer may write its own email (`notify({ mail })`): a questionnaire
    // says what it asks, until when, and where to answer. Everything else is
    // composed from the event's words and the record's facts, in the reader's
    // language (notification.mail.js). The in-app row and the push keep `title`
    // and `body` either way.
    const own = mail && typeof mail === "object" && mail.subject ? mail : null;
    const drawn = own ? ownMail(own, shared.brand) : alertMail.draw({ notification, person, why, on: shared });
    await emailService.send(client, {
      to,
      subject: drawn.subject,
      html: drawn.html,
      text: drawn.text,
      ...(drawn.language ? { language: drawn.language } : {}),
      // An alert is the app speaking, not a colleague writing: a sign-off under
      // "A cash request needs your approval" only pushed the button's own page
      // further down. A producer's own mail keeps the company's block.
      ...(own ? {} : { signature: "none" }),
      purpose: "NOTIFICATIONS",
      moduleKey: events.MODULE,
      // Security notices are a different send point from ordinary alerts,
      // because they are the ones a tenant most often wants coming from an
      // address people recognise — and they are also the ones nobody can
      // silence, so the From matters more, not less.
      sendPoint: isSecurity ? "notification.security" : "notification.alert",
    });
    return true;
  } catch (err) {
    logger.error({ err, user_id: userId }, "[notify] email delivery skipped/failed");
    // Audit 08/12: logged only. Our code failing is a fault; the Praxis relay
    // refusing is counted by email.service (service-health), and a tenant's own
    // mail server refusing is the tenant's settings.
    require("../../shared/observability/capture").captureIfOurs(err, { route: "notify/email" });
    return false;
  }
}

/**
 * Best-effort web-push to the user's registered devices. Push is a device-level
 * opt-in (subscribing IS the opt-in), so we mirror the in-app decision: push
 * only when the in-app notification was actually delivered. sendToUser reads the
 * tenant push_subscription table on the caller's client and no-ops cleanly when
 * push isn't configured (no VAPID / web-push). NEVER throws.
 *
 * Returns sendToUser's result so the caller can tell "no device registered"
 * from "three devices, all failed" — the email fallback turns on that
 * distinction.
 */
async function deliverPush(client, { userId, title, body, fr = null, url = "/notifications", tag, renotify, requireInteraction, urgency, badgeCount, data, actions, vibrate = null }) {
  try {
    return await pushService.sendToUser(client, {
      user_id: userId,
      title, body, fr, url, vibrate,
      // The old code sent `tag: userId` here, which told the OS that every
      // notification for a user REPLACED the previous one — five urgent mails
      // arrived and the phone showed one. Undefined unless a caller asks for
      // collapsing on a key that means something (a mail thread), which is the
      // only kind of collapsing that is ever right.
      tag,
      renotify, requireInteraction, urgency, badgeCount, data, actions,
    });
  } catch (err) {
    logger.error({ err, user_id: userId }, "[notify] push delivery skipped/failed");
    // sendToUser never throws by contract, so reaching here is our code.
    require("../../shared/observability/capture").capture(err, { route: "notify/push" });
    return { sent: 0, failed: 0, total: 0, reason: "threw" };
  }
}

/**
 * Tell a user, once, that the last device they had registered has stopped
 * receiving notifications.
 *
 * ── WHY THIS IS AN EMAIL AND NOT JUST A BANNER ──────────────────────────────
 *
 * The self-perpetuating failure: a browser silently rotates a subscription, the
 * old endpoint 410s, we prune it, and the user is unreachable by push. The
 * repair runs when they next open the app — but the reason they open the app is
 * usually that something notified them, and nothing can any more. The banner in
 * Settings is honest and useless on its own, because it only reaches somebody
 * who was already coming back.
 *
 * Rate-limited to once a day per user by an atomic claim in the repo, so two
 * workers pruning two devices in the same second cannot both send, and a device
 * that lapses again months later can still be reported.
 *
 * Never throws: this is a courtesy on the failure path of a notification, and
 * it must not be what stops the fallback email that follows it.
 */
async function noticeDeviceLapse(client, userId) {
  const remaining = await repo.countPushSubscriptions(client, userId);
  if (remaining > 0) return false;
  if (!(await repo.claimDeviceLapseNotice(client, userId))) return false;

  const people = await repo.activeEmailsFor(client, [userId]);
  const person = people.get(userId);
  if (!person || !person.email) return false;

  await deliverEmail(client, {
    userId, person, why: "device", on: onceFor(client),
    notification: {
      eventTypeKey: events.DEVICE_LAPSED,
      title: "Your phone or browser no longer gets notifications",
      body: "Open the app once to turn them back on.",
      linkUrl: alertMail.PREFERENCES_PATH,
    },
  });
  logger.warn({ user_id: userId }, "[push] last registered device lapsed; user notified by email");
  return true;
}

/**
 * The outbound half of a notification: push to every registered device, email
 * where the recipient wants it, and email ANYWAY where push reached nothing.
 *
 * ── WHY THIS IS ONE FUNCTION AND NOT TWO LOOPS AT THE CALL SITES ────────────
 *
 * It runs from two places — inline, on the caller's connection, and from the
 * `notification-deliver` job on a fresh one. Those must not be two
 * implementations: the queued path is the one that runs in production and the
 * inline path is the one the tests exercise, so a divergence between them is a
 * bug that only ever shows up live.
 *
 * ── THE FALLBACK RULE ───────────────────────────────────────────────────────
 *
 * When `emailFallback` is set and push delivered to ZERO devices, the email
 * goes out regardless of the EMAIL preference. That is the difference between
 * "we tried" and "they know". Two carve-outs, and both matter:
 *
 *   - It does NOT fire when the recipient SILENCED this category (`push:
 *     false`). Push was never attempted for them, and emailing anyway would
 *     route around an opt-out the user made on purpose.
 *   - It does NOT fire when push is unconfigured DEPLOYMENT-wide (`reason:
 *     "push not configured"`). That is an operations problem — no VAPID
 *     keypair — and papering over it with an email per notification would hide
 *     it while flooding every inbox. It is logged at error level instead.
 */
async function deliverOutbound(client, { recipients, notification }) {
  const {
    title, body = null, titleFr = null, bodyFr = null, isSecurity = false,
    url = "/notifications", tag, renotify = false, requireInteraction = false,
    urgency = "normal", data = null, actions = null, emailFallback = false,
    emailWhy = isSecurity ? "security" : "preference",
  } = notification || {};

  const list = (recipients || []).filter((r) => r.userId || r.user_id);
  if (!list.length) return { pushed: 0, emailed: 0, fellBack: 0, recipients: 0 };

  // Every address that could be needed, in ONE query — the recipients who want
  // email, plus (when the fallback is armed) the ones who might turn out to
  // need it because push reached nothing. Doing this per recipient inside the
  // loop is what PERF S5 removed and what an earlier draft of this function
  // quietly reintroduced.
  const mayEmail = list
    .filter((r) => r.email || emailFallback)
    .map((r) => r.userId || r.user_id);
  // `Promise.resolve(...)` because a repo double in a test may answer
  // synchronously, and calling `.catch` on a bare value throws.
  const people = mayEmail.length
    ? (await Promise.resolve(repo.activeEmailsFor(client, mayEmail)).catch(() => null)) || new Map()
    : new Map();

  const on = onceFor(client);

  // The phone speaks the language each reader has the app in (WSP-03). English
  // when it cannot be read: the alert matters more than its language.
  const inFrench = titleFr && typeof repo.frenchReaders === "function"
    ? (await Promise.resolve(repo.frenchReaders(client, list.map((r) => r.userId || r.user_id))).catch(() => null)) || new Set()
    : new Set();

  let pushed = 0;
  let emailed = 0;
  let fellBack = 0;

  for (const r of list) {
    const userId = r.userId || r.user_id;

    // `push: false` means the recipient silenced this category in the product.
    // Not attempted, and — critically — NOT a trigger for the email fallback:
    // falling back for somebody who opted out would route around the opt-out.
    const suppressed = r.push === false;
     
    const push = suppressed
      ? { sent: 0, reason: "suppressed by preference" }
       
      : await deliverPush(client, {
        userId, url, tag, renotify, urgency,
        ...(inFrench.has(userId) ? { title: titleFr, body: bodyFr } : { title, body }),
        // The recipient's own answer wins over the notification's blanket one.
        // `requireInteraction` used to be "HIGH priority" for everybody; it is
        // now "this person asked to be interrupted by this category", which is
        // the same thing by default and different for anyone who changed it.
        requireInteraction: r.interrupt === true ? true : requireInteraction,
        // Only for an interrupt. A phone that buzzes for a posted invoice is a
        // phone whose owner turns the whole channel off.
        vibrate: r.interrupt === true ? [200, 100, 200] : null,
        badgeCount: Number.isFinite(r.badgeCount) ? r.badgeCount : null,
        data, actions,
      });
    pushed += push.sent || 0;

    if (push.reason === "push not configured") {
      logger.error(
        { user_id: userId },
        "[notify] web-push is not configured on this deployment — no VAPID keypair. " +
        "Notifications cannot reach a closed app until one is generated in the Platform Console.",
      );
    }

    // EVERY device this user had is gone — the push services returned 404/410
    // for all of them and they have just been pruned. Usually a rotation the
    // service worker could not report, sometimes an uninstall or cleared site
    // data. Either way the user is now unreachable by push and nothing else
    // would ever tell them: the in-app banner only helps someone who already
    // came back, and the reason they are not coming back is that the
    // notifications stopped. So one email breaks that loop.
    if (push.pruned > 0 && push.sent === 0) {
      try {
         
        await noticeDeviceLapse(client, userId);
      } catch {
        /* @silent:storage best-effort; the fallback email below still goes */
      }
    }

    const person = people.get(userId);
    if (r.email) {
       
      if (await deliverEmail(client, { userId, person, notification, why: emailWhy, on })) emailed += 1;
    } else if (
      emailFallback
      && !suppressed
      && !(push.sent > 0)
      && push.reason !== "push not configured"
    ) {
      // Nothing reached a device, and the recipient did not ask for silence.
      // Email is the last channel that can still reach this person today, so it
      // goes out over the (opt-in, default-off) email preference.
       
      if (await deliverEmail(client, { userId, person, notification, why: "fallback", on })) {
        emailed += 1;
        fellBack += 1;
      }
    }
  }

  return { pushed, emailed, fellBack, recipients: list.length };
}

/**
 * The tenant this delivery belongs to, for the queue — or null when we cannot
 * tell, in which case delivery stays inline.
 *
 * A caller inside a worker already holds `tenantMeta` and passes it through
 * `ctx`. A caller on a request path does not, but the ambient request context
 * carries the tenant slug (config/request-context, set by the tenant-context
 * middleware), which resolves to the same metadata. The result is memoised for
 * a minute because it is a platform-database read on the path of every
 * notification and the answer changes about never.
 */
const TENANT_META_TTL_MS = 60_000;
const tenantMetaCache = new Map();

async function resolveTenantMeta(ctx = {}) {
  if (ctx && ctx.tenantMeta) return ctx.tenantMeta;
  try {
     
    const requestContext = require("../../config/request-context");
    const slug = requestContext.getTenant();
    if (!slug) return null;
    const hit = tenantMetaCache.get(slug);
    if (hit && Date.now() - hit.at < TENANT_META_TTL_MS) return hit.meta;
     
    const registry = require("../../services/tenant/registry.service");
    const meta = await registry.resolveBySlug(slug);
    tenantMetaCache.set(slug, { meta, at: Date.now() });
    return meta;
  } catch {
    /* @silent:storage the platform lookup failed; inline delivery is the
       defined degradation and is what happened before the queue existed. */
    return null;
  }
}

/**
 * Hand the outbound half to the worker, or report that we could not.
 *
 * ── WHY THE QUEUE, AND WHY IT MATTERS MOST FOR MAIL ─────────────────────────
 *
 * Inline, an SMTP send and one HTTPS request per registered device happen while
 * the producer's WRITE TRANSACTION IS STILL OPEN — pinning a pooled connection
 * and holding locks on the business row for the length of two network calls to
 * third parties. Worse, there is no retry: a transient 500 from FCM meant the
 * notification was logged at warn level and gone for ever. For the one category
 * the product cannot afford to drop, "best-effort, once" is not good enough.
 *
 * Queued, delivery gets BullMQ's five attempts with exponential backoff and a
 * dead-letter, and the transaction closes as soon as the in-app rows are
 * written.
 *
 * Returns false when there is no tenant context or no Redis — the caller then
 * delivers inline, exactly as before, so nothing depends on the queue being up.
 */
/** How long a delivery that confirms its in-app row waits before first looking. */
const CONFIRM_DELAY_MS = 1000;

/**
 * LIVE or TEST, read from the CONNECTION the alert was written on.
 *
 * The caller's `ctx.env` was believed until 22/12/2026, and about thirty
 * callers never set it: a colleague mentioned on a TEST candidate got a real
 * email and a real push, linking to a record LIVE does not have. The
 * connection cannot forget which schema it is on; `ctx.env` remains for a
 * caller that passes a connection without the stamp.
 */
function envOf(client, ctx) {
  const stamped = client && client[Symbol.for("praxis.conn.env")];
  if (stamped) return stamped === "sandbox" ? "sandbox" : "live";
  return ctx && ctx.env === "sandbox" ? "sandbox" : "live";
}

async function enqueueDelivery(client, ctx, { recipients, notification }) {
  if (!recipients || !recipients.length) return true;
  const tenantMeta = await resolveTenantMeta(ctx);
  if (!tenantMeta) return false;
  try {
     
    const { enqueue } = require("../../jobs/queue-producer");
    await enqueue(
      "notification-deliver",
      "deliver",
      { tenantMeta, env: envOf(client, ctx), recipients, notification },
      // The default five attempts with exponential backoff. A push service
      // returning 5xx is the case this exists for and it is usually over in
      // seconds; `removeOnFail` is kept so a persistent failure stays visible
      // in the queue rather than being swept away.
      //
      // A delivery that waits for its in-app row (`confirmNotificationId`)
      // starts a second late, so the producer's transaction has usually
      // committed by the time the worker looks; the handler retries if not.
      {
        removeOnComplete: 500, removeOnFail: 500,
        ...(notification && notification.confirmNotificationId ? { delay: CONFIRM_DELAY_MS } : {}),
      },
    );
    return true;
  } catch (err) {
    logger.warn({ err }, "[notify] could not queue delivery — falling back to inline");
    return false;
  }
}

/**
 * Canonical notification producer. Derives the category from the event type
 * (unless one is passed), and — for NON-security categories — honours the
 * recipient's per-(channel, category) preferences before delivering. Security
 * categories are unconditional (a user can't silence "your password changed").
 * Writes the IN_APP row (the source of truth) and fans out to EMAIL + web-push
 * best-effort. Returns the inserted in-app row, or null when in-app is
 * suppressed by pref. Runs on the caller's connection so the in-app write can
 * join the triggering transaction; email/push are best-effort side effects.
 */
/**
 * PERF S5. Notify many users with a fixed number of round-trips.
 *
 * The fan-out loop called `notify()` once per recipient, and each call issued
 * ~4-5 further queries: isChannelEnabled(IN_APP), insertForUser,
 * isChannelEnabled(EMAIL), a SELECT on app_user, then the send. For an event
 * notifying 50 finance users — `invoice.posted`, `payment.received` and
 * `dossier.created` are all on the allowlist, so this is the normal path — that
 * is ~250 SEQUENTIAL round-trips WHILE HOLDING A WRITE TRANSACTION OPEN,
 * pinning one of the eight pooled connections and extending the lock window on
 * the business row for the whole duration.
 *
 * This is four queries regardless of recipient count:
 *   1. preferences for everyone, both channels, one statement
 *   2. one multi-row INSERT for the in-app rows
 *   3. addresses for everyone who wants email
 *   4. …then the sends, which are external I/O, not database work
 *
 * The sends stay inside the caller's transaction rather than being deferred.
 * That is a deliberate limit on the scope of this change: moving them out means
 * deciding what happens when the transaction rolls back after an email has
 * gone, which is a correctness question, not a performance one. The queue
 * already exists (BullMQ) and is the right home for them; this change removes
 * the ~246 unnecessary DATABASE round-trips without touching that question.
 */
/**
 * The destination a notification carries, resolved once for both surfaces.
 *
 * ── WHY THE TWO ANSWERS DIFFER ─────────────────────────────────────────────
 *
 * `linkUrl` is what the in-app row navigates to, and it is NULL when there is
 * nowhere meaningful to go. That null is the point: a row with no destination
 * renders as text, so the user is never handed something that looks clickable
 * and isn't. Defaulting it to `/notifications` would have been the dead click
 * again, one indirection along — click a notification, arrive at the list of
 * notifications you clicked it from.
 *
 * `pushUrl` always has a value, because tapping a phone banner must open the
 * app; with nothing better, the inbox IS the right landing.
 *
 * An explicit `url` from the producer always wins over the map. Mail knows to
 * send `/comms/mail?thread=…` — the inbox goes to that email, in its own
 * mailbox and folder — and no type-and-id mapping can derive that.
 */
function resolveDestination({ url, entityRef }) {
  const explicit = typeof url === "string" && url.trim() ? url.trim() : null;
  const derived = explicit ? null : entityRoute.urlFor(entityRef);
  const linkUrl = explicit || derived || null;
  return { linkUrl, pushUrl: linkUrl || "/notifications" };
}

/**
 * Tell a user's open tabs, now, that something landed.
 *
 * ── WHY THIS EXISTS ALONGSIDE THE BADGE POLL ───────────────────────────────
 *
 * The badge is a 60-second TanStack poll that pauses while the tab is hidden
 * (app-shell.tsx, PERF S15 — and pausing it was right, it was 33 req/s of
 * nothing). But it means the in-app answer to "has anything happened" could be
 * a minute stale on a screen somebody is actively looking at, and there was no
 * sound or toast to cover the gap. For an approval that is a truck not loading.
 *
 * So the row is announced on the user's own socket room the moment it is
 * written. The poll stays exactly as it is: it is now the RECONCILER for a tab
 * that was asleep or a socket that was down, rather than the only path.
 *
 * It leaves once the caller's transaction has committed. The tab that hears it
 * re-reads its page at once, and nothing tells it to look again: heard from
 * inside the transaction, an approval re-read the order as it was before the
 * approval, and it stayed so (TRO-03, 26/12/2026). A transaction that is rolled
 * back announces nothing. One opened with a raw BEGIN is not seen here, and is
 * announced at once as before.
 *
 * Best-effort and never awaited into the caller's transaction. In the worker
 * it goes out through the Redis emitter (realtime/index.js). A missed live event
 * costs latency; the notification itself is saved.
 */
function announce(client, recipients, notification, inserted) {
  try {
    const slug = requestContext.getTenant();
    // The row lives in this env's schema, so only this env's tabs hear it.
    // Except Smart Comms: chat and calls are live in both modes, so a colleague's
    // message is heard by a tab in TEST as well (smartcomm/smartcomm.env.js), and
    // so is an answer to a ticket.
    const env = requestContext.getEnv();
    const comms = LIVE_IN_BOTH_MODES.includes(notification.category);
    if (!slug || (!env && !comms) || !inserted || !inserted.length) return;
    const send = comms
      ? (userId, payload) => realtime.publishToCommsUser(slug, userId, "notification:new", payload)
      : (userId, payload) => realtime.publishToUser(slug, env, userId, "notification:new", payload);
    const byUser = new Map(recipients.map((r) => [r.userId, r]));
    // Addressed now, while the tenant and the mode are the caller's own.
    const letters = inserted.map((row) => {
      const r = byUser.get(row.user_id);
      return [row.user_id, {
        notification_id: row.notification_id,
        // Both languages: the tab says it in the one its screen is in.
        title: notification.title,
        body: notification.body ?? null,
        title_fr: notification.titleFr ?? null,
        body_fr: notification.bodyFr ?? null,
        priority: notification.priority ?? "NORMAL",
        category: notification.category ?? null,
        link_url: notification.linkUrl ?? null,
        // What it is about, so the screen that is open can tell whether to
        // re-read itself (tenant review 29 Sep 2026, item 1.6 — a client's
        // upload appears on the open Client 360 without a reload).
        event_type_key: notification.eventTypeKey ?? null,
        entity_ref: notification.entityRef ?? null,
        // Per RECIPIENT, not per notification: two people can hold opposite
        // preferences about the same category, and the one who silenced it must
        // not hear the other's tone.
        interrupt: r ? r.interrupt === true : false,
        created_at: new Date().toISOString(),
      }];
    });
    const tell = () => letters.forEach((l) => send(...l));
    if (inTransaction(client)) afterCommit(client, tell);
    else tell();
  } catch {
    /* @silent:teardown — the socket layer is an enrichment on a committed row. */
  }
}

/**
 * "At most one email per person per conversation per window" (tenant review
 * 29 Sep 2026, D3): a client who sends five files in a minute is five bells
 * and five pushes — each is something to open — but ONE email, because an
 * inbox that fills with a client's burst is an inbox somebody filters.
 *
 * The first notification in the window claims it and emails; the rest of the
 * window's notifications keep their in-app row and push and skip the email.
 * Redis `SET NX EX` makes the claim fleet-wide, exactly like the 60-second
 * dedupe above; the process-local map is the fallback when Redis is down.
 * Returns true when THIS call may email.
 */
const emailWindows = new Map();
async function claimEmailWindow(key, seconds) {
  if (!key) return true;
  const redis = tryRedis();
  if (redis) {
    try {
      const ok = await redis.set(`notify:email-window:${key}`, "1", "NX", "EX", Math.max(1, Math.round(seconds)));
      if (ok === null) return false;
      if (ok === "OK") return true;
    } catch {
      /* @silent:storage Redis down — degrade to the process-local map */
    }
  }
  const now = Date.now();
  const prev = emailWindows.get(key);
  if (prev && now - prev < seconds * 1000) return false;
  emailWindows.set(key, now);
  if (emailWindows.size > 5000) emailWindows.delete(emailWindows.keys().next().value);
  return true;
}

/**
 * What the alert's email needs beyond the title and the line: the record's facts
 * and what the producer knows (`about`; the list is in shared/notifications/mail/
 * compose.js). Read here, on the producer's connection, once for the whole
 * fan-out, and only when somebody may be emailed or there are French words to
 * choose (`factsOf`: the two ask for the same reading, which is done once).
 */
function factsOf(client, { entityRef, about }) {
  let read = null;
  return () => (read = read || alertMail.gather(client, { entityRef, about }));
}

async function mailParts(recipients, { facts, emailFallback, isSecurity, asked, mail = null }) {
  if (mail || !recipients.some((r) => r.email || emailFallback)) return {};
  return {
    ...(await facts()),
    emailWhy: isSecurity ? "security" : asked ? "asked" : "preference",
  };
}

async function notifyMany(client, userIds, notice = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (ids.length === 0 || !notice.title) return 0;
  // The readers can be of both companies whoever set this off, and each side is
  // told what it may know (the company wall, ACC-09).
  return viewers.asSystem(client, async () => {
    const said = await plainly(client, notice);
    let told = 0;
    for (const side of await wallWords.bySide(client, ids)) told += await notifySide(client, side, said);
    return told;
  });
}

/** `notifyMany` for people who may all be told the same. */
async function notifySide(client, ids, {
  eventTypeKey = null, title, body = null, entityRef = null, priority = "NORMAL", category = null,
  url = null, pushTag = undefined, renotify = false, requireInteraction = false,
  urgency = "normal", pushData = null, actions = null, emailFallback = false, force = false, ctx = {},
  silentFor = [], emailOnceEvery = null, confirmCommitted = false, about = null, fr = null,
}) {
  const wall = await wallWords.forReader(client, ids[0], entityRef);
  if (!wall.ok) return 0;
  const cat = category || categoryFor(eventTypeKey);
  const isSecurity = isSecurityCategory(cat);
  const forced = force === true;

  // 1. every preference for every recipient, one query.
  // INTERRUPT rides the same table and the same round-trip. A security
  // notification skips the preference read entirely (it ignores preferences by
  // design), which also means it always takes the computed default — and that
  // default is `true`, because the fan-out forces security events to HIGH.
  // `force` (13975 task blockages) skips it for the same reason: nothing it
  // would read is allowed to change the answer.
  const prefs = (isSecurity || forced) ? new Map() : await repo.preferencesFor(client, ids, ["IN_APP", "EMAIL", "INTERRUPT"], cat);
  // Absence of a row means enabled for IN_APP; for EMAIL it means the
  // CATEGORY's default (notification-email-default.js): on where somebody is
  // waiting on the reader (tasks, client activity, approvals), off elsewhere.
  const wantsInApp = (u) => forced || isSecurity || prefs.get(`${u}:IN_APP`) !== false;
  const emailDefault = notificationEmailDefault.emailDefaultFor(cat);
  const wantsEmail = (u) => forced || isSecurity || (prefs.get(`${u}:EMAIL`) ?? emailDefault);
  const wantsInterrupt = (u) => notificationInterrupt.interruptFor({
    priority, category: cat, preference: prefs.get(`${u}:INTERRUPT`),
  });

  // 2. one INSERT for all in-app rows.
  const inAppUsers = ids.filter(wantsInApp);
  const { linkUrl, pushUrl } = resolveDestination({ url, entityRef });
  const facts = factsOf(client, { entityRef, about });
  const french = await wall.words(await alertMail.inFrench(client, { eventTypeKey, title, body, entityRef }, { fr, facts }));
  const said = await wall.words({ title, body, data: pushData });
  const inserted = await repo.insertForUsers(client, inAppUsers, {
    eventTypeKey, title: said.title, body: said.body, entityRef, priority, category: cat, linkUrl, ...french,
  });

  // 3. the badge number each recipient's phone should show, one query. Read
  //    AFTER the insert so the count includes the notification being delivered.
  const badges = await repo.unreadCountsFor(client, ids).catch(() => new Map());

  // 4. the outbound plan. Push mirrors the in-app decision (delivered in-app,
  //    or security) exactly as it did before — a user who silenced a category
  //    in the product has not asked to be woken by it on a phone.
  const inAppSet = new Set(inAppUsers);
  // `silentFor`: people inside their quiet hours get the in-app row only
  // (calls audit A11). Never applied to security or forced notifications.
  const silent = new Set(forced || isSecurity ? [] : silentFor);
  // One email per person per window (`emailOnceEvery: { key, seconds }`):
  // claimed only for the people who would be emailed, so a person who opted
  // out never spends anybody's window.
  const grouped = new Set();
  if (emailOnceEvery && emailOnceEvery.key && !forced && !isSecurity) {
    for (const userId of ids) {
      if (!wantsEmail(userId) || silent.has(userId)) continue;
      if (!(await claimEmailWindow(`${emailOnceEvery.key}:${userId}`, emailOnceEvery.seconds || 900))) grouped.add(userId);
    }
  }
  const recipients = ids.map((userId) => ({
    userId,
    email: wantsEmail(userId) && !silent.has(userId) && !grouped.has(userId),
    push: forced || isSecurity || (inAppSet.has(userId) && !silent.has(userId)),
    badgeCount: badges.get(userId) ?? null,
    interrupt: wantsInterrupt(userId),
  })).filter((r) => r.email || r.push);

  const notification = {
    title: said.title, body: said.body, ...french, category: cat, isSecurity, priority, linkUrl,
    url: pushUrl, tag: pushTag, renotify, requireInteraction, urgency,
    data: said.data, actions, emailFallback, eventTypeKey, entityRef,
    // `confirmCommitted`, as in `notify`: one of the rows is enough, because
    // they are written by one INSERT and appear together or not at all.
    confirmNotificationId: confirmCommitted && inserted.length ? inserted[0].notification_id : null,
    ...(await wall.words(await mailParts(recipients, { facts, emailFallback, isSecurity, asked: forced }))),
  };

  // Live first: the people with the app open should learn about this before the
  // push round-trip, not after it. Everyone who got an in-app row is told,
  // including anyone filtered out of `recipients` for having no outbound
  // channel — their screen is still a screen.
  announce(
    client,
    inAppUsers.map((u) => ({ userId: u, interrupt: wantsInterrupt(u) })),
    notification,
    inserted,
  );

  // 5. delivery. Queued where we can tell which tenant this is — that takes the
  //    SMTP and web-push calls out of the caller's open transaction and buys
  //    them retries. Inline otherwise, which is what always happened and what
  //    the unit tests exercise.
  if (!(await enqueueDelivery(client, ctx, { recipients, notification }))) {
    await deliverOutbound(client, { recipients, notification });
  }

  return inserted.length;
}

const DEDUPE_MS = 60_000;
const DEDUPE_TTL_S = Math.ceil(DEDUPE_MS / 1000);
const recentDedupe = new Map();

function shouldDedupe(key) {
  if (!key) return false;
  const now = Date.now();
  const prev = recentDedupe.get(key);
  if (prev && now - prev < DEDUPE_MS) return true;
  recentDedupe.set(key, now);
  if (recentDedupe.size > 5000) recentDedupe.delete(recentDedupe.keys().next().value);
  return false;
}

/**
 * P5-2. The in-memory Map is correct inside one process and wrong everywhere
 * else: two API replicas, or a worker restart inside the 60s window, both
 * deliver the same event twice. Redis `SET NX EX 60` is the same 60-second
 * claim across the fleet. The Map stays as the fallback when Redis is down
 * or uninitialised (tests, a cold boot) so the guarantee degrades to
 * process-local rather than disappearing.
 *
 * Returns true when this key has already been claimed inside the window.
 */
function tryRedis() {
  try {
    return require("../../config/redis").getClient();
  } catch {
    return null;
  }
}

async function claimDedupe(key) {
  if (!key) return false;
  const redis = tryRedis();
  if (redis) {
    try {
      const ok = await redis.set(`notify:dedupe:${key}`, "1", "NX", "EX", DEDUPE_TTL_S);
      if (ok === null) return true;
      if (ok === "OK") return false;
    } catch {
      /* @silent:storage Redis down — degrade to the process-local map */
    }
  }
  return shouldDedupe(key);
}

async function notify(client, notice = {}) {
  if (!notice.userId || !notice.title) return null;
  // Written to its reader, whoever set it off: their preferences and addresses
  // are read, and what they may be told is decided, as neither of the two.
  return viewers.asSystem(client, async () => notifyOne(client, await plainly(client, notice)));
}

async function notifyOne(client, {
  userId, eventTypeKey = null, title, body = null, entityRef = null, priority = "NORMAL",
  category = null, dedupeKey = null,
  url = null, pushTag = undefined, renotify = false, requireInteraction = false,
  urgency = "normal", pushData = null, actions = null, emailFallback = false, forceEmail = false,
  force = false, ctx = {}, emailOnceEvery = null, confirmCommitted = false, inAppOnly = false,
  noEmail = false, mail = null, about = null, fr = null,
}) {
  const wall = await wallWords.forReader(client, userId, entityRef);
  if (!wall.ok) return null;
  const cat = category || categoryFor(eventTypeKey);
  const isSecurity = isSecurityCategory(cat);
  if (dedupeKey && await claimDedupe(dedupeKey)) {
    return null;
  }

  const { linkUrl, pushUrl } = resolveDestination({ url, entityRef });

  // `force` outranks every preference on every channel: in-app row, push and
  // (below) email all fire as if the recipient had opted into everything. It
  // is NOT the security category — the notification still files under its own
  // category in the inbox and in Preferences — it is the delivery contract of
  // exactly one producer today: a raised task blockage (13975), where "one
  // hold nobody noticed" costs more than every unwanted alert combined. New
  // callers should earn the same bar before reaching for it.
  const facts = factsOf(client, { entityRef, about });
  const french = await wall.words(await alertMail.inFrench(client, { eventTypeKey, title, body, entityRef }, { fr, facts }));
  const said = await wall.words({ title, body, data: pushData, mail });
  let inApp = null;
  if (force || isSecurity || (await repo.isChannelEnabled(client, userId, "IN_APP", cat))) {
    inApp = await repo.insertForUser(client, { userId, eventTypeKey, title: said.title, body: said.body, entityRef, priority, category: cat, linkUrl, ...french });
  }

  // The recipient's badge number, read after the insert so it counts this one.
  let badgeCount = null;
  try {
    badgeCount = await repo.unreadCount(client, userId);
  } catch {
    /* @silent:storage the badge is an enrichment; a notification without one
       still arrives, it just does not update the number on the app icon. */
  }

  // EMAIL fan-out honours its own preference (checked inside deliverOutbound
  // via the `email` flag below); PUSH mirrors the in-app decision, since a user
  // who silenced a category in the product has not asked for it on a phone.
  //
  // The default handed to the preference read is the CATEGORY's: opt-in (false)
  // everywhere except the tasks exception (notification-email-default.js),
  // which is opt-out because the people a task notifies are the people already
  // on it. `forceEmail` still outranks both, and an explicit opt-out row still
  // beats the default — precedence is unchanged for every category.
  //
  // `forceEmail` is the ONE-recorded exception, and it is deliberately narrow:
  // a reminder's author can tick "email me/them about this one" (PR 3). The
  // recipient has not silenced the CATEGORY — if they had, `inApp` is null and
  // push never went out — they only never asked for this kind of alert on
  // email, and one named person with context overrode that for one deadline.
  // It is narrow on purpose: it does not authorise broadcast, it does not
  // re-engage a silenced channel, and it is recorded against the reminder at
  // write, so "who asked" is answerable from the row.
  //
  // `noEmail`: a step that tells the reader nothing to act on, in a category
  // whose email is on because the rest of it does ("we have started on your
  // ticket", owner, 26/12/2026). The bell and the phone still say it.
  const wantsEmail =
    force ||
    isSecurity ||
    forceEmail === true ||
    (!noEmail && await repo.isChannelEnabled(
      client,
      userId,
      "EMAIL",
      cat,
      notificationEmailDefault.emailDefaultFor(cat),
    ));
  // `null` as the default rather than a boolean: "no row" must reach
  // `interruptFor` as absent so it computes the default, and a boolean default
  // here would silently pin every user to it.
  const storedInterrupt = isSecurity
    ? null
    : await repo.isChannelEnabled(client, userId, "INTERRUPT", cat, null);
  const interrupt = notificationInterrupt.interruptFor({
    priority, category: cat, preference: storedInterrupt,
  });
  // One email per person per conversation per window — see claimEmailWindow.
  const emailNow = wantsEmail && (force || isSecurity || !emailOnceEvery || !emailOnceEvery.key
    || (await claimEmailWindow(`${emailOnceEvery.key}:${userId}`, emailOnceEvery.seconds || 900)));
  const recipients = [{ userId, email: emailNow, push: Boolean(inApp) || isSecurity, badgeCount, interrupt }];
  const notification = {
    title: said.title, body: said.body, ...french, category: cat, isSecurity, priority, linkUrl,
    url: pushUrl, tag: pushTag, renotify, requireInteraction, urgency,
    data: said.data, actions, emailFallback, eventTypeKey, entityRef,
    // `mail`: the producer's own email, when one title and one line are not
    // enough to act on (deliverEmail). Plain JSON, so it rides the queue.
    ...(mail ? { mail: said.mail } : {}),
    // `confirmCommitted`: the worker sends only once this in-app row is visible,
    // i.e. once the transaction that wrote it (and the change it announces) has
    // committed. Queued from inside that transaction, the push could otherwise
    // ring a phone about an approval that was then rolled back.
    confirmNotificationId: confirmCommitted && inApp ? inApp.notification_id : null,
    ...(await wall.words(await mailParts(inAppOnly && !isSecurity && !force ? [] : recipients, {
      facts, emailFallback, isSecurity, mail, asked: force || forceEmail === true,
    }))),
  };

  if (inApp) announce(client, recipients, notification, [{ notification_id: inApp.notification_id, user_id: userId }]);

  // `inAppOnly`: the bell, the badge and the open tab's live update, nothing
  // that reaches a phone or an inbox. An approval's intermediate step tells its
  // requester this way; the push is kept for the decision itself.
  if (inAppOnly && !isSecurity && !force) return inApp;

  if (!(await enqueueDelivery(client, ctx, { recipients, notification }))) {
    await deliverOutbound(client, { recipients, notification });
  }

  return inApp;
}

/** The category catalog for the Preferences UI (label + which are locked-on). */
const listCategories = () => CATEGORIES;
const unreadCount = async (client, actor, gate = null) => ({ unread: await repo.unreadCount(client, actor.user_id, gate) });
async function markRead(client, { id, actor }) {
  const r = await repo.markRead(client, id, actor.user_id);
  if (!r) throw new AppError("NOT_FOUND", "Notification not found or not yours", 404);
  return { read: true, notification_id: id };
}
const markAllRead = async (client, actor) => ({ marked: await repo.markAllRead(client, actor.user_id) });

// ── Preferences (1.2) — self-service; a user only ever reads/writes their own. ──
const getPreferences = (client, actor) => repo.getPreferences(client, actor.user_id);
const setPreferences = (client, { actor, prefs }) => repo.putPreferences(client, actor.user_id, prefs);

// ── Web-Push opt-in ──
// The VAPID public key the browser needs for pushManager.subscribe(). Deploy-wide
// (resolved by shared/push/push.service). null when push isn't configured yet.
const pushPublicKey = async () => ({ public_key: await pushService.getPublicKey() });

/**
 * A rotation token and its hash. The plaintext is shown to the browser exactly
 * once; only the hash is ever stored. See migration 12752.
 */
function mintRotationToken() {
  const crypto = require("node:crypto");
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: crypto.createHash("sha256").update(token).digest("hex") };
}

const hashRotationToken = (token) =>
  require("node:crypto").createHash("sha256").update(String(token)).digest("hex");

/**
 * The fingerprint of the VAPID key in force, or null if it cannot be read.
 *
 * Null is a first-class answer: a subscription with no fingerprint is treated
 * as "cannot tell" everywhere downstream and is attempted rather than dropped,
 * so an unreachable platform store costs a diagnostic, never a device.
 */
async function currentKeyHash() {
  try {
    return (await pushService.currentKeyFingerprint()) || null;
  } catch {
    /* @silent:storage — the platform settings store is unreachable. */
    return null;
  }
}

async function subscribePush(client, actor, { subscription, userAgent }) {
  const s = subscription || {};
  const keys = s.keys || {};
  if (!s.endpoint || !keys.p256dh || !keys.auth) {
    throw new AppError("INVALID_SUBSCRIPTION", "A valid PushSubscription (endpoint + keys) is required", 422);
  }
  await repo.savePushSubscription(client, actor.user_id, {
    endpoint: s.endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent,
    // Which key this browser subscribed with. A subscription outlives the key
    // it was minted for only in the sense that the ROW does — the endpoint
    // stops accepting our signature the moment the deploy's VAPID pair is
    // rotated, and answers 403 rather than 410, which is how that outage
    // stayed invisible. Recording the fingerprint is what lets a later send
    // recognise it without having to be told by a push service.
    vapidKeyHash: await currentKeyHash(),
  });

  // This user has a working device again, so any standing "you went quiet"
  // state is stale. Cleared here rather than on the next notification so the
  // Settings banner disappears the moment the user fixes it.
  try {
    await repo.clearDeviceLapse(client, actor.user_id);
  } catch {
    /* @silent:storage the subscription is the outcome; the lapse row is a hint */
  }

  // The token that lets the SERVICE WORKER re-register this device on its own
  // when the browser rotates the subscription, with no session to authenticate
  // with. Issued fresh on every subscribe, which also re-arms a device whose
  // token was spent.
  let rotation_token = null;
  try {
    const minted = mintRotationToken();
    await repo.setRotationToken(client, s.endpoint, minted.hash);
    rotation_token = minted.token;
  } catch (err) {
    // A deployment whose 12752 migration has not run yet still subscribes; it
    // just falls back to repairing rotations on the next app boot.
    logger.warn({ err }, "[push] rotation token not issued");
  }
  return { subscribed: true, rotation_token };
}

/**
 * Move a device's subscription to its new endpoint. UNAUTHENTICATED by
 * necessity — the caller is a service worker, which holds no session — and
 * authorised entirely by the rotation token.
 *
 * The token is single-use and cleared inside the same UPDATE that moves the
 * row, so a replay finds nothing. A fresh token is issued and returned for the
 * next rotation; if issuing it fails the rotation still stands, and that device
 * falls back to boot-time repair from then on.
 */
async function rotatePush(client, { rotationToken, subscription }) {
  const s = subscription || {};
  const keys = s.keys || {};
  if (!rotationToken || !s.endpoint || !keys.p256dh || !keys.auth) {
    throw new AppError("INVALID_ROTATION", "A rotation token and a valid PushSubscription are required", 422);
  }
  const moved = await repo.rotatePushSubscription(client, {
    tokenHash: hashRotationToken(rotationToken),
    endpoint: s.endpoint, p256dh: keys.p256dh, auth: keys.auth,
    // A browser-initiated rotation re-subscribes with the SAME application
    // server key it already held (push-handler.js reads it off the old
    // subscription), so the fingerprint is unchanged — but recording the
    // current one keeps a pre-12770 row from staying blank for ever.
    vapidKeyHash: await currentKeyHash(),
  });
  // Deliberately the same answer for an unknown token, a spent one, and a
  // deleted subscription: this endpoint is unauthenticated, and distinguishing
  // them would turn it into an oracle for probing tokens.
  if (!moved) throw new AppError("ROTATION_REJECTED", "That rotation token is not valid", 404);

  try {
    await repo.clearDeviceLapse(client, moved.user_id);
  } catch {
    /* @silent:storage the rotation is the outcome */
  }

  let rotation_token = null;
  try {
    const minted = mintRotationToken();
    await repo.setRotationToken(client, s.endpoint, minted.hash);
    rotation_token = minted.token;
  } catch (err) {
    logger.warn({ err }, "[push] replacement rotation token not issued");
  }
  return { rotated: true, rotation_token };
}

/**
 * What the server can actually see of this user's devices.
 *
 * `devices` (a bare count) is the original contract and the client's
 * `countRegisteredDevices` still reads exactly that, so it stays first and
 * unchanged. The rest is what the count could never say: a device can be
 * registered and unreachable, and until now the only surface that reported
 * push at all counted rows — so "1 device" was printed with equal confidence
 * whether it was receiving everything or nothing.
 *
 * `superseded` is the count of devices holding a subscription for a VAPID key
 * this deployment no longer signs with. It should almost always be 0: the send
 * path drops those as it finds them. Non-zero here means the keypair was
 * rotated and nobody has been sent anything since.
 */
async function pushDevices(client, actor) {
  const devices = await repo.countPushSubscriptions(client, actor.user_id);
  let rows = [];
  try {
    rows = await repo.listPushSubscriptions(client, actor.user_id);
  } catch {
    /* @silent:storage — 12770 not applied yet; the count above still answers
       the question the client has always asked. */
    return { devices, configured: Boolean(await pushService.getPublicKey()), detail: null };
  }
  const activeHash = await pushService.currentKeyFingerprint().catch(() => null);
  return {
    devices,
    configured: Boolean(activeHash),
    superseded: activeHash
      ? rows.filter((r) => r.vapid_key_hash && r.vapid_key_hash !== activeHash).length
      : 0,
    detail: rows.map((r) => ({
      // Never the endpoint itself — it is a capability URL (see 12752).
      push_service: endpointHost(r.endpoint),
      user_agent: r.user_agent,
      registered_at: r.created_at,
      last_delivered_at: r.last_used_at,
      last_failed_at: r.last_failed_at,
      last_error: r.last_error,
      superseded_key: Boolean(activeHash && r.vapid_key_hash && r.vapid_key_hash !== activeHash),
    })),
  };
}

function endpointHost(endpoint) {
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}

/**
 * Send a real push to the caller's own devices and report what happened.
 *
 * ── WHY THIS IS A PRODUCT FEATURE AND NOT A SCRIPT ──────────────────────────
 *
 * Every failure in this path is silent by design, and correctly so: a
 * notification must never be able to fail the business operation that raised
 * it. The cost of that is a chain — VAPID keypair, subscription row, key still
 * current, push service, service worker, OS — where a break anywhere looks
 * from the outside exactly like "nothing happened", and the person who needs
 * to know is a tenant admin with no access to a log.
 *
 * This runs the SAME `sendToUser` the notification path runs, so a pass here
 * means alerts will land, and a failure names the link that is broken instead
 * of leaving somebody to infer it from silence.
 */
async function sendPushTest(client, actor) {
  const result = await pushService.sendToUser(client, {
    user_id: actor.user_id,
    title: "Push notifications are working",
    body: "This is a test from Praxis LS. If you can read it on your phone, alerts will reach you here.",
    // `/notifications`. There is no `settings/:section` route and no
    // `settings/notifications` one either, so this landed on `path="*"` and
    // redirected to the Control Tower — a "test notification" that proved the
    // push worked by taking you somewhere else.
    url: "/notifications",
    urgency: "high",
  });
  return {
    ...result,
    ok: (result.sent || 0) > 0,
    // The count is what the Settings panel shows next to the result, and after
    // a test it is the POST-prune number — the honest one.
    devices: await repo.countPushSubscriptions(client, actor.user_id).catch(() => null),
  };
}

async function unsubscribePush(client, actor, { endpoint }) {
  await repo.deletePushSubscription(client, actor.user_id, endpoint);
  return { unsubscribed: true };
}

/** A chat message was edited or deleted: its alerts say so too. On the caller's
 *  transaction, so a delete never leaves the text readable under the bell. */
const rewordMessageAlerts = (client, words) => repo.rewordMessageAlerts(client, words);

/** Somebody read a conversation (an email, a chat): their own alerts that open it are read with it. How many. */
const markConversationRead = (client, read) => repo.markConversationRead(client, read);

module.exports = {
  DEDUPE_MS, DEDUPE_TTL_S, shouldDedupe, claimDedupe, recentDedupe, claimEmailWindow, emailWindows,
  notifyMany, deliverOutbound, resolveTenantMeta,
  mine, summary, notify, listCategories, unreadCount, markRead, markAllRead, rewordMessageAlerts, markConversationRead, getPreferences, setPreferences,
  pushPublicKey, subscribePush, unsubscribePush, rotatePush, pushDevices, sendPushTest, envOf,
};
