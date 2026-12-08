/**
 * WS-ER1 — severity→channel routing, and the per-tenant error surface.
 *
 * The Error Command Center already exists: `error-reporter.js` posts to
 * ALERT_WEBHOOK_URL, `error-escalation.service.js` evaluates rules, and
 * `server.js` warns at boot when no destination is set. What was missing is
 * everything between "an error happened" and "the right person hears about it":
 *
 *   - ONE destination for everything means either the channel is noisy enough
 *     that people mute it, or it is quiet enough that it misses things. Routing
 *     by severity is what lets a fatal page someone while a warning goes to a
 *     channel nobody is woken by.
 *   - Ops events that are not application errors — a failed backup, a RED
 *     tenant, a failed restore drill — had no path to a channel at all. Those
 *     are the ones §3.2 and §3.1 exist to surface, and they were being written
 *     to a log nobody reads on a schedule.
 *
 * WHY A FAILED ALERT IS LOGGED AND NEVER THROWN
 *
 *   Alerting sits on the failure path by definition. If it can fail loudly it
 *   turns one incident into two, and the second one masks the first. Everything
 *   here resolves; nothing rejects.
 */
"use strict";

const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const platformSettings = require("./settings.service");
// The system-email sender (mail fallback → platform setting → env). Used for the
// email destination; it never throws, which is what an alerting path needs.
const platformMail = require("./platform-mail.service");
// The branded layout every platform email shares with the ops server's mail.
const alertMail = require("./alert-mail");

/**
 * Severity ladder. `page` is for things that should wake someone, `notify` for
 * things to read in the morning, `log` for the record only.
 */
const SEVERITIES = ["log", "notify", "page"];

/**
 * Route an ops event class to a severity.
 *
 * These are deliberate judgements, not a config table, because the reasoning
 * belongs next to them:
 *
 *   backup.failed          page   — the recovery window is shrinking and nobody
 *                                   finds out later; this is the alert whose
 *                                   absence §3.2 is about.
 *   restore.drill.failed   page   — the backups cannot be trusted. Worse than a
 *                                   failed backup: it means the ones you have
 *                                   may not restore.
 *   integrity.corrupt      page   — silent data corruption, and every hour it
 *                                   goes unnoticed is another backup cycle
 *                                   faithfully preserving the damage.
 *   tenant.red             page   — a tenant cannot serve.
 *   host.down              page   — an availability incident.
 *   backup.stale           notify — no backup in the RPO window, but no failure
 *                                   either: usually a job that stopped running.
 *   tenant.amber           notify — degraded, still serving.
 *   integrity.missing      notify — a document the app will fail to produce.
 *                                   Serious, but bounded and not spreading.
 *   drill.slow             notify — restored, but outside the RTO target.
 */
