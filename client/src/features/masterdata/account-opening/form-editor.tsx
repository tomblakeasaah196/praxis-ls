/**
 * Clients › Account Opening Form › Form: what one company asks a company that
 * wants an account (owner, 23/12/2026: "default is what we currently have, then
 * any tenant can reduce", rename, and add their own).
 *
 * ── ONE LIST, THE FORM'S OWN ────────────────────────────────────────────────
 *
 * It reads like the form it edits, page by page: a switch takes a line off, a
 * tick makes it required, and pressing its name opens the rest. Nothing reaches
 * an applicant until Publish Form; what is published is asked of applications
 * from then on, and those already signed keep the form they were signed on.
 *
 * The papers the company's document list wants before a client is active, and
 * the form does not ask for, are offered at the top of the papers: that is how
 * a Cameroonian company's ACF gets on the form in one press.
 */
import * as React from "react";
import { tr, tv, currentLocale, trc } from "@/lib/i18n";
import { clientApplication, type AccountOpeningItem, type AccountOpeningQuestionLayout, type AccountOpeningQuestionType, type AccountOpeningStep, type ClientApplicationPaymentMethod } from "@shared";
import * as api from "@/lib/client-applications-api";
import { ApiError } from "@/lib/api-client";
import { dateFmt } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { useResource, errMsg } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownItem, DropdownLabel, DropdownMenu } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { MoreMenu } from "@/components/ui/more-menu";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { PlusIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { Line, WordsGrid } from "./form-line";
import { FormPreview } from "./form-preview";
import { placeNames } from "./form-words";
import {
  asType,
  countriesOf,
  documentFrom,
  draftOf,
  layoutOf,
  lineOf,
  moved,
  nameOf,
  newOption,
  newQuestion,
  notOnForm,
  sameLayout,
  standard,
  standardDocument,
  type Draft,
} from "./form-layout";
import { serverWords } from "@/lib/server-words";

/** The pages, as this screen names them. The papers have a list of their own. */
const PAGES: { step: AccountOpeningStep; title: string }[] = [
  { step: "company", title: "Company" },
  { step: "contacts", title: "Addresses and Contacts" },
  { step: "payment", title: "Payment" },
  { step: "documents", title: "Signatory" },
];

const QUESTION_TYPE: Record<AccountOpeningQuestionType, string> = {
  TEXT: "Short Text",
  LONG_TEXT: "Long Text",
  NUMBER: "Number",
  DATE: "Date",
  YES_NO: "Yes or No",
  CHOICE: "One of Several",
};

const METHOD: Record<ClientApplicationPaymentMethod, string> = {
  TRANSFER: "Bank Transfer",
  SEPA_DEBIT: "SEPA Direct Debit",
  PREPAYMENT: "Prepayment",
  OTHER: "Other",
};

/** One card, a thin line between its rows: thirty lines have to read as one form. */
const LIST = "divide-y overflow-hidden rounded-lg border bg-card";

const companyName = (c: { trading_name: string | null; legal_name: string }) => c.trading_name || c.legal_name;

export function FormEditor({
  form,
  others,
  onPublished,
  onDirty,
}: {
  form: api.CompanyForm;
  /** The other companies that changed their form, to start from one of theirs. */
  others: api.CompanyForm[];
  onPublished: () => void;
  /** Changes not published yet: leaving asks first. */
  onDirty: (dirty: boolean) => void;
}) {
  const loaded = useResource(() => api.formEditor(form.entity_id), [form.entity_id], { fresh: true });
  const [published, setPublished] = React.useState<api.FormEditorData | null>(null);
  const [round, setRound] = React.useState(0);
  const data = published || loaded.data;
  if (loaded.error && !data) {
    return <ErrorState message={loaded.error} action={<Button size="sm" variant="outline" onClick={loaded.reload}>{tr("Try Again")}</Button>} />;
  }
  if (!data) return <LoadingRow label={tr("Loading…")} />;
  const show = (next: api.FormEditorData) => {
    setPublished(next);
    setRound((n) => n + 1);
  };
  return (
    <Editor
      key={round}
      data={data}
      others={others}
      onDirty={onDirty}
      onPublished={(next) => {
        show(next);
        onPublished();
      }}
      onReload={async () => show(await api.formEditor(form.entity_id))}
    />
  );
}

function Editor({
  data,
  others,
  onDirty,
  onPublished,
  onReload,
}: {
  data: api.FormEditorData;
  others: api.CompanyForm[];
  onDirty: (dirty: boolean) => void;
  onPublished: (next: api.FormEditorData) => void;
  onReload: () => Promise<void>;
}) {
  const toast = useToast();
  const canEdit = useCan("MOD-03")("edit");
  const lang: api.FormLanguage = currentLocale().startsWith("fr") ? "fr" : "en";
  const saved = React.useMemo(() => layoutOf(draftOf(data.layout)), [data.layout]);
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(data.layout));
  const [view, setView] = React.useState<"edit" | "preview">("edit");
  const [country, setCountry] = React.useState(data.company?.country_code || "CM");
  const [previewLang, setPreviewLang] = React.useState<api.FormLanguage>(lang);
  const [openLine, setOpenLine] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<{ line: string | null; message: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [conflict, setConflict] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const layout = React.useMemo(() => layoutOf(draft), [draft]);
  const dirty = !sameLayout(layout, saved);
  React.useEffect(() => onDirty(dirty), [dirty, onDirty]);
  React.useEffect(() => () => onDirty(false), [onDirty]);

  function change(fn: (d: Draft) => Draft) {
    setDraft(fn);
    setProblem(null);
  }
  const toggle = (line: string) => setOpenLine((x) => (x === line ? null : line));
  const problemOn = (line: string) => (problem && problem.line === line ? problem.message : null);

  async function publish() {
    setError(null);
    const parsed = clientApplication.formLayout.safeParse(layout);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const line = lineOf(issue.path, layout);
      setView("edit");
      setOpenLine(line);
      setProblem({ line, message: serverWords(issue.message) });
      return;
    }
    setBusy(true);
    try {
      const next = await api.publishForm(data.entity_id, layout, data.version);
      toast.success(tr("Form published"));
      onPublished(next);
    } catch (e) {
      if (e instanceof ApiError && e.code === "FORM_CHANGED") setConflict(true);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function copyFrom(other: api.CompanyForm) {
    setError(null);
    setBusy(true);
    try {
      const theirs = await api.formEditor(other.entity_id);
      change(() => draftOf(theirs.layout));
      setOpenLine(null);
      toast.success(tv("{{company}}'s form is copied here. Publish it to use it.", { company: companyName(other) }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  /* ── Lines ── */
  const setField = (key: string, item: AccountOpeningItem) => change((d) => ({ ...d, fields: { ...d.fields, [key]: item } }));
  const setQuestion = (id: string, next: AccountOpeningQuestionLayout) => change((d) => ({ ...d, questions: d.questions.map((q) => (q.id === id ? next : q)) }));
  const setDocument = (key: string, item: AccountOpeningItem & { type_id?: string | null }) =>
    change((d) => ({ ...d, documents: d.documents.map((x) => (x.key === key ? { ...x, ...item } : x)) }));

  function addQuestion(step: AccountOpeningStep) {
    const q = newQuestion(step);
    change((d) => ({ ...d, questions: [...d.questions, q] }));
    setOpenLine(q.id);
  }
  function addDocument(type: api.DocumentType | null) {
    const doc = documentFrom(type, lang);
    // Before "Other Documents", which reads as the end of the list.
    change((d) => {
      const at = d.documents.findIndex((x) => x.key === "OTHER");
      return { ...d, documents: at < 0 ? [...d.documents, doc] : [...d.documents.slice(0, at), doc, ...d.documents.slice(at)] };
    });
    setOpenLine(type ? null : doc.key);
  }

  const order = (canUp: boolean, canDown: boolean, move: (by: 1 | -1) => void, remove?: () => void) => (
    <>
      <Button size="sm" variant="ghost" disabled={!canUp} onClick={() => move(-1)}>
        {tr("Move Up")}
      </Button>
      <Button size="sm" variant="ghost" disabled={!canDown} onClick={() => move(1)}>
        {tr("Move Down")}
      </Button>
      {/* @access:open takes the line off the form on screen; nothing is written until Publish Form, which asks */}
      {remove ? (
        <Button size="sm" variant="ghost" className="text-[rgb(var(--bad))]" onClick={remove}>
          {tr("Remove")}
        </Button>
      ) : null}
    </>
  );

  function fieldLine(f: (typeof standard.FIELDS)[number]) {
    const item = draft.fields[f.key] || {};
    const byCountry = f.required === "COUNTRY";
    return (
      <Line
        key={f.key}
        item={item}
        name={nameOf(item, f.label, lang)}
        standard={f.label}
        lang={lang}
        locked={f.locked}
        required={f.always ? null : typeof item.required === "boolean" ? item.required : f.required || false}
        open={openLine === f.key}
        onOpen={() => toggle(f.key)}
        onChange={(next) => setField(f.key, next)}
        problem={problemOn(f.key)}
        nameAbout={byCountry ? tr("The client's country names it: RCCM in Cameroon, SIRET in France, Handelsregister in Germany. A name written here replaces all of them.") : undefined}
      >
        {byCountry && typeof item.required === "boolean" ? (
          <Button size="sm" variant="outline" onClick={() => setField(f.key, { ...item, required: undefined })}>
            {tr("Let the Country Decide If It Is Required")}
          </Button>
        ) : null}
        {f.key === "payment.method" ? (
          <MethodChoice value={draft.payment_methods} sepa={data.sepa} onChange={(payment_methods) => change((d) => ({ ...d, payment_methods }))} />
        ) : null}
      </Line>
    );
  }

  function questionLine(q: AccountOpeningQuestionLayout, among: AccountOpeningQuestionLayout[]) {
    const at = among.indexOf(q);
    const move = (by: 1 | -1) =>
      change((d) => ({ ...d, questions: moved(d.questions, d.questions.indexOf(q), d.questions.indexOf(among[at + by])) }));
    return (
      <Line
        key={q.id}
        item={q}
        name={nameOf(q, null, lang)}
        standard={null}
        lang={lang}
        required={Boolean(q.required)}
        open={openLine === q.id}
        onOpen={() => toggle(q.id)}
        onChange={(next) => setQuestion(q.id, { ...q, ...next, label: next.label || {} })}
        problem={problemOn(q.id)}
        note={trc(QUESTION_TYPE[q.type], "kind")}
        nameLabel={tr("Question")}
        actions={order(at > 0, at < among.length - 1, move, () => change((d) => ({ ...d, questions: d.questions.filter((x) => x.id !== q.id) })))}
      >
        <Field label={trc("Answer", "noun")} className="max-w-xs">
          <Select value={q.type} onChange={(e) => setQuestion(q.id, asType(q, e.target.value as AccountOpeningQuestionType))}>
            {standard.QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {trc(QUESTION_TYPE[t], "kind")}
              </option>
            ))}
          </Select>
        </Field>
        {q.type === "CHOICE" ? <Choices q={q} onChange={(options) => setQuestion(q.id, { ...q, options })} /> : null}
      </Line>
    );
  }

  const extra = notOnForm(draft, data.document_types);
  // Offered up front only where it is the company's own country's paper: the ACF
  // is Cameroon's, and a German company finds it under Add a Paper if it wants it.
  const home = data.company?.country_code || null;
  const wanted = extra.filter((t) => (t.required_for_activation || t.is_required) && (!home || standard.inCountries(countriesOf(t), home)));
  const full = draft.documents.filter((d) => !standardDocument(d.key)).length >= standard.MAX_DOCUMENTS;

  function documentLine(d: Draft["documents"][number], at: number) {
    const std = standardDocument(d.key);
    const own = !std;
    return (
      <Line
        key={d.key}
        item={d}
        name={nameOf(d, std ? std.label : null, lang)}
        standard={std ? std.label : null}
        lang={lang}
        required={typeof d.required === "boolean" ? d.required : std ? std.required : true}
        open={openLine === d.key}
        onOpen={() => toggle(d.key)}
        onChange={(next) => setDocument(d.key, next)}
        problem={problemOn(d.key)}
        note={std?.when ? tr("When somebody else signs") : undefined}
        nameAbout={
          std?.names
            ? tv("Already named by country: {{names}}. A name written here replaces all of them.", { names: std.names.map((n) => `${placeNames(n.countries)}: ${n.label[lang]}`).join("; ") })
            : undefined
        }
        actions={order(
          at > 0,
          at < draft.documents.length - 1,
          (by) => change((x) => ({ ...x, documents: moved(x.documents, at, at + by) })),
          own ? () => change((x) => ({ ...x, documents: x.documents.filter((y) => y.key !== d.key) })) : undefined,
        )}
      >
        {own ? (
          <Field label={tr("Filed Under")} className="max-w-xs" about={tr("The entry of your document list it is filed under on the client. That is what ticks it off their Compliance tab.")}>
            <Select value={d.type_id || ""} onChange={(e) => setDocument(d.key, { ...d, type_id: e.target.value || null })}>
              <option value="">{tr("Other Documents")}</option>
              {data.document_types.map((t) => (
                <option key={t.document_type_id} value={t.document_type_id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </Line>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "edit", label: tr("Edit") },
            { value: "preview", label: tr("Preview") },
          ]}
          label={trc("View", "mode")}
        />
        <MoreMenu label={tr("Form actions")} disabled={busy}>
          {/* @access:open changes the form on screen; nothing is written until Publish Form, which asks */}
          <DropdownItem
            disabled={sameLayout(layout, {})}
            onSelect={() => {
              change(() => draftOf({}));
              setOpenLine(null);
            }}
          >
            {tr("Restore the Standard Form")}
          </DropdownItem>
          {others.length ? <DropdownLabel>{tr("Copy From")}</DropdownLabel> : null}
          {others.map((o) => (
            <DropdownItem key={o.entity_id} onSelect={() => void copyFrom(o)}>
              {companyName(o)}
            </DropdownItem>
          ))}
        </MoreMenu>
      </div>

      {conflict ? (
        <Callout
          tone="warn"
          title={tr("This form was published by someone else")}
          action={
            <Button size="sm" variant="outline" onClick={() => void onReload()}>
              {tr("Load Their Form")}
            </Button>
          }
        >
          {tr("Load it to see what they changed, then make your changes again.")}
        </Callout>
      ) : null}
      {error ? <Callout tone="bad">{error}</Callout> : null}
      {problem && !problem.line ? <Callout tone="bad">{problem.message}</Callout> : null}

      {view === "preview" ? (
        <FormPreview layout={layout} sepa={data.sepa} country={country} onCountry={setCountry} lang={previewLang} onLang={setPreviewLang} />
      ) : (
        <>
          {PAGES.map(({ step, title }) => {
            const questions = draft.questions.filter((q) => q.step === step);
            return (
              <section key={step} aria-label={tr(title)} className="space-y-2">
                <h3 className="text-sm font-semibold">{tr(title)}</h3>
                <ul className={LIST}>
                  {standard.FIELDS.filter((f) => f.step === step).map(fieldLine)}
                  {questions.map((q) => questionLine(q, questions))}
                </ul>
                {draft.questions.length < standard.MAX_QUESTIONS ? (
                  // @access:open adds a line to the form on screen; nothing is written until Publish Form, which asks
                  <Button size="sm" variant="ghost" onClick={() => addQuestion(step)}>
                    <PlusIcon width={15} height={15} />
                    {tr("Add a Question")}
                  </Button>
                ) : null}
              </section>
            );
          })}
          <section aria-label={tr("Papers")} className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <span>{tr("Papers")}</span>
              <InfoHint label={tr("About the papers")}>
                {tr("What the applicant must attach. A paper your document list wants and the form does not ask for never blocks an approval: it stays listed on the client to collect.")}
              </InfoHint>
            </h3>
            {wanted.length && !full ? (
              <Callout tone="info" title={tr("Also on your document list for new clients")}>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {wanted.map((t) => (
                    <li key={t.document_type_id}>
                      <Button size="sm" variant="outline" onClick={() => addDocument(t)}>
                        <PlusIcon width={15} height={15} />
                        {standard.KNOWN_DOCUMENTS[t.code]?.label[lang] || t.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Callout>
            ) : null}
            <ul className={LIST}>{draft.documents.map(documentLine)}</ul>
            {full ? null : (
              <DropdownMenu
                align="start"
                trigger={
                  // @access:open adds a paper to the form on screen; nothing is written until Publish Form, which asks
                  <Button size="sm" variant="ghost">
                    <PlusIcon width={15} height={15} />
                    {tr("Add a Paper")}
                  </Button>
                }
              >
                {extra.length ? <DropdownLabel>{tr("From Your Document List")}</DropdownLabel> : null}
                {extra.map((t) => (
                  <DropdownItem key={t.document_type_id} onSelect={() => addDocument(t)}>
                    {standard.KNOWN_DOCUMENTS[t.code]?.label[lang] || t.name}
                  </DropdownItem>
                ))}
                <DropdownItem onSelect={() => addDocument(null)}>{tr("Another Paper")}</DropdownItem>
              </DropdownMenu>
            )}
          </section>
        </>
      )}

      <div className="sticky -bottom-5 -mx-6 !-mb-5 flex flex-wrap items-center justify-between gap-3 border-t bg-background px-6 py-3">
        <p className="micro" role="status">
          {dirty
            ? tr("Changes not published yet")
            : data.updated_at
              ? tv("Published on {{date}} by {{name}}", { date: dateFmt(data.updated_at), name: data.updated_by || tr("a colleague") })
              : tr("The standard form")}
        </p>
        <div className="flex gap-2">
          {dirty ? (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                change(() => draftOf(data.layout));
                setOpenLine(null);
                setError(null);
              }}
            >
              {tr("Discard Changes")}
            </Button>
          ) : null}
          {canEdit ? (
            <Button onClick={() => void publish()} disabled={!dirty || busy || conflict}>
              {tr("Publish Form")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Which ways of paying an applicant may pick. The last one stays. */
function MethodChoice({
  value,
  sepa,
  onChange,
}: {
  value: ClientApplicationPaymentMethod[] | null;
  sepa: boolean;
  onChange: (next: ClientApplicationPaymentMethod[] | null) => void;
}) {
  const all = clientApplication.PAYMENT_METHODS;
  const picked = value || [...all];
  return (
    <div role="group" aria-label={tr("Offered")} className="space-y-1.5">
      <p className="text-sm font-medium">{tr("Offered")}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {all.map((m) => (
          <Checkbox
            key={m}
            checked={picked.includes(m)}
            disabled={picked.length === 1 && picked[0] === m}
            label={tr(METHOD[m])}
            about={m === "SEPA_DEBIT" && !sepa ? tr("Offered once the SEPA creditor ID is filled in under Settings.") : undefined}
            onCheckedChange={(on) => onChange(all.filter((x) => (x === m ? on : picked.includes(x))))}
          />
        ))}
      </div>
    </div>
  );
}

function Choices({ q, onChange }: { q: AccountOpeningQuestionLayout; onChange: (next: NonNullable<AccountOpeningQuestionLayout["options"]>) => void }) {
  const options = q.options || [];
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{tr("Choices")}</p>
      <ol className="space-y-2">
        {options.map((o, i) => (
          <li key={o.id} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <WordsGrid hideLabel label={tv("Choice {{n}}", { n: i + 1 })} value={o.label} onChange={(label) => onChange(options.map((x) => (x.id === o.id ? { ...x, label } : x)))} />
            </div>
            {/* @access:open takes a choice off this question; nothing is written until Publish Form, which asks */}
            <Button size="sm" variant="ghost" disabled={options.length <= 2} aria-label={tv("Remove choice {{n}}", { n: i + 1 })} onClick={() => onChange(options.filter((x) => x.id !== o.id))}>
              {tr("Remove")}
            </Button>
          </li>
        ))}
      </ol>
      {options.length < standard.MAX_OPTIONS ? (
        // @access:open adds a choice to this question; nothing is written until Publish Form, which asks
        <Button size="sm" variant="outline" onClick={() => onChange([...options, newOption()])}>
          {tr("Add a Choice")}
        </Button>
      ) : null}
    </div>
  );
}

