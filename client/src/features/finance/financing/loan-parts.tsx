/**
 * The parts of a loan a person fills in as rows: its fees, the bank's own
 * repayment table, the files that used it, and who is reminded and when. The
 * loan form and the loan's own page use the same ones.
 */
import * as React from "react";
import { financing, loan as rules } from "@praxis/shared";
import { AmountInput } from "@/components/amount-input";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { PlusIcon, TrashIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { usePrompt } from "@/components/ui/use-prompt";
import { money } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/financing-api";
import { newFee, readPasted, type Errors, type FeeRow, type FileRow, type LineRow, type ReminderRow } from "./loan-form-model";
import { EVERY_WORDS, feeName, reminderLine } from "./loan-words";

/** A message under a group of rows, for what no single box can say. */
export function GroupError({ children }: { children?: string }) {
  return children ? <p role="alert" data-invalid="" className="text-sm text-destructive">{tr(children)}</p> : null;
}

type AccountRow = { code: string; name: string; name_fr?: string | null };
const accountName = (r: Record<string, unknown>) => {
  const a = r as unknown as AccountRow;
  return `${a.code} · ${localName(a.name, a.name_fr)}`;
};

/** An account of the chart that takes entries, or with `heading` one that may add up others. `only` keeps to one class, `starts` to codes that begin so. `name` is what to show for a value nobody picked here. */
export function AccountSelect({ value, name, onSelect, only, heading, starts }: { value: string; name?: string; onSelect: (code: string) => void; only?: string; heading?: boolean; starts?: ReadonlyArray<string> }) {
  const [picked, setPicked] = React.useState<{ code: string; name: string } | null>(null);
  return (
    <SearchSelect
      path={`/chart-of-accounts?purpose=${heading ? "heading" : "rule"}${only ? `&class=${only}` : ""}${starts ? `&starts=${starts.join(",")}` : ""}`}
      value={(picked?.code === value ? picked.name : name || value) || null}
      label={tr("Account")}
      placeholder={tr("Search account…")}
      getKey={(r) => String(r.code)}
      getLabel={accountName}
      onSelect={(r) => {
        setPicked({ code: String(r.code), name: accountName(r) });
        onSelect(String(r.code));
      }}
    />
  );
}

const said = (errors: Errors, key: string) => (errors[key] ? tr(errors[key]) : undefined);

export function RemoveRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip content={label}>
      <Button type="button" size="icon" variant="ghost" aria-label={label} onClick={onClick}>
        <TrashIcon />
      </Button>
    </Tooltip>
  );
}

/* ── Fees ────────────────────────────────────────────────────────────────── */

const BASIS_WORDS: Record<api.FinancingFeeBasis, string> = {
  AMOUNT: "A Fixed Amount", LOAN: "A Percentage of the Loan", LIMIT: "A Percentage of the Limit", UNUSED: "A Percentage of What Is Not Drawn",
};
const TAKEN_WORDS: Record<api.FinancingFeeTaken, string> = { WITHHELD: "Kept Back From the Loan", APART: "Paid on Its Own" };

