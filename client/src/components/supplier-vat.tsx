import { FigureBox } from "@/components/figure-box";
import { Select } from "@/components/ui/modal";
import { amount } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { followSupplierVat, supplierVatOn, type Net, type SupplierVat } from "@/lib/supplier-vat";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { rateOf, rateText, vatChoices, type VatCode } from "@/lib/vat";

const NONE = "none";
const TYPED = "typed";

/**
 * The supplier's VAT on a charge paid for the client: which rate, and what it
 * comes to. The same choices as on the costing sheet (none, a rate, the amount
 * typed), on the quotation and on the invoice alike.
 */
export function SupplierVatField({ name, vat, net, codes, prefer, currency, onChange, compact = false }: {
  /** The line, as a screen reader names it. */
  name: string;
  vat: Partial<SupplierVat>;
  /** What it is charged on. */
  net: Net;
  codes: VatCode[];
  /** The company's own standard code, offered when several read the same. */
  prefer?: string | null;
  currency: string;
  onChange: (next: SupplierVat) => void;
  /** In a table's row, where every control is small. */
  compact?: boolean;
}) {
  const decimals = useDecimalsOf()(currency);
  const typed = vat.supplier_vat_rate === null;
  const rate = vat.supplier_vat_rate ?? 0;
  const rates = vatChoices(codes, { prefer, zero: false });
  const rateOfCode = (id: string) => rateOf(codes.find((c) => c.tax_code_id === id)?.rate_percent) ?? 0;
  const known = rates.find((c) => rateOfCode(c.tax_code_id) === rate);
  // A rate no code carries is shown as itself, never as "No VAT".
  const choice = typed ? TYPED : rate > 0 ? (known?.tax_code_id ?? `rate:${rate}`) : NONE;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {/* The list fills whatever holds it: held here, the amount stays beside it. */}
      <span className={compact ? "w-36 shrink-0" : "min-w-0 flex-1"}>
        <Select
          value={choice}
          aria-label={tv("Supplier VAT on {{name}}", { name })}
          className={compact ? "h-8 py-0 text-xs" : ""}
          onChange={(e) => {
            const picked = e.target.value;
            if (picked === TYPED) return onChange({ supplier_vat_amount: followSupplierVat(vat, net, decimals).supplier_vat_amount, supplier_vat_rate: null });
            onChange(supplierVatOn(net, picked === NONE ? 0 : picked.startsWith("rate:") ? rate : rateOfCode(picked), decimals));
          }}
        >
          <option value={NONE}>{tr("No VAT")}</option>
          {rates.map((c) => (
            <option key={c.tax_code_id} value={c.tax_code_id}>
              {c.label}
            </option>
          ))}
          {choice.startsWith("rate:") ? <option value={choice}>{`${tr("VAT")} ${rateText(rate)}`}</option> : null}
          <option value={TYPED}>{tr("Type the Amount")}</option>
        </Select>
      </span>
      {typed ? (
        <FigureBox
          ariaLabel={tv("Supplier VAT amount of {{name}}", { name })}
          className={compact ? "h-8 w-28 text-xs" : "w-32"}
          value={vat.supplier_vat_amount ?? ""}
          onText={(v) => onChange({ supplier_vat_amount: v, supplier_vat_rate: null })}
        />
      ) : (
        <span className="num ml-auto whitespace-nowrap text-xs text-foreground">{amount(vat.supplier_vat_amount || 0, currency)}</span>
      )}
    </span>
  );
}
