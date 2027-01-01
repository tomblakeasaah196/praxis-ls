/**
 * The language somebody is asked to sign in: the one rule (owner, 31/12/2026).
 *
 * A transit order and a delivery note reached an English client in French.
 * Nobody had chosen a language, and every step (the link, the page, the code,
 * the reminder, the certificate) fell back to French on its own.
 *
 *   1. what the company allows for this paper (paper_language)
 *   2. the language the paper itself is written in: a quotation, a contract, an
 *      account opening. An official paper is in the one the company set for it.
 *   3. the contact's
 *   4. the client's
 *   5. English
 *
 * What the reader picks on the page comes before 2 to 5, and is not asked here.
 * What our own people type is left as they typed it.
 */
"use strict";

const { familyOf } = require("../../../services/documents/templates/families");
const { asLang } = require("../../mail/signature/language");

const DEFAULT = "en";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Where the language of the person a request names is held, by its `source_ref`. */
const HELD = new Map(Object.entries({
  client_contact: "SELECT language FROM client_contact WHERE contact_id = $1",
  client_master: "SELECT preferred_language AS language FROM client_master WHERE client_id = $1",
  supplier_contact: "SELECT language FROM supplier_contact WHERE contact_id = $1",
  supplier_master: "SELECT preferred_language AS language FROM supplier_master WHERE supplier_id = $1",
}));

const mail = () => require("./signature_request.mail");

/** One row, or null. A reference that is not an id is nobody's. */
async function rowOf(client, sql, id) {
  if (!sql || !UUID.test(String(id || ""))) return null;
  const { rows } = await client.query(sql, [id]);
  return rows[0] || null;
}

/** What the paper settles for whoever signs it: `fixed` is the company's limit, `own` the paper's language. */
async function ofPaper(client, { docType, entityRef }) {
  const fixed = await mail().fixedLanguage(client, { doc_type: docType, entity_ref: entityRef });
  if (fixed) return { fixed, own: null };
  if (familyOf(docType) === "OFFICIAL") {
    return { fixed: null, own: asLang(await require("../../documents/template/template.service").documentLanguage(client, docType, null)) };
  }
  const own = docType === "ACCOUNT_OPENING"
    ? await mail().writtenIn(client, docType, entityRef)
    : (await mail().aboutDocument(client, entityRef)).language;
  return { fixed: null, own: asLang(own) };
}

/** The language held for this person, else for the client the paper is about. */
async function ofParty(client, { docType, entityRef, party }) {
  const said = asLang(party && party.language);
  if (said) return said;
  const [kind, id] = String((party && party.source_ref) || "").split(":");
  const held = await rowOf(client, HELD.get(kind), id);
  if (held && asLang(held.language)) return asLang(held.language);
  const { COUNTERPARTY_SQL } = require("./signature_request.candidates");
  const theirs = await rowOf(client, COUNTERPARTY_SQL.get(docType), String(entityRef || "").split(":")[1]);
  return theirs ? asLang(theirs.party_language) : null;
}

/**
 * @param {{ docType: string, entityRef: string, party?: { language?: string|null, source_ref?: string|null }|null }} asked
 *   `party` is a row of signature_party, or a person about to be one. Left out, the client's language answers.
 * @returns {Promise<{ language: "en"|"fr", fixed: "en"|"fr"|null }>} `fixed` when the company allows this paper one language only.
 */
async function settle(client, asked) {
  const { fixed, own } = await ofPaper(client, asked);
  return { fixed, language: fixed || own || (await ofParty(client, asked)) || DEFAULT };
}

const languageFor = async (client, asked) => (await settle(client, asked)).language;

module.exports = { languageFor, settle, ofPaper, DEFAULT };
