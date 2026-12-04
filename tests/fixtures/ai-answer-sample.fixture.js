/**
 * A Praxis AI answer with data in it, for the workbook tests and for the
 * sample file the owner opens. Every customer, invoice and amount is invented;
 * the person asking is from the invented cast (scripts/video/cast.js). The
 * tenant look is the published SmartLS one the training videos use
 * (scripts/video/brand/smartls/branding.json).
 *
 * Deterministic: a seeded generator, so a test can pin a figure and the
 * sample is the same file every time it is made.
 */
"use strict";

const { neutralContext } = require("../../src/services/spreadsheet/context");

const CUSTOMERS = [
  "Wouri Agro Export",
  "Sanaga Hardwoods",
  "Bonaberi Building Supplies",
  "Kribi Seafood Traders",
  "Limbe Palm Products",
  "Mungo Fruit Growers",
  "Noun Valley Coffee",
  "Bafoussam Foodstuffs",
  "Benoue Cotton Traders",
  "Mfoundi Medical Supplies",
  "Dja Cocoa Partners",
  "Akwa Electronics",
];

/** Park-Miller: small, seeded, the same sequence on every machine. */
function seeded(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (isoDay, n) => {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

/** The workbook context a Douala tenant's export resolves to. */
function sampleContext(overrides = {}) {
  return neutralContext({
    tenant: {
      name: "Smart Logistics & Services Ltd",
      primary: "#F5821F",
      primaryForeground: "#FFFFFF",
      accent: "#D06410",
      logoUrl: null,
      logo: null,
      fontDisplay: "\"Plus Jakarta Sans Variable\", \"Plus Jakarta Sans\", sans-serif",
      fontBody: "\"Public Sans Variable\", \"Public Sans\", sans-serif",
    },
    entity: { legal_name: "Smart Logistics & Services Ltd" },
    currencies: {
      XAF: { code: "XAF", decimals: 0 },
      EUR: { code: "EUR", decimals: 2 },
      USD: { code: "USD", decimals: 2 },
    },
    baseCurrency: "XAF",
    language: "en",
    timezone: "Africa/Douala",
    env: "live",
    actor: { user_id: null, name: "Nadège Tchouameni" },
    generatedAt: new Date("2026-12-03T22:15:00Z"),
    ...overrides,
  });
}

/**
 * The answer.
 * @param {{payments?: number, paymentsTotal?: number}} [opts]
 *   payments: rows in the Payments table (the sample uses the ceiling, 25,000)
 *   paymentsTotal: rows the answer says it has
 */
function sampleAnswer({ payments = 30, paymentsTotal = null } = {}) {
  const rnd = seeded(20261203);
  const pick = (list) => list[Math.floor(rnd() * list.length)];

  const invoices = [];
  for (let i = 0; i < 36; i++) {
    const issued = addDays("2026-06-02", Math.floor(rnd() * 150));
    const due = addDays(issued, 30);
    const amount = Math.round((350000 + rnd() * 18000000) / 500) * 500;
    const paid = rnd() < 0.35 ? Math.round((amount * rnd() * 0.6) / 500) * 500 : 0;
    const overdue = Math.max(0, Math.round((Date.UTC(2026, 10, 30) - Date.parse(`${due}T00:00:00Z`)) / 86400000));
    // A reminder goes a week or more after the due date, and never after the
    // last day of November the question is about.
    const remindOn = addDays(due, 7 + Math.floor(rnd() * 20));
    const reminded = rnd() < 0.7 && remindOn <= "2026-11-30";
    invoices.push({
      number: `INV-2026-${String(1180 + i * 7).padStart(5, "0")}`,
      customer: pick(CUSTOMERS),
      issued,
      due,
      days_overdue: overdue,
      amount,
      paid,
      outstanding: amount - paid,
      disputed: rnd() < 0.12,
      last_reminder: reminded ? `${remindOn}T0${7 + Math.floor(rnd() * 2)}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00Z` : null,
    });
  }
  invoices.sort((a, b) => b.days_overdue - a.days_overdue);

  const byCustomer = new Map();
  for (const inv of invoices) {
    const row = byCustomer.get(inv.customer) || { customer: inv.customer, invoices: 0, outstanding: 0, oldest_due: inv.due };
    row.invoices += 1;
    row.outstanding += inv.outstanding;
    if (inv.due < row.oldest_due) row.oldest_due = inv.due;
    byCustomer.set(inv.customer, row);
  }
  const totalOutstanding = invoices.reduce((s, r) => s + r.outstanding, 0);
  const customers = [...byCustomer.values()]
    .sort((a, b) => b.outstanding - a.outstanding)
    .map((r) => ({ ...r, share: Math.round((r.outstanding / totalOutstanding) * 1000) / 10 }));
  const past60 = invoices.filter((r) => r.days_overdue > 60).reduce((s, r) => s + r.outstanding, 0);

  const paymentRows = [];
  for (let i = 0; i < payments; i++) {
    const currency = rnd() < 0.85 ? "XAF" : "EUR";
    paymentRows.push({
      received: `${addDays("2026-11-30", -Math.floor((i * 334) / Math.max(payments, 1)))}T${String(8 + Math.floor(rnd() * 9)).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00Z`,
      reference: `RCT-2026-${String(90000 - i).padStart(6, "0")}`,
      customer: pick(CUSTOMERS),
      method: pick(["Bank transfer", "Cheque", "Mobile money", "Cash"]),
      amount_xaf: currency === "XAF" ? Math.round((50000 + rnd() * 9000000) / 100) * 100 : null,
      amount_eur: currency === "EUR" ? Math.round((500 + rnd() * 25000) * 100) / 100 : null,
    });
  }

  return {
    title: "Unpaid Invoices at the End of November",
    question:
      "Which customer invoices were still unpaid at the end of November, who owes the most, and what came in this year?",
    askedBy: "Nadège Tchouameni",
    askedAt: "2026-12-03T21:58:00Z",
    env: "live",
    figures: [
      { label: "Total outstanding", value: totalOutstanding, unit: "XAF" },
      { label: "Invoices overdue", value: invoices.filter((r) => r.days_overdue > 0).length, unit: "count" },
      {
        label: "Average days overdue",
        value: Math.round(invoices.reduce((s, r) => s + r.days_overdue, 0) / invoices.length),
        unit: "days",
      },
      { label: "Share past 60 days", value: Math.round((past60 / totalOutstanding) * 1000) / 10, unit: "percent" },
    ],
    tables: [
      {
        title: "Overdue invoices",
        columns: [
          { key: "number", label: "Invoice", type: "text" },
          { key: "customer", label: "Customer", type: "text" },
          { key: "issued", label: "Issued", type: "date" },
          { key: "due", label: "Due", type: "date" },
          { key: "days_overdue", label: "Days overdue", type: "integer" },
          { key: "amount", label: "Amount", type: "money", currency: "XAF" },
          { key: "paid", label: "Paid", type: "money", currency: "XAF" },
          { key: "outstanding", label: "Outstanding", type: "money", currency: "XAF" },
          { key: "disputed", label: "Disputed", type: "boolean" },
          { key: "last_reminder", label: "Last reminder sent", type: "datetime" },
        ],
        rows: invoices,
        total: invoices.length,
        complete: true,
        source: {
          label: "Sales invoices",
          filters: [
            { label: "Status", value: "Unpaid, Part paid" },
            { label: "Due before", value: "2026-11-30" },
          ],
        },
        masked: ["Customer bank account"],
      },
      {
        title: "Outstanding by customer",
        columns: [
          { key: "customer", label: "Customer", type: "text" },
          { key: "invoices", label: "Invoices", type: "integer", total: true },
          { key: "outstanding", label: "Outstanding", type: "money", currency: "XAF" },
          { key: "share", label: "Share of total", type: "percent" },
          { key: "oldest_due", label: "Oldest due date", type: "date" },
        ],
        rows: customers,
        total: customers.length,
        complete: true,
        source: { label: "Sales invoices, grouped by customer", filters: [{ label: "Due before", value: "2026-11-30" }] },
        masked: [],
      },
      {
        title: "Payments received in 2026",
        columns: [
          { key: "received", label: "Received", type: "datetime" },
          { key: "reference", label: "Receipt", type: "text" },
          { key: "customer", label: "Customer", type: "text" },
          { key: "method", label: "Method", type: "text" },
          { key: "amount_xaf", label: "Amount", type: "money", currency: "XAF" },
          { key: "amount_eur", label: "Amount", type: "money", currency: "EUR" },
        ],
        rows: paymentRows,
        total: paymentsTotal === null ? paymentRows.length : paymentsTotal,
        complete: paymentsTotal === null || paymentsTotal <= paymentRows.length,
        source: {
          label: "Customer receipts",
          filters: [{ label: "Received", value: "2026-01-01..2026-11-30" }],
        },
        masked: [],
      },
    ],
  };
}

module.exports = { sampleAnswer, sampleContext, CUSTOMERS };
