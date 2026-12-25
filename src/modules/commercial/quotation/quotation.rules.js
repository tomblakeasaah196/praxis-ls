/**
 * Quotation (MOD-27) — pure lifecycle + totals.
 * DRAFT→SENT→ACCEPTED/REJECTED/EXPIRED ; ACCEPTED→CONVERTED (to a final invoice).
 * total_ht = Σ what each line bills before our VAT (a charge passed on: its cost
 * and the supplier's VAT, @praxis/shared lineMoney); total_ttc adds VAT on taxed,
 * non-débours lines, each at its own tax code's rate (débours are pass-through,
 * never taxed: KB §6/§23.5).
 */
"use strict";
const { AppError } = require("../../../utils/errors");

const NEXT = {
  DRAFT: ["SENT"],
  SENT: ["ACCEPTED", "REJECTED", "EXPIRED"],
  ACCEPTED: ["CONVERTED"],
  REJECTED: [], EXPIRED: [], CONVERTED: [],
};
function assertTransition(from, to) {
  if (!NEXT[from] || !NEXT[from].includes(to)) throw new AppError("BAD_STATE", `Cannot move quotation ${from} -> ${to}`, 422);
  return true;
}

const { lineMoney } = require("@praxis/shared");

const round2 = (n) => Math.round(n * 100) / 100;
/** What a line bills, in cents. */
const lineCents = (l) => Math.round(lineMoney.lineAmount({ ...l, qty: l.qty || 1 }) * 100);

/**
 * computeTotals(lines, vatRatePercent) → { total_ht, vat_total, total_ttc }.
 *
 * A line is taxed at its own code's rate (`tax_rate_percent`, read beside the
 * line), so an export at 0 % adds nothing. `vatRatePercent` is the company's
 * rate, for a line whose code carries none. It used to tax every coded line at
 * the company's rate: with a 0 % line on the quotation, the VAT printed under
 * the column was not the sum of the column (23/12/2026).
 */
function computeTotals(lines, vatRatePercent = 19.25) {
  let htC = 0;
  const taxableC = new Map();
  (lines || []).forEach((l) => {
    const lineC = lineCents(l);
    htC += lineC;
    if (l.is_disbursement === true || !l.tax_code_id) return;
    const own = l.tax_rate_percent;
    const rate = Number(own === null || own === undefined ? vatRatePercent : own) || 0;
    taxableC.set(rate, (taxableC.get(rate) || 0) + lineC);
  });
  const vatC = [...taxableC].reduce((sum, [rate, base]) => sum + Math.round(base * (rate / 100)), 0);
  return { total_ht: round2(htC / 100), vat_total: round2(vatC / 100), total_ttc: round2((htC + vatC) / 100) };
}

/**
 * The two halves of `total_ht`: our own services, and what we pay for the
 * client. They are kept apart to the foot of every paper because the first is
 * our revenue and carries VAT, and the second is neither.
 */
function splitOf(lines) {
  const sum = (keep) => round2((lines || []).filter(keep).reduce((a, l) => a + lineCents(l), 0) / 100);
  const passedOn = (l) => l.is_disbursement === true;
  return {
    service_ht: sum((l) => !passedOn(l)),
    disbursement_total: sum(passedOn),
    supplier_vat_total: round2((lines || []).reduce((a, l) => a + lineMoney.supplierVatOf(l), 0)),
  };
}

/**
 * "Create quotation" is offered on a costing that has been validated or
 * approved (meeting 6, auditor default): SUBMITTED_FOR_APPROVAL has passed its
 * validator, APPROVED_LOCKED is approved, UNLOCK_REQUESTED is still approved
 * while the reopening is decided. A DRAFT, a sheet still with its validator and
 * a REJECTED one are not yet numbers anyone stands behind.
 */
const COSTING_QUOTABLE = new Set(require("@praxis/shared").quotation.COSTING_QUOTABLE);

/**
 * A document's family order (meeting 6, G2): an array of heading keys — a
 * CLIENT_HEADING code, or "custom:<text>" for a family made up on the
 * document. Trimmed, de-duplicated, bounded; anything else is dropped rather
 * than refused, because an order that names a family the document no longer
 * has is harmless (the printer skips it).
 */
