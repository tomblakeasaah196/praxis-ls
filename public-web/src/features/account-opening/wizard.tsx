import * as React from "react";
import "./account-opening.css";
import "./wizard-i18n";
import { cn } from "@/lib/cn";
import { p } from "@/lib/base-path";
import { dateFmt } from "@/lib/format";
import { PublicApiError, messageFor } from "@/lib/api";
import { useWizardDraft } from "@/lib/use-wizard-draft";
import { useUpload, type Upload } from "@/lib/use-upload";
import { usePublishedServices } from "@/lib/use-services";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Input, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select-field";
import { Switch } from "@/components/ui/switch";
import { SelectCard } from "@/components/ui/select-card";
import { Skeleton } from "@/components/ui/skeleton";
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
  type AoContact,
  type AoDocument,
  type AoForm,
  type AoLang,
  type AoPaper,
  type AoQuestion,
  type AoStep,
  type CountryRules,
  type DocumentKind,
  type SignCard,
  type SignStart,
} from "@/lib/account-opening-api";
import {
  STEP_KEYS,
  askOf,
  cleanAnswers,
  emptyAddress,
  papersOf,
  paperWords,
  problemsOn,
  questionsOf,
  say,
  shownAnswer,
  signsAsNamed,
  stepOfPath,
  stepsOf,
  trimmed,
  typedPhone,
  typedRep,
  withBlanks,
  type Ask,
  type Errors,
  type StepKey,
} from "./asked";
import { countryName, type Words } from "./use-words";

