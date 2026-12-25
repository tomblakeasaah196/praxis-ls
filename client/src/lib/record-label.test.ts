import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { recordKind, recordLabel, saysItsKind, sourceDocument } from "./record-label";

const inFrench = () => i18n.changeLanguage("fr");
afterEach(() => i18n.changeLanguage("en"));

describe("a record waiting for approval", () => {
  it("is its number once it has one", () => {
    expect(recordLabel("SLAS-CST-2026-0004")).toBe("SLAS-CST-2026-0004");
    expect(saysItsKind("SLAS-CST-2026-0004")).toBe(false);
  });

  it("is what it is for before that, in the reader's language", async () => {
    const label = "Draft transit order for Probe SARL, SLAS-OPS-2026-0001";
    expect(recordLabel(label)).toBe(label);
    expect(saysItsKind(label)).toBe(true);
    await inFrench();
    expect(recordLabel(label)).toBe("Ordre de transit en brouillon pour Probe SARL, SLAS-OPS-2026-0001");
    expect(recordLabel("Draft delivery note")).toBe("Bon de livraison en brouillon");
    // The one word for each, wherever a French reader meets them.
    expect(recordLabel("Draft costing for Probe SARL")).toBe("Chiffrage en brouillon pour Probe SARL");
    expect(recordLabel("Draft quotation for Probe SARL")).toBe("Devis en brouillon pour Probe SARL");
    expect(recordLabel("Draft invoice for Probe SARL, SLAS-OPS-2026-0001")).toBe("Facture en brouillon pour Probe SARL, SLAS-OPS-2026-0001");
    expect(recordLabel("Draft credit note for Probe SARL")).toBe("Avoir en brouillon pour Probe SARL");
    expect(recordLabel("Draft supplier invoice from Garage SARL, B-12")).toBe("Facture fournisseur en brouillon de Garage SARL, B-12");
    expect(recordLabel("Draft supplier invoice")).toBe("Facture fournisseur en brouillon");
  });

  it("says what it is once, whatever its name starts with", async () => {
    const label = "Budget reconciliation of SLAS-OPS-2026-0001, Probe SARL";
    expect(recordLabel(label)).toBe(label);
    expect(saysItsKind(label)).toBe(true);
    await inFrench();
    expect(recordLabel(label)).toBe("Rapprochement budgétaire de SLAS-OPS-2026-0001, Probe SARL");
  });

  it("names its kind in full, never the first word of it", async () => {
    expect(recordKind("transit_order:7a")).toBe("Transit order");
    expect(recordKind("costing:7a")).toBe("Costing");
    await inFrench();
    expect(recordKind("delivery_note:7a")).toBe("Bon de livraison");
    expect(recordKind("costing:7a")).toBe("Chiffrage");
    expect(recordKind(null)).toBe("");
  });
});

describe("the document behind a ledger entry", () => {
  it("is its kind and its number, and never an id", async () => {
    expect(sourceDocument("treasury_transfer:TR-0002")).toBe("Treasury transfer TR-0002");
    expect(sourceDocument("cash_request:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11")).toBe("Cash request");
    await inFrench();
    expect(sourceDocument("treasury_transfer:TR-0002")).toBe("Virement de trésorerie TR-0002");
    expect(sourceDocument("cash_request:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11")).toBe("Demande de fonds");
    expect(sourceDocument("dossier_reconciliation:0752aa10-1c1f-4a3e-9d6b-2f0f6f0e9a11:settle")).toBe("Rapprochement");
  });

  it("is a number as it was typed when it came without its kind", () => {
    expect(sourceDocument("SLAS-INV-2026-0004")).toBe("SLAS-INV-2026-0004");
    expect(sourceDocument(null)).toBe("");
  });
});
