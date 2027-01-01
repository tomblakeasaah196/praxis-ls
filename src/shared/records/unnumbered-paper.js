/**
 * What a paper is called until it has a number.
 *
 * All of these are numbered when they are approved (owner, 31/12/2026). Until
 * then a transit order and a delivery note go by their file: "Delivery note for
 * SLS-2027-0012, 2 containers", because one file has several of them, each for a
 * part of its containers. Goods in no container go by the client, and so does a
 * transit order, which is for the whole file, and an outbound order, numbered
 * when it is dispatched. A purchase order goes by its
 * supplier, and a purchase request by who asked and what for: "Purchase request
 * by A. Ngono, paper for the front office". A transfer goes by the two accounts
 * it moves money between: "Treasury transfer from Main Bank to Office Cash". The
 * alerts, the emails, Approvals,
 * the search, the chat and the audit log all read it here, so a paper has one
 * name everywhere. The screens say the same from the row they hold (paperTitle,
 * client/src/features/operations/paper-words.ts; orderTitle and requestTitle,
 * client/src/features/procurement; outboundTitle, client/src/features/wms;
 * transferTitle, client/src/features/finance).
 *
 * SQL, in the names those lookups share: `t` is the paper, `d` its file (through
 * `dossier_visible`: a file being typed names nothing), `c` its client, `s` its
 * supplier and `u` whoever asked for it. For a transfer, `s` and `g` are the
 * accounts it leaves and goes to.
 */
"use strict";

/** How many containers a note is for; null when its goods are in none. A line may stand for several without numbers yet. */
const containerCount = (note) => `(SELECT sum(b.qty)::int FROM delivery_note_container b WHERE b.delivery_note_id = ${note}.delivery_note_id)`;

/** "2 containers", "1 conteneur"; null for none. */
const containers = (note, [one, many]) =>
  `(SELECT sum(b.qty) || CASE WHEN sum(b.qty) = 1 THEN ' ${one}' ELSE ' ${many}' END FROM delivery_note_container b WHERE b.delivery_note_id = ${note}.delivery_note_id)`;

const CLIENT = "NULLIF(c.name, '')";
const RECEIVER = `COALESCE(${CLIENT}, NULLIF(t.consignee, ''))`;
const IN_WORDS = { en: ["container", "containers"], fr: ["conteneur", "conteneurs"] };

/** What they wrote it is for, on one line and short enough for a name. */
const PURPOSE = "regexp_replace(btrim(COALESCE(t.justification, '')), '\\s+', ' ', 'g')";
const SHORT = `NULLIF(CASE WHEN length(${PURPOSE}) > 60 THEN rtrim(left(${PURPOSE}, 59)) || '…' ELSE ${PURPOSE} END, '')`;

const TO = { en: "to", fr: "vers" };

/** What tells it apart: its file, then which part of it or whose it is; its supplier; who asked, then what for; its two accounts. */
const PARTS = {
  delivery_note: (lang) => `d.ref, COALESCE(${containers("t", IN_WORDS[lang])}, ${RECEIVER})`,
  transit_order: () => `d.ref, ${CLIENT}`,
  outbound: () => `d.ref, ${CLIENT}`,
  purchase_order: () => "COALESCE(NULLIF(s.name, ''), NULLIF(t.supplier_name, ''))",
  purchase_request: () => `NULLIF(u.full_name, ''), ${SHORT}`,
  treasury_transfer: (lang) => `s.label || ' ${TO[lang]} ' || g.label`,
};
const NOUN = {
  delivery_note: { en: "Delivery note", fr: "Bon de livraison" },
  transit_order: { en: "Transit order", fr: "Ordre de transit" },
  outbound: { en: "Outbound order", fr: "Ordre de sortie" },
  purchase_order: { en: "Purchase order", fr: "Bon de commande" },
  purchase_request: { en: "Purchase request", fr: "Demande d''achat" },
  treasury_transfer: { en: "Treasury transfer", fr: "Virement interne" },
};
const FOR = { en: "for", fr: "pour" };
const WORD = { purchase_request: { en: "by", fr: "par" }, treasury_transfer: { en: "from", fr: "de" } };
/** The word between what it is and what tells it apart. */
const wordOf = (kind, lang = "en") => (WORD[kind] || FOR)[lang];

/** "SLS-2027-0012, 2 containers": the file, then which part of it. */
const forWhat = (kind, lang = "en") => `NULLIF(concat_ws(', ', ${PARTS[kind](lang)}), '')`;

/** "Delivery note for SLS-2027-0012, 2 containers", or the noun alone when nothing about it can be said. */
const nameOf = (kind, lang = "en") => `COALESCE('${NOUN[kind][lang]} ${wordOf(kind, lang)} ' || ${forWhat(kind, lang)}, '${NOUN[kind][lang]}')`;

/** "for SLS-2027-0012, 2 containers": what follows its noun, where the noun is said apart. */
const after = (kind, lang = "en") => `'${wordOf(kind, lang)} ' || ${forWhat(kind, lang)}`;

module.exports = { containerCount, forWhat, nameOf, after, wordOf };
