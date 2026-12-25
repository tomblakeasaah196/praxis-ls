/**
 * What a certified copy says, in English and in French: on paper and on the
 * public page. One place, because the two must never tell a reader different
 * things about the same email.
 *
 * Every sentence states what was checked and what was found, and says so when
 * something could not be checked. The reader may be the other side in a
 * dispute: a claim we cannot back is worth less than none.
 */
"use strict";

const { stampedAt } = require("../../../services/signatures/seal-view");

const langOf = (v) => (String(v || "").toLowerCase().startsWith("en") ? "en" : "fr");
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_m, key) => (values[key] ?? ""));

/** [state, English, French]. State: ok (good news), warn (read this), info (neutral). */
const SEAL = {
  UNCHANGED_IN: ["ok",
    "Unchanged since it was received. Our system sealed it on {at}, and it still matches its seal.",
    "Inchangé depuis sa réception. Notre système l’a scellé le {at}, et il correspond toujours à son sceau."],
  UNCHANGED_OUT: ["ok",
    "Unchanged since it was sent. Our system sealed it on {at}, and it still matches its seal.",
    "Inchangé depuis son envoi. Notre système l’a scellé le {at}, et il correspond toujours à son sceau."],
  PARTIAL: ["info",
    "Our system sealed only the date of this email, on {at}, so our records cannot confirm its text.",
    "Notre système n’a scellé que la date de cet e-mail, le {at}\u00a0: nos registres ne peuvent donc pas confirmer son texte."],
  MISMATCH: ["warn",
    "The seal made on {at} does not match what is stored today, so our system cannot confirm this email.",
    "Le sceau posé le {at} ne correspond pas à ce qui est enregistré aujourd’hui\u00a0: notre système ne peut donc pas confirmer cet e-mail."],
  NONE: ["info",
    "Our system did not seal this email when it was stored, so our records cannot confirm it has not changed.",
    "Notre système n’a pas scellé cet e-mail à son enregistrement\u00a0: nos registres ne peuvent donc pas confirmer qu’il n’a pas changé."],
};

const SENDER = {
  SENDER: ["ok",
    "Signed by the sender’s own mail service, {domain}. The signature is good: this text left {domain} exactly as it reads here.",
    "Signé par le service de messagerie de l’expéditeur, {domain}. La signature est valide\u00a0: ce texte a quitté {domain} tel qu’il se lit ici."],
  SERVICE: ["ok",
    "Signed by {domain}, the service that carried it for the sender. The signature is good: the text has not changed since.",
    "Signé par {domain}, le service qui l’a acheminé pour l’expéditeur. La signature est valide\u00a0: le texte n’a pas changé depuis."],
  UNMATCHED: ["warn",
    "The original on the mail server carries a good signature from {domain}, but its words could not be matched with the text above.",
    "L’original conservé par le serveur de messagerie porte une signature valide de {domain}, mais son texte n’a pas pu être rapproché de celui ci-dessus."],
  ARRIVAL: ["ok",
    "Signed by {domain}. The key is no longer published, but {service} checked the signature when the email arrived and found it good.",
    "Signé par {domain}. La clé n’est plus publiée, mais {service} a vérifié la signature à l’arrivée de l’e-mail et l’a trouvée valide."],
  KEY_GONE: ["info",
    "Signed by {domain}, but the key that checks the signature is no longer published, so it can no longer be checked.",
    "Signé par {domain}, mais la clé qui permet de vérifier la signature n’est plus publiée\u00a0: elle ne peut plus être vérifiée."],
  UNREACHABLE: ["info",
    "Signed by {domain}, but the key could not be read when this copy was made, so the signature was not checked.",
    "Signé par {domain}, mais la clé n’a pas pu être lue au moment de cette copie\u00a0: la signature n’a pas été vérifiée."],
  BROKEN: ["warn",
    "Carries a signature from {domain} that does not match it. This happens when a mailing list or a forwarding service changes an email, and also when somebody alters one.",
    "Porte une signature de {domain} qui ne lui correspond pas. Cela arrive quand une liste de diffusion ou un service de transfert modifie un e-mail, et aussi quand quelqu’un l’altère."],
  NONE: ["info",
    "The sender’s mail service did not sign this email, so there is no proof from the sender’s side.",
    "Le service de messagerie de l’expéditeur n’a pas signé cet e-mail\u00a0: il n’y a donc aucune preuve du côté de l’expéditeur."],
  UNAVAILABLE: ["info",
    "The mail server no longer gives the original, so the sender’s signature could not be checked.",
    "Le serveur de messagerie ne fournit plus l’original\u00a0: la signature de l’expéditeur n’a donc pas pu être vérifiée."],
};

