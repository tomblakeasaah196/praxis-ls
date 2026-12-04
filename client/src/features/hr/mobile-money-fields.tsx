/**
 * The three mobile money inputs, shared by the dossier's edit form and the
 * new-employee wizard so the two cannot drift apart.
 *
 * Drawn when the pay method is mobile money, or when the draft already holds any
 * part of a wallet (`showsMobileMoney`), so a saved number is never hidden from
 * editing. The operator is free text, not a list: the employee import writes
 * whatever the sheet said ("Orange Money"), and a closed list would have no
 * option to show it.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { showsMobileMoney, type EmployeeDraft } from "./employee-form-model";

type Props = {
  f: EmployeeDraft;
  set: <K extends keyof EmployeeDraft>(k: K, v: EmployeeDraft[K]) => void;
};

export function MobileMoneyFields({ f, set }: Props) {
  // Latched: the inputs stay once they have appeared. Without it, clearing the
  // last character of a wallet on a bank-paid employee would remove the boxes
  // from under the cursor.
  const shown = showsMobileMoney(f);
  const latched = React.useRef(false);
  if (shown) latched.current = true;
  if (!shown && !latched.current) return null;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={tr("Mobile Money Operator")}>
        <Input
          value={f.mobile_money_operator}
          onChange={(e) => set("mobile_money_operator", e.target.value)}
          placeholder="MTN / Orange"
        />
      </Field>
      <Field label={tr("Mobile Money Number")}>
        <Input
          type="tel"
          value={f.mobile_money_number}
          onChange={(e) => set("mobile_money_number", e.target.value)}
          placeholder="+237 6 99 00 00 00"
        />
      </Field>
      <Field label={tr("Mobile Money Holder")}>
        <Input
          value={f.mobile_money_name}
          onChange={(e) => set("mobile_money_name", e.target.value)}
        />
      </Field>
    </div>
  );
}
