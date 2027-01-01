/**
 * What an alert email says about the record it announces: whose it is, how much,
 * from where to where, by when, and who to call.
 *
 * `record-label.js` names a record in a few words, for a bell. An email has room
 * for what the reader needs to decide whether to open it, so this registry reads
 * the one row the alert points at and lays it out:
 *
 *   reference   the record's own number, on the letterhead
 *   client      the other party
 *   who         the person it is about, or who asked
 *   hero        the one thing to see first: a route, an amount, a day
 *   facts       the rest, one labelled row each
 *   contact     who to phone or write to, for a person outside the company
 *
 * TWO STEPS, because of the queue. `read` runs on the producer's connection,
 * inside its transaction (the row may not be committed yet, so the worker could
 * not read it), and returns plain JSON. `card` runs when the mail is composed,
 * once per reader, and turns that JSON into words in the reader's language.
 *
 * READING IS SAFE. One SELECT by primary key, inside the same savepoint
 * record-label.js uses: a failed lookup costs the mail its facts and never the
 * transaction. `tests/unit/alert-mail-records.test.js` replays the migrations and
 * fails on a table or column that does not exist.
 *
 * PRIVATE RECORDS (owner, 23/12/2026: "say what, hide the details"). A sanction,
 * a query, a salary advance, an appraisal or a payroll is announced with who it
 * concerns and the deadline; its amount, reason and comments are read in the app
 * after signing in. `private: true` marks the type, and its SELECT does not even
 * fetch what must not be sent.
 *
 * MARGINS AND SUPPLIER COSTS are masked per role in the app (field-mask.js), so
 * no entry reads them: a mail cannot be masked per reader.
 *
 * DOSSIERS ARE READ THROUGH `dossier_visible`, never the base table: a DRAFT is
 * half-typed wizard state (migration 0671).
 */
"use strict";

const { customsRegime } = require("@praxis/shared");
const { parseRef, guarded, UUID } = require("../record-label");
const unnumbered = require("../../records/unnumbered-paper");
const { askedJoins, askedBy } = require("../../records/costed-for");
const { text, has } = require("./format");
const { loan: loanRules } = require("@praxis/shared");

/* ── column expressions ───────────────────────────────────────────────────── */

/** A `timestamptz` as an ISO instant, a `date` as an ISO day: both travel as text. */
const instant = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const isoDay = (col) => `${col}::text`;
const short = (col, n = 280) => `CASE WHEN length(${col}) > ${n} THEN left(${col}, ${n}) || '…' ELSE ${col} END`;

const CLIENT = "LEFT JOIN client_master c ON c.client_id = t.client_id";
const FILE = "LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id";
/** The alert asks to unlock a finished sheet; the reason on the row is an old one for any other alert. */
const unlocking = (about) => /unlock/i.test(String((about && about.label) || ""));
/** The operations file a money record is for. */
const FILE_COLS = { file: "d.ref", client: "c.name", pol: "COALESCE(d.pol, d.place_receipt)", pod: "COALESCE(d.pod, d.place_delivery)" };

/** What a paper goes by until it has its number: "a delivery note for SLS-2027-0012, 2 containers". */
const CALLED = (kind) => ({ called_en: unnumbered.after(kind, "en"), called_fr: unnumbered.after(kind, "fr") });
const calledBy = (r, [en, fr, the], go, f = false) => (r.ref || !r.called_en ? {} : { noun: { a: [`${en} ${r.called_en}`, `${fr} ${r.called_fr}`, the], go, ...(f ? { f } : {}) } });

/** Who a quote request came from, for a costing that has no operations file yet: a client, a company, or somebody by name. */
const ASKED_BY = askedBy();

/* ── rows of facts ────────────────────────────────────────────────────────── */

const FILE_FACT = (r) => [["File", "Dossier"], [r.file, r.client].filter(has).join(", ")];
const draftCosting = (who, k) => k.say(["Draft costing", "Chiffrage en brouillon"]) + (has(who) ? k.say([` for ${who}`, ` pour ${who}`]) : "");
const lane = (r) => [r.pol, r.pod].filter(has).join(" → ");

/** "Guangzhou, China" drawn as a place over its country. */
function place(name) {
  const [first, ...rest] = text(name).split(/\s*,\s*/);
  return { place: first, sub: rest.join(", ") };
}
const route = (from, to, note, k) => (has(from) && has(to)
  ? { kind: "route", from: { label: k.say(["From", "De"]), ...place(from) }, to: { label: k.say(["To", "Vers"]), ...place(to) }, note }
  : null);
const amountHero = (label, value, note = "") => (value ? { kind: "amount", label, value, note } : null);

const INCOTERM = (v) => (has(v) && !["TBD", "N/A"].includes(String(v)) ? text(v) : "");
const INVOICE_KIND = {
  FINAL: ["Final invoice", "Facture définitive"],
  PROFORMA: ["Proforma invoice", "Facture proforma"],
  CREDIT_NOTE: ["Credit note", "Avoir"],
};
const PAY_METHOD = {
  BANK: ["Bank transfer", "Virement bancaire"], MOBILE_MONEY: ["Mobile money", "Mobile money"],
  CASH: ["Cash", "Espèces"], CHEQUE: ["Cheque", "Chèque"],
};
/** A stored code as words: "MOBILE_MONEY" is never printed as it is stored. */
const words = (map, code, k) => (map[code] ? k.say(map[code]) : "");
const QUALITY = { PASSED: ["passed", "conforme"], REJECTED: ["rejected", "refusé"], HOLD: ["on hold", "en attente"] };
/** Where something stands in the warehouse, from its zone down to its bin. */
const SLOT = `NULLIF(concat_ws(' · ', ${["zone", "aisle", "rack", "bin"].map((c) => `NULLIF(w.${c}, '')`).join(", ")}), '')`;
const PRIORITY = { HIGH: ["High", "Haute"], URGENT: ["Urgent", "Urgente"], LOW: ["Low", "Basse"] };
const PARTY = { CLIENT: ["client", "client"], SUPPLIER: ["supplier", "fournisseur"], ENTITY: ["company", "société"] };

/**
 * type -> what to read and how to lay it out.
 *   a        the noun with its article, English and French, then the French
 *            definite form a button uses ("a cash request", "une demande de
 *            fonds", "la demande de décaissement")
 *   f        the French noun is feminine (it agrees: "approuvée")
 *   from/pk  as in record-label.js
 *   cols     alias -> column expression
 *   card     (row, kit, about) -> { reference, client, who, amount, hero, facts, contact }
 *   private  see the header
 */
