"use strict";
const service = require("./report.service");
const validator = require("./report.validator");
const { asks, only, idFrom, day, word, whichOne } = require("../../../services/ai/read-facts");
const { coverOf } = require("../../../services/ai/figures-cover");
const { callerId } = require("../../../services/ai/caller-scope");

/**
 * Run a report with the names its producers read (`entityId`, `asOf`), from the
 * names the assistant asks with. They were handed over as they came until
 * 31/12/2026, so a report asked for one company was every company's. One asked
 * for something it has no use for says so (its `takes`, as list_reports gives
 * them), and one of the books says whose figures it holds and for which days
 * (`covers`).
 */
async function report(client, p) {
  const { report_key: reportKey } = p;
  const { takes = null } = service.catalogue().find((r) => r.report_key === reportKey) || {};
  if (takes) only(p, ["report_key", ...takes]);
  if (reportKey === "dossier_360" && !p.dossier_id) throw whichOne(["dossier_id"], { dossier_id: "list_dossiers" });
  const params = Object.fromEntries(Object.entries({
    entityId: p.entity_id, from: p.from, to: p.to, asOf: p.as_of, clientId: p.client_id, dossier_id: p.dossier_id,
  }).filter(([, v]) => v !== undefined));
  const out = await service.run(client, { reportKey, params });
  if (!takes || !takes.includes("entity_id")) return out;
  const whose = await coverOf(client, takes.includes("from") ? p : { entity_id: p.entity_id, as_of: "today" });
  const group = /^consolidated_/.test(reportKey) && p.entity_id ? " (with the companies it consolidates)" : "";
  return { covers: `${whose}${group}`, ...out };
}
module.exports = {
  entity: "report", module_key: "MOD-63", screens: [],
  reads: [
    { key: "list_reports", service: () => service.catalogue(), permission: { module: "MOD-63", action: "view" }, describe: "List available reports (income statement, receivables ageing, cash position, file margin, procurement spend, …)." },
    { key: "run_report", service: report, schema: asks({
        report_key: word("The report", { from: "list_reports" }),
        entity_id: idFrom("list_entities").optional(),
        from: day("The first day").optional(),
        to: day("The last day").optional(),
        as_of: day("For receivables: how things stood on that day").optional(),
        client_id: idFrom("list_clients").optional(),
        dossier_id: idFrom("list_dossiers").optional(),
      }), permission: { module: "MOD-63", action: "view" }, describe: "Run a report by report_key with params — powers chat-on-dashboards. list_reports says what each one `takes`: ask it for nothing else." },
    { key: "list_saved_reports", service: (c, p, caller) => service.listSaved(c, p, { user_id: callerId(caller) }), permission: { module: "MOD-63", action: "view" }, describe: "List saved reports for the user." },
    { key: "dashboard_tiles", service: (c, p, caller) => service.listTiles(c, { user_id: callerId(caller) }), permission: { module: "MOD-63", action: "view" }, describe: "The user's dashboard tile layout." },
  ],
  writes: [
    { key: "save_report", service: (c, p, actor) => service.saveReport(c, { name: p.name, reportKey: p.report_key, params: p.params, isShared: p.is_shared, actor }), schema: validator.schemas.save, permission: { module: "MOD-63", action: "create" }, confirm: true, describe: "Save a report configuration." },
    { key: "set_dashboard_tile", service: (c, p, actor) => service.setTile(c, { tileKey: p.tile_key, position: p.position, isVisible: p.is_visible, config: p.config, actor }), schema: validator.schemas.setTile, permission: { module: "MOD-63", action: "edit" }, confirm: true, describe: "Add/update a dashboard tile." },
  ],
};
