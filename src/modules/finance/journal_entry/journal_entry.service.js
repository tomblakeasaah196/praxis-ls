/**
 * Ledger posting engine — the real domain service (KB §22/§23).
 * Public surface:
 *   post(client, input)      build + (optionally) validate one balanced entry
 *   reverse(client, opts)    linked contra entry for a validated entry (#23.16)
 *   get(client, entryId)     entry + its lines
 *   list(client, query)      recent entries (journal_id/period_id/status filters)
 * buildAndInsert is the reusable primitive (assumes an open transaction) so
 * Phase-1 invoicing posts through the same path. The DB triggers in
 * 0220_ledger.sql are the final authority on balance/immutability.
 */
"use strict";

const repo = require("./journal_entry.repo");
const events = require("./journal_entry.events");
const { assertBalanced, assertNoCompensation } = require("./journal_entry.rules");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { withMoneyLog } = require("../../../shared/observability/money-log");
const fx = require("../../../shared/finance/foreign-currency");
const { currenciesHeld } = require("../../../shared/finance/treasury-account");
const { AppError } = require("../../../utils/errors");
const { companyToday } = require("../../../services/documents/numbering.service");

const money = (v) => Number(v || 0).toFixed(2);

/**
 * A line in another currency keeps the rate that turned it into francs (KB
 * §23, rule 12). One that says none takes the day's: written at 1, its 5,000
 * euros were 5,000 francs in the books (E2E-95).
 */
async function withRates(client, lines, date) {
  const rated = [];
  for (const l of lines) {
    const bare = !fx.isBase(l.currency) && !(Number(l.fx_rate) > 0);
    rated.push(bare ? { ...l, fx_rate: await fx.rateToBase(client, l.currency, date) } : l);
  }
  return rated;
}

/**
 * A bank, a till or a mobile money account holds one currency, and its balance
 * adds the amounts of its lines as they are: 655,957 francs written on an
 * account in euros would be read as 655,957 euros (E2E-95).
 */
async function assertHeldCurrency(client, lines, entityId) {
  const codeOf = (l) => String(l.account_code || "").trim();
  const held = await currenciesHeld(client, { codes: [...new Set(lines.map(codeOf).filter((c) => c.startsWith("5")))], entityId });
  const wrong = lines.find((l) => held.has(codeOf(l)) && held.get(codeOf(l)) !== (l.currency || fx.BASE));
  if (!wrong) return;
  const code = codeOf(wrong);
  const currency = held.get(code);
  throw new AppError(
    "ACCOUNT_CURRENCY",
    `Account ${code} is kept in ${currency}, so its line must be in ${currency} too. Record this money as a receipt, a payment or a transfer: they work the rate out.`,
    422,
    { account: { code, currency } },
  );
}

