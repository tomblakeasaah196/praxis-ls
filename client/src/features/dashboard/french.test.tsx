/**
 * The home page in French (24/12/2026): every panel behind the figures, the
 * files' own words and the greeting.
 *
 * `i18n-coverage.test.ts` holds that every phrase HAS its French. This holds
 * what that cannot see: that a panel asks for it, that two columns of one
 * panel do not end up with the same French name (the table keys its columns by
 * it), and that a count of one agrees with its noun.
 *
 * The rows below carry a digit in every name and reference, so a text that
 * reads the same in both languages is a phrase nobody translated.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import * as d from "./drilldowns";
import type { Drill } from "./drilldowns";
import { greeting, millions, toItineraryLeg, toLiveShipment } from "./model";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const NOW = new Date();
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

/** One row with every field a panel reads. */
const ROW = {
  id: "x1", dossier_id: "x1", invoice_id: "x1", ref: "SL-1", public_ref: "QR-1", doc_number: "DOC-1", entry_number: "JE-1",
  title: "T1", label: "Étape 1", label_en: "Stage 1", code: "C1", figures: { percent: 12 },
  client_id: "c1", client_name: "N1", supplier_name: "N2", supplier_ref: "F-1", employee_name: "N3", full_name: "N3",
  requester_name: "N4", requester_company: "N5", lead_company_name: "N5", department: "D1", job_title: "J1",
  origin: "P1", destination: "P2", pol: "P1", pod: "P2", registration: "LT-1", vehicle_id: "v1",
  amount: 10, amount_paid: 0, amount_ttc: 10, total: 10, total_ttc: 10, outstanding: 10, estimated_value: 10,
  avg_hours: 12, slips: 2, days_overdue: 12, days_left: 4, qty_on_hand: 5, location_id: "l1", period_code: "2026-12",
  created_at: day(-9), opened_on: day(-9), updated_at: day(-2), posted_date: day(-1), received_on: day(-1), due_on: day(-4),
  delivery_on: day(4), expires_on: day(4), starts_on: day(4), ends_on: day(9), terminated_on: day(-4), settled_at: NOW.toISOString(),
  clock_in_at: day(0), eta: day(-9), module_key: "MOD-29", entity_ref: "dossier:x1", reason: "R1",
};
const rows = (...over: object[]) => over.map((o, i) => ({ ...ROW, ...o, id: `x${i}` }));

