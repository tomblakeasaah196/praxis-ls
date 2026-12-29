/**
 * Frozen inputs for the canonical-payload golden-digest test.
 *
 * ⚠ NEVER EDIT A FIXTURE to make a failing test pass. The digest changing is the
 *   test doing its job: it means a payload builder changed shape, and every
 *   signature ever issued against that doc type has just stopped verifying.
 *   See tests/unit/signature-canonical.test.js for what to do instead.
 *
 * Values are deliberately awkward — trailing-decimal money, three-decimal
 * quantities, accented text, an empty line array — because the rounding and
 * string coercion in canonical.js are part of the hashed contract, and a
 * fixture of round numbers would not exercise them.
 */
"use strict";

const party = { name: "CIMENCAM SA", lines: ["Douala, Cameroun", "NIU P012345678"] };
const priceLines = [
  { label: "Transit maritime — conteneur 40'", qty: 2, unit: 450000, tax: 19.25, amount: 900000 },
  { label: "Manutention portuaire", qty: 1.005, unit: 180000.004, tax: 19.25, amount: 180900.5 },
];
const totals = { service_ht: 1080900.5, disbursement_total: 320000, vat_total: 207900.25, total_ttc: 1608800.75 };

module.exports = {
  FINAL_INVOICE: {
    number: "FCT-2026-0001", date: "2026-07-27", due: "2026-08-26",
    dossier_ref: "SBX-2026-0001", currency: "XAF", party, lines: priceLines, totals,
  },
  PROFORMA_ADVANCE: {
    number: "PRO-2026-0007", date: "2026-07-27", dossier_ref: "SBX-2026-0001",
    currency: "XAF", party, lines: priceLines, totals,
  },
  QUOTATION: {
    number: "DEV-2026-0012", date: "2026-07-27", valid_until: "2026-08-27",
    currency: "XAF", party, lines: priceLines, totals,
  },
  PROPOSAL: {
    number: "PROP-2026-0003", revision: 2, date: "2026-07-27", valid_until: "2026-09-30",
    currency: "XAF", party, lines: priceLines, totals,
  },
  PURCHASE_ORDER: {
    number: "BC-2026-0044", date: "2026-07-27", currency: "XAF",
    party: { name: "Fournisseur Général SARL", lines: ["Yaoundé"] }, lines: priceLines, totals,
  },
  // Dated by the moment it was made, as its record gives it.
  PURCHASE_REQUEST: {
    number: "DA-2026-0014", date: new Date("2026-07-27T08:15:00.000Z"), currency: null, department: "Opérations",
    party: { name: "Awa Example", lines: ["Opérations"] }, reason: "Remplacement avant la haute saison",
    lines: [{ label: "Pneus 12.00 R20", qty: 4, unit: 185000, amount: 740000 }], totals: { total_ttc: 740000 },
  },
  DELIVERY_NOTE: {
    number: "BL-2026-0231", date: "2026-08-20", dossier_ref: "SBX-2026-0001", party,
    vehicle: "LT-8842-AB", driver: "Ibrahim Nsangou",
    lines: [
      { label: "Ciment 42.5 — sacs 50kg", qty: 400, unit_of_measure: "sac" },
      { label: "Palettes consignées", qty: 12.5, unit_of_measure: "u" },
    ],
    reserves: "2 palettes endommagées à la réception",
  },
  TRANSIT_ORDER: {
    number: "OT-2026-0099", date: "2026-08-20", dossier_ref: "SBX-2026-0001", party,
    origin: "Port de Douala", destination: "Ngaoundéré", vehicle: "LT-8842-AB",
    lines: [{ label: "Conteneur 40' DRY", qty: 1, unit_of_measure: "TC" }],
  },
  EMPLOYMENT_CONTRACT: {
    number: "CT-2026-0018", date: "2026-08-01", employee: "Jean Mbarga",
    job_title: "Commercial Director", contract_type: "CDI",
    start_date: "2026-09-01", end_date: "", currency: "XAF",
    gross_salary: 1250000.004, trial_period_months: 3,
    clauses: [{ heading: "Confidentialité" }, { heading: "Non-concurrence" }, "Clause de mobilité"],
  },
  /*
   * The costing worksheet. Awkward on purpose, like the rest: a per-container
   * charge (two demurrage lines that differ ONLY by equipment, which is what
   * `container_type` is in the payload to distinguish), a pass-through line
   * carrying the supplier's own VAT inside its gross, a three-decimal quantity,
   * and a rate that is not 1 — a foreign-currency sheet is the case where
   * dropping `exchange_rate` from the hash would let the XAF value of a signed
   * budget be rewritten without the payload changing.
   */
  COSTING: {
    number: "CST-2026-0043", date: "2026-07-27", status: "SUBMITTED_FOR_APPROVAL",
    dossier_ref: "SBX-2026-0001", currency: "USD", exchange_rate: 600.12345678,
    party,
    carrier: "Maersk", incoterm: "CIF", bl_mawb: "MAEU123456",
    pol: "Antwerp", pod: "Douala", eta: "2026-08-14",
    lines: [
      { label: "Fret maritime", container_type: "", qty: 2.005, unit: 450000.004, tax: 19.25, is_disbursement: false, upstream_vat: null, amount: 902250.5 },
      { label: "Surestaries", container_type: "40'DRY", qty: 1, unit: 119250, tax: null, is_disbursement: true, upstream_vat: 19250, amount: 119250 },
      { label: "Surestaries", container_type: "20'DRY", qty: 3, unit: 59625, tax: null, is_disbursement: true, upstream_vat: 9625.004, amount: 178875 },
    ],
    totals: {
      total_ht: 1200375.5, vat_total: 173683.22, total_ttc: 1374058.72,
      disbursement_total: 298125, upstream_vat_total: 28875,
    },
  },

  /*
   * The cash request (12773). The owner's own three lines, with the two facts
   * that are invisible on the page and must still break the seal if they move:
   * the BUDGET LINE each claim draws down (re-pointing it changes which budget
   * is consumed and moves no figure) and the JUSTIFICATION TICK (clearing it
   * erases a duty somebody signed for).
   *
   * A fractional `qty` and a fractional `unit` on the third line so the
   * rounding in `qty()` (3 dp) and `money()` (2 dp) are both exercised — the
   * COSTING fixture's reason, and the same one.
   */
  CASH_REQUEST: {
    number: "DF-2026-0007", date: "2026-07-27",
    dossier_ref: "SBX-2026-0001", currency: "XAF", category: "OPS",
    beneficiary: "DHL Global Forwarding", cost_center: "", method: "BANK",
    costing_id: "9f1c2d3e-4a5b-6c7d-8e9f-0a1b2c3d4e5f",
    costing_ref: "CST-2026-0012", costing_revision: 2,
    party,
    lines: [
      { label: "Port Charges", costing_line_id: "11111111-1111-1111-1111-111111111111", qty: 1, unit: 150000, tax: null, justification_required: true, amount: 150000 },
      { label: "Customs Duties", costing_line_id: "22222222-2222-2222-2222-222222222222", qty: 1, unit: 2500000, tax: null, justification_required: true, amount: 2500000 },
      { label: "Terminal Handling Charges", costing_line_id: "33333333-3333-3333-3333-333333333333", qty: 2.005, unit: 99000.004, tax: 19.25, justification_required: false, amount: 198495.01 },
    ],
    totals: { subtotal: 2848495.01, vat_total: 38210.29, total_payable: 2886705.3 },
  },

  /*
   * One instalment's receipt. `balance` is in the payload deliberately: a
   * receipt whose balance could be restated afterwards proves nothing about
   * what is still owed, and it is the figure the holder reads before signing.
   */
  CASH_PAYMENT_RECEIPT: {
    number: "DF-2026-0007 / R2", date: "2026-08-04", currency: "XAF",
    dossier_ref: "SBX-2026-0001", request_number: "DF-2026-0007",
    request_approved_at: "2026-07-27",
    party,
    amount: 848495.01, request_total: 2886705.3,
    paid_to_date: 1848495.01, balance: 1038210.29,
    method: "CASH", treasury_account: "Caisse principale",
  },
  /*
   * The payslip (14820). Awkward on purpose: an allowance with a fractional
   * amount, a non-cash line that must not reach the cash list, a deduction
   * with a reason, and the three things the payload must IGNORE (the payment
   * date, the leave balance, the job title), set so that the test that moves
   * them proves the digest does not.
   */
  PAYSLIP: {
    number: "BP-2026-07-EMP-014", period_code: "2026-07", currency: "XAF",
    employer: { name: "SMART LOGISTICS AND SERVICES LTD", cnps_number: "312-0045678-K" },
    employee: { name: "Jean Mballa", staff_no: "EMP-014", cnps_number: "1 85 07 1234567 8", job_title: "Chef de quai" },
    payment: { method: "BANK_TRANSFER", date: "2026-08-05" },
    leave: { accrued: 10.5, carried: 7.5, taken: 6, balance: 12 },
    slip: {
      base: 450000,
      cash_lines: [{ label: "Prime de responsabilité", amount: 50000.004 }, { label: "Indemnité de transport", amount: 25000 }],
      absence_deduction: 20455, unpaid_leave_deduction: 0,
      gross: 504545, taxable_gross: 572045,
      employee: { cnps_pension: 23490, irpp: 41230, cac: 4123, cfc: 5720, rav: 1950, tdl: 2520 },
      post_tax_deductions: [{ label: "Avance sur salaire", kind: "ADVANCE", amount: 50000, reason: "x" }],
      net_pay: 375512, employer_cost: 598311.5,
    },
  },

  /*
   * An employee's salary advance agreement (14810). 100,000 over three months
   * is 33,334 a month and a last instalment of 33,332: the uneven last month
   * is in the fixture so the digest pins it.
   */
  SALARY_ADVANCE_AGREEMENT: {
    number: "AVS-2026-0001", date: "2026-12-03",
    employer: "Sandbox Logistics SARL", employee: "Jean Mballa", staff_no: "SLAS-137",
    currency: "XAF", amount: 100000, instalments: 3,
    instalment_amount: 33334, last_instalment_amount: 33332,
    first_period: "2027-01", last_period: "2027-03",
  },

  /*
   * An Account Opening Form B2B (15620): a French client of the German
   * company, as Timothee's paper form was written for. A payment term that is
   * a string from the form ("30"), a delivery address of its own, and two
   * papers, so the digest pins the documents' order and hashes.
   */
  ACCOUNT_OPENING: {
    number: "AO-2026-0001", revision: 2, language: "fr", supplier: "Smart Logistics & Services UG",
    company: {
      legal_name: "Acme Transports SAS", trade_name: "Acme", legal_form: "SAS", country: "FR",
      address: "12 rue du Port, 13002 Marseille, FR", register: "12345678900012", register_authority: "RCS Marseille",
      tax: "FR12345678901", website: "www.acme.fr", phone: "+33491000000", email: "contact@acme.fr",
      representative: "Claire Martin, Présidente",
    },
    billing_address: "Same as registered office",
    delivery_address: "Quai 4, 13002 Marseille, FR",
    invoice_email: "factures@acme.fr",
    accounting: "Paul Petit, paul@acme.fr, +33491000001",
    operations: "Lina Roy, lina@acme.fr",
    services: ["Sea freight", "Customs clearance"],
    notes: "",
    payment: { method: "TRANSFER", method_other: "", terms_days: "30", bank_sha256: "c".repeat(64), bic: "BNPAFRPPXXX", bank_name: "BNP Paribas" },
    signatory: { name: "Claire Martin", role: "Présidente", email: "claire@acme.fr", phone: "", legal_representative: true },
    place: "Marseille",
    declaration: "Le signataire certifie l'exactitude des renseignements fournis.",
    documents: [{ kind: "REGISTER_EXTRACT", content_hash: "a".repeat(64) }, { kind: "REPRESENTATIVE_ID", content_hash: "b".repeat(64) }],
  },

  /*
   * Our own books (SIG-08). The moments are what the database hands back, a
   * Date: a digest that read their words would change with the server's clock.
   * A count that is short, and a file with cash handed back, so a sign is pinned.
   */
  BANK_RECONCILIATION: {
    number: "RAP-2026-0007", currency: "XAF", status: "APPROVED_LOCKED", account: "Main current account", account_code: "5211",
    period_start: "2026-07-01", period_end: "2026-07-31", matched_count: 46,
    balances: {
      ledger_balance: "12480000.00", deposits_in_transit: "850000.00", outstanding_payments: "415000.00",
      unrecorded_credits: "120000.00", unrecorded_debits: "18500.00", statement_balance: "13016500.00", unexplained_difference: "0.00",
    },
    prepared_by_name: "Paul Nkeng", approved_by_name: "Marie Abena",
  },
  CASH_COUNT_SHEET: {
    number: "RAP-2026-0008", currency: "XAF", status: "APPROVED_LOCKED", account: "Petty cash", account_code: "5711",
    counted_on: "2026-07-31", attested_at: new Date("2026-07-31T17:05:00Z"),
    denominations: [{ note: 10000, qty: 14 }, { note: 5000, qty: 2 }],
    counted_total: "150000.00", ledger_balance: "155000.00", difference: "-5000.00", variance_reason: "Taxi paid without a receipt",
    custodian_name: "Paul Nkeng", approved_by_name: "Marie Abena",
  },
  RECONCILIATION_STATEMENT: {
    number: "REC-OPS-2026-0001-r2", currency: "XAF", dossier_ref: "OPS-2026-0001", revision: 2, status: "SETTLED",
    party: { name: "Example Imports SA", lines: ["NIU M012345678901A"] },
    lines: [
      { item_code: "PORT", label: "Port charges", budget_ttc: 150000, disbursed: 150000, actual_ttc: 162000, variance: -12000, variance_reason: "One more day at the port" },
      { item_code: "DEM", label: "Demurrage", budget_ttc: 160000, disbursed: 160000, actual_ttc: 80000, variance: 80000, variance_reason: null },
    ],
    totals: { budget_ttc: 310000, disbursed: 310000, actual_ttc: 242000, variance: 68000, returned: 68000, outstanding: 0 },
    settled_by_name: "Marie Abena",
  },
  BANK_AUTHORISATION: {
    number: "AUT-2026-0001", draft: false, date: "2026-12-29", status: "APPROVED",
    bank_name: "Example Bank", branch: "Main Branch", account_label: "Current account", account_number: "0123456789", iban: "CM21 0000", swift_bic: "EXMPCMCX", currency: "XAF",
    holder: "Example Logistics SA", signed_by: "Marie Abena",
    signatories: [{ full_name: "Ngo Example", role_title: "Manager", rule_type: "JOINT_REQUIRED", limit_amount: 25000000, currency: "XAF", effective_from: "2026-01-01" }],
  },
  DUNNING_LETTER: {
    number: "REL-2026-0011", draft: false, date: "2026-12-29", status: "APPROVED", currency: "XAF",
    client: "Example Imports SA", client_lines: ["Douala", "NIU M012345678901A"], body: "Please call us.",
    invoices: [{ invoice_id: "00000000-0000-4000-8000-000000000001", ref: "FAC-2026-0001", date: "2026-10-15", days_late: 42, amount: 59625 }],
    total: 59625,
  },
  DEPOSIT_INVOICE: {
    number: "DI-2026-0007", date: "2026-07-06", status: "ISSUED", cancelled: false, currency: null, quotation_ref: "DEV-2026-0042",
    party: { name: "Example Imports SA", lines: ["NIU M012345678901A"] },
    amount: 500000, amount_in_words: 500000, covers: { disbursement: 320000, service: 180000, beyond: 0, counted: false },
    pay_to: { bank_name: "Example Bank", account_number: "0123456789" }, payments: [], totals: { service_ht: 500000, vat_total: 0, total_ttc: 500000 },
  },
  REGIE_ADVANCE: {
    number: "REG-2026-0004", date: "2026-07-27", due_on: "2026-08-03", status: "ISSUED", currency: "XAF",
    party: { name: "Marie Abena", lines: ["EMP-137"] }, amount: 150000, justified: 0, returned: 0, left: 150000,
    dossier_ref: "OPS-2026-0001", request_number: "DF-2026-0007", treasury_account: "Main till", purpose: "Port charges",
  },
  SOP_DOCUMENT: {
    number: "SOP-2026-0004", status: "IN_FORCE", title: "Loading a container", scope: "OPERATIONS", department: null, version: 2,
    effective_on: "2026-09-01", review_on: "2027-09-01", currency: null,
    sections: [{ title: "Steps", body: "1. Check the seal.\n2. Tally the goods.", html: "<ol></ol>" }],
  },
  CREDIT_NOTE: {
    number: "AVR-2026-0003", draft: false, date: "2026-07-29", currency: "XAF", status: "POSTED_LOCKED", original_ref: "FAC-2026-0001",
    party: { name: "Example Imports SA", lines: ["NIU M012345678901A"] },
    lines: [{ label: "Port handling", qty: 1, unit: 50000, tax: 19.25, amount: 50000 }],
    totals: { service_ht: 50000, disbursement_total: 0, vat_total: 9625, total_ttc: 59625 }, amount_in_words: 59625,
  },
  PAYMENT_RECEIPT: {
    number: "REC-2026-0009", draft: false, date: "2026-07-30", method: "TRANSFER", amount: 145200, currency: null,
    paid: { amount: 145200, currency: "XAF" },
    party: { name: "Example Imports SA", lines: ["NIU M012345678901A"] },
    allocations: [{ label: "FAC-2026-0001", amount: 145200 }], invoice_ref: "FAC-2026-0001",
  },
  GOODS_RECEIVED: {
    number: "BR-2026-0004", date: "2026-07-22", po_ref: "BC-2026-0011", supplier: "Example Supplies SARL",
    supplier_invoice_ref: "F-7781", note: "One carton opened", currency: "XAF",
    lines: [{ item: "Tyre 315/80", ordered: 4, received: 4, condition: "Good" }, { item: "Oil filter", ordered: 10, received: 8, condition: "" }],
  },
  GRN: {
    number: "GRN-2026-0002", date: "2026-07-22T09:15:00.000Z", po_ref: "BC-2026-0011", qa_status: "PASSED", location: "A · 02 · 1", note: null, currency: null,
    lines: [{ item: "Solar panel", ordered: 20, received: 20, condition: "Good" }],
  },
  CYCLE_COUNT_SHEET: {
    number: "INV-2026-0003", date: "2026-07-25T16:40:00.000Z", location: "A · 02 · 1", counted_by: "Paul Nkeng", currency: null,
    lines: [{ item: "Solar panel", expected: 20, counted: 19, variance: -1 }],
  },
  TRIP_SHEET: {
    number: "OM-2026-0012", date: "2026-07-20T05:30:00.000Z", returned_on: "2026-07-20T18:10:00.000Z", vehicle: "LT 123 AA", driver: "Paul Nkeng",
    odometer_out: 120000, odometer_in: 120250, distance: 250, currency: null,
  },
  WORK_ORDER: {
    number: "OR-2026-0006", date: "2026-07-18", closed_on: "2026-07-21", kind: "CORRECTIVE", status: "DONE", vehicle: "LT 123 AA",
    description: "Brake pads replaced", cost: 85000, currency: null,
    parts: [{ label: "Brake pads", qty: 2, unit_cost: 30000 }, { label: "Labour", qty: 1, unit_cost: 25000 }],
  },
};
