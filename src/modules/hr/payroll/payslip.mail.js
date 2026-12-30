/**
 * Each employee's payslip, emailed when the run is marked Paid (14820).
 *
 * Run from a background job (jobs/handlers/payslip-mail), never inside the
 * status change: rendering forty PDFs is minutes of headless Chrome, and a
 * mail server that is slow must not hold the payroll transaction open.
 *
 * ── WHAT EACH EMAIL IS ─────────────────────────────────────────────────────
 *
 *   in the letterhead every email wears, with the company's logo and colour
 *   in the employee's contract language, falling back to the company's
 *   from their company's own address: send point `payslip.sent`, per entity
 *   with the sealed PDF attached, rendered after the run was marked Paid so
 *       it carries the payment date
 *   with NO AMOUNTS in the body. A phone's lock screen shows the first line
 *       of a message to anybody standing beside it; the figures are in the
 *       attachment, behind the phone's own lock.
 *   with one link, which opens the payslip on Apply My Signature so the
 *       employee confirms receipt (payslip.seal acknowledge).
 *
 * ── ONCE EACH ──────────────────────────────────────────────────────────────
 *
 * Every payslip that leaves is stamped (`payslip_emailed_at`), and only the
 * unstamped are sent, so a retry after a half-finished run never sends one
 * twice. One that cannot be sent records why (`payslip_email_error`): NO_EMAIL
 * for an employee with no address on file, which the run page lists.
 */
"use strict";
const { logger } = require("../../../config/logger");
const { capture, captureIfOurs } = require("../../../shared/observability/capture");
const { firstNameOf } = require("../../../shared/text/greeting");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { paperSubject } = require("@praxis/shared").paperSubjects;
const paperLanguage = require("../../../services/documents/paper-language");

const MONTHS = {
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

function monthOf(code, lang) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return String(code || "");
  return `${MONTHS[lang][m - 1]} ${y}`;
}

/** Where the link lands: My HR, the Pay tab, with this payslip to acknowledge. */
const acknowledgeLink = (origin, itemId) =>
  `${String(origin || "").replace(/\/+$/, "")}/workspace/my-hr?tab=pay&acknowledge=${encodeURIComponent(itemId)}`;

/**
 * The email itself. Exported for the test that pins its two promises: no
 * amount anywhere in it, and one link, to acknowledge.
 */
function compose({ lang, name, period, employer, link, brand = null }) {
  const fr = lang === "fr";
  const month = monthOf(period, fr ? "fr" : "en");
  // "d'avril", "d'août", "d'octobre": French elides before a vowel.
  const ofMonth = /^[aeiou]/i.test(month) ? `d'${month}` : `de ${month}`;
  const first = firstNameOf(name);
  const subject = paperSubject({
    paper: fr ? "Bulletin de paie" : "Payslip", number: month, ask: "CONFIRM_RECEIPT", language: fr ? "fr" : "en",
    style: brand && brand.subjectStyle,
  });
  const mail = {
    lang: fr ? "fr" : "en",
    heading: fr ? `Votre bulletin de paie ${ofMonth}` : `Your payslip for ${month}`,
    preheader: fr ? "Il est joint à ce message." : "It is attached to this message.",
    lead: [
      [fr ? "Bonjour" : "Hello", first].filter(Boolean).join(" ") + ",",
      fr
        ? `Votre bulletin de paie ${ofMonth} est joint à ce message. Merci de confirmer que vous l'avez bien reçu.`
        : `Your payslip for ${month} is attached to this message. Please confirm that you have received it.`,
    ],
    action: { href: link, label: fr ? "Confirmer la réception" : "Confirm Receipt" },
    notes: [fr
      ? "Les montants figurent uniquement dans le document joint."
      : "Your pay figures are only in the attached document."],
  };
  const look = brand || {};
  return {
    subject,
    html: systemMailHtml({ ...mail, brand: { ...look, name: employer || look.name } }),
    text: systemMailText(mail),
  };
}

/** The items of a run still to send, with what each email needs. */
async function pending(client, runId) {
  const { rows } = await client.query(
    `SELECT pri.payroll_run_item_id, pr.entity_id, pr.period_code,
            e.full_name, NULLIF(btrim(e.email::text), '') AS email,
            ce.legal_name, ce.default_language
       FROM payroll_run_item pri
       JOIN payroll_run pr ON pr.payroll_run_id = pri.payroll_run_id
       LEFT JOIN employee e ON e.employee_id = pri.employee_id
       LEFT JOIN corporate_entity ce ON ce.entity_id = pr.entity_id
      WHERE pri.payroll_run_id = $1 AND pri.payslip_emailed_at IS NULL AND pr.status = 'DISBURSED'
      ORDER BY e.full_name`,
    [runId],
  );
  return rows;
}

