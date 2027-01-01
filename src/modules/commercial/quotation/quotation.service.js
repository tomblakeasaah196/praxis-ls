/**
 * Quotation (MOD-27) — the priced offer between opportunity and final invoice.
 * Lifecycle: createDraft → updateDraft → approve (number+signature) → send → accept (→ can
 * convert into a final-invoice DRAFT from its lines) / reject / expire. Totals
 * recomputed on every edit; VAT rate from tenant settings. All SQL is in the repo.
 *
 * Meeting 6, PR 4 added three things:
 *
 *   · FROM A COSTING IN ONE CLICK (G1) — `fromCostingPreview` / `createFromCosting`
 *     price a costing (quotation.pricing: débours at cost, the supplier's VAT
 *     included; services at cost until Sales types a price; own costs not
 *     billed, named, and held against the margin) and open a DRAFT.
 *   · THE REQUEST IT ANSWERS — `quote_request_id`, picked by staff (or found
 *     through an opportunity from before the lean revamp, whose request 14512
 *     made); the portal's request page reads it. Since the revamp it is the one
 *     link: sending the quotation moves the request to Quoted, and accepting it
 *     wins the request (`quotation.accepted:win-request`).
 *   · THE CLIENT'S ANSWER — `accept` takes who at the client accepted, and
 *     `decline` records their reason (portal_quotation.service drives both,
 *     through the signature programme exactly as proposals do — G4).
 *
 * Every write runs through `atomically`, not a raw BEGIN/COMMIT: the one-click
 * path creates the quotation inside its own transaction, and a raw COMMIT in
 * here would commit that transaction half-made.
 */
"use strict";

const { quotation: shared, lineMoney, rounding: { round } } = require("@praxis/shared");
const repo = require("./quotation.repo");
const events = require("./quotation.events");
const rules = require("./quotation.rules");
const pricing = require("./quotation.pricing");
const familyPrice = require("./quotation.family-price");
const { assertTransition, computeTotals, normaliseFamilyOrder, COSTING_QUOTABLE, assertLanguage, assertOutput, assertParty, marginSettingOf } = rules;
const quotationSections = require("./quotation.sections");
const quotationDoc = require("./quotation.document");
const proForma = require("./quotation.pro-forma");
const finalInvoice = require("../../finance/final_invoice/final_invoice.service");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const paperLanguage = require("../../../services/documents/paper-language");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const { paperSignature, REPLACED } = require("../../operations/_shared/paper-signature");
const { getRule, getSetting } = require("../../../shared/config/settings");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { companySalesVat } = require("../../../shared/finance/sales-vat");
const { vatOn, asChosen, reasonRequired } = require("../../../shared/finance/line-vat");
const { catalogueItems, withNature, assertBilled, assertAtCost } = require("../../../shared/finance/billed-charges");
const { assertOffered } = require("../../../shared/finance/retired-charges");
const { decimalsOf, decimalsTable } = require("../../../shared/finance/currency-decimals");
const { francsOrNull } = require("../../../shared/finance/foreign-currency");
const inFrancs = require("../../../shared/finance/quotation-in-francs");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "quotation:" + id;

/** Every invoice is issued in the ledger's currency (`invoice.currency` has no other writer). */
const INVOICE_CURRENCY = "XAF";

async function vatRate(client) { return getRule(client, "finance", "vat", "rate_percent", 19.25); }

/* ── the default margin (SET-08) ──────────────────────────────────────────
 *
 * The setting `commercial.quotation`: a switch and a percentage. Nothing prices
 * from it since 17/12/2026 (E2E-08, `targetMargin` below); it is still stored
 * and readable. Read with MOD-27 `view`; changed with MOD-27 `approve`. The write goes through the settings hub's own `put`, so it
 * is validated by setting.rules, version-bumped and audited like any other
 * setting write.
 */
const MARGIN_SECTION = "commercial";
const MARGIN_KEY = "quotation";

/** The margin setting, normalised: `{ enabled, target_margin_percent }`. Never null. */
async function readSettings(client) {
  return marginSettingOf(await getSetting(client, MARGIN_SECTION, MARGIN_KEY, null));
}

/** Save the margin setting. `data` is the shared `quotation.commercialSettings` shape. */
async function saveSettings(client, { data, actor = {} }) {
  const settingService = require("../../security/setting/setting.service");
  const value = { enabled: data.enabled === true, target_margin_percent: Number(data.target_margin_percent) };
  await settingService.put(client, { section: MARGIN_SECTION, key: MARGIN_KEY, value, actor });
  return readSettings(client);
}

/**
 * The margin a quotation priced from a costing applies: none (owner,
 * 17/12/2026, E2E-08: "No default. Let us be able to set the individual lines
 * ourselves"). Every line starts at what the costing says; Sales types the
 * prices and the worksheet shows the margin as they type. The old setting is
 * kept, unread, so nothing stored is lost.
 */
async function targetMargin() {
  return 0;
}

/* ── the standard terms (Quotation Settings, owner 17/12/2026) ──────────────
 *
 * `commercial.quotation_terms`: { terms_en, terms_fr }. A new quotation starts
 * with the one in its language; Sales may change it on that quotation.
 */
const TERMS_KEY = "quotation_terms";

async function readTerms(client) {
  const v = await getSetting(client, MARGIN_SECTION, TERMS_KEY, null);
  const o = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  const text = (x) => (typeof x === "string" && x.trim() ? x : null);
  return { terms_en: text(o.terms_en), terms_fr: text(o.terms_fr) };
}

async function saveTerms(client, { data, actor = {} }) {
  const settingService = require("../../security/setting/setting.service");
  const value = { terms_en: data.terms_en || null, terms_fr: data.terms_fr || null };
  await settingService.put(client, { section: MARGIN_SECTION, key: TERMS_KEY, value, actor });
  return readTerms(client);
}

const termsIn = (std, language) => (language === "FR" ? std.terms_fr : std.terms_en);

/**
 * What the quotation's lines may say, against the catalogue as it is now:
 *
 *   one nature per charge everywhere (E2E-09, owner 17/12/2026): a line that
 *   names a catalogue charge is a disbursement exactly when the catalogue says
 *   so, as on the costing sheet; only a line typed freely chooses its own;
 *   nothing a client is never billed (E2E-75);
 *   a disbursement priced at what it cost us (QUO-04).
 *
 * Checked when the lines are saved, and again before the quotation is approved
 * and before it goes out: a draft can wait while the catalogue changes.
 */
async function checkedLines(client, lines, { currency = "XAF" } = {}) {
  const items = await catalogueItems(client, lines);
  const known = withNature(lines, items);
  assertBilled(known, items);
  assertAtCost(known, { currency });
  return known;
}

const given = (v) => v !== null && v !== undefined && v !== "";

/**
 * The lines as they are given, and the quotation's totals. Each keeps its
 * amount, whole in the quotation's currency (15810): the figure the totals add,
 * the client signs and the invoice bills. It is worked out here, never taken
 * from the caller. In a family sold at one price it is the line's share of it
 * (quotation.family-price.js); `was`, the lines before, comes with a save that
 * did not mention the family prices.
 */
async function writeLines(client, id, lines, { currency = "XAF", was = null } = {}) {
  const decimals = await decimalsOf(client, currency);
  await repo.deleteLines(client, id);
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const passedOn = l.is_disbursement === true;
    const money = {
      qty: l.qty || 1, unit_price: round(l.unit_price, 2), is_disbursement: passedOn,
      supplier_vat_amount: passedOn && given(l.supplier_vat_amount) ? lineMoney.supplierVatOf(l, decimals) : null,
    };
    await repo.insertLine(client, {
      quotation_id: id, dictionary_item_id: l.dictionary_item_id || null, label: l.label || "Line",
      ...money, line_ht: lineMoney.lineAmount(money, decimals),
      unit_cost: given(l.unit_cost) ? Number(l.unit_cost) : null,
      tax_code_id: passedOn ? null : l.tax_code_id || null,
      // Why it carries no VAT, for its approver: never printed (15855).
      vat_reason: passedOn ? null : String(l.vat_reason ?? "").trim() || null,
      // container_type_ref_id (0663): which box the line was priced for, carried
      // through from the costing sheet so the quote says what it is quoting.
      container_type_ref_id: l.container_type_ref_id || null,
      client_heading: headingOf(l), line_no: i + 1,
    });
  }
  const written = await familyPrice.hold(client, await repo.get(client, id), { decimals, was });
  const totals = computeTotals(written, { vatRate: await vatRate(client), decimals });
  return repo.update(client, id, { total_ht: totals.total_ht, total_ttc: totals.total_ttc });
}

