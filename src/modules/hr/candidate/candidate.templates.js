/**
 * Recruitment emails: the defaults, and filling one in for a candidate.
 *
 * ── WHAT A TEMPLATE IS HERE ─────────────────────────────────────────────────
 *
 * A starting point the composer opens on, never a message that sends itself.
 * The candidate page fills the fields and hands the result to the ordinary
 * mail composer, where the recruiter chooses the mailbox, reads it, edits it
 * (or asks the assistant to rewrite or translate it) and presses Send. So a
 * template that reads slightly wrong for one candidate costs an edit, not an
 * email nobody reviewed.
 *
 * ── THE DEFAULTS LIVE IN CODE; THE TENANT'S EDITS LIVE IN A TABLE ───────────
 *
 * `recruitment_mail_template` (14760) holds a row only for a template a tenant
 * has reworded. Everything else falls through to the text below, so a new
 * template shipped here reaches every tenant at once, and "restore the default"
 * is deleting a row.
 *
 * ── FIELDS ARE ESCAPED, AND DATES ARE DAY-FIRST ─────────────────────────────
 *
 * A candidate typed their own name into a public form. It is HTML-escaped
 * before it goes anywhere near a body, or `<img src=x onerror=…>` as a first
 * name is a stored script in a colleague's inbox. Dates render dd/mm/yyyy in
 * both languages (CLAUDE.md, second frontend rule), in the tenant's timezone.
 */
"use strict";

const KEYS = ["acknowledgement", "interview_invite", "document_request", "rejection", "offer", "blank"];

/** Display names for the picker, in both languages. */
const LABELS = {
  acknowledgement: { en: "Application Received", fr: "Accusé de réception" },
  interview_invite: { en: "Interview Invitation", fr: "Invitation à un entretien" },
  document_request: { en: "Document Request", fr: "Demande de documents" },
  rejection: { en: "Not Moving Forward", fr: "Candidature non retenue" },
  offer: { en: "Job Offer", fr: "Offre d'emploi" },
  blank: { en: "Blank Email", fr: "Message vide" },
};

/**
 * The merge fields a template may use, and what each means. Returned to the
 * template editor so the list it offers is the list this file fills.
 */
const FIELDS = [
  { key: "first_name", en: "First name", fr: "Prénom" },
  { key: "full_name", en: "Full name", fr: "Nom complet" },
  { key: "role", en: "Role applied for", fr: "Poste" },
  { key: "company", en: "Company", fr: "Entreprise" },
  { key: "sender_name", en: "Your name", fr: "Votre nom" },
  { key: "interview_date", en: "Interview date", fr: "Date de l'entretien" },
  { key: "interview_time", en: "Interview time", fr: "Heure de l'entretien" },
  { key: "interview_format", en: "Interview format", fr: "Format de l'entretien" },
  { key: "interview_location", en: "Where (place or link)", fr: "Lieu ou lien" },
  { key: "interview_details", en: "Interview details", fr: "Détails de l'entretien" },
  { key: "document_list", en: "Documents requested", fr: "Documents demandés" },
  { key: "upload_link", en: "Upload link", fr: "Lien de dépôt" },
  { key: "due_date", en: "Due date", fr: "Date limite" },
];

const P = (s) => `<p>${s}</p>`;

