import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { costingName, paperName, recordKind, recordLabel, recordLine, saysItsKind, sourceDocument, type RecordFacts } from "./record-label";

const inFrench = () => i18n.changeLanguage("fr");
afterEach(() => i18n.changeLanguage("en"));

describe("a record waiting for approval", () => {
  it("is its number once it has one", () => {
    expect(recordLabel("SLAS-CST-2026-0004")).toBe("SLAS-CST-2026-0004");
    expect(saysItsKind("SLAS-CST-2026-0004")).toBe(false);
  });

  it("is what it is for before that, in the reader's language", async () => {
    const label = "Draft invoice for Probe SARL, SLAS-OPS-2026-0001";
    expect(recordLabel(label)).toBe(label);
    expect(saysItsKind(label)).toBe(true);
    await inFrench();
    expect(recordLabel(label)).toBe("Facture en brouillon pour Probe SARL, SLAS-OPS-2026-0001");
    // The one word for each, wherever a French reader meets them.
    expect(recordLabel("Draft costing for Probe SARL")).toBe("Chiffrage en brouillon pour Probe SARL");
    expect(recordLabel("Draft quotation for Probe SARL")).toBe("Devis en brouillon pour Probe SARL");
    expect(recordLabel("Draft credit note for Probe SARL")).toBe("Avoir en brouillon pour Probe SARL");
    expect(recordLabel("Draft supplier invoice from Garage SARL, B-12")).toBe("Facture fournisseur en brouillon de Garage SARL, B-12");
    expect(recordLabel("Purchase order for Example Supplies")).toBe("Bon de commande pour Example Supplies");
    expect(recordLabel("Purchase request by Ada Ngono, paper for the office")).toBe("Demande d'achat par Ada Ngono, paper for the office");
    expect(recordLabel("Draft supplier invoice")).toBe("Facture fournisseur en brouillon");
  });

  it("is the file of a transit order or a delivery note, with the containers of the note", async () => {
    const [order, note, one] = ["Transit order for SLAS-OPS-2026-0001, Probe SARL", "Delivery note for SLAS-OPS-2026-0001, 2 containers", "Delivery note for SLAS-OPS-2026-0001, 1 container"];
    for (const label of [order, note, one]) expect([recordLabel(label), saysItsKind(label)]).toEqual([label, true]);
    expect(saysItsKind("Delivery note")).toBe(true);
    await inFrench();
    expect(recordLabel(order)).toBe("Ordre de transit pour SLAS-OPS-2026-0001, Probe SARL");
    expect(recordLabel(note)).toBe("Bon de livraison pour SLAS-OPS-2026-0001, 2 conteneurs");
    expect(recordLabel(one)).toBe("Bon de livraison pour SLAS-OPS-2026-0001, 1 conteneur");
  });

  it("a costing is its number, or who it is for until its approval gives it one", async () => {
    expect(costingName("SLAS-CST-2026-0004", "Probe SARL")).toBe("SLAS-CST-2026-0004");
    expect(costingName(null, "Probe SARL")).toBe("Draft costing for Probe SARL");
    expect(costingName()).toBe("Draft costing");
    await inFrench();
    expect(costingName(null, "Probe SARL")).toBe("Chiffrage en brouillon pour Probe SARL");
  });

  it("every other paper without a number is named in words too", async () => {
    expect(paperName("cash_request", "SLAS-PR-2026-0004", "SLAS-OPS-2026-0001")).toBe("SLAS-PR-2026-0004");
    expect(paperName("cash_request", null, "SLAS-OPS-2026-0001")).toBe("Payment request for SLAS-OPS-2026-0001");
    expect(paperName("purchase_order", null, "Probe SARL")).toBe("Purchase order for Probe SARL");
    await inFrench();
    expect(paperName("invoice", null, "Probe SARL")).toBe("Facture en brouillon pour Probe SARL");
    expect(paperName("credit_note")).toBe("Avoir en brouillon");
  });

  it("says what it is once, whatever its name starts with", async () => {
    const label = "Budget reconciliation of SLAS-OPS-2026-0001, Probe SARL";
    expect(recordLabel(label)).toBe(label);
    expect(saysItsKind(label)).toBe(true);
    await inFrench();
    expect(recordLabel(label)).toBe("Rapprochement du dossier SLAS-OPS-2026-0001, Probe SARL");
  });

  it("names its kind in full, never the first word of it", async () => {
    expect(recordKind("transit_order:7a")).toBe("Transit order");
    expect(recordKind("costing:7a")).toBe("Costing");
    expect(recordKind("hr_sanction:7a")).toBe("HR sanction");
    await inFrench();
    expect(recordKind("hr_sanction:7a")).toBe("Sanction");
    expect(recordKind("delivery_note:7a")).toBe("Bon de livraison");
    expect(recordKind("costing:7a")).toBe("Chiffrage");
    expect(recordKind(null)).toBe("");
  });
});