const PANELS: Record<string, () => Drill> = {
  revenue: () => d.buildRevenueDrill(rows({ status: "FINAL_LOCKED", type: "FINAL", client_name: "" }), [], "XAF", 10, 900),
  "revenue, one": () => d.buildRevenueDrill(rows({ status: "FINAL_LOCKED", type: "FINAL" }), [], "XAF", 10, 1),
  sla: () => d.buildSlaDrill(rows({ ata: day(-1) }, { ata: day(-8) }, { ata: day(-9) })),
  overdue: () => d.buildOverdueDrill({ total: 10, count: 1, clients: 1, invoices: rows({}) }, "XAF"),
  fleet: () => d.buildFleetDrill(rows({ status: "ACTIVE" }, { status: "MAINTENANCE" }, { status: "RETIRED" })),
  files: () => d.buildFilesActiveDrill(rows({ status: "OPEN" }, { status: "IN_PROGRESS" })),
  places: () => d.buildNeedsLocationDrill(rows({ status: "OPEN" }, { status: "ON_HOLD" })),
  approvals: () => d.buildApprovalsDrill(rows({}, { module_key: "MOD-64" })),
  compliance: () => d.buildComplianceDrill(rows({ severity: "HIGH" }, { severity: "MEDIUM" }, { severity: "LOW" })),
  proformas: () => d.buildProformasDrill(rows({ status: "PROFORMA" }), "XAF", 40),
  journals: () => d.buildJournalsDrill(rows({ status: "DRAFT" })),
  late: () => d.buildLateVsEtaDrill(rows({ status: "OPEN" }, { status: "OPEN", eta: day(-1) }), NOW),
  headcount: () => d.buildHeadcountDrill(rows({})),
  dwell: () => d.buildDwellDrill({ by_tier: rows({ owner_tier: "CARRIER" }), by_stage: rows({ owner_tier: "TERMINAL" }) } as never, 6),
  attendance: () => d.buildAttendanceDrill(rows({}, { clock_out_at: day(0) })),
  "fleet papers": () =>
    d.buildFleetDocsDrill(rows({ kind: "INSURANCE" }, { kind: "VISITE_TECHNIQUE", days_left: 0 }, { kind: "INSURANCE", days_left: -3 })),
  leave: () => d.buildLeaveDrill(rows({ status: "REQUESTED" })),
  "work orders": () => d.buildWorkOrdersDrill(rows({ status: "OPEN", kind: "CORRECTIVE", registration: "" }, { status: "IN_PROGRESS", kind: "PREVENTIVE" }), NOW),
  vacancies: () => d.buildVacanciesDrill(rows({ status: "OPEN", posted_to_website: true })),
  warehouse: () => d.buildWarehouseOccupancyDrill([{ location_id: "l1", code: "A1", capacity_units: 10 }], rows({ state: "STORED" }), { value: 50, denominator: 10 }),
  "warehouse, no capacity": () => d.buildWarehouseOccupancyDrill([], [], null),
  payroll: () => d.buildPayrollDrill(rows({ status: "SUBMITTED" }, { status: "DISBURSED" }), { items: [{ net_pay: 10 }] }, "XAF"),
  "payroll, settled": () => d.buildPayrollDrill(rows({ status: "DISBURSED" }), null, "XAF"),
  attrition: () => d.buildAttritionDrill(rows({ status: "TERMINATED" }, { status: "SUSPENDED" })),
  collected: () => d.buildCashCollectedDrill(rows({ method: "BANK" }, { method: "CASH" }, { method: "MOBILE_MONEY" }, { method: "CHEQUE" }), "XAF"),
  "loan payments": () =>
    d.buildLoansDueDrill({
      rows: rows(
        { party_name: null, doc_number: null, direction: "BORROWED", kind: "PAYMENT", no: 1, late: true, status: "LATE", currency: "EUR", in_francs: null },
        { party_name: "N1", direction: "BORROWED", kind: "PAYMENT", no: 2, late: false, status: "ASKED", currency: "XAF", in_francs: 10 },
        { party_name: "N1", direction: "BORROWED", kind: "FEE", late: false, status: "DUE", currency: "XAF", in_francs: 10 },
      ),
      to_pay: 20,
    } as never, "XAF"),
  payables: () => d.buildPayablesDrill(rows({ status: "APPROVED" }), "XAF"),
  "cash requests": () => d.buildCashRequestsDrill(rows({ status: "SUBMITTED" }, { status: "VALIDATED" }), "XAF"),
  margin: () => d.buildMarginDrill(rows({}), 12, 1),
  "margin, withheld": () => d.buildMarginDrill(rows({ figures: null }), null, 1),
  "margin, uncosted": () => d.buildMarginDrill(rows({}, { figures: { uncosted: 1 } }), 12, 2),
  dso: () => d.buildDsoDrill(rows({ status: "FINAL_LOCKED", type: "FINAL" }), 47, "XAF"),
  won: () => d.buildPipelineWonDrill(rows({ stage: "WON" }), "XAF"),
  requests: () => d.buildQuoteRequestsDrill(rows({ stage: "NEW" }, { stage: "CONTACTED" }, { stage: "MEETING" })),
  orders: () => d.buildPosInFlightDrill(rows({ status: "ISSUED" }, { status: "ISSUED" }), 1, "XAF"),
  "purchase requests": () => d.buildPurchaseRequestsDrill(rows({ status: "SUBMITTED" }, { status: "APPROVED" })),
};

const words = (p: Drill): string[] => [
  p.title,
  p.badge.text,
  ...p.meta.flatMap((m) => [m.label, m.value]),
  ...p.columns.map((c) => c.label),
  p.cta.label,
  p.empty.title,
  p.empty.hint ?? "",
  p.note ?? "",
  ...p.rows.flatMap((r) => r.cells.map((c) => (typeof c === "string" ? c : c.text))),
];

/** Words French spells as English does. */
const SAME = new Set(
  "Client Clients Date Document Dossier Documents ETA EUR Maintenance Mobile Module Proforma Proformas Route Terminal Type Utilisation XAF money port".split(" "),
);
const read = (s: string) => s.replace(/\S*\d\S*/g, " ").match(/\p{L}{2,}/gu) ?? [];

describe("the panels behind the figures, in French", () => {
  it("covers every panel there is", () => {
    const built = Object.values(PANELS).map((f) => f.toString()).join(" ");
    const missing = Object.keys(d).filter((name) => name.startsWith("build") && !built.includes(name));
    expect(missing).toEqual([]);
  });

  it.each(Object.keys(PANELS))("%s", async (name) => {
    const en = words(PANELS[name]());
    await i18n.changeLanguage("fr");
    const panel = PANELS[name]();
    const fr = words(panel);
    expect(fr.filter((w, i) => w === en[i] && read(w).some((x) => !SAME.has(x)))).toEqual([]);

    const columns = panel.columns.map((c) => c.label);
    expect(new Set(columns).size, columns.join(" | ")).toBe(columns.length);
    const meta = panel.meta.map((m) => m.label);
    expect(new Set(meta).size, meta.join(" | ")).toBe(meta.length);
  });

  it("agrees with one and with several", async () => {
    await i18n.changeLanguage("fr");
    const files = rows({ status: "OPEN", eta: "2026-12-15T00:00:00" }, { status: "OPEN", eta: "2026-12-23T00:00:00" });
    const [nine, one] = d.buildLateVsEtaDrill(files, new Date(2026, 11, 24, 12)).rows;
    expect(nine.cells[3]).toMatchObject({ text: "9 jours" });
    expect(one.cells[3]).toMatchObject({ text: "1 jour" });
  });
});

