/**
 * The Account Opening Form B2B (15620): `/api/tenant/public/account-opening/*`.
 *
 * Two tokens, never confused. A company's general link (`/open-account/<t>`)
 * opens a blank form and creates an application; the applicant's own link
 * (`/open-account/status/<t>`, under `/a/` on the API) opens that one
 * application, to finish it, correct it or follow it.
 *
 * ── THE SHAPE OF EVERY WRITE IS THE SERVER'S ───────────────────────────────
 *
 * The server parses the answers with `@praxis/shared` clientApplication, which
 * this app does not depend on (D-1): a key it does not name is a 422. So the
 * answers below are typed to exactly that schema, and the rules that depend on
 * the country (which register, which tax number, which formats) come FROM the
 * server per country, so the two cannot disagree.
 */
import { buildUrl, publicApi, publicGet, PublicApiError, type FieldErrors } from "./api";
import { tStatic } from "./i18n";

export type AoLang = "en" | "fr" | "de";
export type AoText = Record<AoLang, string>;
export type PaymentMethod = "TRANSFER" | "SEPA_DEBIT" | "PREPAYMENT" | "OTHER";
/** REGISTER_EXTRACT, REPRESENTATIVE_ID, TAX_COMPLIANCE, POWER_OF_ATTORNEY, OTHER, or a company's own (`D_…`). */
export type DocumentKind = string;
export type ApplicationStatus = "AWAITING_SIGNATURE" | "SUBMITTED" | "RETURNED" | "APPROVED" | "REJECTED";

/*
 * What THIS company asks an applicant from THIS country (15750). The server
 * resolves it (each company edits its own form) and sends it ready to draw; a
 * name or a hint is there only where the company wrote one, otherwise the
 * site's own words stand.
 */
export type AoOwnText = Partial<AoText> | null;
export type AoField = { on: boolean; required: boolean; label: AoOwnText; hint: AoOwnText };
export type AoPaper = { key: DocumentKind; required: boolean; multiple: boolean; when: "OTHER_SIGNATORY" | null; label: AoOwnText; hint: AoOwnText };
export type AoStep = "company" | "contacts" | "payment" | "documents";
export type AoQuestion = {
  id: string;
  step: AoStep;
  type: "TEXT" | "LONG_TEXT" | "NUMBER" | "DATE" | "YES_NO" | "CHOICE";
  required: boolean;
  label: AoOwnText;
  hint: AoOwnText;
  options?: { id: string; label: AoOwnText }[];
};
export type AoForm = { country: string | null; fields: Record<string, AoField>; documents: AoPaper[]; questions: AoQuestion[]; payment_methods: PaymentMethod[] };

export type AoConfig = {
  company: { name: string; legal_name: string; country_code: string; default_language: AoLang };
  languages: AoLang[];
  payment_methods: PaymentMethod[];
  max_terms_days: number;
  payment_note: AoText;
  declaration: { eu: AoText; other: AoText };
  sepa: { creditor_id: string; mandate: AoText } | null;
  terms_doc_key: string | null;
  countries: { code: string; phone: string; eu: boolean }[];
  documents: { max_bytes: number; types: string[]; stamp_max_bytes: number };
  /** Before a country is chosen; the country's own comes with its rules. */
  form?: AoForm;
};

export type AoRule = {
  kind: string;
  label: AoText;
  regex: string | null;
  placeholder: string;
  required: boolean;
  digitsOnly?: boolean;
  authority?: { label: AoText; placeholder: string; required: boolean } | null;
};
export type CountryRules = {
  country: string;
  eu: boolean;
  register: AoRule;
  tax: AoRule;
  legal_forms: { key: string; abbreviation: string | null; name: string; common?: boolean }[];
  form: AoForm;
  /** Which version of the company's form this is, sent back with the answers. */
  form_version: number;
};

export type AoAddress = { line1: string; line2?: string; postal_code: string; city: string; country_code: string };
export type AoContact = { name: string; email: string; phone?: string };
export type AoAnswers = {
  language: AoLang;
  company: {
    legal_name: string;
    trade_name?: string;
    legal_form: string;
    legal_form_key?: string;
    country_code: string;
    registered_address: AoAddress;
    register: { number?: string; authority?: string };
    tax: { number?: string; authority?: string };
    website?: string;
    phone?: string;
    email?: string;
    legal_representative: { first_name: string; last_name: string; role: string };
  };
  billing: { same_as_registered: boolean; address?: AoAddress };
  delivery: { same_as_registered: boolean; address?: AoAddress };
  invoice_email: string;
  contacts: { accounting: AoContact; operations: AoContact };
  services: string[];
  notes?: string;
  payment: { method: PaymentMethod; method_other?: string; terms_days?: number; iban?: string; bic?: string; bank_name?: string };
  signatory: { full_name: string; role: string; email: string; phone?: string; is_legal_representative: boolean };
  place: string;
  /** The company's own questions, by id. */
  extra: Record<string, string | number | boolean | undefined>;
  consents: { accuracy: boolean; terms: boolean; privacy: boolean };
};
/** The answers as they are sent: only what the form asks, no blanks. */
export type AoBody = Record<string, unknown>;