/**
 * The Account Opening Form, as five short steps (owner, 18/12/2026: "steps
 * with progress and a review page"). The standard form keeps every field of
 * Smart LS UG's paper one, in the order a company has the answers to hand:
 *
 *   1. Company          country first, then the identity and registrations it calls for
 *   2. Contacts         billing and delivery addresses, the invoice inbox, two contacts
 *   3. Payment          the method, the payment term as a REQUEST, the bank details
 *   4. Signatory        who signs, the place, and the papers section 4 asked for
 *   5. Review and sign  every answer once more, the declaration, the code and the mark
 *
 * ── WHAT IS ASKED IS THE COMPANY'S ────────────────────────────────────────
 *
 * Since 23/12/2026 each company edits its form: fields off, renamed, required
 * or limited to some countries, its own questions and papers. The server sends
 * the form resolved for the applicant's country with that country's rules
 * (`asked.ts` reads it), so nothing below a country is drawn before it is
 * there, and a form that changed while it was being filled in is fetched again
 * and shown with what is new on it.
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

type Uploads = Record<DocumentKind, Upload | undefined>;

export function Wizard({ config, lang, w, formToken, followToken, initial, existingDocuments = [], onSigned }: WizardProps) {
  const draftKey = formToken ? `praxis.ao.${formToken}` : `praxis.ao.f.${followToken}`;
  const [saved, setAnswers, clearDraft] = useWizardDraft<AoAnswers>(draftKey, withBlanks(initial, lang));
  // A draft kept by an older page may miss what has been added to the form since.
  const answers = React.useMemo(() => withBlanks(saved, lang), [saved, lang]);
  const [step, setStep] = React.useState<StepKey>("company");
  const [furthest, setFurthest] = React.useState<StepKey>(initial ? "review" : "company");
  const [errors, setErrors] = React.useState<Errors>({});
  const [notice, setNotice] = React.useState<string | null>(null);
  const [rules, setRules] = React.useState<CountryRules | null>(null);
  const [rulesFailed, setRulesFailed] = React.useState(false);
  const [docs, setDocs] = React.useState<AoDocument[]>(existingDocuments);
  const [uploads, setUploads] = React.useState<Uploads>({});
  const [follow, setFollow] = React.useState<string | null>(followToken || null);
  const startedAt = React.useRef(Date.now());
  const top = React.useRef<HTMLDivElement>(null);

  // The language the applicant reads in is the one the application is in.
  React.useEffect(() => {
    setAnswers((a) => (a.language === lang ? a : { ...a, language: lang }));
  }, [lang, setAnswers]);

  /* ── The form this company asks an applicant from this country ── */
  const country = answers.company.country_code;
  const fetchRules = React.useCallback(
    (code: string) => getCountryRules(followToken ? { follow: followToken } : { form: formToken }, code),
    [formToken, followToken],
  );
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!country) return;
    let alive = true;
    setRulesFailed(false);
    fetchRules(country)
      .then((r) => alive && setRules(r))
      .catch(() => alive && setRulesFailed(true));
    return () => {
      alive = false;
    };
  }, [country, fetchRules, attempt]);
  // The last country's form stays in hand while the next one loads: the papers
  // already picked belong to it, and most of them carry over.
  const form = rules?.form || config.form || null;
  const ready = Boolean(country && rules && rules.country === country);
  const ask = React.useMemo(() => askOf(form, lang), [form, lang]);
  const steps = stepsOf(form);

  const set = React.useCallback((fn: (a: AoAnswers) => AoAnswers) => setAnswers((a) => fn(withBlanks(a, lang))), [setAnswers, lang]);
  const setCompany = (patch: Partial<AoAnswers["company"]>) => set((a) => ({ ...a, company: { ...a.company, ...patch } }));

  // The method picked is one this company offers here.
  const method = answers.payment.method;
  React.useEffect(() => {
    const offered = ready && rules ? rules.form.payment_methods : [];
    if (offered.length && !offered.includes(method)) set((a) => ({ ...a, payment: { ...a.payment, method: offered[0] } }));
  }, [ready, rules, method, set]);

  /* ── The papers: one picker each, sent when the applicant asks for the code ── */
  const report = React.useCallback((key: DocumentKind, upload: Upload | undefined) => setUploads((u) => ({ ...u, [key]: upload })), []);
  const papers = papersOf(form, answers);
  const has = (key: DocumentKind) => docs.some((d) => d.kind === key) || Boolean(uploads[key]?.count);

  const check = (on: StepKey, now: CountryRules | null = rules) => problemsOn(on, { a: answers, form: now?.form || form, rules: now, config, w, has });

  const scrollTop = () => top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  /** Open a step, with the marks it should show. */
  function open(to: StepKey, marks: Errors = {}, why: string | null = null) {
    checked.current = new Set(Object.keys(marks));
    setErrors(marks);
    setNotice(why);
    setStep(to);
    scrollTop();
  }
  /*
   * A marked answer clears the moment it is fixed, not at the next Continue
   * (QA 18/12/2026: "Required" stayed under Country after one was chosen).
   * Only the marks this step's own check made are re-checked; a server's
   * answer stays until the next send, since only the server can lift it.
   */
  const checked = React.useRef<Set<string>>(new Set());
  const picked = Object.values(uploads).map((u) => u?.count || 0).join();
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
    if (Object.keys(e).length) {
      open(step, e);
      return;
    }
    const to = steps[Math.min(steps.indexOf(step) + 1, steps.length - 1)];
    setFurthest((f) => (STEP_KEYS.indexOf(to) > STEP_KEYS.indexOf(f) ? to : f));
    open(to);
  }

  /** The first step that still needs something, opened with its marks. */
  function stoppedBy(now: CountryRules, why: string | null = null): boolean {
    for (const k of stepsOf(now.form)) {
      const e = check(k, now);
      if (!Object.keys(e).length) continue;
      open(k, e, why);
      return true;
    }
    return false;
  }

  /** Save the answers. A form that changed meanwhile is read again, and only what is new on it is asked. */
  async function save(now: CountryRules, pastTheCheck: PastTheCheck, again = false): Promise<{ token: string; form: AoForm }> {
    const body = cleanAnswers(answers, now.form);
    try {
      if (follow) {
        await updateApplication(follow, body, now.form_version);
        return { token: follow, form: now.form };
      }
      const made = await pastTheCheck(() => createApplication(formToken || "", body, startedAt.current, now.form_version));
      setFollow(made.follow_token);
      return { token: made.follow_token, form: now.form };
    } catch (err) {
      if (!(err instanceof PublicApiError)) throw err;
      if (err.code === "FORM_CHANGED" && !again) {
        const fresh = await fetchRules(country);
        setRules(fresh);
        if (!stoppedBy(fresh, w("formChanged"))) return save(fresh, pastTheCheck, true);
        throw new PublicApiError("LOCAL_CHECK", w("formChanged"), 409);
      }
      if (err.fields) {
        const mapped: Errors = {};
        for (const [k, v] of Object.entries(err.fields)) mapped[k.replace(/^answers\./, "")] = Array.isArray(v) ? v[0] : String(v);
        const first = stepsOf(now.form).find((k) => Object.keys(mapped).some((path) => stepOfPath(path, now.form) === k));
        if (first && first !== "review") open(first, mapped);
        else setErrors(mapped);
        checked.current = new Set();
      }
      throw err;
    }
  }

  /** The signatory is the legal representative: their name and position follow. */
  const named = signsAsNamed(form, answers);
  React.useEffect(() => {
    if (!named) return;
    const rep = answers.company.legal_representative;
    const full = [rep.first_name, rep.last_name].filter(Boolean).join(" ").trim();
    if (full !== answers.signatory.full_name || rep.role !== answers.signatory.role) {
      set((a) => ({ ...a, signatory: { ...a.signatory, full_name: full, role: rep.role } }));
    }
  }, [named, answers.company.legal_representative, answers.signatory.full_name, answers.signatory.role, set]);

  const field = (path: string) => errors[path] || null;
  const errorCount = Object.keys(errors).length;
  const own = (on: AoStep) => <OwnQuestions questions={questionsOf(form, on)} a={answers} set={set} lang={lang} w={w} field={field} />;

  return (
    <div ref={top} className="grid scroll-mt-24 gap-6">
      {(form?.documents || []).map((d) => (
        <PaperPicker key={d.key} paper={d} config={config} w={w} report={report} />
      ))}
      <Stepper
        steps={steps.map((k) => ({ key: k, label: w(`steps.${k}`) }))}
        current={steps.indexOf(step)}
        furthest={steps.filter((k) => STEP_KEYS.indexOf(k) <= STEP_KEYS.indexOf(furthest)).length - 1}
        onGoTo={(i) => open(steps[i])}
        label={w("title")}
        counter={`${steps.indexOf(step) + 1} / ${steps.length}`}
      />
      {errorCount ? (
        <p role="alert" className="flex items-start gap-2 rounded-[var(--radius)] border border-[rgb(var(--bad)/0.4)] bg-[rgb(var(--bad)/0.06)] px-4 py-3 text-sm">
          <AlertIcon size={18} className="mt-0.5 shrink-0 text-[rgb(var(--bad))]" />
          {notice || w("fixErrors")}
        </p>
      ) : null}

      <Card padded className="grid gap-6 md:p-8">
        {step === "company" ? (
          <CompanyStep a={answers} rules={ready ? rules : null} config={config} lang={lang} w={w} ask={ask} field={field} setCompany={setCompany}>
            {ready ? own("company") : null}
          </CompanyStep>
        ) : null}
        {country && !ready ? (
          rulesFailed ? (
            <div role="alert" className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-border p-4">
              <p className="text-sm">{w("rulesFailed")}</p>
              <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                {w("tryAgain")}
              </Button>
            </div>
          ) : (
            <div className="grid gap-4" aria-busy="true">
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
              <Skeleton className="h-24" />
            </div>
          )
        ) : step === "contacts" ? (
          <ContactsStep a={answers} set={set} lang={lang} w={w} ask={ask} field={field} config={config}>
            {own("contacts")}
          </ContactsStep>
        ) : step === "payment" ? (
          <PaymentStep a={answers} set={set} lang={lang} w={w} ask={ask} field={field} config={config} methods={form?.payment_methods || config.payment_methods}>
            {own("payment")}
          </PaymentStep>
        ) : step === "documents" ? (
          <DocumentsStep
            a={answers}
            set={set}
            lang={lang}
            w={w}
            ask={ask}
            field={field}
            named={named}
            papers={papers}
            uploads={uploads}
            docs={docs}
            config={config}
            onRemove={async (id) => {
              if (!follow) return;
              await removeDocument(follow, id);
              setDocs((d) => d.filter((x) => x.id !== id));
            }}
          >
            {own("documents")}
          </DocumentsStep>
        ) : step === "review" && rules ? (
          <ReviewAndSign
            a={answers}
            set={set}
            lang={lang}
            w={w}
            ask={ask}
            field={field}
            config={config}
            rules={rules}
            steps={steps}
            papers={papers}
            uploads={uploads}
            docs={docs}
            needsHuman={!follow}
            onEdit={(to) => open(to)}
            prepare={async (report, pastTheCheck) => {
              if (stoppedBy(rules)) throw new PublicApiError("LOCAL_CHECK", w("fixErrors"), 422);
              report("saving");
              const out = await save(rules, pastTheCheck);
              report("uploading");
              for (const d of papersOf(out.form, answers)) {
                const up = uploads[d.key];
                if (!up?.count) continue;
                for (const f of await up.payload()) {
                  const sent = await uploadDocument(out.token, { kind: d.key, filename: f.filename, data_url: f.data_url }, (pct) => up.setProgress(pct));
                  up.setProgress(100, true);
                  setDocs((all) => [...all.filter((x) => d.multiple || x.kind !== d.key), sent]);
                }
                up.reset();
              }
              report("coding");
              return { token: out.token, start: await startSigning(out.token) };
            }}
            onSigned={(reference, token) => {
              clearDraft();
              onSigned({ reference, follow: token });
            }}
          />
        ) : null}

        {step !== "review" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            {/* Nothing to go back to on the first step: a dead button there read as broken. */}
            {steps.indexOf(step) > 0 ? (
              <Button variant="ghost" onClick={() => open(steps[steps.indexOf(step) - 1])}>
                {w("back")}
              </Button>
            ) : (
              <span />
            )}
            <Button onClick={next} disabled={Boolean(country) && !ready}>
              {w("next")}
            </Button>
          </div>
        ) : null}
      </Card>
      <p className="text-center text-xs text-muted-foreground">{w("draftKept")}</p>
    </div>
  );
}