/**
 * New lines for a draft, held to the catalogue first. `kept`: the lines whose
 * charges stay allowed when the catalogue has retired them since (QUO-03).
 *
 * A service that does not mention its VAT starts with its charge's, as one added
 * on the screen does (E2E-10): no VAT is always somebody's choice.
 */
async function replaceLines(client, id, input, { currency = "XAF", was = null, kept = [], entityId = null } = {}) {
  await assertOffered(client, input, { kept });
  const known = (await checkedLines(client, input, { currency })).map(lineMoney.atCost);
  const lines = known.map((l) => (l.tax_code_id === undefined ? l : asChosen(l)));
  return writeLines(client, id, (await vatOn(client, lines, { entityId })).said(lines), { currency, was });
}

/** A draft's own lines and totals, worked out again as its currency writes them. */
const restate = async (client, id, { currency }) => writeLines(client, id, await repo.listLines(client, id), { currency });

/**
 * The request a quotation answers. An explicit pick wins, and must belong to
 * the quotation's client (a request with no client yet — a prospect — is
 * allowed: the quotation is what ties them together). Without one, the
 * request the opportunity was converted from.
 */
async function resolveQuoteRequest(client, { quoteRequestId, opportunityId, clientId }) {
  if (quoteRequestId) {
    const qr = await repo.quoteRequestHead(client, quoteRequestId);
    if (!qr) throw new AppError("QUOTE_REQUEST_NOT_FOUND", "That quote request does not exist", 422);
    if (clientId && qr.client_id && qr.client_id !== clientId) {
      throw new AppError("QUOTE_REQUEST_OTHER_CLIENT", "That quote request belongs to another client", 422);
    }
    return qr.quote_request_id;
  }
  return opportunityId ? repo.quoteRequestForOpportunity(client, opportunityId) : null;
}

