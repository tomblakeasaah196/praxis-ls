"use strict";
/**
 * The dates a client reads on the portal (owner, 26/12/2026: "No Date until we
 * enter one. No fake promises"). The delivery carries the date entered on the
 * file; the dates the app works out stay with us, unless the company shows them.
 */
const repo = require("../../src/modules/portal/portal.repo");

const STAGES = [
  { code: "ARRIVAL", is_delivery: false, status: "DONE" },
  { code: "DELIVERY", is_delivery: true, status: "PENDING" },
];

async function chain({ promised = null, showForecast } = {}) {
  const answers = [[{ dossier_id: "d-1", ref: "F1", status: "OPEN", service_type_id: null, promised_delivery_date: promised }], STAGES];
  const query = jest.fn(async () => ({ rows: answers.shift() || [] }));
  const out = await repo.clientDossierChain({ query }, { clientId: "c-1", dossierId: "d-1", showForecast });
  return { ...out, sql: query.mock.calls[1][0] };
}

test("the delivery says the date entered on the file, and no other stage has one", async () => {
  expect((await chain({ promised: "2027-01-15" })).milestones.map((m) => m.promised_on)).toEqual([null, "2027-01-15"]);
  expect((await chain()).milestones.map((m) => m.promised_on)).toEqual([null, null]);
});

test("what the app works out is not even read, until the company shows its estimates", async () => {
  const { sql, dossier } = await chain({ promised: "2027-01-15" });
  expect(sql).not.toMatch(/planned_due|forecast_due|baseline_due/);
  expect(dossier).not.toHaveProperty("promised_delivery_date");
  const shown = (await chain({ showForecast: true })).sql;
  expect(shown).toMatch(/forecast_due END AS estimated_on/);
  expect(shown).not.toMatch(/planned_due|baseline_due/);
});