export function FeesEditor({
  rows,
  onChange,
  errors,
  currency,
  decimals,
  principal,
  mayKeep,
  isLine,
}: {
  rows: FeeRow[];
  onChange: (rows: FeeRow[]) => void;
  errors: Errors;
  currency: string;
  decimals: number;
  principal: number;
  /** Money comes in, so a fee can be kept back from it. */
  mayKeep: boolean;
  /** A credit line: a fee may follow its limit, or what is not drawn. */
  isLine: boolean;
}) {
  const set = (i: number, patch: Partial<FeeRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const bases = financing.FEE_BASES.filter((b) => (isLine ? b !== "LOAN" : b === "AMOUNT" || b === "LOAN"));
  return (
    <div className="space-y-3">
      {rows.map((f, i) => {
        const percent = f.basis !== "AMOUNT";
        const worth = percent && Number(f.percent) > 0 && principal > 0 && f.basis !== "UNUSED"
          ? rules.feeAmount({ basis: f.basis, percent: Number(f.percent), minimum: Number(f.minimum) || 0 }, { principal, limit: principal, decimals })
          : null;
        return (
          <div key={i} className="flex items-start gap-2 rounded-lg border border-border p-3">
            <div className="grid grow gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={tr("Fee")}>
                <Select value={f.kind} onChange={(e) => set(i, { kind: e.target.value as FeeRow["kind"] })}>
                  {Object.keys(financing.FEE_KINDS).map((k) => (
                    <option key={k} value={k}>{feeName(k)}</option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Worked Out As")}>
                <Select value={f.basis} onChange={(e) => set(i, { basis: e.target.value as FeeRow["basis"] })}>
                  {bases.map((b) => (
                    <option key={b} value={b}>{tr(BASIS_WORDS[b])}</option>
                  ))}
                </Select>
              </Field>
              {percent ? (
                <Field label={tr("Percent")} required error={said(errors, `fees.${i}.percent`) ?? said(errors, `fees.${i}.amount`)}>
                  <AmountInput measure value={f.percent} onChange={(v) => set(i, { percent: v })} className="num text-right" />
                </Field>
              ) : (
                <Field label={tv("Amount ({{currency}})", { currency })} required error={said(errors, `fees.${i}.amount`)}>
                  <AmountInput value={f.amount} decimals={decimals} onChange={(v) => set(i, { amount: v })} className="num text-right" />
                </Field>
              )}
              {percent && (
                <Field label={tr("At Least")} about={tr("Some banks never take less than this amount, whatever the percentage gives.")}>
                  <AmountInput value={f.minimum} decimals={decimals} onChange={(v) => set(i, { minimum: v })} className="num text-right" />
                </Field>
              )}
              <Field label={tr("How It Is Taken")} error={said(errors, `fees.${i}.taken`)}>
                <Select value={f.taken} disabled={!mayKeep} onChange={(e) => set(i, { taken: e.target.value as FeeRow["taken"], every: "ONCE" })}>
                  {financing.FEE_TAKEN.map((t) => (
                    <option key={t} value={t}>{tr(TAKEN_WORDS[t])}</option>
                  ))}
                </Select>
              </Field>
              {f.taken === "APART" && (
                <>
                  <Field label={tr("How Often")}>
                    <Select value={f.every} onChange={(e) => set(i, { every: e.target.value as FeeRow["every"] })}>
                      <option value="ONCE">{tr("Once")}</option>
                      {Object.entries(EVERY_WORDS).map(([k, w]) => (
                        <option key={k} value={k}>{tr(w)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tr("First Due On")}>
                    <DateField value={f.first_due_on} onChange={(iso) => set(i, { first_due_on: iso })} />
                  </Field>
                </>
              )}
              {f.kind === "OTHER" && (
                <Field label={tr("Name of the Fee")}>
                  <Input value={f.label} maxLength={200} onChange={(e) => set(i, { label: e.target.value })} />
                </Field>
              )}
              {worth !== null && <p className="micro self-end pb-2">{tv("That is {{amount}}.", { amount: money(worth, currency) })}</p>}
            </div>
            <RemoveRow label={tr("Remove This Fee")} onClick={() => onChange(rows.filter((_, k) => k !== i))} />
          </div>
        );
      })}
      <GroupError>{errors.fees}</GroupError>
      {/* @access:open adds a row to this form; nothing is written until it is saved */}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onChange([...rows, newFee({ basis: isLine ? "LIMIT" : "LOAN", taken: mayKeep ? "WITHHELD" : "APART", kind: isLine ? "COMMITMENT" : "ARRANGEMENT" })])}
      >
        <PlusIcon />
        <span>{tr("Add a Fee")}</span>
      </Button>
    </div>
  );
}

/* ── The bank's own table ────────────────────────────────────────────────── */

const total = (rows: LineRow[], k: "principal" | "interest" | "fees") => rows.reduce((a, r) => a + Math.round((Number(r[k]) || 0) * 100), 0) / 100;

export function TableEditor({
  rows,
  onChange,
  errors,
  currency,
  decimals,
  toRepay,
  ours,
}: {
  rows: LineRow[];
  onChange: (rows: LineRow[]) => void;
  errors: Errors;
  currency: string;
  decimals: number;
  /** The principal these lines must repay. */
  toRepay: number;
  /** Our own table, to start from. */
  ours: LineRow[];
}) {
  const [prompt, promptDialog] = usePrompt();
  const set = (i: number, patch: Partial<LineRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const given = total(rows, "principal");
  const left = Math.round((toRepay - given) * 100) / 100;
  const wrong = Object.keys(errors).find((k) => /^lines\.\d+/.test(k));
  const add = () => {
    const last = rows[rows.length - 1];
    onChange([...rows, { due_on: last?.due_on ? rules.monthAfter(last.due_on, 1) : "", principal: last?.principal ?? "", interest: last?.interest ?? "", fees: last?.fees ?? "" }]);
  };
  async function pasteFrom() {
    const text = await prompt({
      title: tr("Paste the Bank's Table"),
      label: tr("Lines Copied From a Spreadsheet"),
      description: tr("One instalment a line: the date, the principal, the interest, then the fees."),
      multiline: true,
      confirmLabel: tr("Read the Lines"),
      validate: (v) => (readPasted(v).length ? null : tr("No line with a date was found. Copy the lines again, the date first.")),
    });
    if (text) onChange(readPasted(text));
  }
  function paste(e: React.ClipboardEvent) {
    const read = readPasted(e.clipboardData.getData("text"));
    if (read.length < 2) return;
    e.preventDefault();
    onChange(read);
  }
  return (
    <div className="space-y-3" onPaste={paste}>
      {rows.length > 0 && (
        <div className="max-h-80 overflow-auto rounded-lg border border-border">
          <Table>
            <THead>
              <TR>
                <TH className="w-10">{tr("No.")}</TH>
                <TH>{tr("Due On")}</TH>
                <TH className="text-right">{tr("Principal")}</TH>
                <TH className="text-right">{tr("Interest")}</TH>
                <TH className="text-right">{tr("Fees")}</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((l, i) => (
                <TR key={i}>
                  <TD className="num">{i + 1}</TD>
                  <TD className="min-w-36">
                    <DateField aria-label={tv("Due date of line {{n}}", { n: i + 1 })} value={l.due_on} onChange={(iso) => set(i, { due_on: iso })} />
                  </TD>
                  {(["principal", "interest", "fees"] as const).map((k) => (
                    <TD key={k} className="min-w-28">
                      <AmountInput
                        aria-label={tv(COLUMN_OF[k], { n: i + 1 })}
                        value={l[k]}
                        decimals={decimals}
                        onChange={(v) => set(i, { [k]: v })}
                        className="num text-right"
                      />
                    </TD>
                  ))}
                  <TD>
                    <RemoveRow label={tv("Remove line {{n}}", { n: i + 1 })} onClick={() => onChange(rows.filter((_, k) => k !== i))} />
                  </TD>
                </TR>
              ))}
              <TR>
                <TD />
                <TD className="font-medium">{tr("Total")}</TD>
                {(["principal", "interest", "fees"] as const).map((k) => (
                  <TD key={k} className="num text-right font-medium">{money(total(rows, k), currency)}</TD>
                ))}
                <TD />
              </TR>
            </TBody>
          </Table>
        </div>
      )}
      {rows.length > 0 && left !== 0 && (
        <p role="status" className="text-sm text-destructive">
          {left > 0
            ? tv("{{amount}} of principal is still missing from these lines.", { amount: money(left, currency) })
            : tv("These lines repay {{amount}} more principal than the loan.", { amount: money(-left, currency) })}
        </p>
      )}
      <GroupError>{left === 0 ? errors.lines || (wrong ? errors[wrong] : undefined) : undefined}</GroupError>
      <div className="flex flex-wrap gap-2">
        {rows.length === 0 && (
          <Button type="button" size="sm" variant="outline" disabled={!ours.length} onClick={() => onChange(ours)}>
            {tr("Start From Our Table")}
          </Button>
        )}
        {/* @access:open adds a row to this form; nothing is written until it is saved */}
        <Button type="button" size="sm" variant="outline" onClick={add}>
          <PlusIcon />
          <span>{tr("Add a Line")}</span>
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void pasteFrom()}>
          {tr("Paste From a Spreadsheet")}
        </Button>
        {rows.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>
            {tr("Clear the Table")}
          </Button>
        )}
      </div>
      {promptDialog}
    </div>
  );
}
const COLUMN_OF = { principal: "Principal of line {{n}}", interest: "Interest of line {{n}}", fees: "Fees of line {{n}}" };

/* ── The files that used it ──────────────────────────────────────────────── */

export function FilesEditor({
  rows,
  onChange,
  errors,
  currency,
  decimals,
  principal,
}: {
  rows: FileRow[];
  onChange: (rows: FileRow[]) => void;
  errors: Errors;
  currency: string;
  decimals: number;
  principal: number;
}) {
  const set = (i: number, patch: Partial<FileRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const used = rows.reduce((a, r) => a + Math.round((Number(r.amount_used) || 0) * 100), 0) / 100;
  const left = Math.max(0, Math.round((principal - used) * 100) / 100);
  return (
    <div className="space-y-3">
      {rows.map((f, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="grid grow gap-3 sm:grid-cols-[2fr_1fr]">
            <OperationsFilePicker
              value={f.dossier_id || null}
              label={tr("Operations File")}
              exclude={new Set(rows.filter((_, k) => k !== i).map((x) => x.dossier_id))}
              onSelect={(file) => set(i, { dossier_id: file.dossier_id })}
              onClear={() => set(i, { dossier_id: "" })}
            />
            <Field label={tv("Amount Used ({{currency}})", { currency })} error={said(errors, `files.${i}.amount_used`)}>
              <AmountInput value={f.amount_used} decimals={decimals} onChange={(v) => set(i, { amount_used: v })} className="num text-right" />
            </Field>
          </div>
          <RemoveRow label={tr("Remove This File")} onClick={() => onChange(rows.filter((_, k) => k !== i))} />
        </div>
      ))}
      {rows.length > 0 && principal > 0 && (
        <p className="micro">
          {left > 0 ? tv("{{amount}} is not given to a file: its cost stays a company cost.", { amount: money(left, currency) }) : tr("The whole loan is given to files.")}
        </p>
      )}
      <GroupError>{errors.files}</GroupError>
      {/* @access:open adds a row to this form; nothing is written until it is saved */}
      <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, { dossier_id: "", amount_used: left > 0 ? String(left) : "" }])}>
        <PlusIcon />
        <span>{tr("Add a File")}</span>
      </Button>
    </div>
  );
}

/* ── Who is reminded, and when ───────────────────────────────────────────── */

export function RemindersEditor({
  people,
  rows,
  everyone,
  onPeople,
  onRows,
  errors,
  under = "",
}: {
  people: string[];
  rows: ReminderRow[];
  everyone: { user_id: string; name: string }[];
  onPeople: (ids: string[]) => void;
  onRows: (rows: ReminderRow[]) => void;
  errors: Errors;
  /** Where these sit in what is sent: "remind." in the loan form. */
  under?: string;
}) {
  const set = (i: number, patch: Partial<ReminderRow>) => onRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const nameOf = (id: string) => everyone.find((p) => p.user_id === id)?.name ?? tr("Someone Who Left");
  const rest = everyone.filter((p) => !people.includes(p.user_id));
  return (
    <div className="space-y-4">
      <Field
        label={tr("People to Remind")}
        required
        about={tr("Only the people chosen here are reminded, in the app, on their phone and by email. Nobody is added by itself.")}
        error={said(errors, `${under}user_ids`)}
      >
        <Select value="" onChange={(e) => e.target.value && onPeople([...people, e.target.value])}>
          <option value="">{people.length ? tr("Add someone else") : tr("Choose someone")}</option>
          {rest.map((p) => (
            <option key={p.user_id} value={p.user_id}>{p.name}</option>
          ))}
        </Select>
      </Field>
      {people.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {people.map((id) => (
            <li key={id} className="flex items-center gap-1 rounded-full border border-border py-0.5 pl-3 pr-1 text-sm">
              <span>{nameOf(id)}</span>
              <RemoveRow label={tv("Stop reminding {{name}}", { name: nameOf(id) })} onClick={() => onPeople(people.filter((x) => x !== id))} />
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-end gap-2">
              <div className="grid grow gap-3 sm:grid-cols-[3fr_2fr_3fr]">
                <Field label={tr("When to Remind")}>
                  <Select value={r.timing} onChange={(e) => set(i, { timing: e.target.value as ReminderRow["timing"], days_before: e.target.value === "BEFORE" ? r.days_before || "7" : "", remind_on: "" })}>
                    {financing.TIMINGS.map((t) => (
                      <option key={t} value={t}>{tr(TIMING_WORDS[t])}</option>
                    ))}
                  </Select>
                </Field>
                {r.timing === "BEFORE" && (
                  <Field label={tr("How Many Days")} error={said(errors, `${under}reminders.${i}.days_before`)}>
                    <Input inputMode="numeric" className="num text-right" value={r.days_before} onChange={(e) => set(i, { days_before: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
                  </Field>
                )}
                {r.timing === "DATE" && (
                  <Field label={tr("Date")} error={said(errors, `${under}reminders.${i}.remind_on`)}>
                    <DateField value={r.remind_on} onChange={(iso) => set(i, { remind_on: iso })} />
                  </Field>
                )}
                <Field label={tr("Note to Add")} className={r.timing === "BEFORE" || r.timing === "DATE" ? undefined : "sm:col-span-2"}>
                  <Input value={r.note} maxLength={500} onChange={(e) => set(i, { note: e.target.value })} />
                </Field>
              </div>
              <RemoveRow label={tr("Remove This Reminder")} onClick={() => onRows(rows.filter((_, k) => k !== i))} />
            </div>
            {people.length > 1 && (
              <Checkbox
                checked={r.user_ids.length > 0}
                onCheckedChange={(only) => set(i, { user_ids: only ? people : [] })}
                label={tr("Only for Some of Them")}
              />
            )}
            {r.user_ids.length > 0 && people.length > 1 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6">
                {people.map((id) => (
                  <Checkbox
                    key={id}
                    checked={r.user_ids.includes(id)}
                    onCheckedChange={(on) => {
                      const next = on ? [...r.user_ids, id] : r.user_ids.filter((x) => x !== id);
                      // Nobody left is "everybody" to the server: keep the last one.
                      if (next.length) set(i, { user_ids: next });
                    }}
                    label={nameOf(id)}
                  />
                ))}
              </div>
            )}
            <p className="micro">{r.timing === "BEFORE" && !r.days_before ? tr("Say how many days before.") : reminderLine({ ...r, days_before: Number(r.days_before) })}</p>
          </li>
        ))}
      </ul>
      <GroupError>{errors[`${under}reminders`]}</GroupError>
      {/* @access:open adds a row to this form; nothing is written until it is saved */}
      <Button type="button" size="sm" variant="outline" onClick={() => onRows([...rows, { timing: "BEFORE", days_before: "", remind_on: "", note: "", user_ids: [] }])}>
        <PlusIcon />
        <span>{tr("Add Reminder")}</span>
      </Button>
    </div>
  );
}
const TIMING_WORDS: Record<ReminderRow["timing"], string> = {
  BEFORE: "Days Before Each Payment", ON: "On the Day", LATE: "Every Day While Late", DATE: "On a Date",
};