/**
 * One paper's upload, held for the whole visit so a file picked on the papers
 * step is still there on the review page. How many papers there are is the
 * company's choice, so each has its own instance of the engine and hands it up.
 */
function PaperPicker({ paper, config, w, report }: { paper: AoPaper; config: AoConfig; w: Words; report: (key: DocumentKind, upload: Upload | undefined) => void }) {
  const { key, multiple } = paper;
  const upload = useUpload({
    autoStart: false,
    types: config.documents.types,
    extensions: [".pdf", ".jpg", ".jpeg", ".png", ".webp"],
    maxFiles: multiple ? 5 : 1,
    maxTotalBytes: config.documents.max_bytes * (multiple ? 5 : 1),
    messages: { badType: w("docs.badType"), tooMany: w("docs.tooMany"), totalTooBig: w("docs.tooBig"), unreadable: w("docs.unreadable") },
  });
  const latest = React.useRef(upload);
  latest.current = upload;
  React.useEffect(() => {
    report(key, latest.current);
  }, [key, report, upload.items, upload.note]);
  React.useEffect(() => () => report(key, undefined), [key, report]);
  return null;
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
  ask,
}: {
  value: AoAddress;
  onChange: (a: AoAddress) => void;
  w: Words;
  ask: Ask;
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
      {ask.on("address.line2") ? (
        <Input containerClassName="sm:col-span-6" label={ask.label("address.line2", w("company.line2"))} hint={ask.hint("address.line2")} required={ask.required("address.line2")} value={value.line2 || ""} onChange={(e) => up({ line2: e.target.value })} error={field(`${path}.line2`)} maxLength={200} autoComplete="address-line2" />
      ) : null}
      {ask.on("address.postal_code") ? (
        <Input containerClassName="sm:col-span-2" label={ask.label("address.postal_code", w("company.postalCode"))} hint={ask.hint("address.postal_code")} required={ask.required("address.postal_code")} value={value.postal_code || ""} onChange={(e) => up({ postal_code: e.target.value })} error={field(`${path}.postal_code`)} maxLength={20} autoComplete="postal-code" />
      ) : null}
      <Input containerClassName={ask.on("address.postal_code") ? "sm:col-span-4" : "sm:col-span-6"} label={w("company.city")} required value={value.city} onChange={(e) => up({ city: e.target.value })} error={field(`${path}.city`)} maxLength={120} autoComplete="address-level2" />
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
  label,
}: {
  value: string;
  onChange: (code: string) => void;
  label?: string;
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
      label={label || w("company.country")}
      required
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={options}
      error={error}
    />
  );
}

