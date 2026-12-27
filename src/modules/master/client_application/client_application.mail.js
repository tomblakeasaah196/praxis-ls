/**
 * The emails an Account Opening Form application causes (15620).
 *
 *   signed     to the signatory, the moment they sign: their signed copy
 *              (PDF) and the private link to follow the application.
 *   notify     to the addresses the company's form names (SmartLS: info@,
 *              sales@, management@), beside the approval chain's own alerts.
 *   unsigned   to the signatory, once, a day after they started without signing:
 *              the link to finish (15750; the sweep in client_application.alerts
 *              claims it, so it can only ever leave once).
 *   returned   to the signatory, what to correct, with the link to correct it.
 *   approved   to the signatory, the account is open; the client portal's own
 *              invitation (set your password) follows from the portal.
 *   rejected   to the signatory, a courteous no. The approver's note stays
 *              inside: it was written for colleagues, not for the applicant.
 *
 * ── NEVER TWICE, NEVER LOST ─────────────────────────────────────────────────
 *
 * The worker runs `deliver` after the change committed. Each email stamps its
 * own column as it leaves (`signed_copy_sent_at`, `team_notified_at`,
 * `decision_mail_sent_at`, `portal_invited_at`), and a retry sends only what
 * has not left. The application itself is never at risk: it is already in the
 * database, and the approvers were told in-app by the chain.
 *
 * The applicant's emails are in their language (English, French or German);
 * the team's in the company's own.
 */
"use strict";

const { clientApplication: shared } = require("@praxis/shared");
const repo = require("./client_application.repo");
const rules = require("./client_application.rules");
const { formalGreeting, greetingTo } = require("../../../shared/text/greeting");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const emailService = require("../../../services/email.service");
const { logger } = require("../../../config/logger");

const L = (en, fr, de) => ({ en, fr, de });