/** The request, with what Your Needs and the template pick read from it. */
async function requestFull(client, id) {
  if (!id) return null;
  const { rows } = await client.query(
    `SELECT qr.*, COALESCE(st.name_en, st.name_fr) AS service_name_en, COALESCE(st.name_fr, st.name_en) AS service_name_fr
       FROM quote_request qr LEFT JOIN service_type st ON st.service_type_id = qr.service_type_id
      WHERE qr.quote_request_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** A company row named by a caller: it must exist, and a merged one files on its keeper. */
async function resolveLead(client, leadId) {
  if (!leadId) return null;
  const lead = await repo.leadHead(client, leadId);
  if (!lead) throw new AppError("LEAD_NOT_FOUND", "That company does not exist", 422, { lead_id: ["no such company"] });
  return lead.merged_into_lead_id ? repo.leadHead(client, lead.merged_into_lead_id) : lead;
}

/**
 * A quotation answers a request of ITS OWN company (E2E-45). A screen that had
 * the wrong company open sent one company's `lead_id` with another's request:
 * the price would have gone to the wrong company, and its acceptance won the
 * other one's deal. Two rows of one client are one company, and so is a row
 * merged into another.
 */
async function assertSameCompany(client, { requestLeadId, lead }) {
  if (!requestLeadId || !lead) return;
  const own = await resolveLead(client, requestLeadId);
  if (!own || own.lead_id === lead.lead_id) return;
  if (own.client_id && own.client_id === lead.client_id) return;
  throw new AppError(
    "QUOTE_REQUEST_OTHER_COMPANY",
    `That request is from ${own.company_name || "another company"}, and this quotation is for ${lead.company_name || "a different one"}. Open the request on its own company and quote from there.`,
    422,
    { quote_request_id: ["from another company"] },
  );
}

/**
 * Create a DRAFT. Since the lean revamp (PR 4) a quotation is the one priced
 * document: it names the client or the prospect's company row (`lead_id`), its
 * sections are copied from the template for the request's service (else the
 * default), Your Needs is prefilled from the request and the latest discovery,
 * and it prints as a Full Proposal unless told otherwise.
 *
 * `opportunity_id` is still read, to find the request an old opportunity
 * became, and never written: the request is the one link (§4.2).
 */
async function createDraft(client, { data, actor = {} }) {
  assertLanguage(data.language);
  assertOutput(data.default_output);
  // The one language quotations go out in, where the company has one (LAN-01).
  const only = await paperLanguage.fixed(client, "QUOTATION");
  const language = only ? only.toUpperCase() : data.language || rules.DEFAULT_LANGUAGE;
  const id = await atomically(client, async () => {
    const quoteRequestId = await resolveQuoteRequest(client, {
      quoteRequestId: data.quote_request_id || null, opportunityId: data.opportunity_id || null, clientId: data.client_id || null,
    });
    const request = await requestFull(client, quoteRequestId);
    let lead = await resolveLead(client, data.lead_id || (request && request.lead_id) || null);
    const clientId = data.client_id || (request && request.client_id) || (lead && lead.client_id) || null;
    if (!lead && clientId) lead = await resolveLead(client, await repo.leadOfClient(client, clientId));
    if (lead && clientId && lead.client_id && lead.client_id !== clientId) {
      throw new AppError("QUOTATION_PARTY_MISMATCH", "That company row belongs to another client", 422, { lead_id: ["belongs to another client"] });
    }
    await assertSameCompany(client, { requestLeadId: request && request.lead_id, lead });
    const template = data.template_id
      ? await repo.getTemplate(client, data.template_id)
      : await repo.templateFor(client, request ? request.service_type_id : null);
    if (data.template_id && (!template || !template.active)) {
      throw new AppError("TEMPLATE_NOT_FOUND", "That quotation template does not exist", 422, { template_id: ["no such template"] });
    }
    const q = await repo.insert(client, {
      // The one rule for a deal's company: Sales is asked at sending only when
      // there is a real choice (two main companies).
      entity_id: data.entity_id || (request && request.entity_id) || (lead && lead.entity_id) || (await repo.defaultEntityId(client)),
      client_id: clientId, lead_id: lead ? lead.lead_id : null,
      dossier_id: data.dossier_id || null,
      costing_id: data.costing_id || null, currency: data.currency || "XAF",
      quote_model: data.quote_model || "HT_ON_TOP", margin_percent: data.margin_percent ?? null, valid_until: data.valid_until || null, status: "DRAFT",
      quote_request_id: quoteRequestId,
      family_order: data.family_order ? JSON.stringify(normaliseFamilyOrder(data.family_order)) : null,
      created_from: data.created_from || "MANUAL",
      own_cost_total: data.own_cost_total ?? null,
      own_costs: data.own_costs && data.own_costs.length ? JSON.stringify(data.own_costs) : null,
      title: data.title || (request && request.title) || null,
      // English, unless the caller chose French: one click on the editor
      // switches it (ENG-05). Never both (LNG-01).
      language,
      default_output: data.default_output || "EXTRACT",
      template_id: template ? template.template_id : null,
      version: 1,
      // The worksheet (15590): notes, the standard terms in its language, the
      // party's payment days, each family printed as one total until chosen.
      notes: data.notes || null,
      terms: data.terms !== undefined ? data.terms || null : termsIn(await readTerms(client), language),
      payment_terms_days: data.payment_terms_days !== undefined && data.payment_terms_days !== null
        ? data.payment_terms_days
        : await quotationDoc.paymentDays(client, { client_id: clientId, lead_id: lead ? lead.lead_id : null }),
      family_billing: JSON.stringify(rules.normaliseFamilyBilling(data.family_billing)),
      family_prices: JSON.stringify(data.family_prices || {}),
      family_units: JSON.stringify(data.family_units || {}),
    });
    // The sections: the template's, Your Needs from the request and discovery,
    // then whatever the caller wrote over them.
    const discovery = lead || clientId
      ? await require("../../sales/meeting/meeting.repo").latestDiscovery(client, { leadId: lead ? lead.lead_id : null, clientId })
      : null;
    let rows = quotationSections.fromTemplate(template, {
      request, discovery, serviceName: request ? request.service_name_en : null,
    });
    if (request && request.service_name_fr) {
      const fr = quotationSections.needsText({ request, discovery, serviceName: request.service_name_fr }, "FR");
      rows = rows.map((r) => (r.section_key === "needs" ? { ...r, body_fr: fr } : r));
    }
    if (Array.isArray(data.sections) && data.sections.length) rows = quotationSections.merge(rows, data.sections);
    await quotationSections.assertStories(client, rows);
    await quotationSections.write(client, q.quotation_id, rows);
    if (data.lines && data.lines.length) await replaceLines(client, q.quotation_id, data.lines, { currency: q.currency, kept: data.kept_charges || [], entityId: q.entity_id });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(q.quotation_id), after: q });
    return q.quotation_id;
  });
  return get(client, id);
}

// `opportunity_id` is accepted to FIND a request (an old screen may still send
// it) and never stored: the request is the one link (§4.2, PR 7 drops it).
const PATCHABLE = [
  "client_id", "lead_id", "dossier_id", "costing_id", "currency", "quote_model", "margin_percent", "valid_until",
  "quote_request_id", "family_order", "title", "language", "default_output", "entity_id",
  "notes", "terms", "payment_terms_days", "family_billing", "family_units",
];

async function updateDraft(client, { id, patch = {}, lines = null, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (before.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT quotation can be edited", 422);
  rules.assertEditable(before);
  const signedPaper = require("../../vault/document_signature/signed_paper.service");
  // Approved and signed, but not sent: a change is allowed, and takes both off below (QUO-7).
  if (!rules.isSettled(before)) await signedPaper.assertEditable(client, "QUOTATION", id);
  assertLanguage(patch.language);
  if (patch.language && patch.language !== rules.languageOf(before)) await paperLanguage.assertAllowed(client, "QUOTATION", patch.language);
  assertOutput(patch.default_output);
  await atomically(client, async () => {
    const fields = {};
    for (const k of PATCHABLE) if (patch[k] !== undefined) fields[k] = patch[k];
    if (fields.family_order !== undefined) fields.family_order = fields.family_order ? JSON.stringify(normaliseFamilyOrder(fields.family_order)) : null;
    if (fields.family_billing !== undefined) fields.family_billing = JSON.stringify(rules.normaliseFamilyBilling(fields.family_billing));
    if (fields.family_units !== undefined) fields.family_units = JSON.stringify(fields.family_units || {});
    // The standard terms follow a change of language while nobody has edited
    // them: a quotation switched to French reads the French standard text.
    if (fields.language && fields.language !== rules.languageOf(before) && fields.terms === undefined) {
      const std = await readTerms(client);
      const was = termsIn(std, rules.languageOf(before));
      if (!before.terms || (was && before.terms.trim() === was.trim())) fields.terms = termsIn(std, fields.language);
    }
    // The price typed for a family goes with One Price, and stays when a save
    // does not mention it. `writeLines` shares it, or refuses it.
    const heldBefore = before.family_prices || {};
    const held = familyPrice.pricesFor(
      patch.family_prices !== undefined ? patch.family_prices : heldBefore,
      fields.family_billing !== undefined ? rules.normaliseFamilyBilling(patch.family_billing) : before.family_billing,
      await decimalsOf(client, fields.currency || before.currency),
    );
    const reprice = !familyPrice.sameIn(held, heldBefore);
    if (reprice) fields.family_prices = JSON.stringify(held);
    // Any change after approval sends it back for approval (owner, 17/12/2026).
    const changed = Object.keys(fields).length > 0 || Array.isArray(lines) || Array.isArray(patch.sections);
    // So does our signature, which spoke for the paper as it was approved.
    if (changed && before.approval_state === "APPROVED") {
      Object.assign(fields, { approval_state: null, approval_note: null, approval_decided_at: null });
      if (rules.isSettled(before)) {
        await signedPaper.end(client, { entityRef: ref(id), nextVersion: null, reason: REPLACED, actor });
        Object.assign(fields, { party_snapshot: null, fx_rate: null, shipment_details_snapshot: null });
      }
    }
    // New charges, new figures: the reason given for the old ones goes with them.
    if (Array.isArray(lines) && before.loss_reason) fields.loss_reason = null;
    // Lines taken from a costing bring what that costing counted and nobody is
    // billed. Read here, never taken from the screen: it lowers the margin.
    if (Array.isArray(lines) && fields.costing_id !== undefined) Object.assign(fields, await ownCostsOf(client, fields.costing_id));
    if (fields.quote_request_id !== undefined || patch.opportunity_id !== undefined) {
      fields.quote_request_id = await resolveQuoteRequest(client, {
        quoteRequestId: fields.quote_request_id !== undefined ? fields.quote_request_id : before.quote_request_id,
        opportunityId: patch.opportunity_id || null,
        clientId: fields.client_id !== undefined ? fields.client_id : before.client_id,
      });
    }
    if (fields.lead_id) fields.lead_id = (await resolveLead(client, fields.lead_id)).lead_id;
    // Checked only when the company or the request is what changes, so an old
    // draft that already mixes two stays editable and can be put right.
    if (fields.lead_id !== undefined || fields.quote_request_id !== undefined) {
      const answers = await repo.quoteRequestHead(client, fields.quote_request_id !== undefined ? fields.quote_request_id : before.quote_request_id);
      const forLead = fields.lead_id !== undefined ? fields.lead_id : before.lead_id;
      await assertSameCompany(client, { requestLeadId: answers && answers.lead_id, lead: await resolveLead(client, forLead || null) });
    }
    if (Object.keys(fields).length) await repo.update(client, id, fields);
    if (Array.isArray(patch.sections)) {
      const rows = quotationSections.merge(await quotationSections.read(client, id), patch.sections);
      await quotationSections.assertStories(client, rows);
      await quotationSections.write(client, id, rows);
    }
    const currency = fields.currency || before.currency;
    if (Array.isArray(lines)) {
      const saved = await repo.listLines(client, id);
      await replaceLines(client, id, lines, {
        currency, kept: saved, was: patch.family_prices === undefined ? saved : null, entityId: fields.entity_id || before.entity_id,
      });
    // The same charges in another currency, or a family sold another way: their
    // amounts are worked out again.
    } else if (currency !== before.currency || reprice) await restate(client, id, { currency });
    await audit(client, { actorUserId: actor.user_id || null, action: "quotation.updated", moduleKey: events.MODULE, entityRef: ref(id), before: { status: before.status }, after: { fields: Object.keys(fields), lines: Array.isArray(lines) ? lines.length : null, sections: Array.isArray(patch.sections) ? patch.sections.map((x) => x.section_key) : null } });
  });
  return get(client, id);
}

/**
 * The request a SENT quotation answers, made when a prospect's quotation has
 * none (typed for a company row directly, or migrated from a proposal that
 * answered no opportunity). Every acceptance of a prospect then wins a request,
 * which is what makes the prospect a client and opens the file (D7): the win
 * runs in `quotation.accepted:win-request`, the only win path.
 *
 * A quotation typed for a client with no company row and no request still has
 * nothing to win, exactly as before the revamp.
 */
async function ensureRequest(client, row, actor = {}) {
  if (row.quote_request_id) return row;
  const leadId = row.lead_id || (row.client_id ? await repo.leadOfClient(client, row.client_id) : null);
  if (!leadId) return row;
  const made = await require("../../sales/quote_request/quote_request.service").create(client, {
    data: {
      lead_id: leadId,
      client_id: row.client_id || null,
      entity_id: row.entity_id || null,
      intake_channel: "MANUAL",
      title: row.title || null,
      currency: row.currency || null,
      estimated_value: Number(row.total_ttc) || null,
    },
    actor,
  });
  return repo.update(client, row.quotation_id, { quote_request_id: made.quote_request_id, lead_id: row.lead_id || leadId });
}

/** Our signature on it: the last approver's (QUO-7). A company that signs
 *  nothing in the app is neither asked nor held up. */
const signature = paperSignature({ docType: "QUOTATION", prefix: "quotation", reason: "APPROVED" });

/**
 * What the paper says from now on, whatever the records say later: its number,
 * the last day of its offer, whom it is for, the rate of its invoice and the
 * shipment it prices. Settled when it is APPROVED (QUO-7), because our signature
 * covers all of it; its number stays with it when it is changed and approved
 * again. One approved before 27/12/2026 is settled when it is sent.
 */
async function settle(client, before, { entityId = null } = {}) {
  const fields = {
    valid_until: rules.lapsesOn(before.valid_until, new Date(await numbering.companyToday(client, entityId || before.entity_id))),
    ...(await quotationDoc.asSent(client, before)), ...(await inFrancs.fixRate(client, before)),
  };
  if (!before.doc_number) {
    const eid = entityId || before.entity_id;
    if (!eid) throw new AppError("ENTITY_REQUIRED", "Say which of your companies this quotation is from. Its number depends on it.", 422);
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: eid, date: null });
    fields.doc_number = number;
    if (!before.entity_id) fields.entity_id = eid;
  }
  const row = await repo.update(client, before.quotation_id, fields);
  // The shipment it prices, as it stands today (BIL-14).
  await shipmentDetails.snapshotOnto(client, { table: "quotation", id: row.quotation_id, source: () => quotationDoc.shipmentSource(client, row) });
  return row;
}

/** An approved draft on its way out: signed for us, and still inside its validity. */
async function assertReadyToSend(client, before) {
  if (!rules.isSettled(before)) return;
  if (await signature.awaited(client, before.quotation_id)) {
    throw new AppError("QUOTATION_NOT_SIGNED_BY_US", "We have not signed this quotation yet. Sign it first, then send it to the client.", 422);
  }
  // Never extended behind the signature: the client would read another date than the one approved.
  if (rules.isoDay(before.valid_until) < (await numbering.companyToday(client, before.entity_id))) {
    throw new AppError("QUOTATION_LAPSED", "This quotation passed its last valid day before it was sent. Change Valid Until, then send it for approval again.", 422);
  }
}

/**
 * The quotation becomes SENT: captured, the request moved to Quoted,
 * and the version it revises retired. Shared by
 * the plain transition and by Send (quotation.send.js), so a quotation sent
 * either way is the same quotation. Runs inside the caller's transaction.
 */
async function issue(client, { before, entityId = null, actor = {} }) {
  assertParty(before);
  // Sent again, it is the offer the client already holds.
  if (before.status === "DRAFT") {
    await assertReadyToSend(client, before);
    await checkedLines(client, await repo.listLines(client, before.quotation_id), { currency: before.currency });
    if (!rules.isSettled(before)) await settle(client, before, { entityId });
  }
  // sent_by is a plain uuid, resolved like every actor write (DATA 2.4): a
  // sandbox send by a live-only user stores nobody rather than a dangling id.
  let row = await repo.update(client, before.quotation_id, {
    status: "SENT", sent_at: new Date(), sent_by: await resolveActorId(client, actor.user_id),
    // Accepted online by a listed signatory only, whichever way it was sent (SIG-23).
    requires_signatory: true,
  });
  row = await ensureRequest(client, row, actor);
  await documents.capture(client, { entityRef: ref(row.quotation_id), docType: "QUOTATION", status: "VERIFIED" });
  // Sending a quotation moves the request it answers to Quoted, never
  // backwards (lean revamp §3.2). Required lazily: the request service is a
  // Sales module and this one is Commercial.
  if (row.quote_request_id) {
    await require("../../sales/quote_request/quote_request.service").moveStage(client, {
      id: row.quote_request_id, stage: "QUOTED", actor, auto: true,
    });
  }
  // Sending v2 withdraws v1: its link stops opening and its offer expires.
  if (row.supersedes_id) {
    const { rows: old } = await client.query(
      `UPDATE quotation
          SET share_revoked_at = COALESCE(share_revoked_at, now()), superseded_at = now(),
              status = CASE WHEN status = 'SENT' THEN 'EXPIRED' ELSE status END
        WHERE quotation_id = $1 AND status NOT IN ('ACCEPTED', 'CONVERTED')
        RETURNING quotation_id, status`,
      [row.supersedes_id],
    );
    if (old[0]) {
      // The version before may carry signatures, or be out for one: they show as replaced.
      await require("../../vault/document_signature/signed_paper.service").end(client, {
        entityRef: ref(row.supersedes_id), nextRef: ref(row.quotation_id), nextVersion: row.version || null, reason: "A new version was sent.", actor,
      });
      await audit(client, { actorUserId: actor.user_id || null, action: events.SHARE_REVOKED, moduleKey: events.MODULE, entityRef: ref(row.supersedes_id), after: { superseded_by: row.quotation_id, status: old[0].status } });
    }
  }
  return row;
}

async function transition(client, { id, to, entityId = null, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  assertTransition(before.status, to);
  if (to === "SENT") rules.assertApprovedToSend(before);
  return atomically(client, async () => {
    let row;
    if (to === "SENT") {
      row = await issue(client, { before, entityId, actor });
    } else {
      const fields = { status: to };
      if (to === "REJECTED" || to === "EXPIRED") { fields.answered_at = new Date(); if (to === "REJECTED") fields.answered_via = "STAFF"; }
      row = await repo.update(client, id, fields);
    }
    // The client rides in the payload: a SENT quotation reaches the client's
    // portal (notify-portal, topic PROPOSALS) as a proposal does.
    await emitEvent(client, {
      eventTypeKey: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
      payload: { client_id: row.client_id || null, lead_id: row.lead_id || null, doc_number: row.doc_number || null, total_ttc: Number(row.total_ttc) || 0, currency: row.currency },
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), after: strip(row) });
    return strip(row);
  });
}

/**
 * Accept a SENT quotation; optionally convert its lines into a final-invoice
 * DRAFT. `by` is the person at the client when the client accepted it in the
 * portal (G4) — not an app user, so it is stored beside the row, never as an
 * actor id; `via` says which.
 */
/** The row, locked for the rest of the transaction. */
async function lockFor(client, id) {
  const { rows } = await client.query("SELECT * FROM quotation WHERE quotation_id = $1 FOR UPDATE", [id]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  return rows[0];
}

/** Answered by someone else while this answer waited for the lock: a 409, as the portal says it. */
function assertStillOpen(locked, before) {
  if (locked.status !== before.status) {
    throw new AppError("QUOTATION_ANSWERED", "This quotation has already been answered", 409, { status: locked.status });
  }
}

const ANSWERED_VIA = ["PORTAL", "LINK", "STAFF"];
const viaOf = (via) => (ANSWERED_VIA.includes(via) ? via : "STAFF");

/** The quotation, when it can still be accepted: sent, and not replaced by a newer version. */
async function acceptable(client, id) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  assertTransition(row.status, "ACCEPTED");
  if (row.superseded_at) throw new AppError("QUOTATION_SUPERSEDED", "A newer version of this quotation has been sent", 409);
  return row;
}

/** `proof` is what a person recorded it with (quotation.acceptance.js); online, the client's own act is the proof. */
async function accept(client, { id, convert: convertNow = false, actor = {}, by = null, via = "STAFF", proof = null }) {
  const before = await acceptable(client, id);
  const accepted = await atomically(client, async () => {
    // Locked and read again: two answers at once (a double click, a retried
    // request, the link and the portal together) make ONE acceptance and one
    // `quotation.accepted`; the second finds it answered.
    const locked = await lockFor(client, id);
    assertStillOpen(locked, before);
    // A prospect's quotation always answers a request, so its yes wins one (D7).
    const linked = await ensureRequest(client, locked, actor);
    await repo.update(client, id, {
      status: "ACCEPTED", answered_at: new Date(), answered_via: viaOf(via),
      answered_by_name: by && by.name ? String(by.name).slice(0, 200) : null,
      answered_by_email: by && by.email ? String(by.email).slice(0, 320) : null,
      ...(proof ? {
        acceptance_how: proof.how, acceptance_document_id: proof.documentId,
        acceptance_order_number: proof.orderNumber || null, acceptance_email: proof.email ? JSON.stringify(proof.email) : null,
      } : {}),
    });
    if (proof) await repo.proofsToFile(client, [id]);
    // The client and who at the client ride in the payload: an acceptance made
    // in the portal reaches the client's "who is told" list (notify-client-team).
    await emitEvent(client, {
      eventTypeKey: events.ACCEPTED, moduleKey: events.MODULE, entityRef: ref(id),
      actorUserId: actor.user_id || null,
      payload: { client_id: before.client_id || null, lead_id: linked.lead_id || null, quote_request_id: linked.quote_request_id || null, doc_number: before.doc_number || null, total_ttc: Number(before.total_ttc) || 0, currency: before.currency, via: viaOf(via), ...(by ? { by } : {}) },
    });
    await audit(client, { actorUserId: actor.user_id || null, outsider: Boolean(by), action: events.ACCEPTED, moduleKey: events.MODULE, entityRef: ref(id), after: { via, by, ...(proof ? { how: proof.how, document_id: proof.documentId, order_number: proof.orderNumber || null } : {}) } });
    return { quotation: await get(client, id), invoice_id: null };
  });
  if (!convertNow) return accepted;
  // The invoice is a second step, after the yes has committed: a refusal there
  // (nobody to invoice yet) never undoes the client's acceptance, and whoever
  // asked for both is told which half was done.
  try {
    return await convert(client, { id, actor });
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    throw new AppError(err.code, `The quotation is accepted. Only the invoice draft was not created: ${err.message}`, err.status, { ...(err.details || {}), accepted: true });
  }
}

/** The lines of an accepted quotation as an invoice bills them, in francs: null when it kept no rate to say them at. */
async function acceptedInFrancs(client, quotation) {
  const lines = await inFrancs.linesInFrancs(client, quotation, await repo.listLines(client, quotation.quotation_id));
  return lines && lines.map(asChosen);
}

/** G2: the invoice prints the families in the order the client accepted them, and as many of each. `lines` are all of the quotation's, in francs. */
async function printAsAccepted(client, { quotation, lines, invoiceId }) {
  const units = await familyPrice.unitsInFrancs(client, quotation, lines);
  if (!quotation.family_order && !units) return;
  await client.query("UPDATE invoice SET family_order = $2::jsonb, family_units = $3::jsonb WHERE invoice_id = $1", [
    invoiceId, quotation.family_order ? JSON.stringify(quotation.family_order) : null, units ? JSON.stringify(units) : null,
  ]);
}

/**
 * The quotation's lines → a final-invoice DRAFT, and the quotation CONVERTED.
 *
 * The equipment tag rides across the conversion (0663). Dropping it here
 * would be the same bug one document later: the invoice would carry two
 * identically-labelled lines at different prices and nothing saying why.
 * §2.2 — qty and unit price cross INTACT. This used to pre-multiply into a
 * single `amount`, and the invoice then stored it as one unit at that price:
 * a quotation for 40 boxes at 2,000,000 became an invoice line reading
 * "1 × 80,000,000". The quantity was not lost in the invoice, it was destroyed
 * here, one document earlier.
 *
 * It also made the quotation fail the §2.7 guard against ITSELF — the
 * conversion is the one path that is definitionally correctly priced.
 * tax_code_id travels too, and with none, the reason there is none: the invoice
 * keeps the VAT the client accepted (15855).
 *
 * A quotation in another currency crosses in francs, at the rate it was sent
 * with (E2E-74).
 */
async function convertToInvoice(client, quotation, actor = {}) {
  const lines = await acceptedInFrancs(client, quotation);
  const econLines = lines.map((l) => ({
    dictionary_item_id: l.dictionary_item_id,
    qty: Number(l.qty) || 1,
    unit_price: Number(l.unit_price) || 0,
    is_disbursement: l.is_disbursement,
    // What we really pay the supplier, its VAT included, reaches the invoice (15775).
    supplier_vat_amount: l.is_disbursement === true ? l.supplier_vat_amount ?? null : null,
    tax_code_id: l.is_disbursement === true ? null : l.tax_code_id || null,
    vat_reason: l.vat_reason ?? null,
    label: l.label,
    container_type_ref_id: l.container_type_ref_id || null,
    // 14130: the invoice prints the same families the client accepted.
    client_heading: l.client_heading || null,
    // What the client accepted for the line, to the franc: in a family sold at
    // one price it is a share, which no price for one can come to (QUO-07).
    agreed_ht: l.line_ht ?? null,
  }));
  // The core, not `createDraft`: that one ends the transaction it is called in,
  // which left an invoice behind when anything after it failed.
  const inv = await finalInvoice.createDraftCore(client, {
    entityId: quotation.entity_id, clientId: quotation.client_id, dossierId: quotation.dossier_id, quotationId: quotation.quotation_id, lines: econLines, asAccepted: true, actor,
  });
  await printAsAccepted(client, { quotation, lines, invoiceId: inv.invoice_id });
  await repo.update(client, quotation.quotation_id, { status: "CONVERTED" });
  await emitEvent(client, { eventTypeKey: events.CONVERTED, moduleKey: events.MODULE, entityRef: ref(quotation.quotation_id), actorUserId: actor.user_id || null });
  return inv.invoice_id;
}

/** An accepted quotation, once: the second click of two is told what the first did. */
function assertInvoiceable(q) {
  if (q.status === "CONVERTED") {
    throw new AppError("QUOTATION_ALREADY_INVOICED", "An invoice draft has already been created from this quotation.", 409);
  }
  assertTransition(q.status, "CONVERTED");
}

/**
 * ACCEPTED → a final-invoice DRAFT (meeting 6, G4: "Accepted → the team is
 * told and can turn it into an invoice draft"). A client accepting in the
 * portal never converts — that stays a staff decision — so this is the step
 * the team takes afterwards.
 *
 * An invoice is addressed to a client and belongs to a file. Both come from the
 * win, which runs from the outbox a moment after the yes: when it has not run,
 * or was refused something since settled, it runs here first (it does nothing
 * for a request already won with its file).
 */
async function convert(client, { id, actor = {} }) {
  let before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  assertInvoiceable(before);
  if (inFrancs.rateOf(before) === null) {
    throw new AppError(
      "QUOTATION_CURRENCY",
      `This quotation is in ${before.currency} and was sent before its exchange rate was kept with it. Create the invoice from the operations file, with the amounts in ${INVOICE_CURRENCY}.`,
      422,
      { currency: before.currency },
    );
  }
  let pending = null;
  if (before.quote_request_id && (!before.client_id || !before.dossier_id)) {
    const won = await require("../../sales/quote_request/quote_request.win").win(client, {
      id: before.quote_request_id, via: "QUOTATION", quotationId: id, actor,
    });
    pending = won.client_pending;
    before = await repo.get(client, id);
  }
  if (!before.client_id) {
    throw new AppError(
      "QUOTATION_NO_CLIENT",
      `There is no client to invoice yet.${pending ? ` ${pending.message}` : ""} Make this company a client, then create the invoice draft.`,
      422,
    );
  }
  return atomically(client, async () => {
    // Locked and read again: a double click makes one invoice, not two.
    const locked = await lockFor(client, id);
    assertInvoiceable(locked);
    const invoiceId = await convertToInvoice(client, locked, actor);
    await audit(client, { actorUserId: actor.user_id || null, action: events.CONVERTED, moduleKey: events.MODULE, entityRef: ref(id), after: { invoice_id: invoiceId } });
    return { quotation: await get(client, id), invoice_id: invoiceId };
  });
}

/**
 * The client declines a SENT quotation in the portal, with a reason (G4).
 * SENT → REJECTED, the reason kept on the row, and the team told with it —
 * "declined" alone is not something sales can act on.
 *
 * The request it answers stays Quoted, and the company's next step becomes to
 * follow the refusal up, with the client's reason (LED-08). A deal already Won
 * or Lost has nothing left to follow up.
 */
async function decline(client, { id, reasonCode, reason, by = null, via = "PORTAL", actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  assertTransition(before.status, "REJECTED");
  return atomically(client, async () => {
    const locked = await lockFor(client, id);
    assertStillOpen(locked, before);
    const row = await repo.update(client, id, {
      status: "REJECTED", answered_at: new Date(), answered_via: viaOf(via),
      answered_by_name: by && by.name ? String(by.name).slice(0, 200) : null,
      answered_by_email: by && by.email ? String(by.email).slice(0, 320) : null,
      decline_reason_code: reasonCode || null,
      decline_reason: reason ? String(reason).slice(0, 600) : null,
    });
    await emitEvent(client, {
      eventTypeKey: events.DECLINED_BY_CLIENT, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
      payload: { client_id: before.client_id || null, lead_id: before.lead_id || null, doc_number: before.doc_number || null, reason_code: reasonCode || null, reason: reason || null, via: viaOf(via), ...(by ? { by } : {}) },
    });
    await audit(client, { actorUserId: actor.user_id || null, outsider: Boolean(by), action: events.DECLINED_BY_CLIENT, moduleKey: events.MODULE, entityRef: ref(id), after: { reason_code: reasonCode, reason, by, via: viaOf(via) } });
    const request = before.quote_request_id ? await repo.quoteRequestHead(client, before.quote_request_id) : null;
    const leadId = before.lead_id || (request && request.lead_id) || null;
    if (leadId && !(request && ["WON", "LOST"].includes(request.stage))) {
      await require("../../sales/lead/lead.service").advanceStep(client, {
        leadId, stage: "REFUSED", requestRef: (request && request.public_ref) || before.doc_number || null, reason: reason || null, actor,
      });
    }
    return strip(row);
  });
}

/* ── a quotation straight from a costing (meeting 6, G1) ──────────────────── */

/** A line's client-heading override (14130), trimmed; null = the catalogue's. */
const headingOf = (l) => (l && l.client_heading && String(l.client_heading).trim() ? String(l.client_heading).trim() : null);

/**
 * A costing's lines as a quotation prices them, in the costing's own currency:
 * each classified against the catalogue, none priced yet.
 *
 * The catalogue classifies, not the copied boolean (§2.1). The costing's tax
 * code is the pricer's starting intent; `classifyLine` overrides it to false on
 * a disbursement, because the database refuses that combination anyway.
 *
 * Guard on `dict_direction`, NOT on `dictionary_item_id`: the join is a LEFT one
 * and the item may be gone (recycled, 0641). A missing row would otherwise
 * present as a catalogue answer of "no direction", which reads as "not a
 * disbursement" and would silently declassify a débours. `direction` is NOT NULL
 * in the catalogue (0630), so its presence proves a row.
 */
async function readCosting(client, costingId) {
  const costing = await repo.costingToQuote(client, costingId);
  if (!costing) throw new AppError("NOT_FOUND", "Costing not found", 404);
  const unclassified = [];
  const read = await repo.costingLinesToQuote(client, costingId);
  // A service that took the place of a charge we passed on, whose own rule names
  // no VAT, starts with the company's, as a line added by hand does.
  const vatless = read.some((l) => l.sold_instead && !l.tax_code_id) ? await companySalesVat(client, { entityId: costing.entity_id || null }) : null;
  const lines = read.map((row) => {
    const l = vatless && row.sold_instead && !row.tax_code_id ? { ...row, tax_code_id: vatless.tax_code_id, tax_rate_percent: vatless.rate_percent } : row;
    const dict = l.dict_direction
      ? { direction: l.dict_direction, category: l.dict_category, is_disbursement: l.dict_is_disbursement, is_billable: l.dict_is_billable }
      : null;
    const rate = l.tax_rate_percent === null || l.tax_rate_percent === undefined ? null : Number(l.tax_rate_percent);
    // A line sold at 0 % has no VAT to add. Its code still crosses, below.
    const nature = pricing.classifyLine(
      { is_disbursement: l.is_disbursement === true, vat_applicable: !!l.tax_code_id && rate !== 0 },
      dict,
    );
    if (nature.source === "line") unclassified.push(l.label);
    return {
      dictionary_item_id: l.dictionary_item_id,
      label: l.label,
      qty: Number(l.qty) || 1,
      unit_cost: round(l.unit_cost, 2),
      unit_price: 0,
      // The supplier's VAT on what we pay for the client, as the costing holds it.
      supplier_vat_amount: nature.is_disbursement && l.upstream_vat_amount !== null && l.upstream_vat_amount !== undefined ? Number(l.upstream_vat_amount) : null,
      is_disbursement: nature.is_disbursement,
      vat_applicable: nature.vat_applicable,
      own_cost: nature.own_cost,
      cost_nature: nature.nature,
      client_heading: headingOf(l),
      container_type_ref_id: l.container_type_ref_id || null,
      // For the screens only: the charge's names, and which box, in words.
      item_label_en: l.item_label_en || null,
      item_label_fr: l.item_label_fr || null,
      container_type_code: l.container_type_code || null,
      container_type_en: l.container_type_en || null,
      container_type_fr: l.container_type_fr || null,
      tax_code_id: nature.is_disbursement ? null : l.tax_code_id || null,
      tax_rate_percent: nature.is_disbursement ? null : rate,
    };
  });
  return {
    costing: {
      costing_id: costing.costing_id,
      doc_number: costing.doc_number,
      dossier_id: costing.dossier_id,
      dossier_ref: costing.dossier_ref || null,
      quote_request_id: costing.quote_request_id || null,
      lead_id: costing.lead_id || null,
      client_id: costing.client_id || null,
      entity_id: costing.entity_id || null,
      service_type_id: costing.service_type_id || null,
      family_order: costing.family_order || null,
      currency: costing.currency,
      status: costing.status,
    },
    lines,
    // These have no catalogue entry, so their nature is only a copied flag, and
    // the screen says so rather than implying it is known.
    unclassified,
  };
}

/** The costing, read and priced once. */
async function priceCosting(client, costingId) {
  const link = await readCosting(client, costingId);
  if (!COSTING_QUOTABLE.has(link.costing.status)) {
    throw new AppError(
      "COSTING_NOT_READY",
      "A quotation is created from a costing once it has been validated or approved. This one is still being prepared.",
      422,
      { status: link.costing.status },
    );
  }
  // No default margin (E2E-08): every line starts at what the costing says.
  const margin = await targetMargin();
  const vat = await vatRate(client);
  const decimals = await decimalsOf(client, link.costing.currency);
  return { link, margin, marginEnabled: false, vat, decimals, priced: pricing.priceCostingLines(link.lines, { targetMarginPercent: margin, decimals }) };
}

/** A billed line as the quotation stores it. */
const quoteLineOf = (l) => ({
  dictionary_item_id: l.dictionary_item_id || null,
  label: l.label,
  qty: l.qty,
  unit_cost: l.unit_cost,
  unit_price: l.unit_price,
  supplier_vat_amount: l.is_disbursement === true ? l.supplier_vat_amount ?? null : null,
  is_disbursement: l.is_disbursement === true,
  tax_code_id: l.is_disbursement === true ? null : l.tax_code_id || null,
  tax_rate_percent: l.is_disbursement === true ? null : l.tax_rate_percent ?? null,
  container_type_ref_id: l.container_type_ref_id || null,
  // For the screens: the names in both languages, and which box, in words.
  // `insertLine` stores the label and the id alone.
  item_label_en: l.item_label_en || null,
  item_label_fr: l.item_label_fr || null,
  container_type_code: l.container_type_code || null,
  container_type_en: l.container_type_en || null,
  container_type_fr: l.container_type_fr || null,
  client_heading: l.client_heading || null,
  cost_nature: l.cost_nature || null,
});

/** What a costing counted and nobody is billed: named on the screens, and held against the margin. */
const ownCostOf = (l) => ({
  label: l.label, item_label_en: l.item_label_en || null, item_label_fr: l.item_label_fr || null,
  qty: l.qty, unit_cost: l.unit_cost, amount: l.amount,
});

/** The same for a quotation whose lines are replaced by a costing's; nothing when it names none. */
async function ownCostsOf(client, costingId) {
  if (!costingId) return { own_cost_total: null, own_costs: null };
  const { priced } = await priceCosting(client, costingId);
  return {
    own_cost_total: priced.floor.own_cost_total,
    own_costs: priced.own.length ? JSON.stringify(priced.own.map(ownCostOf)) : null,
  };
}

/**
 * What "Create quotation" would produce, without writing anything: the lines
 * priced, the own costs and whether the services cover them, the margin
 * applied, and the client's open requests to link it to.
 */
async function fromCostingPreview(client, { costingId }) {
  return buildPreview(client, costingId);
}

async function buildPreview(client, costingId) {
  const { link, margin, marginEnabled, vat, decimals, priced } = await priceCosting(client, costingId);
  // E2E-03: a costing that does not name its request still answers the one
  // Sales asked it for through a costing request.
  const c = link.costing.quote_request_id
    ? link.costing
    : { ...link.costing, quote_request_id: (await repo.requestOfCosting(client, link.costing.costing_id)) || null };
  const requests = await repo.openQuoteRequests(client, c.client_id);
  // ENG-04: a sheet priced for a request answers that request, a prospect's
  // included, so it is listed and suggested whatever the client's others are.
  if (c.quote_request_id && !requests.some((r) => r.quote_request_id === c.quote_request_id)) {
    const own = await repo.openQuoteRequest(client, c.quote_request_id);
    if (own) requests.unshift(own);
  }
  const fresh = requests.filter((r) => !r.answered);
  const sameService = fresh.filter((r) => c.service_type_id && r.service_type_id === c.service_type_id);
  const ownRequest = c.quote_request_id ? requests.find((r) => r.quote_request_id === c.quote_request_id) : null;
  const suggested = ownRequest || (sameService.length === 1 ? sameService[0] : fresh.length === 1 ? fresh[0] : null);
  const lines = priced.billed.map(quoteLineOf);
  const preview = {
    costing: c,
    target_margin_percent: margin,
    // OFF: no margin, the services quoted at cost (the screen says "No margin").
    margin_enabled: marginEnabled,
    lines,
    own_costs: priced.own.map(ownCostOf),
    floor: priced.floor,
    totals: computeTotals(lines, { vatRate: vat, decimals }),
    unclassified: link.unclassified,
    quote_requests: requests.map((r) => ({
      quote_request_id: r.quote_request_id, public_ref: r.public_ref, stage: r.stage, title: r.title, created_at: r.created_at,
      service_name_en: r.service_name_en || null, service_name_fr: r.service_name_fr || null, answered: r.answered === true,
    })),
    suggested_quote_request_id: suggested ? suggested.quote_request_id : null,
  };
  return preview;
}

/**
 * "Create quotation" — one click (G1). Each line of the DRAFT keeps what it
 * costs, which is what its Margin tab, the list and Margins all read.
 *
 * `quoteRequestId` undefined = take the suggested request (one open request of
 * this client for this service, nothing answering it yet); null = link none.
 */
async function createFromCosting(client, { costingId, quoteRequestId = undefined, validUntil = null, actor = {} }) {
  const preview = await buildPreview(client, costingId);
  const c = preview.costing;
  const requestId = quoteRequestId === undefined ? preview.suggested_quote_request_id || c.quote_request_id || null : quoteRequestId;
  // E2E-03: the prospect and the client come from the request the costing
  // priced when the costing itself names none (a request priced before any
  // file), so "Prepared For" is never blank and Send never refuses for it.
  const asked = requestId ? await repo.quoteRequestHead(client, requestId) : null;
  const leadId = c.lead_id || (asked && asked.lead_id) || null;
  const partyClientId = c.client_id || (asked && asked.client_id) || null;
  const id = await atomically(client, async () => {
    const q = await createDraft(client, {
      data: {
        entity_id: c.entity_id || (asked && asked.entity_id) || null, client_id: partyClientId, lead_id: leadId, dossier_id: c.dossier_id, costing_id: c.costing_id,
        currency: c.currency, margin_percent: preview.target_margin_percent, valid_until: validUntil,
        quote_request_id: requestId || null, family_order: c.family_order || null,
        created_from: "COSTING", own_cost_total: preview.floor.own_cost_total, own_costs: preview.own_costs,
        lines: preview.lines,
      },
      actor,
    });
    await emitEvent(client, {
      eventTypeKey: events.CREATED_FROM_COSTING, moduleKey: events.MODULE, entityRef: ref(q.quotation_id), actorUserId: actor.user_id || null,
      payload: { costing_id: c.costing_id, client_id: c.client_id || null, target_margin_percent: preview.target_margin_percent, covered: preview.floor.covered },
    });
    return q.quotation_id;
  });
  return { ...(await get(client, id)), floor: preview.floor, unclassified: preview.unclassified };
}

/* ── the client and the file of an accepted quotation (15730) ───────────────── */

/**
 * A prospect became a client: its quotations name the client too, so the
 * client's own pages, statements and invoices find them. One that already went
 * out keeps the name it went out with. Runs in the caller's transaction
 * (lead.service `makeClient`).
 */
async function adoptClient(client, { leadId, clientId }) {
  if (!leadId || !clientId) return 0;
  const open = await repo.withoutClient(client, leadId);
  for (const q of open) {
    const kept = q.status === "DRAFT" || q.party_snapshot ? {} : await quotationDoc.asSent(client, q);
    await repo.update(client, q.quotation_id, { ...kept, client_id: clientId });
  }
  return open.length;
}

/**
 * The file a request's quotation was priced on, when one was: the quotation
 * being accepted first, then the latest the client has had. Null when none.
 */
const fileOf = (client, { quoteRequestId, quotationId = null }) => repo.fileOfRequest(client, { quoteRequestId, quotationId });

/**
 * The file the win opened is the accepted quotation's file, as it is its
 * costing's. Skipped for one that already names a file. Runs in the win's
 * transaction.
 */
async function attachToFile(client, { quoteRequestId, dossierId }) {
  if (!quoteRequestId || !dossierId) return [];
  const moved = await repo.attachAccepted(client, { quoteRequestId, dossierId });
  // What proves they accepted is a document of the file it opened (QUO-8).
  if (moved.length) await repo.proofsToFile(client, moved);
  for (const id of moved) {
    await audit(client, {
      actorUserId: null, action: "quotation.updated", moduleKey: events.MODULE, entityRef: ref(id),
      before: { dossier_id: null }, after: { dossier_id: dossierId, source: "request_won" },
    });
  }
  return moved;
}

/**
 * Never handed out: the hash of the public token is a credential's fingerprint.
 * Nor is the shipment it keeps, which only its page reads.
 */
function strip(row) {
  if (!row) return row;
  const { share_token_hash: hash, ...rest } = row;
  delete rest.shipment_details_snapshot;
  return { ...rest, share_active: Boolean(hash) && rules.linkState(row) === "OPEN" };
}

async function get(client, id) {
  const raw = await repo.get(client, id);
  if (!raw) return null;
  const q = strip(raw);
  const [lines, request, costing, sections, lead, views, revision] = await Promise.all([
    repo.listLines(client, id),
    repo.quoteRequestHead(client, q.quote_request_id),
    repo.costingHead(client, q.costing_id),
    quotationSections.read(client, id),
    repo.leadHead(client, q.lead_id),
    repo.listViews(client, id, 20),
    repo.openRevisionOf(client, id),
  ]);
  q.lines = lines;
  // The request it answers and the costing it was priced from, each a link on
  // the quotation's screen.
  q.quote_request = request
    ? { quote_request_id: request.quote_request_id, public_ref: request.public_ref, stage: request.stage, title: request.title, lead_id: request.lead_id }
    : null;
  q.costing = costing;
  q.sections = sections;
  q.lead = lead ? { lead_id: lead.lead_id, company_name: lead.company_name, client_id: lead.client_id } : null;
  // The company it is for, by name, as the list shows it (the header and the
  // send subject read it; "the client" is only for a quotation with nobody).
  q.client_name = (await repo.clientName(client, q.client_id)) || null;
  q.lead_name = lead ? lead.company_name || null : null;
  q.views = views;
  q.open_revision_id = revision;
  q.replaces = await repo.replacedBy(client, q.supersedes_id);
  // Why the client said no, in both languages, and what they wrote beside it.
  q.decline = q.decline_reason ? (await require("../../../services/signatures/presets").givenReasons(client))(q.decline_reason_code, q.decline_reason) : null;
  // Who signed it for us, and for the client when they did it online (QUO-7).
  const signed = await signature.read(client, id);
  q.our_signature = signed.ours;
  q.client_signature = signed.theirs;
  // It cannot leave before we have signed it (assertReadyToSend).
  q.awaits_our_signature = rules.isSettled(raw) && !signed.ours && (await signature.used(client));
  q.languages = rules.languagesOf(q);
  // A draft opens in English (ENG-05); the editor says when the client writes
  // in the other language, one click from switching it.
  q.client_language = q.status === "DRAFT" ? await repo.partyLanguage(client, q) : null;
  // The VAT a line added by hand starts with (E2E-10), as on the costing.
  q.sales_vat = q.status === "DRAFT" ? await companySalesVat(client, { entityId: q.entity_id || null }) : null;
  // The rate its invoice is worked out with, in another currency: today's until it is sent (E2E-74).
  q.exchange = await inFrancs.rateSaid(client, q);
  // What its pro forma asks for, once the client has accepted (BIL-01).
  q.deposit_asked = proForma.isAccepted(q) ? await proForma.asked(client, q, lines) : null;
  return q;
}
const list = async (client, q) => (await repo.list(client, q)).rows.map(strip);

/**
 * The Quotations list (lean revamp §3.4): one page, its total, and the totals
 * gated on finance visibility as the Leads list gates its value: without it a
 * total is null, never zero.
 */
async function listPage(client, q = {}, { canSeeFinancials = false, canSeeMargins = false } = {}) {
  // Cost, margin and % on each row, and their totals under the same filters
  // (owner, 23/12/2026). Asked for (`?figures=1`), because the Client 360 and
  // the costing read this list too and need neither; given only to someone who
  // may see margins, and null, never zero, to anyone else.
  const figures = canSeeMargins && String(q.figures || "") === "1";
  // One reason of the refusals, over the same months they are counted in.
  if (q.reason) q = { ...q, refused: await require("./quotation.refusals").periodOf(client, q.months) };
  const { rows, total } = await repo.list(client, q, { figures });
  // Why each was refused, in both languages, and what the client wrote beside it.
  const reasonOf = rows.some((r) => r.decline_reason) ? await require("../../../services/signatures/presets").givenReasons(client) : null;
  const totals = figures ? await repo.figureTotals(client, q) : null;
  const decimals = figures ? await decimalsTable(client) : null;
  const money = (v) => (canSeeFinancials ? v : null);
  return {
    rows: rows.map((r) => {
      const { figure_lines: charges, figure_price: price, figure_cost: cost, figure_uncosted: uncosted, ...row } = strip(r);
      return {
        ...row, total_ht: money(row.total_ht), total_ttc: money(row.total_ttc),
        decline: row.status === "REJECTED" && reasonOf ? reasonOf(row.decline_reason_code, row.decline_reason) : null,
        // A quotation with no charge yet earns nothing and loses nothing.
        figures: figures && charges ? { ...shared.marginOf(price, cost, decimals(row.currency)), uncosted } : null,
      };
    }),
    total,
    money_visible: canSeeFinancials,
    margin_visible: canSeeMargins,
    totals: totals && totals.map((t) => ({ currency: t.currency, quotations: t.quotations, ...shared.marginOf(t.price, t.cost, decimals(t.currency)), uncosted: t.uncosted })),
  };
}

/* ── approval (owner, 17/12/2026) ──────────────────────────────────────────
 *
 * "Approval workflow should be created in approval chains, we create and send
 * for approval. Start with routing to CEO." A DRAFT is sent for approval; the
 * Quotation chain (15590, Approvals > Chains, CEO first) decides it; only an
 * APPROVED draft is sent to the client. The state lives beside the status, so
 * the lifecycle (DRAFT, SENT, ...) is unchanged. While PENDING the draft is
 * locked; Withdraw unlocks it. A rejection keeps the approver's reason on the
 * draft until it is sent for approval again. Any change after approval clears
 * it (updateDraft).
 */
const APPROVAL_EVENT = "quotation.submitted";

/** The amount the chain's thresholds read: the total with VAT, in francs at today's rate. Null when there is none, and every step then applies. */
const approvalAmount = async (client, q) => francsOrNull(client, Number(q.total_ttc) || 0, q.currency, await numbering.companyToday(client, q.entity_id || null));

/**
 * A quotation priced at or below what it costs us needs a written reason first
 * (owner, 23/12/2026). What the costing counted and the client is not billed is
 * part of that cost. The reason is kept on the draft, so the approver reads it
 * beside the figures, and it is dropped when the charges change: a reason given
 * for other prices is not a reason for these (`updateDraft`).
 */
function lossReasonFor(before, lines, { reason: said, decimals }) {
  const figures = shared.figuresOf(lines, { ownCost: before.own_cost_total, decimals });
  if (!shared.needsLossReason(figures)) return null;
  const reason = String(said || before.loss_reason || "").trim().slice(0, 1000);
  if (reason.length >= shared.LOSS_REASON_MIN) return reason;
  throw new AppError(
    "LOSS_REASON_REQUIRED",
    "This quotation is priced at or below what it costs us. Say why, in at least 10 characters, so the approver can decide.",
    422,
    { price: figures.price, cost: figures.cost, margin: figures.margin, currency: before.currency },
  );
}

async function submitForApproval(client, { id, lossReason = null, actor = {} }) {
  let before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (before.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a draft quotation is sent for approval", 422, { status: before.status });
  if (before.approval_state === "PENDING") throw new AppError("QUOTATION_AWAITING_APPROVAL", "This quotation is already waiting for approval", 409);
  if (before.approval_state === "APPROVED") throw new AppError("QUOTATION_ALREADY_APPROVED", "This quotation is already approved. Send it to the client.", 409);
  assertParty(before);
  const lines = await repo.listLines(client, id);
  if (!lines.length) throw new AppError("QUOTATION_NO_LINES", "Add at least one line before sending this quotation for approval", 422);
  await checkedLines(client, lines, { currency: before.currency });
  // A service without VAT says why, so the approver reads it beside the price.
  const reasonsOwed = (await vatOn(client, lines, { entityId: before.entity_id })).reasonsOwed(lines);
  if (reasonsOwed.length) throw reasonRequired(reasonsOwed);
  const reason = lossReasonFor(before, lines, { reason: lossReason, decimals: await decimalsOf(client, before.currency) });
  // Approving it fixes the rate of its invoice. A currency with none is said to
  // the person who can choose another, not to the approver.
  await inFrancs.fixRate(client, before);
  const executor = require("../../../services/workflow/executor");
  await atomically(client, async () => {
    // A draft last saved before a line kept its amount may hold cents its
    // currency does not have. What is approved, sent and signed holds none.
    if (lines.some((l) => !given(l.line_ht))) before = await restate(client, id, before);
    await repo.update(client, id, { approval_state: "PENDING", approval_note: null, approval_requested_at: new Date(), approval_decided_at: null, loss_reason: reason });
    const started = await executor.start(client, {
      eventTypeKey: APPROVAL_EVENT, entityRef: ref(id), amountXaf: await approvalAmount(client, before), actorUserId: actor.user_id || null,
    });
    // No chain applies (retired, or none above this amount): approved as it stands.
    // Nobody decided, so nobody signed: it asks for our signature next.
    if (started && started.autoApproved && !started.alreadyPending) {
      await settle(client, await repo.update(client, id, { approval_state: "APPROVED", approval_decided_at: new Date() }));
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: "quotation.submitted", moduleKey: events.MODULE, entityRef: ref(id),
      after: { approval_state: started && started.autoApproved && !started.alreadyPending ? "APPROVED" : "PENDING", total_ttc: Number(before.total_ttc) || 0, currency: before.currency, ...(reason ? { loss_reason: reason } : {}) },
    });
  });
  return get(client, id);
}

async function withdrawApproval(client, { id, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (before.approval_state !== "PENDING") throw new AppError("QUOTATION_NOT_AWAITING", "This quotation is not waiting for approval", 409);
  const executor = require("../../../services/workflow/executor");
  await atomically(client, async () => {
    await executor.closeForEntity(client, ref(id), { note: "Withdrawn by Sales to change the quotation." });
    await repo.update(client, id, { approval_state: null, approval_requested_at: null });
    await audit(client, { actorUserId: actor.user_id || null, action: "quotation.approval_withdrawn", moduleKey: events.MODULE, entityRef: ref(id), after: { approval_state: null } });
  });
  return get(client, id);
}

/** The chain cleared: the draft has its number and our signature, and may now be
 *  sent. `signing` is what the last approver confirmed (paper-signature.js). */
async function approvedByChain(client, { id, actor = {}, signing = null }) {
  const row = await repo.get(client, id);
  if (!row || row.status !== "DRAFT") return null;
  const out = await repo.update(client, id, { approval_state: "APPROVED", approval_note: null, approval_decided_at: new Date() });
  await audit(client, { actorUserId: actor.user_id || null, action: "quotation.approved", moduleKey: events.MODULE, entityRef: ref(id), after: { approval_state: "APPROVED" } });
  const settled = await settle(client, out);
  const signed = Boolean(signing) && (await signature.seal(client, { id, entityId: settled.entity_id, actor, settled: signing.settled, marks: signing.marks }));
  return { ...settled, signed };
}

/** The chain refused: back to Sales with the approver's reason (owner, Q10). */
async function rejectedByChain(client, { id, actor = {} }) {
  const row = await repo.get(client, id);
  if (!row || row.status !== "DRAFT") return null;
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' ORDER BY acted_at DESC NULLS LAST, created_at DESC LIMIT 1",
    [ref(id)],
  );
  const note = rows[0] && rows[0].note ? String(rows[0].note).slice(0, 2000) : null;
  const out = await repo.update(client, id, { approval_state: "REJECTED", approval_note: note, approval_decided_at: new Date() });
  await audit(client, { actorUserId: actor.user_id || null, action: "quotation.approval_rejected", moduleKey: events.MODULE, entityRef: ref(id), after: { approval_state: "REJECTED", note } });
  return out;
}

const onApproved = require("../../../services/workflow/on-approved");
onApproved.register("quotation", (client, { id, actor, signing }) => approvedByChain(client, { id, actor: actor || {}, signing }), { atomic: true });
onApproved.registerLast("quotation", (client, { id, actor, proof }) => signature.confirm(client, { id, actor: actor || {}, proof }));
onApproved.registerReject("quotation", (client, { id, actor }) => rejectedByChain(client, { id, actor: actor || {} }));

/** Decline recorded by staff (§3.4 "Decline with a reason"): the reason from the same list the link offers. */
async function declineByStaff(client, { id, reasonCode, note = null, actor = {} }) {
  const { chosenReason } = require("../../portal/portal_signing");
  const chosen = await chosenReason(client, reasonCode, "QUOTATION");
  const reason = `${chosen.label_en}${note ? `: ${String(note).slice(0, 400)}` : ""}`;
  return decline(client, { id, reasonCode, reason, by: null, via: "STAFF", actor });
}

/** The DECLINE reasons, in both languages, for the staff dialog. */
async function declineReasons(client) {
  const rows = await require("../../../services/signatures/presets").reasons(client, { kind: "DECLINE", docType: "QUOTATION" });
  return rows.map((r) => ({ reason_code: r.reason_code, label_en: r.label_en, label_fr: r.label_fr }));
}

module.exports = {
  createDraft, updateDraft, transition, acceptable, accept, convert, decline, declineByStaff, declineReasons, fromCostingPreview, createFromCosting, get, list, listPage,
  targetMargin, readSettings, saveSettings, readTerms, saveTerms, replaceLines, writeLines, resolveQuoteRequest, issue, ensureRequest, strip, requestFull,
  submitForApproval, withdrawApproval, approvedByChain, rejectedByChain, APPROVAL_EVENT,
  adoptClient, fileOf, attachToFile, signature, acceptedInFrancs, printAsAccepted,
};