const ANSWERED = ["ok",
  "{who} answered it on {at}, so it reached them.",
  "{who} y a répondu le {at}\u00a0: il est donc bien arrivé."];
const UNANSWERED = ["info",
  "Sent from our mailbox. This conversation holds no answer to it.",
  "Envoyé depuis notre boîte aux lettres. Cette conversation ne contient aucune réponse à cet e-mail."];
const WARNED = ["warn",
  "When it arrived, our system warned that it may not come from the person it names.",
  "À son arrivée, notre système a averti qu’il ne vient peut-être pas de la personne qu’il nomme."];

const said = ([state, en, fr], lang, values = {}) => ({ state, text: fill(lang === "en" ? en : fr, values) });

/**
 * What was checked about one email, as sentences.
 * @param {object} e   one entry of `facts.emails`
 */
function checks(e, lang, timeZone) {
  const at = (v) => stampedAt(v, timeZone, lang);
  const seal = e.seal.state === "UNCHANGED" ? SEAL[e.direction === "OUT" ? "UNCHANGED_OUT" : "UNCHANGED_IN"] : SEAL[e.seal.state] || SEAL.NONE;
  const out = [said(seal, lang, { at: at(e.seal.at) })];
  if (e.direction === "OUT") {
    out.push(e.answered ? said(ANSWERED, lang, { who: e.answered.who, at: at(e.answered.at) }) : said(UNANSWERED, lang));
    return out;
  }
  const s = e.sender || { state: "UNAVAILABLE" };
  const good = s.state === "SENDER" || s.state === "SERVICE" || s.state === "ARRIVAL";
  out.push(said(good && s.matches === false ? SENDER.UNMATCHED : SENDER[s.state] || SENDER.UNAVAILABLE, lang, s));
  if (e.warned) out.push(said(WARNED, lang));
  return out;
}

/** [2, 3, 4, 7] as "2 to 4, 7". */
function places(list, lang) {
  const runs = [];
  for (const n of list) {
    const last = runs[runs.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : lang === "en" ? `${a} to ${b}` : `${a} à ${b}`)).join(", ");
}

/** What the copy holds of the conversation, and what it leaves out. */
function extent(facts, lang) {
  const { total } = facts;
  const inside = facts.emails.map((e) => e.place);
  const left = Array.from({ length: total }, (_x, i) => i + 1).filter((n) => !inside.includes(n));
  const fr = lang !== "en";
  if (!left.length) {
    if (total === 1) return fr ? "Cette copie contient l’unique e-mail de la conversation." : "This copy holds the only email of the conversation.";
    return fr ? `Cette copie contient les ${total} e-mails de la conversation.` : `This copy holds all ${total} emails of the conversation.`;
  }
  const kept = inside.length;
  const numbers = places(left, lang);
  if (fr) {
    return `Cette copie contient ${kept} des ${total} e-mails de la conversation. `
      + (left.length === 1 ? `Il manque le numéro ${numbers}.` : `Il manque les numéros ${numbers}.`);
  }
  return `This copy holds ${kept} of the ${total} emails of the conversation. `
    + (left.length === 1 ? `Number ${numbers} is left out.` : `Numbers ${numbers} are left out.`);
}

/** "Acme SARL <info@acme.cm>", or the address alone. */
const person = (name, address) => {
  const n = String(name || "").trim();
  return n && n.toLowerCase() !== String(address || "").toLowerCase() ? `${n} <${address}>` : String(address || "");
};

/* ── The public page ──────────────────────────────────────────────────────── */

