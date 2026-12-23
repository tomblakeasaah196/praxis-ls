import {
  fitsRule,
  ibanValid,
  type AoAddress,
  type AoAnswers,
  type AoBody,
  type AoConfig,
  type AoContact,
  type AoForm,
  type AoLang,
  type AoOwnText,
  type AoPaper,
  type AoQuestion,
  type AoStep,
  type CountryRules,
} from "@/lib/account-opening-api";
import type { Words } from "./use-words";

/**
 * What the form asks, and what is still wrong with the answers.
 *
 * Each company edits its form (15750) and the server resolves it for the
 * applicant's country; the wizard draws that and nothing else. Everything here
 * is a plain function of the resolved form and the answers, so the steps, the
 * review page and the send all read the same thing. The server checks it all
 * again; these checks are here so the applicant learns about a mistyped IBAN on
 * the field, not after pressing Send.
 */

export type StepKey = AoStep | "review";
export const STEP_KEYS: readonly StepKey[] = ["company", "contacts", "payment", "documents", "review"];

/** The fields of the two steps a company may empty altogether. */
const STEP_FIELDS = {
  contacts: ["billing", "invoice_email", "delivery", "contacts.accounting", "contacts.operations", "services", "notes"],
  payment: ["payment.method", "payment.terms_days", "payment.iban", "payment.bic", "payment.bank_name"],
} as const;

export const isOn = (form: AoForm | null | undefined, key: string) => form?.fields?.[key]?.on !== false;
const isRequired = (form: AoForm | null | undefined, key: string) => Boolean(isOn(form, key) && form?.fields?.[key]?.required);

export const questionsOf = (form: AoForm | null | undefined, step: AoStep): AoQuestion[] => (form?.questions || []).filter((q) => q.step === step);

/** The steps this applicant goes through: one with nothing left on it is not shown. */
export function stepsOf(form: AoForm | null | undefined): StepKey[] {
  return STEP_KEYS.filter((k) => (k !== "contacts" && k !== "payment") || STEP_FIELDS[k].some((f) => isOn(form, f)) || questionsOf(form, k).length > 0);
}

/** The papers asked for: a power of attorney only when somebody else signs. */
export const papersOf = (form: AoForm | null | undefined, a: AoAnswers): AoPaper[] =>
  (form?.documents || []).filter((d) => d.when !== "OTHER_SIGNATORY" || !a.signatory.is_legal_representative);

/** A company's own words, in the applicant's language or the first one it wrote. */
export const say = (v: AoOwnText | undefined, lang: AoLang): string => (v ? v[lang] || v.en || v.fr || v.de || "" : "");

export type Ask = {
  on: (key: string) => boolean;
  required: (key: string) => boolean;
  /** The company's own name for a field in this language, else the site's word. */
  label: (key: string, word: string) => string;
  /** The company's own help line, else `fallback`, else "optional" where asked to say so. */
  hint: (key: string, fallback?: string | null) => string | null;
};
export function askOf(form: AoForm | null, lang: AoLang): Ask {
  return {
    on: (key) => isOn(form, key),
    required: (key) => isRequired(form, key),
    label: (key, word) => form?.fields?.[key]?.label?.[lang] || word,
    hint: (key, fallback = null) => say(form?.fields?.[key]?.hint, lang) || fallback,
  };
}

/** A paper's name and help line. Its own when the company wrote one, else the site's. */
export function paperWords(d: AoPaper, lang: AoLang, w: Words) {
  const own = d.key.startsWith("D_");
  return {
    name: own ? say(d.label, lang) : d.label?.[lang] || w(`docs.${d.key}`),
    hint: own ? say(d.hint, lang) : d.hint?.[lang] || w(`docs.${d.key}_hint`),
  };
}

/* ── Blank answers ───────────────────────────────────────────────────────── */

export const emptyAddress = (country = ""): AoAddress => ({ line1: "", line2: "", postal_code: "", city: "", country_code: country });

