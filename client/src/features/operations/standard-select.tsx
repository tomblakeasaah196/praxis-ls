/**
 * A question answered from one of the company's own lists: the customs regime,
 * the Incoterm, the unit of a weight. One list for every service (FIL-01).
 *
 * Each choice says when to use it under its name. A regime reads "IMP (IM4) Home
 * Use", the CAMCIS code first and the old one beside it. The lists are kept in
 * Master Data, Operating Standards. One that is missing is added from here, by
 * whoever may change those lists (MOD-84), and is then offered everywhere.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { StandardValueDialog } from "@/features/masterdata/standard-value-dialog";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { asSelectOptions, standardChoice, type StandardChoice, type StandardKind } from "./standard-choices";

const ADD: Record<StandardKind, string> = {
  CUSTOMS_REGIME: "Add a Customs Regime",
  INCOTERM: "Add an Incoterm",
  WEIGHT_UNIT: "Add a Weight Unit",
};

export function StandardSelect({
  kind,
  choices,
  value,
  onChange,
  blank,
  more = [],
  ...aria
}: {
  kind: StandardKind;
  choices: StandardChoice[];
  value: string;
  onChange: (code: string) => void;
  /** What the unanswered choice reads. */
  blank: string;
  /** Choices after the list: "Another regime". */
  more?: { value: string; label: string }[];
} & Omit<React.ComponentProps<typeof Select>, "value" | "onChange" | "children" | "options">) {
  const can = useCan("MOD-84");
  const [adding, setAdding] = React.useState(false);
  const [added, setAdded] = React.useState<StandardChoice[]>([]);
  const all = [...choices, ...added.filter((a) => !choices.some((c) => c.value === a.value))];

  return (
    <div className="space-y-1">
      <Select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        options={[{ value: "", label: blank }, ...asSelectOptions(all), ...more]}
        {...aria}
      />
      {can("create") && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(true)}>
          {tr(ADD[kind])}
        </Button>
      )}
      {adding && (
        <StandardValueDialog
          kind={kind}
          onClose={() => setAdding(false)}
          onSaved={(row) => {
            setAdded((s) => [...s, standardChoice(row)]);
            onChange(row.code);
          }}
        />
      )}
    </div>
  );
}
