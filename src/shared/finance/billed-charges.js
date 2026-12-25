/**
 * What a quotation or an invoice may bill, checked against the Financial
 * Dictionary when it is saved, never only in the picker (meeting of
 * 22/12/2026, QUO-04; retest E2E-09, E2E-75).
 *
 *   one nature     a charge is a disbursement or a service because the
 *                  dictionary says so, on every document alike.
 *   never billed   an own cost, a deposit, or a charge whose Billable is off
 *                  (`lineMoney.neverBilled`). It stays on the costing, and the
 *                  quotation counts it as our cost.
 *   at cost        a charge paid for the client is billed at what it cost us.
 *
 * Every line at fault is named in one refusal: a person mending one line at a
 * time against a silent screen loses the afternoon.
 */
"use strict";

const { lineMoney } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");
const { moneyText } = require("../text/figures");

/** The catalogue rows the lines name, by id, each with the names its twins are billed under. */
async function catalogueItems(client, lines) {
  const ids = [...new Set((lines || []).map((l) => l.dictionary_item_id).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    `SELECT d.dictionary_item_id, d.code::text AS code, d.label_en, d.label_fr, d.direction, d.is_disbursement, d.is_billable,
            (SELECT jsonb_agg(jsonb_build_object('label_en', t.label_en, 'label_fr', t.label_fr) ORDER BY t.code)
               FROM dictionary_item t
              WHERE t.sibling_group = d.sibling_group AND t.is_billable AND t.is_active
                AND t.direction IN ('DISBURSEMENT', 'REVENUE')) AS billed_as
       FROM dictionary_item d WHERE d.dictionary_item_id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map((rows || []).map((r) => [String(r.dictionary_item_id), r]));
}

const itemOf = (items, l) => (l.dictionary_item_id ? items.get(String(l.dictionary_item_id)) || null : null);
const nameOf = (l, item, i) => String(l.label || "").trim() || (item && (item.label_en || item.label_fr)) || `Line ${i + 1}`;
const listed = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * The lines, each with the nature of the charge it names (E2E-09, owner
 * 17/12/2026). `agreed(line)` answers for a paper this one follows, true or
 * false: what a client accepted, or was billed, keeps its nature when the
 * dictionary changes. A line typed freely names no charge and keeps its own.
 */
function withNature(lines, items, agreed = () => undefined) {
  return lines.map((l) => {
    const item = itemOf(items, l);
    if (!item) return l;
    return { ...l, is_disbursement: agreed(l) ?? item.is_disbursement === true };
  });
}

/** What the lines of another paper say of each charge they name: disbursement or not. */
const naturesOf = (lines) =>
  new Map((lines || []).filter((l) => l.dictionary_item_id).map((l) => [String(l.dictionary_item_id), l.is_disbursement === true]));

/**
 * Refuse a charge no client is billed. `agreed(line)` lets through one the
 * client has already accepted: turning Billable off changes what is offered
 * next, not what was agreed. `what` is the document: "quotation" or "invoice".
 */
function assertBilled(lines, items, { what = "quotation", agreed = () => false } = {}) {
  const at = [];
  lines.forEach((l, i) => {
    const item = itemOf(items, l);
    if (lineMoney.neverBilled(item) && !agreed(l)) {
      at.push({ line_no: i + 1, label: nameOf(l, item, i), code: item.code || null, billed_as: item.billed_as || [] });
    }
  });
  if (!at.length) return;
  const names = listed([...new Set(at.map((x) => x.label))]);
  const one = at.length === 1;
  // Whole sentences: French says « de ce devis » but « de cette facture ».
  const quoted = one
    ? `${names} is not billed to clients. Remove it from this quotation. The costing still counts it as our cost.`
    : `${names} are not billed to clients. Remove them from this quotation. The costing still counts them as our cost.`;
  const invoiced = one
    ? `${names} is not billed to clients. Remove it from this invoice. The costing still counts it as our cost.`
    : `${names} are not billed to clients. Remove them from this invoice. The costing still counts them as our cost.`;
  // "Gate-Pass Fee" is what we pay ourselves; the client is billed "Gate-Pass Fee (Client Account)".
  const instead = [...new Set(at.filter((x) => x.billed_as.length)
    .map((x) => ` To bill ${x.label}, use ${x.billed_as.map((t) => t.label_en || t.label_fr).join(" or ")}.`))].join("");
  throw new AppError("CHARGE_NEVER_BILLED", (what === "invoice" ? invoiced : quoted) + instead, 422, { lines: at });
}

/** Refuse a charge paid for the client whose price is not its cost. */
function assertAtCost(lines, { currency = "XAF" } = {}) {
  const at = [];
  lines.forEach((l, i) => {
    if (lineMoney.pricedOffCost(l)) at.push({ line_no: i + 1, label: nameOf(l, null, i), cost: Number(l.unit_cost), price: Number(l.unit_price) });
  });
  if (!at.length) return;
  // One sentence for each line at fault: French finds them one by one.
  const said = at.map((x) => `${x.label} costs ${moneyText(x.cost, currency)} and is priced at ${moneyText(x.price, currency)}.`).join(" ");
  throw new AppError(
    "PRICE_NOT_AT_COST",
    `A charge we pay for the client is billed at what it cost us. ${said} Set the price to the cost, or put your margin on a service.`,
    422,
    { lines: at },
  );
}

module.exports = { catalogueItems, withNature, naturesOf, assertBilled, assertAtCost };
