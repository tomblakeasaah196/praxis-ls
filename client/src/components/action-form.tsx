/**
 * Interactive action form for the Praxis copilot.
 *
 * Renders a proposed create/post action as a typed form: enum + reference fields
 * become dropdowns (reference options fetched live from the field's list-read),
 * numbers/text/booleans become inputs, and array-of-object fields (line items,
 * narrative sections) render as repeatable rows. Whatever the model extracted
 * pre-fills the form; Confirm submits the edited payload, re-validated server-side.
 *
 * CHECKED AS YOU GO (10/12/2026). Each field is checked when the person leaves
 * it, with `@praxis/shared/rules/ai-payload-check`: the SAME function the server
 * runs on Confirm, so the card never says "Ready" about a value the server will
 * refuse. A problem is printed under its field, and Confirm stays off until
 * there is none. What the server still refuses (a module rule, a room clash)
 * comes back the same way: under the field, or as a notice with the way out.
 */
import * as React from "react";
import {
  fieldProblem,
  notesFromMessages,
  payloadProblems,
  type PayloadSchemaProp,
} from "@praxis/shared/rules/ai-payload-check";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/datetime-field";
import { SearchSelect } from "@/components/ui/search-select";
import { Select } from "@/components/ui/select";
import {
  REPEAT_CHOICES,
  choiceOf,
  choiceRule,
  ruleWords,
} from "@/lib/repeat-choices";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import {
  fetchActionOptions,
  type AiActionRun,
  type AiFieldMeta,
  type AiOption,
} from "@/lib/ai-api";
import { screenLang, tr, trc, trx, tn } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { fieldName, fieldsInWords } from "@/components/ai/words";

const isEmpty = (v: unknown) => v === undefined || v === null || v === "";
// Compact: these sit in a chat card, not on a form.
const inputCls =
  "w-full rounded-lg border border-border bg-background text-foreground px-2 py-1.5 text-sm outline-none focus:border-primary";

type Options = Record<string, AiOption[]>;
type Loading = Record<string, boolean>;

/** Every list-read referenced anywhere in the meta tree (top-level + array rows). */
function collectRefs(meta: Record<string, AiFieldMeta>): string[] {
  const out: string[] = [];
  for (const m of Object.values(meta)) {
    if (m.ref) out.push(m.ref);
    if (m.item_fields) out.push(...collectRefs(m.item_fields));
  }
  return out;
}

/** Coerce a form value to its typed shape for submission. */
function coerce(m: AiFieldMeta, v: unknown): unknown {
  if (m.widget === "number") return Number(v);
  if (m.widget === "boolean") return v === "true" || v === true;
  return v;
}

/**
 * The repeat choices the calendar and task screens offer, built against the
 * record's own start so "Weekly" lands on its weekday. A rule the model wrote
 * that is not one of them (every second week, until a date) is kept and read
 * back as a sentence, never shown as FREQ=… and never silently replaced.
 */
function RepeatSelect({
  id,
  value,
  anchor,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  anchor: string | null;
  onChange: (v: unknown) => void;
  invalid: boolean;
}) {
  const rules = REPEAT_CHOICES.map((k) => ({
    ...k,
    rule: choiceRule(k.value, anchor),
  }));
  const selected = choiceOf(value);
  return (
    <Select
      id={id}
      value={selected}
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        const hit = rules.find((r) => r.value === e.target.value);
        if (hit) onChange(hit.rule);
      }}
      className={cn(inputCls, "h-auto")}
    >
      {rules.map((r) => (
        <option key={r.value} value={r.value}>
          {trc(r.label, "repeat")}
        </option>
      ))}
      {selected === "custom" && (
        <option value="custom">{ruleWords(value)}</option>
      )}
    </Select>
  );
}

