/**
 * The extra charges of a sea import, written on a costing or on a quotation.
 *
 * One line per charge, paid for the client and passed on at cost (owner,
 * 26/12/2026: "exact cost only"): the fee for having paid first is the service
 * line those papers already carry. An estimated discount is never written, as the
 * shipping line has not agreed to it: it is on the estimate the client reads and
 * nowhere else. Neither is a date nobody saved: a file's papers follow what the
 * file says.
 *
 * Writing them again puts the new amount on the lines already there, so a date
 * that moves twice does not leave two Demurrage lines.
 *
 * ── THE COSTING OF A FILE ──────────────────────────────────────────────────
 *
 *   none yet, or refused   a draft is created with these charges
 *   DRAFT                  the draft is changed
 *   APPROVED_LOCKED        it stays as it is; a new version goes for approval
 *                          (costing.version)
 *   anything else          it is waiting on somebody, so nothing is written
 */
"use strict";
const { extraCharge, rounding: { round, percentOf, sumOf } } = require("@praxis/shared");
const repo = require("./extra_charge_simulation.repo");
const service = require("./extra_charge_simulation.service");
const costings = require("../../costing/costing/costing.service");
const costingRepo = require("../../costing/costing/costing.repo");
const versions = require("../../costing/costing/costing.version");
const quotations = require("../quotation/quotation.service");
const quotationRepo = require("../quotation/quotation.repo");
const currencySvc = require("../../master/currency/currency.service");
const { companySalesVat } = require("../../../shared/finance/sales-vat");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

const NAMES = { DEMURRAGE: "Demurrage", STORAGE: "Port Storage", YARD: "Yard Occupancy", PLUGGING: "Reefer Plugging", DETENTION: "Container Detention" };

/** One amount of the estimate in the paper's currency, at the paper's own rate when it has one. */
async function converter(client, { from, to, rateToXaf = null }) {
  const decimals = await decimalsOf(client, to);
  if (from === to) return { decimals, of: (n) => round(n, decimals) };
  if (from === "XAF" && Number(rateToXaf) > 0) return { decimals, of: (n) => round(n / Number(rateToXaf), decimals) };
  const fx = await currencySvc.rateMap(client, { extra: [from, to] });
  if (!fx[from] || !fx[to]) {
    throw new AppError("NO_RATE", `There is no exchange rate between ${from} and ${to}. Add it in Master Data, Currencies.`, 422);
  }
  // The map says how many units of each currency one unit of the base is worth.
  return { decimals, of: (n) => round((n * fx[to]) / fx[from], decimals) };
}

/** The five charges as the paper writes them, each on its line of the catalogue. */
async function chargesFor(client, result, paper) {
  const items = new Map((await repo.chargeItems(client)).map((i) => [i.charge_code, i]));
  const { decimals, of } = await converter(client, { from: result.currency, ...paper });
  const percent = round(result.vat_rate * 100, 4);
  return result.charges.map((c) => {
    const item = items.get(c.code);
    const amount = of(c.amount);
    return {
      charge: c.code,
      dictionary_item_id: item ? item.dictionary_item_id : null,
      label: item ? item.label_en || item.label_fr : NAMES[c.code],
      label_fr: item ? item.label_fr : null,
      amount, vat_percent: percent, vat: percentOf(amount, percent, decimals),
    };
  });
}

const sameCharge = (line, c) => (c.dictionary_item_id
  ? String(line.dictionary_item_id || "") === String(c.dictionary_item_id)
  : !line.dictionary_item_id && String(line.label || "").trim().toLowerCase() === c.label.toLowerCase());

/**
 * The paper's lines with these charges on them. Pure.
 *
 * @param {object[]} lines    the lines as they stand
 * @param {object[]} charges  chargesFor's answer
 * @param {Function} write    (charge, lineOrNull) => the line, at that amount
 * @param {Function} [held]   lines that may not go: money was asked against them
 * @returns {{ lines: object[], moves: {charge,label,label_fr,was,now}[] }}
 */
