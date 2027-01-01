/**
 * The two emails a signing chain sends: the link, and the code.
 *
 * doc/SIGNATURE_ENGINEERING_GUIDE.md §6.4, §3.14.
 *
 * ── Why the OTP email says what the code DOES ──────────────────────────────
 * §6.4 is explicit: *"No branding-only email that leaves the reader unsure
 * what they are approving."* A six-digit code with a logo above it is what
 * every phishing kit produces. Naming the document, the counterparty and the
 * expiry — and telling the reader what to do if they were not expecting it —
 * is the difference between a control and a formality.
 *
 * Both go through `email.service.send` with `purpose: "DOCUMENTS"`, so they
 * leave from the tenant's configured documents sender and land in
 * `email_send_log` like every other system mail. A signing email that bypassed
 * the send log would be the one piece of the evidence trail with no record.
 *
 * Bilingual, resolved from the PARTY's language and not the operator's: the
 * person reading it is the counterparty (signature_request.language.js). Asked
 * for without one, they are in English.
 */
"use strict";

const emailService = require("../../../services/email.service");
const { OTP } = require("../../../services/signatures/otp");
const { mailBrand, PRODUCT } = require("../../../services/mail-brand");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { dateFmt } = require("../../../services/documents/templates/kit");
const paperLanguage = require("../../../services/documents/paper-language");
const { asLang } = require("../../mail/signature/language");
const { formalGreeting, greetingTo } = require("../../../shared/text/greeting");
const { paperSubject } = require("@praxis/shared").paperSubjects;

const t = (pair, lang) => (lang === "en" ? pair.en : pair.fr);
/** The subject, in the company's style (LAN-04): the paper, its number, what we ask. */
const subjectOf = ({ doc, docNumber, ask, lang, brand }) =>
  paperSubject({ paper: doc, number: docNumber, ask, language: lang, style: brand && brand.subjectStyle });
/**
 * The mail as it leaves: the frame every system mail wears (mail-layout), in
 * the company's own look, and the same words as plain text. `brand` is
 * `senderOf`'s; without it the frame carries the company's name alone.
 */
function dressed(mail, { brand, company }) {
  const look = brand ? { ...brand, name: company || brand.name } : company || "";
  return { subject: mail.subject, html: systemMailHtml({ ...mail, brand: look }), text: systemMailText(mail) };
}

/**
 * The document as a person says it: the template's own bilingual title, never
 * the raw code. A dispatched request carries no label of its own, so an email
 * that read `request.doc_type` asked a new hire to sign "EMPLOYMENT_CONTRACT".
 */
function labelOf(request, lang) {
  if (request.doc_type_label) return request.doc_type_label;
  try {
    const tpl = require("../../../services/documents/templates/registry").get(request.doc_type);
    if (tpl && tpl.title) return lang === "en" ? tpl.title.en : tpl.title.fr;
  } catch {
    /* @silent:parse — an unregistered doc type has no title; the humanised
       code below is a better answer than failing the email. */
  }
  return String(request.doc_type || "").toLowerCase().replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());
}

/** A name with one of these words in it is a company's, in English or in French, whatever its capitals and accents. */
const COMPANY_WORDS = new Set((
  "sa sarl sarlu sas sasu ltd limited llc plc inc corp corporation gmbh bv spa ets etablissement etablissements group groupe company compagnie cie societe ste "
  + "service services trading transit transport transports logistic logistics logistique construction constructions commerce import export express "
  + "industry industries industrie holding holdings consulting agency agence enterprise enterprises entreprise entreprises bank banque international global"
).split(" "));

/** The words of a name, plain: "Société Générale S.A." is societe, generale, sa. */
const wordsOf = (name) => String(name || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/(?<=(?:^|[^\p{L}])\p{L})\.(?=\p{L}(?:[^\p{L}]|$))/gu, "").replace(/(?<!\p{L})[ld]['’]/gu, " ").split(/[^\p{L}\p{N}'’]+/u).filter(Boolean);

/**
 * Is this the name of a company and not of a person? Its own record was asked
 * to sign, the name is the one the paper is made out to, or it says so itself.
 * A company greeted by its first word ("Dear Global,") reads as a mistake, and
 * the formal greeting never does: when in doubt, formal.
 *
 * @param {string[]|null} [theirs]  the client's or the supplier's own names (short, legal, trading), from the paper.
 */
