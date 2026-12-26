/**
 * "We received your application": the one email to a candidate that sends
 * itself (owner decision 8, 22/12/2026).
 *
 * Everybody else a candidate hears from is a person who read what they wrote.
 * This one goes at once, to anybody who applied on the careers page (for a role
 * or with an open application), in the language they were reading. It is the
 * tenant's own "Application Received" template when they reworded it, signed by
 * the company because nobody in particular is writing.
 *
 * ── NEVER TWICE, NEVER FROM TEST ────────────────────────────────────────────
 *
 * `job_applicant.acknowledged_at` is stamped once the email has left, and a
 * retried job that finds the stamp sends nothing. The careers page queues this
 * for LIVE applications only, and the connection is checked again here, so a
 * rehearsal never writes to a real address.
 *
 * A candidate added by staff gets nothing: they did not apply.
 */
"use strict";

const { logger } = require("../../../config/logger");
const repo = require("./candidate.repo");
const activity = require("./candidate.activity");
const templates = require("./candidate.templates");
const emailService = require("../../../services/email.service");
const { systemMailHtml } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { onlyLanguage } = require("../../site/site_settings/site_switches");

const SEND_POINT = "recruitment.received";
const FROM_THE_SITE = ["careers", "careers_open"];

/** The body as plain text, for a mail reader that shows no HTML. */
const plain = (html) => String(html)
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/<\/(p|li|ul|ol)>/gi, "\n\n")
  .replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/\n{3,}/g, "\n\n")
  .trim();

/**
 * The email itself, the tenant's words in the letterhead every email wears.
 * Pure, so a test can read every word of it. The template was sanitised when it
 * was saved and `fill` escapes what the candidate typed, which is why it may be
 * handed over as `rich`.
 */
function compose({ applicant, company, stored = [], language, brand = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const template = templates.withoutGaps(templates.resolve(stored, "acknowledgement", lang), { applicant });
  const values = templates.fieldValues({ applicant, company, sender: company, interview: null, request: null, lang });
  const words = templates.fill(template.body_html, values);
  const subject = templates.fill(template.subject, values, { plain: true }).trim();
  const look = brand || {};
  return {
    subject,
    html: systemMailHtml({ lang, heading: subject, rich: words, brand: { ...look, name: company || look.name } }),
    text: plain(words),
  };
}

async function deliver(client, { applicantId, tenantSlug = null, tenantName = "" }) {
  if (client && client[Symbol.for("praxis.conn.env")] === "sandbox") return { skipped: "test" };
  const applicant = await repo.get(client, applicantId);
  if (!applicant) return { skipped: "not_found" };
  if (applicant.acknowledged_at) return { skipped: "already_sent" };
  if (!FROM_THE_SITE.includes(applicant.source)) return { skipped: "not_from_the_careers_page" };
  if (!applicant.email) return { skipped: "no_email" };

  const language = (await onlyLanguage(client)) || (applicant.applied_language === "fr" ? "fr" : "en");
  const [stored, company] = await Promise.all([
    repo.listTemplates(client),
    repo.companyName(client, applicant.vacancy_id),
  ]);
  const mail = compose({ applicant, company: company || tenantName, stored, language, brand: await mailBrand(client) });
  const out = await emailService.send(client, {
    to: applicant.email,
    ...mail,
    purpose: "NOTIFICATIONS",
    moduleKey: "MOD-11",
    sendPoint: SEND_POINT,
    entityRef: `applicant:${applicantId}`,
    entityId: applicant.vacancy_entity_id || null,
    tenantSlug,
    language,
    // The company signs it in the text. A person's signature block under an
    // email no person wrote would be the wrong name.
    signature: "none",
  });
  if (out && out.suppressed) {
    logger.info({ applicantId, reason: out.reason }, "[candidate] application receipt not sent");
    return { skipped: out.reason || "suppressed" };
  }
  await repo.stampAcknowledged(client, applicantId);
  await activity.log(client, applicantId, { kind: "receipt", summary: "Automatic email sent: application received" });
  return { sent: true, language };
}

module.exports = { compose, deliver, SEND_POINT };