const COPY = {
  signedSubject: L("Your account opening application {ref}", "Votre demande d'ouverture de compte {ref}", "Ihr Antrag auf Kontoeröffnung {ref}"),
  signedHeading: L("Thank you, we have your application", "Merci, nous avons bien reçu votre demande", "Vielen Dank, Ihr Antrag ist bei uns eingegangen"),
  signedLead: L(
    "{company}'s application to open a client account with {supplier} is signed and with our team. Your signed copy is attached.",
    "La demande d'ouverture de compte client de {company} auprès de {supplier} est signée et entre les mains de notre équipe. Votre copie signée est jointe.",
    "Der Antrag von {company} auf Eröffnung eines Kundenkontos bei {supplier} ist unterschrieben und liegt unserem Team vor. Ihre unterschriebene Kopie finden Sie im Anhang.",
  ),
  signedNext: L(
    "We review every application and will write to you as soon as it is decided. You can follow it at any time:",
    "Nous examinons chaque demande et vous écrirons dès qu'elle sera décidée. Vous pouvez la suivre à tout moment :",
    "Wir prüfen jeden Antrag und melden uns, sobald er entschieden ist. Sie können ihn jederzeit verfolgen:",
  ),
  follow: L("Follow My Application", "Suivre Ma Demande", "Meinen Antrag Verfolgen"),
  linkIntro: L("If the button does not work, copy this link:", "Si le bouton ne fonctionne pas, copiez ce lien :", "Falls die Schaltfläche nicht funktioniert, kopieren Sie diesen Link:"),
  keepPrivate: L(
    "This link is personal to your application. Please do not share it.",
    "Ce lien est propre à votre demande. Merci de ne pas le partager.",
    "Dieser Link gehört zu Ihrem Antrag. Bitte geben Sie ihn nicht weiter.",
  ),
  unsignedSubject: L("Finish opening your account with {supplier}", "Terminez l'ouverture de votre compte chez {supplier}", "Schließen Sie Ihre Kontoeröffnung bei {supplier} ab"),
  unsignedHeading: L("You are nearly there", "Vous y êtes presque", "Sie haben es fast geschafft"),
  unsignedLead: L(
    "You started an application to open a client account for {company} with {supplier}, and it is not signed yet.",
    "Vous avez commencé une demande d'ouverture de compte pour {company} auprès de {supplier}, et elle n'est pas encore signée.",
    "Sie haben für {company} einen Antrag auf ein Kundenkonto bei {supplier} begonnen, der noch nicht unterschrieben ist.",
  ),
  unsignedNext: L(
    "Your answers are kept. Open your application, check it, and sign with the code we email you. It takes a few minutes.",
    "Vos réponses sont conservées. Ouvrez votre demande, vérifiez-la, puis signez avec le code envoyé par e-mail. Cela prend quelques minutes.",
    "Ihre Angaben sind gespeichert. Öffnen Sie Ihren Antrag, prüfen Sie ihn und unterschreiben Sie mit dem Code, den wir Ihnen per E-Mail senden. Das dauert nur wenige Minuten.",
  ),
  unsignedHelp: L(
    "Something in your way? Reply to this email and we will help. If you have changed your mind, there is nothing to do.",
    "Un point vous bloque ? Répondez à cet e-mail et nous vous aiderons. Si vous avez changé d'avis, vous n'avez rien à faire.",
    "Kommen Sie nicht weiter? Antworten Sie auf diese E-Mail, wir helfen gern. Falls Sie es sich anders überlegt haben, müssen Sie nichts tun.",
  ),
  finish: L("Finish My Application", "Terminer Ma Demande", "Meinen Antrag Abschließen"),
  returnedSubject: L("Your application {ref} needs a correction", "Votre demande {ref} est à compléter", "Ihr Antrag {ref} muss ergänzt werden"),
  returnedHeading: L("One more step for your application", "Une dernière étape pour votre demande", "Noch ein Schritt für Ihren Antrag"),
  returnedLead: L(
    "Thank you for applying to open a client account with {supplier}. Before we can decide, please correct the following:",
    "Merci pour votre demande d'ouverture de compte auprès de {supplier}. Avant de pouvoir la décider, merci de corriger ce qui suit :",
    "Vielen Dank für Ihren Antrag bei {supplier}. Bevor wir entscheiden können, korrigieren Sie bitte Folgendes:",
  ),
  returnedNext: L(
    "Your answers are kept: correct what is asked, then sign again with a new code.",
    "Vos réponses sont conservées : corrigez ce qui est demandé, puis signez à nouveau avec un nouveau code.",
    "Ihre Angaben bleiben erhalten: Korrigieren Sie das Genannte und unterschreiben Sie erneut mit einem neuen Code.",
  ),
  correct: L("Correct My Application", "Corriger Ma Demande", "Antrag Korrigieren"),
  approvedSubject: L("Your client account with {supplier} is open", "Votre compte client chez {supplier} est ouvert", "Ihr Kundenkonto bei {supplier} ist eröffnet"),
  approvedHeading: L("Welcome", "Bienvenue", "Willkommen"),
  approvedLead: L(
    "{company}'s client account with {supplier} is open. Thank you for your trust.",
    "Le compte client de {company} chez {supplier} est ouvert. Merci de votre confiance.",
    "Das Kundenkonto von {company} bei {supplier} ist eröffnet. Vielen Dank für Ihr Vertrauen.",
  ),
  approvedPortal: L(
    "You will receive a separate email to set your password for our client portal, where you can follow your shipments, documents and invoices.",
    "Vous recevrez un e-mail séparé pour définir votre mot de passe sur notre portail client, où vous pourrez suivre vos expéditions, documents et factures.",
    "Sie erhalten eine separate E-Mail, um Ihr Passwort für unser Kundenportal festzulegen. Dort verfolgen Sie Ihre Sendungen, Dokumente und Rechnungen.",
  ),
  approvedNoPortal: L(
    "We will contact you shortly to start working together.",
    "Nous prendrons contact avec vous prochainement pour démarrer notre collaboration.",
    "Wir melden uns in Kürze bei Ihnen, um die Zusammenarbeit zu beginnen.",
  ),
  rejectedSubject: L("Your account opening application {ref}", "Votre demande d'ouverture de compte {ref}", "Ihr Antrag auf Kontoeröffnung {ref}"),
  rejectedHeading: L("About your application", "Au sujet de votre demande", "Zu Ihrem Antrag"),
  rejectedLead: L(
    "Thank you for your interest in working with {supplier}. After review, we are not able to open a client account for {company} at this time.",
    "Merci de l'intérêt que vous portez à {supplier}. Après examen, nous ne sommes pas en mesure d'ouvrir un compte client pour {company} pour le moment.",
    "Vielen Dank für Ihr Interesse an einer Zusammenarbeit mit {supplier}. Nach Prüfung können wir für {company} derzeit kein Kundenkonto eröffnen.",
  ),
  rejectedNext: L(
    "If you have any question, simply reply to this email.",
    "Pour toute question, il vous suffit de répondre à cet e-mail.",
    "Bei Fragen antworten Sie einfach auf diese E-Mail.",
  ),
};

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? "" : String(vars[k])));
const say = (key, lang, vars = {}) => fill(COPY[key][rules.langOf(lang)], vars);