const REGISTRY = {
  /* ── sales ──────────────────────────────────────────────────────────────── */
  quote_request: {
    a: ["a quote request", "une demande de devis", "la demande de devis"], f: true,
    from:
      "quote_request t LEFT JOIN client_master c ON c.client_id = t.client_id " +
      "LEFT JOIN lead l ON l.lead_id = t.lead_id LEFT JOIN service_type st ON st.service_type_id = t.service_type_id",
    pk: "t.quote_request_id",
    cols: {
      ref: "t.public_ref", client: "COALESCE(c.name, NULLIF(t.requester_company, ''), l.company_name)",
      person: "NULLIF(t.requester_name, '')", phone: "NULLIF(t.requester_phone, '')", email: "NULLIF(t.requester_email, '')",
      service_en: "st.name_en", service_fr: "st.name_fr",
      origin: "NULLIF(t.origin_location, '')", destination: "NULLIF(t.destination_location, '')",
      collection: "NULLIF(t.collection_location, '')", delivery: "NULLIF(t.delivery_location, '')",
      warehouse: "NULLIF(t.warehouse_location, '')",
      goods: short("NULLIF(t.cargo_description, '')", 180), note: short("NULLIF(t.additional_notes, '')"),
      weight: "t.estimated_weight", packages: "t.package_count", volume: "t.volume_cbm", incoterm: "t.incoterm",
      channel: "t.intake_channel", at: instant("t.created_at"),
      containers:
        "(SELECT string_agg((x.box->>'qty') || ' × ' || COALESCE(dr.name_en, dr.code), ', ') " +
        "FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.containers) = 'array' THEN t.containers ELSE '[]'::jsonb END) AS x(box) " +
        "JOIN dictionary_ref dr ON dr.ref_id::text = x.box->>'container_type_ref_id')",
    },
    card: (r, k) => {
      const service = k.lang === "fr" ? r.service_fr || r.service_en : r.service_en || r.service_fr;
      const load = [service, r.containers, INCOTERM(r.incoterm)].filter(has).join(", ");
      const from = r.origin || r.collection;
      const to = r.destination || r.delivery;
      const drawn = route(from, to, load, k);
      return {
        reference: r.ref, client: r.client, who: r.person, at: r.at, variant: r.channel,
        hero: drawn,
        facts: [
          !drawn && [["Service", "Service"], load],
          !drawn && [["From", "De"], from],
          !drawn && [["To", "Vers"], to],
          [["Goods", "Marchandise"], [r.goods, r.weight ? `${k.number(r.weight)} kg` : ""].filter(has).join(", ")],
          [["Size", "Volume"], [k.count(r.packages, ["package", "packages"], ["colis", "colis"]), r.volume ? `${k.number(r.volume)} m³` : ""].filter(has).join(", ")],
          drawn && r.collection !== from && [["Collect from", "Enlèvement"], r.collection],
          drawn && r.delivery !== to && [["Deliver to", "Livraison"], r.delivery],
          [["Warehouse", "Entrepôt"], r.warehouse],
          [["Their note", "Leur message"], r.note],
        ],
        contact: { name: r.person, phone: r.phone, email: r.email },
      };
    },
  },
  lead: {
    a: ["a lead", "un prospect", "le prospect"],
    from: "lead t LEFT JOIN person_seen u ON u.user_id = t.owner_user_id",
    pk: "t.lead_id",
    cols: {
      ref: "t.public_ref", company: "NULLIF(t.company_name, '')", person: "NULLIF(t.contact_name, '')", phone: "NULLIF(t.phone, '')",
      email: "NULLIF(t.email, '')", interest: "NULLIF(t.service_interest, '')", owner: "u.full_name", at: instant("t.created_at"),
    },
    card: (r) => ({
      reference: r.ref, client: r.company || r.person, who: r.person, at: r.at,
      facts: [[["Interested in", "Intéressé par"], r.interest], [["Followed by", "Suivi par"], r.owner]],
      contact: { name: r.person, phone: r.phone, email: r.email },
    }),
  },
  contact_enquiry: {
    a: ["an enquiry", "une demande", "la demande"], f: true,
    from: "contact_enquiry t", pk: "t.contact_enquiry_id",
    cols: {
      ref: "t.public_ref", person: "t.name", company: "NULLIF(t.company_name, '')", email: "NULLIF(t.email, '')", phone: "NULLIF(t.phone, '')",
      subject: "NULLIF(t.subject, '')", message: short("t.message", 700), at: instant("t.created_at"),
    },
    card: (r) => ({
      reference: r.ref, client: r.company || r.person, who: r.person, at: r.at,
      hero: has(r.message) ? { kind: "quote", text: r.message, by: [r.person, r.company].filter(has).join(", ") } : null,
      facts: [[["Subject", "Objet"], r.subject]],
      contact: { name: r.person, phone: r.phone, email: r.email },
    }),
  },
  quotation: {
    a: ["a quotation", "un devis", "le devis"],
    from: `quotation t ${CLIENT} LEFT JOIN lead l ON l.lead_id = t.lead_id LEFT JOIN quote_request q ON q.quote_request_id = t.quote_request_id`,
    pk: "t.quotation_id",
    cols: {
      ref: "t.doc_number", client: "COALESCE(c.name, NULLIF(l.company_name, ''), l.contact_name)", total: "t.total_ttc", currency: "t.currency",
      subject: "NULLIF(t.title, '')", until: isoDay("t.valid_until"), signer: "NULLIF(t.answered_by_name, '')",
      origin: "NULLIF(q.origin_location, '')", destination: "NULLIF(q.destination_location, '')",
      reason: short("NULLIF(t.decline_reason, '')", 500),
      // For the approver alone: once decided, it is nobody else's business.
      loss: short("CASE WHEN t.status = 'DRAFT' AND t.approval_state = 'PENDING' THEN NULLIF(t.loss_reason, '') END", 500),
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client, who: r.signer, amount: k.money(r.total, r.currency), reason: r.reason,
      hero: amountHero(k.say(["Total", "Total"]), k.money(r.total, r.currency)),
      facts: [
        [["Client", "Client"], r.client],
        [["Subject", "Objet"], r.subject],
        [["Route", "Trajet"], [r.origin, r.destination].filter(has).join(" → ")],
        [["Valid until", "Valable jusqu'au"], k.day(r.until)],
        [["Priced at or below cost because", "Vendu à son coût ou en dessous, car"], r.loss],
      ],
    }),
  },

  /* ── the client portal ──────────────────────────────────────────────────── */
  client_request: {
    a: ["a client document", "un document client", "le document client"],
    from: `client_request t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`,
    pk: "t.client_request_id",
    cols: {
      client: "c.name", title: "NULLIF(t.title, '')", kind: "t.kind", answer: short("NULLIF(t.answer_text, '')", 700),
      asked: short("NULLIF(t.note, '')"), due: isoDay("t.due_on"), file: "d.ref", email: "NULLIF(t.answered_by_email, '')",
    },
    card: (r, k) => ({
      reference: r.file, client: r.client, title: r.title, variant: r.kind,
      hero: has(r.answer) ? { kind: "quote", text: r.answer } : null,
      facts: [
        [r.kind === "INFO" ? ["You asked", "Vous avez demandé"] : ["Document", "Document"], r.title],
        [["Your note", "Votre note"], r.asked],
        [["File", "Dossier"], r.file],
        [["Due", "Échéance"], k.day(r.due)],
      ],
      contact: { email: r.email },
    }),
  },
  payment_proof: {
    a: ["a proof of payment", "une preuve de paiement", "la preuve de paiement"], f: true,
    from: `payment_proof t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`,
    pk: "t.payment_proof_id",
    cols: {
      client: "c.name", amount: "t.amount", currency: "t.currency", method: "t.method", provider: "NULLIF(t.provider, '')",
      paid: isoDay("t.paid_on"), reference: "NULLIF(t.reference, '')", note: short("NULLIF(t.note, '')"), file: "d.ref",
      email: "NULLIF(t.submitted_by_email, '')",
      invoices:
        "(SELECT string_agg(i.doc_number, ', ' ORDER BY i.doc_number) FROM payment_proof_allocation pa " +
        "JOIN invoice i ON i.invoice_id = pa.invoice_id WHERE pa.payment_proof_id = t.payment_proof_id)",
    },
    card: (r, k) => ({
      client: r.client, amount: k.money(r.amount, r.currency), reference: r.reference,
      hero: amountHero(k.say(["Amount they say they paid", "Montant déclaré payé"]), k.money(r.amount, r.currency)),
      facts: [
        [["For", "Pour"], r.invoices],
        [["Paid on", "Payé le"], k.day(r.paid)],
        [["Paid by", "Moyen"], [words(PAY_METHOD, r.method, k), r.provider].filter(has).join(", ")],
        [["Their reference", "Leur référence"], r.reference],
        [["File", "Dossier"], r.file],
        [["Their note", "Leur message"], r.note],
      ],
      contact: { email: r.email },
    }),
  },
  client_application: {
    a: ["an account opening", "une ouverture de compte", "l'ouverture de compte"], f: true,
    from: "client_application t", pk: "t.client_application_id",
    cols: {
      ref: "t.ref", client: "t.company_name", person: "t.signatory_name", email: "NULLIF(t.signatory_email, '')", country: "t.country_code",
      at: instant("t.submitted_at"),
    },
    card: (r) => ({
      reference: r.ref, client: r.client, at: r.at,
      facts: [[["Company", "Société"], r.client], [["Country", "Pays"], r.country]],
      contact: { name: r.person, email: r.email },
    }),
  },

  /* ── operations ─────────────────────────────────────────────────────────── */
  dossier: {
    a: ["an operations file", "un dossier d'opérations", "le dossier d'opérations"],
    from:
      "dossier_visible t LEFT JOIN client_master c ON c.client_id = t.client_id LEFT JOIN service_type st ON st.service_type_id = t.service_type_id " +
      "LEFT JOIN person_seen u ON u.user_id = t.owner_ops_id",
    pk: "t.dossier_id",
    cols: {
      ref: "t.ref", client: "c.name", title: "NULLIF(t.title, '')", pol: "COALESCE(NULLIF(t.pol, ''), NULLIF(t.place_receipt, ''))",
      pod: "COALESCE(NULLIF(t.pod, ''), NULLIF(t.place_delivery, ''))", service_en: "st.name_en", service_fr: "st.name_fr",
      goods: "NULLIF(t.commodity, '')", weight: "t.gross_weight", unit: "COALESCE((SELECT w.extra ->> 'symbol' FROM dictionary_ref w WHERE w.kind = 'WEIGHT_UNIT' AND w.code = t.weight_unit), t.weight_unit)", incoterm: "t.incoterm", eta: isoDay("t.eta"),
      vessel: "NULLIF(t.vessel_flight, '')", owner: "u.full_name",
    },
    card: (r, k) => {
      const service = k.lang === "fr" ? r.service_fr || r.service_en : r.service_en || r.service_fr;
      const load = [service, INCOTERM(r.incoterm)].filter(has).join(", ");
      const drawn = route(r.pol, r.pod, load, k);
      return {
        reference: r.ref, client: r.client, title: r.title, hero: drawn,
        facts: [
          [["Client", "Client"], r.client],
          !drawn && [["Service", "Service"], load],
          !drawn && [["Route", "Trajet"], lane(r)],
          [["Goods", "Marchandise"], [r.goods, r.weight ? `${k.number(r.weight)} ${String(r.unit || "kg").toLowerCase()}` : ""].filter(has).join(", ")],
          [["Vessel or flight", "Navire ou vol"], r.vessel],
          [["Arrives", "Arrivée"], k.day(r.eta)],
          [["In charge", "Responsable"], r.owner],
        ],
      };
    },
  },
  delivery_note: {
    a: ["a delivery note", "un bon de livraison", "le bon de livraison"],
    from: `delivery_note t ${FILE}`, pk: "t.delivery_note_id",
    cols: {
      ref: "t.doc_number", ...FILE_COLS, ...CALLED("delivery_note"), consignee: "NULLIF(t.consignee, '')", city: "NULLIF(t.city_zone, '')", address: "NULLIF(t.address, '')",
      person: "NULLIF(t.contact_person, '')", phone: "NULLIF(t.phone, '')", on: isoDay("t.delivery_date"),
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client,
      ...calledBy(r, ["a delivery note", "un bon de livraison", "le bon de livraison"], ["Open the Delivery Note", "Ouvrir le bon de livraison"]),
      facts: [
        [["Deliver to", "Livrer à"], [r.consignee, r.city].filter(has).join(", ")],
        [["Address", "Adresse"], r.address],
        [["Delivery day", "Jour de livraison"], k.day(r.on)],
        FILE_FACT(r),
      ],
      contact: { name: r.person, phone: r.phone },
    }),
  },
  transit_order: {
    a: ["a transit order", "un ordre de transit", "l'ordre de transit"],
    from: `transit_order t ${FILE}`, pk: "t.transit_order_id",
    cols: {
      ref: "t.ot_number", ...FILE_COLS, ...CALLED("transit_order"), regime_code: "NULLIF(t.customs_regime, '')", regime_other: "NULLIF(t.customs_regime_other, '')",
      camcis: "(SELECT g.extra ->> 'camcis' FROM dictionary_ref g WHERE g.kind = 'CUSTOMS_REGIME' AND g.code = t.customs_regime)", leaves: isoDay("t.departure_date"),
      declared: "t.declared_value", currency: "t.declared_currency",
      goods: "(SELECT string_agg(x.label, ', ' ORDER BY x.line_no NULLS LAST) FROM (SELECT l.label, l.line_no FROM transit_order_line l WHERE l.transit_order_id = t.transit_order_id ORDER BY l.line_no NULLS LAST LIMIT 3) x)",
    },
    // What is being decided: the goods and the value the client declares to customs.
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.declared, r.currency),
      ...calledBy(r, ["a transit order", "un ordre de transit", "l'ordre de transit"], ["Open the Transit Order", "Ouvrir l'ordre de transit"]),
      hero: route(r.pol, r.pod, "", k),
      facts: [
        FILE_FACT(r), [["Goods", "Marchandise"], r.goods], [["Declared value", "Valeur déclarée"], k.money(r.declared, r.currency)],
        [["Customs regime", "Régime douanier"], customsRegime.codes(r.regime_code, r.camcis) || r.regime_other], [["Departure", "Départ"], k.day(r.leaves)],
      ],
    }),
  },
  costing: {
    a: ["a costing", "un chiffrage", "le chiffrage"],
    // A version waiting beside an approved sheet (15872) is what is being decided.
    from:
      `costing t ${FILE} ${askedJoins("t.quote_request_id")} ` +
      "LEFT JOIN costing_version v ON v.costing_id = t.costing_id AND v.status = 'PENDING'",
    pk: "t.costing_id",
    cols: { ref: "t.doc_number", ...FILE_COLS, total: "COALESCE(v.total_ttc, t.total_ttc)", next: short("v.reason"), currency: "t.currency", quote: "q.public_ref", company: ASKED_BY, unlock: short("NULLIF(t.unlock_reason, '')") },
    card: (r, k, about) => {
      // Numbered at its approval: until then it goes by who it is for.
      const name = r.ref ? "" : draftCosting(r.client || r.company || r.quote || r.file, k);
      return {
        reference: r.ref || name, client: r.client || r.company, amount: k.money(r.total, r.currency), ...(name ? { line: name } : {}),
        hero: amountHero(k.say(["Total", "Total"]), k.money(r.total, r.currency)),
        facts: [FILE_FACT(r), [["Quote request", "Demande de devis"], r.quote], [["Route", "Trajet"], lane(r)], unlocking(about) && [["Why unlock it", "Motif du déverrouillage"], r.unlock], [["New version", "Nouvelle version"], r.next]],
      };
    },
  },
  costing_request: {
    a: ["a costing request", "une demande de coûts", "la demande de coûts"], f: true,
    from:
      "costing_request t LEFT JOIN quote_request q ON q.quote_request_id = t.quote_request_id LEFT JOIN client_master c ON c.client_id = q.client_id " +
      "LEFT JOIN service_type st ON st.service_type_id = q.service_type_id LEFT JOIN person_seen u ON u.user_id = t.requested_by",
    pk: "t.costing_request_id",
    cols: {
      ref: "q.public_ref", client: "COALESCE(c.name, NULLIF(q.requester_company, ''), q.requester_name)", by: "u.full_name",
      service_en: "st.name_en", service_fr: "st.name_fr", origin: "NULLIF(q.origin_location, '')", destination: "NULLIF(q.destination_location, '')",
      goods: short("NULLIF(q.cargo_description, '')", 180), weight: "q.estimated_weight", due: instant("t.due_at"), note: short("NULLIF(t.note, '')"),
    },
    card: (r, k) => {
      const service = k.lang === "fr" ? r.service_fr || r.service_en : r.service_en || r.service_fr;
      return {
        reference: r.ref, client: r.client, by: r.by, due: r.due,
        hero: route(r.origin, r.destination, service, k),
        facts: [
          [["Needed by", "À rendre avant"], k.moment(r.due)],
          [["Client", "Client"], r.client],
          !(has(r.origin) && has(r.destination)) && [["Service", "Service"], service],
          [["Goods", "Marchandise"], [r.goods, r.weight ? `${k.number(r.weight)} kg` : ""].filter(has).join(", ")],
          [["Note", "Note"], r.note],
        ],
      };
    },
  },
  dossier_reconciliation: {
    a: ["a file reconciliation", "un rapprochement de dossier", "le rapprochement de dossier"],
    from: `dossier_reconciliation t ${FILE} LEFT JOIN person_seen u ON u.user_id = t.submitted_by`, pk: "t.reconciliation_id",
    cols: { ...FILE_COLS, by: "u.full_name", reason: short("NULLIF(t.reject_reason, '')", 500), reopened: short("NULLIF(t.reopened_reason, '')", 500) },
    card: (r) => ({
      reference: r.file, client: r.client, by: r.by, reason: r.reason, reopened: r.reopened,
      facts: [FILE_FACT(r), [["Route", "Trajet"], lane(r)], [["Prepared by", "Préparé par"], r.by]],
    }),
  },

  /* ── money ──────────────────────────────────────────────────────────────── */
  invoice: {
    a: ["an invoice", "une facture", "la facture"], f: true,
    from: `invoice t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`, pk: "t.invoice_id",
    cols: { ref: "t.doc_number", kind: "t.type", client: "c.name", total: "t.total_ttc", currency: "t.currency", on: isoDay("t.issued_on"), due: isoDay("t.payment_due_on"), file: "d.ref",
      // For the approver alone: an approved invoice's emails go to others, its client among them (BIL-17).
      off_quotation: short("CASE WHEN t.status = 'SUBMITTED_FOR_APPROVAL' THEN NULLIF(btrim(t.pricing_override_reason), '') END", 500),
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.total, r.currency),
      hero: amountHero(words(INVOICE_KIND, r.kind, k) || k.say(["Total", "Total"]), k.money(r.total, r.currency)),
      facts: [[["Client", "Client"], r.client], [["Date", "Date"], k.day(r.on, { year: "always" })], [["Payment due", "Paiement dû le"], k.day(r.due)], [["File", "Dossier"], r.file], [["Differs from the quotation because", "Diffère du devis, car"], r.off_quotation]],
    }),
  },
  deposit_invoice: {
    a: ["a deposit invoice", "une facture d'acompte", "la facture d'acompte"], f: true,
    from: `deposit_invoice t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`, pk: "t.deposit_invoice_id",
    cols: { ref: "t.doc_number", client: "c.name", amount: "t.amount", on: isoDay("t.issued_on"), file: "d.ref" },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.amount, "XAF"),
      hero: amountHero(k.say(["Deposit invoice", "Facture d'acompte"]), k.money(r.amount, "XAF")),
      facts: [[["Client", "Client"], r.client], [["Date", "Date"], k.day(r.on, { year: "always" })], [["File", "Dossier"], r.file]],
    }),
  },
  // The letters a company writes (16115). A bank letter says which bank, never which account.
  bank_authorisation: {
    a: ["a bank letter", "une lettre à la banque", "la lettre à la banque"], f: true,
    from: "company_letter t JOIN treasury_account ta ON ta.treasury_account_id = t.treasury_account_id", pk: "t.letter_id",
    cols: { ref: "t.doc_number", bank: "COALESCE(ta.bank_name, ta.label)", on: isoDay("t.written_on"), people: "jsonb_array_length(t.content->'signatories')" },
    card: (r, k) => ({
      reference: r.ref,
      facts: [[["Bank", "Banque"], r.bank], [["Signatories", "Signataires"], r.people], [["Date", "Date"], k.day(r.on, { year: "always" })]],
    }),
  },
  dunning_letter: {
    a: ["a payment reminder", "une lettre de relance", "la lettre de relance"], f: true,
    from: `company_letter t ${CLIENT}`, pk: "t.letter_id",
    cols: { ref: "t.doc_number", client: "c.name", total: "(t.content->>'total')::numeric", currency: "t.content->>'currency'", on: isoDay("t.written_on"), invoices: "jsonb_array_length(t.content->'invoices')" },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.total, r.currency),
      hero: amountHero(k.say(["Payment reminder", "Lettre de relance"]), k.money(r.total, r.currency)),
      facts: [[["Client", "Client"], r.client], [["Late invoices", "Factures en retard"], r.invoices], [["Date", "Date"], k.day(r.on, { year: "always" })]],
    }),
  },
  // A row of `invoice`, approved and signed under its own name (SIG-08).
  credit_note: {
    a: ["a credit note", "un avoir", "l'avoir"],
    from: `invoice t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN invoice o ON o.invoice_id = t.reverses_invoice_id`,
    pk: "t.invoice_id",
    cols: { ref: "t.doc_number", client: "c.name", total: "t.total_ttc", currency: "t.currency", on: isoDay("t.issued_on"), file: "d.ref", original: "o.doc_number" },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.total, r.currency),
      hero: amountHero(words(INVOICE_KIND, "CREDIT_NOTE", k), k.money(r.total, r.currency)),
      facts: [[["Client", "Client"], r.client], [["Invoice", "Facture"], r.original], [["Date", "Date"], k.day(r.on, { year: "always" })], [["File", "Dossier"], r.file]],
    }),
  },
  // The bills that support one, by the invoice's own id (16041).
  invoice_package: {
    a: ["an invoice package", "un dossier de justificatifs", "le dossier de justificatifs"],
    from: `invoice t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`, pk: "t.invoice_id",
    cols: { ref: "t.doc_number", client: "c.name", total: "t.total_ttc", currency: "t.currency", on: isoDay("t.issued_on"), file: "d.ref" },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.total, r.currency),
      facts: [[["Invoice", "Facture"], r.ref], [["Client", "Client"], r.client], [["Invoice total", "Total de la facture"], k.money(r.total, r.currency)], [["Date", "Date"], k.day(r.on, { year: "always" })], [["File", "Dossier"], r.file]],
    }),
  },
  payment_receipt: {
    a: ["a payment receipt", "un reçu de paiement", "le reçu de paiement"],
    from: `payment_receipt t ${CLIENT} LEFT JOIN treasury_account ta ON ta.treasury_account_id = t.treasury_account_id`, pk: "t.receipt_id",
    cols: {
      ref: "t.doc_number", client: "c.name", amount: "t.amount", currency: "COALESCE(ta.currency, 'XAF')", method: "t.method",
      on: isoDay("t.received_on"), account: "ta.label",
      invoices:
        "(SELECT string_agg(i.doc_number, ', ' ORDER BY i.doc_number) FROM payment_allocation pa " +
        "JOIN invoice i ON i.invoice_id = pa.invoice_id WHERE pa.receipt_id = t.receipt_id AND pa.amount > 0)",
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.amount, r.currency),
      hero: amountHero(k.say(["Amount received", "Montant reçu"]), k.money(r.amount, r.currency)),
      facts: [
        [["Client", "Client"], r.client],
        [["For", "Pour"], r.invoices],
        [["Received on", "Reçu le"], k.day(r.on)],
        [["Paid by", "Moyen"], words(PAY_METHOD, r.method, k)],
        [["Into", "Sur"], r.account],
      ],
    }),
  },
  journal_entry: {
    a: ["a journal entry", "une écriture comptable", "l'écriture comptable"], f: true,
    from: "journal_entry t", pk: "t.entry_id",
    cols: { ref: "t.entry_no", on: isoDay("t.entry_date"), about: "NULLIF(t.description, '')", reason: short("NULLIF(t.reversal_reason, '')", 500) },
    card: (r, k) => ({
      reference: r.ref, reason: r.reason,
      facts: [[["Entry", "Écriture"], r.about], [["Dated", "Datée du"], k.day(r.on)]],
    }),
  },
  period: {
    a: ["an accounting period", "une période comptable", "la période comptable"], f: true,
    from: "accounting_period t LEFT JOIN corporate_entity ce ON ce.entity_id = t.entity_id", pk: "t.period_id",
    cols: { ref: "t.code", company: "ce.legal_name", from_day: isoDay("t.starts_on"), to_day: isoDay("t.ends_on") },
    card: (r, k) => ({
      reference: r.ref, title: r.ref,
      facts: [[["Period", "Période"], k.span(r.from_day, r.to_day)], [["Company", "Société"], r.company]],
    }),
  },
  asset: {
    a: ["an asset", "une immobilisation", "l'immobilisation"], f: true,
    from: "asset t", pk: "t.asset_id",
    cols: { ref: "t.tag", name: "t.label", on: isoDay("t.disposed_on") },
    card: (r, k) => ({ reference: r.ref, title: r.name, facts: [[["Asset", "Immobilisation"], r.name], [["Disposed on", "Cédée le"], k.day(r.on)]] }),
  },
  cash_request: {
    a: ["a payment request", "une demande de décaissement", "la demande de décaissement"], f: true,
    from: `cash_request t ${FILE} LEFT JOIN person_seen u ON u.user_id = t.requested_by`, pk: "t.cash_request_id",
    cols: {
      ref: "t.doc_number", ...FILE_COLS, amount: "t.amount", paid: "t.disbursed_amount", currency: "t.currency", payee: "NULLIF(t.beneficiary, '')",
      purpose: short("COALESCE(NULLIF(t.remarks, ''), NULLIF(t.overhead_justification, ''))"), by: "u.full_name", over: short("NULLIF(t.over_budget_reason, '')"),
      reason: short("NULLIF(t.rejection_reason, '')", 500), settled: short("NULLIF(t.settlement_reason, '')", 500),
    },
    card: (r, k) => ({
      // Numbered when it is approved: until then, what it is for and how much.
      reference: r.ref || `${k.say(["Payment request for", "Demande de décaissement pour"])} ${[r.file || r.payee || text(r.purpose).slice(0, 60) || k.say(["the office", "le bureau"]), k.money(r.amount, r.currency)].filter(has).join(", ")}`,
      client: r.client, by: r.by, amount: k.money(r.amount, r.currency), reason: r.reason,
      hero: amountHero(k.say(["Amount", "Montant"]), k.money(r.amount, r.currency)),
      facts: [
        [["For", "Pour"], r.purpose],
        [["Pay to", "Payer à"], r.payee],
        FILE_FACT(r),
        [["Asked by", "Demandé par"], r.by],
        [["Paid so far", "Déjà payé"], k.money(r.paid, r.currency)],
        [["Over budget because", "Hors budget parce que"], r.over],
        [["Settled short because", "Soldée à moindre montant parce que"], r.settled],
      ],
    }),
  },
  regie_advance: {
    a: ["a régie d'avance", "une régie d'avance", "la régie d'avance"], f: true,
    from: "regie_advance t LEFT JOIN person_seen u ON u.user_id = t.holder_user_id", pk: "t.regie_advance_id",
    cols: { ref: "t.doc_number", amount: "t.amount", currency: "t.currency", holder: "u.full_name" },
    card: (r, k) => ({
      reference: r.ref, amount: k.money(r.amount, r.currency), who: r.holder,
      hero: amountHero(k.say(["Amount", "Montant"]), k.money(r.amount, r.currency)),
      facts: [[["Held by", "Détenue par"], r.holder]],
    }),
  },
  treasury_transfer: {
    a: ["a treasury transfer", "un virement interne", "le virement interne"],
    from:
      "treasury_transfer t LEFT JOIN treasury_account s ON s.treasury_account_id = t.source_account_id " +
      "LEFT JOIN treasury_account g ON g.treasury_account_id = t.target_account_id LEFT JOIN person_seen u ON u.user_id = t.submitted_by",
    pk: "t.treasury_transfer_id",
    cols: { ref: "t.doc_number", ...CALLED("treasury_transfer"), amount: "t.amount", currency: "t.currency", source: "s.label", target: "g.label", purpose: short("NULLIF(t.purpose, '')"), on: isoDay("t.planned_on"), by: "u.full_name" },
    card: (r, k) => ({
      ...calledBy(r, ["a treasury transfer", "un virement interne", "le virement interne"], ["Open the Treasury Transfer", "Ouvrir le virement interne"]),
      reference: r.ref, amount: k.money(r.amount, r.currency), by: r.by,
      hero: amountHero(k.say(["Amount", "Montant"]), k.money(r.amount, r.currency)),
      facts: [[["From", "De"], r.source], [["To", "Vers"], r.target], [["For", "Pour"], r.purpose], [["Planned for", "Prévu le"], k.day(r.on)], [["Asked by", "Demandé par"], r.by]],
    }),
  },
  debt_engagement: {
    a: ["a loan or bank credit", "un prêt ou crédit bancaire", "le prêt ou crédit bancaire"],
    from:
      "debt_engagement t LEFT JOIN debt_party p ON p.debt_party_id = t.party_id " +
      "LEFT JOIN corporate_entity ce ON ce.entity_id = t.entity_id LEFT JOIN person_seen u ON u.user_id = t.created_by",
    pk: "t.debt_engagement_id",
    cols: {
      ref: "t.doc_number", amount: "t.principal", currency: "t.currency", facility: "t.facility", direction: "t.direction",
      party: "COALESCE(p.name, t.lender_name)", company: "ce.legal_name", purpose: short("NULLIF(t.purpose, '')"),
      rate: "t.interest_rate", per: "t.rate_period", method: "t.interest_method", from_on: isoDay("t.started_on"), until: isoDay("t.due_on"), by: "u.full_name",
    },
    card: (r, k) => {
      const kind = loanRules.facility(r.facility);
      const lent = r.direction === "LENT";
      const yearly = r.per !== "MONTH";
      return {
        reference: r.ref, who: r.party, by: r.by, amount: k.money(r.amount, r.currency),
        hero: amountHero(k.say(["Amount", "Montant"]), k.money(r.amount, r.currency)),
        facts: [
          [["Kind", "Nature"], k.say([kind.en, kind.fr])],
          [lent ? ["Lent to", "Prêté à"] : ["From", "Auprès de"], r.party],
          [["Company", "Société"], r.company],
          [["Interest", "Intérêts"], r.method === "NONE" || !Number(r.rate) ? "" : k.say(yearly ? [`${Number(r.rate)}% a year`, `${Number(r.rate)} % par an`] : [`${Number(r.rate)}% a month`, `${Number(r.rate)} % par mois`])],
          [["Starts on", "Débute le"], k.day(r.from_on)],
          [["Ends on", "Se termine le"], k.day(r.until)],
          [["For", "Pour"], r.purpose],
          [["Asked by", "Demandé par"], r.by],
        ],
      };
    },
  },
  debt_repayment: {
    a: ["a loan repayment", "un remboursement de prêt", "le remboursement de prêt"],
    from:
      "debt_repayment t JOIN debt_engagement l ON l.debt_engagement_id = t.debt_engagement_id LEFT JOIN debt_party p ON p.debt_party_id = l.party_id " +
      "LEFT JOIN treasury_account ta ON ta.treasury_account_id = t.treasury_account_id LEFT JOIN person_seen u ON u.user_id = t.created_by",
    pk: "t.debt_repayment_id",
    cols: {
      ref: "l.doc_number", amount: "t.amount", currency: "l.currency", party: "COALESCE(p.name, l.lender_name)", on: isoDay("t.paid_on"),
      account: "ta.label", against: "t.counterpart_account", note: short("NULLIF(t.note, '')"), by: "u.full_name",
    },
    card: (r, k) => ({
      reference: r.ref, who: r.party, by: r.by, amount: k.money(r.amount, r.currency),
      hero: amountHero(k.say(["Amount", "Montant"]), k.money(r.amount, r.currency)),
      facts: [
        [["Lender or borrower", "Prêteur ou emprunteur"], r.party], [["Loan", "Prêt"], r.ref], [["Date", "Date"], k.day(r.on)],
        [["Received on", "Reçu sur"], r.account], [["Settled against account", "Soldé contre le compte"], r.against], [["Why", "Motif"], r.note], [["Recorded by", "Saisi par"], r.by],
      ],
    }),
  },
  debt_change: {
    a: ["a penalty or a new rate on a loan", "une pénalité ou un nouveau taux sur un prêt", "la pénalité ou le nouveau taux d'un prêt"],
    from:
      "debt_change t JOIN debt_engagement l ON l.debt_engagement_id = t.debt_engagement_id LEFT JOIN debt_party p ON p.debt_party_id = l.party_id " +
      "LEFT JOIN person_seen u ON u.user_id = t.created_by",
    pk: "t.debt_change_id", f: true,
    cols: {
      ref: "l.doc_number", kind: "t.kind", amount: "t.amount", rate: "t.rate", per: "l.rate_period", currency: "l.currency",
      party: "COALESCE(p.name, l.lender_name)", on: isoDay("t.on_day"), note: short("NULLIF(t.note, '')"), by: "u.full_name",
    },
    card: (r, k) => {
      const penalty = r.kind === "PENALTY";
      const yearly = r.per !== "MONTH";
      const rate = penalty || !r.rate ? "" : k.say(yearly ? [`${Number(r.rate)}% a year`, `${Number(r.rate)} % par an`] : [`${Number(r.rate)}% a month`, `${Number(r.rate)} % par mois`]);
      return {
        reference: r.ref, who: r.party, by: r.by, amount: penalty ? k.money(r.amount, r.currency) : rate,
        hero: amountHero(k.say(penalty ? ["Penalty", "Pénalité"] : ["New rate", "Nouveau taux"]), penalty ? k.money(r.amount, r.currency) : rate),
        facts: [
          [["Lender or borrower", "Prêteur ou emprunteur"], r.party], [["Loan", "Prêt"], r.ref],
          [penalty ? ["Date", "Date"] : ["From", "À partir du"], k.day(r.on)], [["Why", "Motif"], r.note], [["Recorded by", "Saisi par"], r.by],
        ],
      };
    },
  },
  cash_count: {
    a: ["a cash count", "un comptage de caisse", "le comptage de caisse"],
    from: "cash_count t LEFT JOIN treasury_account s ON s.treasury_account_id = t.treasury_account_id LEFT JOIN person_seen u ON u.user_id = t.counted_by",
    pk: "t.cash_count_id",
    cols: { ref: "t.doc_number", counted: "t.counted_total", ledger: "t.ledger_balance", gap: "t.difference", currency: "t.currency", account: "s.label", on: isoDay("t.counted_on"), by: "u.full_name", reason: short("NULLIF(t.variance_reason, '')") },
    card: (r, k) => ({
      reference: r.ref, by: r.by, amount: k.money(r.counted, r.currency),
      hero: amountHero(k.say(["Counted", "Compté"]), k.money(r.counted, r.currency)),
      facts: [
        [["Cash box", "Caisse"], r.account],
        [["In the books", "Dans les livres"], k.money(r.ledger, r.currency)],
        [["Difference", "Écart"], Number(r.gap) ? `${Number(r.gap) < 0 ? "-" : "+"}${k.money(Math.abs(Number(r.gap)), r.currency)}` : ""],
        [["Explained by", "Explication"], r.reason],
        [["Counted on", "Compté le"], k.day(r.on)],
        [["Counted by", "Compté par"], r.by],
      ],
    }),
  },
  reconciliation: {
    a: ["a bank reconciliation", "un rapprochement bancaire", "le rapprochement bancaire"],
    from: "reconciliation t LEFT JOIN treasury_account s ON s.treasury_account_id = t.treasury_account_id LEFT JOIN person_seen u ON u.user_id = t.prepared_by",
    pk: "t.reconciliation_id",
    cols: { ref: "t.doc_number", account: "s.label", from_day: isoDay("t.period_start"), to_day: isoDay("t.period_end"), balance: "t.statement_balance", gap: "t.unexplained_difference", currency: "t.currency", by: "u.full_name" },
    card: (r, k) => ({
      reference: r.ref, by: r.by,
      hero: amountHero(k.say(["Statement balance", "Solde du relevé"]), k.money(r.balance, r.currency)),
      facts: [
        [["Account", "Compte"], r.account],
        [["Period", "Période"], k.span(r.from_day, r.to_day)],
        [["Unexplained", "Écart inexpliqué"], Number(r.gap) ? k.money(Math.abs(Number(r.gap)), r.currency) : ""],
        [["Prepared by", "Préparé par"], r.by],
      ],
    }),
  },
  tax_declaration: {
    a: ["a tax declaration", "une déclaration fiscale", "la déclaration fiscale"], f: true,
    from: "tax_declaration t LEFT JOIN corporate_entity ce ON ce.entity_id = t.entity_id", pk: "t.tax_declaration_id",
    cols: { kind: "t.kind", period: "t.period_code", amount: "t.amount_due", due: isoDay("t.due_on"), company: "ce.legal_name" },
    card: (r, k) => ({
      reference: [text(r.kind).replace(/_/g, " "), r.period].filter(has).join(" "), amount: k.money(r.amount, "XAF"),
      hero: amountHero(k.say(["Amount due", "Montant dû"]), k.money(r.amount, "XAF")),
      facts: [[["Period", "Période"], r.period], [["Due", "Échéance"], k.day(r.due)], [["Company", "Société"], r.company]],
    }),
  },

  /* ── procurement ────────────────────────────────────────────────────────── */
  purchase_request: {
    a: ["a purchase request", "une demande d'achat", "la demande d'achat"], f: true,
    from: "purchase_request t LEFT JOIN person_seen u ON u.user_id = t.requested_by", pk: "t.pr_id",
    cols: { ref: "t.doc_number", ...CALLED("purchase_request"), by: "u.full_name", department: "NULLIF(t.department, '')", purpose: short("NULLIF(t.justification, '')") },
    card: (r) => ({
      ...calledBy(r, ["a purchase request", "une demande d'achat", "la demande d'achat"], ["Open the Purchase Request", "Ouvrir la demande d'achat"], true),
      reference: r.ref, by: r.by, facts: [[["For", "Pour"], r.purpose], [["Department", "Service"], r.department], [["Asked by", "Demandé par"], r.by]],
    }),
  },
  purchase_order: {
    a: ["a purchase order", "un bon de commande", "le bon de commande"],
    from: `purchase_order t ${FILE} LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id LEFT JOIN person_seen u ON u.user_id = t.issuer_id`, pk: "t.po_id",
    cols: { ref: "t.doc_number", ...CALLED("purchase_order"), ...FILE_COLS, supplier: "COALESCE(s.name, t.supplier_name)", total: "t.total_ttc", currency: "t.currency", due: isoDay("t.due_on"), by: "u.full_name", unlock: short("NULLIF(t.unlock_reason, '')") },
    card: (r, k, about) => ({
      ...calledBy(r, ["a purchase order", "un bon de commande", "le bon de commande"], ["Open the Purchase Order", "Ouvrir le bon de commande"]),
      reference: r.ref, client: r.supplier, by: r.by, amount: k.money(r.total, r.currency),
      hero: amountHero(k.say(["Total", "Total"]), k.money(r.total, r.currency)),
      facts: [[["Supplier", "Fournisseur"], r.supplier], FILE_FACT(r), [["To pay by", "À payer avant le"], k.day(r.due)], [["Raised by", "Établi par"], r.by], unlocking(about) && [["Why unlock it", "Motif du déverrouillage"], r.unlock]],
    }),
  },
  supplier_invoice: {
    a: ["a supplier invoice", "une facture fournisseur", "la facture fournisseur"], f: true,
    from: `supplier_invoice t ${FILE} LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id`, pk: "t.supplier_invoice_id",
    cols: { ref: "COALESCE(t.doc_number, t.supplier_ref)", ...FILE_COLS, supplier: "s.name", total: "t.amount_ttc", currency: "t.currency", on: isoDay("t.invoice_date"), due: isoDay("t.due_on"), theirs: "t.supplier_ref" },
    card: (r, k) => ({
      reference: r.ref, client: r.supplier, amount: k.money(r.total, r.currency),
      hero: amountHero(k.say(["Total", "Total"]), k.money(r.total, r.currency)),
      facts: [[["Supplier", "Fournisseur"], r.supplier], [["Their number", "Leur numéro"], r.theirs === r.ref ? "" : r.theirs], [["Dated", "Datée du"], k.day(r.on, { year: "always" })], [["To pay by", "À payer avant le"], k.day(r.due)], FILE_FACT(r)],
    }),
  },
  // An advance before the invoice: its receipt says so (SIG-08).
  proforma_advance: {
    a: ["an advance receipt", "un reçu d'avance", "le reçu d'avance"],
    from: `advance t ${CLIENT} LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`, pk: "t.advance_id",
    cols: { ref: "t.doc_number", client: "c.name", amount: "t.amount", on: isoDay("t.received_on"), file: "d.ref" },
    card: (r, k) => ({
      reference: r.ref, client: r.client, amount: k.money(r.amount, "XAF"),
      hero: amountHero(k.say(["Advance received", "Avance reçue"]), k.money(r.amount, "XAF")),
      facts: [[["Client", "Client"], r.client], [["Received on", "Reçu le"], k.day(r.on)], [["File", "Dossier"], r.file]],
    }),
  },
  goods_received_note: {
    a: ["a goods received note", "un bon de réception", "le bon de réception"],
    from:
      "goods_received_note t LEFT JOIN purchase_order p ON p.po_id = t.po_id LEFT JOIN supplier_master s ON s.supplier_id = p.supplier_id " +
      "LEFT JOIN person_seen u ON u.user_id = t.received_by",
    pk: "t.grn_id",
    cols: { ref: "t.doc_number", supplier: "COALESCE(s.name, p.supplier_name)", order_no: "p.doc_number", on: isoDay("t.received_on"), by: "u.full_name", note: short("NULLIF(t.note, '')") },
    card: (r, k) => ({
      reference: r.ref, client: r.supplier, by: r.by,
      facts: [[["Supplier", "Fournisseur"], r.supplier], [["Order", "Commande"], r.order_no], [["Received on", "Reçu le"], k.day(r.on)], [["Received by", "Reçu par"], r.by], [["Note", "Note"], r.note]],
    }),
  },

  /* ── warehouse and fleet: what has happened, approved on paper (SIG-08) ─── */
  grn: {
    a: ["a warehouse receipt", "une réception en entrepôt", "la réception en entrepôt"], f: true,
    from: `grn_inbound t ${FILE} LEFT JOIN purchase_order p ON p.po_id = t.po_id LEFT JOIN warehouse_location w ON w.location_id = t.putaway_location`,
    pk: "t.grn_inbound_id",
    cols: {
      ref: "t.doc_number", ...FILE_COLS, order_no: "p.doc_number", quality: "t.qa_status", on: isoDay("t.created_at::date"), place: SLOT,
      lines: "(SELECT count(*) FROM grn_line g WHERE g.grn_inbound_id = t.grn_inbound_id)",
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client,
      facts: [
        FILE_FACT(r), [["Order", "Commande"], r.order_no], [["Received on", "Reçu le"], k.day(r.on)],
        [["Quality check", "Contrôle qualité"], words(QUALITY, r.quality, k)], [["Put away in", "Rangé en"], r.place], [["Items", "Articles"], r.lines],
      ],
    }),
  },
  cycle_count_sheet: {
    a: ["a stock count", "un comptage de stock", "le comptage de stock"],
    from: "cycle_count t LEFT JOIN warehouse_location w ON w.location_id = t.location_id LEFT JOIN person_seen u ON u.user_id = t.counted_by",
    pk: "t.cycle_count_id",
    cols: { ref: "t.doc_number", place: SLOT, by: "u.full_name", on: isoDay("t.created_at::date") },
    card: (r, k) => ({
      reference: r.ref, by: r.by,
      facts: [[["Location", "Emplacement"], r.place], [["Counted on", "Compté le"], k.day(r.on)], [["Counted by", "Compté par"], r.by]],
    }),
  },
  trip_sheet: {
    a: ["a trip sheet", "une feuille de route", "la feuille de route"], f: true,
    from: `fleet_dispatch t ${FILE} LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id LEFT JOIN staff_seen e ON e.employee_id = t.driver_employee_id`,
    pk: "t.fleet_dispatch_id",
    cols: {
      ref: "t.doc_number", ...FILE_COLS, vehicle: "v.registration", driver: "e.full_name", out: instant("t.check_out_at"), back: instant("t.check_in_at"),
      distance: "CASE WHEN t.odometer_in >= t.odometer_out THEN t.odometer_in - t.odometer_out END",
    },
    card: (r, k) => ({
      reference: r.ref, client: r.client,
      facts: [
        [["Vehicle", "Véhicule"], r.vehicle], [["Driver", "Chauffeur"], r.driver], FILE_FACT(r),
        [["Out", "Départ"], k.moment(r.out)], [["Back", "Retour"], k.moment(r.back)], [["Distance", "Distance"], has(r.distance) ? `${k.number(r.distance)} km` : ""],
      ],
    }),
  },
  work_order: {
    a: ["a work order", "un ordre de réparation", "l'ordre de réparation"],
    from: `work_order t LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`,
    pk: "t.work_order_id",
    cols: { ref: "t.doc_number", vehicle: "v.registration", work: short("NULLIF(t.description, '')"), cost: "t.cost", opened: isoDay("t.opened_on"), closed: isoDay("t.closed_on"), file: "d.ref" },
    card: (r, k) => ({
      reference: r.ref, amount: k.money(r.cost, "XAF"),
      hero: amountHero(k.say(["Cost", "Coût"]), k.money(r.cost, "XAF")),
      facts: [
        [["Vehicle", "Véhicule"], r.vehicle], [["Work", "Travaux"], r.work], [["Opened on", "Ouvert le"], k.day(r.opened)],
        [["Done on", "Terminé le"], k.day(r.closed)], [["File", "Dossier"], r.file],
      ],
    }),
  },

  /* ── master data ────────────────────────────────────────────────────────── */
  party_change: {
    a: ["a record change", "une modification de fiche", "la modification de fiche"], f: true,
    from: "party_change_request t LEFT JOIN person_seen u ON u.user_id = t.requested_by", pk: "t.change_request_id",
    cols: { kind: "t.party_kind", change: "t.summary", change_fr: "t.summary_fr", by: "u.full_name", reason: short("NULLIF(t.reason, '')"), at: instant("t.requested_at") },
    card: (r, k) => ({
      by: r.by, at: r.at,
      // It has no number: what it changes is what names it in the bell.
      line: (k.lang === "fr" && r.change_fr) || r.change,
      facts: [[["Change", "Modification"], (k.lang === "fr" && r.change_fr) || r.change], [["Record", "Fiche"], words(PARTY, r.kind, k)], [["Why", "Motif"], r.reason], [["Asked by", "Demandé par"], r.by]],
    }),
  },
  client: {
    a: ["a client", "un client", "le client"],
    from: "client_master t LEFT JOIN person_seen u ON u.user_id = t.relationship_manager_user_id", pk: "t.client_id",
    cols: { ref: "t.ref", client: "t.name", city: "NULLIF(t.city, '')", manager: "u.full_name", phone: "NULLIF(t.phone, '')", email: "NULLIF(t.email, '')" },
    card: (r) => ({
      reference: r.ref, client: r.client,
      facts: [[["Client", "Client"], r.client], [["City", "Ville"], r.city], [["Account manager", "Chargé de clientèle"], r.manager]],
      contact: { phone: r.phone, email: r.email },
    }),
  },

  // A client's question on their file (MOD-31), from the portal or by phone.
  q_ticket: {
    a: ["a client's query", "une question de client", "la question du client"], f: true, go: ["Open the Query", "Ouvrir la question"],
    from: `q_ticket t ${FILE} LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = t.milestone_instance_id`, pk: "t.q_ticket_id",
    cols: { title: "t.subject", file: "d.ref", client: "c.name", stage: "mi.label_en", stage_fr: "mi.label" },
    card: (r, k) => ({
      title: r.title, client: r.client, reference: r.file,
      facts: [[["Subject", "Objet"], r.title], [["Client", "Client"], r.client], [["Stage", "Étape"], (k.lang === "en" && r.stage) || r.stage_fr]],
    }),
  },

  /* ── people ─────────────────────────────────────────────────────────────── */
  leave_allowance: {
    a: ["a leave request", "une demande de congé", "la demande de congé"], f: true,
    from: "leave_request t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id LEFT JOIN leave_type lt ON lt.leave_type_id = t.leave_type_id",
    pk: "t.leave_request_id",
    cols: {
      kind: "t.kind", status: "t.status", person: "e.full_name", type: "lt.name", from_day: isoDay("t.starts_on"), to_day: isoDay("t.ends_on"),
      days: "t.days", reason: short("NULLIF(t.reason, '')"), decision: short("NULLIF(t.decision_note, '')", 500),
    },
    card: (r, k) => ({
      noun: r.kind === "mission" ? { a: ["a mission request", "une demande de mission", "la demande de mission"], f: true } : null,
      who: r.person, variant: r.status, reason: r.decision,
      hero: when(r.from_day, r.to_day, k.count(r.days, ["working day", "working days"], ["jour ouvré", "jours ouvrés"]), k),
      facts: [[["For", "Pour"], r.person], [["Type", "Type"], r.type], [["Reason given", "Motif indiqué"], r.reason]],
    }),
  },
  hr_contract: {
    a: ["an employment contract", "un contrat de travail", "le contrat de travail"],
    from: "hr_contract t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id", pk: "t.hr_contract_id",
    // Never the salary, which the contract also carries.
    cols: { ref: "t.doc_number", person: "e.full_name", job: "NULLIF(t.job_title, '')", from_day: isoDay("t.effective_on"), to_day: isoDay("t.end_on"), trial: isoDay("t.probation_ends_on"), status: "t.status" },
    card: (r, k) => ({
      reference: r.ref, who: r.person, variant: r.status,
      facts: [[["Employee", "Employé"], r.person], [["Job", "Poste"], r.job], [["Starts", "Début"], k.day(r.from_day, { year: "always" })], [["Ends", "Fin"], k.day(r.to_day, { year: "always" })], [["Trial period ends", "Fin de la période d'essai"], k.day(r.trial, { year: "always" })]],
    }),
  },
  hr_query: {
    a: ["a query", "une demande d'explication", "la demande d'explication"], f: true, private: true,
    from: "hr_query t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id", pk: "t.hr_query_id",
    cols: { person: "e.full_name", due: instant("t.due_at") },
    card: (r, k) => ({ who: r.person, due: r.due, facts: [[["Employee", "Employé"], r.person], [["Answer by", "Répondre avant"], k.moment(r.due)]] }),
  },
  hr_sanction: {
    a: ["a disciplinary decision", "une décision disciplinaire", "la décision disciplinaire"], f: true, private: true,
    from: "hr_sanction t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id", pk: "t.hr_sanction_id",
    cols: { person: "e.full_name" },
    card: (r) => ({ who: r.person, facts: [[["Employee", "Employé"], r.person]] }),
  },
  salary_advance_request: {
    a: ["a salary advance", "une avance sur salaire", "l'avance sur salaire"], f: true, private: true,
    from: "salary_advance_request t", pk: "t.salary_advance_request_id",
    cols: { ref: "t.doc_number", person: "t.employee_name", on: isoDay("t.requested_on") },
    card: (r, k) => ({ reference: r.ref, who: r.person, facts: [[["Employee", "Employé"], r.person], [["Asked on", "Demandée le"], k.day(r.on)]] }),
  },
  payroll_run: {
    a: ["a payroll", "une paie", "la paie"], f: true, private: true,
    from: "payroll_run t LEFT JOIN corporate_entity ce ON ce.entity_id = t.entity_id", pk: "t.payroll_run_id",
    cols: { period: "t.period_code", company: "ce.legal_name" },
    card: (r) => ({ reference: r.period, title: r.period, facts: [[["Month", "Mois"], r.period], [["Company", "Société"], r.company]] }),
  },
  employee: {
    a: ["an employee record", "une fiche employé", "la fiche employé"], f: true,
    from: "employee t", pk: "t.employee_id",
    cols: { person: "t.full_name", staff: "t.staff_no", job: "NULLIF(t.job_title, '')" },
    card: (r) => ({ who: r.person, facts: [[["Employee", "Employé"], r.person], [["Job", "Poste"], r.job], [["Staff number", "Matricule"], r.staff]] }),
  },
  applicant: {
    a: ["a candidate", "un candidat", "le candidat"],
    from: "job_applicant t LEFT JOIN vacancy v ON v.vacancy_id = t.vacancy_id", pk: "t.applicant_id",
    cols: { person: "t.full_name", job: "v.title", years: "t.experience_years", phone: "NULLIF(t.phone, '')", email: "NULLIF(t.email, '')" },
    card: (r, k) => ({
      who: r.person, title: r.job,
      facts: [[["Candidate", "Candidat"], r.person], [["Role", "Poste"], r.job], [["Experience", "Expérience"], k.count(r.years, ["year", "years"], ["an", "ans"])]],
      contact: { name: r.person, phone: r.phone, email: r.email },
    }),
  },
  training: {
    a: ["a training", "une formation", "la formation"], f: true,
    from: "training t", pk: "t.training_id",
    cols: { title: "t.title", start: `COALESCE(${instant("t.starts_at")}, ${isoDay("t.scheduled_on")})`, finish: instant("t.ends_at"), place: "NULLIF(t.location, '')", trainer: "NULLIF(t.facilitator, '')", link: "NULLIF(t.join_url, '')" },
    card: (r, k) => ({
      title: r.title, start: r.start,
      hero: when(r.start, r.finish, r.place, k),
      facts: [[["Trainer", "Formateur"], r.trainer], joinFact(r.link)],
    }),
  },

  attendance: {
    a: ["a clock-in", "un pointage", "le pointage"],
    from: "attendance_log t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id", pk: "t.attendance_id",
    cols: { person: "e.full_name", at: instant("t.clock_in_at"), out: instant("t.clock_out_at"), metres: "t.distance_m" },
    card: (r, k) => ({
      who: r.person, at: r.at,
      facts: [
        [["Employee", "Employé"], r.person], [["Clocked in", "Arrivée"], k.moment(r.at)], [["Clocked out", "Départ"], k.moment(r.out)],
        [["Distance from the site", "Distance du site"], Number(r.metres) > 0 ? `${k.number(r.metres, 0)} m` : ""],
      ],
    }),
  },

  /* ── my workspace ───────────────────────────────────────────────────────── */
  task: {
    a: ["a task", "une tâche", "la tâche"], f: true,
    from:
      "task t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id " +
      "LEFT JOIN person_seen a ON a.user_id = t.assigned_to LEFT JOIN person_seen u ON u.user_id = t.created_by",
    pk: "t.task_id",
    cols: { title: "t.title", note: short("NULLIF(t.description, '')"), due: instant("t.due_at"), priority: "t.priority", file: "d.ref", client: "c.name", assignee: "a.full_name", author: "u.full_name" },
    card: (r, k) => ({
      title: r.title, due: r.due, reference: r.file, client: r.client,
      facts: [
        [["Due", "Échéance"], k.moment(r.due)], [["Priority", "Priorité"], words(PRIORITY, r.priority, k)], [["What to do", "À faire"], r.note],
        FILE_FACT(r), [["Done by", "Confiée à"], r.assignee], [["Created by", "Créée par"], r.author],
      ],
    }),
  },
  meeting: {
    a: ["a meeting", "une réunion", "la réunion"], f: true,
    from:
      "meeting t LEFT JOIN lead l ON l.lead_id = t.lead_id LEFT JOIN client_master c ON c.client_id = t.client_id " +
      "LEFT JOIN person_seen u ON u.user_id = t.organiser_id",
    pk: "t.meeting_id",
    cols: { title: "t.subject", start: instant("t.scheduled_at"), place: "NULLIF(t.location, '')", company: "COALESCE(c.name, NULLIF(l.company_name, ''), l.contact_name)", organiser: "u.full_name" },
    card: (r, k) => ({
      title: r.title, client: r.company, start: r.start,
      hero: when(r.start, null, r.place, k),
      facts: [[["With", "Avec"], r.company], [["Organised by", "Organisé par"], r.organiser]],
    }),
  },
  calendar_event: {
    a: ["an event", "un événement", "l'événement"],
    from: "calendar_event t LEFT JOIN person_seen u ON u.user_id = t.created_by", pk: "t.calendar_event_id",
    cols: { title: "t.title", start: instant("t.start_at"), finish: instant("t.end_at"), all_day: "t.all_day", place: "NULLIF(t.location, '')", note: short("NULLIF(t.description, '')"), author: "u.full_name" },
    card: (r, k) => ({
      title: r.title, start: r.start,
      hero: when(r.start, r.finish, r.place, k, r.all_day === true || r.all_day === "true"),
      facts: [[["Note", "Note"], r.note], [["Organised by", "Organisé par"], r.author]],
    }),
  },

  /* ── access ─────────────────────────────────────────────────────────────── */
  role: {
    a: ["a role", "un rôle", "le rôle"],
    from: "role t", pk: "t.role_id",
    cols: { name: "t.name" },
    card: (r) => ({ title: r.name, facts: [[["Role", "Rôle"], r.name]] }),
  },
  permission: {
    a: ["an access right", "un droit d'accès", "le droit d'accès"],
    from: "permission t JOIN role r ON r.role_id = t.role_id", pk: "t.permission_id",
    cols: { name: "r.name" },
    card: (r) => ({ title: r.name, facts: [[["Role", "Rôle"], r.name]] }),
  },
  user_capability: {
    a: ["an authority", "une autorité", "l'autorité"], f: true,
    from: "app_user t", pk: "t.user_id",
    cols: { name: "COALESCE(NULLIF(t.full_name, ''), t.email::text)" },
    card: (r) => ({ who: r.name, title: r.name, facts: [[["User", "Utilisateur"], r.name]] }),
  },

  field_visibility: {
    a: ["a hidden field", "un champ masqué", "le champ masqué"],
    from: "field_visibility t JOIN role r ON r.role_id = t.role_id", pk: "t.field_visibility_id",
    cols: { name: "r.name" },
    card: (r) => ({ title: r.name, facts: [[["Role", "Rôle"], r.name]] }),
  },

  /* ── fleet, documents, mail, support ────────────────────────────────────── */
  email_connection: {
    a: ["a mailbox", "une boîte aux lettres", "la boîte aux lettres"], f: true,
    from: "email_connection t", pk: "t.email_connection_id",
    cols: { address: "t.email_address::text" },
    card: (r) => ({ title: r.address, facts: [[["Mailbox", "Boîte aux lettres"], r.address]] }),
  },
  mail_send_point: {
    a: ["a sending address", "une adresse d'envoi", "l'adresse d'envoi"], f: true,
    from: "mail_send_point t", pk: "t.send_point_key",
    cols: { en: "t.label_en", fr: "t.label_fr" },
    card: (r, k) => ({ title: k.lang === "fr" ? r.fr : r.en, facts: [[["What is sent", "Ce qui est envoyé"], k.lang === "fr" ? r.fr : r.en]] }),
  },
  vehicle: {
    a: ["a vehicle", "un véhicule", "le véhicule"],
    from: "vehicle t", pk: "t.vehicle_id",
    cols: { plate: "t.registration" },
    card: (r) => ({ reference: r.plate, title: r.plate, facts: [[["Vehicle", "Véhicule"], r.plate]] }),
  },
  incident: {
    a: ["an incident", "un incident", "l'incident"],
    from: "fleet_incident t LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id LEFT JOIN staff_seen e ON e.employee_id = t.driver_employee_id", pk: "t.fleet_incident_id",
    cols: { plate: "v.registration", driver: "e.full_name", at: instant("t.occurred_at"), what: short("NULLIF(t.description, '')") },
    card: (r, k) => ({ reference: r.plate, title: r.plate, facts: [[["Vehicle", "Véhicule"], r.plate], [["Driver", "Chauffeur"], r.driver], [["Happened on", "Survenu le"], k.moment(r.at)], [["What happened", "Ce qui s'est passé"], r.what]] }),
  },
  document_vault: {
    a: ["a document", "un document", "le document"],
    from: `document_vault t ${CLIENT} LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`, pk: "t.doc_id",
    cols: { title: "COALESCE(NULLIF(t.title, ''), t.original_name, t.doc_type)", party: "COALESCE(c.name, s.name)", ends: isoDay("t.expires_on"), file: "d.ref" },
    card: (r, k) => ({ title: r.title, client: r.party, facts: [[["Document", "Document"], r.title], [["Belongs to", "Rattaché à"], r.party], [["Expires", "Expire le"], k.day(r.ends, { year: "always" })], [["File", "Dossier"], r.file]] }),
  },
  // One of the company's own documents in Learning: its name in the reader's language.
  reference: {
    a: ["a document", "un document", "le document"],
    from: "reference_document t", pk: "t.document_id",
    cols: { en: "COALESCE(t.title_en, t.title_fr)", fr: "COALESCE(t.title_fr, t.title_en)" },
    card: (r, k) => ({ title: k.lang === "fr" ? r.fr : r.en, facts: [[["Document", "Document"], k.lang === "fr" ? r.fr : r.en]] }),
  },
  // Somebody was asked to read a text of Learning.
  reading_request: {
    a: ["a request to read", "une demande de lecture", "la demande de lecture"], f: true,
    from: "reading_request t", pk: "t.request_id",
    cols: { en: "COALESCE(t.title_en, t.title_fr)", fr: "COALESCE(t.title_fr, t.title_en)", due: isoDay("t.due_on") },
    card: (r, k) => ({ title: k.lang === "fr" ? r.fr : r.en, facts: [[["Document", "Document"], k.lang === "fr" ? r.fr : r.en], [["To read by", "À lire avant le"], k.day(r.due)]] }),
  },
  email_thread: {
    a: ["an email conversation", "une conversation", "la conversation"], f: true,
    from: "email_thread t", pk: "t.email_thread_id",
    cols: { title: "NULLIF(t.subject, '')" },
    card: (r) => ({ title: r.title, facts: [[["Subject", "Objet"], r.title]] }),
  },
};

