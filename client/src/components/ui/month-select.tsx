/**
 * MonthSelect: choose a month, "December 2026", from a list.
 *
 * WHY NOT `<input type="month">`. The browser draws that one itself: Chrome
 * writes it in the language of the browser rather than of Praxis, Firefox draws
 * a plain text box that wants "2026-12", and neither takes the tenant's look
 * (Empower QA PAY-45). A list of months is one labelled control everywhere, the
 * phone opens its own picker for it, and typing "dec" finds December.
 *
 * The value is "YYYY-MM", as the API takes it. `from` and `to` bound the list;
 * a value outside them is still listed, so opening an old record never changes
 * its month.
 *
 * @example
 * <Field label={tr("Starting")} required>
 *   <MonthSelect value={first} onChange={setFirst} from={thisMonth()} to={addMonths(thisMonth(), 24)} />
 * </Field>
 */
import * as React from "react";
import { Select } from "@/components/ui/modal";
import { addMonths, monthsBetween, monthYear } from "@/lib/months";
import { tr } from "@/lib/i18n";

type Props = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange"> & {
  value: string;
  onChange: (month: string) => void;
  /** First and last month offered, "YYYY-MM". A year back and two ahead by default. */
  from?: string;
  to?: string;
};

export const MonthSelect = React.forwardRef<HTMLSelectElement, Props>(
  ({ value, onChange, from, to, ...props }, ref) => {
    const now = new Date().toISOString().slice(0, 7);
    const months = monthsBetween(from || addMonths(now, -12), to || addMonths(now, 24));
    if (value && !months.includes(value)) {
      months.push(value);
      months.sort();
    }
    return (
      <Select ref={ref} value={value} onChange={(e) => onChange(e.target.value)} {...props}>
        {!value && <option value="">{tr("Choose a month")}</option>}
        {months.map((m) => (
          <option key={m} value={m}>
            {monthYear(m)}
          </option>
        ))}
      </Select>
    );
  },
);
MonthSelect.displayName = "MonthSelect";