/** The website the follow-up link lives on: the tenant's public site, as the careers links. */
async function siteBase(client) {
  const careers = require("../../hr/careers/careers.link");
  return careers.careersBase(client, {});
}

/** The workspace's own address, or null. The registry answers { slug, origin }, never a string. */
async function workspaceUrl(client) {
  const registry = require("../../../services/tenant/registry.service");
  const found = await registry.workspaceOrigin(registry.tenantIdOf(client));
  return (found && found.origin) || null;
}

const followUrl = (base, applicationId) => {
  const { followToken } = require("./client_application.service");
  return base ? `${base}/open-account/status/${followToken(applicationId)}` : "";
};

/** Send one email through the tenant's mail chain at a send point. */
async function send(client, { app, to, subject, html, text, sendPoint, attachments = null, slug = null }) {
  const out = await emailService.send(client, {
    to, subject, html, text, attachments,
    purpose: "SUPPORT", moduleKey: "MOD-03", sendPoint, entityId: app.entity_id,
    entityRef: rules.entityRef(app.client_application_id), tenantSlug: slug, signature: "none",
  });
  // TEST suppresses every real email (PRD §5.5); that is the email's outcome, not a failure to retry.
  return out || {};
}

/** The signed copy: rendered and filed once, on the application and on the client's Documents. */
async function signedCopy(client, app) {
  const templates = require("../../documents/template/template.service");
  const vault = require("../../vault/document_vault/document_vault.service");
  const out = await templates.generate(client, { docType: "ACCOUNT_OPENING", recordId: app.client_application_id, actor: {}, store: true });
  const { buffer } = await vault.fetchBytes(client, out.doc_id);
  if (app.client_id) {
    const typeId = await repo.documentTypeId(client, "CONTRACT");
    await client.query(
      `INSERT INTO client_document (client_id, document_type_id, vault_id, scan_status, verification_status, content_hash, document_number)
       SELECT $1, $2, $3, 'VERIFIED', 'VERIFIED', $4, $5
        WHERE NOT EXISTS (SELECT 1 FROM client_document WHERE client_id = $1 AND vault_id = $3)`,
      [app.client_id, typeId, out.doc_id, out.content_hash || null, app.ref],
    );
  }
  return { filename: out.filename || `${app.ref}.pdf`, content: buffer, contentType: "application/pdf" };
}

/**
 * An email to the applicant, in their language: it opens with the first name
 * of whoever signs (POR-06), or formally when we have none. `quote` is what the team asked them to correct, set apart
 * so it cannot be missed.
 */