function normaliseFamilyOrder(order) {
  if (!Array.isArray(order)) return [];
  const out = [];
  for (const k of order) {
    const key = typeof k === "string" ? k.trim().slice(0, 160) : "";
    if (key && !out.includes(key)) out.push(key);
    if (out.length >= 60) break;
  }
  return out;
}

/* ── one document (lean revamp, PR 4) ──────────────────────────────────────
 *
 * The vocabularies the quotation table cannot hold as a CHECK (14540, the
 * 13791 rule), from the one definition both sides read.
 */
const shared = require("@praxis/shared").quotation;
const { SECTION_KEYS, EXTRACT_SECTIONS, TEXT_SECTIONS, TEMPLATE_TEXT_SECTIONS, ALWAYS_ON, LANGUAGES, DEFAULT_LANGUAGE, OUTPUTS } = shared;

function assertLanguage(v) {
  if (v !== undefined && v !== null && !LANGUAGES.includes(v)) {
    throw new AppError("VALIDATION_ERROR", "Language is EN or FR", 422, { language: [`one of ${LANGUAGES.join(", ")}`] });
  }
}
function assertOutput(v) {
  if (v !== undefined && v !== null && !OUTPUTS.includes(v)) {
    throw new AppError("VALIDATION_ERROR", "Output is FULL or EXTRACT", 422, { default_output: [`one of ${OUTPUTS.join(", ")}`] });
  }
}

/** A quotation is for a client or a prospect's company row; never for nobody. */
function assertParty({ client_id: clientId, lead_id: leadId }) {
  if (!clientId && !leadId) {
    throw new AppError("QUOTATION_PARTY_REQUIRED", "Say which client or prospect this quotation is for", 422, {
      client_id: ["Choose the client or the prospect this quotation is for"],
    });
  }
}

/**
 * The language a quotation is in: English or French, never both (LNG-01).
 * A row with none (written before 15460) reads as English, the default a new
 * quotation opens in (ENG-05). Staff change it with one click on the editor.
 */
function languageOf(row) {
  const own = String((row && row.language) || "").toUpperCase();
  return LANGUAGES.includes(own) ? own : DEFAULT_LANGUAGE;
}

/** The languages a reader may switch between: only the quotation's own. */
function languagesOf(row) {
  return [languageOf(row)];
}

/** The one language a render comes out in: the one asked for when it is on offer, else the first. */
function pickLanguage(row, requested) {
  const offered = languagesOf(row);
  const asked = String(requested || "").toUpperCase().slice(0, 2);
  return offered.includes(asked) ? asked : offered[0];
}

/**
 * Which sections print, in the library's order: the Full Proposal prints what
 * is switched on; the Commercial Extract prints the letterhead cover, Pricing,
 * Terms and Next Steps. Pricing always. The switch never touches a number:
 * the lines and totals are read once, whatever this returns.
 */
function printedKeys(output, rows = []) {
  const byKey = new Map((rows || []).map((r) => [r.section_key, r]));
  const allowed = output === "EXTRACT" ? EXTRACT_SECTIONS : SECTION_KEYS;
  return SECTION_KEYS.filter((k) => {
    if (!allowed.includes(k)) return false;
    if (ALWAYS_ON.includes(k)) return true;
    const r = byKey.get(k);
    // A quotation from before sections existed (or one migrated from a
    // proposal) carries only the sections that had words: the automatic ones
    // print, the written ones only when present.
    if (!r) return k === "cover" || k === "next_steps" || k === "terms";
    return r.enabled !== false;
  });
}

/**
 * The public link is open: sent, not revoked, not past its own expiry, and the
 * offer itself still valid (valid_until is the last day it can be accepted).
 * Answered quotations (accepted, declined) stay READABLE on the link; only the
 * answering needs `answerable`.
 */
const isoDay = (d) => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);
function linkState(row, now = new Date()) {
  if (!row || !row.share_token_hash) return "CLOSED";
  if (row.share_revoked_at) return "REVOKED";
  if (row.share_expires_at && new Date(row.share_expires_at) <= now) return "EXPIRED";
  if (!["SENT", "ACCEPTED", "REJECTED", "CONVERTED", "EXPIRED"].includes(row.status)) return "CLOSED";
  return "OPEN";
}
function answerable(row, now = new Date()) {
  if (!row || row.status !== "SENT") return false;
  const until = isoDay(row.valid_until);
  return !(until && until < now.toISOString().slice(0, 10));
}

