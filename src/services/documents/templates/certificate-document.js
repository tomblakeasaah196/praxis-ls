/**
 * SIGNATURE_CERTIFICATE, on the approved design (priced-document.js;
 * doc/SIGNATURE_ENGINEERING_GUIDE.md §6.7): the evidence about a document that
 * was signed. Seven sections, in an order that is fixed, because a dispute asks
 * for each of them. The evidence of a paper two people signed holds on one page:
 * what says more about a fact stands under it, not in a box of its own.
 *
 *   whole hashes       a reader is meant to work them out again, so they print
 *                      whole; everywhere else a hash is cut short and says so
 *   words, not codes   the other party and their lawyer read this, and nobody
 *                      ever explained "AES_OTP" to them
 *   no code of its own it is the evidence ABOUT a signed document, and a symbol
 *                      leading back to it would be a circle. Section 6 gives the
 *                      signed document's own code
 */
"use strict";

const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");
const { TYPE_WORDS } = require("./document-facts");
const { dayFirst } = require("../../../shared/date/day-first");
const { METHOD_WORDS } = require("../../signatures/method-words");

const { L, has } = s;

const KIND = { ISSUER: L("Émetteur", "Issuer"), COUNTERPARTY: L("Autre partie", "Other Party"), WITNESS: L("Témoin", "Witness") };
const STATUS = {
  PENDING: L("En attente", "Waiting"), SENT: L("Envoyé", "Sent"), VIEWED: L("Consulté", "Viewed"),
  SIGNED: L("Signé", "Signed"), DECLINED: L("Refusé", "Declined"), EXPIRED: L("Expiré", "Expired"),
};
const SIDE = { INTERNAL: L("L'émetteur", "The issuer"), EXTERNAL: L("L'autre partie", "The other party") };
const MARK = {
  STAMP: L("Cachet numérique", "Digital stamp"), DRAWN: L("Signature dessinée", "Drawn signature"),
  PRINT_SIGN: L("Imprimé et signé à la main", "Printed and signed by hand"),
};
const EVENT = {
  requested: L("Signature demandée", "Signature requested"), dispatched: L("Envoyé au signataire", "Sent to the signer"),
  viewed: L("Ouvert par le signataire", "Opened by the signer"), signed: L("Signé", "Signed"), declined: L("Refusé", "Declined"),
  completed: L("Toutes les signatures recueillies", "Every signature collected"), certificate_issued: L("Certificat émis", "Certificate issued"),
  reminded: L("Rappel envoyé", "Reminder sent"), expired: L("Demande expirée", "Request expired"), voided: L("Demande annulée", "Request cancelled"),
  amended: L("Document modifié après une signature", "Document changed after a signature"), stale_detected: L("Modification détectée", "Change detected"),
  printed: L("Exemplaire imprimé pour signature", "Copy printed to be signed"), scanned_returned: L("Exemplaire signé reçu", "Signed copy received"),
  reconcile_review: L("Exemplaire signé à vérifier", "Signed copy to be checked"), reconciled: L("Signature à la main confirmée", "Signature by hand confirmed"),
  copy_refused: L("Exemplaire signé refusé", "Signed copy refused"),
  revoked: L("Signature révoquée", "Signature revoked"), disowned: L("Signature contestée par son auteur", "Signature disowned by its signer"),
  "window.opened": L("Séance de signature ouverte", "Signing session opened"), "window.signed": L("Signé pendant la séance", "Signed in the session"),
  "window.closed": L("Séance de signature fermée", "Signing session closed"),
};
/** A code we have no words for reads as a sentence, never in capitals; words are left as they are. */
const spoken = (code) => { const t = String(code || "").replace(/[._]+/g, " ").toLowerCase().trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

/** A moment, in the company's own time: `[the day and hour, its zone and the same moment in UTC]`. */
function moment(stamp) {
  const { local = "", utc = "" } = stamp || {};
  const [, day, hour, zone] = /^(\S+) (\S+) (.+)$/.exec(local) || [];
  const [, utcDay, utcHour] = /^(\S+) (\S+) UTC$/.exec(utc) || [];
  if (!day || !utcDay) return [local || utc || null, null];
  return [`${day} ${hour}`, `${zone} · ${dayFirst(utcDay) === day ? "" : `${dayFirst(utcDay)} `}${utcHour} UTC`];
}
const at = (label, stamp) => { const [when, zone] = moment(stamp); return [label, when, { sub: zone }]; };
const under = (...lines) => lines.filter(has).join("\n") || null;
const hash = (label, value, span = 4) => [label, value, { mono: true, span }];

/** Who issued it: the company the certificate names, else (an example) the one whose letterhead it prints on. */
const issuedBy = (issuer, entity) => issuer || (entity && has(entity.legal_name) ? entity : null);

const build = p.paper(L("Certificat de signature", "Certificate of Completion"), (d, cfg, entity) => {
  const say = (words, code) => (words[code] ? p.pick(words[code], cfg) : has(code) ? spoken(code) : null);
  const { document: doc = {}, chain = {}, verification: check } = d;
  const issuer = issuedBy(d.issuer, entity);
  const several = (label, list, cells) => (list || []).map((one, i) => s.facts(cells(one), { label: i ? null : label }));
  const once = p.pick(L(
    "Ce certificat est produit une seule fois, puis archivé : un nouvel exemplaire serait un fichier différent.",
    "This certificate is produced once, then archived: another copy would be a different file.",
  ), cfg);
  return [
    s.facts([
      [L("Type", "Type"), say(TYPE_WORDS, doc.doc_type)],
      [L("Référence", "Reference"), doc.reference, { mono: true }],
      at(L("Terminé le", "Completed"), d.completed_at),
      [L("Signatures", "Signatures"), has(chain.of) ? `${chain.signed} / ${chain.of}` : null],
      [L("Référence interne", "Internal Reference"), doc.entity_ref, { mono: true, span: 3 }],
      [L("Version du format", "Format Version"), doc.payload_version],
      hash(L("Empreinte du contenu", "Content Hash"), doc.content_hash),
      hash(L("Empreinte du fichier", "File Hash"), doc.artifact_hash),
    ], { label: L("1. Le document", "1. The Document") }),
    doc.as_signed ? s.facts((doc.as_signed.fields || []).map((f) => [f.label, f.value, { span: String(f.value || "").length > 26 ? 2 : 1 }]),
      { label: L("1b. Le document tel que signé", "1b. The Document as Signed") }) : null,

    ...several(L("2. Les parties", "2. The Parties"), d.parties, (one) => [
      [say(KIND, one.party_kind) || L("Partie", "Party"), one.full_name, { sub: under(one.party_role, one.email, one.source_words) }],
      at(L("Envoyé", "Sent"), one.sent_at),
      at(L("Consulté", "Viewed"), one.viewed_at),
      [L("Statut", "Status"), say(STATUS, one.status), { sub: under(...moment(one.settled_at)) }],
      [L("Adresse saisie par", "Address Entered By"), one.override_by],
      [L("Motif de la saisie", "Reason for Entering It"), one.override_reason, { span: 3 }],
      [L("Motif du refus", "Reason for Declining"), one.decline_reason, { span: 4 }],
    ]),

    ...several(L("3. Les actes de signature", "3. The Signing Acts"), d.acts, (one) => [
      [L("Signataire", "Signer"), one.signer_name, { sub: one.signer_role }],
      [L("Pour", "On Behalf Of"), say(SIDE, one.party)],
      at(L("Signé", "Signed"), one.signed_at),
      [L("Preuve recueillie", "Evidence Collected"), say(METHOD_WORDS, one.assurance_level), { sub: one.identity_words }],
      [L("Méthode choisie", "Method Chosen"), say(MARK, one.preset_code)],
      [L("Motif", "Reason"), /^[A-Z][A-Z_]+$/.test(one.sign_reason || "") ? spoken(one.sign_reason) : one.sign_reason],
      [one.ip_masked ? L("Réseau (masqué)", "Network (Masked)") : L("Adresse IP", "IP Address"), one.ip, { mono: true }],
      [L("Appareil", "Device"), one.device],
      hash(L("Empreinte signée", "Hash Signed"), one.content_hash, 3),
      [L("Code de vérification", "Verification Code"), one.verify_code, { mono: true }],
    ]),

    ...((d.challenges || []).length
      ? several(L("4. Preuve d'identité (codes envoyés par e-mail)", "4. Identity Proof (Emailed Codes)"), d.challenges, (one) => [
        [L("Envoyé à", "Sent To"), one.sent_to, { sub: one.party_name }],
        at(L("Envoyé", "Sent"), one.sent_at),
        at(L("Vérifié", "Verified"), one.verified_at),
        [L("Tentatives", "Attempts"), one.attempts, { sub: has(one.resends) ? p.pick(L(`Renvois\u00a0: ${one.resends}`, `Sent again: ${one.resends}`), cfg) : null }],
        hash(L("Lié à l'empreinte", "Bound to Hash"), one.bound_to_content_hash),
      ])
      : [s.text(L("4. Preuve d'identité (codes envoyés par e-mail)", "4. Identity Proof (Emailed Codes)"), [
        { text: p.pick(L("Aucun code n'a été requis pour ce document.", "No emailed code was required for this document."), cfg) },
      ])]),

    s.table([
      { key: "at", label: L("Horodatage", "Timestamp"), weight: 4 },
      { key: "event", label: L("Événement", "Event"), weight: 3 },
      { key: "by", label: L("Par", "By"), weight: 2 },
      { key: "ref", label: L("Corrélation", "Correlation"), weight: 2.5, muted: true },
    ], (d.timeline || []).map((e) => ({
      at: moment(e.at).filter(has).join(" "),
      event: say(EVENT, String(e.action || "").replace(/^document_signature\./, "")), by: e.actor, ref: e.request_id,
    })), { label: L("5. Journal des événements", "5. Event Timeline"), empty: L("Aucun événement", "No events") }),

    check ? s.facts([
      [L("Page de vérification", "Verification Page"), check.url, { mono: true, span: 3 }],
      [L("Code", "Code"), check.code, { mono: true }],
    ], { label: L("6. Vérification indépendante", "6. Independent Verification"), note: check.instructions }) : null,

    issuer ? s.facts([
      [L("Raison sociale", "Legal Name"), issuer.legal_name, { span: 2, sub: issuer.address }],
      ["RCCM", issuer.rccm, { mono: true }],
      ["NIU", issuer.niu, { mono: true }],
    ], { label: L("7. Émetteur", "7. Issuer"), note: once }) : s.text(null, [{ text: once }]),
  ];
}, {
  number: (d) => String(d.request_id || "").slice(0, 8).toUpperCase(),
  provenance: (d, cfg) => { const t = d.generated_at || {}; return p.pick(L(`Établi le ${t.local || t.utc || ""}`, `Issued ${t.local || t.utc || ""}`), cfg).trim(); },
});

/* ── what the Studio shows ─────────────────────────────────────────────────── */

const CONTENT = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const time = (utc, local) => ({ utc: `2026-03-${utc} UTC`, local });
const sampleData = {
  request_id: "3f9c1a20-0000-0000-0000-000000000000",
  completed_at: time("11 09:14:02", "11/03/2026 10:14:02 GMT+1"), generated_at: time("11 09:14:05", "11/03/2026 10:14:05 GMT+1"),
  chain: { signed: 1, of: 1 },
  document: {
    doc_type: "QUOTATION", reference: "DEV-2026-0001", entity_ref: "quotation:3f9c1a20", payload_version: 1, content_hash: CONTENT,
    artifact_hash: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  },
  parties: [{ party_kind: "COUNTERPARTY", full_name: samples.PERSON, party_role: samples.CLIENT.name, email: "nom@example.com", status: "SIGNED", sent_at: time("10 08:00:00", "10/03/2026 09:00:00 GMT+1"), settled_at: time("11 09:14:02", "11/03/2026 10:14:02 GMT+1") }],
  acts: [{ signer_name: samples.PERSON, signer_role: samples.CLIENT.name, party: "EXTERNAL", preset_code: "STAMP", assurance_level: "AES_OTP", signed_at: time("11 09:14:02", "11/03/2026 10:14:02 GMT+1"), ip: "192.0.***.***", ip_masked: true, content_hash: CONTENT, verify_code: "A4B7-K92M-XQ1P" }],
  challenges: [{ party_name: samples.PERSON, sent_to: "nom@example.com", sent_at: time("11 09:10:00", "11/03/2026 10:10:00 GMT+1"), verified_at: time("11 09:11:30", "11/03/2026 10:11:30 GMT+1"), attempts: 1, resends: 0, bound_to_content_hash: CONTENT }],
  timeline: [
    { action: "document_signature.requested", at: time("10 08:00:00", "10/03/2026 09:00:00 GMT+1"), actor: samples.COLLEAGUE, request_id: "req-0001" },
    { action: "document_signature.signed", at: time("11 09:14:02", "11/03/2026 10:14:02 GMT+1"), actor: samples.PERSON, request_id: "req-0002" },
    { action: "document_signature.completed", at: time("11 09:14:02", "11/03/2026 10:14:02 GMT+1"), actor: null, request_id: "req-0002" },
  ],
  verification: { url: "https://example.com/v/A4B7K92MXQ1P", code: "A4B7-K92M-XQ1P" },
};

/** Never a verification block, whoever asks for one: see the header. */
module.exports = { certificate: (d, cfg, entity) => build(d, cfg, entity, null), certificateSample: sampleData };