function isCompany(party, theirs = null) {
  if (/^(?:client|supplier)(?:_master)?:/.test(String(party.source_ref || ""))) return true;
  const words = wordsOf(party.full_name);
  if (words.some((w) => COMPANY_WORDS.has(w))) return true;
  // "Example Products" is still the company when its record says "Example Products SARL".
  const own = (name) => wordsOf(name).filter((w) => !COMPANY_WORDS.has(w)).join(" ");
  return words.length > 0 && (theirs || []).some((name) => own(name) === words.join(" "));
}

/**
 * How the signer is greeted. The person at the client or the supplier who signs
 * is named on the request, so they read "Dear Peter,". With only the company's
 * own name and address to go by, the greeting is the formal one (EML-01). A
 * colleague, a witness, and whoever signs an HR paper (a new hire, an employee)
 * are people we know, and keep their name.
 */
function greetingFor(party, request, lang, theirs = null) {
  let module = "";
  try {
    module = (require("../../../services/documents/templates/registry").get(request.doc_type) || {}).module || "";
  } catch {
    /* @silent:parse an unregistered doc type names no module: it is not an HR paper. */
  }
  return party.party_kind === "COUNTERPARTY" && !module.startsWith("hr/")
    ? (isCompany(party, theirs) ? formalGreeting(lang) : greetingTo(lang, party.full_name))
    : `${t({ fr: "Bonjour", en: "Hello" }, lang)} ${party.full_name},`;
}

/**
 * "Please sign this document."
 *
 * The link is the credential (§3.7), so the copy says so plainly rather than
 * treating it as an ordinary URL — a signer who forwards it has forwarded the
 * ability to sign as them.
 */