const PAGE = {
  title: ["Certified copy of emails", "Copie certifiée d’e-mails"],
  issuedTitle: ["This code is genuine", "Ce code est authentique"],
  issuedBody: [
    "{company} issued a certified copy of emails with this code on {at}. To know whether the copy you hold is that one, check the file below.",
    "{company} a émis une copie certifiée d’e-mails portant ce code le {at}. Pour savoir si la copie que vous avez est bien celle-là, vérifiez le fichier ci-dessous."],
  withdrawnTitle: ["This copy was withdrawn", "Cette copie a été retirée"],
  withdrawnBody: [
    "{company} issued it on {at}, then withdrew it on {gone}. It should no longer be relied on.",
    "{company} l’a émise le {at}, puis l’a retirée le {gone}. Il ne faut plus s’y fier."],
  issuedBy: ["Issued by", "Émise par"],
  issuedOn: ["Issued on", "Émise le"],
  mailbox: ["Taken from the mailbox", "Extraite de la boîte aux lettres"],
  pages: ["Pages", "Pages"],
  code: ["Code", "Code"],
  issuer: ["The Company That Issued It", "L’entreprise qui l’a émise"],
  holds: ["What the Copy Holds", "Ce que contient la copie"],
  from: ["From", "De"],
  to: ["To", "À"],
  cc: ["Cc", "Cc"],
  sent: ["Sent", "Envoyé le"],
  received: ["Received", "Reçu le"],
  subject: ["Subject", "Objet"],
  noSubject: ["(no subject)", "(sans objet)"],
  attachments: ["Attachments", "Pièces jointes"],
  checked: ["Checked when the copy was issued", "Vérifié à l’émission de la copie"],
  textKept: [
    "The text of the emails is not shown on this page, because it belongs to the people who wrote it. It is in the copy.",
    "Le texte des e-mails n’est pas affiché sur cette page, car il appartient à ceux qui les ont écrits. Il se trouve dans la copie."],
  fileTitle: ["Check the File", "Vérifier le fichier"],
  fileBody: [
    "Add the PDF you received. It is compared with the copy issued, then thrown away: it is never kept.",
    "Ajoutez le PDF que vous avez reçu. Il est comparé à la copie émise, puis effacé\u00a0: il n’est jamais conservé."],
  filePick: ["Drop the PDF here, or choose it", "Déposez le PDF ici, ou choisissez-le"],
  fileAgain: ["Check another file", "Vérifier un autre fichier"],
  fileChecking: ["Comparing the file with the copy issued…", "Comparaison du fichier avec la copie émise…"],
  fileSending: ["Sending the file…", "Envoi du fichier…"],
  fileNotPdf: ["Choose a PDF file.", "Choisissez un fichier PDF."],
  fileTooBig: ["This file is larger than 25 MB, so it is not a copy issued here.", "Ce fichier dépasse 25\u00a0Mo\u00a0: ce n’est donc pas une copie émise ici."],
  fileOne: ["Check one file at a time.", "Vérifiez un fichier à la fois."],
  fileBusy: ["Too many checks in a short time. Wait a few minutes, then try again.", "Trop de vérifications en peu de temps. Attendez quelques minutes, puis réessayez."],
  fileFailed: ["The file could not be checked. Try again in a few minutes.", "Le fichier n’a pas pu être vérifié. Réessayez dans quelques minutes."],
  paper: [
    "Holding a paper copy? Compare it with the list below. To check its full text, ask {company} for the PDF file and add it here.",
    "Vous avez une copie papier\u00a0? Comparez-la avec la liste ci-dessous. Pour vérifier le texte complet, demandez le fichier PDF à {company} et ajoutez-le ici."],
};

/** "Email 2, number 5 of 9 in the conversation": its number on the copy, then its place in the mailbox. */
const placeOf = (e, total, lang) => (lang === "en"
  ? `Email ${e.n}, number ${e.place} of ${total} in the conversation`
  : `E-mail ${e.n}, numéro ${e.place} sur ${total} dans la conversation`);

/** Every word of the public page in one language, so two websites need none of their own. */
function pageWords(lang, values) {
  return Object.fromEntries(Object.entries(PAGE).map(([key, pair]) => [key, fill(pair[lang === "en" ? 0 : 1], values)]));
}