/** A day tile with its hours, and the place under them. */
function when(start, finish, note, k, allDay = false) {
  const tile = k.tile(start, finish, { allDay });
  return tile ? { kind: "when", ...tile, note: text(note) } : null;
}

/** A meeting link is a link; anything else typed in that box is shown as typed. */
function joinFact(link) {
  const href = /^https:\/\/\S+$/i.test(text(link)) ? text(link) : "";
  return [["Join online", "Rejoindre en ligne"], text(link), href];
}

/** The SELECT for one entry. Exported for the schema test. */
function buildSql(entry) {
  const cols = Object.entries(entry.cols).map(([alias, expr]) => `${expr} AS "${alias}"`);
  return `SELECT ${cols.join(", ")} FROM ${entry.from} WHERE ${entry.pk} = $1 LIMIT 1`;
}

/** The registry type a reference reads. The same row under another name. */
const SAME = { iam_role: "role", final_invoice: "invoice", proforma: "invoice", pro_forma: "quotation", leave_request: "leave_allowance", employment_contract: "hr_contract",
  goods_received: "goods_received_note", bank_reconciliation: "reconciliation", cash_count_sheet: "cash_count", reconciliation_statement: "dossier_reconciliation" };
const typeOf = (type) => SAME[type] || type;

/**
 * The record behind an alert as plain JSON, or null when there is nothing to
 * read (no reference, an unlisted type, a deleted row, a failed lookup).
 */
