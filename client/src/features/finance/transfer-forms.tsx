/**
 * What is typed about a transfer between two of the company's own accounts
 * (MOD-82): the draft, and the count of what arrived. Treasury never creates an
 * account: the pickers list the accounts Master Data holds, with their balances
 * read from the ledger.
 */
import * as React from "react";
import { treasuryTransfer } from "@praxis/shared";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { money, todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/treasury-transfers-api";
import { errMsg } from "@/lib/use-resource";
import { transferRoute } from "./transfer-words";

const n = (v: unknown) => Number(v ?? 0);

type DraftState = {
  source_account_id: string;
  target_account_id: string;
  amount: string;
  target_amount: string;
  exchange_rate: string;
  fee_amount: string;
  purpose: string;
  planned_on: string;
};

function fromRow(row: api.TreasuryTransfer | null): DraftState {
  return {
    source_account_id: row?.source_account_id ?? "",
    target_account_id: row?.target_account_id ?? "",
    amount: row ? String(n(row.amount)) : "",
    target_amount: row && row.target_currency !== row.currency ? String(n(row.target_amount)) : "",
    exchange_rate: "",
    fee_amount: row && n(row.fee_amount) > 0 ? String(n(row.fee_amount)) : "",
    purpose: row?.purpose ?? "",
    planned_on: row?.planned_on ?? "",
  };
}

/** The draft as the shared schema reads it: empty fields are absent, numbers are numbers. */
function toDraft(f: DraftState, crossCurrency: boolean): api.TransferDraft {
  const out: api.TransferDraft = {
    source_account_id: f.source_account_id,
    target_account_id: f.target_account_id,
    amount: Number(f.amount),
  };
  if (crossCurrency && f.target_amount !== "") out.target_amount = Number(f.target_amount);
  if (crossCurrency && f.target_amount === "" && f.exchange_rate !== "") out.exchange_rate = Number(f.exchange_rate);
  if (f.fee_amount !== "") out.fee_amount = Number(f.fee_amount);
  if (f.purpose.trim()) out.purpose = f.purpose.trim();
  if (f.planned_on) out.planned_on = f.planned_on;
  return out;
}

export function TransferForm({
  row,
  accounts,
  onClose,
  onSaved,
}: {
  row: api.TreasuryTransfer | null;
  accounts: api.TransferAccount[];
  onClose: () => void;
  onSaved: (t: api.TreasuryTransfer) => void;
}) {
  const [f, setF] = React.useState<DraftState>(() => fromRow(row));
  const set = (k: keyof DraftState, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const source = accounts.find((a) => a.treasury_account_id === f.source_account_id) || null;
  const target = accounts.find((a) => a.treasury_account_id === f.target_account_id) || null;
  const crossCurrency = !!source && !!target && source.currency !== target.currency;
  const draft = toDraft(f, crossCurrency);
  // The same rules the API applies (packages/shared): one check, two places.
  const parsed = treasuryTransfer.create.safeParse(draft);
  const needsRate = crossCurrency && f.target_amount === "" && f.exchange_rate === "";
  const short = source ? n(f.amount) + n(f.fee_amount) > n(source.balance) + n(source.overdraft_limit) : false;
  const overFloat =
    target && target.float_limit !== null && target.float_limit !== undefined
      ? n(target.balance) + (crossCurrency ? n(f.target_amount) : n(f.amount)) > n(target.float_limit)
      : false;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.success || needsRate) return;
    setBusy(true);
    setError(null);
    try {
      const saved = row
        ? await api.updateTransfer(row.treasury_transfer_id, draft)
        : await api.createTransfer(draft);
      onSaved(saved);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const option = (a: api.TransferAccount) => (
    <option key={a.treasury_account_id} value={a.treasury_account_id}>
      {`${a.label} · ${money(a.balance, a.currency)}`}
    </option>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={row ? tr("Edit Transfer") : tr("New Transfer")}
      description={tr("Move the company's own money between two of its accounts.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("From")} required about={tr("The account the money leaves. Its balance must cover the amount and the bank's fee.")}>
            <Select value={f.source_account_id} onChange={(e) => set("source_account_id", e.target.value)}>
              <option value="">{tr("Choose an account")}</option>
              {accounts.map(option)}
            </Select>
          </Field>
          <Field label={tr("To")} required about={tr("The account the money arrives in. A cash box is confirmed by its custodian, with a count.")}>
            <Select value={f.target_account_id} onChange={(e) => set("target_account_id", e.target.value)}>
              <option value="">{tr("Choose an account")}</option>
              {accounts.filter((a) => a.treasury_account_id !== f.source_account_id).map(option)}
            </Select>
          </Field>
          <Field label={`${tr("Amount")}${source ? ` (${source.currency})` : ""}`} required>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
          <Field
            label={`${tr("Bank Fee")}${source ? ` (${source.currency})` : ""}`}
            about={tr("What the bank charges for the transfer. It leaves through a payment request when the transfer is sent, charged to bank fees.")}
          >
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.fee_amount}
              onChange={(e) => set("fee_amount", e.target.value)}
            />
          </Field>
          {crossCurrency && (
            <>
              <Field
                label={`${tr("Amount That Arrives")} (${target!.currency})`}
                about={tr("What the bank says arrives. The difference with the base value sent is an exchange gain or loss when it arrives.")}
              >
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  className="num text-right"
                  value={f.target_amount}
                  onChange={(e) => set("target_amount", e.target.value)}
                />
              </Field>
              <Field
                label={tr("Agreed Rate")}
                about={tr("Units of the receiving currency for one unit sent. Give this or the amount that arrives.")}
              >
                <Input
                  type="number"
                  min="0"
                  step="0.00000001"
                  className="num text-right"
                  value={f.exchange_rate}
                  disabled={f.target_amount !== ""}
                  onChange={(e) => set("exchange_rate", e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label={tr("Purpose")} className="sm:col-span-2">
            <Textarea rows={2} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} />
          </Field>
          <Field label={tr("Planned On")}>
            <DateField value={f.planned_on} onChange={(iso) => set("planned_on", iso)} />
          </Field>
        </div>
        {short && (
          <Callout tone="warn">
            {tr("The source account does not hold the amount and the fee today. It is checked again at approval and when the money is sent.")}
          </Callout>
        )}
        {overFloat && (
          <Callout tone="warn">{tr("The receiving cash box will hold more than its float once this arrives.")}</Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !parsed.success || needsRate}
          onCancel={onClose}
          saveLabel={row ? tr("Save Changes") : tr("Save as Draft")}
        />
      </form>
    </Modal>
  );
}

/** It arrived. A cash box is confirmed with a count, which says what is short. */
export function ReceiveTransferForm({
  t,
  onClose,
  onDone,
}: {
  t: api.TreasuryTransfer;
  onClose: () => void;
  onDone: (t: api.TreasuryTransfer) => void;
}) {
  const isCash = t.target_kind === "CASH";
  const [on, setOn] = React.useState(todayISO());
  const [counted, setCounted] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const expected = n(t.target_amount);
  const shortfall = isCash && counted !== "" ? Math.round((expected - Number(counted)) * 100) / 100 : 0;
  const over = isCash && counted !== "" && Number(counted) > expected;
  const ready = !isCash || (counted !== "" && !over && (shortfall <= 0 || note.trim() !== ""));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api.receiveTransfer(t.treasury_transfer_id, {
          received_on: on || undefined,
          ...(isCash ? { counted_amount: Number(counted), count_note: note.trim() || undefined } : {}),
        }),
      );
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Confirm Receipt")}
      description={`${transferRoute(t)} · ${money(t.target_amount, t.target_currency)}`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Received On")} required>
            <DateField value={on} onChange={setOn} />
          </Field>
          {isCash && (
            <Field
              label={tr("Cash Counted")}
              required
              about={tr("Count what arrived before confirming it. A count short of what was sent needs a note, and the shortfall leaves through a payment request.")}
            >
              <Input
                type="number"
                min="0"
                step="0.01"
                className="num text-right"
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
              />
            </Field>
          )}
          {isCash && shortfall > 0 && (
            <Field label={tr("What Happened")} required className="sm:col-span-2">
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          )}
        </div>
        {isCash && t.target_custodian_name && (
          <p className="micro">
            {tr("Confirmed by the cash box custodian")}: {t.target_custodian_name}
          </p>
        )}
        {over && <Callout tone="bad">{tr("The count is more than was sent. Count again.")}</Callout>}
        {shortfall > 0 && (
          <Callout tone="warn">
            {tr("Short by")} {money(shortfall, t.target_currency)}. {tr("A payment request records it once you confirm.")}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !ready}
          onCancel={onClose}
          saveLabel={tr("Confirm Receipt")}
        />
      </form>
    </Modal>
  );
}