const DEFAULTS = {
  acknowledgement: {
    en: {
      subject: "We received your application for {{role}}",
      body: [
        P("Dear {{first_name}},"),
        P("Thank you for applying for the {{role}} position at {{company}}. We have received your application and our team is reviewing it."),
        P("We will be in touch about the next steps. You do not need to do anything in the meantime."),
        P("Kind regards,<br>{{sender_name}}"),
      ].join(""),
    },
    fr: {
      subject: "Nous avons bien reçu votre candidature au poste de {{role}}",
      body: [
        P("Bonjour {{first_name}},"),
        P("Merci d'avoir postulé au poste de {{role}} chez {{company}}. Nous avons bien reçu votre candidature et notre équipe l'étudie."),
        P("Nous reviendrons vers vous pour la suite du processus. Vous n'avez rien à faire d'ici là."),
        P("Cordialement,<br>{{sender_name}}"),
      ].join(""),
    },
  },
  // The date, time, format and place are ONE field, `{{interview_details}}`,
  // because what belongs there depends on whether an interview is booked: the
  // list and "confirm the time suits you" when one is, and what happens next
  // when none is. Four separate fields in the body opened, with no interview,
  // on four empty bullets and a subject ending "on" (B-10, demo of 03/12/2026).
  // The subject carries no date for the same reason: it is in the body.
  interview_invite: {
    en: {
      subject: "Interview for {{role}}",
      body: [
        P("Dear {{first_name}},"),
        P("We enjoyed reading your application for the {{role}} position and would like to invite you to an interview."),
        "{{interview_details}}",
        P("Kind regards,<br>{{sender_name}}"),
      ].join(""),
    },
    fr: {
      subject: "Entretien pour le poste de {{role}}",
      body: [
        P("Bonjour {{first_name}},"),
        P("Votre candidature au poste de {{role}} a retenu notre attention et nous souhaitons vous rencontrer en entretien."),
        "{{interview_details}}",
        P("Cordialement,<br>{{sender_name}}"),
      ].join(""),
    },
  },
  document_request: {
    en: {
      subject: "Documents for your application for {{role}}",
      body: [
        P("Dear {{first_name}},"),
        P("To move your application for the {{role}} position forward, please send us the following documents:"),
        "{{document_list}}",
        P("You can upload them securely here, before {{due_date}}: {{upload_link}}"),
        P("Kind regards,<br>{{sender_name}}"),
      ].join(""),
    },
    fr: {
      subject: "Documents pour votre candidature au poste de {{role}}",
      body: [
        P("Bonjour {{first_name}},"),
        P("Pour faire avancer votre candidature au poste de {{role}}, merci de nous transmettre les documents suivants :"),
        "{{document_list}}",
        P("Vous pouvez les déposer en toute sécurité ici, avant le {{due_date}} : {{upload_link}}"),
        P("Cordialement,<br>{{sender_name}}"),
      ].join(""),
    },
  },
  rejection: {
    en: {
      subject: "Your application for {{role}}",
      body: [
        P("Dear {{first_name}},"),
        P("Thank you for your interest in the {{role}} position at {{company}} and for the time you gave to your application."),
        P("After careful consideration, we have decided not to move forward with your application for this role. This was not an easy decision."),
        P("We will keep your details on file and may contact you about future openings that match your profile."),
        P("We wish you every success.<br>{{sender_name}}"),
      ].join(""),
    },
    fr: {
      subject: "Votre candidature au poste de {{role}}",
      body: [
        P("Bonjour {{first_name}},"),
        P("Merci de l'intérêt que vous portez au poste de {{role}} chez {{company}} et du temps consacré à votre candidature."),
        P("Après étude attentive, nous avons décidé de ne pas donner suite à votre candidature pour ce poste. Cette décision n'a pas été facile."),
        P("Nous conservons vos coordonnées et pourrons vous recontacter pour de futures opportunités correspondant à votre profil."),
        P("Nous vous souhaitons une excellente continuation.<br>{{sender_name}}"),
      ].join(""),
    },
  },
  offer: {
    en: {
      subject: "Offer for the {{role}} position",
      body: [
        P("Dear {{first_name}},"),
        P("We are delighted to offer you the {{role}} position at {{company}}."),
        P("We will send the written offer and contract details separately. Please reply to this email to let us know you have received it, and with any questions."),
        P("We look forward to welcoming you to the team.<br>{{sender_name}}"),
      ].join(""),
    },
    fr: {
      subject: "Proposition pour le poste de {{role}}",
      body: [
        P("Bonjour {{first_name}},"),
        P("Nous avons le plaisir de vous proposer le poste de {{role}} chez {{company}}."),
        P("Nous vous ferons parvenir séparément l'offre écrite et le détail du contrat. Merci de répondre à ce message pour nous confirmer sa bonne réception, et pour toute question."),
        P("Nous nous réjouissons de vous accueillir dans l'équipe.<br>{{sender_name}}"),
      ].join(""),
    },
  },
  blank: {
    en: { subject: "Your application for {{role}}", body: P("Dear {{first_name}},") + P("") + P("Kind regards,<br>{{sender_name}}") },
    fr: { subject: "Votre candidature au poste de {{role}}", body: P("Bonjour {{first_name}},") + P("") + P("Cordialement,<br>{{sender_name}}") },
  },
};

