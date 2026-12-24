/**
 * An application as a document: the shape the sheet is drawn from and the
 * signature is hashed over (services/signatures/canonical.js ACCOUNT_OPENING).
 *
 * ONE projection for both, on purpose. canonical.js says it in its own header:
 * a hash taken over the shape the page is RENDERED from covers what the
 * applicant actually saw, where a parallel projection could drift from it.
 *
 * Everything the hash reads is the application's own: its answers, the words
 * frozen on it when it was saved (`supplier_name`, `declaration_text`,
 * `payment_note_text`) and the content hash of each paper it carries. Nothing
 * is read from a setting or a related record that could change after signing
 * and make a good signature read as AMENDED.
 */
"use strict";

const { clientApplication: shared } = require("@praxis/shared");
const rules = require("./client_application.rules");

/**
 * How the company's own form changes the sheet, from the form frozen on the
 * application: what was not asked is left out, what was renamed is called what
 * the applicant read, and its own questions and documents are printed. Null for
 * an application from before 15750, which prints as it always did.
 *
 * Of these, only the questions' answers are hashed (canonical.js, `extras`), and
 * only when there are some, so nothing signed earlier changes.
 */
function formOnSheet(form, lang) {
  if (!form) return null;
  const say = (v) => shared.form.say(v, lang) || null;
  const keys = Object.keys(form.fields || {});
  return {
    off: keys.filter((k) => !form.fields[k].on),
    labels: Object.fromEntries(keys.map((k) => [k, shared.form.renamed(form.fields[k].label, lang)]).filter(([, v]) => v)),
    only: Object.fromEntries(keys.filter((k) => form.fields[k].countries).map((k) => [k, rules.countriesLabel(form.fields[k].countries, lang)])),
    documents: (form.documents || []).map((d) => ({
      kind: d.key, label: (shared.form.DOCUMENT_BY_KEY.has(d.key) ? shared.form.renamed(d.label, lang) || null : say(d.label)), only: d.countries ? rules.countriesLabel(d.countries, lang) : null,
    })),
    questions: (form.questions || []).map((q) => ({
      step: q.step, type: q.type, label: say(q.label), options: (q.options || []).map((o) => say(o.label)),
      only: q.countries ? rules.countriesLabel(q.countries, lang) : null,
    })),
  };
}

/** The document data for one application row and its active papers. Pure. */
function dataOf(app, documents = []) {
  const a = app.answers || {};
  const c = a.company || {};
  const lang = rules.langOf(app.language);
  const p = a.payment || {};
  const rep = c.legal_representative || {};
  const sig = a.signatory || {};
  const same = (x) => (x && x.same_as_registered ? "SAME" : rules.addressLine(x && x.address, lang));
  return {
    number: app.ref,
    revision: app.revision,
    language: lang,
    supplier: app.supplier_name,
    date: app.signed_at || app.created_at,
    signed_on: app.signed_at || null,
    company: {
      legal_name: c.legal_name || "",
      trade_name: c.trade_name || "",
      legal_form: c.legal_form || "",
      country: c.country_code || "",
      country_name: rules.countryName(c.country_code, lang),
      address: rules.addressLine(c.registered_address, lang),
      register: (c.register && c.register.number) || "",
      register_authority: (c.register && c.register.authority) || "",
      tax: (c.tax && c.tax.number) || "",
      website: c.website || "",
      phone: c.phone || "",
      email: c.email || "",
      representative: [[rep.first_name, rep.last_name].filter(Boolean).join(" "), rep.role].filter(Boolean).join(", "),
    },
    labels: rules.labelsFor(c.country_code, lang),
    billing_address: same(a.billing),
    delivery_address: same(a.delivery),
    invoice_email: a.invoice_email || "",
    accounting: rules.contactLine(a.contacts && a.contacts.accounting),
    operations: rules.contactLine(a.contacts && a.contacts.operations),
    services: Array.isArray(a.services) ? a.services : [],
    notes: a.notes || "",
    payment: {
      method: p.method || "",
      method_other: p.method_other || "",
      terms_days: p.terms_days === undefined ? null : p.terms_days,
      bank_sha256: rules.bankDigest(p.iban, p.bic),
      // Printed, not hashed: the hash holds the digest above.
      iban_display: rules.maskIban(p.iban),
      bic: p.bic || "",
      bank_name: p.bank_name || "",
    },
    payment_note: app.payment_note_text || "",
    signatory: {
      name: sig.full_name || "",
      role: sig.role || "",
      email: sig.email || "",
      phone: sig.phone || "",
      legal_representative: sig.is_legal_representative === true,
    },
    place: a.place || "",
    declaration: app.declaration_text || "",
    documents: documents.map((d) => ({ kind: d.kind, name: d.original_name || "", content_hash: d.content_hash || "" })),
    // The company's own questions, as asked and answered. Absent when it asks none.
    extras: rules.extrasOf(app).map((x) => ({ step: x.step, label: shared.form.say(x.label, lang), value: shared.form.say(x.shown, lang), value_sha256: rules.digest(shared.form.say(x.shown, lang)) })),
    form: formOnSheet(app.form_snapshot && app.form_snapshot.form, lang),
  };
}

/** The papers an application carries, with their vault hashes. */
async function papers(client, applicationId) {
  const { rows } = await client.query(
    `SELECT d.kind, d.original_name, d.doc_id, v.content_hash
       FROM client_application_document d
       LEFT JOIN document_vault v ON v.doc_id = d.doc_id
      WHERE d.client_application_id = $1 AND d.is_active
      ORDER BY d.kind, d.created_at`,
    [applicationId],
  );
  return rows;
}

/**
 * The template registry's loader (template.service loadRecord): `{ entity_id,
 * data }`, or null when there is no such application. The stamp, when the
 * applicant sent one, rides along for the sheet; it is not hashed.
 */
async function record(client, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ""))) return null;
  const { rows } = await client.query("SELECT * FROM client_application WHERE client_application_id = $1", [id]);
  const app = rows[0];
  if (!app) return null;
  const data = dataOf(app, await papers(client, id));
  if (app.stamp_doc_id) {
    try {
      const vault = require("../../vault/document_vault/document_vault.service");
      const { doc, buffer } = await vault.fetchBytes(client, app.stamp_doc_id);
      const ext = String((doc && doc.storage_path) || "").split(".").pop().toLowerCase();
      const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
      data.stamp_image = `data:${type};base64,${buffer.toString("base64")}`;
    } catch {
      // @silent:storage a stamp that cannot be read is left off the sheet; the signature stands without it
    }
  }
  return { entity_id: app.entity_id, data };
}

module.exports = { dataOf, formOnSheet, papers, record };
