/**
 * Recording a loan or a bank credit, or correcting one nobody approved yet
 * (MOD-53, BIL-11). Saving sends it for approval; no money moves.
 *
 * One form for every kind of credit. The kind decides which boxes are asked
 * for, and starts them the way a bank or a private lender usually works. What
 * the loan costs is worked out as it is typed, by the same arithmetic the books
 * use, and stays in sight beside the form.
 */
import * as React from "react";
import { loan as rules } from "@praxis/shared";
import type { LoanDirection, LoanFacility, LoanGuaranteeKind, LoanPartyKind } from "@praxis/shared/rules/loan";
import { AmountInput } from "@/components/amount-input";
import { CurrencySelect } from "@/components/currency-select";
import { EntityPicker } from "@/components/entity-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { dateFmt, money, percentFmt, todayISO } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/financing-api";
import { useBaseCurrency, useDecimalsOf } from "@/lib/use-base-currency";
import { useResource, errMsg } from "@/lib/use-resource";
import { ScheduleTable } from "./loan-table";
import { FeesEditor, FilesEditor, RemindersEditor, TableEditor } from "./loan-parts";
import {
  check, draftOf, emptyDraft, endAfter, lineRow, monthsBetween, NEW_PARTY, preview, withCredit, withoutLeavers, type LoanDraft,
} from "./loan-form-model";
import { creditName, EVERY_WORDS, partyKindName, PLAN_WORDS, said, takes } from "./loan-words";

type AccountRow = { code: string; name: string; name_fr?: string | null };

/** A group of boxes with its name. */
function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <legend className="float-left mb-3 w-full text-sm font-semibold text-foreground">{title}</legend>
      <div className="clear-both space-y-4">{children}</div>
    </fieldset>
  );
}

/** A group that opens when it is wanted, and says what it holds while it is closed. */
function MoreOf({ title, open, onOpen, summary, children }: { title: string; open: boolean; onOpen: () => void; summary?: string; children: React.ReactNode }) {
  if (open) return <Part title={title}>{children}</Part>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <span className="text-sm">
        <span className="font-semibold text-foreground">{title}</span>
        {summary ? <span className="ml-2 text-muted-foreground">{summary}</span> : null}
      </span>
      <Button type="button" size="sm" variant="ghost" onClick={onOpen}>{tr("Fill In")}</Button>
    </div>
  );
}

const TWO = "grid gap-4 sm:grid-cols-2";
const BANK_CREDITS = (Object.keys(rules.FACILITIES) as LoanFacility[]).filter((k) => rules.FACILITIES[k].bank);
const accountName = (r: Record<string, unknown>) => {
  const a = r as unknown as AccountRow;
  return `${a.code} · ${localName(a.name, a.name_fr)}`;
};

