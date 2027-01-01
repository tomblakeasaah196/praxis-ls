/**
 * The email a transit order or a delivery note travels with: what a client
 * reads on a phone before opening the PDF.
 *
 * ── WHAT IT SAYS ────────────────────────────────────────────────────────────
 *
 * A formal greeting (a client is never addressed by first name), what the paper
 * is, the ONE thing we need from them, and the facts that let them recognise
 * their shipment. A paper that needs a signature says so, and says how: online
 * with the button, or on the attached copy. One that needs nothing says nothing
 * more. What is not known is left out, never printed as a blank.
 *
 * The facts are the document's own (transit_order.document, delivery_note.
 * document), under the names the file's own form gives them, so the email and
 * the PDF cannot disagree: "Vessel" by sea, "Truck plate" by road.
 *
 * ── WHOSE NAME, WHICH LANGUAGE ──────────────────────────────────────────────
 *
 * The company on the DOCUMENT, under the tenant's own logo and colour; it
 * speaks of itself as "we". One language, the document's.
 *
 * The words are here and pure; paper-send.js sends them.
 */
"use strict";

const { systemMailHtml, systemMailText, typedText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { moneyText, langOf } = require("../../../shared/text/figures");
const { formalGreeting, opensWithGreeting } = require("../../../shared/text/greeting");
const { dateFmt } = require("../../../services/documents/templates/kit");
const { deliveryProof, paperSubjects: { paperSubject, numberedSubject } } = require("@praxis/shared");

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const text = (v) => String(v ?? "").trim();
const facts = (rows) => rows.filter(([label, value]) => has(label) && has(value)).map(([label, value]) => ({ label, value: String(value) }));

const TITLES = Object.freeze({
  TRANSIT_ORDER: { en: "Transit order", fr: "Ordre de transit" },
  DELIVERY_NOTE: { en: "Delivery note", fr: "Bon de livraison" },
});
const titleOf = (docType, lang) => (TITLES[docType] || { en: "Document", fr: "Document" })[lang];
const withNumber = (title, number) => (has(number) ? `${title} ${text(number)}` : title);

/** A paper the client still has to sign: the order before we declare, the note
 *  when the goods arrive, or after, when they came without a signature (BIL-10).
 *  After that it only informs. */
const awaitsSignature = (docType, status, proof = null) =>
  Object.hasOwn(TITLES, docType) && (["DRAFT", "ISSUED"].includes(status) || (docType === "DELIVERY_NOTE" && deliveryProof.notSigned(proof)));

/** The first few, and how many more: a file of forty boxes is not listed in an email. */
function several(items, lang, max = 3) {
  const list = items.filter(has).map(text);
  const more = list.length - max;
  if (more <= 0) return list.join(", ");
  return `${list.slice(0, max).join(", ")} ${lang === "fr" ? `et ${more} de plus` : `and ${more} more`}`;
}

const figure = (n, lang) => new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 3 }).format(n);

/** "2 x 40'HC, 1 x 20'DV", or the cargo of a file that moves packages. */
function deliveredGoods(d, lang) {
  const boxes = d.containers || [];
  if (boxes.length) {
    return several(boxes.map((c) => {
      const type = c.container_type ? ` (${c.container_type})` : "";
      return has(c.container_no) ? `${c.container_no}${type}` : `${Number(c.qty) || 1} x ${c.container_type || (lang === "fr" ? "conteneur" : "container")}`;
    }), lang);
  }
  return several((d.lines || []).map((l) => [Number(l.qty) ? figure(Number(l.qty), lang) : "", l.label].filter(has).join(" ")), lang);
}