/** What the comparison of a file found: [state, title EN, title FR, text EN, text FR]. */
const ANSWERS = {
  EXACT: ["ok", "This is the exact file that was issued", "C’est exactement le fichier qui a été émis",
    "Nothing in it has changed since {company} issued it on {at}.",
    "Rien n’y a changé depuis que {company} l’a émis le {at}."],
  SAME_WORDS: ["ok", "The text is the same", "Le texte est le même",
    "This is not the original file: it was saved or printed again. Its text is the one issued, and its pages look the same. For full certainty, ask {company} for the original file.",
    "Ce n’est pas le fichier d’origine\u00a0: il a été enregistré ou imprimé à nouveau. Son texte est celui qui a été émis, et ses pages ont le même aspect. Pour une certitude complète, demandez le fichier d’origine à {company}."],
  SAME_WORDS_ONLY: ["warn", "The text is the same, but not the file", "Le texte est le même, mais pas le fichier",
    "The text is the one issued, but the look of the pages could not be compared, so something could have been drawn over it. Ask {company} for the original file.",
    "Le texte est celui qui a été émis, mais l’aspect des pages n’a pas pu être comparé\u00a0: quelque chose a pu être dessiné par-dessus. Demandez le fichier d’origine à {company}."],
  SAME_LOOK: ["warn", "The pages look the same", "Les pages ont le même aspect",
    "This is not the original file: it was saved again, and its text can no longer be read by a machine. Its pages were compared as pictures and look like the ones issued. For full certainty, ask {company} for the original file.",
    "Ce n’est pas le fichier d’origine\u00a0: il a été enregistré à nouveau, et son texte n’est plus lisible par une machine. Ses pages ont été comparées en images et ressemblent à celles qui ont été émises. Pour une certitude complète, demandez le fichier d’origine à {company}."],
  LOOKS_CHANGED: ["bad", "The pages were altered", "Les pages ont été modifiées",
    "The text matches, but something was added, covered or removed on {pages}. Do not rely on this file: ask {company} for the original.",
    "Le texte correspond, mais quelque chose a été ajouté, recouvert ou retiré {pages}. Ne vous fiez pas à ce fichier\u00a0: demandez l’original à {company}."],
  CHANGED: ["bad", "This file was changed", "Ce fichier a été modifié",
    "{what} Do not rely on this file: ask {company} for the original.",
    "{what} Ne vous fiez pas à ce fichier\u00a0: demandez l’original à {company}."],
  INCOMPLETE: ["warn", "Part of the copy is missing", "Il manque une partie de la copie",
    "{what} The pages that remain are the ones issued. Ask {company} for the whole file.",
    "{what} Les pages restantes sont celles qui ont été émises. Demandez le fichier complet à {company}."],
  OTHER: ["bad", "This is another document", "C’est un autre document",
    "It is not the copy issued with the code {code}.",
    "Ce n’est pas la copie émise avec le code {code}."],
  NO_TEXT: ["warn", "This file holds only pictures", "Ce fichier ne contient que des images",
    "A scan or a photo of the copy cannot be checked here. Ask {company} for the PDF file it issued.",
    "Un scan ou une photo de la copie ne peut pas être vérifié ici. Demandez à {company} le fichier PDF qu’elle a émis."],
  LOCKED: ["warn", "This file is locked with a password", "Ce fichier est protégé par un mot de passe",
    "It cannot be read. The copy issued has no password: ask {company} for the original file.",
    "Il ne peut pas être lu. La copie émise n’a pas de mot de passe\u00a0: demandez le fichier d’origine à {company}."],
  UNREADABLE: ["warn", "This file cannot be read", "Ce fichier ne peut pas être lu",
    "It is not a PDF, or it is damaged. Add the PDF file you received.",
    "Ce n’est pas un PDF, ou il est endommagé. Ajoutez le fichier PDF que vous avez reçu."],
};

const plural = (list, one, many) => (list.length === 1 ? one : many);

/** The parts that differ, by their number on the copy and never by what they say. */
function parts({ changed = [], missing = [], around = false }, lang) {
  const out = [];
  const [c, m] = [places(changed, lang), places(missing, lang)];
  if (lang === "en") {
    if (changed.length) out.push(plural(changed, `The text of email ${c} is not the one issued.`, `The text of emails ${c} is not the one issued.`));
    if (missing.length) out.push(plural(missing, `Email ${m} is missing.`, `Emails ${m} are missing.`));
    if (around) out.push("The text around the emails is not the one issued.");
  } else {
    if (changed.length) out.push(plural(changed, `Le texte de l’e-mail ${c} n’est pas celui qui a été émis.`, `Le texte des e-mails ${c} n’est pas celui qui a été émis.`));
    if (missing.length) out.push(plural(missing, `Il manque l’e-mail ${m}.`, `Il manque les e-mails ${m}.`));
    if (around) out.push("Le texte qui entoure les e-mails n’est pas celui qui a été émis.");
  }
  return out.join(" ");
}

function missingPages(list, lang) {
  const text = places(list, lang);
  if (lang === "en") return plural(list, `Page ${text} is missing.`, `Pages ${text} are missing.`);
  return plural(list, `Il manque la page ${text}.`, `Il manque les pages ${text}.`);
}

function onPages(list, lang) {
  const text = places(list, lang);
  if (lang === "en") return plural(list, `page ${text}`, `pages ${text}`);
  return plural(list, `à la page ${text}`, `aux pages ${text}`);
}

/**
 * The answer about one file, as a person reads it.
 * @param {{ verdict: string }} found  what file-check.js returned
 * @param {{ company: string, at: string, code: string }} about
 */
function answer(found, about, lang) {
  const [state, titleEn, titleFr, en, fr] = ANSWERS[found.verdict];
  const what = found.verdict === "INCOMPLETE" ? missingPages(found.missing, lang) : parts(found, lang);
  const pages = onPages(found.pages || [], lang);
  return { state, title: lang === "en" ? titleEn : titleFr, text: fill(lang === "en" ? en : fr, { ...about, what, pages }) };
}

module.exports = { langOf, checks, extent, places, person, placeOf, pageWords, answer };