const FORMAT_LABEL = {
  IN_PERSON: { en: "In person", fr: "En présentiel" },
  PHONE: { en: "Phone call", fr: "Appel téléphonique" },
  VIDEO: { en: "Video call", fr: "Visioconférence" },
};

const esc = (s) =>
  String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Day-first in both languages, in the tenant's zone. */
function dayFirst(iso, lang, timeZone) {
  if (!iso) return "";
  const d = iso instanceof Date ? iso : new Date(String(iso).length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone,
  }).format(d);
}
function timeOf(iso, lang, timeZone) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    hour: "2-digit", minute: "2-digit", hour12: false, timeZone,
  }).format(d);
}

/** First word of a name, for the salutation. "Marie-Claire Nguema" → "Marie-Claire". */
const firstNameOf = (full) => String(full || "").trim().split(/\s+/)[0] || "";

/** The words an interview field reads when nothing is booked yet. A tenant's
 *  own template may still name the four fields one by one, and "Date: to be
 *  confirmed" is a sentence where "Date: " is a hole. */
const TBC = { en: "to be confirmed", fr: "à confirmer" };

const DETAIL_LABEL = {
  en: { date: "Date:", time: "Time:", format: "Format:", where: "Where:" },
  fr: { date: "Date :", time: "Heure :", format: "Format :", where: "Lieu :" },
};

const NEXT_STEP = {
  booked: {
    en: "Please reply to this email to confirm that the time suits you, or to suggest another.",
    fr: "Merci de répondre à ce message pour confirmer que l'horaire vous convient, ou pour en proposer un autre.",
  },
  unbooked: {
    en: "We will contact you shortly to agree a date and time. If some days or times are difficult for you, reply to this email and let us know.",
    fr: "Nous vous contacterons prochainement pour convenir d'une date et d'une heure. Si certains jours ou horaires ne vous conviennent pas, merci de nous l'indiquer en répondant à ce message.",
  },
};

/** Where the interview happens, as HTML built from escaped parts. */
function whereOf(interview, lang) {
  if (interview.format === "VIDEO" && interview.meeting_url) {
    return `<a href="${esc(interview.meeting_url)}">${esc(interview.meeting_url)}</a>`;
  }
  if (interview.location) return esc(interview.location);
  if (interview.format === "PHONE") return lang === "fr" ? "Nous vous appellerons" : "We will call you";
  if (interview.format === "VIDEO") return lang === "fr" ? "Nous vous enverrons le lien" : "We will send you the link";
  return TBC[lang];
}

/**
 * Every field's HTML value for this candidate. Text is escaped; the fields
 * that ARE markup (the interview details, the document list and the link) are
 * built from escaped parts here, so nothing the candidate typed is ever
 * inserted raw.
 */
function fieldValues({ applicant, company, sender, interview, request, lang: asked, timeZone }) {
  const lang = asked === "fr" ? "fr" : "en";
  const role = applicant.vacancy_title || (lang === "fr" ? "la candidature spontanée" : "your open application");
  const tbc = TBC[lang];
  const date = interview ? esc(dayFirst(interview.starts_at, lang, timeZone)) || tbc : tbc;
  const time = interview ? esc(timeOf(interview.starts_at, lang, timeZone)) || tbc : tbc;
  const format = interview ? esc((FORMAT_LABEL[interview.format] || FORMAT_LABEL.IN_PERSON)[lang]) : tbc;
  const where = interview ? whereOf(interview, lang) : tbc;
  const L = DETAIL_LABEL[lang];
  const details = interview
    ? `<ul><li><strong>${L.date}</strong> ${date}</li><li><strong>${L.time}</strong> ${time}</li>`
      + `<li><strong>${L.format}</strong> ${format}</li><li><strong>${L.where}</strong> ${where}</li></ul>`
      + P(NEXT_STEP.booked[lang])
    : P(NEXT_STEP.unbooked[lang]);
  const items = request && Array.isArray(request.items) ? request.items : [];
  return {
    first_name: esc(firstNameOf(applicant.full_name)),
    full_name: esc(applicant.full_name),
    role: esc(role),
    company: esc(company || ""),
    sender_name: esc(sender || ""),
    interview_date: date,
    interview_time: time,
    interview_format: format,
    interview_location: where,
    interview_details: details,
    document_list: items.length ? `<ul>${items.map((i) => `<li>${esc(i.label)}</li>`).join("")}</ul>` : "",
    upload_link: request && request.upload_url ? `<a href="${esc(request.upload_url)}">${esc(request.upload_url)}</a>` : "",
    due_date: request && request.due_on ? esc(dayFirst(request.due_on, lang, timeZone)) : "",
  };
}