function transitFacts(d, lang) {
  const fr = lang === "fr";
  const name = (label, fallback) => (label && has(label[lang]) ? label[lang] : fallback);
  const count = Number(d.packages_total) || 0;
  const load = [
    count ? `${figure(count, lang)} ${fr ? "colis" : count === 1 ? "package" : "packages"}` : "",
    d.gross_weight,
  ].filter(has).join(", ");
  return facts([
    [fr ? "Dossier" : "File", d.dossier_ref],
    [fr ? "Trajet" : "Route", [d.origin, d.destination].filter(has).join(" → ")],
    [name(d.conveyance_label, fr ? "Moyen de transport" : "Conveyance"), d.conveyance],
    [name(d.transport_ref_label, fr ? "Titre de transport" : "Transport document"), d.transport_ref],
    [fr ? "Marchandise" : "Goods", several((d.lines || []).map((l) => l.label), lang, 2)],
    [fr ? "Colis et poids" : "Packages and weight", load],
    [fr ? "Valeur déclarée" : "Declared value", has(d.declared_value) ? moneyText(d.declared_value, d.currency, lang) : ""],
    [fr ? "Arrivée prévue" : "Expected arrival", has(d.arrival_date) ? dateFmt(d.arrival_date) : ""],
    [fr ? "Déclaration en douane" : "Customs declaration", d.declaration_ref],
  ]);
}

function deliveryFacts(d, lang) {
  const fr = lang === "fr";
  const done = d.status === "DELIVERED";
  return facts([
    [fr ? "Dossier" : "File", d.dossier_ref],
    [fr ? "Marchandise" : "Goods", deliveredGoods(d, lang)],
    [fr ? "Adresse de livraison" : "Delivery address", d.delivery_address],
    done ? [fr ? "Livré le" : "Delivered on", has(d.received_at || d.delivery_date) ? dateFmt(d.received_at || d.delivery_date) : ""]
      : [fr ? "Jour de livraison" : "Delivery day", has(d.delivery_date) ? dateFmt(d.delivery_date) : ""],
    done ? [fr ? "Reçu par" : "Received by", d.received_by_name] : ["", ""],
    done ? [fr ? "Vos réserves" : "Your reservations", d.reservations] : ["", ""],
  ]);
}

/** What the paper is, and what we ask: `[opening, ask]`. */
function transitWords(d, { lang, online }) {
  const fr = lang === "fr";
  if (!awaitsSignature("TRANSIT_ORDER", d.status)) {
    return [
      fr ? "Veuillez trouver ci-joint l'ordre de transit de votre expédition, à conserver dans vos dossiers."
        : "Please find attached the transit order for your shipment, for your records.",
      "",
    ];
  }
  const opening = fr
    ? "Veuillez trouver ci-joint l'ordre de transit de votre expédition. Il nous autorise à déclarer vos marchandises en douane : les formalités ne peuvent pas commencer sans votre signature."
    : "Please find attached the transit order for your shipment. It authorises us to declare your goods to customs: the formalities cannot start without your signature.";
  if (online) {
    return [opening, fr
      ? "Nous vous prions de le vérifier, puis de le signer en ligne avec le bouton ci-dessous. Vous pouvez aussi signer et cacheter l'exemplaire joint, et nous le retourner en réponse à cet e-mail."
      : "Please check it, then sign it online with the button below. You can also sign and stamp the attached copy, and send it back by replying to this email."];
  }
  return [opening, fr
    ? "Nous vous prions de le vérifier, de le signer et d'y apposer votre cachet, puis de nous le retourner en réponse à cet e-mail."
    : "Please check it, sign and stamp it, then send it back by replying to this email."];
}

function deliveryWords(d, { lang, online }) {
  const fr = lang === "fr";
  if (deliveryProof.notSigned(d.proof)) {
    const delivered = fr
      ? "Vos marchandises ont été livrées, et le bon de livraison joint n'est pas encore signé."
      : "Your goods have been delivered, and the attached delivery note is not signed yet.";
    if (online) {
      return [delivered, fr
        ? "Nous vous prions de le signer en ligne avec le bouton ci-dessous. Vous pouvez aussi signer et cacheter l'exemplaire joint, et nous le retourner en réponse à cet e-mail."
        : "Please sign it online with the button below. You can also sign and stamp the attached copy, and send it back by replying to this email."];
    }
    return [delivered, fr
      ? "Nous vous prions de le signer et d'y apposer votre cachet, puis de nous le retourner en réponse à cet e-mail."
      : "Please sign and stamp it, then send it back by replying to this email."];
  }
  if (d.status === "DELIVERED") {
    return [fr
      ? "Vos marchandises ont été livrées. Veuillez trouver ci-joint le bon de livraison, à conserver dans vos dossiers."
      : "Your goods have been delivered. Please find attached the delivery note, for your records.", ""];
  }
  const opening = fr ? "Vos marchandises sont en cours de livraison. Veuillez trouver ci-joint leur bon de livraison."
    : "Your goods are on their way to you. Please find attached their delivery note.";
  if (online) {
    return [opening, fr
      ? "À leur arrivée, nous vous prions de les contrôler, puis de signer le bon en ligne avec le bouton ci-dessous. Vous pouvez aussi signer et cacheter l'exemplaire du chauffeur."
      : "When they arrive, please check them, then sign the note online with the button below. You can also sign and stamp the driver's copy."];
  }
  return [
    opening,
    fr ? "À leur arrivée, nous vous prions de les contrôler, d'inscrire vos réserves éventuelles sur le bon, puis de le signer et d'y apposer votre cachet."
      : "When they arrive, please check them, write any reservation on the note, then sign and stamp it.",
  ];
}

