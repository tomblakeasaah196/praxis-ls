import * as React from "react";
import "./account-opening.css";
import { cn } from "@/lib/cn";
import { p } from "@/lib/base-path";
import { dateFmt } from "@/lib/format";
import { PublicApiError, messageFor } from "@/lib/api";
import { useWizardDraft } from "@/lib/use-wizard-draft";
import { useUpload, type Upload } from "@/lib/use-upload";
import { usePublishedServices } from "@/lib/use-services";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SelectCard } from "@/components/ui/select-card";
import { Stepper } from "@/components/ui/stepper";
import { FilePicker } from "@/components/ui/file-input";
import { UploadList } from "@/components/ui/upload-list";
import { CheckIcon, DocumentIcon, ShieldIcon, AlertIcon } from "@/components/ui/icons";
import { HumanCheck, type HumanState } from "@/components/site/human-check";
import { isHumanCheckCode, whenHumanReady } from "@/lib/human-check";
import { CodeInput } from "@/features/portal/ui/code-input";
import { SignaturePad } from "@/features/portal/ui/signature-pad";
import {
  completeSigning,
  createApplication,
  fitsRule,
  getCountryRules,
  groupIban,
  ibanValid,
  removeDocument,
  resendCode,
  startSigning,
  updateApplication,
  uploadDocument,
  type AoAddress,
  type AoAnswers,
  type AoConfig,
  type AoDocument,
  type AoLang,
  type CountryRules,
  type DocumentKind,
  type PaymentMethod,
  type SignCard,
  type SignStart,
} from "@/lib/account-opening-api";
import { countryName, type Words } from "./use-words";

/**
 * The Account Opening Form, as five short steps (owner, 18/12/2026: "steps
 * with progress and a review page"). Every field of Smart LS UG's paper form
 * is here, in the order a company has the answers to hand:
 *
 *   1. Company          country first, then the identity and registrations it calls for
 *   2. Contacts         billing and delivery addresses, the invoice inbox, two contacts
 *   3. Payment          the method, the payment term as a REQUEST, the bank details
 *   4. Signatory        who signs, the place, and the papers section 4 asked for
 *   5. Review and sign  every answer once more, the declaration, the code and the mark
 *
 * ── WHEN THE APPLICATION EXISTS ───────────────────────────────────────────
 *
 * A NEW application exists only once the applicant presses "Send me the
 * signing code": the answers are saved, the papers they picked are sent with a
 * progress bar each, and the code goes out, in that order. Until then the
 * answers live in this tab's session storage (a refresh loses nothing; a
 * shared computer keeps nothing tomorrow, `use-wizard-draft.ts`). An EXISTING
 * one (opened from the applicant's own link, to finish it or correct it) saves
 * its answers over the stored ones and keeps the papers already on file.
 *
 * The server checks everything again with `@praxis/shared`; these checks are
 * here so the applicant learns about a mistyped IBAN on the field, not after
 * pressing Send.
 */

export type WizardProps = {
  config: AoConfig;
  lang: AoLang;
  w: Words;
  /** A company's link: a new application. */
  formToken?: string;
  /** The applicant's own link: an application that exists. */
  followToken?: string;
  initial?: AoAnswers | null;
  existingDocuments?: AoDocument[];
  /** Signed: the reference, and the follow-up link when this made a new one. */
  onSigned: (out: { reference: string; follow: string }) => void;
};

type Errors = Record<string, string>;
const STEP_KEYS = ["company", "contacts", "payment", "documents", "review"] as const;

const emptyAddress = (country = ""): AoAddress => ({ line1: "", line2: "", postal_code: "", city: "", country_code: country });

function blankAnswers(lang: AoLang): AoAnswers {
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
    consents: { accuracy: false, terms: false, privacy: false },
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?\d{7,15}$/;
const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const phoneOk = (v?: string) => !v || PHONE_RE.test(v.replace(/[\s().-]/g, ""));
const trimmed = (v?: string) => (v || "").trim();

/** Drop the empty optional strings the schema would read as answers. */
function clean(a: AoAnswers): AoAnswers {
  const opt = <T extends Record<string, unknown>>(o: T): T =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => !(typeof v === "string" && v.trim() === ""))) as T;
  const addr = (x?: AoAddress) => (x ? (opt(x) as AoAddress) : undefined);
  const days = a.payment.terms_days;
  return {
    ...a,
    company: {
      ...opt(a.company),
      registered_address: addr(a.company.registered_address) as AoAddress,
      register: opt(a.company.register),
      tax: opt(a.company.tax),
      legal_representative: a.company.legal_representative,
    },
    billing: a.billing.same_as_registered ? { same_as_registered: true } : { same_as_registered: false, address: addr(a.billing.address) },
    delivery: a.delivery.same_as_registered ? { same_as_registered: true } : { same_as_registered: false, address: addr(a.delivery.address) },
    contacts: { accounting: opt(a.contacts.accounting), operations: opt(a.contacts.operations) },
    notes: trimmed(a.notes) || undefined,
    payment: {
      ...opt(a.payment),
      ...(days === undefined || days === null || Number.isNaN(days) ? { terms_days: undefined } : { terms_days: days }),
      ...(a.payment.method === "OTHER" ? {} : { method_other: undefined }),
      ...(trimmed(a.payment.iban) ? { iban: a.payment.iban?.replace(/\s+/g, "") } : {}),
    },
    signatory: opt(a.signatory),
  };
}