/**
 * What to do with a phrase whose field has nothing to say.
 *
 * A field that comes out empty leaves the words around it behind: with no due
 * date the candidate read "You can upload them securely here, before : https"
 * (HIR-16), and with no role "for your open application position". So the
 * phrase goes with its field, in the default text and in a tenant's own.
 */
const NO_DUE_DATE = [
  [/,?\s*(?:\b(?:before|by|no later than|until)|\b(?:avant|au plus tard|d'ici|jusqu'au|pour)(?:\s+le)?)\s*(?:<[^>]+>)*\{\{\s*due_date\s*\}\}(?:<\/[^>]+>)*/gi, ""],
];
const ROLE = "\\{\\{\\s*role\\s*\\}\\}";
const NO_ROLE = [
  // French first: "portez au poste de X chez Y" becomes "portez à Y".
  [new RegExp(`\\bau poste de ${ROLE} chez`, "gi"), (m, at, all) => (/portez\s*$/.test(all.slice(0, at)) ? "à" : "chez")],
  [new RegExp(`\\s*\\b(?:au|pour le) poste de ${ROLE}`, "gi"), ""],
  [new RegExp(`\\ble poste de ${ROLE}`, "gi"), "un poste"],
  [new RegExp(`\\s*\\bfor (?:the )?${ROLE}(?: (?:position|role|job))?`, "gi"), ""],
  [new RegExp(`\\bin the ${ROLE} (?:position|role|job) at`, "gi"), "in"],
  [new RegExp(`\\bthe ${ROLE} (?:position|role|job)`, "gi"), "a position"],
];

function withoutGaps(template, { applicant, request } = {}) {
  const rules = [
    ...(request && request.due_on ? [] : NO_DUE_DATE),
    ...(applicant && applicant.vacancy_title ? [] : NO_ROLE),
  ];
  const tidy = (text) => rules.reduce((s, [re, to]) => s.replace(re, to), String(text || ""));
  return { ...template, subject: tidy(template.subject), body_html: tidy(template.body_html) };
}

/** `{{field}}` → value. An unknown field renders empty rather than as braces
 *  a candidate would read. Subjects are plain text, so their values are the
 *  text (unescaped) and the composer escapes on send. */
function fill(text, values, { plain = false } = {}) {
  let out = String(text || "");
  // A block field the template editor wrapped in a paragraph of its own
  // (`<p>{{interview_details}}</p>`, which is what saving a template does to
  // a field on its own line) takes the paragraph's place. Left inside it, the
  // list and paragraphs it carries would be a `<p>` holding a `<ul>`, which
  // every parser splits into blank lines around the details.
  if (!plain) {
    out = out.replace(/<p(?:\s[^>]*)?>\s*\{\{\s*(interview_details|document_list)\s*\}\}\s*<\/p>/g, (_m, k) =>
      (values[k] === null || values[k] === undefined ? "" : String(values[k])));
  }
  return out.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k) => {
    const v = values[k] === null || values[k] === undefined ? "" : String(values[k]);
    return plain ? v.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'") : v;
  });
}

/** The template a tenant will see for this key and language: theirs if they
 *  reworded it, the default otherwise. */
function resolve(stored, key, lang) {
  const own = (stored || []).find((t) => t.template_key === key && t.language === lang);
  const def = DEFAULTS[key] && DEFAULTS[key][lang];
  if (own) return { subject: own.subject, body_html: own.body_html, customised: true, updated_by_name: own.updated_by_name, updated_at: own.updated_at };
  return def ? { subject: def.subject, body_html: def.body, customised: false } : null;
}

module.exports = { KEYS, LABELS, FIELDS, DEFAULTS, resolve, withoutGaps, fill, fieldValues, firstNameOf, dayFirst, esc };