describe("the figures themselves, in French", () => {
  it("writes a decimal with a comma, as the rest of the screen does", async () => {
    await i18n.changeLanguage("fr");
    expect(millions(84_600_000)).toBe("84,6");
    await i18n.changeLanguage("en");
    expect(millions(84_600_000)).toBe("84.6");
  });
});

describe("a file's own words, in French", () => {
  const FILE = { dossier_id: "x1", ref: "SL-1", status: "IN_PROGRESS", service_key: "SEA_IMPORT", service_name: "Sea Import", service_name_fr: "Import Maritime" };

  it("its service and its status", async () => {
    expect(toLiveShipment(FILE)).toMatchObject({ serviceName: "Sea Import", status: "In progress" });
    await i18n.changeLanguage("fr");
    expect(toLiveShipment(FILE)).toMatchObject({ serviceName: "Import Maritime", status: "En cours" });
    expect(toLiveShipment({ ...FILE, status: "OPEN" }).status).toBe("Ouvert");
  });

  it("a leg with no status of its own still reads", async () => {
    await i18n.changeLanguage("fr");
    expect(toItineraryLeg({ leg_type: "MAIN" }, 0).legType).toBe("MAIN");
  });

  it("greets by the hour", async () => {
    const at = (h: number) => new Date(2026, 11, 24, h);
    expect(greeting(at(9), "N1")).toBe("Good morning, N1");
    await i18n.changeLanguage("fr");
    expect(greeting(at(9), "N1")).toBe("Bonjour, N1");
    expect(greeting(at(14))).toBe("Bonjour");
    expect(greeting(at(19))).toBe("Bonsoir");
  });
});

describe("what a window calls its rows, in French", () => {
  const first = (p: Drill) => p.rows.map((r) => (typeof r.cells[0] === "string" ? r.cells[0] : r.cells[0].text));

  it("names what waits for approval, never its code", async () => {
    await i18n.changeLanguage("fr");
    const names = first(d.buildApprovalsDrill(rows(
      { entity_ref: "leave_allowance:930a32b2-1111-4111-8111-111111111111", leave_employee: "N1", leave_type: "Annual leave" },
      { entity_ref: "payroll_run:930a32b2-1111-4111-8111-111111111111" },
    )));
    expect(names[0]).toBe("Congé annuel · N1");
    expect(names[1]).not.toMatch(/930a32b2|_/);
  });

  it("tells two invoices of one client apart: there is no amount beside them here (INV-05)", async () => {
    const id = "930a32b2-1111-4111-8111-111111111111";
    // As it waits: its own total is written when it is posted, so the row alone knows the amount.
    const invoice = (amount: string, on: string) => ({
      entity_ref: `invoice:${id}`, amount_xaf: amount, entity_facts: { kind: "FINAL", who: "N1", file: "OPS-1", currency: "XAF", on },
    });
    const names = () => first(d.buildApprovalsDrill(rows(invoice("1250000", "2026-12-24"), invoice("90000", "2026-12-23"))))
      .map((n) => n.replace(/[\u00a0\u202f]/g, " "));
    await i18n.changeLanguage("fr");
    expect(names()[0]).toMatch(/^Facture · N1, OPS-1 · 1 250 000 (XAF|FCFA) · 24 /);
    expect(names()[1]).toMatch(/^Facture · N1, OPS-1 · 90 000 (XAF|FCFA) · 23 /);
    await i18n.changeLanguage("en");
    expect(names()[0]).toMatch(/^Invoice · N1, OPS-1 · /);
    expect(names().join()).not.toContain("930a32b2");
    // Never the amount of a payroll or an advance on a salary (owner, 23/12/2026).
    const [payroll] = first(d.buildApprovalsDrill(rows({ entity_ref: `payroll_run:${id}`, amount_xaf: "5261604", entity_facts: { number: "2026-10", who: "N1" } })));
    expect(payroll).not.toMatch(/5.?261/);
  });

  it("says what is wrong and how serious it is", async () => {
    await i18n.changeLanguage("fr");
    const panel = d.buildComplianceDrill(rows(
      { message: "Missing Work / residence permit", severity: "WARN" },
      { message: "Driving licence expires in 21d", severity: "ESCALATED" },
    ));
    expect(first(panel)[0].replace(/[\u00a0\u202f]/g, " ")).toBe("Permis de travail ou titre de séjour : à fournir");
    expect(panel.rows.map((r) => (r.cells[1] as { text: string }).text)).toEqual(["Avertissement", "Escaladé"]);
  });

  it("writes none as one in French: a list with nothing in it is singular", async () => {
    await i18n.changeLanguage("fr");
    expect(d.buildJournalsDrill([]).badge.text).toBe("0 brouillon");
    expect(d.buildComplianceDrill([]).badge.text).toBe("0 non résolue");
    await i18n.changeLanguage("en");
    expect(d.buildJournalsDrill([]).badge.text).toBe("0 drafts");
  });
});
