/**
 * The second amount of money that changes currency: worked out at the day's
 * rate, with that rate under it, until somebody types what was really taken or
 * agreed. Emptied, it follows the day's rate again.
 */
import { AmountInput } from "@/components/amount-input";
import { Field } from "@/components/ui/modal";
import { rateLine, type CrossRate } from "@/lib/use-exchange";
import { useDecimalsOf } from "@/lib/use-base-currency";

export function OtherAmount({
  label,
  about,
  exchange,
  side,
  value,
  onChange,
}: {
  label: string;
  about: string;
  exchange: CrossRate;
  /** Which of the two this one is: the account's own amount, or the document's. */
  side: "account" | "document";
  value: string;
  onChange: (plain: string) => void;
}) {
  const decimalsOf = useDecimalsOf();
  const { data, error } = exchange;
  const worked = data ? String(side === "account" ? data.account_amount : data.amount) : "";
  return (
    <Field label={label} about={about} hint={data ? rateLine(data) : undefined} error={error || undefined}>
      <AmountInput
        className="num text-right"
        decimals={decimalsOf(side === "account" ? exchange.accountCurrency : exchange.currency)}
        value={value || worked}
        onChange={(v) => onChange(v === worked ? "" : v)}
      />
    </Field>
  );
}
