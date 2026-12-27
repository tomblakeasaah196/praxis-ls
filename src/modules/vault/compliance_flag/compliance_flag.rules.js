/**
 * Compliance Checker (MOD-65) — pure rule catalogue + summariser. The actual data
 * scans live in the repo; this declares each rule's key, severity and human
 * description, and rolls a set of flags into a summary by severity.
 */
"use strict";

// The two dictionary-driven advisory rules are declared next to the code that
// raises them inline (services/compliance/proof-obligation.service), and merged
// in here so the checker, the catalogue endpoint and the flags screen all see
// one catalogue. They are the targeted version of "cost_entry.missing_proof"
// above: that rule flags EVERY unproven cost entry, these flag only the ones
// whose dictionary item actually demands a document.
const { CATALOGUE: PROOF_OBLIGATIONS } = require("../../../services/compliance/proof-obligation.service");

const CATALOGUE = {
  "cost_entry.missing_proof": { severity: "WARN", describe: "An operations file cost entry has no proof document attached (KB §6 compliance)." },
  "procurement.unmatched": { severity: "WARN", describe: "A posted supplier invoice on a purchase order has no matched goods-received note (three-way match)." },
  "regie.aged_unjustified": { severity: "RED", describe: "A régie d'avance is aged and unjustified (581 unresolved)." },
  "disbursement.tax_violation": { severity: "RED", describe: "A disbursement in the journal carries a tax code. Disbursements must be tax-free (KB §23.5)." },
  "signature.wet_unreconciled": { severity: "RED", describe: "A paper-signature copy was printed and has not returned within the tenant's unreconciled-days control." },
  ...PROOF_OBLIGATIONS,
};

const ruleKeys = () => Object.keys(CATALOGUE);
const severityOf = (ruleKey) => (CATALOGUE[ruleKey] ? CATALOGUE[ruleKey].severity : "WARN");
const describeOf = (ruleKey) => (CATALOGUE[ruleKey] ? CATALOGUE[ruleKey].describe : null);

function summarize(flags) {
  const by = { INFO: 0, WARN: 0, RED: 0 };
  for (const f of flags) by[f.severity] = (by[f.severity] || 0) + 1;
  return { total: flags.length, red: by.RED, warn: by.WARN, info: by.INFO, clean: flags.length === 0 };
}

module.exports = { CATALOGUE, ruleKeys, severityOf, describeOf, summarize };