function applicantMail(brand, lang, { name = null, heading, lead, action = null, linkIntro = "", notes = [], reference = "", quote = "", facts = [] }) {
  const mail = {
    lang, heading, reference, facts, action, linkIntro, notes,
    lead: [greetingTo(lang, name), ...lead],
    hero: quote ? { kind: "quote", text: String(quote) } : null,
  };
  return { html: systemMailHtml({ ...mail, brand }), text: systemMailText(mail) };
}

/** The copy for the team, in the company's language, with the way into Praxis. */
function teamMail(brand, app, { workspace, lang }) {
  const fr = lang === "fr";
  const a = app.answers || {};
  const colon = fr ? "\u00a0:" : ":";
  const matches = Array.isArray(app.possible_matches) ? app.possible_matches : [];
  const alike = matches.length;
  const mail = {
    lang,
    heading: `${fr ? "Nouvelle demande d'ouverture de compte" : "New account opening"}${colon} ${app.company_name}`,
    reference: app.ref,
    preheader: fr ? "Le circuit d'approbation est lancé." : "The approval chain has started.",
    lead: [fr
      ? `${app.company_name} a signé sa demande pour devenir client de ${app.supplier_name}. Le circuit d'approbation est lancé.`
      : `${app.company_name} signed an application to become a client of ${app.supplier_name}. The approval chain has started.`],
    facts: [
      { label: fr ? "Entreprise" : "Company", value: app.company_name },
      { label: fr ? "Pays" : "Country", value: rules.countryName(app.country_code, fr ? "fr" : "en") },
      { label: fr ? "Signée par" : "Signed by", value: [app.signatory_name, a.signatory && a.signatory.role].filter(Boolean).join(", ") },
      { label: "Email", value: app.signatory_email, href: app.signatory_email ? `mailto:${app.signatory_email}` : undefined },
      { label: fr ? "Ressemble à" : "Resembles", value: alike ? (fr ? `${alike} client${alike > 1 ? "s" : ""} déjà enregistré${alike > 1 ? "s" : ""}` : `${alike} client${alike > 1 ? "s" : ""} already on file`) : "" },
    ].filter((f) => f.value),
    action: workspace ? { href: `${workspace}/master/clients?application=${app.client_application_id}`, label: fr ? "Ouvrir la demande" : "Open the Application" } : null,
  };
  return {
    subject: fr ? `Ouverture de compte ${app.ref}\u00a0: ${app.company_name}` : `Account opening ${app.ref}: ${app.company_name}`,
    html: systemMailHtml({ ...mail, brand }),
    text: systemMailText(mail),
  };
}

/** How long the worker gets before an email that has not left is called late. */
const LATE_AFTER_MS = 10 * 60_000;

/**
 * Does this application still owe the company an email that should have left?
 *
 * Read from the stamps `deliver` writes, never from `mail_error`: that one is
 * empty when the emails were lost before anything could be written about them,
 * and the application LIVE approved on 25/12/2026 is exactly that. `updated_at`
 * moves with the decision, with every attempt and with Send Again, so ten
 * quiet minutes mean that nothing is on its way.
 */
function owesEmails(app, now = Date.now()) {
  const decided = app.status === "APPROVED" || app.status === "REJECTED";
  const owed =
    ((decided || app.status === "RETURNED") && !app.decision_mail_sent_at) ||
    ((decided || app.status === "SUBMITTED") && app.signed_at && !app.signed_copy_sent_at);
  return Boolean(owed) && now - new Date(app.updated_at).getTime() > LATE_AFTER_MS;
}

/**
 * Send whatever this application still owes. Throws after recording what did
 * go out, so the worker retries only the rest.
 */
