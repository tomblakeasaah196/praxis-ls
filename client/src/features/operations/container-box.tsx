/**
 * One container on a line: its number and its seal, and under More Details what
 * a charge per box and per day needs.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { tr, tv } from "@/lib/i18n";
import { CheckThisNumber } from "./check-this-number";
import { useBoxLeft } from "./use-box-left";
import { at, numbersIn, type BoxDraft } from "./container-draft";

export function ContainerBox({
  box,
  n,
  errors,
  numberError,
  onChange,
  onPasteNumbers,
  onRemove,
}: {
  box: BoxDraft;
  /** Its place on the line, from 1. */
  n: number;
  errors: Map<string, string>;
  /** What Save would refuse of its number. Said as soon as nobody is typing it. */
  numberError?: string;
  onChange: (patch: Partial<BoxDraft>) => void;
  /** More than one number was pasted: the line shares them out. */
  onPasteNumbers: (numbers: string[]) => void;
  onRemove: () => void;
}) {
  const wrong = (field: string) => {
    const message = errors.get(at(box.key, field));
    return message ? tr(message) : undefined;
  };
  const [typing, setTyping] = React.useState(false);
  const left = useBoxLeft(() => setTyping(false));
  const wrongNumber = wrong("container_no") ?? (numberError && !typing ? tr(numberError) : undefined);
  const name = tv("Container {{n}}", { n });
  return (
    <div role="group" aria-label={name} data-box={box.key} className="space-y-2 rounded-md border border-border/60 bg-background p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <Field label={tr("Container Number")} error={wrongNumber} className="sm:col-span-6">
          <Input
            className="num uppercase placeholder:normal-case"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            placeholder="MSKU1234565"
            value={box.container_no}
            onChange={(e) => {
              setTyping(true);
              onChange({ container_no: e.target.value.toUpperCase() });
            }}
            onBlur={left}
            onPaste={(e) => {
              const numbers = numbersIn(e.clipboardData.getData("text"));
              if (numbers.length < 2) return;
              e.preventDefault();
              onPasteNumbers(numbers);
            }}
          />
        </Field>
        <Field label={tr("Seal Number")} error={wrong("seal_no")} className="sm:col-span-6">
          <Input
            className="num"
            autoComplete="off"
            maxLength={40}
            value={box.seal_no}
            onChange={(e) => onChange({ seal_no: e.target.value })}
          />
        </Field>
      </div>
      {wrongNumber ? null : <CheckThisNumber value={box.container_no} />}

      {box.open ? (
        <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-12">
          <Field label={tr("Gross Weight (Kg)")} error={wrong("gross_weight_kg")} className="sm:col-span-3">
            <AmountInput measure className="num" value={box.gross_weight_kg} onChange={(v) => onChange({ gross_weight_kg: v })} />
          </Field>
          <Field label={tr("Tare (Kg)")} error={wrong("tare_kg")} className="sm:col-span-3">
            <AmountInput measure className="num" value={box.tare_kg} onChange={(v) => onChange({ tare_kg: v })} />
          </Field>
          {/* No number keypad: a phone's has no minus sign, and a reefer is set to -18. */}
          <Field label={tr("Temperature (°C)")} error={wrong("temperature_c")} className="sm:col-span-3">
            <Input
              className="num"
              autoComplete="off"
              maxLength={8}
              placeholder="-18"
              value={box.temperature_c}
              onChange={(e) => onChange({ temperature_c: e.target.value })}
            />
          </Field>
          <Field
            label={tr("IMDG Class")}
            about={tr("The dangerous goods class on the shipping papers. Leave it blank when the goods are not dangerous.")}
            error={wrong("imdg_class")}
            className="sm:col-span-3"
          >
            <Input maxLength={10} placeholder="3" value={box.imdg_class} onChange={(e) => onChange({ imdg_class: e.target.value })} />
          </Field>
          <Field label={tr("Discharged")} error={wrong("discharged_on")} className="sm:col-span-4">
            <DateField value={box.discharged_on} onChange={(iso) => onChange({ discharged_on: iso })} />
          </Field>
          <Field label={tr("Out of Port")} error={wrong("out_of_port_on")} className="sm:col-span-4">
            <DateField value={box.out_of_port_on} onChange={(iso) => onChange({ out_of_port_on: iso })} />
          </Field>
          <Field label={tr("Returned Empty")} error={wrong("returned_on")} className="sm:col-span-4">
            <DateField value={box.returned_on} onChange={(iso) => onChange({ returned_on: iso })} />
          </Field>
          <Field label={tr("Notes")} error={wrong("notes")} className="sm:col-span-12">
            <Input maxLength={400} value={box.notes} onChange={(e) => onChange({ notes: e.target.value })} />
          </Field>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={box.open}
          onClick={() => onChange({ open: !box.open })}
        >
          {box.open ? tr("Fewer Details") : tr("More Details")}
        </Button>
        {box.note ? (
          <span className="micro text-muted-foreground">
            {tv("On delivery note {{number}}", { number: box.note.doc_number || "" })}
          </span>
        ) : (
          /* @access:open takes a box out of this form; nothing is written until the containers are saved */
          <Button type="button" size="sm" variant="ghost" aria-label={tv("Remove {{name}}", { name })} onClick={onRemove}>
            <XIcon width={14} height={14} aria-hidden />
            {tr("Remove")}
          </Button>
        )}
      </div>
    </div>
  );
}