function ContactFields({
  value,
  onChange,
  w,
  field,
  path,
  required,
}: {
  value: AoContact;
  onChange: (c: AoContact) => void;
  w: Words;
  field: (p: string) => string | null;
  path: string;
  required: boolean;
}) {
  const up = (patch: Partial<AoContact>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Input label={w("contacts.name")} required={required} value={value.name} onChange={(e) => up({ name: e.target.value })} error={field(`${path}.name`)} maxLength={160} />
      <Input label={w("contacts.email")} required={required} type="email" value={value.email} onChange={(e) => up({ email: e.target.value })} error={field(`${path}.email`)} maxLength={255} autoComplete="off" />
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

/* ── The company's own questions ─────────────────────────────────────────── */

function OwnQuestions({
  questions,
  a,
  set,
  lang,
  w,
  field,
}: {
  questions: AoQuestion[];
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  field: (p: string) => string | null;
}) {
  if (!questions.length) return null;
  const answer = (id: string, v: string | boolean) => set((x) => ({ ...x, extra: { ...x.extra, [id]: v } }));
  return (
    <Section title={w("more")}>
      <div className="grid gap-4 sm:grid-cols-2">
        {questions.map((q) => (
          <OwnQuestion key={q.id} q={q} value={a.extra[q.id]} onChange={(v) => answer(q.id, v)} lang={lang} w={w} error={field(`extra.${q.id}`)} />
        ))}
      </div>
    </Section>
  );
}

function OwnQuestion({
  q,
  value,
  onChange,
  lang,
  w,
  error,
}: {
  q: AoQuestion;
  value: string | number | boolean | undefined;
  onChange: (v: string | boolean) => void;
  lang: AoLang;
  w: Words;
  error: string | null;
}) {
  const id = `ao-${q.id}`;
  const label = say(q.label, lang);
  const hint = say(q.hint, lang) || (q.required ? null : w("optional"));
  const typed = value === undefined || typeof value === "boolean" ? "" : String(value);
  const wide = "sm:col-span-2";
  if (q.type === "LONG_TEXT") {
    return <Textarea id={id} containerClassName={wide} label={label} hint={hint} required={q.required} value={typed} onChange={(e) => onChange(e.target.value)} error={error} rows={3} maxLength={2000} />;
  }
  if (q.type === "CHOICE") {
    return (
      <Select
        id={id}
        label={label}
        hint={hint}
        required={q.required}
        value={typed}
        onChange={(e) => onChange(e.target.value)}
        options={[{ value: "", label: w("choose") }, ...(q.options || []).map((o) => ({ value: o.id, label: say(o.label, lang) }))]}
        error={error}
      />
    );
  }
  if (q.type === "YES_NO" || q.type === "DATE") {
    const star = q.required ? <span className="ml-1 text-[var(--primary-ink)]" aria-hidden>*</span> : null;
    const below = error ? (
      <p role="alert" className="mt-1.5 text-sm text-[rgb(var(--bad))]">{error}</p>
    ) : hint ? (
      <p className="mt-1.5 text-sm text-muted-foreground">{hint}</p>
    ) : null;
    if (q.type === "DATE") {
      return (
        <div className="min-w-0">
          <label className="field-label" htmlFor={id}>
            <span>{label}</span>
            {star}
          </label>
          <DateField id={id} value={typed} onChange={onChange} placeholder={w("datePlaceholder")} calendarLabel={w("calendar")} inputClassName="field" invalid={Boolean(error)} />
          {below}
        </div>
      );
    }
    return (
      <fieldset className="min-w-0">
        <legend className="field-label">
          <span>{label}</span>
          {star}
        </legend>
        <div className="flex gap-2">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={value === v}
              onClick={() => onChange(v)}
              className={cn(
                "h-11 rounded-[var(--radius)] border px-6 text-sm transition-colors",
                value === v ? "border-[rgb(var(--brand-orange))] bg-[rgb(var(--brand-orange)/0.08)] font-semibold" : "border-border hover:bg-[rgb(var(--ink)/0.04)]",
              )}
            >
              {v ? w("yes") : w("no")}
            </button>
          ))}
        </div>
        {below}
      </fieldset>
    );
  }
  return (
    <Input
      id={id}
      label={label}
      hint={hint}
      required={q.required}
      value={typed}
      onChange={(e) => onChange(e.target.value)}
      inputMode={q.type === "NUMBER" ? "decimal" : undefined}
      error={error}
      maxLength={q.type === "NUMBER" ? 20 : 300}
    />
  );
}

/* ── Step 1: the company ─────────────────────────────────────────────────── */