async function deliver(client, { applicationId, slug = null, invite = false, tenantName = "" }) {
  const app = await repo.get(client, applicationId);
  if (!app) return { skipped: "gone" };
  const lang = rules.langOf(app.language);
  const vars = { ref: app.ref, company: app.company_name, supplier: app.supplier_name };
  const brand = await mailBrand(client).catch(() => null);
  const base = await siteBase(client);
  const link = followUrl(base, app.client_application_id);
  const toApplicant = (mail) => applicantMail(brand, lang, { name: app.signatory_name, ...mail });
  const errors = [];
  const attempt = async (what, fn) => {
    try {
      await fn();
    } catch (err) {
      errors.push(`${what}: ${err && err.message}`);
      logger.warn({ err: err && err.message, applicationId, what }, "[account-opening] email not sent; the worker retries");
    }
  };

  // Claimed by the sweep a day after they stopped. Without a link there is
  // nothing they could do with it, so it is not sent.
  if ((app.status === "AWAITING_SIGNATURE" || app.status === "RETURNED") && app.unsigned_reminded_at && !app.unsigned_mail_sent_at && link) {
    await attempt("not signed yet", async () => {
      const m = toApplicant({
        reference: app.ref, heading: say("unsignedHeading", lang), lead: [say("unsignedLead", lang, vars), say("unsignedNext", lang)],
        action: { href: link, label: say("finish", lang) }, linkIntro: say("linkIntro", lang), notes: [say("unsignedHelp", lang), say("keepPrivate", lang)],
      });
      await send(client, { app, to: String(app.signatory_email), subject: say("unsignedSubject", lang, vars), ...m, sendPoint: "client.application.unsigned", slug });
      await repo.update(client, app.client_application_id, { unsigned_mail_sent_at: new Date() });
    });
  }

  if (app.status === "SUBMITTED" || app.status === "APPROVED" || app.status === "REJECTED") {
    if (app.signed_at && !app.signed_copy_sent_at) {
      await attempt("signed copy", async () => {
        const pdf = await signedCopy(client, app);
        const m = toApplicant({
          reference: app.ref, heading: say("signedHeading", lang), lead: [say("signedLead", lang, vars), say("signedNext", lang)],
          action: link ? { href: link, label: say("follow", lang) } : null, linkIntro: say("linkIntro", lang), notes: [say("keepPrivate", lang)],
        });
        await send(client, { app, to: String(app.signatory_email), subject: say("signedSubject", lang, vars), ...m, sendPoint: "client.application.signed", attachments: [pdf], slug });
        await repo.update(client, app.client_application_id, { signed_copy_sent_at: new Date() });
      });
    }
    if (app.signed_at && !app.team_notified_at) {
      // @french:keep the name of a step, in the log
      await attempt("team copy", async () => {
        const form = await repo.form(client, app.entity_id);
        // A colleague named on the form is told by their own alert: the same
        // news twice in one mailbox is one email too many.
        const named = new Set((await repo.people(client, form && form.notify_user_ids)).filter((p) => p.reachable).map((p) => String(p.email || "").toLowerCase()));
        const to = ((form && form.notify_emails) || []).filter((x) => !named.has(String(x).toLowerCase()));
        if (to.length) {
          const workspace = await workspaceUrl(client).catch(() => null);
          const { rows } = await client.query("SELECT default_language FROM corporate_entity WHERE entity_id = $1", [app.entity_id]);
          // The company's language, unless it allows its business papers only one (LAN-02).
          const only = await require("../../../services/documents/paper-language").fixedInFamily(client, "BUSINESS");
          const m = teamMail(brand, app, { workspace, lang: only || (rows[0] && rows[0].default_language === "fr" ? "fr" : "en") });
          await send(client, { app, to, subject: m.subject, html: m.html, text: m.text, sendPoint: "client.application.notify", slug });
        }
        await repo.update(client, app.client_application_id, { team_notified_at: new Date() });
      });
    }
  }

  if (app.status === "RETURNED" && !app.decision_mail_sent_at) {
    await attempt("returned", async () => {
      const m = toApplicant({
        reference: app.ref, heading: say("returnedHeading", lang),
        lead: [say("returnedLead", lang, vars)], quote: app.returned_reason || "",
        action: link ? { href: link, label: say("correct", lang) } : null, linkIntro: say("linkIntro", lang), notes: [say("returnedNext", lang), say("keepPrivate", lang)],
      });
      await send(client, { app, to: String(app.signatory_email), subject: say("returnedSubject", lang, vars), ...m, sendPoint: "client.application.decided", slug });
      await repo.update(client, app.client_application_id, { decision_mail_sent_at: new Date() });
    });
  }

  if (app.status === "APPROVED") {
    if (invite && !app.portal_invited_at && client[Symbol.for("praxis.conn.env")] !== "sandbox") {
      // @french:keep the name of a step, in the log
      await attempt("portal invitation", async () => {
        const registry = require("../../../services/tenant/registry.service");
        const origin = (await registry.publicSurfaceOrigin(registry.tenantIdOf(client)).catch(() => null)) || (await workspaceUrl(client));
        const authService = require("../../portal_auth/portal_auth.service");
        const sent = await authService.inviteUser(client, {
          email: String(app.signatory_email), fullName: app.signatory_name, ip: null, origin, tenantName: tenantName || app.supplier_name, language: lang,
        });
        // The invitation keeps its own failure to itself; stamped as sent, nobody would ever send it again.
        if (!sent.emailed) throw new Error("the invitation did not leave");
        await repo.update(client, app.client_application_id, { portal_invited_at: new Date() });
      });
    }
    if (!app.decision_mail_sent_at) {
      await attempt("approved", async () => {
        const m = toApplicant({
          reference: app.ref, heading: say("approvedHeading", lang),
          lead: [say("approvedLead", lang, vars), invite ? say("approvedPortal", lang) : say("approvedNoPortal", lang)],
        });
        await send(client, { app, to: String(app.signatory_email), subject: say("approvedSubject", lang, vars), ...m, sendPoint: "client.application.decided", slug });
        await repo.update(client, app.client_application_id, { decision_mail_sent_at: new Date() });
      });
    }
  }

  if (app.status === "REJECTED" && !app.decision_mail_sent_at) {
    await attempt("rejected", async () => {
      const m = toApplicant({ reference: app.ref, heading: say("rejectedHeading", lang), lead: [say("rejectedLead", lang, vars), say("rejectedNext", lang)] });
      await send(client, { app, to: String(app.signatory_email), subject: say("rejectedSubject", lang, vars), ...m, sendPoint: "client.application.decided", slug });
      await repo.update(client, app.client_application_id, { decision_mail_sent_at: new Date() });
    });
  }

  await repo.update(client, app.client_application_id, { mail_error: errors.length ? errors.join("; ").slice(0, 2000) : null });
  if (errors.length) throw new Error(`account opening ${app.ref}: ${errors.join("; ")}`);
  return { sent: true };
}