const EVENT_SEVERITY = {
  "backup.failed": "page",
  "restore.drill.failed": "page",
  "integrity.corrupt": "page",
  "tenant.red": "page",
  "host.down": "page",
  // WS-S3. `page`, and that ranks it alongside a failed backup deliberately:
  // an entitlement check that cannot be evaluated now BLOCKS the action it
  // guards, so this event means tenants are being refused work. It is a
  // platform fault with immediate user-visible effect, and it stays broken
  // until someone looks.
  "entitlement.unavailable": "page",
  // Smart Comms PR-2. The transcript-never-dies guarantee has exactly one
  // visible failure path (§4.5 step 3): the certified transcript could not be
  // produced and the flagged browser capture is carrying the call. `notify`
  // rather than `page` because the caller still has words, a labelled draft and
  // a daily reprocess — this is a degradation to read about in the morning, and
  // the PR-3 observability chapter is where a SUSTAINED rate earns a page
  // (§7.2's alert on the TRANSCRIPTION_FAILED count).
  "comms.transcription_failed": "notify",
  // Smart Comms PR-3 (§7.2's "the never-dies guarantee is only as good as its
  // alarm"). Same failure as the line above, at a RATE: one call falling back
  // is a degradation to read about in the morning, ten in a day is a provider
  // outage, a dead key or a stopped queue — and it means the guarantee is
  // failing for calls whose callers are being told nothing. That earns a page,
  // which is why the two events are separate rather than one with a severity
  // that depends on the count.
  "comms.transcription_sustained": "page",
  // The daily platform call check (calls audit PR-7, O5) failed, or recovered.
  // `notify`: it names which shared piece broke while calls may still work
  // for most tenants; the console bell carries it too.
  "comms.call_canary": "notify",
  // doc/OPS_PLATFORM_PLAN.md decision 8: a backup that is LATE is as urgent
  // as one that failed. It used to be `notify`, on the reasoning that lateness
  // is usually a stopped job; a stopped job is exactly how a server ends up
  // with no recent backup on the day it dies.
  "backup.stale": "page",
  // The weekly restore test on the ops server (decision 6) failed or did not
  // run. Same weight as a failed backup: the copies may not restore.
  "restore.test.failed": "page",
  // A company whose biggest index needs more restore memory than the ops
  // server gives (restore-memory.js): told before the restore test fails on it.
  "restore.memory": "page",
  // scripts/deploy.sh `announce`. A failed or aborted deploy is urgent; a
  // successful one is the record only (decision 8 puts it in the 8am summary).
  "deploy.failed": "page",
  "deploy.done": "log",
  "tenant.amber": "notify",
  // A tenant past a SOFT limit. Nothing was blocked and nothing is broken —
  // this is a commercial signal (a conversation, or an upsell), not an
  // operational one, and it is deduplicated to once per tenant/metric/month at
  // the source.
  "entitlement.soft_exceeded": "notify",
  "integrity.missing": "notify",
  "drill.slow": "notify",
  "maintenance.started": "log",
  "maintenance.ended": "log",
};

/**
 * The destination for a severity.
 *
 * RESOLUTION ORDER: platform settings vault → env.
 *
 *   The vault is the primary store and the console is how it is written — the
 *   same rule the AI vendor keys, S3, Geoapify and the mail fallback already
 *   follow. `.env` is the last-resort fallback for a fresh deploy that has not
 *   been configured yet, never the place a running deployment is expected to
 *   keep this.
 *
 *   That distinction matters more here than elsewhere: an alert destination is
 *   the setting you most need to be able to change at 3am, and requiring a
 *   redeploy to repoint a webhook means it does not get repointed.
 *
 * ALERT_WEBHOOK_PAGE_URL / `alerts.page` is optional: when unset, `page` falls
 * back to the general channel rather than going nowhere. A misconfiguration must
 * degrade to "too noisy", never to "silent" — silence is indistinguishable from
 * health, which is the exact failure `server.js` already warns about at boot.
 *
 * Never throws: a vault read that fails degrades to env rather than losing the
 * alert. Alerting sits on the failure path, so it must not add a failure.
 */
async function destinationFor(severity) {
  const fromVault = async (key) => {
    try {
      const row = await platformSettings.resolve("alerts", key);
      const url = row && row.secret ? String(row.secret).trim() : "";
      return url || null;
    } catch (err) {
      logger.warn({ err, key }, "alert destination vault read failed — falling back to env");
      return null;
    }
  };

  if (severity === "page") {
    const paged = (await fromVault("page")) || config.ALERT_WEBHOOK_PAGE_URL;
    if (paged) return { url: paged, channel: "page" };
  }
  const general = (await fromVault("default")) || config.ALERT_WEBHOOK_URL;
  if (general) return { url: general, channel: "default" };
  return null;
}

/**
 * Split an address list as people type it: commas, semicolons, spaces or new
 * lines, or an array. Duplicates and anything that is not an address are
 * dropped, and the dropped entries are returned so the console can say which.
 */
function parseAddresses(input) {
  const raw = Array.isArray(input) ? input : String(input || "").split(/[\s,;]+/);
  const valid = [];
  const invalid = [];
  for (const item of raw) {
    const a = String(item || "").trim();
    if (!a) continue;
    if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(a)) {
      invalid.push(a);
      continue;
    }
    if (!valid.some((v) => v.toLowerCase() === a.toLowerCase())) valid.push(a);
  }
  return { valid, invalid };
}

