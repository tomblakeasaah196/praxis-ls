import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import { flagDetail } from "./compliance-words";

const plain = (text: string | null) => (text ?? "").replace(/[\u00a0\u202f]/g, " ");
const charge = { label_en: "Per-Km Haulage", label_fr: "Transport routier au kilomètre" };
const receipt = "Per-Km Haulage (45,000\u00a0XAF) always requires a receipt, and none is attached yet. Expected source: third-party vendor.";

describe("the sentence under a compliance flag", () => {
  afterEach(() => setLang("en"));

  it("is the server's own in English", () => {
    setLang("en");
    expect(flagDetail({ detail: receipt, charge })).toBe(receipt);
    expect(flagDetail({ detail: null })).toBeNull();
  });

  it("is said in French, with the charge's French name", () => {
    setLang("fr");
    expect(plain(flagDetail({ detail: receipt, charge }))).toBe(
      "Transport routier au kilomètre (45 000 XAF) exige toujours un reçu, et aucun n'est encore joint. Source attendue : prestataire.",
    );
    expect(plain(flagDetail({ detail: "Printer paper (20,000\u00a0XAF) needs a receipt, and none is attached yet." }))).toBe("Printer paper (20 000 XAF) demande un reçu, et aucun n'est encore joint.");
    expect(plain(flagDetail({ detail: "A cost of 238,500\u00a0XAF has no supporting document." }))).toBe("Un coût de 238 500 XAF n'a pas de pièce justificative.");
    expect(plain(flagDetail({ detail: "Cash advance RGA-2026-0004 of 500,000\u00a0XAF is past its deadline and not accounted for." }))).toContain("RGA-2026-0004");
  });
});
