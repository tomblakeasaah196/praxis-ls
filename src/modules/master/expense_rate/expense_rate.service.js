/**
 * Expense rate cards (MOD-10) — effective-dated tariff rows per dictionary
 * item, scoped by a rate provider (shipping line / airline / authority — NULL
 * means "the item's default") and a container type (NULL means "no equipment
 * dimension" — an authority fee per BL, an air rate priced by weight). The
 * resolver picks the most specific rate effective at a date, cascading down
 * to the carrier's general rate and then the plain default. SQL is in the repo.
 */
"use strict";

const repo = require("./expense_rate.repo");
const providerRepo = require("../rate_provider/rate_provider.repo");
const events = require("./expense_rate.events");
const rules = require("./expense_rate.rules");
const importer = require("./expense_rate.import");
const { resolveContext } = require("../../../services/spreadsheet");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { dayFirst } = require("../../../shared/date/day-first");
const { expenseRate } = require("@praxis/shared");
const currencyRepo = require("../currency/currency.repo");
const { companyToday } = require("../../../services/documents/numbering.service");

const ref = (id) => "expense_rate:" + id;
const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
/** The day before an ISO day: where a superseded rate's window closes. */
const dayBefore = (iso) => new Date(Date.parse(dayOf(iso) + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);

/** The company's base currency: what a rate is in unless someone says
 *  otherwise (services audit X-06; never a hard-coded XAF). */
async function baseCurrency(client) {
  return currencyRepo.getBaseCode(client);
}

/** provider_kind is a denormalised cache of rate_provider.kind, kept only so
 *  a rate row still reads as "an authority fee" without a join in the hot
 *  costing/simulation path — the FK is the source of truth. */
async function resolveProviderKind(client, rateProviderId) {
  if (!rateProviderId) return null;
  const p = await providerRepo.get(client, rateProviderId);
  if (!p) throw new AppError("NOT_FOUND", "That carrier or authority was not found.", 404);
  return p.kind;
}

/**
 * The VAT rate a line's VAT-inclusive price would be divided by, and whether
 * the question is offered at all (meeting 6, F4). The rate dialog shows it
 * before saving; applyVatBasis uses the same answer to store the HT.
 */
async function vatBasisFor(client, { dictionaryItemId, date = null }) {
  const line = await repo.lineVat(client, dictionaryItemId, date || (await companyToday(client)));
  if (!line) throw new AppError("NOT_FOUND", "Dictionary item not found", 404);
  const isDisbursement = line.is_disbursement === true;
  const rate = line.source && line.rate_percent !== null && line.rate_percent !== undefined ? Number(line.rate_percent) : null;
  return {
    dictionary_item_id: line.dictionary_item_id,
    is_disbursement: isDisbursement,
    // A débours is always HT; a line with no VAT rate anywhere cannot be divided.
    offered: !isDisbursement && rate !== null,
    vat_rate_percent: rate,
    tax_code_id: rate === null ? null : line.tax_code_id || null,
    tax_code: rate === null ? null : line.code || null,
    // "line" = the line's own tax code; "standard" = the tenant's standard rate.
    source: rate === null ? null : line.source,
  };
}

/**
 * The columns a rate writes for its VAT basis (meeting 6, F4).
 *
 * Off (the default): the figure IS the HT and is stored as given. On: the
 * figure is TTC — `rate` becomes TTC ÷ (1 + the line's VAT rate), unrounded
 * here (the numeric(18,2) column is the only rounding), and the typed figure
 * and the rate it was divided by are kept beside it so both can be shown.
 * Every reader of `expense_rate.rate` keeps reading HT, so a costing adds VAT
 * once. The four columns are only ever written together, from here — the
 * consistency rule 14344 leaves to the service rather than a CHECK.
 */
async function applyVatBasis(client, { dictionaryItemId, figure, priceIncludesVat = false, date = null }) {
  if (priceIncludesVat !== true) {
    return { rate: figure, price_includes_vat: false, rate_ttc: null, vat_rate_percent: null, vat_tax_code_id: null };
  }
  const basis = await vatBasisFor(client, { dictionaryItemId, date });
  if (basis.is_disbursement) {
    throw new AppError("DEBOURS_ALWAYS_HT", "A disbursement is always entered HT: it carries no VAT of ours, so “Price includes VAT” does not apply to it.", 422);
  }
  if (basis.vat_rate_percent === null) {
    throw new AppError("NO_VAT_RATE", "No VAT rate is set up for this line, so a VAT-inclusive price cannot be converted. Enter the HT figure instead.", 422);
  }
  return {
    rate: expenseRate.htFromTtc(figure, basis.vat_rate_percent),
    price_includes_vat: true,
    rate_ttc: Number(figure),
    vat_rate_percent: basis.vat_rate_percent,
    vat_tax_code_id: basis.tax_code_id,
  };
}

/**
 * THE ONE SUPERSEDE PATH (services audit ER-01, ER-02, decision D1). Every
 * write that opens a rate goes through here, inside the caller's transaction:
 * the Expense Rates grid and the dictionary's pencil (via
 * financial_dictionary.openRateSeries), "apply to all carriers", POST
 * /expense-rates, the import, and the AI. Nothing else writes a rate's window,
 * so a series never holds two rates in force on one day.
 *
 *   - a rate of the series that starts AFTER the new one: refused, naming its
 *     day. It has not started, so it can be withdrawn first;
 *   - a rate that starts ON the new one's day: replaced in place (D1, the
 *     correction of a rate typed wrong the day it starts), but only when that
 *     day is today or later: a rate already in force on an earlier day priced
 *     costings and is superseded, never edited;
 *   - every rate that starts before and is still open on that day (open-ended,
 *     or ending on or after it): closed the day before.
 *
 * Returns { before, row, replaced }: `before` is the rate closed or replaced.
 */
async function openSeries(client, dictionaryItemId, data) {
  const key = {
    rateProviderId: data.rate_provider_id || null,
    containerTypeRefId: data.container_type_ref_id || null,
  };
  const providerKind = await resolveProviderKind(client, key.rateProviderId);
  const from = data.effective_from ? dayOf(data.effective_from) : await companyToday(client);
  if (data.effective_to && dayOf(data.effective_to) < from) {
    throw new AppError("BAD_WINDOW", "A rate cannot end before it starts.", 422);
  }
  // "Price includes VAT" (meeting 6, F4): resolved before anything is closed,
  // so a refusal (a débours, a line with no VAT rate) leaves the series as it was.
  const basis = await applyVatBasis(client, { dictionaryItemId, figure: data.rate, priceIncludesVat: data.price_includes_vat === true, date: from });
  const currency = data.currency || (await baseCurrency(client));
  if (!currency) throw new AppError("NO_BASE_CURRENCY", "Set the company's base currency first, or name a currency for this rate.", 422);

  const rows = await repo.seriesFrom(client, dictionaryItemId, key, from);
  const later = rows.find((r) => dayOf(r.effective_from) > from);
  if (later) {
    throw new AppError(
      "LATER_RATE_SET",
      `A rate from ${dayFirst(later.effective_from)} is already set here. Withdraw it first, or start this rate after that day.`,
      422,
    );
  }
  const sameDay = rows.find((r) => dayOf(r.effective_from) === from);
  if (sameDay) {
    if (from < (await companyToday(client))) {
      throw new AppError(
        "RATE_IN_FORCE",
        `This rate has been in force since ${dayFirst(from)} and cannot be changed. Set a new rate from a later day.`,
        422,
      );
    }
    // A legacy overlap (two rates open on this day) is closed too.
    for (const r of rows) if (dayOf(r.effective_from) < from) await repo.setWindowEnd(client, r.expense_rate_id, dayBefore(from));
    const row = await repo.update(client, sameDay.expense_rate_id, {
      provider_kind: providerKind,
      ...basis,
      currency,
      effective_to: data.effective_to || null,
      note: data.note || null,
    });
    return { before: sameDay, row, replaced: true };
  }
  const closing = rows.filter((r) => dayOf(r.effective_from) < from);
  for (const r of closing) await repo.setWindowEnd(client, r.expense_rate_id, dayBefore(from));
  const row = await repo.insert(client, {
    dictionary_item_id: dictionaryItemId,
    rate_provider_id: key.rateProviderId,
    container_type_ref_id: key.containerTypeRefId,
    provider_kind: providerKind,
    ...basis,
    currency,
    effective_from: from,
    effective_to: data.effective_to || null,
    note: data.note || null,
  });
  return { before: closing[closing.length - 1] || null, row, replaced: false };
}

/**
 * Withdraw a rate that has not started (decision D1): it is deleted and the
 * rate it closed is open again, with the window it had before. A rate already
 * in force priced costings and is never withdrawn: set a new one instead. In
 * the caller's transaction. Returns { before, reopened }.
 */
async function withdrawCore(client, rate) {
  if (!rate) throw new AppError("NOT_FOUND", "Expense rate not found", 404);
  if (dayOf(rate.effective_from) <= (await companyToday(client))) {
    throw new AppError(
      "RATE_STARTED",
      `This rate has been in force since ${dayFirst(rate.effective_from)}, so it cannot be withdrawn. Set a new rate instead.`,
      422,
    );
  }
  const previous = await repo.closedBefore(client, rate, dayBefore(rate.effective_from));
  await repo.remove(client, rate.expense_rate_id);
  const reopened = previous ? await repo.setWindowEnd(client, previous.expense_rate_id, rate.effective_to || null) : null;
  return { before: rate, reopened };
}

/** POST /expense-rates, the AI's create_expense_rate and every import row:
 *  the same supersede as the grid, in a transaction of its own. */
async function create(client, { dictionaryItemId, rateProviderId = null, containerTypeRefId = null, rate, currency = null, effectiveFrom = null, effectiveTo = null, note = null, priceIncludesVat = false, actor = {} }) {
  if (!(Number(rate) >= 0)) throw new AppError("BAD_RATE", "The rate cannot be negative.", 422);
  await client.query("BEGIN");
  try {
    const { before, row, replaced } = await openSeries(client, dictionaryItemId, {
      rate_provider_id: rateProviderId,
      container_type_ref_id: containerTypeRefId,
      rate,
      currency,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      note,
      price_includes_vat: priceIncludesVat === true,
    });
    await audit(client, { actorUserId: actor.user_id || null, action: replaced ? events.REPLACED : events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.expense_rate_id), before, after: row, partOf: await repo.lineRef(client, dictionaryItemId) });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * A rate is superseded, never edited (services audit ER-02): its figure, its
 * window and its scope are what costings priced from. What may change is the
 * NOTE, which prices nothing. Anything else is refused with the way to do it.
 */
async function update(client, { id, patch = {}, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Expense rate not found", 404);
  const other = Object.keys(patch).filter((k) => k !== "note" && patch[k] !== undefined);
  if (other.length) {
    throw new AppError("RATE_NOT_EDITABLE", "A rate is never edited. Set a new rate from a date instead: the one in force closes the day before.", 422);
  }
  if (patch.note === undefined) return before;
  const row = await repo.update(client, id, { note: patch.note || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row, partOf: await repo.lineRef(client, before.dictionary_item_id) });
  return row;
}

/** DELETE /expense-rates/:id: a withdrawal, the same as the grid's (D1). */
async function remove(client, { id, actor = {} }) {
  await client.query("BEGIN");
  try {
    const { before, reopened } = await withdrawCore(client, await repo.get(client, id));
    await audit(client, { actorUserId: actor.user_id || null, action: events.WITHDRAWN, moduleKey: events.MODULE, entityRef: ref(id), before, after: reopened, partOf: await repo.lineRef(client, before.dictionary_item_id) });
    await client.query("COMMIT");
    return { deleted: true, reopened: reopened ? reopened.expense_rate_id : null };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Resolve the effective rate for an item at a date (used by simulators/costing). */
async function resolve(client, { dictionaryItemId, date = null, rateProviderId = null, containerTypeRefId = null }) {
  const rows = await repo.forItem(client, dictionaryItemId);
  return rules.pickRate(rows, { date: date || (await companyToday(client)), rateProviderId, containerTypeRefId });
}

/**
 * Rates in force, entered HT, whose note says the price includes VAT ("TTC",
 * "VAT inclusive", "TVA incluse") — listed for a person to review, never
 * changed (F4: existing rates are not re-divided on a guess about a note).
 */
async function vatReview(client) {
  const rows = (await repo.vatNoteCandidates(client)).filter((r) => expenseRate.noteSaysTtc(r.note));
  return { count: rows.length, rates: rows };
}

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);

// ── G7: bulk Excel import (meeting §11.3) ───────────────────────────────────

/** The registers the template's Reference sheet and the row resolution read. */
async function importContext(client) {
  // Sequential: one pinned client, and pg serialises the queries anyway.
  const dictionaryItems = await repo.listDictionaryItems(client);
  const rateProviders = await repo.listProviders(client);
  const containerTypes = await repo.listContainerTypes(client);
  const base = await baseCurrency(client);
  return { dictionaryItems, rateProviders, containerTypes, baseCurrency: base };
}

/** The .xlsx a user downloads: the column contract + this tenant's real values.
 *  Branded via resolveContext on the caller's connection — the template is the
 *  artefact a customer sees first, so it wears the tenant's colours. */
async function importTemplate(client, { lang = "en" } = {}) {
  const [ctx, context] = await Promise.all([
    importContext(client),
    resolveContext(client, { title: lang === "fr" ? "Modèle d'importation des tarifs" : "Expense Rates Import Template" }),
  ]);
  return importer.buildTemplate({ ...ctx, context, lang });
}

/** Parse + validate an upload. Writes NOTHING — staging first, like the dict
 *  importer, so the user sees exactly what will be created before commit. */
async function importValidate(client, { buffer }) {
  const parsed = await importer.parseUploaded(buffer);
  const ctx = await importContext(client);
  const { valid, rejected } = rules.partitionImport(parsed.rows, ctx);
  return {
    sheet: parsed.sheet,
    parsed: parsed.rows.length,
    valid,
    rejected,
    summary: { total: parsed.rows.length, valid: valid.length, rejected: rejected.length },
  };
}

/**
 * Commit the valid rows. PARTIAL by design — each row is its own create, so a
 * 400-row import never rolls back wholesale because one row fails. Rows are
 * RE-validated server-side from the raw cell values (the client round-trip is
 * a convenience, not a security boundary), and each insert goes through
 * repo.insert's WRITABLE allow-list.
 */
async function importCommit(client, { rows = [], actor }) {
  const ctx = await importContext(client);
  const lookups = rules.buildLookups(ctx);
  const created = [];
  const rejected = [];
  const checked = [];
  for (const entry of rows) {
    const rowNumber = entry.row || null;
    const check = rules.validateImportRow(entry.raw || {}, lookups, { baseCurrency: ctx.baseCurrency });
    if (!check.valid) rejected.push({ row: rowNumber, reasons: check.reasons, raw: entry.raw || {} });
    else checked.push({ rowNumber, data: check.data, raw: entry.raw || {} });
  }
  // Oldest first, so a sheet carrying a series' history (last year's rate and
  // this year's) loads it in order through the same supersede as the grid
  // (services audit ER-02): each row closes the one before it, and none
  // overlaps. A sheet in any order gives the same result.
  checked.sort((a, b) => (a.data.effective_from < b.data.effective_from ? -1 : a.data.effective_from > b.data.effective_from ? 1 : 0));
  for (const { rowNumber, data, raw } of checked) {
    try {
      const row = await create(client, {
        dictionaryItemId: data.dictionary_item_id,
        rateProviderId: data.rate_provider_id,
        containerTypeRefId: data.container_type_ref_id,
        rate: data.rate,
        currency: data.currency,
        effectiveFrom: data.effective_from,
        effectiveTo: data.effective_to,
        note: data.note,
        actor,
      });
      created.push({ row: rowNumber, expense_rate_id: row.expense_rate_id, rate: row.rate, dictionary_item_id: row.dictionary_item_id });
    } catch (err) {
      rejected.push({ row: rowNumber, reasons: [err.message || "This row could not be saved."], raw });
    }
  }
  rejected.sort((a, b) => (a.row || 0) - (b.row || 0));
  const summary = { attempted: rows.length, created: created.length, rejected: rejected.length };
  if (created.length) {
    await emitEvent(client, { eventTypeKey: events.IMPORTED, moduleKey: events.MODULE, entityRef: "expense_rate:import", actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.IMPORTED, moduleKey: events.MODULE, entityRef: "expense_rate:import", after: summary });
  }
  return { created, rejected, summary };
}

module.exports = { create, update, remove, resolve, get, list, importTemplate, importValidate, importCommit, vatBasisFor, applyVatBasis, vatReview, openSeries, withdrawCore, baseCurrency, dayBefore };