/* ── The invitation staff send from the Clients page ──────────────────────── */

const SHARE = {
  subject: L("Open your client account with {supplier}", "Ouvrez votre compte client chez {supplier}", "Eröffnen Sie Ihr Kundenkonto bei {supplier}"),
  intro: L(
    "Thank you for your interest in working with {supplier}. To open your client account, please complete our account opening form online:",
    "Merci de votre intérêt pour {supplier}. Pour ouvrir votre compte client, merci de remplir notre fiche d'ouverture de compte en ligne :",
    "Vielen Dank für Ihr Interesse an einer Zusammenarbeit mit {supplier}. Um Ihr Kundenkonto zu eröffnen, füllen Sie bitte unser Kundenstammdatenblatt online aus:",
  ),
  how: L(
    "You sign it online with a code we email you, and you receive your signed copy straight away. Please have your company register extract and the signatory's ID to hand.",
    "Vous la signez en ligne avec un code envoyé par e-mail et recevez aussitôt votre copie signée. Munissez-vous de l'extrait du registre du commerce et de la pièce d'identité du signataire.",
    "Sie unterschreiben online mit einem Code, den wir Ihnen per E-Mail senden, und erhalten sofort Ihre unterschriebene Kopie. Bitte halten Sie Ihren Handelsregisterauszug und den Ausweis des Unterzeichners bereit.",
  ),
  // The company changed which documents it asks for: they are listed by name.
  howOwn: L(
    "You sign it online with a code we email you, and you receive your signed copy straight away.",
    "Vous la signez en ligne avec un code envoyé par e-mail et recevez aussitôt votre copie signée.",
    "Sie unterschreiben online mit einem Code, den wir Ihnen per E-Mail senden, und erhalten sofort Ihre unterschriebene Kopie.",
  ),
  have: L("Please have these documents to hand:", "Merci de préparer ces documents\u00a0:", "Bitte halten Sie diese Unterlagen bereit:"),
  after: L(
    "Once your account is approved, we will invite you to our client portal, where you can follow your shipments.",
    "Une fois votre compte approuvé, nous vous inviterons sur notre portail client, où vous pourrez suivre vos expéditions.",
    "Sobald Ihr Konto freigegeben ist, laden wir Sie in unser Kundenportal ein, in dem Sie Ihre Sendungen verfolgen können.",
  ),
  reply: L("If you have any question, simply reply to this email.", "Pour toute question, il vous suffit de répondre à cet e-mail.", "Bei Fragen antworten Sie einfach auf diese E-Mail."),
  thanks: L("Kind regards,", "Cordialement,", "Mit freundlichen Grüßen"),
};

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * The documents the email tells them to prepare, by name, each limited one with
 * the countries it is for. Null when the company asks for the standard ones and
 * is in none of the countries one of them is only for: the email then says it in
 * a sentence. A company in Cameroon lists the ACF, which its clients there owe.
 */
