import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { recordKind, recordLabel, saysItsKind } from "./record-label";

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