export function blankAnswers(lang: AoLang): AoAnswers {
  return {
    language: lang,
    company: {
      legal_name: "", trade_name: "", legal_form: "", legal_form_key: "", country_code: "",
      registered_address: emptyAddress(), register: { number: "", authority: "" }, tax: { number: "" },
      website: "", phone: "", email: "", legal_representative: { first_name: "", last_name: "", role: "" },
    },
    billing: { same_as_registered: true },
    delivery: { same_as_registered: true },
    invoice_email: "",
    contacts: { accounting: { name: "", email: "", phone: "" }, operations: { name: "", email: "", phone: "" } },
    services: [],
    notes: "",
    payment: { method: "TRANSFER", method_other: "", iban: "", bic: "", bank_name: "" },
    signatory: { full_name: "", role: "", email: "", phone: "", is_legal_representative: true },
    place: "",
    extra: {},
    consents: { accuracy: false, terms: false, privacy: false },
  };
}

/** Saved answers over blank ones: what the form did not ask then is simply not there. */
export function withBlanks(saved: AoAnswers | null | undefined, lang: AoLang): AoAnswers {
  const b = blankAnswers(lang);
  if (!saved) return b;
  const c = saved.company;
  return {
    ...b,
    ...saved,
    company: {
      ...b.company,
      ...c,
      registered_address: { ...b.company.registered_address, ...c?.registered_address },
      register: { ...b.company.register, ...c?.register },
      tax: { ...b.company.tax, ...c?.tax },
      legal_representative: { ...b.company.legal_representative, ...c?.legal_representative },
    },
    billing: saved.billing || b.billing,
    delivery: saved.delivery || b.delivery,
    contacts: {
      accounting: { ...b.contacts.accounting, ...saved.contacts?.accounting },
      operations: { ...b.contacts.operations, ...saved.contacts?.operations },
    },
    services: saved.services || [],
    payment: { ...b.payment, ...saved.payment },
    signatory: { ...b.signatory, ...saved.signatory },
    extra: saved.extra || {},
    consents: { ...b.consents, ...saved.consents },
  };
}

/* ── Reading an answer ───────────────────────────────────────────────────── */

export const trimmed = (v?: string) => (v || "").trim();

/**
 * A phone somebody typed. The field starts with the country's calling code
 * ("+237 "), and that alone is still a blank: it used to be refused as a bad
 * number on a field nobody has to fill.
 */
export const typedPhone = (v?: string) => ((v || "").replace(/\D/g, "").length > 4 ? trimmed(v) : "");

const typedContact = (c: AoContact) => Boolean(trimmed(c.name) || trimmed(c.email) || typedPhone(c.phone));
export const typedRep = (a: AoAnswers) => {
  const r = a.company.legal_representative;
  return Boolean(trimmed(r.first_name) || trimmed(r.last_name) || trimmed(r.role));
};
/** The signatory's name follows the representative's only where one was asked for and given. */
export const signsAsNamed = (form: AoForm | null, a: AoAnswers) => a.signatory.is_legal_representative && isOn(form, "company.legal_representative") && typedRep(a);

const numberOf = (v: unknown) => Number(String(v).replace(/\s+/g, "").replace(",", "."));

/** An answer to one of the company's own questions, as a person reads it. */
export function shownAnswer(q: AoQuestion, v: unknown, lang: AoLang, w: Words): string {
  if (v === undefined || v === null || v === "") return "";
  if (q.type === "YES_NO") return v ? w("yes") : w("no");
  if (q.type === "CHOICE") return say(q.options?.find((o) => o.id === v)?.label, lang);
  if (q.type === "DATE") return String(v).split("-").reverse().join("/");
  return String(v);
}

/* ── What is sent ────────────────────────────────────────────────────────── */

