/**
 * The Details panel of the contract editor (14830): every value the wording
 * names, grouped the way a person reads a contract, each with where it came
 * from.
 *
 * ── TYPED HERE, OR READ FROM SOMEWHERE ELSE ───────────────────────────────
 *
 * Most values are not typed on a contract at all. The name and the address
 * come from the employee's file, the RCCM from the company, the weekly hours
 * from the contract defaults. The chip beside each field says which, so a
 * wrong address is fixed where it lives (the file) rather than patched on
 * one contract and wrong on the next.
 *
 * Typing a value here makes it this contract's own ("Typed Here"), and
 * Use File Value puts it back. Nothing typed here writes back to the file.
 *
 * A few values are columns of the contract rather than typed fields (the job
 * title, the dates, the salary, the probation, the notice), because payroll
 * and the expiry watcher read them. `columnPatch` maps those back.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import type { ContractFieldDef, ContractFieldState } from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Textarea } from "@/components/ui/textarea";
import { GROUP_LABEL, GROUP_ORDER, SOURCE_LABEL, fieldName, uiLang } from "./contract-vocab";
import { blank, toNum, type Probation } from "./contract-model";

function SourceChip({ state, typed }: { state: ContractFieldState | undefined; typed: boolean }) {
  const source = typed ? "contract" : state?.source;
  if (!source) return <Pill tone="warn">{tr("Missing")}</Pill>;
  return <Pill tone={source === "contract" ? "blue" : "mute"}>{tr(SOURCE_LABEL[source])}</Pill>;
}

/** One field's input, by its type. */
function FieldInput({
  def,
  name,
  value,
  placeholder,
  disabled,
  currency,
  onChange,
  onCurrency,
  onFocus,
  ...aria
}: {
  def: ContractFieldDef;
  /** The field's name, for the number inside a composite control. */
  name: string;
  /** What `Field` passes its control: the id its label points at, and the
   *  label and description ids. Put on the control that takes the value. */
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  value: unknown;
  placeholder?: string;
  disabled: boolean;
  currency: string;
  onChange: (v: unknown) => void;
  onCurrency: (c: string) => void;
  onFocus: () => void;
}) {
  const str = blank(value) ? "" : String(value);
  switch (def.type) {
    case "markdown":
      return (
        <Textarea
          {...aria}
          rows={6}
          value={str}
          disabled={disabled}
          placeholder={placeholder}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "date":
      return <DateField {...aria} value={str.slice(0, 10)} disabled={disabled} onChange={(iso) => onChange(iso)} />;
    case "money":
      return (
        <div className="flex gap-2">
          <Input
            aria-label={name}
            {...aria}
            type="number"
            min="0"
            inputMode="decimal"
            className="num flex-1 text-right"
            value={str}
            disabled={disabled}
            placeholder={placeholder}
            onFocus={onFocus}
            onChange={(e) => onChange(e.target.value)}
          />
          <Select
            aria-label={tr("Currency")}
            className="w-24"
            value={currency}
            disabled={disabled}
            onChange={(e) => onCurrency(e.target.value)}
          >
            <option value="XAF">XAF</option>
            <option value="EUR">EUR</option>
            <option value="USD">USD</option>
          </Select>
        </div>
      );
    case "probation": {
      const p = (value && typeof value === "object" ? value : { amount: null, unit: "months" }) as Probation;
      return (
        <div className="flex gap-2">
          <Input
            aria-label={name}
            {...aria}
            type="number"
            min="0"
            max={p.unit === "days" ? 365 : 24}
            inputMode="numeric"
            className="num flex-1 text-right"
            value={p.amount == null ? "" : String(p.amount)}
            disabled={disabled}
            placeholder={placeholder}
            onFocus={onFocus}
            onChange={(e) => onChange({ ...p, amount: toNum(e.target.value) })}
          />
          <Select
            aria-label={tr("Unit")}
            className="w-28"
            value={p.unit}
            disabled={disabled}
            onChange={(e) => onChange({ ...p, unit: e.target.value as Probation["unit"] })}
          >
            <option value="months">{tr("Months")}</option>
            <option value="days">{tr("Days")}</option>
          </Select>
        </div>
      );
    }
    case "days":
    case "integer":
    case "decimal":
      return (
        <div className="flex items-center gap-2">
          <Input
            aria-label={name}
            {...aria}
            type="number"
            min="0"
            step={def.type === "decimal" ? "0.5" : "1"}
            inputMode={def.type === "decimal" ? "decimal" : "numeric"}
            className="num flex-1 text-right"
            value={str}
            disabled={disabled}
            placeholder={placeholder}
            onFocus={onFocus}
            onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
          />
          {def.type === "days" && <span className="text-sm text-muted-foreground">{tr("Days")}</span>}
        </div>
      );
    case "select":
      return (
        <Select {...aria} value={str} disabled={disabled} onFocus={onFocus} onChange={(e) => onChange(e.target.value)}>
          {(def.options || []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label[uiLang()] || o.label.en}
            </option>
          ))}
        </Select>
      );
    default:
      return (
        <Input
          {...aria}
          value={str}
          disabled={disabled}
          placeholder={placeholder}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

export function FieldsPanel({
  catalog,
  states,
  typed,
  onSet,
  onReset,
  editable,
  currency,
  onCurrency,
  onFocusField,
  asked,
  draftField,
  drafting,
  onDraft,
}: {
  catalog: ContractFieldDef[];
  /** Every field as the server last resolved it. */
  states: ContractFieldState[];
  /** What the operator has typed on this contract, by key. */
  typed: Record<string, unknown>;
  onSet: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
  /** Whether a field may be changed: false for the whole panel once issued. */
  editable: (def: ContractFieldDef) => boolean;
  currency: string;
  onCurrency: (c: string) => void;
  onFocusField: (key: string | null) => void;
  /** The boxes a refused Issue still needs (PPL-18): each says so until it is filled. */
  asked?: ReadonlySet<string | null | undefined>;
  /** The field a model may draft on this kind of contract. */
  draftField?: string;
  drafting: boolean;
  onDraft: () => void;
}) {
  const byKey = React.useMemo(() => new Map(catalog.map((f) => [f.key, f])), [catalog]);
  const groups = React.useMemo(() => {
    const shown = states.filter((s) => s.shown && byKey.has(s.key));
    return GROUP_ORDER.map((g) => ({
      g,
      rows: shown.filter((s) => byKey.get(s.key)?.group === g),
    })).filter((x) => x.rows.length);
  }, [states, byKey]);

  return (
    <div className="flex flex-col gap-6">
      {groups.map(({ g, rows }) => (
        <fieldset key={g} className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">{tr(GROUP_LABEL[g] || g)}</legend>
          {rows.map((state) => {
            const def = byKey.get(state.key)!;
            const isTyped = Object.prototype.hasOwnProperty.call(typed, def.key);
            // Pay, for a role that does not see it: neither shown nor typed over.
            const canEdit = !state.hidden && !def.computed && editable(def);
            const value = isTyped ? typed[def.key] : state.raw;
            // A value read from elsewhere shows as that value, so editing it
            // starts from what prints. Once typed, the chip says so.
            const fromElsewhere = !isTyped && state.source && state.source !== "contract";
            const name = fieldName(def, def.key);
            return (
              <div key={def.key} data-field={def.key} className="flex flex-col gap-1.5">
                <Field
                  error={canEdit && blank(value) && asked?.has(def.key) ? tr("Fill this in to issue the contract") : undefined}
                  label={
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span>{name}</span>
                      {!state.hidden && <SourceChip state={state} typed={isTyped && !blank(typed[def.key])} />}
                    </span>
                  }
                >
                  {canEdit ? (
                    <FieldInput
                      def={def}
                      name={name}
                      value={value}
                      placeholder={fromElsewhere ? undefined : tr("Not set")}
                      disabled={false}
                      currency={currency}
                      onChange={(v) => onSet(def.key, v)}
                      onCurrency={onCurrency}
                      onFocus={() => onFocusField(def.key)}
                    />
                  ) : (
                    <div className="min-h-9 rounded-[10px] border border-dashed px-3 py-2 text-[13px]">
                      {state.text ? (
                        <span className="whitespace-pre-line">{state.text}</span>
                      ) : (
                        <span className="text-muted-foreground">{state.hidden ? tr("Hidden for your role") : tr("Not set")}</span>
                      )}
                    </div>
                  )}
                </Field>
                {canEdit && (draftField === def.key || (isTyped && !def.column && state.source !== null)) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {draftField === def.key && (
                      <Button size="sm" variant="outline" icon={null} loading={drafting} onClick={onDraft}>
                        {blank(value) ? tr("Draft with AI") : tr("Improve with AI")}
                      </Button>
                    )}
                    {isTyped && !def.column && state.source !== null && (
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => onReset(def.key)}
                      >
                        {tr("Use File Value")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
