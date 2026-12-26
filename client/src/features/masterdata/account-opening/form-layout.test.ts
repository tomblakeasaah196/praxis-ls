/**
 * What the Account Opening Form's editor saves: only what the company changed.
 * An untouched form is `{}`, whatever was opened, typed and put back, and what
 * comes out is always something the shared schema accepts.
 */
import { describe, it, expect } from "vitest";
import { clientApplication, type AccountOpeningLayout } from "@shared";
import type { DocumentType } from "@/lib/client-applications-api";
import { asType, documentFrom, draftOf, layoutOf, lineOf, moved, nameOf, newQuestion, notOnForm, standard, withoutPaper } from "./form-layout";

const type = (over: Partial<DocumentType>): DocumentType => ({
  document_type_id: "5f1c2b9e-7f43-4a53-9a51-0d9a3f1c2b9e", code: "FISCAL_COMPLIANCE", name: "Tax Compliance Certificate (ACF)",
  is_required: true, required_for_activation: true, applies_to_countries: null, exempt_outside_country: "CM", ...over,
});
const ok = (layout: AccountOpeningLayout) => clientApplication.formLayout.safeParse(layout).success;

describe("an Account Opening Form, as edited", () => {
  it("is the standard form until something differs from it", () => {
    expect(layoutOf(draftOf({}))).toEqual({});
    const d = draftOf({});
    const website = standard.FIELDS.find((f) => f.key === "company.website")!;
    d.fields["company.website"] = { off: false, required: false, label: { en: website.label.en, fr: "  " }, hint: { en: "" }, countries: [], names: [] };
    d.payment_methods = [...clientApplication.PAYMENT_METHODS];
    expect(layoutOf(d)).toEqual({});
  });

  it("keeps a line taken off, renamed, required and limited to a country", () => {
    const d = draftOf({});
    d.fields["payment.iban"] = { off: true };
    d.fields["company.website"] = { required: true, label: { en: "Web Page" }, countries: ["EU"], names: [{ countries: ["DE"], label: { de: "Webseite" } }] };
    const out = layoutOf(d);
    expect(out).toEqual({
      fields: {
        "company.website": { required: true, label: { en: "Web Page" }, countries: ["EU"], names: [{ countries: ["DE"], label: { de: "Webseite" } }] },
        "payment.iban": { off: true },
      },
    });
    expect(ok(out)).toBe(true);
    expect(layoutOf(draftOf(out))).toEqual(out);
  });

  const card = type({ document_type_id: "0d9a3f1c-7f43-4a53-9a51-5f1c2b9e2b9e", code: "TAXPAYER_CARD", name: "Taxpayer Card (NIU)" });
  const asked = (layout: AccountOpeningLayout, country: string) => clientApplication.resolveForm(layout, country).documents.map((x) => x.key);

  it("puts a paper of the document list on the form in one press, for its country and in three languages", () => {
    const d = draftOf({});
    expect(notOnForm(d, [card, type({ document_type_id: "other", code: "BUSINESS_LICENSE", name: "Business Licence / RCCM" })]).map((t) => t.code)).toEqual(["TAXPAYER_CARD"]);
    const paper = documentFrom(card, "en");
    d.documents = [...d.documents, paper];
    expect(notOnForm(d, [card])).toEqual([]);
    const out = layoutOf(d);
    expect(ok(out)).toBe(true);
    expect(asked(out, "CM")).toContain(paper.key);
    expect(asked(out, "DE")).not.toContain(paper.key);
    expect(paper.label?.fr).toBeTruthy();
    expect(paper.label?.de).toBeTruthy();
  });

  it("has the tax compliance certificate on it, for Cameroon, whatever the document list calls it", () => {
    const d = draftOf({});
    expect(d.documents.find((x) => x.key === "TAX_COMPLIANCE")).toEqual({ key: "TAX_COMPLIANCE", countries: ["CM"] });
    expect(notOnForm(d, [type({}), type({ document_type_id: "own", code: "OUR_ACF", name: "Attestation de conformité fiscale" })])).toEqual([]);
    // Asked of everybody, or of more countries: that is said, and holds.
    const all = layoutOf({ ...d, documents: d.documents.map((x) => (x.key === "TAX_COMPLIANCE" ? { ...x, countries: [] } : x)) });
    expect(ok(all)).toBe(true);
    expect(asked(all, "FR")).toContain("TAX_COMPLIANCE");
    expect(draftOf(all).documents.find((x) => x.key === "TAX_COMPLIANCE")?.countries).toEqual([]);
    expect(layoutOf(draftOf(all))).toEqual(all);
  });

  it("is asked once where the company had already added it, and again when that one is removed", () => {
    const own = { key: "D_OWN123", label: { fr: "Attestation de Conformité Fiscale" }, countries: ["CM"] };
    const d = draftOf({ documents: [{ key: "REGISTER_EXTRACT" }, own, { key: "OTHER" }] });
    expect(d.documents.map((x) => x.key)).toEqual(["REGISTER_EXTRACT", "D_OWN123", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "OTHER"]);
    expect(notOnForm(d, [type({})])).toEqual([]);
    const without = withoutPaper(d, "D_OWN123");
    expect(without.documents.map((x) => x.key)).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "TAX_COMPLIANCE", "POWER_OF_ATTORNEY", "OTHER"]);
    expect(layoutOf(without)).toEqual({});
  });

  it("names a paper Praxis does not know as the document list does", () => {
    expect(documentFrom(type({ code: "HOUSE_RULES", name: "House Rules", exempt_outside_country: null, applies_to_countries: ["FR"] }), "fr")).toMatchObject({ label: { fr: "House Rules" }, countries: ["FR"] });
  });

  it("starts a list of choices with two, and says which line is wrong", () => {
    const q = asType(newQuestion("company"), "CHOICE");
    expect(q.options).toHaveLength(2);
    const d = draftOf({});
    d.questions = [q];
    const layout = layoutOf(d);
    const res = clientApplication.formLayout.safeParse(layout);
    expect(res.success).toBe(false);
    expect(lineOf(res.error!.issues[0].path, layout)).toBe(q.id);
  });

  it("falls back to the standard name language by language", () => {
    const std = standard.FIELDS.find((f) => f.key === "company.phone")!.label;
    expect(nameOf({ label: { fr: "Standard" } }, std, "fr")).toBe("Standard");
    expect(nameOf({ label: { fr: "Standard" } }, std, "en")).toBe(std.en);
  });

  it("moves a line, and never past an end", () => {
    expect(moved(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b"], 1, 2)).toEqual(["a", "b"]);
  });
});
