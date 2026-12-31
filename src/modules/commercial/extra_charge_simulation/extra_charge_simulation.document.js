/**
 * What the estimate of the extra charges prints (templates/extra-charges.js),
 * for a file and for a saved simulation. It reads what is SAVED: a date or a
 * discount still being tried on the screen is on neither.
 */
"use strict";
const repo = require("./extra_charge_simulation.repo");
const service = require("./extra_charge_simulation.service");
const { todayOf } = require("../../dashboard/workspace/workspace.time");
const { AppError } = require("../../../utils/errors");

/** One container, or several with the same dates, as the page reads it. */
const boxOf = (today) => (b) => ({
  qty: b.qty, no: b.label || null,
  ...(b.type_label || { en: "container", fr: "conteneur" }),
  leaves_on: b.until, left: Boolean(b.left_on) && b.left_on <= today, free_until: b.free_until,
  charges: Object.fromEntries(Object.entries(b.charges).map(([code, c]) => [code, { amount: c.amount, days: c.days, starts_on: c.starts_on, steps: c.steps }])),
});

/**
 * The page lists each container's own dates. The email names one, so it is told
 * whether they all share it or which one matters: the last to leave, the first
 * to run out of free time.
 *
 * With an estimated discount (owner, 31/12/2026) `totals` is what is left to pay
 * with it, and `discount` what comes off `total` and off its VAT. Without one
 * the paper has no such key, and reads as it always did.
 */
function printed(result, { number = null, client = null, date }) {
  const off = result.discount && result.discount.amount > 0 ? result.discount : null;
  const paid = off || result;
  const boxes = result.boxes.map(boxOf(result.today.on));
  const waiting = boxes.filter((b) => !b.left);
  const leaving = [...new Set(boxes.map((b) => b.leaves_on))].sort();
  const free = [...new Set(boxes.map((b) => b.free_until))].sort();
  return {
    number, dossier_ref: number, date, client, currency: result.currency,
    shipping_line: result.line.name, port: result.port.name, per_day: result.per_day, boxes,
    leave_on: waiting.length && leaving.length === 1 ? leaving[0] : null,
    last_leave_on: waiting.length && leaving.length > 1 ? leaving[leaving.length - 1] : null,
    free_until: free.length === 1 ? free[0] : null,
    first_free_until: free.length > 1 ? free[0] : null,
    total: result.total, vat_rate: result.vat_rate, totals: { vat_total: paid.vat, total_ttc: paid.total_with_vat },
    ...(off ? { discount: { percent: off.percent, amount: off.amount, vat: result.vat - off.vat } } : {}),
  };
}

/** A file's charges, on its saved estimated gate-out or as of today. */
async function ofFile(client, dossierId) {
  const file = await repo.fileParty(client, dossierId);
  if (!file) return null;
  const { result } = await service.estimateFile(client, dossierId, {});
  if (!result) throw new AppError("NOT_ENOUGH", "The file does not say enough to count its extra charges yet.", 422);
  return { entity_id: file.entity_id, data: printed(result, { number: file.ref, client: file.client_name, date: await todayOf(client) }) };
}

/** A saved simulation, as it was counted that day. */
async function ofSimulation(client, id) {
  const sim = await service.get(client, id);
  if (!sim.result) {
    throw new AppError("OLD_SIMULATION", "This simulation was saved before the present calculation. Open it and save it as new to print it.", 422);
  }
  const file = sim.dossier_id ? await repo.fileParty(client, sim.dossier_id) : null;
  return {
    entity_id: file ? file.entity_id : null,
    data: printed(sim.result, { number: file && file.ref, client: file && file.client_name, date: sim.result.today.on }),
  };
}

module.exports = { ofFile, ofSimulation };