async function buildAndInsert(client, input) {
  const {
    journalId = null, journalCode = null, entityId, entryDate,
    description = null, sourceDocRef = null, source = "SYSTEM_AUTO",
    correctsEntryId = null, reversalReason = null,
    validate = true, actor = {}, ip = null,
  } = input;

  if (!entityId) throw new AppError("ENTITY_REQUIRED", "entityId is required", 422);
  if (!entryDate) throw new AppError("DATE_REQUIRED", "entryDate is required", 422);
  const lines = await withRates(client, input.lines || [], entryDate);
  assertBalanced(lines);
  assertNoCompensation(lines);
  // An entry that undoes another repeats its lines, right or wrong.
  if (!correctsEntryId) await assertHeldCurrency(client, lines, entityId);

  const journal = await repo.getJournal(client, { journalId, journalCode, entityId });
  if (!journal) throw new AppError("UNKNOWN_JOURNAL", "No journal for " + (journalCode || journalId), 422);

  const period = await openPeriodFor(client, { entityId, entryDate });

  if (validate && !sourceDocRef) throw new AppError("SOURCE_DOC_REQUIRED", "A validated entry requires source_doc_ref", 422);

  await repo.lockSequence(client, journal.journal_id, period.period_id);
  const entryNo = await repo.nextEntryNo(client, journal.journal_id, period.period_id);

  const entry = await repo.insertEntry(client, {
    journal_id: journal.journal_id,
    entity_id: entityId,
    period_id: period.period_id,
    entry_no: entryNo,
    entry_date: entryDate,
    description,
    source_doc_ref: sourceDocRef,
    status: "draft",
    source,
    corrects_entry_id: correctsEntryId,
    reversal_reason: reversalReason,
    created_by: await resolveActorId(client, actor.user_id),
    ip,
  });

  const lineRows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    /// eslint-disable-next-line no-await-in-loop
    const row = await repo.insertLine(client, {
      entry_id: entry.entry_id,
      account_code: String(ln.account_code).trim(),
      debit: money(ln.debit),
      credit: money(ln.credit),
      dossier_id: ln.dossier_id || null,
      dictionary_item_id: ln.dictionary_item_id || null,
      is_disbursement: ln.is_disbursement === true,
      tax_code_id: ln.tax_code_id || null,
      currency: ln.currency || "XAF",
      fx_rate: ln.fx_rate || 1,
      line_no: i + 1,
    });
    lineRows.push(row);
  }

  let finalEntry = entry;
  if (validate) {
    finalEntry = await repo.setStatus(client, entry.entry_id, {
      status: "validated",
      validated_at: new Date().toISOString(),
    });
  }

  const eventKey = correctsEntryId ? events.REVERSED : events.POSTED;
  await emitEvent(client, {
    eventTypeKey: eventKey, moduleKey: events.MODULE,
    entityRef: "journal_entry:" + entry.entry_id, actorUserId: actor.user_id || null,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: eventKey, moduleKey: events.MODULE,
    entityRef: "journal_entry:" + entry.entry_id, after: finalEntry, ip,
  });

  return { entry: finalEntry, lines: lineRows };
}

/** What the money log records about one posting, before and after. */
const postedFields = (input) => (out) => ({
  journal: input.journalCode || input.journalId || null,
  entity_id: input.entityId || null,
  entry_date: input.entryDate || null,
  source: input.source || null,
  source_doc_ref: input.sourceDocRef || null,
  lines: Array.isArray(input.lines) ? input.lines.length : 0,
  debit: (input.lines || []).reduce((a, l) => a + Number(l.debit || 0), 0),
  entry_id: out && out.entry ? out.entry.entry_id : null,
  entry_no: out && out.entry ? out.entry.entry_no : null,
});