/**
 * Who hears about an alert (doc/OPS_PLATFORM_PLAN.md decision 7).
 *
 * THE FOUNDATION FOR SEVERAL RECIPIENTS
 *
 *   Returns one entry per person and channel: `{ kind: "email", to }` today.
 *   A channel is added by adding entries of a new kind here and a sender for
 *   that kind in `deliver` below; `raise` itself does not change. That is
 *   how push to the admin app on the owner's phone (PR 2) plugs in.
 *
 *   Each address gets its OWN message. One message to three addresses is
 *   refused whole by some relays when one address is bad, and then nobody is
 *   told; three messages fail one at a time.
 *
 * WHY THE ADDRESSES ARE NOT A SECRET, unlike the webhooks: an incoming-webhook
 * URL is a bearer credential and is stored encrypted; an address is not, and
 * hiding it would mean an operator could never see where alerts go.
 *
 * Resolution matches the webhooks: vault (Integrations → Ops alerts) → env
 * ALERT_EMAIL. Both take a list.
 */
async function recipients(_severity = "page") {
  let list = null;
  try {
    const row = await platformSettings.resolve("alerts", "email");
    list = row && row.value ? row.value.to : null;
  } catch (err) {
    logger.warn({ err }, "alert recipients vault read failed — falling back to env");
  }
  let { valid, invalid } = parseAddresses(list);
  if (!valid.length) ({ valid, invalid } = parseAddresses(config.ALERT_EMAIL));
  if (invalid.length) logger.warn({ invalid }, "alert recipients: ignoring entries that are not email addresses");
  return valid.map((to) => ({ kind: "email", to }));
}

/**
 * The first email recipient, for callers that predate the list. Kept so the
 * console's Test button and the older tests keep their meaning.
 */
async function emailDestination() {
  const list = await recipients();
  return list.length ? list.map((r) => r.to).join(", ") : null;
}

/**
 * Every configured destination for a severity, webhook and email both.
 *
 * Returns an ARRAY because "which channel did it go to" stopped being a single
 * answer. `destinationFor` is kept as-is: it is the webhook-only question, the
 * console's Test button asks it, and the existing tests assert on it.
 */
async function destinationsFor(severity) {
  const out = [];
  const hook = await destinationFor(severity);
  if (hook) out.push({ kind: "webhook", channel: hook.channel, url: hook.url });
  for (const r of await recipients(severity)) out.push({ ...r, channel: r.kind });
  return out;
}

