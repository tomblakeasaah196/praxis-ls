/**
 * The email an invoice and its supporting bills travel with (BIL-05): what a
 * client reads on a phone before opening the PDF.
 *
 * A formal greeting, what is attached, how to read it against the invoice, and
 * the facts that let them recognise it: their file, the total, when it is due.
 * The words are here and pure; invoice_package.send.js sends them. They are
 * dressed as every paper's email is (operations/_shared/paper-mail.js).
 */
"use strict";

const { typedText } = require("../../../services/mail-layout");
const { moneyText, langOf } = require("../../../shared/text/figures");
const { formalGreeting, opensWithGreeting } = require("../../../shared/text/greeting");
const { dateFmt } = require("../../../services/documents/templates/kit");
const { paperSubject, numberedSubject } = require("@praxis/shared").paperSubjects;

const TITLE = Object.freeze({ en: "Invoice", fr: "Facture" });
const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";

const subjectFor = ({ number, language, style = null }) => paperSubject({ paper: TITLE[langOf(language)], number, language: langOf(language), style });
const numbered = (subject, number) => numberedSubject(subject, number, Object.values(TITLE));

/** What is attached, or what the button downloads when the file is too heavy for an email. */
function openingOf({ lang, bills, link = null }) {
  const fr = lang === "fr";
  return link
    ? (fr ? `Veuillez trouver notre facture${bills ? ", accompagnée de ses justificatifs," : ""} dans un seul fichier PDF, à télécharger avec le bouton ci-dessous.`
      : `Please find our invoice${bills ? " and its supporting bills" : ""} in a single PDF file, to download with the button below.`)
    : (fr ? `Veuillez trouver ci-joint notre facture${bills ? ", accompagnée de ses justificatifs, dans un seul fichier PDF" : ""}.`
      : `Please find attached our invoice${bills ? " and its supporting bills, in a single PDF file" : ""}.`);
}

/** What the message box opens on (DEL-14): the words the email would open with, for the sender to change. */
function openingFor({ documents, language }) {
  const lang = langOf(language);
  return `${formalGreeting(lang)}\n\n${openingOf({ lang, bills: documents > 0 })}`;
}

/**
 * @param {object} mail
 *   invoice    its number, total, currency, due date and file
 *   documents  how many bills are in the package
 *   message    what the sender typed: it stands in place of our own opening
 *   link       `{ url, until }` when the file is too heavy to be attached
 *   portal     the invoice on the client's portal, when the reader has one
 */
function covering({ invoice, documents, language, message = null, link = null, portal = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const typed = typedText(message);
  const bills = documents > 0;
  const opening = openingOf({ lang, bills, link });
  const how = !bills ? "" : fr
    ? "Après la facture, une page indique pour chaque débours le montant facturé, ses justificatifs et la page où les trouver."
    : "After the invoice, one page shows for each charge we paid for you the amount invoiced, its bills, and the page they are on.";
  const button = link ? { href: link.url, label: fr ? "Télécharger le fichier" : "Download the File" }
    : portal ? { href: portal, label: fr ? "Voir dans l'espace client" : "Open in the Client Portal" } : null;
  return {
    lang,
    heading: has(invoice.number) ? `${TITLE[lang]} ${invoice.number}` : TITLE[lang],
    preheader: moneyText(invoice.total, invoice.currency, lang),
    lead: [
      typed && opensWithGreeting(typed) ? "" : formalGreeting(lang),
      typed || opening,
      // The button is never left without its sentence.
      typed && link ? opening : "",
      how,
    ].filter(has),
    facts: [
      [fr ? "Dossier" : "File", invoice.file_ref],
      [fr ? "Total de la facture" : "Invoice total", moneyText(invoice.total, invoice.currency, lang)],
      [fr ? "À régler avant le" : "Due by", has(invoice.due_on) ? dateFmt(invoice.due_on) : ""],
      [fr ? "Justificatifs" : "Supporting bills", bills ? String(documents) : ""],
      [fr ? "Lien valable jusqu'au" : "Link valid until", link && has(link.until) ? dateFmt(link.until) : ""],
    ].filter(([, v]) => has(v)).map(([label, value]) => ({ label, value: String(value) })),
    ...(button ? { action: button } : {}),
    ...(link ? { linkIntro: fr ? "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur\u00a0:" : "If the button does not open, copy this link into your browser:" } : {}),
    notes: [
      portal && link ? (fr ? "Vous retrouverez aussi ces documents dans votre espace client, à la page Facturation." : "You will also find these documents in your client portal, on the Billing page.") : "",
      fr ? "Pour toute question, répondez simplement à cet e-mail." : "For any question, simply reply to this email.",
    ].filter(has),
  };
}

module.exports = { covering, openingFor, subjectFor, numbered, TITLE };
