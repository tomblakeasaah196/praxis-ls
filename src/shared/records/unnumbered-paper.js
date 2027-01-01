/**
 * What a transit order and a delivery note are called until they have a number.
 *
 * Both are numbered when they are approved (owner, 31/12/2026). Until then they
 * go by their file: "Delivery note for SLS-2027-0012, 2 containers", because one
 * file has several of them, each for a part of its containers. Goods in no
 * container go by the client, and so does a transit order, which is for the whole
 * file. The alerts, the emails, Approvals, the search and the audit log all read
 * it here, so a paper has one name everywhere. The screens say the same from the
 * row they hold (paperTitle, client/src/features/operations/paper-words.ts).
 *
 * SQL, in the names those lookups share: `t` is the paper, `d` its file (through
 * `dossier_visible`: a file being typed names nothing) and `c` its client.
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

/** After its file: how many containers, or whose it is. */
const PARTY = {
  delivery_note: (lang) => `COALESCE(${containers("t", IN_WORDS[lang])}, ${RECEIVER})`,
  transit_order: () => CLIENT,
};
const NOUN = {
  delivery_note: { en: "Delivery note", fr: "Bon de livraison" },
  transit_order: { en: "Transit order", fr: "Ordre de transit" },
};
const FOR = { en: "for", fr: "pour" };

/** "SLS-2027-0012, 2 containers": the file, then which part of it. */
const forWhat = (kind, lang = "en") => `NULLIF(concat_ws(', ', d.ref, ${PARTY[kind](lang)}), '')`;

/** "Delivery note for SLS-2027-0012, 2 containers", or the noun alone when nothing about it can be said. */
const nameOf = (kind, lang = "en") => `COALESCE('${NOUN[kind][lang]} ${FOR[lang]} ' || ${forWhat(kind, lang)}, '${NOUN[kind][lang]}')`;

module.exports = { containerCount, forWhat, nameOf };