function signingLinkEmail({ party, request, url, tenantName, language, brand = null, docNumber = null, theirs = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const doc = labelOf(request, lang);
  const who = tenantName || "";
  const message = String(request.message || "").trim();
  return dressed({
    lang,
    subject: subjectOf({ doc, docNumber, ask: "SIGN", lang, brand }),
    heading: t({ fr: "Un document à signer", en: "A document to sign" }, lang),
    preheader: [doc, who].filter(Boolean).join(", "),
    lead: [
      greetingFor(party, request, lang, theirs),
      t({ fr: "Nous vous invitons à signer le document ci-dessous.", en: "We invite you to sign the document below." }, lang),
      message ? t({ fr: `Notre message : « ${message} »`, en: `Our message: “${message}”` }, lang) : "",
    ].filter(Boolean),
    facts: aboutFacts({ doc, docNumber, who, expires: request.expires_at }, lang),
    action: { href: url, label: t({ fr: "Ouvrir le document", en: "Open the Document" }, lang) },
    linkIntro: linkIntro(lang),
    notes: [personal(lang)],
  }, { brand, company: who });
}

/** What a signature on this paper does, for the two a client signs every day. The rest say to read, then sign. */
const SIGNING_DOES = new Map(Object.entries({
  TRANSIT_ORDER: { en: "Your signature allows us to declare your goods to customs.", fr: "Votre signature nous autorise à déclarer vos marchandises en douane." },
  DELIVERY_NOTE: { en: "Your signature confirms that you received the goods.", fr: "Votre signature confirme la réception des marchandises." },
}));

/**
 * The message a request to sign starts from (SIGN-2, 26/12/2026): which paper,
 * whose, and what we ask, in the language of the paper. The sender may change
 * it, and nothing has to be typed or waited for before Send.
 */
function standardMessage({ docType, number = null, company = null, language }) {
  const lang = language === "fr" ? "fr" : "en";
  const doc = [labelOf({ doc_type: docType }, lang), number].filter(Boolean).join(" ");
  return [
    t(company
      ? { en: `Please read and sign this document from ${company}: ${doc}.`, fr: `Merci de lire et de signer ce document de ${company} : ${doc}.` }
      : { en: `Please read and sign this document: ${doc}.`, fr: `Merci de lire et de signer ce document : ${doc}.` }, lang),
    SIGNING_DOES.has(docType) ? t(SIGNING_DOES.get(docType), lang) : "",
    t({ en: "If something is not right, reply to this email before you sign.", fr: "Si quelque chose ne convient pas, répondez à cet e-mail avant de signer." }, lang),
  ].filter(Boolean).join(" ");
}

/** What the mail is about, at a glance; what is not known is left out. */
const aboutFacts = ({ doc, docNumber = null, who = "", expires = null }, lang) => [
  [t({ fr: "Document", en: "Document" }, lang), [doc, docNumber].filter(Boolean).join(" ")],
  [t({ fr: "Demandé par", en: "Requested by" }, lang), who],
  [t({ fr: "À signer avant le", en: "Sign before" }, lang), expires ? dateFmt(expires) : ""],
].filter(([, value]) => value).map(([label, value]) => ({ label, value }));

const linkIntro = (lang) => t({
  fr: "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur\u00a0:",
  en: "If the button does not open, copy this link into your browser:",
}, lang);

/** The link IS the credential (§3.7): whoever opens it signs as this person. */
const personal = (lang) => t({
  fr: "Ce lien vous est personnel : toute personne qui l'ouvre peut signer en votre nom. Ne le transférez pas.",
  en: "This link is personal to you: anyone who opens it can sign in your name. Please do not forward it.",
}, lang);

/**
 * The document's own number, the company that issued it and the language it is
 * written in (E2E-25: the code email read 'This code signs "Quotation" for .',
 * naming neither; the link email of an employment contract named no company and
 * opened a French page on an English contract).
 *
 * The company is the ENTITY ON THE DOCUMENT, the one whose letterhead the
 * signer is looking at, never the workspace's name and never another entity of
 * the group. Only the record kinds a counterparty signs by link are known
 * here; anything else answers nothing and the caller keeps what it had.
 */
const about = (table, key, { number = "x.doc_number", language = "NULL", written = language, entity = "x.entity_id", theirs = "NULL" } = {}) =>
  `SELECT ${number} AS number, ce.entity_id, ${language} AS language, ${written} AS written, ${theirs} AS theirs,
          COALESCE(NULLIF(ce.trading_name, ''), ce.legal_name) AS company
     FROM ${table} x LEFT JOIN corporate_entity ce ON ce.entity_id = ${entity}
    WHERE x.${key} = $1`;
/** The client's or the supplier's own names, from the paper itself or from its file. */
const CLIENT = "(SELECT ARRAY[cm.name, cm.legal_name, cm.trading_name] FROM client_master cm WHERE cm.client_id = x.client_id)";
const FILE_CLIENT = "(SELECT ARRAY[cm.name, cm.legal_name, cm.trading_name] FROM dossier_visible d JOIN client_master cm ON cm.client_id = d.client_id WHERE d.dossier_id = x.dossier_id)";
const SUPPLIER = "(SELECT ARRAY[sm.name, sm.legal_name, sm.trading_name] FROM supplier_master sm WHERE sm.supplier_id = x.supplier_id)";
/** By the reference a signature is filed under: an invoice and an advance go by their paper's name. */
const ABOUT = new Map(Object.entries({
  quotation: about("quotation", "quotation_id", { language: "x.language", theirs: `COALESCE(${CLIENT}, (SELECT ARRAY[l.company_name] FROM lead l WHERE l.lead_id = x.lead_id))` }),
  employment_contract: about("hr_contract", "hr_contract_id", { language: "COALESCE(x.language, ce.default_language)", written: "x.language" }),
  delivery_note: about("delivery_note", "delivery_note_id", { theirs: FILE_CLIENT }),
  transit_order: about("transit_order", "transit_order_id", { number: "x.ot_number", theirs: FILE_CLIENT }),
  final_invoice: about("invoice", "invoice_id", { theirs: CLIENT }),
  deposit_invoice: about("deposit_invoice", "deposit_invoice_id", { theirs: CLIENT }),
  proforma_advance: about("advance", "advance_id", {
    entity: "(SELECT d.entity_id FROM dossier_visible d WHERE d.dossier_id = x.dossier_id)", theirs: CLIENT,
  }),
  purchase_order: about("purchase_order", "po_id", { theirs: SUPPLIER }),
}));
const NOTHING = Object.freeze({ number: null, company: null, entityId: null, language: null, written: null, theirs: null });
async function aboutDocument(client, entityRef) {
  const [kind, id] = String(entityRef || "").split(":");
  const sql = ABOUT.get(kind);
  if (!sql || !id) return { ...NOTHING };
  try {
    const { rows } = await client.query(sql, [id]);
    const r = rows[0] || {};
    return {
      number: r.number || null, company: r.company || null, entityId: r.entity_id || null, theirs: r.theirs || null,
      language: asLang(r.language),
      // The record's own, without the company's default standing in for it.
      written: asLang(r.written),
    };
  } catch {
    /* @silent:fallback the email still names the document by its type; a
       lookup that fails must not stop the code being sent. */
    return { ...NOTHING };
  }
}

/**
 * The language a request's emails and signing page must be in, when the company
 * allows its paper one language (LAN-02). Null when it allows both: each signer
 * is then asked in their own, as always.
 */
const fixedLanguage = (client, { doc_type: docType, entity_ref: entityRef }) =>
  paperLanguage.fixed(client, docType, () => writtenIn(client, docType, entityRef));

/** The language the record itself is written in, for the three kinds that have one. */
async function writtenIn(client, docType, entityRef) {
  if (docType !== "ACCOUNT_OPENING") return (await aboutDocument(client, entityRef)).written;
  const { rows } = await client.query("SELECT language FROM client_application WHERE client_application_id = $1", [String(entityRef).split(":")[1]]);
  return rows[0] ? rows[0].language : null;
}

/**
 * Who is asking, for every signing email: the company on the document, else the
 * workspace's own name (Settings, Appearance). The request's tenant meta often
 * carries no display name at all, which is how a signer once read
 * " has asked you to sign a document". Its colours paint the button.
 */
async function senderOf(client, entityRef, tenantName = "") {
  const doc = await aboutDocument(client, entityRef);
  const brand = await mailBrand(client);
  return {
    ...doc,
    company: doc.company || tenantName || (brand.name === PRODUCT.name ? "" : brand.name),
    brand,
  };
}

/** The subject the request to sign leaves under, for a window that shows it before. */
async function signingSubject(client, { docType, entityRef, language }) {
  const { number, brand } = await senderOf(client, entityRef);
  const lang = language === "fr" ? "fr" : "en";
  return subjectOf({ doc: labelOf({ doc_type: docType }, lang), docNumber: number, ask: "SIGN", lang, brand });
}

/** What the email window of the first link opens on (MAI-40). `ctx` is `sendContext(req)`. */
async function windowFor(client, { ctx, docType, entityRef, offers }) {
  const language = await require("./signature_request.language").languageFor(client, { docType, entityRef });
  return {
    subject: await signingSubject(client, { docType, entityRef, language }),
    ...(await require("../../mail/mail/email-window").opening(client, {
      ctx, offers, sendPoint: "signature.request", entityId: (await aboutDocument(client, entityRef)).entityId,
    })),
  };
}

/**
 * "Here is your code."
 *
 * States what the code AUTHORISES, in the first line: the document by its type
 * AND its number, and the company it signs for (E2E-25). A reader who was not
 * expecting it is told what to do (reply) rather than left to guess.
 */
function otpEmail({ party, request, code, tenantName, language, docNumber = null, company = null, brand = null, markChange = false, purpose = "sign", theirs = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const type = labelOf(request, lang);
  const doc = docNumber ? `${type} ${docNumber}` : type;
  const who = company || tenantName || "";
  // My Signature asks for the same code before a signature is changed: it signs
  // no document, so it says what it does instead.
  if (markChange) {
    return dressed({
      lang, code,
      subject: t({ fr: "Votre code pour modifier votre signature", en: "Your code to change your signature" }, lang),
      heading: t({ fr: "Votre code pour modifier votre signature", en: "Your code to change your signature" }, lang),
      preheader: t({ fr: `Il expire dans ${OTP.TTL_MINUTES} minutes.`, en: `It expires in ${OTP.TTL_MINUTES} minutes.` }, lang),
      lead: [
        greetingFor(party, request, lang, theirs),
        t({
          fr: `Ce code confirme que c'est bien vous qui modifiez votre signature ou votre tampon. Il expire dans ${OTP.TTL_MINUTES} minutes.`,
          en: `This code confirms that it is you changing your signature or name stamp. It expires in ${OTP.TTL_MINUTES} minutes.`,
        }, lang),
      ],
      notes: [t({
        fr: "Si vous n'avez rien demandé, ne saisissez pas ce code, changez votre mot de passe et prévenez votre administrateur.",
        en: "If you did not ask for this, do not enter the code. Change your password and tell your administrator.",
      }, lang)],
    }, { brand, company: who });
  }
  // Asked for to refuse (SIG-30). It says so, and says what to do to whoever did
  // not ask: somebody else opened the link and pressed Decline.
  if (purpose === "decline") {
    return dressed({
      lang, code,
      subject: subjectOf({ doc: type, docNumber, ask: "REFUSAL_CODE", lang, brand }),
      heading: t({ fr: "Votre code pour refuser", en: "Your code to refuse" }, lang),
      preheader: doc,
      lead: [
        greetingFor(party, request, lang, theirs),
        t(who
          ? { fr: `Ce code refuse « ${doc} » de ${who}. Il expire dans ${OTP.TTL_MINUTES} minutes.`, en: `This code refuses “${doc}” from ${who}. It expires in ${OTP.TTL_MINUTES} minutes.` }
          : { fr: `Ce code refuse « ${doc} ». Il expire dans ${OTP.TTL_MINUTES} minutes.`, en: `This code refuses “${doc}”. It expires in ${OTP.TTL_MINUTES} minutes.` }, lang),
      ],
      notes: [t({
        fr: "Si vous ne voulez pas refuser ce document, ne saisissez pas ce code et ne le donnez à personne : rien ne change. Répondez à cet e-mail pour nous le dire.",
        en: "If you do not want to refuse this document, do not enter this code or give it to anybody: nothing changes. Reply to this message to tell us.",
      }, lang)],
    }, { brand, company: who });
  }
  // And to send back the copy signed by hand (SIG-33).
  if (purpose === "copy") {
    return dressed({
      lang, code,
      subject: subjectOf({ doc: type, docNumber, ask: "COPY_CODE", lang, brand }),
      heading: t({ fr: "Votre code pour envoyer la copie signée", en: "Your code to send the signed copy" }, lang),
      preheader: doc,
      lead: [
        greetingFor(party, request, lang, theirs),
        t(who
          ? { fr: `Ce code permet d'envoyer à ${who} la copie signée de « ${doc} ». Il expire dans ${OTP.TTL_MINUTES} minutes.`, en: `This code sends ${who} the signed copy of “${doc}”. It expires in ${OTP.TTL_MINUTES} minutes.` }
          : { fr: `Ce code permet d'envoyer la copie signée de « ${doc} ». Il expire dans ${OTP.TTL_MINUTES} minutes.`, en: `This code sends the signed copy of “${doc}”. It expires in ${OTP.TTL_MINUTES} minutes.` }, lang),
      ],
      notes: [t({
        fr: "Si vous ne renvoyez pas de copie signée, ne saisissez pas ce code et ne le donnez à personne : rien ne change. Répondez à ce message pour nous prévenir.",
        en: "If you are not sending back a signed copy, do not enter this code or give it to anybody: nothing changes. Reply to this message to tell us.",
      }, lang)],
    }, { brand, company: who });
  }
  return dressed({
    lang,
    subject: subjectOf({ doc: type, docNumber, ask: "SIGNING_CODE", lang, brand }),
    heading: t({ fr: "Votre code de signature", en: "Your signing code" }, lang),
    preheader: doc,
    lead: [
      greetingFor(party, request, lang, theirs),
      who
        ? t({
          fr: `Ce code signe « ${doc} » pour ${who}. Il expire dans ${OTP.TTL_MINUTES} minutes.`,
          en: `This code signs “${doc}” for ${who}. It expires in ${OTP.TTL_MINUTES} minutes.`,
        }, lang)
        : t({
          fr: `Ce code signe « ${doc} ». Il expire dans ${OTP.TTL_MINUTES} minutes.`,
          en: `This code signs “${doc}”. It expires in ${OTP.TTL_MINUTES} minutes.`,
        }, lang),
    ],
    code,
    notes: [t({
      fr: "Si vous n'attendiez pas ce message, ne saisissez pas ce code et répondez à cet e-mail.",
      en: "If you were not expecting this, do not enter the code and reply to this message.",
    }, lang)],
  }, { brand, company: who });
}

/** Send, through the tenant's documents identity, into the send log. */
// `entityId`: the entity on the document, so the mail leaves from its sender
// and signs with its letterhead (E2E-26), not another entity of the group.
// `window`: what a sender chose in the email window (`ctx`, `choice`, `into`).
function send(client, { to, subject, html, text, entityRef, documentVaultId = null, sendPoint, env = "live", entityId = null, window = null }) {
  if (window) {
    return require("../../mail/mail/email-window").post(client, {
      ...window, sendPoint, entityId, email: { to, subject, html, text },
      through: { purpose: "DOCUMENTS", moduleKey: "MOD-64", entityRef, documentVaultId, env },
    }, { email: emailService });
  }
  return emailService.send(client, {
    to, subject, html, text,
    entityId,
    purpose: "DOCUMENTS",
    moduleKey: "MOD-64",
    entityRef,
    documentVaultId,
    sendPoint,
    env,
  });
}

/**
 * The nudge.
 *
 * It says the earlier link has stopped working, because it has: the reminder
 * mints a fresh token and the old one dies (see
 * `signature_request.service.remintSignToken` for why). A signer who still has
 * the first message and finds it dead deserves to have been told, and a reader
 * who was not expecting any of this needs the sender named.
 */
function reminderEmail({ party, request, url, tenantName, language, nudge, brand = null, docNumber = null, theirs = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const doc = labelOf(request, lang);
  const who = tenantName || "";
  return dressed({
    lang,
    subject: subjectOf({ doc, docNumber, ask: "SIGN_REMINDER", lang, brand }),
    heading: t({ fr: "Votre signature est attendue", en: "Your signature is still awaited" }, lang),
    preheader: [doc, who].filter(Boolean).join(", "),
    lead: [
      greetingFor(party, request, lang, theirs),
      t({ fr: `Nous attendons toujours votre signature sur « ${doc} ».`, en: `We are still waiting for your signature on “${doc}”.` }, lang),
      nudge >= 2 ? t({ fr: "C'est notre dernier rappel.", en: "This is our last reminder." }, lang) : "",
    ].filter(Boolean),
    facts: aboutFacts({ doc, docNumber, who, expires: request.expires_at }, lang),
    action: { href: url, label: t({ fr: "Ouvrir le document", en: "Open the Document" }, lang) },
    linkIntro: linkIntro(lang),
    notes: [
      t({
        fr: "Ce message contient un nouveau lien : celui que vous avez reçu précédemment ne fonctionne plus.",
        en: "This message contains a new link: the one you were sent earlier no longer works.",
      }, lang),
      personal(lang),
    ],
  }, { brand, company: who });
}

/**
 * "We cannot use the signed copy you sent" (SIG-27): what is wrong with it, in
 * the words of whoever looked, and a new link to send another.
 */
function copyRefusedEmail({ party, request, reason, url, tenantName, language, brand = null, docNumber = null, theirs = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const doc = labelOf(request, lang);
  const who = tenantName || "";
  return dressed({
    lang,
    subject: subjectOf({ doc, docNumber, ask: "SIGN_AGAIN", lang, brand }),
    heading: t({ fr: "Merci de renvoyer votre copie signée", en: "Please send your signed copy again" }, lang),
    preheader: [doc, who].filter(Boolean).join(", "),
    lead: [
      greetingFor(party, request, lang, theirs),
      t({ fr: `Nous avons bien reçu votre copie signée de « ${doc} », mais nous ne pouvons pas l'utiliser.`, en: `We received your signed copy of “${doc}”, but we cannot use it.` }, lang),
      t({ fr: `La raison : « ${reason} »`, en: `The reason: “${reason}”` }, lang),
    ],
    facts: aboutFacts({ doc, docNumber, who, expires: request.expires_at }, lang),
    action: { href: url, label: t({ fr: "Renvoyer la copie signée", en: "Send the Signed Copy" }, lang) },
    linkIntro: linkIntro(lang),
    notes: [
      t({
        fr: "Ce message contient un nouveau lien : celui que vous avez reçu précédemment ne fonctionne plus.",
        en: "This message contains a new link: the one you were sent earlier no longer works.",
      }, lang),
      personal(lang),
    ],
  }, { brand, company: who });
}

module.exports = { standardMessage, signingSubject, windowFor, signingLinkEmail, otpEmail, reminderEmail, copyRefusedEmail, send, aboutDocument, fixedLanguage, writtenIn, senderOf, ABOUT_KINDS: [...ABOUT.keys()] };
