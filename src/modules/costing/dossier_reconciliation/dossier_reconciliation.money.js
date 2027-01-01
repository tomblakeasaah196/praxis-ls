"use strict";

/**
 * A file's money, for Cost Tracking (MOD-47): budget, paid out, spent and left,
 * line by line (owner, 31/12/2026, CST-26). Beside the sheet's service and not in
 * it: that one records costs through Cost Tracking, which reads this.
 */
const repo = require("./dossier_reconciliation.repo");
const rules = require("./dossier_reconciliation.rules");

/**
 * The money of several files, or of all of them, each with its lines: what Cost
 * Tracking shows (D18), by the same rules as the sheet, so the two cannot disagree.
 */
async function moneyOfFiles(client, { dossierIds = null } = {}) {
  const rows = await repo.gridOf(client, { dossierIds });
  const paid = await repo.paidOnFiles(client, { dossierIds });
  const loose = await repo.unaccountedOnFiles(client, { dossierIds });
  const grids = new Map();
  for (const r of rows) {
    if (!grids.has(r.dossier_id)) grids.set(r.dossier_id, { currency: r.currency, rate: Number(r.exchange_rate_to_xaf) || 1, lines: [] });
    grids.get(r.dossier_id).lines.push(rules.lineView(r));
  }
  return new Map([...new Set([...grids.keys(), ...paid.keys(), ...loose.keys()])].map((id) => {
    const grid = grids.get(id) || { currency: "XAF", rate: 1, lines: [] };
    return [id, { ...grid, ...rules.fileMoney({ ...grid, paid: paid.get(id), loose: loose.get(id) }) }];
  }));
}

module.exports = { moneyOfFiles };
