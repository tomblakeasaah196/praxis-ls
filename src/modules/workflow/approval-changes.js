/**
 * What is new about a record that comes back for approval (D10, APP-52): the
 * second time somebody reads a costing, what moved is the question, and the
 * paper alone answers it only to a reader who still has the first one.
 *
 *   version   which one it is, when it is counted
 *   reason    why it changes, in the words of whoever asked
 *   by, at    who asked for the change, and when
 *   shown     IN_FORCE when the paper printed is still the approved one: the
 *             next version of a costing replaces it only once it is approved
 *   amount    { from, to, currency } before tax, when both can be compared
 *   lines     what was added, changed and removed, each { what, label, from, to }
 *   unchanged how many lines did not move
 *
 *   costing   what changes in a costing, in place of the three above, as its own
 *             page says it, with the planned cost before and now: its next version
 *             (costing.version.js `describe`), or the sheet opened again
 *
 * A costing opened again and changed in place is compared with the lines it was
 * approved with, by its own rule (costing.rules `diffLines`), so this and its page
 * never say two things. Null when it is the first version, or when nobody kept the
 * one before.
 */
"use strict";

const { decimalsOf } = require("../../shared/finance/currency-decimals");
const { diffLines, snapshotLines, totalSince } = require("../costing/costing/costing.rules");
const costings = require("../costing/costing/costing.repo");
const { describe, sinceRefusal } = require("../costing/costing/costing.version");
const quotations = require("../commercial/quotation/quotation.repo");
const papers = require("../vault/document_signature/signed_paper.repo");

/** More than this is a new paper: the reader is told how many more there are. */
const MOST = 40;

/** Two sets of lines, as the window lists them. Null when nothing moved. */
function compared(before, after, { currency, decimals }) {
  const diff = diffLines(snapshotLines(before, decimals), after, decimals);
  if (!diff.has_changes) return null;
  const all = [
    ...diff.changed.map((l) => ({ what: "CHANGED", label: l.label, from: l.was_amount, to: l.amount })),
    ...diff.added.map((l) => ({ what: "ADDED", label: l.label, from: null, to: l.amount })),
    ...diff.removed.map((l) => ({ what: "REMOVED", label: l.label, from: l.amount, to: null })),
  ];
  return {
    amount: { from: diff.before_ht, to: diff.after_ht, currency },
    lines: all.slice(0, MOST),
    more: Math.max(0, all.length - MOST),
    unchanged: diff.unchanged_count,
  };
}

async function ofCosting(client, id) {
  const sheet = await costings.get(client, id);
  if (!sheet) return null;
  const decimals = await decimalsOf(client, sheet.currency);
  const lines = await costings.listLines(client, id);
  const next = await describe(client, sheet, lines, decimals);
  if (next) {
    const { currency, total, added, changed, removed, unchanged_count } = next;
    return { reason: next.reason, by: next.requested_by, at: next.requested_at, shown: "IN_FORCE", costing: { currency, total, added, changed, removed, unchanged_count } };
  }
  // Opened again and changed in place: against the sheet as it was last approved.
  const last = await costings.latestSnapshot(client, id);
  if (!last) return null;
  const { has_changes: moved, added, changed, removed, unchanged_count } = diffLines(last.lines || [], lines, decimals);
  return moved ? { costing: { currency: sheet.currency, total: totalSince(last, sheet), added, changed, removed, unchanged_count } } : null;
}

/** A sale line in the words the comparison reads. */
const priced = (l) => ({ ...l, unit_cost: l.unit_price, is_disbursement: l.is_debours });

async function ofQuotation(client, id) {
  const offer = await quotations.get(client, id);
  if (!offer || !offer.supersedes_id) return null;
  const before = await quotations.get(client, offer.supersedes_id);
  if (!before) return null;
  const version = Number(offer.version) || null;
  // Two currencies are not subtracted from each other.
  if (before.currency !== offer.currency) return { version, currency: { from: before.currency, to: offer.currency } };
  const [was, now] = [await quotations.listLines(client, before.quotation_id), await quotations.listLines(client, id)];
  const moved = compared(was.map(priced), now.map(priced), { currency: offer.currency, decimals: await decimalsOf(client, offer.currency) });
  return { version, ...moved };
}

/** A signed paper that was corrected keeps its number: which version, and what was being corrected. */
async function ofPaper(client, docType, id) {
  const [last] = await papers.earlier(client, `${docType.toLowerCase()}:${id}`);
  return last ? { version: Number(last.version_no) + 1, reason: last.reason, by: last.replaced_by_name, at: last.replaced_at } : null;
}

/** Why a client's, a supplier's or a company's details change. What changes is the approval's own title. */
async function ofParty(client, id) {
  const { rows } = await client.query("SELECT reason FROM party_change_request WHERE change_request_id = $1", [id]);
  return rows[0] && rows[0].reason ? { reason: rows[0].reason } : null;
}

const OWN = { costing: ofCosting, quotation: ofQuotation, party_change: ofParty };

async function changesOf(client, entityRef, docType = null) {
  const [prefix, id] = String(entityRef || "").split(":");
  if (!id) return null;
  if (OWN[prefix]) return OWN[prefix](client, id);
  return docType ? ofPaper(client, docType, id) : null;
}

/**
 * What the author corrected since this record was refused (CST-39), as its own
 * page says it: costing.version.js `sinceRefusal`. Only a costing is kept as it
 * was refused. Null for everything else, and for one refused before it was kept.
 */
async function correctedOf(client, entityRef) {
  const [prefix, id] = String(entityRef || "").split(":");
  return prefix === "costing" && id ? sinceRefusal(client, await costings.get(client, id)) : null;
}

module.exports = { changesOf, correctedOf, compared, MOST };