const stamp = (client, itemId, error) => client.query(
  error
    ? "UPDATE payroll_run_item SET payslip_email_error = $2 WHERE payroll_run_item_id = $1"
    : "UPDATE payroll_run_item SET payslip_emailed_at = now(), payslip_email_error = NULL WHERE payroll_run_item_id = $1",
  error ? [itemId, String(error).slice(0, 200)] : [itemId],
);

/**
 * Send every payslip of a run that has not gone yet. Returns the counts.
 * `deps` is for the test; production uses the real services.
 */
async function deliverRun(client, { runId, origin = null, env = "live" }, deps = {}) {
  const templateSvc = deps.templateSvc || require("../../documents/template/template.service");
  const vault = deps.vault || require("../../vault/document_vault/document_vault.service");
  const email = deps.email || require("../../../services/email.service");
  const out = { sent: 0, no_email: 0, failed: 0 };
  const waiting = await pending(client, runId);
  if (!waiting.length) return out;
  const brand = await mailBrand(client, { origin });
  const only = await paperLanguage.fixed(client, "PAYSLIP");
  for (const it of waiting) {
    const id = it.payroll_run_item_id;
    if (!it.email) {
      await stamp(client, id, "NO_EMAIL");
      out.no_email += 1;
      continue;
    }
    // Which half failed decides whether it is a fault: a render that throws is
    // our code (or our PDF engine); a send refused by the mail server is not.
    let stage = "render";
    try {
      const rendered = await templateSvc.generate(client, { docType: "PAYSLIP", recordId: id, actor: {}, origin, env });
      const { buffer } = await vault.fetchBytes(client, rendered.doc_id);
      // The language the PDF was printed in is the one the email speaks.
      const rec = await templateSvc.loadRecord(client, "PAYSLIP", id);
      const lang = only || (rec && rec.data && rec.data.reader_language) || it.default_language || "fr";
      const { subject, html, text } = compose({
        lang, name: it.full_name, period: it.period_code, employer: it.legal_name, link: acknowledgeLink(origin, id), brand,
      });
      stage = "send";
      const sent = await email.send(client, {
        to: it.email,
        subject,
        html,
        text,
        attachments: [{ filename: `bulletin-${it.period_code}.pdf`, content: buffer, contentType: "application/pdf" }],
        purpose: "NOTIFICATIONS",
        moduleKey: "MOD-17",
        sendPoint: "payslip.sent",
        entityId: it.entity_id || null,
        entityRef: `payslip:${id}`,
        language: lang === "en" ? "en" : "fr",
      });
      if (sent && sent.suppressed) {
        await stamp(client, id, "SUPPRESSED");
        out.failed += 1;
        continue;
      }
      await stamp(client, id, null);
      out.sent += 1;
    } catch (err) {
      out.failed += 1;
      logger.warn({ err: err && err.message, payroll_run_item_id: id, stage }, "[payroll] payslip email failed; it can be sent again from the run page");
      // Audit 08/12: only stamped on the row and warned. A failed render is a
      // fault; a send failure is one only when our code is what failed.
      const meta = { route: `payroll/payslip/${stage}`, extra: { payroll_run_item_id: id } };
      if (stage === "render") capture(err, meta);
      else captureIfOurs(err, meta);
      await stamp(client, id, (err && err.code) || "SEND_FAILED");
    }
  }
  return out;
}

/**
 * Hand a run's emails to the worker, after the transaction that marked it Paid
 * has committed. If the queue cannot take the job, send in this process after
 * the response instead: a slower email beats none.
 */
async function queueRun({ tenantMeta, env = "live", runId, origin = null }) {
  const data = { tenantMeta, env, runId, origin };
  try {
    const { enqueue } = require("../../../jobs/queue-producer");
    // No colon in a job id: the queue refuses it, so every payslip email went
    // out from the web process instead, and a restart stopped the rest (PAY-31).
    await enqueue("payslip-mail", "deliver", data, { jobId: `payslip-mail-${tenantMeta && tenantMeta.slug}-${runId}-${Date.now()}` });
  } catch (err) {
    logger.warn({ err: { message: err && err.message } }, "[payroll] could not queue the payslip emails; sending in-process");
    const { runHere } = require("../../../jobs/run-here");
    setImmediate(() => {
      runHere(require("../../../jobs/handlers/payslip-mail"), data).catch((e) =>
        logger.error({ err: { message: e && e.message } }, "[payroll] payslip emails failed in-process"));
    });
  }
}

module.exports = { deliverRun, queueRun, compose, acknowledgeLink, monthOf };
