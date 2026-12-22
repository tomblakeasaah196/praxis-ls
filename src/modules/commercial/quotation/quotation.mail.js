/**
 * The emails a client reads on the way from a request to a signed quotation:
 *
 *   covering       the quotation itself, sent from its page (E2E-47)
 *   acknowledged   their website request was received (E2E-16)
 *   accepted       the quotation is signed, with the signed copy (E2E-16)
 *
 * ── WHAT EACH ONE SAYS ────────────────────────────────────────────────────
 *
 * Enough to act on from a phone without opening the PDF: a greeting by name,
 * what it is about, the total and until when it holds, one button, and who to
 * answer. What is not known is left out, never printed as a blank or a dash.
 *
 * ── WHOSE NAME AND WHICH LANGUAGE ─────────────────────────────────────────
 *
 * The company on the DOCUMENT, never another one of the group, under the
 * tenant's own logo and colour (E2E-26: email.service signs with the same
 * company). The client's language, and one only: the quotation's own, or the
 * one the website was read in.
 *
 * The words are here and pure; quotation.send and client-mail send them.
 */
"use strict";

const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { moneyText, langOf } = require("../../../shared/text/figures");
const { dateFmt } = require("../../../services/documents/templates/kit");

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const text = (v) => String(v ?? "").trim();
const facts = (rows) => rows.filter(([, value]) => has(value)).map(([label, value]) => ({ label, value: String(value) }));

/** A message that already opens with a greeting needs no second one. */
const GREETS = /^\s*(?:hello|hi|dear|good (?:morning|afternoon|evening|day)|bonjour|bonsoir|madame|monsieur|messieurs|mesdames|cher|ch[èe]re|chers)\b/i;
const greeting = (name, lang) => `${lang === "fr" ? "Bonjour" : "Hello"}${has(name) ? ` ${text(name)}` : ""},`;

/** "4,284,973 XAF, VAT included": the VAT is named only where there is some. */
function totalText({ total, vat, currency }, lang) {
  const amount = moneyText(total, currency, lang);
  if (!amount || !(Number(vat) > 0)) return amount;
  return lang === "fr" ? `${amount} TTC` : `${amount}, VAT included`;
}

/** What it is about: the quotation's subject, else the service and the route. */
const subjectOf = ({ title, service, from, to }) => text(title) || [service, [from, to].filter(has).join(" → ")].filter(has).join(", ");

const withRef = (words, ref) => (has(ref) ? `${words} ${text(ref)}` : words);

function covering({ name, company, message, url, language, number, title, service, from, to, total, vat, currency, validUntil, attached = true }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const typed = String(message || "").split(/\n\s*\n/).map(text).filter(Boolean);
  const from_ = has(company) ? (fr ? ` par ${text(company)}` : ` ${text(company)}`) : "";
  const amount = totalText({ total, vat, currency }, lang);
  const until = has(validUntil) ? dateFmt(validUntil) : "";
  return {
    lang,
    heading: withRef(fr ? "Devis" : "Quotation", number),
    preheader: [subjectOf({ title, service, from, to }), amount, until ? (fr ? `valable jusqu'au ${until}` : `valid until ${until}`) : ""].filter(has).join(", "),
    // The sender's own words introduce the quotation; ours only when they wrote none.
    lead: typed.length
      ? [...(GREETS.test(typed[0]) ? [] : [greeting(name, lang)]), ...typed]
      : [greeting(name, lang), fr ? `Voici le devis établi pour vous${from_}.` : `Here is the quotation${from_ || " we"} prepared for you.`],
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

function acknowledged({ name, reference, company, language, service, from, to, incoterm, goods, delivery }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const who = has(company) ? (fr ? ` à ${text(company)}` : ` to ${text(company)}`) : "";
  return {
    lang,
    subject: withRef(fr ? "Nous avons bien reçu votre demande" : "We received your request", reference),
    heading: fr ? "Nous avons bien reçu votre demande" : "We received your request",
    preheader: subjectOf({ service, from, to }),
    lead: [
      greeting(name, lang),
      fr
        ? `Merci pour votre demande de cotation${who}. Notre équipe l'étudie et vous enverra une cotation par e-mail. Si elle a besoin d'une précision, elle vous contactera.`
        : `Thank you for your quotation request${who}. Our team is reviewing it and will send you a quotation by email. If anything needs clarifying, they will contact you.`,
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

function accepted({ name, number, company, language, title, service, from, to, total, vat, currency, signedBy, signedOn, attached = true }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const doc = has(number) ? text(number) : (fr ? "votre devis" : "your quotation");
  const who = has(company) ? (fr ? ` avec ${text(company)}` : ` with ${text(company)}`) : "";
  const signed = [signedBy, has(signedOn) ? dateFmt(signedOn) : ""].filter(has).join(", ");
  return {
    lang,
    subject: fr ? `${withRef("Devis", number)} accepté : merci` : `${withRef("Quotation", number)} accepted: thank you`,
    heading: fr ? "Votre devis est accepté" : "Your quotation is accepted",
    preheader: [doc, subjectOf({ title, service, from, to })].filter(has).join(", "),
    lead: [
      greeting(name, lang),
      fr
        ? `Merci. ${doc} est accepté et signé${who}.${attached ? " Vous trouverez le devis signé en pièce jointe." : ""}`
        : `Thank you. ${doc} is accepted and signed${who}.${attached ? " The signed quotation is attached." : ""}`,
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
          "Notre équipe des opérations ouvre votre dossier.",
          "Elle vous contacte pour organiser l'expédition\u00a0: la date à laquelle la marchandise est prête, et qui appeler à l'enlèvement et à la livraison.",
        ]
        : [
          "Our operations team opens your file.",
          "They contact you to arrange the shipment: when the cargo is ready, and who to call at pickup and at delivery.",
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

/**
 * The name behind the address it is sent to: the person who asked, else the
 * company row's contact, else the client's contact of that address. Nobody by
 * that address: no name, rather than somebody else's.
 */
async function nameAt(client, { quote_request_id: request = null, lead_id: lead = null, client_id: party = null }, address) {
  if (!has(address)) return null;
  const { rows } = await client.query(
    `SELECT name FROM (
        SELECT 1 AS rank, requester_name AS name FROM quote_request WHERE quote_request_id = $1 AND lower(requester_email::text) = lower($4)
        UNION ALL
        SELECT 2, contact_name FROM lead WHERE lead_id = $2 AND lower(email::text) = lower($4)
        UNION ALL
        SELECT 3, name FROM client_contact WHERE client_id = $3 AND lower(email::text) = lower($4) AND is_active IS DISTINCT FROM false
      ) found
      WHERE NULLIF(btrim(name), '') IS NOT NULL ORDER BY rank LIMIT 1`,
    [request, lead, party, text(address)],
  );
  return rows[0] ? text(rows[0].name) : null;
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

module.exports = { covering, acknowledged, accepted, dressed, companyName, nameAt, requested, totalText };
