/**
 * Worker job: tell the job-alert list about roles published since they last heard (13792).
 *
 * ── WHY THIS ONE SENDS MAIL WHERE `contract-lapse` EMITS AN EVENT ─────────
 *
 * `contract-lapse`'s header states the house rule and the reason for it: a job
 * emits, and the tenant's orchestration spine decides who is told and through
 * which channel, because sending from a handler hard-codes an audience.
 *
 * The audience here is the thing that makes this the exception. It is not staff
 * and it is not configurable — it is a list of strangers who typed an address
 * into a public page and asked to hear about vacancies. There is no MOD-11
 * watcher to route to, no Control Tower feed they can read, and no channel they
 * have but email. An event emitted here would reach the tenant, who is not the
 * person who asked.
 *
 * ── LIVE ONLY ─────────────────────────────────────────────────────────────
 *
 * For `contract-lapse`'s reason, and more sharply: a rehearsal vacancy mailed
 * to a real candidate is a job that does not exist, advertised to somebody who
 * will apply for it.
 *
 * ── WHY A WATERMARK PER SUBSCRIBER AND NOT A GLOBAL ONE ───────────────────
 *
 * Somebody who signs up today must not receive everything published this year,
 * and somebody who signed up in March must not miss what went out while the
 * worker was down. `GREATEST(last_notified_at, subscribed_at)` answers both
 * without a second table: the first send after a signup covers only what
 * appeared after they asked.
 *
 * ── WHY THE WATERMARK MOVES ONLY AFTER A SEND SUCCEEDS ────────────────────
 *
 * Marking first and sending after loses a digest on any transport failure, and
 * the person never learns what they missed. Marking after means a crash between
 * the send and the mark re-sends one digest, which is a duplicate email — the
 * cheaper of the two failures by a distance.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const careersRepo = require("../../modules/hr/careers/careers.repo");
const vacancyRepo = require("../../modules/hr/vacancy/vacancy.repo");
// The path shape of a careers link, shared with the recruiter-facing screen
// so the URL a subscriber is mailed and the one a recruiter copies agree.
const { careersUrl, careersIndexUrl } = require("../../modules/hr/careers/careers.link");
const email = require("../../services/email.service");
const { systemMailHtml, systemMailText } = require("../../services/mail-layout");
const { mailBrand } = require("../../services/mail-brand");
const { kit } = require("../../shared/notifications/mail/format");
const { outsideLanguage } = require("../../shared/notifications/mail/outside-language");
const { logger } = require("../../config/logger");
const { captureIfOurs } = require("../../shared/observability/capture");

/** Per tick, per tenant. A ceiling rather than a target — it exists so one
 *  tenant with a large list cannot hold the queue for every other tenant. */
const BATCH = 200;

/** Both halves of every sentence this job sends. In the file rather than in the
 *  site-copy catalogue because that catalogue is the PUBLIC WEB bundle's, and
 *  this text never reaches a browser — a tenant rewriting their careers page
 *  is not thereby rewriting their outbound mail. */
const COPY = {
  fr: {
    // The company's name in the subject and the greeting, because "Une nouvelle
    // offre d'emploi" from no one named is what an inbox files as spam. `company`
    // can be null (a tenant whose registry row somehow carries no display name),
    // and every line below falls back to the un-named wording rather than
    // printing an empty "chez ".
    subjectOne: (company, title) =>
      company ? `Nouveau poste chez ${company} : ${title}` : `Une nouvelle offre d'emploi : ${title}`,
    subjectMany: (company, n) =>
      company ? `${n} nouveaux postes chez ${company}` : `${n} nouvelles offres d'emploi`,
    greeting: (name) => (name ? `Bonjour ${name},` : "Bonjour,"),
    intro: (company) =>
      company
        ? `Voici ce que ${company} a publié depuis votre dernière notification.`
        : "Voici ce qui a été publié depuis votre dernière notification.",
    viewRole: "Voir le poste",
    viewAll: "Voir tous les postes",
    department: "Service",
    location: "Lieu",
    closes: "Candidatures jusqu'au",
    why: (company) => (company ? `Vous avez demandé à être prévenu des nouveaux postes chez ${company}.` : "Vous avez demandé à être prévenu des nouveaux postes."),
    unsubscribe: "Se désinscrire de ces alertes",
  },
  en: {
    subjectOne: (company, title) =>
      company ? `New role at ${company}: ${title}` : `A new job opening: ${title}`,
    subjectMany: (company, n) =>
      company ? `${n} new roles at ${company}` : `${n} new job openings`,
    greeting: (name) => (name ? `Hello ${name},` : "Hello,"),
    intro: (company) =>
      company
        ? `Here is what ${company} has posted since we last wrote.`
        : "Here is what has been posted since we last wrote.",
    viewRole: "View role",
    viewAll: "View all roles",
    department: "Department",
    location: "Location",
    closes: "Applications close",
    why: (company) => (company ? `You asked to hear about new roles at ${company}.` : "You asked to hear about new roles."),
    unsubscribe: "Unsubscribe from these alerts",
  },
};

/** Subjects are a mail HEADER, not a body: collapse any whitespace a recruiter's
 *  role title or the display name carries so a stray newline cannot become a
 *  second header line. nodemailer encodes the value too, but defence in depth on
 *  the one field a stranger-adjacent string reaches a header through is cheap. */
const oneLine = (s) => String(s === null || s === undefined ? "" : s).replace(/\s+/g, " ").trim();