/** One scalar field (select / ref-select / boolean / number / text). */
function Field({
  id,
  m,
  value,
  onChange,
  options,
  loading,
  error,
  anchor = null,
  refLabel,
  onRefLabel,
  onBlur,
}: {
  id: string;
  m: AiFieldMeta;
  value: unknown;
  onChange: (v: unknown) => void;
  options: Options;
  loading: Loading;
  /** What is wrong with the value, printed under the control. */
  error?: string;
  /** The record's start, for a repeat rule's weekday. */
  anchor?: string | null;
  /** The picked record's name, once the person has picked one by search. */
  refLabel?: string;
  onRefLabel?: (label: string) => void;
  /** Leaving a typed control checks it. A pick from a list cannot be malformed. */
  onBlur?: () => void;
}) {
  const str = value === undefined || value === null ? "" : String(value);
  const errId = `${id}-error`;
  const label = (
    <label htmlFor={id} className="micro mb-0.5 block text-foreground">
      {m.label}
      {m.required ? <span className="text-destructive"> *</span> : null}
    </label>
  );
  const control = renderControl();
  return (
    <div>
      {label}
      {control}
      {error ? (
        <p id={errId} className="micro mt-0.5 text-bad">
          {serverWords(error)}
        </p>
      ) : null}
    </div>
  );

  function renderControl(): React.ReactNode {
    const aria = {
      "aria-invalid": error ? true : undefined,
      "aria-describedby": error ? errId : undefined,
      onBlur,
    };

    if (m.widget === "select" && m.options && m.options.length) {
      return (
        <Select
          id={id}
          value={str}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputCls, "h-auto")}
          {...aria}
        >
          <option value="">{tr("Select…")}</option>
          {m.options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    }

    // A record: searched on the server as the person types, so client no. 101
    // can be found (the plain dropdown loaded the first 100 and stopped). The
    // first page, fetched when the card opens, names a value the model filled.
    if (m.widget === "select" && m.ref) {
      const ref = m.ref;
      if (loading[ref])
        return (
          <div className="micro px-1 py-1.5 text-muted-foreground">
            {tr("Loading options…")}
          </div>
        );
      const known = (options[ref] || []).find((o) => String(o.value) === str);
      return (
        <SearchSelect
          id={id}
          path={`/ai/options?ref=${encodeURIComponent(ref)}`}
          label={m.label}
          value={refLabel ?? (known ? known.label : str)}
          placeholder={tr("Search…")}
          getKey={(r) => String(r.value)}
          getLabel={(r) => String(r.label)}
          // Any of the assistant's reads can stand behind this, and some search by nothing.
          narrow
          onSelect={(r) => {
            onRefLabel?.(String(r.label));
            onChange(r.value);
          }}
        />
      );
    }

    // A date reads and is typed day first, as on every other screen: the server
    // has said which fields are dates since action-fields.js learned to, and the
    // card drew them as a plain box showing "2026-12-11T10:00" (Praxis AI audit A29).
    if (m.widget === "date") {
      return (
        <DateField
          id={id}
          value={str.slice(0, 10)}
          onChange={(iso) => onChange(iso)}
          {...aria}
        />
      );
    }
    if (m.widget === "datetime") {
      return (
        <DateTimeField
          id={id}
          value={str.slice(0, 16)}
          onChange={(iso) => onChange(iso)}
          {...aria}
        />
      );
    }

    if (m.widget === "recurrence") {
      return (
        <RepeatSelect
          id={id}
          value={str}
          anchor={anchor}
          onChange={onChange}
          invalid={Boolean(error)}
        />
      );
    }

    if (m.widget === "boolean") {
      return (
        <Select
          id={id}
          value={str}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputCls, "h-auto")}
          {...aria}
        >
          <option value="">{tr("Select…")}</option>
          <option value="true">{tr("Yes")}</option>
          <option value="false">{tr("No")}</option>
        </Select>
      );
    }

    return (
      <input
        id={id}
        type={m.widget === "number" ? "number" : "text"}
        value={str}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
        {...aria}
      />
    );
  }
}