function formatOpsEvent({ event, severity, subject, detail, tenant }) {
  const head = severity === "page" ? "PAGE" : severity === "notify" ? "NOTICE" : "INFO";
  const lines = [
    `${head} · ${event}${tenant ? ` · ${tenant}` : ""}`,
    subject,
    detail ? (typeof detail === "string" ? detail : JSON.stringify(detail, null, 2).slice(0, 1500)) : null,
    config.APP_BASE_DOMAIN ? `platform: ${config.APP_BASE_DOMAIN}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

/** The console, for the logo and the links in alert email. */
function consoleUrl() {
  const host = String(config.PLATFORM_CONSOLE_HOST || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return `https://${host || "admin.praxisls.com"}`;
}

/** Where an event is looked at in the console, and the button that opens it. */
function consolePathFor(event) {
  const e = String(event || "");
  if (/^(backup|restore)\./.test(e)) return { path: "/#/ops/backups", label: "Open Backups" };
  if (/^comms\./.test(e)) return { path: "/#/ops/comms", label: "Open Calls" };
  if (/^(tenant|entitlement)\./.test(e)) return { path: "/#/tenants", label: "Open Organisations" };
  if (/^integrity\./.test(e)) return { path: "/#/error-center", label: "Open Faults" };
  if (/^support\./.test(e)) return { path: "/#/support", label: "Open Support" };
  return { path: "/#/ops", label: "Open Status" };
}

/**
 * One alert as branded email: the subject line people filter on is built by
 * the caller, this is the message under it (src/services/platform/alert-mail.js).
 * `tone` overrides the severity's word (an All Clear goes out as a notice),
 * `headline` the subject's words, and `action` the console link.
 */
function alertEmail({ event, severity, subject, detail, tenant, tone = null, headline = null, action = null }) {
  const d = alertMail.fromDetail(detail);
  const base = consoleUrl();
  const where = consolePathFor(event);
  return alertMail.render({
    tone: tone || (severity === "page" ? "urgent" : "notice"),
    title: headline || subject,
    lead: d.lead,
    facts: [...(tenant ? [["Organisation", tenant]] : []), ...d.facts],
    items: d.items,
    sections: d.sections,
    action: action || d.action || { label: where.label, url: `${base}${where.path}` },
    event,
    sender: "main",
    consoleUrl: base,
  });
}

/**
 * The brake on alert mail (src/modules/mail/mail/sync-brake.js, the same rule
 * as the mailbox sync). Up to 3 failed sends in a row are a wobble. After
 * that, a REFUSED SIGN-IN holds every alert email until the sender's settings
 * change (Integrations → Mail fallback), and any other failure waits 5, 15,
 * 60, 180, then 360 minutes. Held alerts are still logged, and still go to
 * the webhook.
 *
 * In memory, per process: the API and the worker each keep their own, so the
 * worst case before both stop is six failed sign-ins, not a loop.
 */
const mailBrake = (() => {
  const syncBrake = require("../../modules/mail/mail/sync-brake");
  let state = { consecutive_failures: 0, last_failure_reason: null, last_failure_at: null, fingerprint: null };
  const SIGN_IN = /\b535\b|EAUTH|invalid login|authentication (failed|unsuccessful)|incorrect authentication/i;

  async function fingerprint() {
    try {
      const c = await require("./mail-fallback.service").resolve();
      return require("crypto")
        .createHash("sha256")
        .update(JSON.stringify([c.smtp_host, c.smtp_port, c.smtp_user, c.smtp_pass]))
        .digest("hex");
    } catch {
      /* @silent:storage — without the settings there is nothing to compare;
         the brake then holds as before, which is the safe direction. */
      return null;
    }
  }

  return {
    async held(now = Date.now()) {
      const v = syncBrake.verdict(state, now);
      if (v.due) return null;
      if (v.kind === "signin") {
        // Released when someone changes the sender's settings.
        const fp = await fingerprint();
        if (fp && state.fingerprint && fp !== state.fingerprint) {
          state = { consecutive_failures: 0, last_failure_reason: null, last_failure_at: null, fingerprint: null };
          return null;
        }
        return "alert email held: the mail server refused the sign-in; fix Integrations → Mail fallback";
      }
      return `alert email held after repeated failures until ${v.retryAt.toISOString()}`;
    },
    async record(result, now = Date.now()) {
      if (result && result.ok) {
        state = { consecutive_failures: 0, last_failure_reason: null, last_failure_at: null, fingerprint: null };
        return;
      }
      const reason = String((result && result.reason) || "unknown");
      // "Nothing is configured" is not a failed sign-in and must not count.
      if (/no_smtp_configured|no_recipients|config_unavailable/.test(reason)) return;
      state = {
        consecutive_failures: state.consecutive_failures + 1,
        // sync-brake recognises a refused sign-in by these words.
        last_failure_reason: SIGN_IN.test(reason) ? `authentication failed: ${reason}` : reason,
        last_failure_at: new Date(now).toISOString(),
        fingerprint: await fingerprint(),
      };
    },
    _reset() {
      state = { consecutive_failures: 0, last_failure_reason: null, last_failure_at: null, fingerprint: null };
    },
  };
})();

/**
 * Has this urgent alert, in these words (numbers ignored), already been emailed
 * today? Claims the day if not. For the callers that raise() without a memory
 * of their own (a failed deploy step, an entitlement check that cannot be
 * read, a call backlog): the owner's rule is at most one email a day for one
 * problem (8 Dec 2026), and an entitlement check that fails on every request
 * would otherwise email on every request. Kept in platform.monitor_alert, so a
 * restart does not forget it; a database that cannot be read lets the alert
 * through, because a lost alert is worse than a repeated one. A send that then
 * reaches nobody gives the day back (forgetToday), so it is tried again.
 */
const toldKey = ({ event, tenant, subject }) =>
  `raise:${event}:${tenant || ""}:${String(subject || "").replace(/\d+(?:\.\d+)?/g, "#").slice(0, 150)}`.slice(0, 200);

async function toldToday({ event, tenant, subject }) {
  try {
    const db = require("./db");
    const q = (t, p) => (db.opsQuery || db.query)(t, p);
    const key = toldKey({ event, tenant, subject });
    const monitoring = require("./monitoring-alerts.service");
    const { rows } = await q(
      `INSERT INTO platform.monitor_alert (alert_key, kind, title, one_shot, first_at, last_sent_at, sends, cleared_at)
       VALUES ($1, $2, $3, true, now(), now(), 1, now())
       ON CONFLICT (alert_key) DO UPDATE
         SET last_sent_at = now(), sends = platform.monitor_alert.sends + 1, cleared_at = now(), updated_at = now()
         WHERE platform.monitor_alert.last_sent_at IS NULL
            OR platform.monitor_alert.last_sent_at < now() - make_interval(secs => $4::double precision)
       RETURNING alert_key`,
      [key, String(event), String(subject || event).slice(0, 300), monitoring.REPEAT_MS / 1000],
    );
    return rows.length === 0;
  } catch (err) {
    logger.warn({ err: err.message, event }, "could not check whether this alert was already sent today; sending it");
    return false;
  }
}

/** Undo toldToday's claim when the email reached nobody. Never throws. */
async function forgetToday({ event, tenant, subject }) {
  try {
    const db = require("./db");
    await (db.opsQuery || db.query)(
      `UPDATE platform.monitor_alert SET last_sent_at = NULL, sends = GREATEST(sends - 1, 0), updated_at = now()
        WHERE alert_key = $1 AND one_shot`,
      [toldKey({ event, tenant, subject })],
    );
  } catch (err) {
    logger.warn({ err: err.message, event }, "could not release an undelivered alert; it will wait a day");
  }
}

/**
 * Raise an operational alert. Fire-and-forget; always resolves.
 *
 * Returns a small result object rather than a boolean so a caller (and a test)
 * can tell "delivered" from "no destination configured" — the second is a
 * deployment problem worth surfacing distinctly, not a delivery failure.
 *
 * WHO HEARS WHAT (owner, 8 Dec 2026). Only what needs action reaches a
 * person's inbox: an urgent (`page`) alert and its All Clear. A `notify`
 * event (the calls check, a soft plan limit, a degraded organisation, a slow
 * drill) is a notice for the 8am summary: it is recorded there and not
 * emailed. An urgent alert raised again in the same words is emailed at most
 * once a day. `stateful: true` is for a caller that keeps its own state and
 * has decided a person must hear this now (monitoring's `track`: an Urgent,
 * its daily reminder or its All Clear), so neither rule applies to it.
 */
async function raise({ event, subject, detail = null, tenant = null, severity = null, only = null, tone = null, headline = null, action = null, stateful = false }) {
  const sev = severity || EVENT_SEVERITY[event] || "notify";
  if (!SEVERITIES.includes(sev)) throw new Error(`unknown severity "${sev}"`);

  const line = { event, severity: sev, subject, tenant };
  // Always logged, whatever happens to the delivery — the structured log is the
  // record of record, and the webhook is a convenience on top of it.
  logger[sev === "page" ? "error" : sev === "notify" ? "warn" : "info"](
    { ...line, detail },
    `ops alert: ${event}`,
  );

  if (sev === "log") return { ...line, delivered: false, reason: "log-only severity" };

  // A notice: the morning summary, not the inbox. Webhooks (a machine's
  // channel, not a person's) still receive it below.
  let channels = only;
  if (!stateful && sev === "notify") {
    await require("./monitoring-alerts.service").note({ event, subject, detail, tenant });
    channels = (only || ["webhook"]).filter((k) => k !== "email");
    if (!channels.length) return { ...line, delivered: true, summary: true, reason: "kept for the 8am summary" };
  }
  const claimed = !stateful && sev === "page";
  if (claimed && (await toldToday({ event, tenant, subject }))) {
    return { ...line, delivered: false, repeat: true, reason: "already emailed today: an alert is sent at most once a day" };
  }

  // `only` narrows the channels for a caller that has already used the
  // others itself (deploy.sh posts to the webhook directly, so its email goes
  // through here with only: ["email"]).
  const all = (await destinationsFor(sev)).filter((d) => !channels || channels.includes(d.kind));
  // Every email recipient in ONE message: one SMTP sign-in per alert, not one
  // per person. The mail host bans an address after repeated failed sign-ins
  // (9 Nov 2026), so sign-ins are the thing to keep few; a bad address is
  // dropped by the server while the others still receive it.
  const emails = all.filter((d) => d.kind === "email").map((d) => d.to);
  const dests = all.filter((d) => d.kind !== "email");
  if (emails.length) dests.push({ kind: "email", channel: "email", to: emails });
  if (!dests.length) {
    // A notice with no webhook is not a missing destination: it is in the summary.
    if (!stateful && sev === "notify") return { ...line, delivered: true, summary: true, reason: "kept for the 8am summary" };
    logger.warn(line, "ops alert had no destination — set one in Platform Console → Integrations → Alerts");
    if (claimed) await forgetToday({ event, tenant, subject });
    return { ...line, delivered: false, reason: "no destination configured" };
  }

  const body = formatOpsEvent({ event, severity: sev, subject, detail, tenant });

  // EVERY destination is attempted, and one failing does not stop the others.
  // The point of having two channels is that they fail independently; delivering
  // to the first that works would throw that away.
  const results = await Promise.all(
    dests.map(async (dest) => {
      try {
        if (dest.kind === "email") {
          const held = await mailBrake.held();
          if (held) return { channel: "email", to: dest.to, ok: false, reason: held };
          // Read on a phone, so the words come first and the code last.
          const head = sev === "page" ? "Urgent" : "Notice";
          const { html, text } = alertEmail({ event, severity: sev, subject, detail, tenant, tone, headline, action });
          const r = await platformMail.send({
            to: dest.to,
            subject: `[Praxis LS] ${head}: ${subject}${tenant ? ` (${tenant})` : ""} [${event}]`,
            text,
            html,
          });
          // platform-mail never throws; it reports `ok:false` with a reason.
          await mailBrake.record(r);
          return { channel: "email", to: dest.to, ok: Boolean(r && r.ok), reason: r && r.reason };
        }
        const res = await fetch(dest.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: body, praxis: { ...line, detail } }),
          signal: AbortSignal.timeout(5000),
        });
        return { channel: dest.channel, ok: res.ok, reason: res.ok ? undefined : `HTTP ${res.status}` };
      } catch (err) {
        // Swallowed on purpose — see the header. Visible in the log line above.
        logger.warn({ err, event, channel: dest.channel }, "ops alert delivery failed");
        return { channel: dest.channel, ok: false, reason: err.message };
      }
    }),
  );

  const ok = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    logger.warn({ ...line, failed }, "one or more alert channels did not accept the alert");
  }
  if (claimed && !ok.length) await forgetToday({ event, tenant, subject });

  return {
    ...line,
    // Delivered if ANY channel took it. The whole point of a second channel is
    // that the first one being down is survivable.
    delivered: ok.length > 0,
    channels: [...new Set(ok.map((r) => r.channel))],
    failed: failed.length ? failed : undefined,
    reason: ok.length ? undefined : failed.map((f) => `${f.channel}: ${f.reason}`).join("; "),
  };
}