describe("the document behind a ledger entry", () => {
  it("is its kind and its number, and never an id", async () => {
    expect(sourceDocument("treasury_transfer:TR-0002")).toBe("Treasury transfer TR-0002");
    expect(sourceDocument("cash_request:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11")).toBe("Payment request");
    await inFrench();
    expect(sourceDocument("treasury_transfer:TR-0002")).toBe("Virement interne TR-0002");
    expect(sourceDocument("cash_request:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11")).toBe("Demande de décaissement");
    expect(sourceDocument("STMT-0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11")).toBe("Relevé bancaire");
    expect(sourceDocument("dossier_reconciliation:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11:settle")).toBe("Rapprochement");
  });

  it("is a number as it was typed when it came without its kind", () => {
    expect(sourceDocument("SLAS-INV-2026-0004")).toBe("SLAS-INV-2026-0004");
    expect(sourceDocument(null)).toBe("");
  });
});

/** INV-05: a money record waiting for approval says whose it is, how much and of what day. */
describe("a money record waiting for approval", () => {
  const invoice = "invoice:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11";
  const said = (ref: string, facts: RecordFacts, shown?: string | number | null) => {
    const { title, amount, day } = recordLine(ref, facts, shown);
    return [title, amount, day].filter(Boolean).join(" | ").replace(/[\u00a0\u202f]/g, " ");
  };

  it("names an invoice by its client before it has a number, and by both after", async () => {
    const facts = { kind: "FINAL", who: "Probe SARL", amount: "1250000.00", currency: "XAF", on: "2026-12-24" };
    expect(said(invoice, facts)).toBe("Invoice · Probe SARL | 1,250,000 XAF | 24 Dec 2026");
    expect(said(invoice, { ...facts, number: "SLAS-INV-2026-0012" })).toBe("Invoice SLAS-INV-2026-0012 · Probe SARL | 1,250,000 XAF | 24 Dec 2026");
    await inFrench();
    expect(said(invoice, facts)).toBe("Facture · Probe SARL | 1 250 000 XAF | 24 déc. 2026");
  });

  it("always says the operations file, and only once (E2E-102)", async () => {
    const file = "SLAS-OPS-2026-0001";
    const facts = { who: "Probe SARL", file };
    const bill = "supplier_invoice:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11";
    const title = (ref: string, over: RecordFacts, label?: string) => recordLine(ref, { ...facts, ...over }, null, label).title;
    // Whether or not the server's own name for it says the file.
    const rows = () => [
      title(invoice, {}),
      title(invoice, { number: "SLAS-INV-2026-0012" }, "SLAS-INV-2026-0012"),
      title(invoice, {}, `Draft invoice for Probe SARL, ${file}`),
      title(bill, { number: "B-12" }, "Draft supplier invoice from Garage SARL, B-12"),
      title(invoice, { who: undefined }),
    ];
    for (const said of rows()) expect(said.split(file)).toHaveLength(2);
    expect(rows()[0]).toBe(`Invoice · Probe SARL, ${file}`);
    expect(rows()[1]).toBe(`Invoice SLAS-INV-2026-0012 · Probe SARL, ${file}`);
    expect(rows()[4]).toBe(`Invoice · ${file}`);
    await inFrench();
    for (const said of rows()) expect(said.split(file)).toHaveLength(2);
    expect(rows()[0]).toBe(`Facture · Probe SARL, ${file}`);
  });

  it("does not say twice the amount the row already shows, unless it is another figure", () => {
    const facts = { who: "Probe SARL", amount: "1250000.00", currency: "XAF" };
    expect(said(invoice, facts, "1250000")).toBe("Invoice · Probe SARL");
    expect(said(invoice, facts, 0)).toBe("Invoice · Probe SARL | 1,250,000 XAF");
    expect(said(invoice, facts, null)).toBe("Invoice · Probe SARL | 1,250,000 XAF");
    expect(said(invoice, { ...facts, amount: "900", currency: "EUR" }, "900")).toBe("Invoice · Probe SARL | 900.00 EUR");
  });

  it("keeps the name the server gave a record when that already says for whom, and adds the amount and the day", async () => {
    const facts = { who: "Probe SARL", amount: "1250000.00", currency: "XAF", on: "2026-12-24" };
    const titled = (label: string) => recordLine("costing:x", facts, null, label).title;
    expect(titled("Draft costing for Probe SARL")).toBe("Draft costing for Probe SARL");
    expect(recordLine("costing:x", facts, null, "Draft costing for Probe SARL").day).toBe("24 Dec 2026");
    // A bare number says neither: the kind and the client go with it.
    expect(recordLine("purchase_order:x", { ...facts, number: "PO-3" }, null, "PO-3").title).toBe("Purchase order PO-3 · Probe SARL");
    await inFrench();
    expect(titled("Draft costing for Probe SARL")).toBe(recordLabel("Draft costing for Probe SARL"));
    expect(titled("Draft costing for Probe SARL")).not.toMatch(/Draft/);
  });

  it("says what an order comes from, or that nobody approved the need first (BIL-13)", async () => {
    const facts = { who: "Probe SARL", number: "PO-3" };
    const titled = (over: RecordFacts) => recordLine("purchase_order:x", { ...facts, ...over }).title;
    expect(titled({ request: "PR-7" })).toBe("Purchase order PO-3 · Probe SARL, PR-7");
    expect(titled({ no_request: "URGENT" })).toBe("Purchase order PO-3 · Probe SARL, no request: Urgent, it could not wait for a request");
    expect(titled({ no_request: "OTHER", no_request_note: "Bought at the counter" })).toBe("Purchase order PO-3 · Probe SARL, no request: Bought at the counter");
    // One made before orders said it.
    expect(titled({})).toBe("Purchase order PO-3 · Probe SARL");
    await inFrench();
    expect(titled({ no_request: "URGENT" }).replace(/[\u00a0\u202f]/g, " ")).toBe("Bon de commande PO-3 · Probe SARL, sans demande : Urgent, impossible d'attendre une demande");
  });

  it("tells a credit note and a proforma from an invoice", async () => {
    expect(said(invoice, { kind: "CREDIT_NOTE", who: "Probe SARL" })).toBe("Credit note · Probe SARL");
    await inFrench();
    expect(said(invoice, { kind: "CREDIT_NOTE", who: "Probe SARL" })).toBe("Avoir · Probe SARL");
    expect(said(invoice, { kind: "PROFORMA", who: "Probe SARL" })).toBe("Facture proforma · Probe SARL");
  });

  it("says the other money records in both languages", async () => {
    const rows: [string, RecordFacts, string, string][] = [
      ["supplier_invoice:x", { number: "F-88", who: "Port Autonome" }, "Supplier invoice F-88 · Port Autonome", "Facture fournisseur F-88 · Port Autonome"],
      ["treasury_transfer:x", { number: "TR-2", from: "Example Bank", to: "Caisse" }, "Treasury transfer TR-2 · Example Bank → Caisse", "Virement interne TR-2 · Example Bank → Caisse"],
      ["debt_engagement:x", { kind: "CUSTOMS_ADVANCE", number: "LN-2", who: "Example Bank" }, "Customs duty advance LN-2 · Example Bank", "Avance pour droits de douane LN-2 · Example Bank"],
      ["debt_engagement:x", { who: "Awa Ndiaye" }, "Debt engagement · Awa Ndiaye", "Emprunt ou prêt · Awa Ndiaye"],
      ["debt_change:x", { kind: "PENALTY", number: "LN-2", who: "Example Bank" }, "Penalty on a loan LN-2 · Example Bank", "Pénalité sur un prêt LN-2 · Example Bank"],
      ["debt_change:x", { kind: "RATE", number: "LN-2", who: "Example Bank" }, "New rate on a loan LN-2 · Example Bank", "Nouveau taux d'un prêt LN-2 · Example Bank"],
      ["reconciliation:x", { who: "Example Bank", on: "2026-11-01", until: "2026-11-30" }, "Bank reconciliation · Example Bank | 01 Nov 2026 to 30 Nov 2026", "Rapprochement bancaire · Example Bank | du 01 nov. 2026 au 30 nov. 2026"],
      ["cash_count:x", { who: "Caisse", on: "2026-12-05" }, "Cash count · Caisse | 05 Dec 2026", "Comptage de caisse · Caisse | 05 déc. 2026"],
      ["tax_declaration:x", { number: "TVA 2026-11", who: "Probe SARL" }, "Tax declaration TVA 2026-11 · Probe SARL", "Déclaration fiscale TVA 2026-11 · Probe SARL"],
      ["regie_advance:x", { who: "Awa Ndiaye" }, "Regie advance · Awa Ndiaye", "Avance à justifier · Awa Ndiaye"],
      ["cash_request:x", { number: "CR-7", who: "Awa Ndiaye" }, "Payment request CR-7 · Awa Ndiaye", "Demande de décaissement CR-7 · Awa Ndiaye"],
      ["purchase_order:x", { number: "PO-3", who: "Port Autonome" }, "Purchase order PO-3 · Port Autonome", "Bon de commande PO-3 · Port Autonome"],
      ["purchase_request:x", { number: "PR-3", who: "Operations" }, "Purchase request PR-3 · Operations", "Demande d'achat PR-3 · Operations"],
      ["dossier_reconciliation:x", { number: "OPS-9", who: "Probe SARL" }, "Dossier reconciliation OPS-9 · Probe SARL", "Rapprochement OPS-9 · Probe SARL"],
      ["payroll_run:x", { number: "2026-12", who: "Probe SARL" }, "Payroll run 2026-12 · Probe SARL", "Paie 2026-12 · Probe SARL"],
      ["salary_advance_request:x", { who: "Awa Ndiaye", on: "2026-12-05" }, "Salary advance request · Awa Ndiaye | 05 Dec 2026", "Demande d'avance sur salaire · Awa Ndiaye | 05 déc. 2026"],
    ];
    for (const [ref, facts, en] of rows) expect(said(ref, facts)).toBe(en);
    await inFrench();
    for (const [ref, facts, , fr] of rows) expect(said(ref, facts)).toBe(fr);
  });
});
