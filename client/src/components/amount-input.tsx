/**
 * A money field: grouped while it is read, as typed while it is being typed
 * (Empower QA PEO-44). `value` and `onChange` carry the plain number as text,
 * so the form around it sends what it always did.
 */
import * as React from "react";
import { Input } from "@/components/ui/input";
import { groupedAmount, plainAmount, plainMeasure } from "@/lib/amount";
import { useSelectOnEntry } from "@/lib/use-select-on-entry";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (plain: string) => void;
  /** It is a weight, a volume or a count, not money: three decimals, and a point
   *  is always a decimal point (12.345 m³). */
  measure?: boolean;
};

export function AmountInput({ value, onChange, onFocus, onBlur, measure, ...rest }: Props) {
  // What is on screen while the field has the caret. Null when it does not:
  // the grouped amount is drawn from the value then.
  const [typing, setTyping] = React.useState<string | null>(null);
  const box = useSelectOnEntry(typing !== null);
  return (
    <Input
      {...rest}
      ref={box}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={typing ?? groupedAmount(value, measure ? 3 : 2)}
      onFocus={(e) => {
        setTyping(value);
        onFocus?.(e);
      }}
      onChange={(e) => {
        setTyping(e.target.value);
        onChange(measure ? plainMeasure(e.target.value) : plainAmount(e.target.value));
      }}
      onBlur={(e) => {
        setTyping(null);
        onBlur?.(e);
      }}
    />
  );
}
