/**
 * A report as a PAPER. On screen a report stands beside its filters; a sheet
 * handed to a bank or an auditor has to say by itself which days its figures
 * cover, what each account is called and, for a group, which companies it adds
 * up. The screens, the exports and Praxis AI keep the producer's own figures.
 *
 * What the paper then looks like is statement-document.js.
 */
"use strict";

const { companyToday } = require("../../../services/documents/numbering.service");

/** Two of them say how things stand now, whatever days are asked for. */
const STANDING = new Set(["cash_position", "dossier_margin_portfolio"]);
const GROUP = /^consolidated_/;

/** The days asked for; without any, everything in the books up to today. */
async function periodOf(client, key, params) {
  if (!STANDING.has(key)) {
    if (params.periodId) {
      const { rows } = await client.query("SELECT code FROM accounting_period WHERE period_id = $1", [params.periodId]);
      if (rows[0]) return { period_code: rows[0].code };
    }
    if (params.from || params.to) return { from: params.from || null, to: params.to || null };
  }
  return { to: await companyToday(client, params.entityId || null) };
}

/** code → its name in both languages; a name kept in one language serves for both. */
async function accountNames(client, codes) {
  if (!codes.length) return new Map();
  const { rows } = await client.query("SELECT code, label_fr, label_en FROM chart_of_accounts WHERE code = ANY($1::text[])", [codes]);
  return new Map(rows.map((r) => [r.code, { fr: r.label_fr || r.label_en, en: r.label_en || r.label_fr }]));
}

/**
 * @param {{report_key: string, params: object, data: object|object[]}} report  what `report.service.run` answers
 * @returns the paper it prints on, its data, and the company whose letterhead it goes on
 */
async function toPaper(client, { report_key: key, params = {}, data }) {
  const figures = Array.isArray(data) ? { rows: data } : { ...data };
  // A report that states its own day keeps it, and one file's summary is known by its number.
  if (!figures.as_of && !figures.dossier) figures.period = await periodOf(client, key, params);

  const names = await accountNames(client, [...(figures.rows || []), ...(figures.accounts || [])].map((r) => r.account_code).filter(Boolean));
  for (const list of ["rows", "accounts"]) {
    if (names.size && figures[list]) figures[list] = figures[list].map((r) => ({ ...r, account_name: names.get(r.account_code) || null }));
  }

  if (Array.isArray(figures.members)) {
    const { rows } = await client.query("SELECT entity_id, legal_name FROM corporate_entity WHERE entity_id = ANY($1::uuid[])", [figures.members]);
    figures.companies = figures.members.map((id) => (rows.find((r) => r.entity_id === id) || {}).legal_name).filter(Boolean);
  }
  return { docType: key.replace(GROUP, ""), data: figures, entityId: params.entityId || null };
}

module.exports = { toPaper };