export type AoDocument = { id: string; kind: DocumentKind; name: string | null; size: number | null };
export type AoView = {
  reference: string;
  status: ApplicationStatus;
  language: AoLang;
  /** The languages the page is offered in; one when the company writes in one. */
  languages?: AoLang[];
  revision: number;
  company_name: string;
  supplier_name: string;
  signatory_email: string;
  answers: AoAnswers | null;
  documents: AoDocument[];
  returned_reason: string | null;
  created_at: string;
  signed_at: string | null;
  submitted_at: string | null;
  returned_at: string | null;
  decided_at: string | null;
  can_edit: boolean;
  can_download: boolean;
  config: AoConfig | null;
};
export type OpenForm = { token: string; name: string; legal_name: string; country_code: string; languages?: AoLang[] };
export type SignCard = { preset_code: "STAMP" | "DRAWN"; label: string; blurb: string | null };
export type SignStart = { signer: { full_name: string; email_masked: string }; cards: SignCard[] };

const enc = encodeURIComponent;
const formBase = (t: string) => `/public/account-opening/${enc(t)}`;
const appBase = (t: string) => `/public/account-opening/a/${enc(t)}`;

export const listOpenForms = () => publicGet<OpenForm[]>("/public/account-opening/companies");
export const getFormConfig = (token: string) => publicGet<AoConfig>(formBase(token));
export const getCountryRules = async (where: { form?: string; follow?: string }, country: string) => {
  const rules = await publicGet<CountryRules>(`${where.follow ? appBase(where.follow) : formBase(where.form || "")}/countries/${enc(country)}`);
  // Without the form there is nothing to ask: the page offers to try again.
  if (!rules || !rules.form) throw new PublicApiError("BAD_RESPONSE", tStatic("errors.badResponse"), 200);
  return rules;
};

/** A link, not a fetch: the server streams the PDF with a Content-Disposition. */
export const blankFormUrl = (token: string, lang: AoLang) => `/api/tenant${formBase(token)}/blank.pdf?lang=${lang}`;
export const signedCopyUrl = (follow: string) => `/api/tenant${appBase(follow)}/pdf`;

export const createApplication = (token: string, answers: AoBody, startedAt: number, formVersion: number) =>
  publicApi<{ reference: string; follow_token: string; status: ApplicationStatus }>(`${formBase(token)}/applications`, {
    method: "POST",
    body: { answers, form_version: formVersion, website_url: "", form_started_at: startedAt },
    human: "account-opening",
  });

export const getApplication = (follow: string) => publicGet<AoView>(appBase(follow));
export const updateApplication = (follow: string, answers: AoBody, formVersion: number) =>
  publicApi<AoView>(appBase(follow), { method: "PUT", body: { answers, form_version: formVersion } });
export const removeDocument = (follow: string, id: string) =>
  publicApi<{ removed: boolean }>(`${appBase(follow)}/documents/${enc(id)}`, { method: "DELETE" });
export const startSigning = (follow: string) => publicApi<SignStart>(`${appBase(follow)}/sign/start`, { method: "POST", body: {} });
export const resendCode = (follow: string) => publicApi<unknown>(`${appBase(follow)}/sign/resend`, { method: "POST", body: {} });
export const completeSigning = (
  follow: string,
  body: { code: string; preset_code: "STAMP" | "DRAWN"; mark_image_b64?: string | null; stamp_image_b64?: string | null },
) => publicApi<{ signed: boolean; reference: string; status: ApplicationStatus }>(`${appBase(follow)}/sign/complete`, { method: "POST", body });

/**
 * One paper, with a real progress bar: an XHR, because `fetch` cannot report
 * how much of a 10 MB body has left (the same reason intake-upload.ts uses one).
 */
export function uploadDocument(
  follow: string,
  body: { kind: DocumentKind; filename: string; data_url: string },
  onProgress: (pct: number) => void,
): Promise<AoDocument> {
  return new Promise<AoDocument>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", buildUrl(`${appBase(follow)}/documents`));
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onerror = () => reject(new PublicApiError("NETWORK_ERROR", tStatic("errors.network"), 0));
    xhr.onload = () => {
      const requestId = xhr.getResponseHeader("X-Request-Id");
      let json: unknown = null;
      if (xhr.responseText) {
        try {
          json = JSON.parse(xhr.responseText);
        } catch {
          reject(new PublicApiError("BAD_RESPONSE", tStatic("errors.badResponse"), xhr.status, undefined, requestId));
          return;
        }
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const err =
          json && typeof json === "object" && "error" in json
            ? (json as { error?: { code?: string; message?: string; fields?: FieldErrors } }).error
            : undefined;
        reject(new PublicApiError(err?.code || "ERROR", err?.message || xhr.statusText || "Request failed", xhr.status, err?.fields, requestId));
        return;
      }
      onProgress(100);
      resolve(json && typeof json === "object" && "data" in json ? (json as { data: AoDocument }).data : (json as AoDocument));
    };
    xhr.send(JSON.stringify(body));
  });
}

/* ── Checks the form runs as the applicant types (the server runs them again) ── */

/** ISO 13616 mod-97, the same arithmetic as the server's. */
export function ibanValid(value: string): boolean {
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** "DE89370400440532013000" → "DE89 3704 0044 0532 0130 00". */
export const groupIban = (value: string) =>
  value.replace(/\s+/g, "").toUpperCase().replace(/(.{4})/g, "$1 ").trim();

/** A number as the server files it, for checking against the country's pattern. */
export function normalizeNumber(value: string, digitsOnly = false): string {
  const s = value.trim().toUpperCase();
  return digitsOnly ? s.replace(/[\s./-]/g, "") : s.replace(/\s+/g, " ").replace(/\./g, "");
}

/** Does a number fit its rule? Blank is the "required" check's business, not this one's. */
export function fitsRule(rule: AoRule | null | undefined, value: string): boolean {
  if (!rule || !rule.regex || !value.trim()) return true;
  try {
    return new RegExp(rule.regex).test(normalizeNumber(value, rule.digitsOnly));
  } catch {
    return true;
  }
}