/** When the link stops opening: the end of the offer's last valid day, or 30 days with no date. */
function shareExpiry(validUntil, now = new Date()) {
  const day = isoDay(validUntil);
  if (day) return new Date(`${day}T23:59:59.999Z`);
  return new Date(now.getTime() + 30 * 86_400_000);
}

/** Three working days from a date (Saturday and Sunday skipped), at 09:00 UTC. */
function workingDaysFrom(from, days = 3) {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  d.setUTCHours(9, 0, 0, 0);
  return d;
}

/**
 * The margin setting (`commercial.quotation`) as "Create quotation from a
 * costing" reads it (SET-08, owner decision 10/12/2026): a switch and a
 * percentage. A row saved before the switch existed carries only the
 * percentage, and reads as ON when that percentage is above 0, so no tenant's
 * pricing moves on deploy and no migration is needed. OFF prices services at
 * cost (the same as 0 % before), and the percentage is kept for when it is
 * switched back on.
 */
function marginSettingOf(value) {
  const v = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const n = Number(v.target_margin_percent);
  const percent = Number.isFinite(n) && n >= 0 && n < 100 ? n : 0;
  const enabled = typeof v.enabled === "boolean" ? v.enabled : percent > 0;
  return { enabled, target_margin_percent: percent };
}

/** The margin a costing is priced at: the percentage when ON, 0 when OFF. */
const appliedMargin = (setting) => (setting.enabled ? setting.target_margin_percent : 0);

/* ── the worksheet (owner, 17/12/2026) ──────────────────────────────────────
 *
 * How each family prints (Show Lines, One Total, One Price) and where the
 * draft stands with its approval chain. Plain columns (15590): the
 * vocabularies are held here, from the one definition both sides read.
 */
const { FAMILY_MODES, DEFAULT_FAMILY_MODE, APPROVAL_STATES } = shared;

/** A family's print choice per heading key; unknown modes and keys are dropped, never refused. */
function normaliseFamilyBilling(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    const key = String(k).trim().slice(0, 160);
    if (key && FAMILY_MODES.includes(v) && Object.keys(out).length < 60) out[key] = v;
  }
  return out;
}

/** The print choice of one family: its own, else One Total (the print before the worksheet). */
const familyModeOf = (billing, key) => (billing && FAMILY_MODES.includes(billing[key]) ? billing[key] : DEFAULT_FAMILY_MODE);

/** A draft waiting on its approver is not changed under them: Withdraw first. */
function assertEditable(row) {
  if (row && row.approval_state === "PENDING") {
    throw new AppError("QUOTATION_AWAITING_APPROVAL", "This quotation is waiting for approval. Withdraw it from approval to change it.", 422);
  }
}

/** The first send of a quotation needs its approval; sending it again does not. */
function assertApprovedToSend(row) {
  if (row && row.status === "DRAFT" && row.approval_state !== "APPROVED") {
    const msg = row.approval_state === "PENDING"
      ? "This quotation is still waiting for approval. It can be sent once it is approved."
      : "Send this quotation for approval first. It can be sent to the client once it is approved.";
    throw new AppError("QUOTATION_NOT_APPROVED", msg, 422, { approval_state: row.approval_state || null });
  }
}

module.exports = {
  FAMILY_MODES, DEFAULT_FAMILY_MODE, APPROVAL_STATES, normaliseFamilyBilling, familyModeOf, assertEditable, assertApprovedToSend,
  marginSettingOf, appliedMargin,
  NEXT, assertTransition, computeTotals, splitOf, COSTING_QUOTABLE, normaliseFamilyOrder,
  SECTION_KEYS, EXTRACT_SECTIONS, TEXT_SECTIONS, TEMPLATE_TEXT_SECTIONS, ALWAYS_ON, LANGUAGES, DEFAULT_LANGUAGE, OUTPUTS, languageOf,
  assertLanguage, assertOutput, assertParty, languagesOf, pickLanguage, printedKeys, linkState, answerable,
  shareExpiry, workingDaysFrom, isoDay,
};
