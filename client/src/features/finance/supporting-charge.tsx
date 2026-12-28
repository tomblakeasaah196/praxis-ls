/**
 * One charge of an invoice, with the bills that prove it (BIL-05): what the
 * client is asked, what the bills come to, and whether the two agree.
 */
import * as React from "react";
import { invoicePackage } from "@shared";
import { Button } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Textarea } from "@/components/ui/textarea";
import { cell, money } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";
import type { InvoiceBill, InvoiceCharge } from "@/lib/invoice-package-api";
import { SupportingBillRow, type BillPatch } from "./supporting-bill-row";
import { chargeAnchor, chargeName, chargeTone, chargeWord } from "./supporting-bills-words";

export function SupportingCharge({
  charge,
  files,
  editable,
  mayExplainDifference,
  onAdd,
  onChange,
  onRemove,
  onReason,
  onPreview,
}: {
  charge: InvoiceCharge;
  files: Map<string, string>;
  editable: boolean;
  /** Issued before its bills were checked: a difference can no longer be corrected, so it is explained. */
  mayExplainDifference: boolean;
  onAdd: () => void;
  onChange: (bill: InvoiceBill, patch: BillPatch) => void;
  onRemove: (bill: InvoiceBill) => void;
  onReason: (reason: string | null) => void;
  onPreview: (bill: InvoiceBill) => void;
}) {
  const name = chargeName(charge);
  const family = localName(charge.family.en, charge.family.fr);
  const ticked = charge.bills.some((b) => b.included);
  const left = charge.billed - (charge.covered ?? 0);
  // A reason speaks for a charge without a bill, and for an old invoice whose figures cannot change any more.
  const asksReason = charge.repaid && (!ticked || (mayExplainDifference && charge.state !== "MATCHED"));
  const lines = charge.line_nos.join(", ");

  return (
    <section id={chargeAnchor(charge.dictionary_item_id)} aria-label={name} className="scroll-mt-24 space-y-3 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 className="break-words font-medium text-foreground">{name}</h3>
          <p className="micro">
            {[tn(charge.line_nos.length, "Line {{lines}}", "Lines {{lines}}", { lines }), family && family !== name ? tv("Printed under {{family}}", { family }) : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm">
          <span>
            <span className="micro mr-1.5">{tr("Invoiced")}</span>
            <span className="num font-medium">{money(charge.billed, "XAF")}</span>
          </span>
          {charge.repaid && (
            <span>
              <span className="micro mr-1.5">{tr("Bills")}</span>
              <span className="num font-medium">{money(charge.covered ?? 0, "XAF")}</span>
            </span>
          )}
          <Pill tone={chargeTone(charge.state)}>{chargeWord(charge.state)}</Pill>
        </div>
      </div>

      {charge.state === "MISMATCH" && (
        <p className="text-sm text-bad">
          {left > 0 ? tv("{{amount}} more on the invoice than on its bills.", { amount: money(left, "XAF") }) : tv("{{amount}} more on the bills than on the invoice.", { amount: money(-left, "XAF") })}
        </p>
      )}

      {charge.bills.length > 0 && (
        <ul className="space-y-2">
          {charge.bills.map((b) => (
            <SupportingBillRow
              key={b.doc_id}
              bill={b}
              file={files.get(b.doc_id)}
              editable={editable}
              showsOurCost={!charge.repaid}
              onChange={(patch) => onChange(b, patch)}
              onRemove={() => onRemove(b)}
              onPreview={() => onPreview(b)}
            />
          ))}
        </ul>
      )}

      {editable && (
        <Button size="sm" variant="outline" icon={<PlusIcon width={14} height={14} />} onClick={onAdd}>
          {tr("Add a Bill")}
        </Button>
      )}

      {asksReason && <Reason charge={charge} editable={editable} withBills={ticked} onSave={onReason} />}
    </section>
  );
}

/** Why a charge has no bill: the approver reads it, and it is printed on the package. */
function Reason({ charge, editable, withBills, onSave }: { charge: InvoiceCharge; editable: boolean; withBills: boolean; onSave: (reason: string | null) => void }) {
  const [text, setText] = React.useState(charge.reason ?? "");
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string>();
  React.useEffect(() => setText(charge.reason ?? ""), [charge.reason]);

  if (!editable || (charge.reason && !open)) {
    if (!charge.reason) return null;
    return (
      <div className="space-y-1 rounded-lg border border-line p-3 text-sm">
        <p className="micro">{withBills ? tr("Why the Amounts Differ") : tr("Why There Is No Bill")}</p>
        <p className="break-words">{charge.reason}</p>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {charge.reason_by_name && <span>{cell(charge.reason_by_name)}</span>}
          {editable && (
            <>
              <button type="button" className="text-primary-ink underline" onClick={() => setOpen(true)}>
                {tr("Change")}
              </button>
              <button type="button" className="text-primary-ink underline" onClick={() => onSave(null)}>
                {tr("Take Back")}
              </button>
            </>
          )}
        </p>
      </div>
    );
  }
  if (!open)
    return (
      <button type="button" className="block text-sm text-primary-ink underline" onClick={() => setOpen(true)}>
        {withBills ? tr("Explain the Difference") : tr("There Is No Bill for This Charge")}
      </button>
    );

  function save() {
    const said = text.trim();
    if (said.length < invoicePackage.REASON_MIN) return setError(tv("Say why in at least {{n}} characters.", { n: invoicePackage.REASON_MIN }));
    setError(undefined);
    onSave(said);
    setOpen(false);
  }
  return (
    <div className="space-y-2">
      <Field
        label={withBills ? tr("Why the Amounts Differ") : tr("Why There Is No Bill")}
        hint={tr("The approver reads it, and the client sees it in the package.")}
        error={error}
      >
        <Textarea rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" onClick={save}>
          {tr("Save Reason")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setText(charge.reason ?? "");
            setError(undefined);
            setOpen(false);
          }}
        >
          {tr("Cancel")}
        </Button>
      </div>
    </div>
  );
}