async function read(client, entityRef) {
  const parsed = parseRef(entityRef);
  if (!parsed) return null;
  const type = typeOf(parsed.type);
  const entry = REGISTRY[type];
  if (!entry || !UUID.test(parsed.id) || !client || typeof client.query !== "function") return null;
  return guarded(client, async () => {
    const out = await client.query(buildSql(entry), [parsed.id]);
    const row = out && out.rows && out.rows[0];
    return row ? { type, row } : null;
  });
}

const EMPTY = { reference: "", client: "", who: "", facts: [], hero: null, contact: null };

/** The record laid out in one language. A record that cannot be laid out is a mail without facts. */
function card(record, k, about = {}) {
  const entry = record && REGISTRY[record.type];
  if (!entry) return { ...EMPTY };
  const laid = entry.card(record.row || {}, k, about || {});
  return {
    ...EMPTY,
    ...laid,
    facts: (laid.facts || []).filter((f) => f && has(f[1])).map(([label, value, href]) => ({ label: k.say(label), value: String(value).trim(), ...(href ? { href } : {}) })),
  };
}

/** Records that are only ever named, never laid out. */
const NAMED = {
  compliance_received: { a: ["a compliance document", "un document de conformité", "le document de conformité"] },
  soft_delete: { a: ["a restore request", "une demande de restauration", "la demande de restauration"], f: true },
};