const RED_KEY = "tenant.red:";

/** Told, reminded daily and cleared, per organisation. Only called after a complete read. */
async function redOrganisations(red) {
  const monitoring = require("./monitoring-alerts.service");
  const db = require("./db");
  const q = (t, p) => (db.opsQuery || db.query)(t, p);
  const live = new Set();
  const why = (t) =>
    (Array.isArray(t.reasons) ? t.reasons : t.reasons ? [t.reasons] : [])
      .map((r) => (typeof r === "string" ? r : JSON.stringify(r)))
      .join("\n");
  for (const t of red) {
    const key = `${RED_KEY}${t.slug}`.slice(0, 200);
    live.add(key);
    await monitoring
      .track({
        key,
        kind: "tenant.red",
        event: "tenant.red",
        active: true,
        title: `${t.slug} is failing its health checks`,
        cleared: `${t.slug} is healthy again`,
        detail: why(t) || "Its health checks are failing.",
        path: "/#/tenants",
        actionLabel: "Open Organisations",
      })
      .catch((err) => logger.warn({ err: err.message, slug: t.slug }, "red organisation alert not tracked"));
  }
  const { rows } = await q(
    `SELECT alert_key, title FROM platform.monitor_alert WHERE alert_key LIKE $1 AND cleared_at IS NULL AND NOT one_shot`,
    [`${RED_KEY}%`],
  );
  for (const row of rows) {
    if (live.has(row.alert_key)) continue;
    const slug = row.alert_key.slice(RED_KEY.length);
    await monitoring
      .track({
        key: row.alert_key,
        kind: "tenant.red",
        event: "tenant.red",
        active: false,
        title: row.title,
        cleared: `${slug} is healthy again`,
        path: "/#/tenants",
        actionLabel: "Open Organisations",
      })
      .catch((err) => logger.warn({ err: err.message, key: row.alert_key }, "red organisation All Clear not sent"));
  }
}