/**
 * A date a PERSON reads, so day-first — the rule in CLAUDE.md and the gate in
 * `check-date-format.js`. `en-GB` rather than the machine's locale for the
 * reason that gate exists: a container with no LANG renders month-first, and
 * "03/07" meaning the 3rd of July read as the 7th of March is a closing date
 * missed by a quarter.
 */
const dmy = (d) =>
  new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" })
    .format(d instanceof Date ? d : new Date(d));

/**
 * One digest, in the letterhead every email wears. One new role is the whole
 * mail: its facts and its button. Several are listed, each with its own way in.
 *
 * Everything here is plain text and the frame escapes it: `title`,
 * `department` and `location` are typed by a recruiter into an admin form, the
 * subscriber's `name` on a public one, and `company` is the tenant's own.
 */
function digest({ rows, locale, baseUrl, token, company, name, brand = null }) {
  const lang = outsideLanguage(locale);
  const t = COPY[lang];
  const one = rows.length === 1 ? rows[0] : null;
  const subject = oneLine(one ? t.subjectOne(company, one.title) : t.subjectMany(company, rows.length));
  const facts = (list) => list.filter(([, value]) => value).map(([label, value]) => ({ label, value: String(value) }));
  const mail = {
    lang,
    heading: one ? one.title : subject,
    preheader: rows.map((v) => v.title).join(", "),
    lead: [t.greeting(name), t.intro(company)],
    facts: one
      ? facts([[t.department, one.department], [t.location, one.location], [t.closes, one.closes_on ? kit(lang).day(one.closes_on, { year: "always" }) : null]])
      : [],
    entries: one ? null : {
      items: rows.map((v) => ({
        title: v.title,
        note: [[v.department, v.location].filter(Boolean).join(" · "), v.closes_on ? `${t.closes} ${dmy(v.closes_on)}` : ""].filter(Boolean).join("\n"),
        href: careersUrl(baseUrl, v.public_token),
        cta: t.viewRole,
      })),
    },
    action: one ? { href: careersUrl(baseUrl, one.public_token), label: t.viewRole } : { href: careersIndexUrl(baseUrl), label: t.viewAll },
    footer: t.why(company),
    footerLink: { href: `${baseUrl}/careers/alerts/unsubscribe/${encodeURIComponent(token)}`, label: t.unsubscribe },
  };
  const look = brand || {};
  return {
    subject,
    html: systemMailHtml({ ...mail, brand: { ...look, name: company || look.name } }),
    text: systemMailText(mail),
  };
}

module.exports = async function careersAlerts(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (env !== "live") return { skipped: "not live" };

  return registry.withTenantConnection(tenantMeta, env, async (client) => {
    const settings = await careersRepo.getSettings(client);
    // Turned off between the tick being scheduled and it running, or never on.
    // Checked here and not only at the scheduler, because a queued job outlives
    // the decision that queued it.
    if (!settings || !settings.alerts_enabled) return { skipped: "alerts off" };

    const subscribers = await careersRepo.listPendingAlerts(client, { limit: BATCH });
    if (!subscribers.length) return { subscribers: 0, sent: 0 };

    const published = await vacancyRepo.publishedList(client);
    if (!published.length) return { subscribers: subscribers.length, sent: 0 };

    const baseUrl = String(tenantMeta.public_base_url || "").replace(/\/+$/, "");
    // Without one, every link in the mail is relative and therefore broken. A
    // digest of dead links is worse than no digest: it spends the one piece of
    // attention the recipient was going to give it.
    if (!baseUrl) {
      logger.warn({ tenant: tenantMeta.db_name }, "[careers] no public base url — alerts not sent");
      return { skipped: "no base url" };
    }

    // The tenant's own name for the subject and greeting. `display_name` is NOT
    // NULL in the registry (provisioning seeds it), so this is populated for
    // every real tenant; null only if the fan-out was handed a hand-built meta,
    // in which case the copy falls back to the un-named wording. The slug is NOT
    // a fallback — "smartls" in a subject line is worse than no name at all.
    const company = tenantMeta.display_name || null;
    const brand = await mailBrand(client);

    const sentIds = [];
    const at = new Date();
    for (const sub of subscribers) {
      const since = sub.since ? new Date(sub.since) : null;
      const fresh = published.filter(
        (v) => v.published_at && (!since || new Date(v.published_at) > since),
      );
      if (!fresh.length) continue;
      const { subject, html, text } = digest({
        rows: fresh,
        locale: sub.locale,
        baseUrl,
        token: sub.unsubscribe_token,
        company,
        name: sub.name,
        brand,
      });
      try {
        await email.send(client, {
          to: sub.email,
          subject,
          html,
          text,
          purpose: "NOTIFICATIONS",
          moduleKey: "MOD-11",
          entityRef: `careers_alert:${sub.careers_alert_id}`,
          tenantSlug: tenantMeta.slug || null,
          language: outsideLanguage(sub.locale),
        });
        sentIds.push(sub.careers_alert_id);
      } catch (err) {
        // One bad address must not cost the rest of the list their digest, and
        // the watermark stays put so the next tick tries them again.
        logger.warn({ err, alertId: sub.careers_alert_id }, "[careers] alert send failed");
        captureIfOurs(err, { origin: "worker", route: "job/careers-alerts/send" });
      }
    }

    await careersRepo.markAlertsNotified(client, sentIds, at);
    logger.debug(
      { tenant: tenantMeta.db_name, subscribers: subscribers.length, sent: sentIds.length },
      "[careers] alert digest run",
    );
    return { subscribers: subscribers.length, sent: sentIds.length };
  });
};
