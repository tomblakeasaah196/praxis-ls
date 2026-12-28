/**
 * One bill of an invoice (BIL-05): its tick, the amount it proves, and the note
 * the client reads beside it in the package. A field is saved when it is left,
 * so there is no Save to forget between twenty bills.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EyeIcon, TrashIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { trimAmount, roundedAmount } from "@/lib/amount";
import { cell, dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { InvoiceBill } from "@/lib/invoice-package-api";
import { fileProblem } from "./supporting-bills-words";

export type BillPatch = { included?: boolean; amount?: number | null; note?: string | null };

export function SupportingBillRow({
  bill,
  file,
  editable,
  showsOurCost = false,
  onChange,
  onRemove,
  onPreview,
}: {
  bill: InvoiceBill;
  /** What opening its file found; undefined until it was opened. */
  file?: string;
  editable: boolean;
  /** It stands behind a service of ours: the client would read what we paid. */
  showsOurCost?: boolean;
  onChange: (patch: BillPatch) => void;
  onRemove: () => void;
  onPreview: () => void;
}) {
  const [amount, setAmount] = React.useState(trimAmount(bill.amount));
  const [note, setNote] = React.useState(bill.note ?? "");
  // What the server holds comes back into the box it belongs to, and leaves the other alone.
  React.useEffect(() => setAmount(trimAmount(bill.amount)), [bill.amount]);
  React.useEffect(() => setNote(bill.note ?? ""), [bill.note]);

  const name = bill.file_name || tr("Supporting document");
  const ours = bill.state === "OURS";
  const problem = bill.included ? fileProblem(bill.state === "ON_FILE" ? file : bill.state) : null;

  function saveAmount() {
    const plain = roundedAmount(amount, 0);
    const next = plain.trim() === "" ? null : Number(plain);
    if (next !== null && !Number.isFinite(next)) return setAmount(trimAmount(bill.amount));
    if (next !== bill.amount) onChange({ amount: next });
  }
  function saveNote(value = note) {
    const next = value.trim() || null;
    if (next !== bill.note) onChange({ note: next });
  }

  const about = [
    bill.uploaded_by_name ? cell(bill.uploaded_by_name) : null,
    bill.uploaded_at ? dateFmt(bill.uploaded_at) : null,
    bill.source === "UPLOAD" ? tr("uploaded here") : null,
    bill.used_elsewhere > 0 ? tv("{{amount}} of it is on another invoice", { amount: money(bill.used_elsewhere, "XAF") }) : null,
  ].filter(Boolean);

  return (
    <li className="space-y-2 rounded-lg border border-line p-3">
      <div className="flex items-start gap-2">
        <Checkbox
          className="min-w-0 flex-1"
          checked={bill.included}
          disabled={!editable || ours || (!bill.included && bill.state !== "ON_FILE")}
          onCheckedChange={(included) => onChange({ included })}
          label={<span className="break-words font-medium">{name}</span>}
          hint={about.join(" · ") || undefined}
        />
        <span className="flex shrink-0 items-center gap-1">
          {ours && <Pill tone="mute">{tr("Internal Paper")}</Pill>}
          {!ours && bill.state !== "ON_FILE" && <Pill tone="bad">{bill.state === "REMOVED" ? tr("Removed") : tr("File Missing")}</Pill>}
          {bill.state === "ON_FILE" && (
            <Button size="icon" variant="ghost" aria-label={tv("Preview {{name}}", { name })} title={tr("Preview")} onClick={onPreview}>
              <EyeIcon width={16} height={16} />
            </Button>
          )}
          {/* One the file offers is unticked instead: it stays Operations' proof. */}
          {editable && bill.removable && (
            <Button size="icon" variant="ghost" aria-label={tv("Take {{name}} Off This Invoice", { name })} title={tr("Take Off This Invoice")} onClick={onRemove}>
              <TrashIcon width={16} height={16} />
            </Button>
          )}
        </span>
      </div>

      {!ours && (
        <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:pl-6">
          <label className="space-y-1">
            <span className="micro block">{tr("Amount on the Bill")}</span>
            {editable ? (
              <AmountInput
                className="num text-right"
                value={amount}
                onChange={setAmount}
                onBlur={saveAmount}
                aria-invalid={bill.included && bill.amount === null ? true : undefined}
              />
            ) : (
              <span className="num block text-sm">{bill.amount === null ? tr("Not given") : money(bill.amount, "XAF")}</span>
            )}
          </label>
          <label className="space-y-1">
            <span className="micro block">{tr("Note for the Client")}</span>
            {editable ? (
              <Input
                value={note}
                maxLength={500}
                placeholder={tr("When its name differs from the invoice's")}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => saveNote()}
              />
            ) : (
              <span className="block break-words text-sm">{bill.note || <span className="text-muted-foreground">{tr("None")}</span>}</span>
            )}
          </label>
        </div>
      )}

      {bill.sheet_note && bill.sheet_note !== bill.note && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground sm:pl-6">
          <span className="min-w-0 break-words">{tv("On the reconciliation: {{note}}", { note: bill.sheet_note })}</span>
          {editable && !ours && (
            <button type="button" className="text-primary-ink underline" onClick={() => saveNote(bill.sheet_note ?? "")}>
              {tr("Use as Note")}
            </button>
          )}
        </p>
      )}
      {showsOurCost && bill.included && <p className="text-xs text-warn sm:pl-6">{tr("The client will read what this cost us.")}</p>}
      {problem && (
        <p role="alert" className="text-xs text-bad sm:pl-6">
          {problem}
        </p>
      )}
    </li>
  );
}