/** Repeatable rows for an array-of-objects field (line items, narratives). */
function ArrayField({
  fieldKey,
  m,
  rows,
  setRows,
  options,
  loading,
}: {
  fieldKey: string;
  m: AiFieldMeta;
  rows: Record<string, unknown>[];
  setRows: (rows: Record<string, unknown>[]) => void;
  options: Options;
  loading: Loading;
}) {
  const itemFields = m.item_fields || {};
  const keys = Object.keys(itemFields);
  const setCell = (i: number, f: string, v: unknown) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, [f]: v } : r)));

  return (
    <div>
      <div className="micro mb-0.5 text-foreground">{m.label}</div>
      <div className="space-y-2">
        {rows.map((row, i) => (
          <div
            key={i}
            className="space-y-1.5 rounded-lg border border-border p-2"
          >
            {keys.map((f) => (
              <Field
                key={f}
                id={`${fieldKey}-${i}-${f}`}
                m={itemFields[f]}
                value={row[f]}
                onChange={(v) => setCell(i, f, v)}
                options={options}
                loading={loading}
              />
            ))}
            <button
              type="button"
              onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
              className="micro text-bad hover:underline"
            >
              {tr("Remove")}
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setRows([...rows, {}])}
        className="mt-1.5 micro text-primary-ink hover:underline"
      >
        {tr("+ Add a Line")}
      </button>
    </div>
  );
}

/** A server refusal the card can act on, kept from the last Confirm. */
type Refusal = { code: string; message: string };

export function ActionForm({
  action,
  busy,
  onConfirm,
}: {
  action: AiActionRun;
  busy?: boolean;
  /** Resolve when done; REJECT with the server's error so the card can mark it. */
  onConfirm: (payload: Record<string, unknown>) => void | Promise<unknown>;
}) {
  // Keyed on the RUN, not on `meta`: `action.field_meta || {}` minted a new
  // object every render, so every hook downstream of it re-ran every render. The
  // field set is fixed for the lifetime of a run, which is what the original
  // `[action.action_run_id]` dep was expressing — it just had nothing stable to
  // express it against.
  const lang = screenLang();
  const meta = React.useMemo(
    () => (lang === "fr" ? fieldsInWords(action.action_key, action.field_meta || {}) : action.field_meta || {}),
    [action.action_key, action.field_meta, lang],
  );
  const fields = React.useMemo(() => Object.keys(meta), [meta]);
  const schema = action.schema;
  const props = (schema?.properties || {}) as Record<string, PayloadSchemaProp>;
  const [values, setValues] = React.useState<Record<string, unknown>>(() => ({
    ...(action.payload || {}),
  }));
  const [options, setOptions] = React.useState<Options>({});
  const [loading, setLoading] = React.useState<Loading>({});
  const [refLabels, setRefLabels] = React.useState<Record<string, string>>({});
  // What is wrong, by field. A draft the model got wrong arrives with its
  // problems already stored on the run; they are shown at once, because the
  // person did not type them and would otherwise not know where to look.
  const [notes, setNotes] = React.useState<Record<string, string>>(() =>
    notesFromMessages(action.validation_errors),
  );
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);

  React.useEffect(() => {
    const refs = Array.from(new Set(collectRefs(meta)));
    for (const ref of refs) {
      setLoading((s) => ({ ...s, [ref]: true }));
      fetchActionOptions(ref)
        .then((opts) => setOptions((s) => ({ ...s, [ref]: opts })))
        .catch(() => setOptions((s) => ({ ...s, [ref]: [] })))
        .finally(() => setLoading((s) => ({ ...s, [ref]: false })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action.action_run_id]);

  // Changing a field clears its note at once: the person is fixing it.
  const setVal = (k: string, v: unknown) => {
    setValues((s) => ({ ...s, [k]: v }));
    setNotes((n) => {
      if (!(k in n)) return n;
      const rest = { ...n };
      delete rest[k];
      return rest;
    });
    setRefusal(null);
  };

  // Leaving a field checks it, with the rules Confirm will apply.
  const checkField = (k: string) => {
    const m = meta[k];
    if (!m || m.widget === "array") return;
    const v = isEmpty(values[k]) ? undefined : coerce(m, values[k]);
    const problem = fieldProblem(k, props[k], v, Boolean(m.required));
    setNotes((n) => {
      if (problem) return { ...n, [k]: problem.note };
      if (!(k in n)) return n;
      const rest = { ...n };
      delete rest[k];
      return rest;
    });
  };

  const payload = React.useMemo(
    () => buildPayload(action.payload || {}, fields, meta, values),
    [action.payload, fields, meta, values],
  );
  const problems = React.useMemo(
    () => payloadProblems(schema, payload),
    [schema, payload],
  );

  // Required check only covers scalar fields (arrays/booleans are optional here).
  const missing = fields.filter(
    (f) => meta[f].required && meta[f].widget !== "array" && isEmpty(values[f]),
  );
  const marked = Object.keys(notes).length;

  function submit(extra?: Record<string, unknown>) {
    const body = extra ? { ...payload, ...extra } : payload;
    setRefusal(null);
    Promise.resolve(onConfirm(body)).catch((e: unknown) => {
      if (!(e instanceof ApiError)) return;
      // Only a 422 names fields. A clash's 409 carries the clashing events
      // under the same key, which are not notes about anything typed.
      if (e.status === 422 && e.fields) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(e.fields)) {
          const first = Array.isArray(v) ? v[0] : v;
          if (typeof first === "string" && first) next[k] = first;
        }
        if (Object.keys(next).length) setNotes((n) => ({ ...n, ...next }));
      }
      if (e.code === "CLASH_DETECTED") {
        setRefusal({ code: e.code, message: e.message });
      }
    });
  }

  const anchor =
    typeof values.start_at === "string"
      ? values.start_at
      : typeof values.due_at === "string"
        ? values.due_at
        : null;

  return (
    <div className="mt-2 space-y-2 border-t border-border pt-2">
      {/* No title line: the card around the form already says "Praxis wants
          to …", and the same words twice read as two actions (audit A20). */}
      {fields.map((f) => {
        const m = meta[f];
        if (m.widget === "array") {
          const rows = Array.isArray(values[f])
            ? (values[f] as Record<string, unknown>[])
            : [];
          return (
            <ArrayField
              key={f}
              fieldKey={`${action.action_run_id}-${f}`}
              m={m}
              rows={rows}
              setRows={(r) => setVal(f, r)}
              options={options}
              loading={loading}
            />
          );
        }
        return (
          <Field
            key={f}
            onBlur={() => checkField(f)}
            id={`${action.action_run_id}-${f}`}
            m={m}
            value={values[f]}
            onChange={(v) => setVal(f, v)}
            options={options}
            loading={loading}
            error={notes[f]}
            anchor={anchor}
            refLabel={refLabels[f]}
            onRefLabel={(l) => setRefLabels((s) => ({ ...s, [f]: l }))}
          />
        );
      })}
      {/* Fields the card does not draw (an object, a list of plain values)
          still carry the model's value; a problem with one is named here so it
          is never a silent "nothing happens". */}
      {Object.keys(notes)
        .filter((k) => !meta[k] || meta[k].widget === "array")
        .map((k) => (
          <p key={k} className="micro text-bad">
            {trx("{{label}}: {{value}}", {
              label: meta[k]?.label ?? fieldName(action.action_key, k),
              value: serverWords(notes[k]),
            })}
          </p>
        ))}
      {refusal && refusal.code === "CLASH_DETECTED" && (
        <Callout
          tone="warn"
          title={tr("Already Booked")}
          action={
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              onClick={() => submit({ force: true })}
            >
              {tr("Book it anyway")}
            </Button>
          }
        >
          {serverWords(refusal.message)}
        </Callout>
      )}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="micro text-muted-foreground" aria-live="polite">
          {missing.length
            ? tn(missing.length, "{{n}} required field left", "{{n}} required fields left")
            : marked || problems.length
              ? tr("Fix the marked fields")
              : tr("Ready")}
        </span>
        <Button
          size="sm"
          loading={busy}
          disabled={missing.length > 0 || problems.length > 0}
          onClick={() => submit()}
        >
          {tr("Confirm")}
        </Button>
      </div>
    </div>
  );
}

/**
 * What Confirm sends: the model's draft, with every field the card draws
 * replaced by what the person left in it (typed, emptied fields dropped, empty
 * rows dropped). One function, so the live check and the submit see the same.
 */
function buildPayload(
  draft: Record<string, unknown>,
  fields: string[],
  meta: Record<string, AiFieldMeta>,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...draft };
  for (const f of fields) {
    const m = meta[f];
    if (m.widget === "array") {
      const rows = Array.isArray(values[f])
        ? (values[f] as Record<string, unknown>[])
        : [];
      const itemFields = m.item_fields || {};
      const clean = rows
        .map((row) => {
          const o: Record<string, unknown> = {};
          for (const k of Object.keys(itemFields))
            if (!isEmpty(row[k])) o[k] = coerce(itemFields[k], row[k]);
          return o;
        })
        .filter((o) => Object.keys(o).length > 0);
      if (clean.length) payload[f] = clean;
      else delete payload[f];
      continue;
    }
    const v = values[f];
    if (isEmpty(v)) {
      delete payload[f];
      continue;
    }
    payload[f] = coerce(m, v);
  }
  return payload;
}