/** A decision named by its module (decisions.js `label`) where the record's own noun would mislead. */
const DECISIONS = {
  "Held punch": { a: ["a held clock-in", "un pointage en attente", "le pointage"] },
  "Costing unlock request": { a: ["a request to unlock a costing", "une demande de déverrouillage d'un chiffrage", "le chiffrage"], f: true, go: ["Open the Costing", "Ouvrir le chiffrage"] },
  "New costing version": { a: ["a new version of a costing", "une nouvelle version d'un chiffrage", "le chiffrage"], f: true, go: ["Open the Costing", "Ouvrir le chiffrage"] },
  "Purchase order unlock request": { a: ["a request to unlock a purchase order", "une demande de déverrouillage d'un bon de commande", "le bon de commande"], f: true, go: ["Open the Purchase Order", "Ouvrir le bon de commande"] },
};

/** What to call the record: "a cash request", "une demande de décaissement", and its French gender. */
function nounOf(entityRef, label = null) {
  if (label && DECISIONS[label]) return DECISIONS[label];
  const parsed = parseRef(entityRef);
  const type = parsed && typeOf(parsed.type);
  return (type && (REGISTRY[type] || NAMED[type])) || null;
}
const isPrivate = (entityRef) => {
  const parsed = parseRef(entityRef);
  const entry = parsed && REGISTRY[typeOf(parsed.type)];
  return Boolean(entry && entry.private);
};

module.exports = { REGISTRY, SAME, DECISIONS, ASKED_BY, SLOT, buildSql, read, card, nounOf, isPrivate };
