/**
 * Deposit to Ask (BIL-01): what the pro forma of an accepted quotation asks the
 * client to pay now. A share of the total, an amount, all the disbursements, the
 * full total, or to be discussed; the figure it comes to is shown while it is
 * chosen, by the rule the server keeps it with and the paper prints it with
 * (`@shared` depositAsked).
 *
 * Nobody has chosen: it starts on To Be Discussed, so no figure is ever asked of
 * a client that nobody picked.
 */
import * as React from "react";
import { depositAsked, type DepositAsked, type DepositBasis } from "@shared";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { money } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { askDeposit, type Quotation } from "@/lib/quotation-api";
import { serverWords } from "@/lib/server-words";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { errMsg } from "@/lib/use-resource";

const BASIS_LABEL: Record<DepositBasis, string> = {
  PERCENT: "A Percentage of the Total",
  AMOUNT: "An Amount",
  DISBURSEMENTS: "All the Disbursements",
  TOTAL: "The Full Total",
  TO_DISCUSS: "To Be Discussed",
};

type Props = {
  onClose: () => void;
  q: Quotation;
  onSaved: (q: Quotation) => void;
  /** Saving opens the paper: the button says so. */
  opens?: boolean;
};

export function ProFormaDialog({ open, ...rest }: Props & { open: boolean }) {
  return open ? <ProFormaWindow {...rest} /> : null;
}

function ProFormaWindow({ onClose, q, onSaved, opens }: Props) {
  const decimals = useDecimalsOf()(q.currency);
  const before = q.deposit_asked;
  const [basis, setBasis] = React.useState<DepositBasis>(before?.basis ?? "TO_DISCUSS");
  const [percent, setPercent] = React.useState(before?.percent ? String(before.percent) : "");
  const [amount, setAmount] = React.useState(before?.basis === "AMOUNT" && before.amount ? String(before.amount) : "");
  const [error, setError] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const typed = basis === "PERCENT" ? percent : basis === "AMOUNT" ? amount : null;
  const value = typed === null ? null : Number(typed);
  const asked = depositAsked.askedOn({ basis, value, total: q.total_ttc, lines: q.lines }, decimals);
  const change = (set: (v: string) => void) => (v: string) => {
    set(v);
    setError(null);
  };

  function wrong(): string | null {
    if (basis === "PERCENT" && !(Number(percent) >= 1 && Number(percent) <= 100)) return tr("Enter a percentage from 1 to 100.");
    if (basis === "AMOUNT" && !(Number(amount) > 0)) return tr("Enter the amount of the deposit.");
    const no = depositAsked.refusal(asked);
    return no && tr(no);
  }

  async function save() {
    const no = wrong();
    setError(no);
    if (no) return;
    setBusy(true);
    setFailed(null);
    try {
      onSaved(await askDeposit(q.quotation_id, { basis, value }));
    } catch (e) {
      setFailed(serverWords(errMsg(e)) || errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Deposit to Ask")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {opens ? tr("Save and Open the Pro Forma") : tr("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={tr("The Client Pays Now")}
          about={tr("What is printed on the pro forma as the amount to pay now. It pays the disbursements first, then our services. Nothing is booked, and nothing is sent until you press Send.")}
        >
          <Select
            value={basis}
            onChange={(e) => {
              setBasis(e.target.value as DepositBasis);
              setError(null);
            }}
          >
            {depositAsked.BASES.filter((b) => b !== "DISBURSEMENTS" || asked.disbursements > 0).map((b) => (
              <option key={b} value={b}>
                {tr(BASIS_LABEL[b])}
              </option>
            ))}
          </Select>
        </Field>
        {basis === "PERCENT" ? (
          <Field label={tr("Percentage")} required error={error || undefined}>
            <AmountInput className="num text-right" value={percent} onChange={change(setPercent)} placeholder="50" />
          </Field>
        ) : null}
        {basis === "AMOUNT" ? (
          <Field label={`${tr("Amount")} (${q.currency})`} required error={error || undefined}>
            <AmountInput className="num text-right" decimals={decimals} value={amount} onChange={change(setAmount)} placeholder="0" />
          </Field>
        ) : null}
        <DepositFigures asked={asked} total={q.total_ttc} currency={q.currency} />
        {failed ? <ErrorState message={failed} /> : null}
      </div>
    </Dialog>
  );
}

/** The total, what is asked now and what it leaves. More than the total is no deposit, and shows none. */
function DepositFigures({ asked, total, currency }: { asked: DepositAsked; total: number | string; currency: string }) {
  const known = asked.amount !== null && asked.amount > 0 && asked.left !== null && asked.left >= 0;
  const rows: [string, string][] = [
    [tr("Quotation Total"), money(total, currency)],
    [tr("To Pay Now"), asked.amount === null ? tr("To be discussed") : money(known ? asked.amount : null, currency)],
    ...(known ? [[tr("Left for the Final Invoice"), money(asked.left, currency)] as [string, string]] : []),
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 rounded-lg border border-line p-3 text-sm">
      {rows.map(([label, figure]) => (
        <React.Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="num text-right text-foreground">{figure}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