/** Only what the form asks, and none of the empty strings the server would read as answers. */
export function cleanAnswers(a: AoAnswers, form: AoForm): AoBody {
  const on = (key: string) => isOn(form, key);
  const opt = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "")));
  const without = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  const address = (x?: AoAddress) =>
    x ? without(opt(x), [...(on("address.line2") ? [] : ["line2"]), ...(on("address.postal_code") ? [] : ["postal_code"])]) : undefined;
  const place = (x: AoAnswers["billing"]) => (x.same_as_registered ? { same_as_registered: true } : { same_as_registered: false, address: address(x.address) });
  const contact = (key: string, c: AoContact) => (on(key) && typedContact(c) ? opt({ ...c, phone: typedPhone(c.phone) }) : undefined);
  const c = a.company;
  const days = a.payment.terms_days;
  const extra = Object.fromEntries((form.questions || []).map((q) => [q.id, a.extra[q.id]] as const).filter(([, v]) => v !== undefined && v !== ""));
  return opt({
    language: a.language,
    company: {
      ...without(opt({ ...c, phone: typedPhone(c.phone) }), [
        ...["trade_name", "website", "phone", "email"].filter((k) => !on(`company.${k}`)),
        ...(on("company.legal_form") ? [] : ["legal_form", "legal_form_key"]),
        "legal_representative",
      ]),
      registered_address: address(c.registered_address),
      register: on("company.register.number") ? without(opt(c.register), on("company.register.authority") ? [] : ["authority"]) : {},
      tax: on("company.tax.number") ? opt(c.tax) : {},
      ...(on("company.legal_representative") && typedRep(a) ? { legal_representative: c.legal_representative } : {}),
    },
    billing: on("billing") ? place(a.billing) : undefined,
    delivery: on("delivery") ? place(a.delivery) : undefined,
    invoice_email: on("invoice_email") ? a.invoice_email : undefined,
    contacts: opt({ accounting: contact("contacts.accounting", a.contacts.accounting), operations: contact("contacts.operations", a.contacts.operations) }),
    services: on("services") ? a.services : [],
    notes: on("notes") ? a.notes : undefined,
    payment: opt({
      method: on("payment.method") ? a.payment.method : undefined,
      method_other: on("payment.method") && a.payment.method === "OTHER" ? a.payment.method_other : undefined,
      terms_days: on("payment.terms_days") && !Number.isNaN(days) ? days : undefined,
      iban: on("payment.iban") ? a.payment.iban?.replace(/\s+/g, "") : undefined,
      bic: on("payment.bic") ? a.payment.bic : undefined,
      bank_name: on("payment.bank_name") ? a.payment.bank_name : undefined,
    }),
    signatory: without(opt({ ...a.signatory, phone: typedPhone(a.signatory.phone) }), on("signatory.phone") ? [] : ["phone"]),
    place: on("place") ? a.place : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
    consents: a.consents,
  });
}

/* ── What is still wrong ─────────────────────────────────────────────────── */

export type Errors = Record<string, string>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?\d{7,15}$/;
const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

