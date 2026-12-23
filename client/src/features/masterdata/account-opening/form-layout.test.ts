/**
 * What the Account Opening Form's editor saves: only what the company changed.
 * An untouched form is `{}`, whatever was opened, typed and put back, and what
 * comes out is always something the shared schema accepts.
 */
import { describe, it, expect } from "vitest";
import { clientApplication, type AccountOpeningLayout } from "@shared";
import type { DocumentType } from "@/lib/client-applications-api";
import { asType, documentFrom, draftOf, layoutOf, lineOf, moved, nameOf, newQuestion, notOnForm, standard } from "./form-layout";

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

  it("puts the ACF on the form in one press, for Cameroon and in three languages", () => {
    const d = draftOf({});
    expect(notOnForm(d, [type({}), type({ document_type_id: "other", code: "BUSINESS_LICENSE" })]).map((t) => t.code)).toEqual(["FISCAL_COMPLIANCE"]);
    const acf = documentFrom(type({}), "en");
    d.documents = [...d.documents, acf];
    expect(notOnForm(d, [type({})])).toEqual([]);
    const out = layoutOf(d);
    expect(ok(out)).toBe(true);
    const asked = (country: string) => clientApplication.resolveForm(out, country).documents.map((x) => x.key);
    expect(asked("CM")).toContain(acf.key);
    expect(asked("DE")).not.toContain(acf.key);
    expect(acf.label?.fr).toBeTruthy();
    expect(acf.label?.de).toBeTruthy();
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
