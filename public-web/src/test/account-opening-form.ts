import type { AoField, AoForm, AoPaper, CountryRules } from "@/lib/account-opening-api";

/**
 * The standard Account Opening Form as the server resolves it for a Cameroonian
 * applicant (packages/shared/rules/account-opening-form.js), for the tests of
 * the page that draws it. `change` edits it the way a company does.
 */
const REQUIRED = [
  "company.country_code", "company.legal_name", "company.legal_form", "company.registered_address", "address.postal_code",
  "company.register.number", "company.tax.number", "company.legal_representative", "billing", "invoice_email", "delivery",
  "contacts.accounting", "contacts.operations", "payment.method", "signatory.full_name", "signatory.role", "signatory.email", "place",
];
const OPTIONAL = [
  "company.trade_name", "address.line2", "company.website", "company.phone", "company.email", "services", "notes",
  "payment.terms_days", "payment.iban", "payment.bic", "payment.bank_name", "signatory.phone", "stamp",
];
const field = (required: boolean): AoField => ({ on: true, required, label: null, hint: null });
const paper = (key: string, over: Partial<AoPaper> = {}): AoPaper => ({ key, required: true, multiple: false, when: null, label: null, hint: null, ...over });

export function standardForm(change: (form: AoForm) => void = () => {}): AoForm {
  const form: AoForm = {
    country: "CM",
    fields: {
      ...Object.fromEntries(REQUIRED.map((k) => [k, field(true)])),
      ...Object.fromEntries(OPTIONAL.map((k) => [k, field(false)])),
      "company.register.authority": { on: false, required: false, label: null, hint: null },
    },
    documents: [
      paper("REGISTER_EXTRACT", { label: { en: "RCCM Extract", fr: "Extrait RCCM", de: "RCCM-Auszug" } }),
      paper("REPRESENTATIVE_ID"),
      paper("TAX_COMPLIANCE"),
      paper("POWER_OF_ATTORNEY", { when: "OTHER_SIGNATORY" }),
      paper("OTHER", { required: false, multiple: true }),
    ],
    questions: [],
    payment_methods: ["TRANSFER"],
  };
  change(form);
  return form;
}

export function countryRules(form: AoForm = standardForm(), version = 1): CountryRules {
  return {
    country: "CM",
    eu: false,
    register: { kind: "RCCM", label: { en: "RCCM (trade register)", fr: "RCCM (registre du commerce)", de: "RCCM (Handelsregister)" }, regex: null, placeholder: "RC/DLA/2020/B/1234", required: true, authority: null },
    tax: { kind: "NIU", label: { en: "NIU (taxpayer number)", fr: "NIU", de: "NIU" }, regex: null, placeholder: "", required: true },
    legal_forms: [],
    form,
    form_version: version,
  };
}