/**
 * Evaluate the current ops state and raise whatever it warrants.
 *
 * Called after each ops sweep rather than from inside each service, so the
 * decision "is this worth waking someone for" lives in exactly one place and
 * can be reasoned about as a whole.
 */
async function evaluateAndAlert() {
  const raised = [];

  try {
    const health = require("./health-rollup.service");
    const fleet = await health.fleetHealth();
    // A RED organisation is a CONDITION, not an event: it used to be raised
    // again on every 30-minute sweep, with no memory and no All Clear. It is
    // now told once, reminded once a day and ended by an All Clear
    // (monitoring's `track`), like every other alert.
    await redOrganisations(fleet.tenants.filter((x) => x.status === "RED"));
    // AMBER tenants are summarised in ONE alert rather than one each: a
    // degraded fleet would otherwise produce a burst of messages that buries
    // the RED ones directly above it. A notice: the 8am summary lists it.
    const amber = fleet.tenants.filter((x) => x.status === "AMBER");
    if (amber.length) {
      raised.push(
        await raise({
          event: "tenant.amber",
          subject: `${amber.length} tenant(s) degraded`,
          detail: amber.map((t) => ({ slug: t.slug, reasons: t.reasons })),
        }),
      );
    }
  } catch (err) {
    logger.error({ err }, "health alert evaluation failed");
  }

  // Backup sets, their copies, the weekly restore test and each organisation's
  // backup (OPS_PLATFORM_PLAN decisions 5, 6 and 8). These are stored
  // conditions, not events: told once, repeated hourly while they last, and
  // ended by an All Clear (backup-alerts.service.js). The emails go out from
  // there, so nothing is added to `raised`. It never throws.
  await require("./backup-alerts.service").evaluate();

  return raised;
}

module.exports = {
  raise,
  alertEmail,
  consoleUrl,
  consolePathFor,
  evaluateAndAlert,
  redOrganisations,
  toldToday,
  forgetToday,
  destinationFor,
  destinationsFor,
  emailDestination,
  recipients,
  parseAddresses,
  mailBrake,
  EVENT_SEVERITY,
  SEVERITIES,
};
