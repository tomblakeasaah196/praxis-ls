/**
 * Give a Deposit Back (INV-29): what no invoice used of a client's deposit. It
 * asks for the money, like every payment: Finance pays it from the payment
 * request it makes, and until then no invoice takes that part off.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { requestPayment } from "@/lib/costing-api";
import type { DepositRow } from "@/lib/deposit-invoice-api";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useBaseCurrency, useDecimalsOf } from "@/lib/use-base-currency";
import { errMsg } from "@/lib/use-resource";

type Props = { onClose: () => void; onAsked: () => void };

export function RefundDeposit({ row, ...rest }: Props & { row: DepositRow | null }) {
  return row ? <RefundWindow row={row} {...rest} /> : null;
}

function RefundWindow({ row, onClose, onAsked }: Props & { row: DepositRow }) {
  const toast = useToast();
  const decimals = useDecimalsOf()(useBaseCurrency());
  const [advanceId, setAdvanceId] = React.useState(row.refundable[0].advance_id);
  const left = row.refundable.find((d) => d.advance_id === advanceId)?.left ?? 0;
  /** All of it until somebody types. */
  const [typed, setTyped] = React.useState<string | null>(null);
  const amount = Number(typed ?? left);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const wrong = !(amount > 0) ? tr("Enter the amount to give back.") : amount > left ? tv("Only {{amount}} is left of this deposit.", { amount: money(left) }) : null;

  async function ask() {
    setTried(true);
    if (wrong) return;
    setBusy(true);
    setError(null);
    try {
      const made = await requestPayment({ source_kind: "DEPOSIT_REFUND", source_id: advanceId, amount });
      toast.success(tv("Payment request {{number}} sent to Finance", { number: made.doc_number || made.ref || "" }));
      onAsked();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Give a Deposit Back")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void ask()} loading={busy}>
            {tr("Request Refund")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Callout tone="info">
          {tv("{{client}} has {{amount}} left on {{number}} that no invoice used.", {
            client: row.client_name || tr("The client"),
            amount: money(left),
            number: row.doc_number || tr("this deposit"),
          })}
        </Callout>
        {row.refundable.length > 1 && (
          <Field label={tr("Payment to Give Back")}>
            <Select
              value={advanceId}
              onChange={(e) => {
                setAdvanceId(e.target.value);
                setTyped(null);
              }}
            >
              {row.refundable.map((d) => (
                <option key={d.advance_id} value={d.advance_id}>
                  {[d.number, money(d.left)].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label={tr("Amount")}
          required
          error={tried && wrong ? wrong : undefined}
          about={tr("Finance pays it from the payment request this makes. Until it is paid or refused, no invoice takes this part off.")}
        >
          <AmountInput className="num text-right" decimals={decimals} value={typed ?? String(left)} onChange={setTyped} />
        </Field>
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}