export function Wizard({ config, lang, w, formToken, followToken, initial, existingDocuments = [], onSigned }: WizardProps) {
  const draftKey = formToken ? `praxis.ao.${formToken}` : `praxis.ao.f.${followToken}`;
  const [answers, setAnswers, clearDraft] = useWizardDraft<AoAnswers>(draftKey, initial || blankAnswers(lang));
  const [step, setStep] = React.useState(0);
  const [furthest, setFurthest] = React.useState(initial ? STEP_KEYS.length - 1 : 0);
  const [errors, setErrors] = React.useState<Errors>({});
  const [rules, setRules] = React.useState<CountryRules | null>(null);
  const [docs, setDocs] = React.useState<AoDocument[]>(existingDocuments);
  const [follow, setFollow] = React.useState<string | null>(followToken || null);
  const startedAt = React.useRef(Date.now());
  const top = React.useRef<HTMLDivElement>(null);

  // The language the applicant reads in is the one the application is in.
  React.useEffect(() => {
    setAnswers((a) => (a.language === lang ? a : { ...a, language: lang }));
  }, [lang, setAnswers]);

  const country = answers.company.country_code;
  React.useEffect(() => {
    if (!country) {
      setRules(null);
      return;
    }
    let alive = true;
    getCountryRules(followToken ? { follow: followToken } : { form: formToken }, country)
      .then((r) => alive && setRules(r))
      .catch(() => alive && setRules(null));
    return () => {
      alive = false;
    };
  }, [country, formToken, followToken]);

  const set = React.useCallback((fn: (a: AoAnswers) => AoAnswers) => setAnswers((a) => fn(a)), [setAnswers]);
  const setCompany = (patch: Partial<AoAnswers["company"]>) => set((a) => ({ ...a, company: { ...a.company, ...patch } }));

  /* ── The papers: one picker per kind, sent when the applicant asks for the code ── */
  const uploadMessages = {
    badType: w("docs.badType"),
    tooMany: w("docs.tooMany"),
    totalTooBig: w("docs.tooBig"),
    unreadable: w("docs.unreadable"),
  };
  const base = {
    autoStart: false as const,
    types: config.documents.types,
    extensions: [".pdf", ".jpg", ".jpeg", ".png", ".webp"],
    maxTotalBytes: config.documents.max_bytes,
    messages: uploadMessages,
  };
  const pickers: Record<DocumentKind, Upload> = {
    REGISTER_EXTRACT: useUpload({ ...base, maxFiles: 1 }),
    REPRESENTATIVE_ID: useUpload({ ...base, maxFiles: 1 }),
    POWER_OF_ATTORNEY: useUpload({ ...base, maxFiles: 1 }),
    SEPA_MANDATE: useUpload({ ...base, maxFiles: 1 }),
    OTHER: useUpload({ ...base, maxFiles: 5, maxTotalBytes: config.documents.max_bytes * 5 }),
  };
  const needed: DocumentKind[] = ["REGISTER_EXTRACT", "REPRESENTATIVE_ID", ...(answers.signatory.is_legal_representative ? [] : (["POWER_OF_ATTORNEY"] as DocumentKind[]))];
  const has = (kind: DocumentKind) => docs.some((d) => d.kind === kind) || pickers[kind].count > 0;

  /* ── Checks, per step ── */
  function check(index: number): Errors {
    const e: Errors = {};
    const req = (path: string, v?: string) => {
      if (!trimmed(v)) e[path] = w("required");
    };
    const mail = (path: string, v?: string, required = true) => {
      if (!trimmed(v)) {
        if (required) e[path] = w("required");
      } else if (!EMAIL_RE.test(trimmed(v))) e[path] = w("badEmail");
    };
    const addr = (path: string, x?: AoAddress) => {
      req(`${path}.line1`, x?.line1);
      req(`${path}.postal_code`, x?.postal_code);
      req(`${path}.city`, x?.city);
      req(`${path}.country_code`, x?.country_code);
    };
    const c = answers.company;
    if (index === 0) {
      req("company.country_code", c.country_code);
      req("company.legal_name", c.legal_name);
      req("company.legal_form", c.legal_form);
      addr("company.registered_address", c.registered_address);
      if (rules) {
        const reg = rules.register;
        if (reg.required && !trimmed(c.register.number)) e["company.register.number"] = w("required");
        else if (!fitsRule(reg, c.register.number || "")) e["company.register.number"] = w("badFormat", { example: reg.placeholder });
        if (reg.authority && reg.authority.required) req("company.register.authority", c.register.authority);
        const tax = rules.tax;
        if (tax.required && !trimmed(c.tax.number)) e["company.tax.number"] = w("required");
        else if (!fitsRule(tax, c.tax.number || "")) e["company.tax.number"] = w("badFormat", { example: tax.placeholder });
      }
      if (!phoneOk(c.phone)) e["company.phone"] = w("badPhone");
      mail("company.email", c.email, false);
      req("company.legal_representative.first_name", c.legal_representative.first_name);
      req("company.legal_representative.last_name", c.legal_representative.last_name);
      req("company.legal_representative.role", c.legal_representative.role);
    }
    if (index === 1) {
      if (!answers.billing.same_as_registered) addr("billing.address", answers.billing.address);
      if (!answers.delivery.same_as_registered) addr("delivery.address", answers.delivery.address);
      mail("invoice_email", answers.invoice_email);
      for (const who of ["accounting", "operations"] as const) {
        req(`contacts.${who}.name`, answers.contacts[who].name);
        mail(`contacts.${who}.email`, answers.contacts[who].email);
        if (!phoneOk(answers.contacts[who].phone)) e[`contacts.${who}.phone`] = w("badPhone");
      }
    }
    if (index === 2) {
      const pay = answers.payment;
      if (pay.method === "OTHER") req("payment.method_other", pay.method_other);
      if (pay.method === "SEPA_DEBIT" && !trimmed(pay.iban)) e["payment.iban"] = w("required");
      if (trimmed(pay.iban) && !ibanValid(pay.iban || "")) e["payment.iban"] = w("payment.ibanBad");
      if (trimmed(pay.bic) && !BIC_RE.test((pay.bic || "").replace(/\s+/g, "").toUpperCase())) e["payment.bic"] = w("badFormat", { example: "DEUTDEFFXXX" });
      if (pay.terms_days !== undefined && (pay.terms_days < 0 || pay.terms_days > config.max_terms_days)) {
        e["payment.terms_days"] = w("badFormat", { example: `0 - ${config.max_terms_days}` });
      }
    }
    if (index === 3) {
      const s = answers.signatory;
      req("signatory.full_name", s.full_name);
      req("signatory.role", s.role);
      mail("signatory.email", s.email);
      if (!phoneOk(s.phone)) e["signatory.phone"] = w("badPhone");
      req("place", answers.place);
      for (const kind of needed) if (!has(kind)) e[`docs.${kind}`] = w("required");
    }
    if (index === 4) {
      for (const k of ["accuracy", "terms", "privacy"] as const) if (!answers.consents[k]) e[`consents.${k}`] = w("required");
    }
    return e;
  }

  const scrollTop = () => top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  function goTo(i: number) {
    checked.current = new Set();
    setErrors({});
    setStep(i);
    scrollTop();
  }
  /*
   * A marked answer clears the moment it is fixed, not at the next Continue
   * (QA 18/12/2026: "Required" stayed under Country after one was chosen).
   * Only the marks this step's own check made are re-checked; a server's
   * answer stays until the next send, since only the server can lift it.
   */
  const checked = React.useRef<Set<string>>(new Set());
  const picked = (Object.keys(pickers) as DocumentKind[]).map((k) => pickers[k].count).join();
  React.useEffect(() => {
    if (!checked.current.size) return;
    const now = check(step);
    const fixed = [...checked.current].filter((k) => !now[k]);
    if (!fixed.length) return;
    for (const k of fixed) checked.current.delete(k);
    setErrors((prev) => {
      const out = { ...prev };
      for (const k of fixed) delete out[k];
      return out;
    });
    // Everything `check` reads: the answers, the country's rules, and the papers
    // sent or only picked. `check` and `step` themselves are read fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, docs, rules, picked]);

  function next() {
    const e = check(step);
    checked.current = new Set(Object.keys(e));
    setErrors(e);
    if (Object.keys(e).length) {
      scrollTop();
      return;
    }
    const to = Math.min(step + 1, STEP_KEYS.length - 1);
    setStep(to);
    setFurthest((f) => Math.max(f, to));
    scrollTop();
  }

  /** The signatory is the legal representative: their name and position follow. */
  React.useEffect(() => {
    if (!answers.signatory.is_legal_representative) return;
    const rep = answers.company.legal_representative;
    const full = [rep.first_name, rep.last_name].filter(Boolean).join(" ").trim();
    if (full !== answers.signatory.full_name || rep.role !== answers.signatory.role) {
      set((a) => ({ ...a, signatory: { ...a.signatory, full_name: full, role: rep.role } }));
    }
  }, [answers.signatory.is_legal_representative, answers.company.legal_representative, answers.signatory.full_name, answers.signatory.role, set]);

  const field = (path: string) => errors[path] || null;
  const errorCount = Object.keys(errors).length;
  const steps = STEP_KEYS.map((k) => ({ key: k, label: w(`steps.${k}`) }));

  return (
    <div ref={top} className="grid scroll-mt-24 gap-6">
      <Stepper
        steps={steps}
        current={step}
        furthest={furthest}
        onGoTo={goTo}
        label={w("title")}
        counter={`${step + 1} / ${steps.length}`}
      />
      {errorCount ? (
        <p role="alert" className="flex items-start gap-2 rounded-[var(--radius)] border border-[rgb(var(--bad)/0.4)] bg-[rgb(var(--bad)/0.06)] px-4 py-3 text-sm">
          <AlertIcon size={18} className="mt-0.5 shrink-0 text-[rgb(var(--bad))]" />
          {w("fixErrors")}
        </p>
      ) : null}

      <Card padded className="grid gap-6 md:p-8">
        {step === 0 ? (
          <CompanyStep a={answers} rules={rules} config={config} lang={lang} w={w} field={field} setCompany={setCompany} />
        ) : step === 1 ? (
          <ContactsStep a={answers} set={set} lang={lang} w={w} field={field} config={config} />
        ) : step === 2 ? (
          <PaymentStep a={answers} set={set} lang={lang} w={w} field={field} config={config} />
        ) : step === 3 ? (
          <DocumentsStep
            a={answers}
            set={set}
            w={w}
            field={field}
            needed={needed}
            pickers={pickers}
            docs={docs}
            config={config}
            onRemove={async (id) => {
              if (!follow) return;
              await removeDocument(follow, id);
              setDocs((d) => d.filter((x) => x.id !== id));
            }}
          />
        ) : (
          <ReviewAndSign
            a={answers}
            set={set}
            lang={lang}
            w={w}
            field={field}
            config={config}
            rules={rules}
            needed={needed}
            pickers={pickers}
            docs={docs}
            needsHuman={!follow}
            onEdit={goTo}
            prepare={async (report, pastTheCheck) => {
              const e = [0, 1, 2, 3, 4].reduce<Errors>((acc, i) => ({ ...acc, ...check(i) }), {});
              setErrors(e);
              if (Object.keys(e).length) {
                const first = [0, 1, 2, 3, 4].find((i) => Object.keys(check(i)).length);
                if (first !== undefined && first !== 4) goTo(first);
                throw new PublicApiError("LOCAL_CHECK", w("fixErrors"), 422);
              }
              const body = clean(answers);
              let token = follow;
              report("saving");
              try {
                if (!token) {
                  const made = await pastTheCheck(() => createApplication(formToken || "", body, startedAt.current));
                  token = made.follow_token;
                  setFollow(token);
                } else {
                  await updateApplication(token, body);
                }
              } catch (err) {
                if (err instanceof PublicApiError && err.fields) {
                  const mapped: Errors = {};
                  for (const [k, v] of Object.entries(err.fields)) mapped[k.replace(/^answers\./, "")] = Array.isArray(v) ? v[0] : String(v);
                  setErrors(mapped);
                }
                throw err;
              }
              report("uploading");
              for (const kind of Object.keys(pickers) as DocumentKind[]) {
                const up = pickers[kind];
                if (!up.count) continue;
                const files = await up.payload();
                for (const f of files) {
                  const saved = await uploadDocument(token, { kind, filename: f.filename, data_url: f.data_url }, (pct) => up.setProgress(pct));
                  up.setProgress(100, true);
                  setDocs((d) => [...d.filter((x) => kind === "OTHER" || x.kind !== kind), saved]);
                }
                up.reset();
              }
              report("coding");
              return { token, start: await startSigning(token) };
            }}
            onSigned={(reference, token) => {
              clearDraft();
              onSigned({ reference, follow: token });
            }}
          />
        )}

        {step < STEP_KEYS.length - 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            {/* Nothing to go back to on the first step: a dead button there read as broken. */}
            {step > 0 ? (
              <Button variant="ghost" onClick={() => goTo(step - 1)}>
                {w("back")}
              </Button>
            ) : (
              <span />
            )}
            <Button onClick={next}>{w("next")}</Button>
          </div>
        ) : null}
      </Card>
      <p className="text-center text-xs text-muted-foreground">{w("draftKept")}</p>
    </div>
  );
}

/* ── Building blocks ─────────────────────────────────────────────────────── */

function Section({ title, hint, children }: { title: string; hint?: string | null; children: React.ReactNode }) {
  return (
    <section className="grid gap-4">
      <div>
        <h3 className="text-title font-semibold tracking-tight">{title}</h3>
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function AddressFields({
  value,
  onChange,
  w,
  field,
  path,
  lang,
  countries,
  lockCountry,
}: {
  value: AoAddress;
  onChange: (a: AoAddress) => void;
  w: Words;
  field: (p: string) => string | null;
  path: string;
  lang: AoLang;
  countries: AoConfig["countries"];
  lockCountry?: boolean;
}) {
  const up = (patch: Partial<AoAddress>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      <Input containerClassName="sm:col-span-6" label={w("company.line1")} required value={value.line1} onChange={(e) => up({ line1: e.target.value })} error={field(`${path}.line1`)} maxLength={200} autoComplete="address-line1" />
      <Input containerClassName="sm:col-span-6" label={w("company.line2")} value={value.line2 || ""} onChange={(e) => up({ line2: e.target.value })} maxLength={200} autoComplete="address-line2" />
      <Input containerClassName="sm:col-span-2" label={w("company.postalCode")} required value={value.postal_code} onChange={(e) => up({ postal_code: e.target.value })} error={field(`${path}.postal_code`)} maxLength={20} autoComplete="postal-code" />
      <Input containerClassName="sm:col-span-4" label={w("company.city")} required value={value.city} onChange={(e) => up({ city: e.target.value })} error={field(`${path}.city`)} maxLength={120} autoComplete="address-level2" />
      {lockCountry ? null : (
        <CountrySelect className="sm:col-span-6" value={value.country_code} onChange={(c) => up({ country_code: c })} w={w} lang={lang} countries={countries} error={field(`${path}.country_code`)} />
      )}
    </div>
  );
}

function CountrySelect({
  value,
  onChange,
  w,
  lang,
  countries,
  error,
  className,
}: {
  value: string;
  onChange: (code: string) => void;
  w: Words;
  lang: AoLang;
  countries: AoConfig["countries"];
  error?: string | null;
  className?: string;
}) {
  const options = React.useMemo(() => {
    const named = countries.map((c) => ({ value: c.code, label: countryName(c.code, lang) }));
    return [{ value: "", label: w("company.countryPick") }, ...named];
  }, [countries, lang, w]);
  return (
    <Select
      containerClassName={className}
      label={w("company.country")}
      required
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={options}
      error={error}
      autoComplete="country"
    />
  );
}

function ContactFields({
  value,
  onChange,
  w,
  field,
  path,
}: {
  value: { name: string; email: string; phone?: string };
  onChange: (c: { name: string; email: string; phone?: string }) => void;
  w: Words;
  field: (p: string) => string | null;
  path: string;
}) {
  const up = (patch: Partial<typeof value>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Input label={w("contacts.name")} required value={value.name} onChange={(e) => up({ name: e.target.value })} error={field(`${path}.name`)} maxLength={160} />
      <Input label={w("contacts.email")} required type="email" value={value.email} onChange={(e) => up({ email: e.target.value })} error={field(`${path}.email`)} maxLength={255} autoComplete="off" />
      <Input label={w("contacts.phone")} type="tel" value={value.phone || ""} onChange={(e) => up({ phone: e.target.value })} error={field(`${path}.phone`)} maxLength={40} autoComplete="off" />
    </div>
  );
}

function ToggleRow({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-3">
      <Switch id={id} checked={checked} onChange={onChange} label={label} className="ao-switch" />
      <label htmlFor={id} className="cursor-pointer text-sm">
        {label}
      </label>
    </div>
  );
}

/* ── Step 1: the company ─────────────────────────────────────────────────── */

function CompanyStep({
  a,
  rules,
  config,
  lang,
  w,
  field,
  setCompany,
}: {
  a: AoAnswers;
  rules: CountryRules | null;
  config: AoConfig;
  lang: AoLang;
  w: Words;
  field: (p: string) => string | null;
  setCompany: (patch: Partial<AoAnswers["company"]>) => void;
}) {
  const c = a.company;
  // In the server's order: the forms people use first, under their short
  // name (SAS, GmbH, SARL), then the country's whole catalogue by name.
  const forms = rules ? rules.legal_forms : [];
  const known = forms.some((f) => f.key === c.legal_form_key);
  const [typing, setTyping] = React.useState(Boolean(c.legal_form && !c.legal_form_key));
  const phoneCode = config.countries.find((x) => x.code === c.country_code)?.phone;

  function pickCountry(code: string) {
    setTyping(false);
    setCompany({
      country_code: code,
      legal_form: "",
      legal_form_key: "",
      register: { number: c.register.number, authority: c.register.authority },
      registered_address: { ...c.registered_address, country_code: code },
      // A phone not yet typed starts with the country's code.
      ...(!trimmed(c.phone) && code ? { phone: `+${config.countries.find((x) => x.code === code)?.phone || ""} ` } : {}),
    });
  }

  return (
    <Section title={w("company.title")} hint={w("company.intro")}>
      <CountrySelect value={c.country_code} onChange={pickCountry} w={w} lang={lang} countries={config.countries} error={field("company.country_code")} />
      {c.country_code ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={w("company.legalName")} required value={c.legal_name} onChange={(e) => setCompany({ legal_name: e.target.value })} error={field("company.legal_name")} maxLength={200} autoComplete="organization" />
            <Input label={w("company.tradeName")} hint={w("optional")} value={c.trade_name || ""} onChange={(e) => setCompany({ trade_name: e.target.value })} maxLength={200} />
            {forms.length && !typing ? (
              <Select
                label={w("company.legalForm")}
                required
                value={known ? c.legal_form_key : ""}
                onChange={(e) => {
                  if (e.target.value === "__other") {
                    setTyping(true);
                    setCompany({ legal_form: "", legal_form_key: "" });
                    return;
                  }
                  const f = forms.find((x) => x.key === e.target.value);
                  setCompany({ legal_form_key: f ? f.key : "", legal_form: f ? f.abbreviation || f.name : "" });
                }}
                options={[
                  { value: "", label: w("company.legalFormPick") },
                  ...forms.map((f) => ({ value: f.key, label: f.abbreviation && f.abbreviation !== f.name ? `${f.abbreviation} · ${f.name}` : f.name })),
                  { value: "__other", label: w("company.legalFormOther") },
                ]}
                error={field("company.legal_form")}
              />
            ) : (
              <Input label={w("company.legalForm")} required value={c.legal_form} onChange={(e) => setCompany({ legal_form: e.target.value, legal_form_key: "" })} error={field("company.legal_form")} maxLength={120} />
            )}
          </div>

          <div className="grid gap-3">
            <p className="field-label">{w("company.office")}</p>
            <AddressFields
              value={{ ...c.registered_address, country_code: c.country_code }}
              onChange={(x) => setCompany({ registered_address: { ...x, country_code: c.country_code } })}
              w={w}
              field={field}
              path="company.registered_address"
              lang={lang}
              countries={config.countries}
              lockCountry
            />
          </div>

          {rules ? (
            <div className="grid gap-3">
              <p className="field-label">{w("company.registrations")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label={rules.register.label[lang]}
                  required={rules.register.required}
                  value={c.register.number || ""}
                  onChange={(e) => setCompany({ register: { ...c.register, number: e.target.value } })}
                  placeholder={rules.register.placeholder || undefined}
                  error={field("company.register.number")}
                  maxLength={60}
                  className="font-mono"
                />
                {rules.register.authority ? (
                  <Input
                    label={rules.register.authority.label[lang]}
                    required={rules.register.authority.required}
                    value={c.register.authority || ""}
                    onChange={(e) => setCompany({ register: { ...c.register, authority: e.target.value } })}
                    placeholder={rules.register.authority.placeholder || undefined}
                    error={field("company.register.authority")}
                    maxLength={160}
                  />
                ) : null}
                <Input
                  label={rules.tax.label[lang]}
                  required={rules.tax.required}
                  hint={rules.tax.required ? null : w("optional")}
                  value={c.tax.number || ""}
                  onChange={(e) => setCompany({ tax: { ...c.tax, number: e.target.value } })}
                  placeholder={rules.tax.placeholder || undefined}
                  error={field("company.tax.number")}
                  maxLength={60}
                  className="font-mono"
                />
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <Input label={w("company.website")} hint={w("optional")} value={c.website || ""} onChange={(e) => setCompany({ website: e.target.value })} maxLength={200} autoComplete="url" />
            <Input label={w("company.phone")} type="tel" placeholder={phoneCode ? `+${phoneCode}` : undefined} value={c.phone || ""} onChange={(e) => setCompany({ phone: e.target.value })} error={field("company.phone")} maxLength={40} autoComplete="tel" />
            <Input label={w("company.email")} type="email" hint={w("optional")} value={c.email || ""} onChange={(e) => setCompany({ email: e.target.value })} error={field("company.email")} maxLength={255} autoComplete="email" />
          </div>

          <div className="grid gap-3">
            <p className="field-label">{w("company.representative")}</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label={w("company.firstName")} required value={c.legal_representative.first_name} onChange={(e) => setCompany({ legal_representative: { ...c.legal_representative, first_name: e.target.value } })} error={field("company.legal_representative.first_name")} maxLength={80} />
              <Input label={w("company.lastName")} required value={c.legal_representative.last_name} onChange={(e) => setCompany({ legal_representative: { ...c.legal_representative, last_name: e.target.value } })} error={field("company.legal_representative.last_name")} maxLength={80} />
              <Input label={w("company.position")} required value={c.legal_representative.role} onChange={(e) => setCompany({ legal_representative: { ...c.legal_representative, role: e.target.value } })} error={field("company.legal_representative.role")} maxLength={120} />
            </div>
          </div>
        </>
      ) : null}
    </Section>
  );
}

/* ── Step 2: addresses and contacts ──────────────────────────────────────── */

function ContactsStep({
  a,
  set,
  lang,
  w,
  field,
  config,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  field: (p: string) => string | null;
  config: AoConfig;
}) {
  const { services } = usePublishedServices();
  const names = services.map((s) => (lang === "fr" ? s.name_fr || s.name_en : s.name_en || s.name_fr)).filter(Boolean);
  const country = a.company.country_code;
  const toggleService = (name: string) =>
    set((x) => ({ ...x, services: x.services.includes(name) ? x.services.filter((n) => n !== name) : [...x.services, name].slice(0, 20) }));
  const opsSame =
    a.contacts.operations.name === a.contacts.accounting.name &&
    a.contacts.operations.email === a.contacts.accounting.email &&
    Boolean(a.contacts.accounting.name);
  return (
    <>
      <Section title={w("contacts.billing")}>
        <ToggleRow checked={a.billing.same_as_registered} onChange={(v) => set((x) => ({ ...x, billing: v ? { same_as_registered: true } : { same_as_registered: false, address: x.billing.address || emptyAddress(country) } }))} label={w("contacts.sameAsOffice")} />
        {!a.billing.same_as_registered ? (
          <AddressFields value={a.billing.address || emptyAddress(country)} onChange={(ad) => set((x) => ({ ...x, billing: { same_as_registered: false, address: ad } }))} w={w} field={field} path="billing.address" lang={lang} countries={config.countries} />
        ) : null}
        <Input label={w("contacts.invoiceEmail")} required type="email" hint={w("contacts.invoiceEmailHint")} value={a.invoice_email} onChange={(e) => set((x) => ({ ...x, invoice_email: e.target.value }))} error={field("invoice_email")} maxLength={255} containerClassName="sm:max-w-md" />
      </Section>
      <Section title={w("contacts.delivery")}>
        <ToggleRow checked={a.delivery.same_as_registered} onChange={(v) => set((x) => ({ ...x, delivery: v ? { same_as_registered: true } : { same_as_registered: false, address: x.delivery.address || emptyAddress(country) } }))} label={w("contacts.sameAsOffice")} />
        {!a.delivery.same_as_registered ? (
          <AddressFields value={a.delivery.address || emptyAddress(country)} onChange={(ad) => set((x) => ({ ...x, delivery: { same_as_registered: false, address: ad } }))} w={w} field={field} path="delivery.address" lang={lang} countries={config.countries} />
        ) : null}
      </Section>
      <Section title={w("contacts.accounting")}>
        <ContactFields value={a.contacts.accounting} onChange={(c) => set((x) => ({ ...x, contacts: { ...x.contacts, accounting: c } }))} w={w} field={field} path="contacts.accounting" />
      </Section>
      <Section title={w("contacts.operations")}>
        <ToggleRow
          checked={opsSame}
          onChange={(v) => set((x) => ({ ...x, contacts: { ...x.contacts, operations: v ? { ...x.contacts.accounting } : { name: "", email: "", phone: "" } } }))}
          label={w("contacts.sameAsAccounting")}
        />
        {!opsSame ? (
          <ContactFields value={a.contacts.operations} onChange={(c) => set((x) => ({ ...x, contacts: { ...x.contacts, operations: c } }))} w={w} field={field} path="contacts.operations" />
        ) : null}
      </Section>
      {names.length ? (
        <Section title={w("contacts.services")} hint={w("contacts.servicesHint")}>
          <div className="flex flex-wrap gap-2" role="group" aria-label={w("contacts.services")}>
            {names.map((n) => {
              const on = a.services.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleService(n)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors",
                    on ? "border-[rgb(var(--brand-orange))] bg-[rgb(var(--brand-orange)/0.08)] font-semibold" : "border-border hover:bg-[rgb(var(--ink)/0.04)]",
                  )}
                >
                  {on ? <CheckIcon size={14} /> : null}
                  <span>{n}</span>
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}
      <Textarea label={w("contacts.notes")} hint={w("optional")} value={a.notes || ""} onChange={(e) => set((x) => ({ ...x, notes: e.target.value }))} rows={3} maxLength={2000} />
    </>
  );
}

/* ── Step 3: commercial terms and payment ────────────────────────────────── */

function PaymentStep({
  a,
  set,
  lang,
  w,
  field,
  config,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  field: (p: string) => string | null;
  config: AoConfig;
}) {
  const pay = a.payment;
  const up = (patch: Partial<AoAnswers["payment"]>) => set((x) => ({ ...x, payment: { ...x.payment, ...patch } }));
  const ibanTyped = trimmed(pay.iban);
  const ibanGood = ibanTyped && ibanValid(pay.iban || "");
  return (
    <>
      <Section title={w("payment.title")}>
        <fieldset className="grid gap-3">
          <legend className="field-label mb-2">{w("payment.method")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {config.payment_methods.map((m: PaymentMethod) => (
              <SelectCard
                key={m}
                name="ao-payment-method"
                value={m}
                checked={pay.method === m}
                onChange={() => up({ method: m })}
                title={w(`payment.methods.${m}`)}
                description={m === "SEPA_DEBIT" ? w("payment.sepaHint") : ""}
              />
            ))}
          </div>
        </fieldset>
        {pay.method === "OTHER" ? (
          <Input label={w("payment.methodOther")} required value={pay.method_other || ""} onChange={(e) => up({ method_other: e.target.value })} error={field("payment.method_other")} maxLength={120} containerClassName="sm:max-w-md" />
        ) : null}
        <div className="grid gap-2 sm:max-w-md">
          <Input
            label={w("payment.terms")}
            hint={w("optional")}
            type="number"
            inputMode="numeric"
            min={0}
            max={config.max_terms_days}
            value={pay.terms_days === undefined || pay.terms_days === null ? "" : String(pay.terms_days)}
            onChange={(e) => up({ terms_days: e.target.value === "" ? undefined : Math.round(Number(e.target.value)) })}
            error={field("payment.terms_days")}
          />
          <p className="flex items-start gap-2 rounded-[var(--radius)] bg-[rgb(var(--ink)/0.04)] px-3 py-2.5 text-sm text-muted-foreground">
            <ShieldIcon size={16} className="mt-0.5 shrink-0" />
            <span>{config.payment_note[lang]}</span>
          </p>
        </div>
      </Section>
      <Section title={w("payment.bank")} hint={w("payment.bankHint")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            containerClassName="sm:col-span-2"
            label={w("payment.iban")}
            required={pay.method === "SEPA_DEBIT"}
            value={groupIban(pay.iban || "")}
            onChange={(e) => up({ iban: e.target.value.replace(/\s+/g, "").toUpperCase() })}
            error={field("payment.iban") || (ibanTyped.length > 14 && !ibanGood ? w("payment.ibanBad") : null)}
            hint={ibanGood ? w("payment.ibanOk") : null}
            className="font-mono tracking-wide"
            maxLength={42}
            autoComplete="off"
          />
          <Input label={w("payment.bic")} value={pay.bic || ""} onChange={(e) => up({ bic: e.target.value.toUpperCase() })} error={field("payment.bic")} className="font-mono" maxLength={11} autoComplete="off" />
          <Input label={w("payment.bankName")} value={pay.bank_name || ""} onChange={(e) => up({ bank_name: e.target.value })} maxLength={160} />
        </div>
        {pay.method === "SEPA_DEBIT" && config.sepa ? (
          <div className="rounded-[var(--radius)] border border-border p-4">
            <p className="font-semibold">{w("payment.sepaTitle")}</p>
            <p className="mt-2 text-sm text-muted-foreground">{config.sepa.mandate[lang]}</p>
          </div>
        ) : null}
      </Section>
    </>
  );
}

/* ── Step 4: who signs, and the papers ───────────────────────────────────── */

function DocumentSlot({
  kind,
  w,
  upload,
  onFile,
  required,
  error,
  onRemove,
}: {
  kind: DocumentKind;
  w: Words;
  upload: Upload;
  onFile: AoDocument[];
  required: boolean;
  error?: string | null;
  onRemove: (id: string) => Promise<void>;
}) {
  const multiple = kind === "OTHER";
  const canPick = multiple || (upload.count === 0 && onFile.length === 0);
  return (
    <div className={cn("grid gap-3 rounded-[var(--radius)] border p-4", error ? "border-[rgb(var(--bad))]" : "border-border")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold">
            <DocumentIcon size={16} className="shrink-0 text-muted-foreground" />
            {w(`docs.${kind}`)}
            {required ? <span className="text-xs font-semibold text-[var(--primary-ink)]">{w("required")}</span> : null}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{w(`docs.${kind}_hint`)}</p>
        </div>
        {canPick ? (
          <FilePicker
            accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
            label={w(`docs.${kind}`)}
            multiple={multiple}
            onPick={(files) => void upload.pick(files)}
            trigger={<span className="inline-flex h-9 items-center rounded-[calc(var(--radius)-2px)] border border-border px-3 text-sm font-semibold hover:bg-[rgb(var(--ink)/0.04)]">{w("docs.choose")}</span>}
          />
        ) : null}
      </div>
      {onFile.length ? (
        <ul className="grid gap-2">
          {onFile.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 rounded-[calc(var(--radius)-2px)] bg-[rgb(var(--ok)/0.08)] px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <CheckIcon size={14} className="shrink-0 text-[rgb(var(--ok))]" />
                <span className="truncate">{d.name || w(`docs.${kind}`)}</span>
                <span className="text-xs text-muted-foreground">{w("docs.onFile")}</span>
              </span>
              <button type="button" className="text-sm font-semibold text-primary-ink hover:underline" onClick={() => void onRemove(d.id)}>
                {w("docs.remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <UploadList upload={upload} />
      {error ? <p role="alert" className="text-sm text-[rgb(var(--bad))]">{error}</p> : null}
    </div>
  );
}

function DocumentsStep({
  a,
  set,
  w,
  field,
  needed,
  pickers,
  docs,
  config,
  onRemove,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  w: Words;
  field: (p: string) => string | null;
  needed: DocumentKind[];
  pickers: Record<DocumentKind, Upload>;
  docs: AoDocument[];
  config: AoConfig;
  onRemove: (id: string) => Promise<void>;
}) {
  const s = a.signatory;
  const up = (patch: Partial<AoAnswers["signatory"]>) => set((x) => ({ ...x, signatory: { ...x.signatory, ...patch } }));
  const kinds: DocumentKind[] = ["REGISTER_EXTRACT", "REPRESENTATIVE_ID", ...(s.is_legal_representative ? [] : (["POWER_OF_ATTORNEY"] as DocumentKind[])), "OTHER"];
  const mb = `${Math.round(config.documents.max_bytes / (1024 * 1024))} MB`;
  return (
    <>
      <Section title={w("signer.title")}>
        <ToggleRow checked={s.is_legal_representative} onChange={(v) => up({ is_legal_representative: v, ...(v ? {} : { full_name: "", role: "" }) })} label={w("signer.isRep")} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={w("signer.fullName")} required value={s.full_name} readOnly={s.is_legal_representative} onChange={(e) => up({ full_name: e.target.value })} error={field("signatory.full_name")} maxLength={160} autoComplete="name" />
          <Input label={w("signer.role")} required value={s.role} readOnly={s.is_legal_representative} onChange={(e) => up({ role: e.target.value })} error={field("signatory.role")} maxLength={120} autoComplete="organization-title" />
          <Input label={w("signer.email")} required type="email" hint={w("signer.emailHint")} value={s.email} onChange={(e) => up({ email: e.target.value })} error={field("signatory.email")} maxLength={255} autoComplete="email" />
          <Input label={w("signer.phone")} type="tel" value={s.phone || ""} onChange={(e) => up({ phone: e.target.value })} error={field("signatory.phone")} maxLength={40} autoComplete="tel" />
          <Input label={w("signer.place")} required value={a.place} onChange={(e) => set((x) => ({ ...x, place: e.target.value }))} error={field("place")} maxLength={120} />
        </div>
      </Section>
      <Section title={w("docs.title")} hint={w("docs.intro", { size: mb })}>
        <div className="grid gap-3">
          {kinds.map((kind) => (
            <DocumentSlot
              key={kind}
              kind={kind}
              w={w}
              upload={pickers[kind]}
              onFile={docs.filter((d) => d.kind === kind)}
              required={needed.includes(kind)}
              error={field(`docs.${kind}`)}
              onRemove={onRemove}
            />
          ))}
        </div>
      </Section>
    </>
  );
}

/* ── Step 5: review, the declaration, and signing ────────────────────────── */

function ReviewRow({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="grid gap-0.5 sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

function ReviewBlock({ title, onEdit, w, children }: { title: string; onEdit: () => void; w: Words; children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius)] border border-border p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="font-semibold">{title}</h4>
        <Button size="sm" variant="ghost" onClick={onEdit}>
          {w("review.edit")}
        </Button>
      </div>
      <dl className="grid gap-2">{children}</dl>
    </div>
  );
}

type Phase = "review" | "checking" | "saving" | "uploading" | "coding" | "code" | "mark" | "signing";

function ReviewAndSign({
  a,
  set,
  lang,
  w,
  field,
  config,
  rules,
  needed,
  pickers,
  docs,
  needsHuman,
  onEdit,
  prepare,
  onSigned,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  field: (p: string) => string | null;
  config: AoConfig;
  rules: CountryRules | null;
  needed: DocumentKind[];
  pickers: Record<DocumentKind, Upload>;
  docs: AoDocument[];
  /** The application does not exist yet: creating it is behind the bot check. */
  needsHuman: boolean;
  onEdit: (step: number) => void;
  prepare: (report: (p: Phase) => void, pastTheCheck: <T>(create: () => Promise<T>) => Promise<T>) => Promise<{ token: string; start: SignStart }>;
  onSigned: (reference: string, token: string) => void;
}) {
  const [phase, setPhase] = React.useState<Phase>("review");
  const [start, setStart] = React.useState<SignStart | null>(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [card, setCard] = React.useState<SignCard["preset_code"]>("DRAWN");
  const [mark, setMark] = React.useState<string | null>(null);
  const [stamp, setStamp] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const c = a.company;
  const eu = config.countries.find((x) => x.code === c.country_code)?.eu;
  const declaration = (eu ? config.declaration.eu : config.declaration.other)[lang];
  const addr = (x?: AoAddress) => (x ? [x.line1, x.line2, [x.postal_code, x.city].filter(Boolean).join(" "), countryName(x.country_code, lang)].filter(Boolean).join(", ") : "");
  const contact = (x: { name: string; email: string; phone?: string }) => [x.name, x.phone, x.email].filter(Boolean).join(", ");
  const docNames = (kind: DocumentKind) =>
    [...docs.filter((d) => d.kind === kind).map((d) => d.name || ""), ...pickers[kind].items.filter((i) => i.state !== "error").map((i) => i.name)].filter(Boolean).join(", ");

  function explain(e: unknown): string {
    const codeName = e instanceof PublicApiError ? e.code : "";
    if (/^OTP_/.test(codeName)) {
      const words = w(`sign.otp.${codeName}`);
      return words.includes("sign.otp.") ? w("sign.otp.OTP_INVALID") : words;
    }
    if (codeName === "SIGNING_UNAVAILABLE" || codeName === "ESIGN_UNAVAILABLE") return w("sign.unavailable");
    if (codeName === "DOCUMENTS_MISSING") return w("docs.missing");
    if (codeName === "LOCAL_CHECK") return w("fixErrors");
    if (isHumanCheckCode(codeName)) return w("review.checkFailed");
    return messageFor(e, w("failed"));
  }

  // Where the bot check stands, read by `begin` at the moment it matters.
  const human = React.useRef<HumanState>("pending");
  const onHuman = React.useCallback((s: HumanState) => {
    human.current = s;
  }, []);

  /**
   * One press does it all. The bot check may still be running (it takes
   * seconds, longer on a slow line, and its token expires while a long form is
   * read), so creating the application waits for it, and a refusal gets a
   * fresh token and one more try before the applicant is told anything.
   */
  async function pastTheCheck<T>(create: () => Promise<T>, again = false): Promise<T> {
    setPhase("checking");
    if (!(await whenHumanReady("account-opening", () => human.current === "off"))) {
      throw new PublicApiError("HUMAN_CHECK_REQUIRED", w("review.checkFailed"), 422);
    }
    setPhase("saving");
    try {
      return await create();
    } catch (e) {
      if (!again && e instanceof PublicApiError && isHumanCheckCode(e.code)) return pastTheCheck(create, true);
      throw e;
    }
  }

  async function begin() {
    setError(null);
    try {
      const out = await prepare((p) => setPhase(p), pastTheCheck);
      setToken(out.token);
      setStart(out.start);
      const first = out.start.cards.find((x) => x.preset_code === "DRAWN") || out.start.cards[0];
      if (first) setCard(first.preset_code);
      setPhase("code");
    } catch (e) {
      setError(explain(e));
      setPhase("review");
    }
  }

  async function sign() {
    if (!token) return;
    setError(null);
    setPhase("signing");
    try {
      const out = await completeSigning(token, {
        code,
        preset_code: card,
        ...(card === "DRAWN" && mark ? { mark_image_b64: mark } : {}),
        ...(stamp ? { stamp_image_b64: stamp } : {}),
      });
      onSigned(out.reference, token);
    } catch (e) {
      setError(explain(e));
      const codeName = e instanceof PublicApiError ? e.code : "";
      setPhase(/^OTP_/.test(codeName) ? "code" : "mark");
      if (/^OTP_/.test(codeName)) setCode("");
    }
  }

  async function pickStamp(files: FileList | null) {
    const f = files && files[0];
    if (!f) return;
    if (f.size > config.documents.stamp_max_bytes || !/^image\//.test(f.type)) {
      setError(w("docs.tooBig"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setStamp(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(f);
  }

  const busy = phase === "checking" || phase === "saving" || phase === "uploading" || phase === "coding" || phase === "signing";
  const working = phase === "checking" ? w("review.checking") : phase === "saving" ? w("review.saving") : phase === "uploading" ? w("review.uploading") : phase === "coding" ? w("review.coding") : null;

  if (phase === "code" || phase === "mark" || phase === "signing") {
    return (
      <Section title={w("review.title")}>
        {start ? <p className="text-sm">{w("sign.codeSent", { email: start.signer.email_masked })}</p> : null}
        {phase === "code" ? (
          <>
            <CodeInput
              value={code}
              onChange={setCode}
              label={w("sign.codeLabel")}
              digitLabel={(n) => w("sign.digit", { n })}
              className="grid max-w-sm grid-cols-6 gap-2"
              inputClassName="field h-14 w-full px-0 text-center font-mono text-2xl font-semibold"
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setPhase("mark")} disabled={code.length !== 6}>
                {w("next")}
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  token &&
                  void resendCode(token)
                    .then(() => setNote(w("sign.resent")))
                    .catch((e) => setError(explain(e)))
                }
              >
                {w("sign.resend")}
              </Button>
            </div>
          </>
        ) : (
          <>
            {start && start.cards.length > 1 ? (
              <div role="group" aria-label={w("sign.how")} className="flex flex-wrap gap-2">
                {start.cards.map((x) => (
                  <Button key={x.preset_code} size="sm" variant={card === x.preset_code ? "default" : "outline"} aria-pressed={card === x.preset_code} onClick={() => setCard(x.preset_code)}>
                    {w(`sign.card.${x.preset_code}`)}
                  </Button>
                ))}
              </div>
            ) : null}
            {card === "DRAWN" ? (
              <div>
                <p className="field-label">{w("sign.draw")}</p>
                <SignaturePad
                  onChange={setMark}
                  label={w("sign.draw")}
                  clearLabel={w("sign.clear")}
                  padClassName="relative max-w-lg overflow-hidden rounded-[var(--radius)] border border-dashed border-border bg-white"
                  lineClassName="pointer-events-none absolute inset-x-[18px] bottom-[34px] h-px bg-border"
                  clearClassName="mt-1 text-sm font-semibold text-primary-ink underline-offset-2 hover:underline"
                />
              </div>
            ) : (
              <div className="max-w-sm rounded-[var(--radius)] border border-border px-4 py-3" aria-hidden="true">
                <span className="block font-semibold">{a.signatory.full_name}</span>
                <span className="block text-sm text-muted-foreground">{a.signatory.role}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{dateFmt(new Date())}</span>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{w("sign.agree")}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void sign()} disabled={busy || (card === "DRAWN" && !mark)} loading={phase === "signing"}>
                <CheckIcon size={18} />
                {w("sign.sign")}
              </Button>
              <Button variant="ghost" onClick={() => setPhase("code")} disabled={busy}>
                {w("back")}
              </Button>
            </div>
          </>
        )}
        {note ? <p role="status" className="text-sm text-muted-foreground">{note}</p> : null}
        {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
      </Section>
    );
  }

  return (
    <Section title={w("review.title")} hint={w("review.intro")}>
      <div className="grid gap-3">
        <ReviewBlock title={w("steps.company")} onEdit={() => onEdit(0)} w={w}>
          <ReviewRow label={w("company.legalName")} value={c.legal_name} />
          <ReviewRow label={w("company.tradeName")} value={c.trade_name} />
          <ReviewRow label={w("company.legalForm")} value={c.legal_form} />
          <ReviewRow label={w("company.country")} value={countryName(c.country_code, lang)} />
          <ReviewRow label={w("company.office")} value={addr(c.registered_address)} />
          <ReviewRow label={rules ? rules.register.label[lang] : w("company.registrations")} value={[c.register.number, c.register.authority].filter(Boolean).join(", ")} />
          <ReviewRow label={rules ? rules.tax.label[lang] : ""} value={c.tax.number} />
          <ReviewRow label={w("company.website")} value={c.website} />
          <ReviewRow label={w("company.phone")} value={c.phone} />
          <ReviewRow label={w("company.email")} value={c.email} />
          <ReviewRow label={w("company.representative")} value={[[c.legal_representative.first_name, c.legal_representative.last_name].join(" "), c.legal_representative.role].filter(Boolean).join(", ")} />
        </ReviewBlock>
        <ReviewBlock title={w("steps.contacts")} onEdit={() => onEdit(1)} w={w}>
          <ReviewRow label={w("contacts.billing")} value={a.billing.same_as_registered ? w("contacts.sameAsOffice") : addr(a.billing.address)} />
          <ReviewRow label={w("contacts.delivery")} value={a.delivery.same_as_registered ? w("contacts.sameAsOffice") : addr(a.delivery.address)} />
          <ReviewRow label={w("contacts.invoiceEmail")} value={a.invoice_email} />
          <ReviewRow label={w("contacts.accounting")} value={contact(a.contacts.accounting)} />
          <ReviewRow label={w("contacts.operations")} value={contact(a.contacts.operations)} />
          <ReviewRow label={w("contacts.services")} value={a.services.join(", ")} />
          <ReviewRow label={w("contacts.notes")} value={a.notes} />
        </ReviewBlock>
        <ReviewBlock title={w("steps.payment")} onEdit={() => onEdit(2)} w={w}>
          <ReviewRow label={w("payment.method")} value={a.payment.method === "OTHER" ? `${w("payment.methods.OTHER")}: ${a.payment.method_other || ""}` : w(`payment.methods.${a.payment.method}`)} />
          <ReviewRow label={w("payment.terms")} value={a.payment.terms_days !== undefined && a.payment.terms_days !== null ? `${a.payment.terms_days} ${w("payment.days")}` : ""} />
          <ReviewRow label={w("payment.iban")} value={a.payment.iban ? groupIban(a.payment.iban) : ""} />
          <ReviewRow label={w("payment.bic")} value={[a.payment.bic, a.payment.bank_name].filter(Boolean).join(", ")} />
        </ReviewBlock>
        <ReviewBlock title={w("steps.documents")} onEdit={() => onEdit(3)} w={w}>
          <ReviewRow label={w("signer.title")} value={[a.signatory.full_name, a.signatory.role, a.signatory.email].filter(Boolean).join(", ")} />
          <ReviewRow label={w("signer.place")} value={a.place} />
          {(["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "OTHER"] as DocumentKind[]).map((k) => (
            <ReviewRow key={k} label={w(`docs.${k}`)} value={docNames(k) || (needed.includes(k) ? w("required") : "")} />
          ))}
        </ReviewBlock>
      </div>

      <div className="grid gap-3 rounded-[var(--radius)] border border-border p-4">
        <h4 className="font-semibold">{w("review.declaration")}</h4>
        <p className="text-sm">{declaration}</p>
        {a.payment.method === "SEPA_DEBIT" && config.sepa ? <p className="text-sm text-muted-foreground">{config.sepa.mandate[lang]}</p> : null}
        {(["accuracy", "terms", "privacy"] as const).map((k) => (
          <label key={k} className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--brand-orange))]"
              checked={a.consents[k]}
              onChange={(e) => set((x) => ({ ...x, consents: { ...x.consents, [k]: e.target.checked } }))}
              aria-invalid={field(`consents.${k}`) ? true : undefined}
            />
            <span>
              {w(`review.${k}`)}
              {k === "terms" && config.terms_doc_key ? (
                <>
                  {" "}
                  <a href={p(`/trust/${encodeURIComponent(config.terms_doc_key)}`)} target="_blank" rel="noreferrer" className="font-semibold text-primary-ink hover:underline">
                    {w("review.readTerms")}
                  </a>
                </>
              ) : null}
              {field(`consents.${k}`) ? <span className="ml-2 text-[rgb(var(--bad))]">{field(`consents.${k}`)}</span> : null}
            </span>
          </label>
        ))}
      </div>

      <div className="grid gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">{w("review.stamp")}</p>
            <p className="text-sm text-muted-foreground">{w("review.stampHint")}</p>
          </div>
          <FilePicker
            accept="image/png,image/jpeg,image/webp"
            label={w("review.stamp")}
            onPick={(files) => void pickStamp(files)}
            trigger={<span className="inline-flex h-9 items-center rounded-[calc(var(--radius)-2px)] border border-border px-3 text-sm font-semibold hover:bg-[rgb(var(--ink)/0.04)]">{stamp ? w("docs.replace") : w("docs.choose")}</span>}
          />
        </div>
        {stamp ? <img src={stamp} alt={w("review.stamp")} className="h-20 w-auto max-w-[12rem] object-contain" /> : null}
      </div>

      {needsHuman ? <HumanCheck action="account-opening" onState={onHuman} /> : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button variant="ghost" onClick={() => onEdit(3)} disabled={busy}>
          {w("back")}
        </Button>
        <Button onClick={() => void begin()} loading={busy} disabled={busy}>
          <ShieldIcon size={18} />
          {w("review.send")}
        </Button>
        {working ? <span role="status" className="text-sm text-muted-foreground">{working}</span> : null}
      </div>
      {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
    </Section>
  );
}
