/**
 * The tasks a client's portal gives the team (LED-09, owner decision
 * 23/12/2026): "Confirm the payment from X" for Finance and "Check the document
 * from X" for Operations. Each goes to everybody who may do it, belongs to the
 * first who takes it, and closes by itself on the review
 * (dashboard/workspace/team-task.service.js).
 *
 * Called just before the portal's own event, so whoever the task reaches is
 * left out of the broadcast about the same thing. The client's own people
 * (account manager, "Also notify", the CEO-role users) get their "Client
 * activity" alert as they always did, so their task rings no second bell.
 *
 * A task that cannot be written never costs the client their upload.
 */
"use strict";

const repo = require("./portal_client.repo");
const teamTasks = require("../dashboard/workspace/team-task.service");
const ownTitles = require("../dashboard/workspace/own-titles");

const REQUEST = { kind: "CLIENT_DOCUMENT", entityType: "client_request" };
const PROOF = { kind: "PAYMENT_PROOF", entityType: "payment_proof" };

/** How a client says they paid. The wire carries the code. */
const METHOD = {
  BANK: ["Bank transfer", "Virement bancaire"],
  MOBILE_MONEY: ["Mobile money", "Mobile money"],
  CASH: ["Cash", "Espèces"],
  CHEQUE: ["Cheque", "Chèque"],
};

const money = (amount, currency, locale) =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(amount))} ${currency || "XAF"}`;
const day = (value) => {
  const iso = value instanceof Date ? value.toISOString() : String(value || "");
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
};
const line = (en, fr, value, valueFr = value) => (value ? { en: [en, value], fr: [fr, valueFr] } : null);

async function theirs(client, clientId) {
  const { rows } = await client.query("SELECT COALESCE(name, legal_name) AS name FROM client_master WHERE client_id = $1", [clientId]);
  const { all } = await require("../master/client_master/account_manager.service").audience(client, { clientId });
  return { party: rows[0] ? rows[0].name : null, belled: all };
}

/** A document, or an answer in words, sent through the portal. Sent again before anybody looked, it is the same task. */
async function documentSent(client, { requestId, clientId, by = {} }) {
  const r = await repo.requestById(client, requestId);
  if (!r) return null;
  const { party, belled } = await theirs(client, clientId);
  const type = r.doc_type_en || r.doc_type_fr || r.title || null;
  return teamTasks.give(client, {
    ...REQUEST, entityId: requestId, dossierId: r.dossier_id || null, belled,
    title: ownTitles.write(r.kind === "INFO" ? "ANSWER" : "DOCUMENT", { party }),
    facts: {
      ref: `client_request:${requestId}`, link: `/master/clients?focus=${clientId}&tab=Documents`,
      company: party, contact: by.name || null, email: by.email || null, number: r.dossier_ref || null,
      lines: [
        r.kind === "INFO" ? line("Question", "Question", r.title) : line("Document", "Document", type, r.doc_type_fr || type),
        line("File name", "Nom du fichier", r.answer_doc_name),
      ].filter(Boolean),
      note: r.answer_text || (r.source === "CLIENT" ? r.note : null) || null,
    },
  });
}

/** "I have paid", for whoever may record a receipt. */
async function paymentSaid(client, { proofId, by = {} }) {
  const p = await repo.proofById(client, proofId);
  if (!p) return null;
  const { party, belled } = await theirs(client, p.client_id);
  const [en, fr] = METHOD[p.method] || [p.method, p.method];
  const how = (word) => [word, p.provider].filter(Boolean).join(", ");
  const invoices = (p.allocations || []).map((a) => a.doc_number).filter(Boolean).join(", ");
  return teamTasks.give(client, {
    ...PROOF, entityId: proofId, dossierId: p.dossier_id || null, belled,
    title: ownTitles.write("PAYMENT", { party }),
    facts: {
      ref: `payment_proof:${proofId}`, link: `/master/clients?focus=${p.client_id}&tab=Portal`,
      company: party, contact: by.name || null, email: by.email || null, number: p.reference || null,
      lines: [
        line("Amount", "Montant", money(p.amount, p.currency, "en-GB"), money(p.amount, p.currency, "fr-FR")),
        line("Paid on", "Payé le", day(p.paid_on)),
        line("How", "Moyen", how(en), how(fr)),
        line("Invoices", "Factures", invoices),
        line("File", "Dossier", p.dossier_ref),
      ].filter(Boolean),
      note: p.note || null,
    },
  });
}

/** Accepted, sent back, or the request was withdrawn. */
const documentReviewed = (client, { requestId, decision, actor }) =>
  teamTasks.closeFor(client, {
    ...REQUEST, entityId: requestId, actor,
    how: { ACCEPT: "DOCUMENT_ACCEPTED", REJECT: "DOCUMENT_RETURNED" }[decision] || "CLOSED",
    status: decision === "CANCEL" ? "CANCELLED" : "DONE",
  });

const paymentReviewed = (client, { proofId, confirmed, actor }) =>
  teamTasks.closeFor(client, { ...PROOF, entityId: proofId, actor, how: confirmed ? "PAYMENT_CONFIRMED" : "PAYMENT_REFUSED" });

module.exports = { documentSent, paymentSaid, documentReviewed, paymentReviewed };