export function LoanForm({
  loan,
  startFrom,
  onClose,
  onSaved,
}: {
  /** The loan to correct, or null for a new one. */
  loan: api.LoanDetail | null;
  /** What a new one starts with, from the page that opened it: a file, a credit line. */
  startFrom?: Partial<LoanDraft>;
  onClose: () => void;
  onSaved: (loan: api.LoanDetail) => void;
}) {
  const choices = useResource(() => api.financingChoices(), []);
  const base = useBaseCurrency();
  const [d, setD] = React.useState<LoanDraft>(() => (loan ? draftOf(loan) : { ...emptyDraft({ today: todayISO(), currency: base }), ...startFrom }));
  const patch = (p: Partial<LoanDraft>) => setD((s) => ({ ...s, ...p }));
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [months, setMonths] = React.useState(() => monthsBetween(d.started_on, d.due_on));
  const [more, setMore] = React.useState({
    fees: d.fees.length > 0, table: d.lines.length > 0, files: d.files.length > 0,
    details: Boolean(d.purpose || d.bank_reference || d.securities || d.notes || d.penalty_rate || d.early_fee_percent),
  });
  const decimals = useDecimalsOf()(d.currency);

  // The only company with an account of its own: nothing to choose.
  const owners = [...new Set((choices.data?.accounts || []).map((a) => a.entity_id))];
  const only = owners.length === 1 ? owners[0] : "";
  React.useEffect(() => {
    if (only) setD((s) => (s.entity_id ? s : { ...s, entity_id: only }));
  }, [only]);

  const lent = d.direction === "LENT";
  const kind = rules.facility(d.facility);
  const use = takes(d);
  const money0 = ["LOAN", "DISCOUNT", "LEASE"].includes(use);
  const arrives = !lent && !d.opening && (use === "LOAN" || use === "DISCOUNT");
  const line = choices.data?.lines.find((l) => l.debt_engagement_id === d.line_id) || null;
  const { input, errors: found } = check(d);
  const errors = tried ? found : {};
  const at = (key: string) => (errors[key] ? tr(errors[key]) : undefined);
  const cost = preview(d, { decimals, limit: line?.limit ?? null });
  const principal = Number(d.principal) || 0;

  const parties = (choices.data?.parties || []).filter((p) => (lent ? true : kind.bank && use !== "LEASE" ? p.kind === "BANK" : kind.bank ? true : p.kind !== "BANK"));
  const accounts = (choices.data?.accounts || []).filter((a) => !d.entity_id || a.entity_id === d.entity_id);
  const lines = (choices.data?.lines || []).filter((l) => !d.entity_id || l.entity_id === d.entity_id);

  const startOn = (iso: string) => patch({ started_on: iso, ...(months ? { due_on: endAfter(iso, months) } : {}) });
  const runFor = (typed: string) => {
    const n = typed.replace(/\D/g, "").slice(0, 3);
    setMonths(n);
    const end = endAfter(d.started_on, n);
    if (end || !n) patch({ due_on: end });
  };
  const endOn = (iso: string) => {
    patch({ due_on: iso });
    setMonths(monthsBetween(d.started_on, iso));
  };
  const drawOn = (id: string) => {
    const l = lines.find((x) => x.debt_engagement_id === id);
    patch(l ? { line_id: id, party_id: l.party_id, currency: l.currency, entity_id: l.entity_id } : { line_id: "" });
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!input) {
      setMore((m) => ({
        fees: m.fees || Object.keys(found).some((k) => k.startsWith("fees")),
        table: m.table || Object.keys(found).some((k) => k.startsWith("lines")),
        files: m.files || Object.keys(found).some((k) => k.startsWith("files")),
        details: m.details || ["penalty_rate", "early_fee_percent"].some((k) => found[k]),
      }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(loan ? await api.reviseLoan(loan.debt_engagement_id, input) : await api.recordLoan(input));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const amountLabel = use === "LINE" || use === "OVERDRAFT" ? tr("Limit") : use === "GUARANTEE" ? tr("Amount Guaranteed") : use === "LEASE" ? tr("Price of What Is Leased") : d.opening ? tr("Still Owed") : lent ? tr("Amount Lent") : tr("Amount Borrowed");
  const title = loan ? tr("Correct the Loan") : lent ? tr("New Loan Granted") : tr("New Loan or Bank Credit");

  return (
    <Modal open onClose={onClose} size="wide" title={title} description={tr("It goes for approval once saved. No money moves yet.")}>
      {choices.loading ? <LoadingRow /> : null}
      {choices.error ? <ErrorState message={choices.error} /> : null}
      {choices.data ? (
        <form className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]" onSubmit={submit} noValidate>
          <div className="min-w-0 space-y-6">
            <Part title={tr("The Credit")}>
              {!loan && (
                <Segmented
                  label={tr("Who borrows")}
                  value={d.direction}
                  onChange={(v) => setD((s) => withCredit(s, { direction: v as LoanDirection }))}
                  options={[{ value: "BORROWED", label: tr("We Borrow") }, { value: "LENT", label: tr("We Lend") }]}
                />
              )}
              <div className={TWO}>
                {!lent && (
                  <Field label={tr("Kind of Credit")} required error={at("facility")}>
                    <Select value={d.facility} onChange={(e) => setD((s) => withCredit(s, { facility: e.target.value as LoanFacility }))}>
                      <optgroup label={tr("From a Bank")}>
                        {BANK_CREDITS.map((k) => <option key={k} value={k}>{creditName(k)}</option>)}
                      </optgroup>
                      <optgroup label={tr("From Someone Else")}>
                        <option value="PRIVATE_LOAN">{creditName("PRIVATE_LOAN")}</option>
                      </optgroup>
                    </Select>
                  </Field>
                )}
                <Field label={tr("Company")} required error={d.entity_id ? undefined : at("entity_id")}>
                  <EntityPicker value={d.entity_id || null} allowEmpty={false} disabled={Boolean(loan)} label={tr("Company")} onChange={(id) => patch({ entity_id: id || "", treasury_account_id: "", line_id: "" })} />
                </Field>
                {use === "LOAN" && kind.bank && lines.length > 0 && (
                  <Field label={tr("Drawn On a Credit Line")} error={at("line_id")} about={tr("What is drawn counts against the line's limit until it is repaid.")}>
                    <Select value={d.line_id} onChange={(e) => drawOn(e.target.value)}>
                      <option value="">{tr("No")}</option>
                      {lines.map((l) => (
                        <option key={l.debt_engagement_id} value={l.debt_engagement_id}>
                          {tv("{{name}}: {{amount}} left", { name: [l.doc_number, l.party_name].filter(Boolean).join(" · "), amount: money(l.available, l.currency) })}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
              </div>
              {!lent && money0 && use !== "LEASE" && (
                <Checkbox
                  checked={d.opening}
                  onCheckedChange={(on) => patch({ opening: on, treasury_account_id: "", counterpart_account: "", fees: on ? d.fees.map((f) => ({ ...f, taken: "APART" })) : d.fees })}
                  label={tr("It Was Running Before Praxis")}
                  about={tr("Only what is still owed is recorded. The money came in long ago, so no bank account moves.")}
                />
              )}
            </Part>

            <Part title={lent ? tr("Who Borrows") : tr("Who Lends")}>
              <div className={TWO}>
                <Field label={lent ? tr("Borrower") : tr("Lender")} required error={at("party_id")}>
                  <Select value={d.party_id} disabled={Boolean(d.line_id)} onChange={(e) => patch({ party_id: e.target.value })}>
                    <option value="">{tr("Choose")}</option>
                    {parties.map((p) => (
                      <option key={p.debt_party_id} value={p.debt_party_id}>{`${p.name} · ${partyKindName(p.kind)}`}</option>
                    ))}
                    <option value={NEW_PARTY}>{lent ? tr("Someone Not Listed Yet") : kind.bank ? tr("A Bank Not Listed Yet") : tr("Someone Not Listed Yet")}</option>
                  </Select>
                </Field>
                {d.party_id === NEW_PARTY && (
                  <>
                    {(lent || !kind.bank || use === "LEASE") && (
                      <Field label={tr("They Are")}>
                        <Select value={d.party.kind} onChange={(e) => patch({ party: { ...d.party, kind: e.target.value as LoanPartyKind } })}>
                          {(Object.keys(rules.PARTY_KINDS) as LoanPartyKind[]).filter((k) => lent || kind.bank || k !== "BANK").map((k) => (
                            <option key={k} value={k}>{partyKindName(k)}</option>
                          ))}
                        </Select>
                      </Field>
                    )}
                    <Field label={tr("Name")} required error={at("party.name")}>
                      <Input value={d.party.name} maxLength={200} onChange={(e) => patch({ party: { ...d.party, name: e.target.value } })} />
                    </Field>
                    <Field label={tr("Person to Call")}>
                      <Input value={d.party.contact_name} maxLength={200} onChange={(e) => patch({ party: { ...d.party, contact_name: e.target.value } })} />
                    </Field>
                    <Field label={tr("Phone")} error={at("party.phone")}>
                      <Input type="tel" value={d.party.phone} onChange={(e) => patch({ party: { ...d.party, phone: e.target.value } })} />
                    </Field>
                    <Field label={tr("Email")} error={at("party.email")}>
                      <Input type="email" value={d.party.email} onChange={(e) => patch({ party: { ...d.party, email: e.target.value } })} />
                    </Field>
                  </>
                )}
              </div>
            </Part>

            <Part title={tr("The Amount")}>
              <div className={TWO}>
                <Field label={amountLabel} required error={at("principal")}>
                  <AmountInput value={d.principal} decimals={decimals} onChange={(v) => patch({ principal: v })} className="num text-right" />
                </Field>
                <Field label={tr("Currency")} required error={at("currency")}>
                  <CurrencySelect value={d.currency} allowEmpty={false} onChange={(v) => patch({ currency: v })} />
                </Field>
                {(arrives || use === "OVERDRAFT") && (
                  <Field
                    label={use === "OVERDRAFT" ? tr("Account That May Go Below Zero") : tr("Account That Receives the Money")}
                    required={use === "OVERDRAFT"}
                    error={at("treasury_account_id")}
                  >
                    <Select value={d.treasury_account_id} onChange={(e) => patch({ treasury_account_id: e.target.value })}>
                      <option value="">{use === "OVERDRAFT" ? tr("Choose an account") : tr("Say later")}</option>
                      {accounts.map((a) => <option key={a.treasury_account_id} value={a.treasury_account_id}>{`${a.label} · ${a.currency}`}</option>)}
                    </Select>
                  </Field>
                )}
                {(d.opening || use === "LEASE") && (
                  <Field
                    label={use === "LEASE" ? tr("Asset Account of What Is Leased") : tr("Account the Balance Sits On Today")}
                    required
                    error={at("counterpart_account")}
                    about={use === "LEASE"
                      ? tr("What is leased enters the books as a fixed asset, against what is owed to the lessor.")
                      : tr("The other side of the opening entry: an opening balance or a retained earnings account. Ask your accountant.")}
                  >
                    <SearchSelect
                      path={`/chart-of-accounts?purpose=rule${use === "LEASE" ? "&class=2" : ""}`}
                      value={d.counterpart_account || null}
                      label={tr("Account")}
                      placeholder={tr("Search account…")}
                      getKey={(r) => String(r.code)}
                      getLabel={accountName}
                      onSelect={(r) => patch({ counterpart_account: String(r.code) })}
                    />
                  </Field>
                )}
                {use === "GUARANTEE" && (
                  <>
                    <Field label={tr("What It Guarantees")} required error={at("guarantee_kind")}>
                      <Select value={d.guarantee_kind} onChange={(e) => patch({ guarantee_kind: e.target.value as LoanGuaranteeKind })}>
                        <option value="">{tr("Choose")}</option>
                        {(Object.keys(rules.GUARANTEE_KINDS) as LoanGuaranteeKind[]).map((k) => <option key={k} value={k}>{said(rules.GUARANTEE_KINDS[k])}</option>)}
                      </Select>
                    </Field>
                    <Field label={tr("Given To")} required error={at("beneficiary")}>
                      <Input value={d.beneficiary} maxLength={200} onChange={(e) => patch({ beneficiary: e.target.value })} />
                    </Field>
                  </>
                )}
              </div>
            </Part>

            {use !== "GUARANTEE" && (
              <Part title={tr("The Interest")}>
                <div className={TWO}>
                  {use === "DISCOUNT" ? null : (
                    <Field
                      label={tr("How It Is Worked Out")}
                      error={at("interest_method")}
                      about={tr("Simple: the rate on the principal still owed. Compound: the rate on the principal and on the interest not paid yet.")}
                    >
                      <Select value={d.interest_method} onChange={(e) => patch({ interest_method: e.target.value as LoanDraft["interest_method"] })}>
                        <option value="SIMPLE">{tr("Simple Interest")}</option>
                        <option value="COMPOUND">{tr("Compound Interest")}</option>
                        <option value="NONE">{tr("No Interest")}</option>
                      </Select>
                    </Field>
                  )}
                  {d.interest_method !== "NONE" && (
                    <>
                      <Field label={tr("Rate (%)")} required error={at("interest_rate")}>
                        <AmountInput measure value={d.interest_rate} onChange={(v) => patch({ interest_rate: v })} className="num text-right" />
                      </Field>
                      <Field label={tr("The Rate Is")} required>
                        <Select value={d.rate_period} onChange={(e) => patch({ rate_period: e.target.value as LoanDraft["rate_period"] })}>
                          <option value="MONTH">{tr("Per Month")}</option>
                          <option value="YEAR">{tr("Per Year")}</option>
                        </Select>
                      </Field>
                      <Field
                        label={tr("Time Is Counted")}
                        about={tr("By month, a yearly rate is divided by twelve. A bank counts the days of a short credit, on a year of 360 or 365 days: its contract says which.")}
                      >
                        <Select value={d.day_basis} onChange={(e) => patch({ day_basis: e.target.value as LoanDraft["day_basis"] })}>
                          <option value="MONTH">{tr("By Month")}</option>
                          <option value="360">{tr("By Day, Year of 360 Days")}</option>
                          <option value="365">{tr("By Day, Year of 365 Days")}</option>
                        </Select>
                      </Field>
                    </>
                  )}
                </div>
              </Part>
            )}

            <Part title={money0 ? tr("The Repayment") : tr("How Long It Runs")}>
              <div className={TWO}>
                <Field label={d.opening ? tr("Balance As Of") : tr("Starts On")} required error={at("started_on")}>
                  <DateField value={d.started_on} onChange={startOn} />
                </Field>
                <Field label={tr("Runs For (Months)")}>
                  <Input inputMode="numeric" className="num text-right" value={months} onChange={(e) => runFor(e.target.value)} />
                </Field>
                <Field label={money0 && d.plan !== "FREE" ? tr("Last Payment On") : tr("Ends On")} required={money0 && d.plan !== "FREE"} error={at("due_on")}>
                  <DateField value={d.due_on} onChange={endOn} />
                </Field>
                {money0 && (
                  <>
                    <Field label={tr("Repaid In")} required error={at("plan")}>
                      <Select value={d.plan} onChange={(e) => patch({ plan: e.target.value as LoanDraft["plan"] })}>
                        {Object.entries(PLAN_WORDS).map(([k, w]) => <option key={k} value={k}>{tr(w)}</option>)}
                      </Select>
                    </Field>
                    {!["ONE_PAYMENT", "FREE"].includes(d.plan) && (
                      <>
                        <Field label={tr("How Often")}>
                          <Select value={d.payment_every} onChange={(e) => patch({ payment_every: e.target.value as LoanDraft["payment_every"] })}>
                            {Object.entries(EVERY_WORDS).map(([k, w]) => <option key={k} value={k}>{tr(w)}</option>)}
                          </Select>
                        </Field>
                        <Field label={tr("First Payment On")} error={at("first_payment_on")} about={tr("Leave it empty when the first payment falls one period after the start.")}>
                          <DateField value={d.first_payment_on} onChange={(iso) => patch({ first_payment_on: iso })} />
                        </Field>
                        <Field label={tr("Months With Interest Only")} about={tr("At the start, some banks take the interest alone for a few months before the principal.")} error={at("grace_months")}>
                          <Input inputMode="numeric" className="num text-right" value={d.grace_months} onChange={(e) => patch({ grace_months: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
                        </Field>
                        <Field label={tr("Fee With Each Payment")} about={tr("Insurance or an account fee the bank adds to each instalment.")}>
                          <AmountInput value={d.instalment_fee} decimals={decimals} onChange={(v) => patch({ instalment_fee: v })} className="num text-right" />
                        </Field>
                      </>
                    )}
                    {use === "LEASE" && (
                      <Field label={tr("First Rent at Signing")}>
                        <AmountInput value={d.down_payment} decimals={decimals} onChange={(v) => patch({ down_payment: v })} className="num text-right" />
                      </Field>
                    )}
                    {!["ONE_PAYMENT", "FREE", "INTEREST_ONLY"].includes(d.plan) && (
                      <Field label={use === "LEASE" ? tr("Price to Buy It at the End") : tr("Larger Last Payment")} error={at("residual_amount")}>
                        <AmountInput value={d.residual_amount} decimals={decimals} onChange={(v) => patch({ residual_amount: v })} className="num text-right" />
                      </Field>
                    )}
                  </>
                )}
              </div>
              {money0 && kind.bank && !lent && (
                <Checkbox
                  checked={d.bank_debits}
                  onCheckedChange={(on) => patch({ bank_debits: on })}
                  label={tr("The Bank Takes Each Payment by Itself")}
                  about={tr("The payment request is prepared two days before, to be approved. On the day, someone confirms that the bank took the money.")}
                />
              )}
            </Part>

            <MoreOf title={tr("Fees")} open={more.fees} onOpen={() => setMore((m) => ({ ...m, fees: true }))} summary={tr("Arrangement fee, commitment fee, insurance")}>
              <FeesEditor
                rows={d.fees}
                onChange={(fees) => patch({ fees })}
                errors={errors}
                currency={d.currency}
                decimals={decimals}
                principal={principal}
                mayKeep={!d.opening && (use === "LOAN" || use === "DISCOUNT")}
                isLine={use === "LINE" || use === "OVERDRAFT"}
              />
            </MoreOf>

            {money0 && (
              <MoreOf title={tr("The Bank's Own Table")} open={more.table} onOpen={() => setMore((m) => ({ ...m, table: true }))} summary={tr("When the contract gives one, it wins over ours")}>
                <TableEditor
                  rows={d.lines}
                  onChange={(rows) => patch({ lines: rows })}
                  errors={errors}
                  currency={d.currency}
                  decimals={decimals}
                  toRepay={principal}
                  ours={(cost?.ours || []).map(lineRow)}
                />
              </MoreOf>
            )}

            <MoreOf title={tr("Operations Files That Use It")} open={more.files} onOpen={() => setMore((m) => ({ ...m, files: true }))} summary={tr("Its cost is shared between them")}>
              <FilesEditor rows={d.files} onChange={(files) => patch({ files })} errors={errors} currency={d.currency} decimals={decimals} principal={principal} />
            </MoreOf>

            <Part title={tr("Reminders")}>
              <RemindersEditor
                people={d.people}
                rows={d.reminders}
                everyone={choices.data.people}
                onPeople={(people) => patch({ people, reminders: withoutLeavers(d.reminders, people) })}
                onRows={(reminders) => patch({ reminders })}
                errors={errors}
                under="remind."
              />
            </Part>

            <MoreOf title={tr("Other Details")} open={more.details} onOpen={() => setMore((m) => ({ ...m, details: true }))} summary={tr("Purpose, the bank's reference, security given, penalties")}>
              <div className={TWO}>
                <Field label={tr("What It Is For")} className="sm:col-span-2">
                  <Input value={d.purpose} maxLength={500} onChange={(e) => patch({ purpose: e.target.value })} />
                </Field>
                <Field label={tr("Contract Reference")}>
                  <Input value={d.bank_reference} maxLength={120} onChange={(e) => patch({ bank_reference: e.target.value })} />
                </Field>
                <Field label={tr("Security Given")} about={tr("What answers for the loan: a mortgage, a pledge, a personal guarantee.")}>
                  <Input value={d.securities} maxLength={1000} onChange={(e) => patch({ securities: e.target.value })} />
                </Field>
                {money0 && (
                  <>
                    <Field label={tr("Penalty for Paying Late (% a Year)")} error={at("penalty_rate")}>
                      <AmountInput measure value={d.penalty_rate} onChange={(v) => patch({ penalty_rate: v })} className="num text-right" />
                    </Field>
                    <Field label={tr("Fee for Repaying Early (%)")} error={at("early_fee_percent")}>
                      <AmountInput measure value={d.early_fee_percent} onChange={(v) => patch({ early_fee_percent: v })} className="num text-right" />
                    </Field>
                  </>
                )}
                <Field label={tr("Notes")} className="sm:col-span-2">
                  <Textarea rows={2} value={d.notes} maxLength={2000} onChange={(e) => patch({ notes: e.target.value })} />
                </Field>
              </div>
            </MoreOf>
          </div>

          <aside className="min-w-0 space-y-4 lg:sticky lg:top-0 lg:self-start">
            {money0 ? <Cost cost={cost} draft={d} /> : null}
            {tried && !input ? <Callout tone="bad">{tn(Object.keys(found).length, "{{n}} thing to complete before it can be sent.", "{{n}} things to complete before it can be sent.")}</Callout> : null}
            {error ? <ErrorState message={error} /> : null}
            <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Send for Approval")} />
          </aside>
        </form>
      ) : null}
    </Modal>
  );
}

/** What it costs, worked out as it is typed. */
function Cost({ cost, draft }: { cost: ReturnType<typeof preview>; draft: LoanDraft }) {
  const [whole, setWhole] = React.useState(false);
  const lent = draft.direction === "LENT";
  const ccy = draft.currency;
  if (!cost || (!cost.lines.length && draft.plan !== "FREE")) {
    return (
      <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
        {tr("Type the amount, the rate and the last payment's date to see what it costs.")}
      </div>
    );
  }
  const f = cost.figures;
  const first = cost.lines[0];
  const kept = f.fees_kept + f.interest_upfront;
  const row = (label: string, value: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "num text-right text-base font-semibold text-foreground" : "num text-right text-foreground"}>{value}</dd>
    </div>
  );
  return (
    <div className="space-y-3 rounded-lg border border-border bg-secondary/40 p-4 text-sm" aria-live="polite">
      <dl className="space-y-1.5">
        {cost.lines.length > 0 && row(lent ? tr("Total We Get Back") : tr("Total to Repay"), money(f.to_repay, ccy), true)}
        {cost.lines.length > 0 && row(tr("Interest"), money(f.interest, ccy))}
        {f.a_month > 0 && row(tr("Interest a Month"), money(f.a_month, ccy), true)}
        {f.instalment_fees > 0 && row(tr("Fees With the Payments"), money(f.instalment_fees, ccy))}
        {f.fees_apart > 0 && row(tr("Fees Paid on Their Own"), money(f.fees_apart, ccy))}
        {kept > 0 && row(tr("Kept Back at the Start"), money(kept, ccy))}
        {kept > 0 && row(lent ? tr("What We Pay Out") : tr("What Reaches the Account"), money(f.received, ccy))}
        {f.yearly_cost !== null && !lent && row(tr("True Cost a Year"), percentFmt(f.yearly_cost, { decimals: 2 }))}
      </dl>
      {first ? (
        <p className="micro">
          {cost.lines.length === 1
            ? tv("One payment of {{amount}} on {{date}}.", { amount: money(first.principal + first.interest + first.fees, ccy), date: dateFmt(first.due_on) })
            : tv("{{n}} payments. The first: {{amount}} on {{date}}.", { n: cost.lines.length, amount: money(first.principal + first.interest + first.fees, ccy), date: dateFmt(first.due_on) })}
        </p>
      ) : (
        <p className="micro">{tr("It is repaid when it suits both sides, so the total depends on when. Interest is added every month on what is still owed.")}</p>
      )}
      {cost.lines.length > 1 && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setWhole(true)}>{tr("See Every Payment")}</Button>
      )}
      {whole && (
        <Modal open onClose={() => setWhole(false)} size="xl" title={tr("Repayment Table")} description={draft.lines.length ? tr("The bank's own table, as entered.") : tr("Worked out from the terms typed so far.")}>
          <ScheduleTable lines={cost.lines.map((l, i) => ({ ...l, no: i + 1 }))} currency={ccy} />
        </Modal>
      )}
    </div>
  );
}
