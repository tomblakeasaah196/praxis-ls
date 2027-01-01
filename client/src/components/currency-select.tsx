/**
 * The currencies this tenant actually runs in.
 *
 * NOT `SmartCurrencyPicker`, and the difference matters. That control searches
 * the whole ISO-4217 catalogue, because Settings › Currencies is where you go to
 * ADD one. Everywhere else — a salary, a costing line, an allowance — the answer
 * has to be a currency the tenant has already set up: `salary_currency` is
 * `char(3) REFERENCES currency(code)`, so anything else is a foreign-key
 * violation dressed up as a save failure, and a free-text box invites exactly
 * that (an employee salary in "CFA" or "FCFA" — neither is a code).
 *
 * The base currency leads the list and is marked, because it is the answer
 * nine times in ten and the tenant may not run in XAF.
 *
 * Anyone signed in can read the list (`GET /currencies` is a pick-list since
 * 08/12/2026, see src/middleware/pick-list.js), so a form no longer depends on
 * its user holding the Currencies screen. If the read still fails, the empty
 * option says so: a dropdown with nothing in it reads as "this tenant has no
 * currencies", which is never true.
 *
 * @example
 * <Field label="Currency">
 *   <CurrencySelect value={f.salary_currency} onChange={(v) => set("salary_currency", v)} />
 * </Field>
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { currencyName } from "@/lib/names";
import { Select } from "@/components/ui/modal";
import { useResource } from "@/lib/use-resource";
import { listCurrencies } from "@/lib/masterdata-api";
import { useBaseCurrency } from "@/lib/use-base-currency";

export function CurrencySelect({
  value,
  onChange,
  /** Shown as the empty option. Omit `allowEmpty` to make the field required-ish. */
  placeholder = tr("Choose a currency"),
  allowEmpty = true,
  disabled = false,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  className,
}: {
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
  allowEmpty?: boolean;
  /** Read, not chosen: a record that is locked, or a reader who may not change it. */
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  /** From `<Field>`: what is wrong with the choice, and where it is said. */
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  className?: string;
}) {
  const currencies = useResource(() => listCurrencies(), []);
  const base = useBaseCurrency();

  const rows = React.useMemo(() => {
    const active = (currencies.data || []).filter((c) => c.is_active !== false);
    // Base first, then alphabetical. A tenant with forty currencies configured
    // should not scroll past AED to reach the one they pay salaries in.
    return active.sort((a, b) => {
      if (a.code === base) return -1;
      if (b.code === base) return 1;
      return a.code.localeCompare(b.code);
    });
  }, [currencies.data, base]);

  // A value the tenant has since deactivated (or that predates the currency
  // master) must still be shown — a select that silently drops the saved code
  // renders as empty and the next save clears a field nobody meant to touch.
  const current = (value || "").toUpperCase();
  const orphan = current && !rows.some((c) => c.code === current);
  const failed = !!currencies.error;

  return (
    <Select
      id={id}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-invalid={failed || invalid || undefined}
      title={failed ? String(currencies.error) : undefined}
      className={className}
      value={current}
      onChange={(e) => onChange(e.target.value)}
    >
      {(allowEmpty || !current || failed) && (
        <option value="">{failed ? tr("Couldn't load currencies") : placeholder}</option>
      )}
      {orphan && (
        <option value={current}>{tv("{{code}} (not in your currency list)", { code: current })}</option>
      )}
      {rows.map((c) => (
        <option key={c.code} value={c.code}>
          {/* "XAF (CFA Franc BEAC)"; the base currency says so after a comma. */}
          {[c.name ? `${c.code} (${currencyName(c.code, c.name)})` : c.code, c.code === base ? tr("base currency") : null].filter(Boolean).join(", ")}
        </option>
      ))}
    </Select>
  );
}