export function problemsOn(
  step: StepKey,
  { a, form, rules, config, w, has }: { a: AoAnswers; form: AoForm | null; rules: CountryRules | null; config: AoConfig; w: Words; has: (paper: string) => boolean },
): Errors {
  const e: Errors = {};
  const need = (key: string) => isRequired(form, key);
  const on = (key: string) => isOn(form, key);
  const req = (path: string, v?: string) => {
    if (!trimmed(v)) e[path] = w("required");
  };
  const mail = (path: string, v: string | undefined, required: boolean) => {
    if (!trimmed(v)) {
      if (required) e[path] = w("required");
    } else if (!EMAIL_RE.test(trimmed(v))) e[path] = w("badEmail");
  };
  const phone = (path: string, v: string | undefined, required = false) => {
    if (!typedPhone(v)) {
      if (required) e[path] = w("required");
    } else if (!PHONE_RE.test(trimmed(v).replace(/[\s().-]/g, ""))) e[path] = w("badPhone");
  };
  const address = (path: string, x?: AoAddress) => {
    req(`${path}.line1`, x?.line1);
    if (need("address.line2")) req(`${path}.line2`, x?.line2);
    if (need("address.postal_code")) req(`${path}.postal_code`, x?.postal_code);
    req(`${path}.city`, x?.city);
    req(`${path}.country_code`, x?.country_code);
  };

  if (step === "company") {
    const c = a.company;
    req("company.country_code", c.country_code);
    // The rest of the page appears with the country.
    if (!c.country_code) return e;
    req("company.legal_name", c.legal_name);
    if (need("company.trade_name")) req("company.trade_name", c.trade_name);
    if (need("company.legal_form")) req("company.legal_form", c.legal_form);
    address("company.registered_address", { ...c.registered_address, country_code: c.country_code });
    if (rules) {
      const number = (key: string, rule: CountryRules["register"], v?: string) => {
        if (!on(key)) return;
        if (need(key) && !trimmed(v)) e[key] = w("required");
        else if (!fitsRule(rule, v || "")) e[key] = w("badFormat", { example: rule.placeholder });
      };
      number("company.register.number", rules.register, c.register.number);
      number("company.tax.number", rules.tax, c.tax.number);
      if (need("company.register.authority")) req("company.register.authority", c.register.authority);
    }
    if (need("company.website")) req("company.website", c.website);
    if (on("company.phone")) phone("company.phone", c.phone, need("company.phone"));
    if (on("company.email")) mail("company.email", c.email, need("company.email"));
    if (need("company.legal_representative") || (on("company.legal_representative") && typedRep(a))) {
      for (const k of ["first_name", "last_name", "role"] as const) req(`company.legal_representative.${k}`, c.legal_representative[k]);
    }
  }
  if (step === "contacts") {
    for (const k of ["billing", "delivery"] as const) if (on(k) && !a[k].same_as_registered) address(`${k}.address`, a[k].address);
    if (on("invoice_email")) mail("invoice_email", a.invoice_email, need("invoice_email"));
    for (const who of ["accounting", "operations"] as const) {
      const key = `contacts.${who}`;
      if (!on(key) || !(need(key) || typedContact(a.contacts[who]))) continue;
      req(`${key}.name`, a.contacts[who].name);
      mail(`${key}.email`, a.contacts[who].email, true);
      phone(`${key}.phone`, a.contacts[who].phone);
    }
    if (need("services") && !a.services.length) e.services = w("required");
    if (need("notes")) req("notes", a.notes);
  }
  if (step === "payment") {
    const pay = a.payment;
    const debit = on("payment.method") && pay.method === "SEPA_DEBIT";
    if (on("payment.method") && pay.method === "OTHER") req("payment.method_other", pay.method_other);
    if (on("payment.iban")) {
      if (!trimmed(pay.iban)) {
        if (need("payment.iban") || debit) e["payment.iban"] = w("required");
      } else if (!ibanValid(pay.iban || "")) e["payment.iban"] = w("payment.ibanBad");
    }
    if (on("payment.bic")) {
      if (need("payment.bic")) req("payment.bic", pay.bic);
      if (trimmed(pay.bic) && !BIC_RE.test((pay.bic || "").replace(/\s+/g, "").toUpperCase())) e["payment.bic"] = w("badFormat", { example: "DEUTDEFFXXX" });
    }
    if (need("payment.bank_name")) req("payment.bank_name", pay.bank_name);
    if (on("payment.terms_days")) {
      if (pay.terms_days === undefined || pay.terms_days === null) {
        if (need("payment.terms_days")) e["payment.terms_days"] = w("required");
      } else if (!(pay.terms_days >= 0 && pay.terms_days <= config.max_terms_days)) {
        e["payment.terms_days"] = w("badFormat", { example: `0 - ${config.max_terms_days}` });
      }
    }
  }
  if (step === "documents") {
    const s = a.signatory;
    req("signatory.full_name", s.full_name);
    req("signatory.role", s.role);
    mail("signatory.email", s.email, true);
    if (on("signatory.phone")) phone("signatory.phone", s.phone, need("signatory.phone"));
    if (need("place")) req("place", a.place);
    for (const d of papersOf(form, a)) if (d.required && !has(d.key)) e[`docs.${d.key}`] = w("required");
  }
  if (step === "review") {
    for (const k of ["accuracy", "terms", "privacy"] as const) if (!a.consents[k]) e[`consents.${k}`] = w("required");
  } else {
    for (const q of questionsOf(form, step)) {
      const v = a.extra[q.id];
      if (v === undefined || (typeof v === "string" && !v.trim())) {
        if (q.required) e[`extra.${q.id}`] = w("required");
      } else if (q.type === "NUMBER" && !Number.isFinite(numberOf(v))) e[`extra.${q.id}`] = w("badNumber");
      else if (q.type === "CHOICE" && !q.options?.some((o) => o.id === v)) e[`extra.${q.id}`] = w("choose");
    }
  }
  return e;
}

/** Which step a mark the server sent back belongs to. */
export function stepOfPath(path: string, form: AoForm | null): StepKey {
  const [head, id] = path.split(".");
  if (head === "company" || head === "payment") return head;
  if (head === "extra") return (form?.questions || []).find((q) => q.id === id)?.step || "review";
  if (["billing", "delivery", "invoice_email", "contacts", "services", "notes"].includes(head)) return "contacts";
  return head === "signatory" || head === "place" || head === "docs" ? "documents" : "review";
}