function putCharges(lines, charges, write, { held = () => false, amountOf } = {}) {
  const moves = [];
  const becomes = new Map();
  const added = [];
  for (const c of charges) {
    const there = lines.filter((l) => sameCharge(l, c));
    const keep = there.find(held) || there[0] || null;
    for (const l of there) {
      if (l === keep && (c.amount > 0 || held(l))) becomes.set(l, write(c, l));
      else becomes.set(l, held(l) ? write({ ...c, amount: 0, vat: 0 }, l) : null);
    }
    if (!keep && c.amount > 0) added.push(write(c, null));
    const was = there.reduce((sum, l) => sum + amountOf(l), 0);
    if (was !== c.amount) moves.push({ charge: c.charge, label: c.label, label_fr: c.label_fr, was, now: c.amount });
  }
  return { lines: [...lines.map((l) => (becomes.has(l) ? becomes.get(l) : l)).filter(Boolean), ...added], moves };
}

/** The file's estimate as it is saved, or why there is none. */
async function fileResult(client, dossierId) {
  const est = await service.estimateFile(client, dossierId, {});
  if (!est.result) {
    throw new AppError("NOT_ENOUGH", "The file does not say enough to count its extra charges yet.", 422, { missing: est.missing });
  }
  if (!est.editable) throw new AppError("LOCKED", "This operations file is closed. Reopen it to change its papers.", 422);
  return est;
}

/* ── The costing ──────────────────────────────────────────────────────────── */

const HOW = { DRAFT: "EDIT", APPROVED_LOCKED: "VERSION" };

/** What the file's costing would become, with nothing written. */
async function planCosting(client, dossierId) {
  const { result } = await fileResult(client, dossierId);
  const live = await costingRepo.liveForDossier(client, dossierId);
  const costing = live ? await costingRepo.get(client, live.costing_id) : null;
  const paper = { to: costing ? costing.currency : "XAF", rateToXaf: costing ? costing.exchange_rate_to_xaf : null };
  const decimals = await decimalsOf(client, paper.to);
  const charges = await chargesFor(client, result, paper);
  const now = costing ? await costingRepo.listLines(client, costing.costing_id) : [];
  const claimed = new Set((await costingRepo.claimsOnLines(client, now.map((l) => l.costing_line_id))).map((c) => String(c.costing_line_id)));
  const held = (l) => claimed.has(String(l.costing_line_id));
  const vat = await companySalesVat(client, { entityId: await repo.fileEntity(client, dossierId) });
  const write = (c, l) => ({
    ...(l || {}),
    dictionary_item_id: c.dictionary_item_id, label: (l && l.label) || c.label,
    qty: 1, unit_cost: c.amount, is_disbursement: true, tax_code_id: null,
    // One amount for every container, whatever its type. A line money was asked
    // against keeps its own, which is part of what identifies it.
    container_type_ref_id: l && held(l) ? l.container_type_ref_id : null,
    upstream_vat_rate_percent: c.vat_percent,
    upstream_vat_tax_code_id: Number(vat.rate_percent) === c.vat_percent ? vat.tax_code_id : null,
  });
  const amountOf = (l) => round(Number(l.qty) * Number(l.unit_cost), decimals);
  const next = putCharges(now, charges, write, { held, amountOf });
  return {
    how: costing ? HOW[costing.status] || "WAIT" : "CREATE",
    costing: costing && { costing_id: costing.costing_id, doc_number: costing.doc_number, status: costing.status },
    /** A version already waits for approval: this one would replace it. */
    replaces: Boolean(costing && (await versions.waiting(client, costing.costing_id))),
    currency: paper.to,
    leave_on: result.leave_on,
    changes: next.moves,
    // The whole costing before VAT, its other lines included.
    was: sumOf(now.map(amountOf), decimals),
    now: sumOf(next.lines.map(amountOf), decimals),
    lines: next.lines,
  };
}