const wordsOf = (docType, d, how) => (docType === "TRANSIT_ORDER" ? transitWords(d, how) : deliveryWords(d, how));

/**
 * What the message box opens on (DEL-14): the words the email would open with,
 * so the sender reads them and changes what they want. What we ask of the client
 * and the facts come after, by themselves.
 */
function openingFor({ docType, data, language }) {
  const lang = langOf(language);
  return `${formalGreeting(lang)}\n\n${wordsOf(docType, data || {}, { lang, online: false })[0]}`;
}

/**
 * The covering email. `sign` is `{ url, until }` when the client may sign from
 * here; `message` is what the sender typed, which introduces the paper in place
 * of our own opening. What we ask is always said.
 */
function covering({ docType, data, language, message = null, sign = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const d = data || {};
  const online = Boolean(sign && sign.url);
  const [opening, ask] = wordsOf(docType, d, { lang, online });
  const typed = typedText(message);
  const own = docType === "TRANSIT_ORDER" ? transitFacts(d, lang) : deliveryFacts(d, lang);
  const route = own.find((f) => f.label === (fr ? "Trajet" : "Route"));
  const goods = own.find((f) => f.label === (fr ? "Marchandise" : "Goods"));
  return {
    lang,
    heading: withNumber(titleOf(docType, lang), d.number),
    preheader: [route && route.value, goods && goods.value].filter(has).join(", "),
    lead: [
      typed && opensWithGreeting(typed) ? "" : formalGreeting(lang),
      typed || opening,
      ask,
    ].filter(has),
    facts: online && has(sign.until) ? [...own, { label: fr ? "À signer avant le" : "Sign before", value: dateFmt(sign.until) }] : own,
    ...(online ? {
      action: { href: sign.url, label: fr ? "Vérifier et signer" : "Check and Sign" },
      linkIntro: fr ? "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur\u00a0:" : "If the button does not open, copy this link into your browser:",
    } : {}),
    notes: [
      online ? (fr
        ? "Ce lien vous est personnel : merci de ne pas le transférer. Un code vous sera envoyé à cette adresse au moment de signer."
        : "This link is personal to you: please do not forward it. A code is sent to this address when you sign.") : "",
      fr ? "Pour toute question, répondez simplement à cet e-mail." : "For any question, simply reply to this email.",
    ].filter(has),
  };
}

/** The subject the dialog starts from: the paper, its number once it has one, and whether we wait for them (LAN-04). */
function subjectFor({ docType, status, proof = null, number, language, style = null }) {
  const lang = langOf(language);
  return paperSubject({ paper: titleOf(docType, lang), number, ask: awaitsSignature(docType, status, proof) ? "SIGN" : null, language: lang, style });
}

/** The subject as it leaves, naming the paper: a draft has no number until the send gives it one. */
const numbered = (subject, number, docType) => numberedSubject(subject, number, Object.values(TITLES[docType] || {}));

/** The mail as it leaves: the tenant's look, the document's company, and the same words as plain text. */
async function dressed(client, mail, { company = null } = {}) {
  const brand = await mailBrand(client);
  return {
    html: systemMailHtml({ ...mail, brand: has(company) ? { ...brand, name: text(company) } : brand }),
    text: systemMailText(mail),
  };
}

module.exports = { covering, openingFor, dressed, subjectFor, numbered, awaitsSignature, TITLES };
