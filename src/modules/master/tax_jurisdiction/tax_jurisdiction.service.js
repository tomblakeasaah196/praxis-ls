/**
 * Tax Jurisdiction + tax-code rate cards (MOD-07, KB §9/§10). Owns the
 * jurisdictions and their effective-dated tax codes (TVA, WHT, IS, minimum tax)
 * that account-determination and the Tax Center read. Codes are versioned by
 * effective date — you never edit a historical rate, you supersede it (a new row
 * whose effective_from opens where the prior one is expired). All SQL is in the
 * repo; validation is in the rules; event keys come from events.js.
 */
"use strict";

const repo = require("./tax_jurisdiction.repo");
const { atomically } = require("../../../shared/db/tx");
const events = require("./tax_jurisdiction.events");
const { assertRate, assertEffectiveWindow, assertPostingAccounts, assertAmountBands, pickEffective, assertOption, assertStartsAfter, dmy, shiftDay } = require("./tax_jurisdiction.rules");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const jref = (id) => "tax_jurisdiction:" + id;
const cref = (id) => "tax_code:" + id;

async function createJurisdiction(client, { countryCode = "CM", name, currency = "XAF", actor = {} }) {
  await client.query("BEGIN");
  try {
    const row = await repo.insertJur(client, { country_code: countryCode, name, currency });
    await emitEvent(client, { eventTypeKey: events.JURISDICTION_CREATED, moduleKey: events.MODULE, entityRef: jref(row.jurisdiction_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.JURISDICTION_CREATED, moduleKey: events.MODULE, entityRef: jref(row.jurisdiction_id), after: row });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function updateJurisdiction(client, { id, patch = {}, actor = {} }) {
  const before = await repo.getJur(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Jurisdiction not found", 404);
  const fields = {};
  for (const k of ["name", "currency", "country_code"]) if (patch[k] !== undefined) fields[k] = patch[k];
  const row = await repo.updateJur(client, id, fields);
  await emitEvent(client, { eventTypeKey: events.JURISDICTION_UPDATED, moduleKey: events.MODULE, entityRef: jref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.JURISDICTION_UPDATED, moduleKey: events.MODULE, entityRef: jref(id), before, after: row });
  return row;
}

async function setActive(client, { id, active, actor = {} }) {
  const before = await repo.getJur(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Jurisdiction not found", 404);
  if (!active) {
    const n = await repo.codeCount(client, id);
    // Decision D5: the screen offers Deactivate only on a jurisdiction with no
    // tax codes. This is the same rule for a caller that is not the screen.
    if (n > 0) {
      throw new AppError("IN_USE", `This jurisdiction has ${n} tax ${n === 1 ? "code" : "codes"}, so it stays active.`, 409);
    }
  }
  const row = await repo.updateJur(client, id, { is_active: active === true });
  await emitEvent(client, { eventTypeKey: events.JURISDICTION_DEACTIVATED, moduleKey: events.MODULE, entityRef: jref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: active ? "tax_jurisdiction.activated" : events.JURISDICTION_DEACTIVATED, moduleKey: events.MODULE, entityRef: jref(id), after: row });
  return row;
}

/**
 * A PAYROLL code changed: recompute the COMPUTED runs it reaches (PAY-06, owner
 * 10/12/2026), inside the same transaction as the change, each run on its own
 * savepoint. Required lazily: the payroll engine is a large module and most
 * tax-code writes (VAT, withholding) never need it.
 */
async function recomputePayroll(client, { kind, effectiveFrom, actor }) {
  if (kind !== "PAYROLL") return null;
  const payroll = require("../../hr/payroll/payroll.service");
  return payroll.recomputeForRateChange(client, { from: effectiveFrom, actor });
}

/**
 * Add a code. A PAYROLL code also recomputes the runs it reaches, and the row
 * comes back with `payroll_recompute: { recomputed, failed }` so the screen can
 * say which months moved and which could not.
 */
async function addCode(client, args) {
  return atomically(client, async () => {
    const row = await insertCode(client, args);
    const recompute = await recomputePayroll(client, { kind: row.kind, effectiveFrom: iso(row.effective_from), actor: args.actor || {} });
    return recompute ? { ...row, payroll_recompute: recompute } : row;
  });
}

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

async function insertCode(client, { jurisdictionId, code, kind, ratePercent = null, baseRule = null, appliesTo = null, recoverable = null, postsDebitAccount = null, postsCreditAccount = null, brackets = null, effectiveFrom = null, effectiveTo = null, legalReference = null, keepValues = null, actor = {} }) {
  const jur = await repo.getJur(client, jurisdictionId);
  if (!jur) throw new AppError("NOT_FOUND", "Jurisdiction not found", 404);
  assertRate({ kind, ratePercent, brackets });
  // D6: from the pick lists, or a value an earlier version already holds.
  assertOption("applies_to", appliesTo, keepValues);
  assertOption("base_rule", baseRule, keepValues);
  assertAmountBands(brackets);
  assertEffectiveWindow({ effectiveFrom, effectiveTo });
  // Meeting 7, 01:25:15 — "every account is actually mapped to their account".
  // Both sides, both postable leaves. Seed 90999 repaired the twelve that shipped
  // defective; this is what stops the thirteenth. See rules.assertPostingAccounts
  // for why `determination` passing on a half-mapped code proves nothing.
  assertPostingAccounts(
    { postsDebitAccount, postsCreditAccount },
    await repo.postableAccountCodes(client),
  );
  // atomically() joins an open transaction instead of opening a second one, so
  // supersedeCode can wrap expire+add as a single unit (DATA 5.4).
  return atomically(client, async () => {
    const row = await repo.insertCode(client, {
      jurisdiction_id: jurisdictionId, code, kind, rate_percent: ratePercent, base_rule: baseRule, applies_to: appliesTo,
      recoverable, posts_debit_account: postsDebitAccount, posts_credit_account: postsCreditAccount,
      brackets: brackets ? JSON.stringify(brackets) : null, effective_from: effectiveFrom || new Date().toISOString().slice(0, 10), effective_to: effectiveTo, legal_reference: legalReference,
    });
    await emitEvent(client, { eventTypeKey: events.CODE_CREATED, moduleKey: events.MODULE, entityRef: cref(row.tax_code_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CODE_CREATED, moduleKey: events.MODULE, entityRef: cref(row.tax_code_id), after: row });
    return row;
  });
}

/** Supersede a code: expire the current effective row and open a new one (never edit history). */
async function supersedeCode(client, { jurisdictionId, code, effectiveFrom, newRow, actor = {} }) {
  // DATA 5.4 (High). This used to COMMIT the expiry and only then call addCode,
  // which opened its own transaction. addCode runs assertRate BEFORE its BEGIN
  // and throws on a bad rate; it can also fail on insert. Either way the old
  // rate was already expired and the new one did not exist.
  //
  // The consequence is not subtle: for that (jurisdiction, code) there is then
  // NO row effective from that date, pickEffective throws NO_EFFECTIVE_CODE,
  // and EVERY INVOICE FROM THAT DATE FORWARD FAILS TO POST until someone
  // notices and inserts the row by hand. A tax-rate change is exactly the
  // operation performed under time pressure at a Finance Law boundary.
  //
  // Expire and replace are now one transaction: either the series is
  // continuous, or nothing changed.
  return atomically(client, async () => {
    const rows = await repo.codesByKey(client, jurisdictionId, code);
    const current = rows.find((r) => !r.effective_to);
    if (current) {
      // TX-01: refused before anything is written, in words that name the
      // earliest day allowed. The form's date picker has the same minimum.
      assertStartsAfter({ currentFrom: current.effective_from ? iso(current.effective_from) : null, effectiveFrom });
      const dayBefore = shiftDay(effectiveFrom, -1);
      await repo.updateCode(client, current.tax_code_id, { effective_to: dayBefore });
      await emitEvent(client, { eventTypeKey: events.CODE_EXPIRED, moduleKey: events.MODULE, entityRef: cref(current.tax_code_id), actorUserId: actor.user_id || null });
    }
    // Nested: joins this transaction rather than opening its own.
    // A stored Applies To or Base Rule that predates the lists may be carried
    // forward by the amendment unchanged (D6).
    const keepValues = new Set(rows.flatMap((r) => [r.applies_to, r.base_rule]).filter(Boolean));
    const row = await insertCode(client, { jurisdictionId, code, effectiveFrom, ...newRow, keepValues, actor });
    const recompute = await recomputePayroll(client, { kind: row.kind, effectiveFrom: iso(row.effective_from), actor });
    return recompute ? { ...row, payroll_recompute: recompute } : row;
  });
}

/**
 * Today in Douala, as an ISO day. Africa/Douala is UTC+1 all year (no daylight
 * saving), so the offset is fixed; the server's own clock zone must not decide
 * whether a version has started.
 */
const doualaToday = (now = Date.now()) => new Date(now + 3600000).toISOString().slice(0, 10);

/**
 * Withdraw a version that has not started yet (audit TX-03).
 *
 * A future version keyed by mistake used to have one way out: another Amend
 * on top of it. Withdraw deletes it and reopens the version before it, so the
 * series reads as if the mistake had never been entered: the previous version
 * runs open-ended again, or up to the day before the next one if a later
 * version exists. Only a version the previous one was closed FOR is reopened
 * (its end is the day before this one starts); a series with a deliberate gap
 * keeps it.
 *
 * A version in force today or in the past is history and is refused: it may
 * already have been posted at, and the way to change it is Amend Rate.
 */
async function withdrawVersion(client, { jurisdictionId, taxCodeId, actor = {}, today = doualaToday() }) {
  return atomically(client, async () => {
    const row = await repo.getCode(client, taxCodeId);
    if (!row || String(row.jurisdiction_id) !== String(jurisdictionId)) {
      throw new AppError("NOT_FOUND", "That version of the tax code was not found.", 404);
    }
    const from = iso(row.effective_from);
    if (from <= today) {
      throw new AppError(
        "VERSION_STARTED",
        `This version has been in force since ${dmy(from)}, so it cannot be withdrawn. Use Amend Rate to change it.`,
        409,
      );
    }
    const rows = await repo.codesByKey(client, jurisdictionId, row.code);
    const others = rows.filter((r) => String(r.tax_code_id) !== String(row.tax_code_id));
    const earlier = others.filter((r) => iso(r.effective_from) < from)
      .sort((a, b) => (iso(a.effective_from) < iso(b.effective_from) ? 1 : -1));
    const later = others.filter((r) => iso(r.effective_from) > from)
      .sort((a, b) => (iso(a.effective_from) > iso(b.effective_from) ? 1 : -1));
    const previous = earlier[0] || null;
    const next = later[0] || null;

    try {
      await repo.deleteCode(client, row.tax_code_id);
    } catch (err) {
      if (err && err.code === "23503") {
        throw new AppError("IN_USE", "A document already uses this version, so it cannot be withdrawn.", 409);
      }
      throw err;
    }

    let reopened = null;
    if (previous && previous.effective_to && iso(previous.effective_to) === shiftDay(from, -1)) {
      const effectiveTo = next ? shiftDay(iso(next.effective_from), -1) : null;
      reopened = await repo.updateCode(client, previous.tax_code_id, { effective_to: effectiveTo });
      await emitEvent(client, { eventTypeKey: events.CODE_UPDATED, moduleKey: events.MODULE, entityRef: cref(previous.tax_code_id), actorUserId: actor.user_id || null });
      await audit(client, { actorUserId: actor.user_id || null, action: events.CODE_UPDATED, moduleKey: events.MODULE, entityRef: cref(previous.tax_code_id), before: previous, after: reopened });
    }
    await emitEvent(client, { eventTypeKey: events.CODE_WITHDRAWN, moduleKey: events.MODULE, entityRef: cref(row.tax_code_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CODE_WITHDRAWN, moduleKey: events.MODULE, entityRef: cref(row.tax_code_id), before: row, after: null });

    // A PAYROLL version withdrawn may have been computed into a run already
    // (PAY-06): recompute what it reached, as adding it did.
    const recompute = await recomputePayroll(client, { kind: row.kind, effectiveFrom: from, actor });
    const out = { withdrawn: row, reopened };
    return recompute ? { ...out, payroll_recompute: recompute } : out;
  });
}

/** Read the tax code effective at a date (mirrors determination.effectiveTax). */
async function effectiveCode(client, { jurisdictionId, code, date = null }) {
  const rows = await repo.codesByKey(client, jurisdictionId, code);
  if (rows.length === 0) throw new AppError("NOT_FOUND", "This jurisdiction has no tax code " + code + ".", 404);
  return pickEffective(rows, date || new Date().toISOString().slice(0, 10));
}

async function get(client, id) {
  const jur = await repo.getJur(client, id);
  if (!jur) return null;
  jur.tax_codes = await repo.listCodes(client, id);
  // Shipped WITH the jurisdiction rather than behind its own fetch: the banner
  // that names a half-mapped code has to be on screen the first time the
  // jurisdiction renders, or the gap is one click away from invisible again —
  // which is how twelve of them survived to a live tenant review.
  jur.unmapped_codes = await repo.unmappedCodes(client, id);
  return jur;
}

/**
 * Every tax code in the tenant whose posting is unusable, across jurisdictions.
 * The go-live readiness check and the Tax Center read this; `get` carries the
 * per-jurisdiction slice for the screen's banner.
 */
const unmappedCodes = (client, jurisdictionId = null) => repo.unmappedCodes(client, jurisdictionId);
const list = (client, q) => repo.listJur(client, q);
const listCodes = (client, jurisdictionId) => repo.listCodes(client, jurisdictionId);

module.exports = { createJurisdiction, updateJurisdiction, setActive, addCode, supersedeCode, withdrawVersion, doualaToday, effectiveCode, get, list, listCodes, unmappedCodes };