async function post(client, input) {
  // OBS L2: every posting in the product funnels through here — determination
  // .postDocument, invoice posting, receipts, credit notes and depreciation all
  // call journalEntry.post or buildAndInsert. Instrumenting the funnel rather
  // than each of the nine finance modules is what makes the events uniform
  // enough to query; the document-level services add their own line on top for
  // the business fact ("invoice X was posted"), which is a different question
  // from "entry Y was written".
  return withMoneyLog(
    "entry.posted",
    postedFields(input),
    async () => {
      await client.query("BEGIN");
      try {
        const result = await buildAndInsert(client, input);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    },
  );
}

/**
 * Post one entry inside the CALLER's transaction (PAY-03): the caller's own
 * writes and the entry commit or roll back together, so a document cannot move
 * on while its entry failed. `post` cannot be used there: it opens and commits
 * its own transaction, which on a shared connection commits the caller's too.
 *
 * The balance and no-compensation checks are constraint triggers deferred to
 * COMMIT (0220, 0464). They are made to fire HERE, so a refusal is thrown from
 * this call, where the caller can name it, and not from a COMMIT that knows
 * nothing about what was being posted.
 */
async function postWithin(client, input) {
  return withMoneyLog("entry.posted", postedFields(input), async () => {
    const out = await buildAndInsert(client, input);
    // trg_entry_one_exit too (15530): a class-5 credit that no payment request
    // authorised is refused HERE, at the statement that wrote it, not at a
    // COMMIT three calls later where the error names nobody.
    await client.query("SET CONSTRAINTS trg_entry_balanced, trg_entry_no_compensation, trg_entry_one_exit IMMEDIATE");
    return out;
  });
}

async function reverse(client, { entryId, reason = null, entryDate = null, actor = {}, ip = null }) {
  // OBS L2. A reversal is the most consequential thing anyone does to a closed
  // ledger and it was completely silent — including the two refusals below,
  // which are exactly the events someone rings up about.
  return withMoneyLog(
    "entry.reversed",
    (out) => ({
      reverses_entry_id: entryId,
      reason,
      entry_id: out && out.entry ? out.entry.entry_id : null,
      entry_no: out && out.entry ? out.entry.entry_no : null,
    }),
    () => reverseCore(client, { entryId, reason, entryDate, actor, ip }),
  );
}

const isoDay = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

/** What is wrong with the month of a day, and the first day that can be used instead. */
async function whyNotOpen(client, { entityId, entryDate, period }) {
  const day = isoDay(entryDate);
  const start = await repo.booksStart(client, entityId);
  const open = start ? await repo.earliestOpenPeriod(client, { entityId, onOrAfter: period ? day : start }) : null;
  return { day, reason: period ? "CLOSED" : start ? "NO_MONTH" : "NO_BOOKS", first_open: open ? isoDay(open.starts_on) : null };
}

/**
 * "The books have no month for 28/12/2026. The first open month starts on
 * 01/01/2027." It said "No accounting period covers 2026-12-28", which names
 * neither what is missing nor what to pick instead (PAY-08). `books` carries
 * the same facts for a screen to say it in the reader's language.
 */
function dayRefused(books) {
  const dmy = (d) => d.split("-").reverse().join("/");
  const day = dmy(books.day);
  const first = books.first_open ? dmy(books.first_open) : null;
  // Whole sentences, word for word the screens' own (client/src/lib/books-day.ts): one French for both.
  if (books.reason === "CLOSED") {
    return new AppError("PERIOD_NOT_OPEN", first
      ? `The month of ${day} is closed in the books. The next open month starts on ${first}.`
      : `The month of ${day} is closed in the books.`, 422, { books });
  }
  if (books.reason === "NO_BOOKS") {
    return new AppError("NO_PERIOD", `The books have no month for ${day}: this company's accounting months are not set up yet.`, 422, { books });
  }
  return new AppError("NO_PERIOD", first
    ? `The books have no month for ${day}. The first open month starts on ${first}.`
    : `The books have no month for ${day}.`, 422, { books });
}

/**
 * The month an entry on this day goes into; refuses a day the books cannot
 * take. A document that waits for an approval asks before it is sent, so its
 * approver is never the one to learn that the month does not exist (E2E-88).
 */
async function openPeriodFor(client, { entityId, entryDate }) {
  const period = await repo.getPeriodForDate(client, { entityId, date: entryDate });
  if (period && period.status === "OPEN") return period;
  throw dayRefused(await whyNotOpen(client, { entityId, entryDate, period }));
}

/** The same, for a screen to show while the day is being chosen: null when the books can take it. */
async function dayNotOpen(client, { entityId, entryDate }) {
  const period = await repo.getPeriodForDate(client, { entityId, date: entryDate });
  return period && period.status === "OPEN" ? null : whyNotOpen(client, { entityId, entryDate, period });
}

/**
 * Reverse one validated entry inside the CALLER's transaction, as `postWithin`
 * posts one: the document that caused it and its reversal move together or not
 * at all. A payroll cancelled before it is paid uses it (PAY-12).
 */
async function reverseWithin(client, { entryId, reason = null, entryDate = null, actor = {}, ip = null }) {
  return withMoneyLog(
    "entry.reversed",
    (out) => ({
      reverses_entry_id: entryId, reason,
      entry_id: out && out.entry ? out.entry.entry_id : null,
      entry_no: out && out.entry ? out.entry.entry_no : null,
    }),
    async () => {
      const out = await writeReversal(client, { entryId, reason, entryDate, actor, ip });
      await client.query("SET CONSTRAINTS trg_entry_balanced, trg_entry_no_compensation IMMEDIATE");
      return out;
    },
  );
}

async function reverseCore(client, input) {
  await client.query("BEGIN");
  try {
    const result = await writeReversal(client, input);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function writeReversal(client, { entryId, reason, entryDate, actor, ip }) {
  const original = await repo.getEntry(client, entryId);
  if (!original) throw new AppError("NOT_FOUND", "Entry not found", 404);
  if (original.status !== "validated") throw new AppError("NOT_REVERSIBLE", "Only a validated entry can be reversed", 422);
  // #23.16 one reversal per entry — never over-reverse. (The DB unique index
  // ux_one_reversal_per_entry is the final authority; this is the friendly 409.)
  const existing = await client.query(
    "SELECT 1 FROM journal_entry WHERE corrects_entry_id = $1 AND status = 'validated' LIMIT 1",
    [entryId],
  );
  if (existing.rows.length) throw new AppError("ALREADY_REVERSED", "Entry has already been reversed", 409);
  const origLines = await repo.listLines(client, entryId);
  const contra = origLines.map((l) => ({
    account_code: l.account_code,
    debit: Number(l.credit),
    credit: Number(l.debit),
    dossier_id: l.dossier_id,
    dictionary_item_id: l.dictionary_item_id,
    is_disbursement: l.is_disbursement,
    tax_code_id: l.tax_code_id,
    currency: l.currency,
    fx_rate: l.fx_rate,
  }));
  const on = entryDate || (await companyToday(client, original.entity_id));
  const reversal = await buildAndInsert(client, {
    journalId: original.journal_id,
    entityId: original.entity_id,
    entryDate: on,
    description: "Reversal of entry " + original.entry_no + (reason ? ": " + reason : ""),
    sourceDocRef: original.source_doc_ref,
    source: "HUMAN_CORRECTION",
    correctsEntryId: original.entry_id,
    reversalReason: reason,
    lines: contra,
    validate: true,
    actor,
    ip,
  });
  // Whichever screen reversed it, the money of a client's deposit or receipt
  // that never came is owed again on their invoices (INV-29, INV-53), and a
  // payment that came back is told to what asked for it (INV-55).
  const reversed = { entryId, onDate: on, actor, ip };
  await require("../proforma/deposit-moves").entryReversed(client, reversed);
  await require("../smart_receivables/receipt-moves").entryReversed(client, reversed);
  await require("../../costing/cash_request/cash_request.service").entryReversed(client, reversed);
  return reversal;
}

async function get(client, entryId) {
  const entry = await repo.getEntry(client, entryId);
  if (!entry) return null;
  entry.lines = await repo.listLines(client, entryId);
  return entry;
}

/** One page of entries plus the filter total, for `X-Total-Count`. */
const listPaged = async (client, query) => {
  const found = await repo.listEntries(client, query);
  return { ...found, rows: await require("./journal_entry.sources").withPapers(client, found.rows) };
};

/** Bare array — kept for non-HTTP callers that expect a list, not an envelope. */
const list = async (client, query) => (await repo.listEntries(client, query)).rows;

/** Earliest open accounting period on or after a date — used by Budget
 *  Reconciliation settlement so a closed-period refusal can offer a concrete
 *  alternative rather than just saying "no". */
async function earliestOpenPeriod(client, { entityId, onOrAfter }) {
  return repo.earliestOpenPeriod(client, { entityId, onOrAfter });
}

/** The period covering an (entityId, date) — surfaced so callers can preflight
 *  the closed-period check and enrich the error with the line name, which
 *  buildAndInsert itself cannot know. */
async function getPeriodForDate(client, { entityId, date }) {
  return repo.getPeriodForDate(client, { entityId, date });
}

/** The first day of an entity's books (its earliest period), or null when it
 *  has none. A document dated before it belongs to the opening balances. */
const booksStart = (client, entityId) => repo.booksStart(client, entityId);

module.exports = {
  post, postWithin, booksStart, reverse, reverseWithin, get, list, listPaged, buildAndInsert, earliestOpenPeriod, getPeriodForDate,
  openPeriodFor, dayNotOpen,
};