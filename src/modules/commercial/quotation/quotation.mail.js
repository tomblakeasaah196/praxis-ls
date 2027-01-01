/**
 * The emails a client reads on the way from a request to a signed quotation:
 *
 *   covering       the quotation itself, sent from its page (E2E-47)
 *   acknowledged   their website request was received (E2E-16)
 *   accepted       the quotation is signed, with the signed copy (E2E-16)
 *
 * ── WHAT EACH ONE SAYS ────────────────────────────────────────────────────
 *
 * Enough to act on from a phone without opening the PDF: a formal greeting (a
 * client is never addressed by first name, EML-01), what it is about, the total
 * and until when it holds, one button, and who to answer. What is not known is
 * left out, never printed as a blank or a dash.
 *
 * ── WHOSE NAME AND WHICH LANGUAGE ─────────────────────────────────────────
 *
 * The company on the DOCUMENT, never another one of the group, under the
 * tenant's own logo and colour (E2E-26: email.service signs with the same
 * company). It speaks of itself as "we", never "they" (EML-03). The client's
 * language, and one only: the quotation's own, or the one the website was read
 * in.
 *
 * The words are here and pure; quotation.send and client-mail send them.
 */
"use strict";

const { systemMailHtml, systemMailText, typedText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { moneyText, langOf } = require("../../../shared/text/figures");
const { formalGreeting, opensWithGreeting } = require("../../../shared/text/greeting");
const { dateFmt } = require("../../../services/documents/templates/kit");
const { paperSubject } = require("@praxis/shared").paperSubjects;

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const text = (v) => String(v ?? "").trim();
const facts = (rows) => rows.filter(([, value]) => has(value)).map(([label, value]) => ({ label, value: String(value) }));

/** "4,284,973 XAF, VAT included": the VAT is named only where there is some. */
function totalText({ total, vat, currency }, lang) {
  const amount = moneyText(total, currency, lang);
  if (!amount || !(Number(vat) > 0)) return amount;
  return lang === "fr" ? `${amount} TTC` : `${amount}, VAT included`;
}

/** What it is about: the quotation's subject, else the service and the route. */
const subjectOf = ({ title, service, from, to }) => text(title) || [service, [from, to].filter(has).join(" → ")].filter(has).join(", ");

const withRef = (words, ref) => (has(ref) ? `${words} ${text(ref)}` : words);

/** What introduces it when the sender wrote nothing: the greeting, then the sentence. */
const opening = (lang) => [
  formalGreeting(lang),
  lang === "fr" ? "Veuillez trouver ci-dessous le devis que nous avons établi pour vous." : "Please find below the quotation we have prepared for you.",
];
/** The same, as the Send window's message box opens on it: nobody sends words they have not read (DEL-14). */
const introduction = (language) => opening(langOf(language)).join("\n\n");

function covering({ message, url, language, number, title, service, from, to, total, vat, currency, validUntil, attached = true }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  // The box opens on our own words: sent as they are, they are ours.
  const said = typedText(message);
  const typed = said === introduction(language) ? "" : said;
  const amount = totalText({ total, vat, currency }, lang);
  const until = has(validUntil) ? dateFmt(validUntil) : "";
  return {
    lang,
    heading: withRef(fr ? "Devis" : "Quotation", number),
    preheader: [subjectOf({ title, service, from, to }), amount, until ? (fr ? `valable jusqu'au ${until}` : `valid until ${until}`) : ""].filter(has).join(", "),
    // The sender's own words introduce the quotation; ours only when they wrote none.
    lead: typed
      ? [...(opensWithGreeting(typed) ? [] : [formalGreeting(lang)]), typed]
      : opening(lang),
    facts: facts([
      [fr ? "Objet" : "Subject", subjectOf({ title, service, from, to })],
      ["Total", amount],
      [fr ? "Valable jusqu'au" : "Valid until", until],
    ]),
    action: { href: url, label: fr ? "Consulter et répondre" : "View and Answer" },
    linkIntro: fr ? "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur\u00a0:" : "If the button does not open, copy this link into your browser:",
    notes: [
      `${fr ? "Le bouton ouvre le devis, que vous pouvez accepter ou décliner en ligne." : "The button opens the quotation, where you can accept it or decline it."}${
        attached ? (fr ? " Il est aussi joint à cet e-mail en PDF." : " It is also attached to this email as a PDF.") : ""}`,
      fr ? "Pour toute question, répondez simplement à cet e-mail." : "For any question, simply reply to this email.",
    ],
  };
}

/** What the emails call it, for the subject and for the number a draft is given on sending. */
const TITLES = Object.freeze({ QUOTATION: { en: "Quotation", fr: "Devis" }, REQUEST: { en: "Quotation request", fr: "Demande de devis" } });
/** Their subjects, named by what they are about; the company's style writes them (LAN-04). */
const acknowledgedAbout = ({ reference, language }) => ({ paper: TITLES.REQUEST[langOf(language)], number: reference, ask: "RECEIVED", language: langOf(language) });
const acceptedAbout = ({ number, language }) => ({ paper: TITLES.QUOTATION[langOf(language)], number, ask: "ACCEPTED", language: langOf(language) });

function acknowledged({ reference, company, language, service, from, to, incoterm, goods, delivery, style = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const who = has(company) ? (fr ? ` adressée à ${text(company)}` : ` to ${text(company)}`) : "";
  return {
    lang,
    subject: paperSubject({ ...acknowledgedAbout({ reference, language }), style }),
    heading: fr ? "Nous avons bien reçu votre demande" : "We received your request",
    preheader: subjectOf({ service, from, to }),
    lead: [
      formalGreeting(lang),
      fr
        ? `Nous vous remercions de votre demande de devis${who}. Nous l'étudions et vous enverrons un devis par e-mail. Si nous avons besoin d'une précision, nous vous contacterons.`
        : `Thank you for your quotation request${who}. We are reviewing it and will send you a quotation by email. If anything needs clarifying, we will contact you.`,
    ],
    facts: facts([
      [fr ? "Référence" : "Reference", reference],
      ["Service", service],
      [fr ? "Trajet" : "Route", [from, to].filter(has).join(" → ")],
      ["Incoterm", incoterm],
      [fr ? "Marchandise" : "Goods", goods],
      [fr ? "Livraison" : "Delivery", delivery],
    ]),
    notes: [
      fr
        ? "Une erreur, un document à ajouter\u00a0? Répondez simplement à cet e-mail en gardant la référence."
        : "Something to correct, or a document to add? Simply reply to this email and keep the reference.",
    ],
  };
}

function accepted({ number, language, title, service, from, to, total, vat, currency, signedBy, signedOn, attached = true, style = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const doc = has(number) ? text(number) : (fr ? "votre devis" : "your quotation");
  const signed = [signedBy, has(signedOn) ? dateFmt(signedOn) : ""].filter(has).join(", ");
  return {
    lang,
    subject: paperSubject({ ...acceptedAbout({ number, language }), style }),
    heading: fr ? "Votre devis est accepté" : "Your quotation is accepted",
    preheader: [doc, subjectOf({ title, service, from, to })].filter(has).join(", "),
    lead: [
      formalGreeting(lang),
      fr
        ? `Nous vous remercions de votre confiance. Nous avons bien reçu votre accord signé sur ${has(number) ? `le devis ${doc}` : "notre devis"}.${attached ? " Vous le trouverez en pièce jointe." : ""}`
        : `Thank you for your trust. We have received your signed acceptance of ${has(number) ? `quotation ${doc}` : "our quotation"}.${attached ? " The signed quotation is attached." : ""}`,
    ],
    facts: facts([
      [fr ? "Devis" : "Quotation", number],
      [fr ? "Objet" : "Subject", subjectOf({ title, service, from, to })],
      ["Total", totalText({ total, vat, currency }, lang)],
      [fr ? "Signé par" : "Signed by", signed],
    ]),
    list: {
      title: fr ? "La suite" : "What happens next",
      items: fr
        ? [
          "Nous ouvrons votre dossier.",
          "Nous vous contactons pour organiser l'expédition\u00a0: la date à laquelle la marchandise est prête, et qui appeler à l'enlèvement et à la livraison.",
        ]
        : [
          "We open your file.",
          "We contact you to arrange the shipment: when the cargo is ready, and who to call at pickup and at delivery.",
        ],
    },
    notes: [fr ? "Pour toute question, répondez simplement à cet e-mail." : "For any question, simply reply to this email."],
  };
}

/** The mail as it leaves: the tenant's look, the document's company, and the same words as plain text. */
async function dressed(client, mail, { company = null } = {}) {
  const brand = await mailBrand(client);
  return {
    html: systemMailHtml({ ...mail, brand: has(company) ? { ...brand, name: text(company) } : brand }),
    text: systemMailText(mail),
  };
}

/** The company on the document, as the client reads it on the letterhead. */
async function companyName(client, entityId) {
  if (!entityId) return null;
  const { rows } = await client.query(
    "SELECT COALESCE(NULLIF(trading_name, ''), legal_name) AS name FROM corporate_entity WHERE entity_id = $1",
    [entityId],
  );
  return rows[0] ? rows[0].name : null;
}

/** What the request asked for, in the client's language: the service, the route, the goods. */
async function requested(client, quoteRequestId, language) {
  if (!quoteRequestId) return {};
  const { rows } = await client.query(
    `SELECT COALESCE(${langOf(language) === "fr" ? "st.name_fr, st.name_en" : "st.name_en, st.name_fr"}) AS service,
            NULLIF(btrim(qr.origin_location), '') AS "from", NULLIF(btrim(qr.destination_location), '') AS "to",
            NULLIF(btrim(qr.delivery_location), '') AS delivery, NULLIF(btrim(qr.cargo_description), '') AS goods,
            CASE WHEN qr.incoterm IN ('TBD', 'N/A') THEN NULL ELSE qr.incoterm END AS incoterm
       FROM quote_request qr
       LEFT JOIN service_type st ON st.service_type_id = qr.service_type_id
      WHERE qr.quote_request_id = $1`,
    [quoteRequestId],
  );
  return rows[0] || {};
}

module.exports = { TITLES, covering, introduction, acknowledged, acknowledgedAbout, accepted, acceptedAbout, dressed, companyName, requested, subjectOf, totalText };
