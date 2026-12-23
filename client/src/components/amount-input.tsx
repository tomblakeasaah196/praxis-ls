/**
 * A money field: grouped while it is read, as typed while it is being typed
 * (Empower QA PEO-44). `value` and `onChange` carry the plain number as text,
 * so the form around it sends what it always did.
 */
import * as React from "react";
import { Input } from "@/components/ui/input";
import { groupedAmount, plainAmount } from "@/lib/amount";
import { useSelectOnEntry } from "@/lib/use-select-on-entry";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (plain: string) => void;
};

export function AmountInput({ value, onChange, onFocus, onBlur, ...rest }: Props) {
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
      value={typing ?? groupedAmount(value)}
      onFocus={(e) => {
        setTyping(value);
        onFocus?.(e);
      }}
      onChange={(e) => {
        setTyping(e.target.value);
        onChange(plainAmount(e.target.value));
      }}
      onBlur={(e) => {
        setTyping(null);
        onBlur?.(e);
      }}
    />
  );
}