function CompanyStep({
  a,
  rules,
  config,
  lang,
  w,
  ask,
  field,
  setCompany,
  children,
}: {
  a: AoAnswers;
  rules: CountryRules | null;
  config: AoConfig;
  lang: AoLang;
  w: Words;
  ask: Ask;
  field: (p: string) => string | null;
  setCompany: (patch: Partial<AoAnswers["company"]>) => void;
  children?: React.ReactNode;
}) {
  const c = a.company;
  // In the server's order: the forms people use first, under their short
  // name (SAS, GmbH, SARL), then the country's whole catalogue by name.
  const forms = rules ? rules.legal_forms : [];
  const known = forms.some((f) => f.key === c.legal_form_key);
  const [typing, setTyping] = React.useState(Boolean(c.legal_form && !c.legal_form_key));
  const codeOf = (country: string) => config.countries.find((x) => x.code === country)?.phone;
  const phoneCode = codeOf(c.country_code);
  const optional = (key: string) => ask.hint(key, ask.required(key) ? null : w("optional"));

  function pickCountry(code: string) {
    setTyping(false);
    setCompany({
      country_code: code,
      legal_form: "",
      legal_form_key: "",
      register: { number: c.register.number, authority: c.register.authority },
      registered_address: { ...c.registered_address, country_code: code },
      // A phone not yet typed starts with the country's code.
      ...(typedPhone(c.phone) ? {} : { phone: code && codeOf(code) ? `+${codeOf(code)} ` : "" }),
    });
  }

  const legalForm = { label: ask.label("company.legal_form", w("company.legalForm")), hint: ask.hint("company.legal_form"), required: ask.required("company.legal_form"), error: field("company.legal_form") };
  const registrations = ask.on("company.register.number") || ask.on("company.tax.number");
  const reach = ["company.website", "company.phone", "company.email"].filter(ask.on);

  return (
    <Section title={w("company.title")} hint={w("company.intro")}>
      <CountrySelect value={c.country_code} onChange={pickCountry} w={w} lang={lang} countries={config.countries} label={ask.label("company.country_code", w("company.country"))} error={field("company.country_code")} />
      {rules ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={ask.label("company.legal_name", w("company.legalName"))} hint={ask.hint("company.legal_name")} required value={c.legal_name} onChange={(e) => setCompany({ legal_name: e.target.value })} error={field("company.legal_name")} maxLength={200} autoComplete="organization" />
            {ask.on("company.trade_name") ? (
              <Input label={ask.label("company.trade_name", w("company.tradeName"))} hint={optional("company.trade_name")} required={ask.required("company.trade_name")} value={c.trade_name || ""} onChange={(e) => setCompany({ trade_name: e.target.value })} error={field("company.trade_name")} maxLength={200} />
            ) : null}
            {!ask.on("company.legal_form") ? null : forms.length && !typing ? (
              <Select
                {...legalForm}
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
              />
            ) : (
              <Input {...legalForm} value={c.legal_form} onChange={(e) => setCompany({ legal_form: e.target.value, legal_form_key: "" })} maxLength={120} />
            )}
          </div>

          <div className="grid gap-3">
            <p className="field-label">{ask.label("company.registered_address", w("company.office"))}</p>
            <AddressFields
              value={{ ...c.registered_address, country_code: c.country_code }}
              onChange={(x) => setCompany({ registered_address: { ...x, country_code: c.country_code } })}
              w={w}
              ask={ask}
              field={field}
              path="company.registered_address"
              lang={lang}
              countries={config.countries}
              lockCountry
            />
          </div>

          {registrations ? (
            <div className="grid gap-3">
              <p className="field-label">{w("company.registrations")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {ask.on("company.register.number") ? (
                  <Input
                    label={ask.label("company.register.number", rules.register.label[lang])}
                    hint={optional("company.register.number")}
                    required={ask.required("company.register.number")}
                    value={c.register.number || ""}
                    onChange={(e) => setCompany({ register: { ...c.register, number: e.target.value } })}
                    placeholder={rules.register.placeholder || undefined}
                    error={field("company.register.number")}
                    maxLength={60}
                    className="font-mono"
                  />
                ) : null}
                {rules.register.authority && ask.on("company.register.authority") ? (
                  <Input
                    label={ask.label("company.register.authority", rules.register.authority.label[lang])}
                    hint={optional("company.register.authority")}
                    required={ask.required("company.register.authority")}
                    value={c.register.authority || ""}
                    onChange={(e) => setCompany({ register: { ...c.register, authority: e.target.value } })}
                    placeholder={rules.register.authority.placeholder || undefined}
                    error={field("company.register.authority")}
                    maxLength={160}
                  />
                ) : null}
                {ask.on("company.tax.number") ? (
                  <Input
                    label={ask.label("company.tax.number", rules.tax.label[lang])}
                    hint={optional("company.tax.number")}
                    required={ask.required("company.tax.number")}
                    value={c.tax.number || ""}
                    onChange={(e) => setCompany({ tax: { ...c.tax, number: e.target.value } })}
                    placeholder={rules.tax.placeholder || undefined}
                    error={field("company.tax.number")}
                    maxLength={60}
                    className="font-mono"
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {reach.length ? (
            <div className={cn("grid gap-4", reach.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
              {ask.on("company.website") ? (
                <Input label={ask.label("company.website", w("company.website"))} hint={optional("company.website")} required={ask.required("company.website")} value={c.website || ""} onChange={(e) => setCompany({ website: e.target.value })} error={field("company.website")} maxLength={200} autoComplete="url" />
              ) : null}
              {ask.on("company.phone") ? (
                <Input label={ask.label("company.phone", w("company.phone"))} hint={optional("company.phone")} required={ask.required("company.phone")} type="tel" placeholder={phoneCode ? `+${phoneCode}` : undefined} value={c.phone || ""} onChange={(e) => setCompany({ phone: e.target.value })} error={field("company.phone")} maxLength={40} autoComplete="tel" />
              ) : null}
              {ask.on("company.email") ? (
                <Input label={ask.label("company.email", w("company.email"))} hint={optional("company.email")} required={ask.required("company.email")} type="email" value={c.email || ""} onChange={(e) => setCompany({ email: e.target.value })} error={field("company.email")} maxLength={255} autoComplete="email" />
              ) : null}
            </div>
          ) : null}

          {ask.on("company.legal_representative") ? (
            <div className="grid gap-3">
              <p className="field-label">{ask.label("company.legal_representative", w("company.representative"))}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                {(["first_name", "last_name", "role"] as const).map((k) => (
                  <Input
                    key={k}
                    label={w(k === "first_name" ? "company.firstName" : k === "last_name" ? "company.lastName" : "company.position")}
                    required={ask.required("company.legal_representative")}
                    value={c.legal_representative[k]}
                    onChange={(e) => setCompany({ legal_representative: { ...c.legal_representative, [k]: e.target.value } })}
                    error={field(`company.legal_representative.${k}`)}
                    maxLength={k === "role" ? 120 : 80}
                  />
                ))}
              </div>
              {optional("company.legal_representative") ? <p className="text-sm text-muted-foreground">{optional("company.legal_representative")}</p> : null}
            </div>
          ) : null}
          {children}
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
  ask,
  field,
  config,
  children,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  ask: Ask;
  field: (p: string) => string | null;
  config: AoConfig;
  children?: React.ReactNode;
}) {
  const { services } = usePublishedServices();
  const names = services.map((s) => (lang === "fr" ? s.name_fr || s.name_en : s.name_en || s.name_fr)).filter(Boolean);
  const country = a.company.country_code;
  const toggleService = (name: string) =>
    set((x) => ({ ...x, services: x.services.includes(name) ? x.services.filter((n) => n !== name) : [...x.services, name].slice(0, 20) }));
  const { accounting, operations } = a.contacts;
  const both = ask.on("contacts.accounting") && ask.on("contacts.operations");
  // One person for both: whatever is corrected in one is corrected in the other.
  const [same, setSame] = React.useState(both && Boolean(accounting.name) && operations.name === accounting.name && operations.email === accounting.email);
  const setContacts = (patch: Partial<AoAnswers["contacts"]>) => set((x) => ({ ...x, contacts: { ...x.contacts, ...patch } }));
  // Their own fields come back when only the operations contact is missing.
  const showOperations = !(both && same) || (Boolean(field("contacts.operations.name")) && field("contacts.accounting.name") === null);
  const address = (key: "billing" | "delivery") => (
    <>
      <ToggleRow checked={a[key].same_as_registered} onChange={(v) => set((x) => ({ ...x, [key]: v ? { same_as_registered: true } : { same_as_registered: false, address: x[key].address || emptyAddress(country) } }))} label={w("contacts.sameAsOffice")} />
      {!a[key].same_as_registered ? (
        <AddressFields value={a[key].address || emptyAddress(country)} onChange={(ad) => set((x) => ({ ...x, [key]: { same_as_registered: false, address: ad } }))} w={w} ask={ask} field={field} path={`${key}.address`} lang={lang} countries={config.countries} />
      ) : null}
    </>
  );
  const invoiceEmail = ask.on("invoice_email") ? (
    <Input label={ask.label("invoice_email", w("contacts.invoiceEmail"))} required={ask.required("invoice_email")} type="email" hint={ask.hint("invoice_email", w("contacts.invoiceEmailHint"))} value={a.invoice_email} onChange={(e) => set((x) => ({ ...x, invoice_email: e.target.value }))} error={field("invoice_email")} maxLength={255} containerClassName="sm:max-w-md" />
  ) : null;
  const contactHint = (key: string) => ask.hint(key, ask.required(key) ? null : w("optional"));
  return (
    <>
      {ask.on("billing") ? (
        <Section title={ask.label("billing", w("contacts.billing"))} hint={ask.hint("billing")}>
          {address("billing")}
          {invoiceEmail}
        </Section>
      ) : (
        invoiceEmail
      )}
      {ask.on("delivery") ? (
        <Section title={ask.label("delivery", w("contacts.delivery"))} hint={ask.hint("delivery")}>
          {address("delivery")}
        </Section>
      ) : null}
      {ask.on("contacts.accounting") ? (
        <Section title={ask.label("contacts.accounting", w("contacts.accounting"))} hint={contactHint("contacts.accounting")}>
          <ContactFields value={accounting} onChange={(c) => setContacts(same ? { accounting: c, operations: { ...c } } : { accounting: c })} w={w} field={field} path="contacts.accounting" required={ask.required("contacts.accounting")} />
        </Section>
      ) : null}
      {ask.on("contacts.operations") ? (
        <Section title={ask.label("contacts.operations", w("contacts.operations"))} hint={contactHint("contacts.operations")}>
          {both ? (
            <ToggleRow
              checked={same}
              onChange={(v) => {
                setSame(v);
                setContacts({ operations: v ? { ...accounting } : { name: "", email: "", phone: "" } });
              }}
              label={w("contacts.sameAsAccounting")}
            />
          ) : null}
          {showOperations ? (
            <ContactFields value={operations} onChange={(c) => setContacts({ operations: c })} w={w} field={field} path="contacts.operations" required={ask.required("contacts.operations")} />
          ) : null}
        </Section>
      ) : null}
      {names.length && ask.on("services") ? (
        <Section title={ask.label("services", w("contacts.services"))} hint={ask.hint("services", ask.required("services") ? null : w("contacts.servicesHint"))}>
          <div className="flex flex-wrap gap-2" role="group" aria-label={ask.label("services", w("contacts.services"))}>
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
          {field("services") ? <p role="alert" className="text-sm text-[rgb(var(--bad))]">{field("services")}</p> : null}
        </Section>
      ) : null}
      {ask.on("notes") ? (
        <Textarea label={ask.label("notes", w("contacts.notes"))} hint={ask.hint("notes", ask.required("notes") ? null : w("optional"))} required={ask.required("notes")} value={a.notes || ""} onChange={(e) => set((x) => ({ ...x, notes: e.target.value }))} error={field("notes")} rows={3} maxLength={2000} />
      ) : null}
      {children}
    </>
  );
}

/* ── Step 3: commercial terms and payment ────────────────────────────────── */

function PaymentStep({
  a,
  set,
  lang,
  w,
  ask,
  field,
  config,
  methods,
  children,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  ask: Ask;
  field: (p: string) => string | null;
  config: AoConfig;
  methods: AoConfig["payment_methods"];
  children?: React.ReactNode;
}) {
  const pay = a.payment;
  const up = (patch: Partial<AoAnswers["payment"]>) => set((x) => ({ ...x, payment: { ...x.payment, ...patch } }));
  const ibanTyped = trimmed(pay.iban);
  const ibanGood = ibanTyped && ibanValid(pay.iban || "");
  const asksMethod = ask.on("payment.method");
  const asksTerms = ask.on("payment.terms_days");
  const debit = asksMethod && pay.method === "SEPA_DEBIT";
  const bank = ["payment.iban", "payment.bic", "payment.bank_name"].some(ask.on);
  return (
    <>
      {asksMethod || asksTerms ? (
        <Section title={w("payment.title")}>
          {asksMethod ? (
            <fieldset className="grid gap-3">
              <legend className="field-label mb-2">{ask.label("payment.method", w("payment.method"))}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {methods.map((m) => (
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
          ) : null}
          {asksMethod && pay.method === "OTHER" ? (
            <Input label={w("payment.methodOther")} required value={pay.method_other || ""} onChange={(e) => up({ method_other: e.target.value })} error={field("payment.method_other")} maxLength={120} containerClassName="sm:max-w-md" />
          ) : null}
          {asksTerms ? (
            <div className="grid gap-2 sm:max-w-md">
              <Input
                label={ask.label("payment.terms_days", w("payment.terms"))}
                hint={ask.hint("payment.terms_days", ask.required("payment.terms_days") ? null : w("optional"))}
                required={ask.required("payment.terms_days")}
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
          ) : null}
        </Section>
      ) : null}
      {bank ? (
        <Section title={w("payment.bank")} hint={ask.required("payment.iban") ? null : w("payment.bankHint")}>
          <div className="grid gap-4 sm:grid-cols-2">
            {ask.on("payment.iban") ? (
              <Input
                containerClassName="sm:col-span-2"
                label={ask.label("payment.iban", w("payment.iban"))}
                required={debit || ask.required("payment.iban")}
                value={groupIban(pay.iban || "")}
                onChange={(e) => up({ iban: e.target.value.replace(/\s+/g, "").toUpperCase() })}
                error={field("payment.iban") || (ibanTyped.length > 14 && !ibanGood ? w("payment.ibanBad") : null)}
                hint={ibanGood ? w("payment.ibanOk") : ask.hint("payment.iban")}
                className="font-mono tracking-wide"
                maxLength={42}
                autoComplete="off"
              />
            ) : null}
            {ask.on("payment.bic") ? (
              <Input label={ask.label("payment.bic", w("payment.bic"))} hint={ask.hint("payment.bic")} required={ask.required("payment.bic")} value={pay.bic || ""} onChange={(e) => up({ bic: e.target.value.toUpperCase() })} error={field("payment.bic")} className="font-mono" maxLength={11} autoComplete="off" />
            ) : null}
            {ask.on("payment.bank_name") ? (
              <Input label={ask.label("payment.bank_name", w("payment.bankName"))} hint={ask.hint("payment.bank_name")} required={ask.required("payment.bank_name")} value={pay.bank_name || ""} onChange={(e) => up({ bank_name: e.target.value })} error={field("payment.bank_name")} maxLength={160} />
            ) : null}
          </div>
          {debit && config.sepa ? (
            <div className="rounded-[var(--radius)] border border-border p-4">
              <p className="font-semibold">{w("payment.sepaTitle")}</p>
              <p className="mt-2 text-sm text-muted-foreground">{config.sepa.mandate[lang]}</p>
            </div>
          ) : null}
        </Section>
      ) : null}
      {children}
    </>
  );
}

/* ── Step 4: who signs, and the papers ───────────────────────────────────── */

function DocumentSlot({
  paper,
  lang,
  w,
  upload,
  onFile,
  error,
  onRemove,
}: {
  paper: AoPaper;
  lang: AoLang;
  w: Words;
  upload: Upload | undefined;
  onFile: AoDocument[];
  error?: string | null;
  onRemove: (id: string) => Promise<void>;
}) {
  const { name, hint } = paperWords(paper, lang, w);
  const canPick = upload && (paper.multiple || (upload.count === 0 && onFile.length === 0));
  return (
    <div className={cn("grid gap-3 rounded-[var(--radius)] border p-4", error ? "border-[rgb(var(--bad))]" : "border-border")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-start gap-2 font-semibold">
            <DocumentIcon size={16} className="mt-1 shrink-0 text-muted-foreground" />
            <span>
              {name}
              {paper.required ? <span className="text-xs font-semibold text-[var(--primary-ink)]"> {w("required")}</span> : null}
            </span>
          </p>
          {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
        </div>
        {canPick ? (
          <FilePicker
            accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
            label={name}
            multiple={paper.multiple}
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
                <span className="truncate">{d.name || name}</span>
                <span className="text-xs text-muted-foreground">{w("docs.onFile")}</span>
              </span>
              <button type="button" className="text-sm font-semibold text-primary-ink hover:underline" onClick={() => void onRemove(d.id)}>
                {w("docs.remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {upload ? <UploadList upload={upload} /> : null}
      {error ? <p role="alert" className="text-sm text-[rgb(var(--bad))]">{error}</p> : null}
    </div>
  );
}

function DocumentsStep({
  a,
  set,
  lang,
  w,
  ask,
  field,
  named,
  papers,
  uploads,
  docs,
  config,
  onRemove,
  children,
}: {
  a: AoAnswers;
  set: (fn: (a: AoAnswers) => AoAnswers) => void;
  lang: AoLang;
  w: Words;
  ask: Ask;
  field: (p: string) => string | null;
  /** The signatory is the representative typed on the company page: their name follows. */
  named: boolean;
  papers: AoPaper[];
  uploads: Uploads;
  docs: AoDocument[];
  config: AoConfig;
  onRemove: (id: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const s = a.signatory;
  const up = (patch: Partial<AoAnswers["signatory"]>) => set((x) => ({ ...x, signatory: { ...x.signatory, ...patch } }));
  const mb = `${Math.round(config.documents.max_bytes / (1024 * 1024))} MB`;
  const onCompanyPage = ask.on("company.legal_representative") && typedRep(a);
  return (
    <>
      <Section title={w("signer.title")}>
        <ToggleRow checked={s.is_legal_representative} onChange={(v) => up({ is_legal_representative: v, ...(v ? {} : { full_name: "", role: "" }) })} label={w(onCompanyPage ? "signer.isRep" : "signer.isRepPlain")} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={ask.label("signatory.full_name", w("signer.fullName"))} hint={ask.hint("signatory.full_name")} required value={s.full_name} readOnly={named} onChange={(e) => up({ full_name: e.target.value })} error={field("signatory.full_name")} maxLength={160} autoComplete="name" />
          <Input label={ask.label("signatory.role", w("signer.role"))} hint={ask.hint("signatory.role")} required value={s.role} readOnly={named} onChange={(e) => up({ role: e.target.value })} error={field("signatory.role")} maxLength={120} autoComplete="organization-title" />
          <Input label={ask.label("signatory.email", w("signer.email"))} required type="email" hint={ask.hint("signatory.email", w("signer.emailHint"))} value={s.email} onChange={(e) => up({ email: e.target.value })} error={field("signatory.email")} maxLength={255} autoComplete="email" />
          {ask.on("signatory.phone") ? (
            <Input label={ask.label("signatory.phone", w("signer.phone"))} hint={ask.hint("signatory.phone")} required={ask.required("signatory.phone")} type="tel" value={s.phone || ""} onChange={(e) => up({ phone: e.target.value })} error={field("signatory.phone")} maxLength={40} autoComplete="tel" />
          ) : null}
          {ask.on("place") ? (
            <Input label={ask.label("place", w("signer.place"))} hint={ask.hint("place")} required={ask.required("place")} value={a.place} onChange={(e) => set((x) => ({ ...x, place: e.target.value }))} error={field("place")} maxLength={120} />
          ) : null}
        </div>
      </Section>
      {children}
      {papers.length ? (
        <Section title={w("docs.title")} hint={w("docs.intro", { size: mb })}>
          <div className="grid gap-3">
            {papers.map((d) => (
              <DocumentSlot
                key={d.key}
                paper={d}
                lang={lang}
                w={w}
                upload={uploads[d.key]}
                onFile={docs.filter((x) => x.kind === d.key)}
                error={field(`docs.${d.key}`)}
                onRemove={onRemove}
              />
            ))}
          </div>
        </Section>
      ) : null}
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
/** Runs the call that creates the application once the bot check has passed. */
type PastTheCheck = <T>(create: () => Promise<T>) => Promise<T>;
type Prepare = (report: (p: Phase) => void, pastTheCheck: PastTheCheck) => Promise<{ token: string; start: SignStart }>;

function ReviewAndSign({
  a,
  set,
  lang,
  w,
  ask,
  field,
  config,
  rules,
  steps,
  papers,
  uploads,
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
  ask: Ask;
  field: (p: string) => string | null;
  config: AoConfig;
  rules: CountryRules;
  steps: StepKey[];
  papers: AoPaper[];
  uploads: Uploads;
  docs: AoDocument[];
  /** The application does not exist yet: creating it is behind the bot check. */
  needsHuman: boolean;
  onEdit: (step: StepKey) => void;
  prepare: Prepare;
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
  const contact = (x: AoContact) => [x.name, typedPhone(x.phone), x.email].filter(Boolean).join(", ");
  const docNames = (kind: DocumentKind) =>
    [...docs.filter((d) => d.kind === kind).map((d) => d.name || ""), ...(uploads[kind]?.items || []).filter((i) => i.state !== "error").map((i) => i.name)].filter(Boolean).join(", ");
  /** A row for a field the form asks, under the name the form gave it. */
  const row = (key: string, word: string, value?: string | null) => (ask.on(key) ? <ReviewRow key={key} label={ask.label(key, word)} value={value} /> : null);
  const ownRows = (on: AoStep) => questionsOf(rules.form, on).map((q) => <ReviewRow key={q.id} label={say(q.label, lang)} value={shownAnswer(q, a.extra[q.id], lang, w)} />);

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

  /** What was said about the last press goes with the next step. */
  function goTo(next: Phase, say: string | null = null) {
    setError(null);
    setNote(say);
    setPhase(next);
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
              <Button onClick={() => goTo("mark")} disabled={code.length !== 6}>
                {w("next")}
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  token &&
                  void resendCode(token)
                    .then(() => goTo("code", w("sign.resent")))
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
        <ReviewBlock title={w("steps.company")} onEdit={() => onEdit("company")} w={w}>
          {row("company.legal_name", w("company.legalName"), c.legal_name)}
          {row("company.trade_name", w("company.tradeName"), c.trade_name)}
          {row("company.legal_form", w("company.legalForm"), c.legal_form)}
          {row("company.country_code", w("company.country"), countryName(c.country_code, lang))}
          {row("company.registered_address", w("company.office"), addr({ ...c.registered_address, country_code: c.country_code }))}
          {row("company.register.number", rules.register.label[lang], [c.register.number, ask.on("company.register.authority") ? c.register.authority : ""].filter(Boolean).join(", "))}
          {row("company.tax.number", rules.tax.label[lang], c.tax.number)}
          {row("company.website", w("company.website"), c.website)}
          {row("company.phone", w("company.phone"), typedPhone(c.phone))}
          {row("company.email", w("company.email"), c.email)}
          {row("company.legal_representative", w("company.representative"), [[c.legal_representative.first_name, c.legal_representative.last_name].filter(Boolean).join(" "), c.legal_representative.role].filter(Boolean).join(", "))}
          {ownRows("company")}
        </ReviewBlock>
        {steps.includes("contacts") ? (
          <ReviewBlock title={w("steps.contacts")} onEdit={() => onEdit("contacts")} w={w}>
            {row("billing", w("contacts.billing"), a.billing.same_as_registered ? w("contacts.sameAsOffice") : addr(a.billing.address))}
            {row("delivery", w("contacts.delivery"), a.delivery.same_as_registered ? w("contacts.sameAsOffice") : addr(a.delivery.address))}
            {row("invoice_email", w("contacts.invoiceEmail"), a.invoice_email)}
            {row("contacts.accounting", w("contacts.accounting"), contact(a.contacts.accounting))}
            {row("contacts.operations", w("contacts.operations"), contact(a.contacts.operations))}
            {row("services", w("contacts.services"), a.services.join(", "))}
            {row("notes", w("contacts.notes"), a.notes)}
            {ownRows("contacts")}
          </ReviewBlock>
        ) : null}
        {steps.includes("payment") ? (
          <ReviewBlock title={w("steps.payment")} onEdit={() => onEdit("payment")} w={w}>
            {row("payment.method", w("payment.method"), a.payment.method === "OTHER" ? `${w("payment.methods.OTHER")}: ${a.payment.method_other || ""}` : w(`payment.methods.${a.payment.method}`))}
            {row("payment.terms_days", w("payment.terms"), a.payment.terms_days !== undefined && a.payment.terms_days !== null ? `${a.payment.terms_days} ${w("payment.days")}` : "")}
            {row("payment.iban", w("payment.iban"), a.payment.iban ? groupIban(a.payment.iban) : "")}
            {row("payment.bic", w("payment.bic"), a.payment.bic)}
            {row("payment.bank_name", w("payment.bankName"), a.payment.bank_name)}
            {ownRows("payment")}
          </ReviewBlock>
        ) : null}
        <ReviewBlock title={w("steps.documents")} onEdit={() => onEdit("documents")} w={w}>
          <ReviewRow label={w("signer.title")} value={[a.signatory.full_name, a.signatory.role, a.signatory.email].filter(Boolean).join(", ")} />
          {row("signatory.phone", w("signer.phone"), typedPhone(a.signatory.phone))}
          {row("place", w("signer.place"), a.place)}
          {ownRows("documents")}
          {papers.map((d) => (
            <ReviewRow key={d.key} label={paperWords(d, lang, w).name} value={docNames(d.key) || (d.required ? w("required") : "")} />
          ))}
        </ReviewBlock>
      </div>

      <div className="grid gap-3 rounded-[var(--radius)] border border-border p-4">
        <h4 className="font-semibold">{w("review.declaration")}</h4>
        <p className="text-sm">{declaration}</p>
        {ask.on("payment.method") && a.payment.method === "SEPA_DEBIT" && config.sepa ? <p className="text-sm text-muted-foreground">{config.sepa.mandate[lang]}</p> : null}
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

      {ask.on("stamp") ? (
        <div className="grid gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{ask.label("stamp", w("review.stamp"))}</p>
              <p className="text-sm text-muted-foreground">{ask.hint("stamp", w("review.stampHint"))}</p>
            </div>
            <FilePicker
              accept="image/png,image/jpeg,image/webp"
              label={ask.label("stamp", w("review.stamp"))}
              onPick={(files) => void pickStamp(files)}
              trigger={<span className="inline-flex h-9 items-center rounded-[calc(var(--radius)-2px)] border border-border px-3 text-sm font-semibold hover:bg-[rgb(var(--ink)/0.04)]">{stamp ? w("docs.replace") : w("docs.choose")}</span>}
            />
          </div>
          {stamp ? <img src={stamp} alt={ask.label("stamp", w("review.stamp"))} className="h-20 w-auto max-w-[12rem] object-contain" /> : null}
        </div>
      ) : null}

      {needsHuman ? <HumanCheck action="account-opening" onState={onHuman} /> : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button variant="ghost" onClick={() => onEdit("documents")} disabled={busy}>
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