function documentsToBring(form, lang, home = null) {
  if (!form) return null;
  const must = form.documents.filter((d) => d.required && !d.when);
  const standard = shared.form.DOCUMENTS.filter((d) => d.required && !d.when);
  const untouched = must.length === standard.length
    && standard.every((s, i) => must[i].key === s.key && !must[i].label && String(must[i].countries || "") === String(s.countries || ""));
  if (untouched && !standard.some((s) => s.countries && home && shared.form.inCountries(s.countries, home))) return null;
  return must.map((d) => {
    const standardName = (shared.form.DOCUMENT_BY_KEY.get(d.key) || {}).label;
    const name = standardName ? shared.form.renamed(d.label, lang) || standardName[lang] : shared.form.say(d.label, lang);
    return d.countries ? `${name} (${rules.countriesLabel(d.countries, lang)})` : name;
  });
}

/**
 * The email that carries a company's form link, for the composer to open
 * ready to send: the sender picks a mailbox, adds the addresses and sends.
 */
function shareEmail({ supplier, url, language, form = null, home = null }) {
  const lang = rules.langOf(language);
  const w = (key) => fill(SHARE[key][lang], { supplier });
  const own = documentsToBring(form, lang, home);
  const LINK = {};
  const how = own === null ? [w("how")] : own.length ? [w("howOwn"), w("have"), own] : [w("howOwn")];
  const paras = [formalGreeting(lang), w("intro"), LINK, ...how, w("after"), w("reply"), w("thanks")];
  const html = paras
    .map((p) => (p === LINK
      ? `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`
      : Array.isArray(p) ? `<ul>${p.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`
        : `<p>${escapeHtml(p)}</p>`))
    .join("\n");
  const text = paras.map((p) => (p === LINK ? url : Array.isArray(p) ? p.map((x) => `• ${x}`).join("\n") : p)).join("\n\n");
  return { subject: w("subject"), html, text, language: lang };
}

module.exports = { deliver, owesEmails, COPY, say, applicantMail, teamMail, shareEmail };
