/**
 * Quotation pricing (MOD-27): pure, DB-free.
 *
 * What a costing's line becomes on a quotation. These rules were the margin
 * simulator's. The simulator was retired on 23/12/2026 (a quotation has its own
 * Margin tab, and Sales & CRM, Margins adds them up); the rules stayed, because
 * "Create Quotation" on a costing runs on them. What a finished quotation earns
 * is `figuresOf` in packages/shared/schemas/quotation.js, which the screens and
 * the server share.
 *
 * An amount is whole in the costing's currency; a price for one keeps two
 * decimals in every currency (packages/shared/rules/line-money.js).
 */
"use strict";

const { lineMoney, rounding: { round, sumOf } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/**
 * COST NATURE IS THE CONTRACT (§2.1).
 *
 * A line is a disbursement because of WHAT IT IS, not because someone ticked a
 * box. The catalogue says what it is: dictionary_item.direction is NOT NULL and
 * CHECKed to REVENUE | EXPENSE | DISBURSEMENT | ASSET (0630:48,77 → 0640:117),
 * with `category` and `is_disbursement` alongside it.
 *
 * Every downstream rule keys off that classification, and the database enforces
 * it at the bottom: `chk_disbursement_no_tax` on invoice_line (0230:92) and
 * assert_line_valid() (0640:156) both REFUSE a disbursement carrying a
 * tax_code_id. So a line that is a disbursement AND VAT-applicable
 * is not a preference — it is a row that cannot legally become an invoice. We
 * refuse to construct it here, where the pricer can still see why, rather than
 * letting it surface later as a trigger exception on someone else's screen.
 *
 * Returns { is_disbursement, vat_applicable, own_cost, nature, source }.
 *   own_cost           — never billed to a client (`lineMoney.neverBilled`):
 *                        an own cost, a deposit, or a charge with Billable off
 *   source 'catalogue' — the dictionary classified it (authoritative)
 *   source 'line'      — no dictionary item; the stored flag is all we have
 *
 * `disbursement_vat_transparent` (0630:56) is deliberately NOT consulted to
 * turn VAT back on: it governs how a débours RE-BILLS its VAT-inclusive amount
 * downstream, not whether VAT is added on top. Adding VAT here would
 * double it.
 */
function classifyLine(ln = {}, dict = null) {
  if (!dict) {
    const stored = ln.is_disbursement === true;
    return {
      is_disbursement: stored,
      vat_applicable: stored ? false : ln.vat_applicable === true,
      own_cost: false,
      nature: null,
      source: "line",
    };
  }
  const isDisbursement =
    String(dict.direction || "").toUpperCase() === "DISBURSEMENT" ||
    String(dict.category || "").toLowerCase() === "disbursement" ||
    dict.is_disbursement === true;
  return {
    is_disbursement: isDisbursement,
    // Pass-through never carries VAT — the invariant above.
    vat_applicable: isDisbursement ? false : ln.vat_applicable === true,
    own_cost: lineMoney.neverBilled({ ...dict, is_disbursement: isDisbursement }),
    nature: dict.direction || null,
    source: "catalogue",
  };
}

/**
 * Given a target margin % (on price) and a cost, the price that achieves it.
 *   price = cost / (1 - margin/100)   (margin < 100)
 */
function priceForMargin(cost, marginPercent) {
  const c = Number(cost);
  const m = Number(marginPercent);
  if (!Number.isFinite(c) || c < 0) throw new AppError("INVALID_AMOUNT", "cost must be >= 0", 422);
  if (!Number.isFinite(m) || m < 0 || m >= 100) throw new AppError("INVALID_MARGIN", "margin_percent must be in [0,100)", 422);
  return round(c / (1 - m / 100), 2);
}

/**
 * OUR OWN COST — a line we pay and do not bill (meeting 6, owner decision G1).
 *
 * The catalogue's siblings (seed 9082) give one service three fates: REVENUE is
 * the service we sell, DISBURSEMENT is money advanced for the client and
 * re-billed at cost, EXPENSE ("— Own Cost") is what we pay a supplier to
 * deliver it — and ASSET ("— Deposit") is our own money lodged as a guarantee.
 * The last two never reach a client ("Own Cost only ever appears on a purchase
 * order or an internal costing sheet", 9082), and neither does a service or a
 * disbursement whose Billable is off (owner, 23/12/2026, E2E-75). A quotation
 * priced from a costing leaves them off the client's lines and keeps them as
 * the FLOOR the services must cover.
 *
 * Read off the catalogue only (`own_cost`, from classifyLine): an ad-hoc line
 * with no catalogue entry is priced as a service and reported as unclassified,
 * never silently dropped from the bill.
 */
const isOwnCost = (l) => l.own_cost === true;

/**
 * A QUOTATION PRICED STRAIGHT FROM A COSTING (meeting 6, G1).
 *
 * Each line arrives as `quotation.service.readCosting` maps it (classified against
 * the catalogue: `is_disbursement`, `vat_applicable`, `own_cost`), and leaves as one of:
 *
 *   débours   billed AT COST — unit_price = unit_cost, and the supplier's VAT
 *             beside it: what we really pay, no margin, never VAT of our own.
 *             The pass-through rule the ledger already applies.
 *   service   billed at the target margin — unit_price = priceForMargin(unit
 *             cost, targetMarginPercent): margin on PRICE.
 *   own cost  NOT billed, and summed into the floor with what its supplier
 *             charges in VAT when it was to be passed on.
 *
 * Returns:
 *   billed      the client's lines, in costing order (the quotation's lines)
 *   own         the own-cost lines, for the "Own costs on this file" panel
 *   floor       { own_cost_total, service_total, covered, shortfall }
 *
 * `covered` is the warning G1 asks for: the services billed on this file must
 * at least cover what we pay out of our own pocket for it. A file whose
 * services bill less than its own costs loses money whatever the margin says.
 *
 * `decimals` is the costing's currency's.
 *
 * Pure; pinned by tests/unit/quotation-from-costing.test.js.
 */
function priceCostingLines(lines = [], { targetMarginPercent = 0, decimals }) {
  const m = Number(targetMarginPercent);
  if (!Number.isFinite(m) || m < 0 || m >= 100) {
    throw new AppError("INVALID_MARGIN", "The target margin must be at least 0 % and below 100 %", 422);
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new AppError("NO_LINES", "This costing has no lines to quote", 422);
  }
  const billed = [];
  const own = [];
  for (const l of lines) {
    const qty = Number(l.qty) || 1;
    const unitCost = round(l.unit_cost, 2);
    if (isOwnCost(l)) {
      own.push({ ...l, qty, unit_cost: unitCost, amount: lineMoney.lineCost({ ...l, qty, unit_cost: unitCost }, decimals) });
      continue;
    }
    const debours = l.is_disbursement === true;
    billed.push({
      ...l, qty, unit_cost: unitCost, unit_price: debours ? unitCost : priceForMargin(unitCost, m),
      supplier_vat_amount: debours && l.supplier_vat_amount !== null && l.supplier_vat_amount !== undefined ? lineMoney.supplierVatOf(l, decimals) : null,
      vat_applicable: debours ? false : l.vat_applicable === true,
    });
  }
  if (!billed.length) {
    throw new AppError("NOTHING_TO_BILL", "Nothing on this costing is billed to a client: every line is a cost of our own. Add the service you sell, then create the quotation.", 422);
  }
  const ownCosts = sumOf(own.map((l) => l.amount), decimals);
  const services = sumOf(billed.filter((l) => l.is_disbursement !== true).map((l) => lineMoney.lineAmount(l, decimals)), decimals);
  return {
    billed,
    own,
    floor: {
      own_cost_total: ownCosts,
      service_total: services,
      covered: services >= ownCosts,
      shortfall: Math.max(0, round(ownCosts - services, decimals)),
    },
  };
}

module.exports = { priceForMargin, classifyLine, priceCostingLines, isOwnCost };