/** The same, for the screen: the lines themselves stay on the server. */
async function costingPreview(client, dossierId) {
  const shown = await planCosting(client, dossierId);
  delete shown.lines;
  return shown;
}

/**
 * Put the file's extra charges on its costing. `mayCreate`: whether this person
 * may raise a costing where the file has none.
 */
async function updateCosting(client, dossierId, { reason = null, mayCreate = true } = {}, actor = {}) {
  const plan = await planCosting(client, dossierId);
  if (plan.how === "WAIT") {
    throw new AppError("COSTING_WAITING", "The costing is waiting for a decision. Update it once it is decided.", 409);
  }
  if (!plan.changes.length) throw new AppError("NOTHING_CHANGED", "The costing already has these extra charges.", 409);
  if (plan.how === "CREATE") {
    if (!mayCreate) throw new AppError("FORBIDDEN", "You may not create a costing. Ask someone who can.", 403);
    const made = await costings.createDraft(client, { data: { dossier_id: dossierId, currency: plan.currency, lines: plan.lines }, actor });
    return { how: plan.how, costing_id: made.costing_id };
  }
  const id = plan.costing.costing_id;
  if (plan.how === "EDIT") await costings.updateDraft(client, { id, lines: plan.lines, actor });
  else await versions.propose(client, { costingId: id, lines: plan.lines, reason, actor });
  return { how: plan.how, costing_id: id };
}

/* ── A quotation ──────────────────────────────────────────────────────────── */

/**
 * Put the charges on a quotation: the draft chosen, or a new one. From a file
 * (`dossierId`) or from the figures of the simulator (`question`).
 */
async function putOnQuotation(client, { dossierId = null, question = null, quotationId = null, clientId = null }, actor = {}) {
  // A simulation made from a file is quoted to that file's client.
  const about = dossierId || (question && question.dossier_id) || null;
  const result = dossierId ? (await fileResult(client, dossierId)).result : await service.estimate(client, { ...question, discount_percent: null });
  const draft = quotationId ? await quotationRepo.get(client, quotationId) : null;
  if (quotationId && !draft) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  const paper = { to: draft ? draft.currency : result.currency };
  const decimals = await decimalsOf(client, paper.to);
  const charges = await chargesFor(client, result, paper);
  if (!charges.some((c) => c.amount > 0)) {
    throw new AppError("NOTHING_CHARGED", "No extra charge is due on these dates, so there is nothing to quote.", 409);
  }
  const write = (c, l) => ({
    ...(l || {}),
    dictionary_item_id: c.dictionary_item_id, label: (l && l.label) || c.label,
    qty: 1, unit_cost: c.amount, unit_price: c.amount, supplier_vat_amount: c.vat,
    is_disbursement: true, tax_code_id: null, container_type_ref_id: null,
  });
  if (draft) {
    const now = await quotationRepo.listLines(client, quotationId);
    const next = putCharges(now, charges, write, { amountOf: (l) => round(Number(l.qty) * Number(l.unit_price), decimals) });
    await quotations.updateDraft(client, { id: quotationId, lines: next.lines, actor });
    return { quotation_id: quotationId };
  }
  const file = about ? await repo.fileParty(client, about) : null;
  const made = await quotations.createDraft(client, {
    data: {
      client_id: (file && file.client_id) || clientId, entity_id: (file && file.entity_id) || undefined, dossier_id: file ? about : null,
      currency: paper.to, title: file ? file.title : null, lines: charges.filter((c) => c.amount > 0).map((c) => write(c, null)),
    },
    actor,
  });
  return { quotation_id: made.quotation_id };
}

module.exports = { costingPreview, updateCosting, putOnQuotation, putCharges, chargesFor, CHARGES: extraCharge.CHARGES };
