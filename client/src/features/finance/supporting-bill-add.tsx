/**
 * Add a Bill to one charge of an invoice (BIL-05): a new file, or a document
 * the operations file already has. A new one also goes on the file's
 * reconciliation sheet, where Operations sees it.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { roundedAmount } from "@/lib/amount";
import { PROOF_ACCEPT, PROOF_MAX_BYTES } from "@/lib/cost-proof";
import { cell, dateFmt, money } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { addInvoiceBill, listInvoiceFileDocuments, uploadInvoiceBill, type FileDocument, type InvoiceCharge, type InvoicePackage } from "@/lib/invoice-package-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { useUpload } from "@/lib/use-upload";
import { chargeName } from "./supporting-bills-words";

type From = "UPLOAD" | "FILE";

export function AddBillDialog({
  invoiceId,
  charge,
  onClose,
  onAdded,
}: {
  invoiceId: string;
  charge: InvoiceCharge;
  onClose: () => void;
  onAdded: (pack: InvoicePackage) => void;
}) {
  const left = charge.repaid ? Math.max(0, charge.billed - (charge.covered ?? 0)) : 0;
  const [from, setFrom] = React.useState<From>("UPLOAD");
  // One bill for the whole charge is the usual case: what is still to prove is proposed.
  const [amount, setAmount] = React.useState(left > 0 ? String(left) : "");
  const [note, setNote] = React.useState("");
  const [docId, setDocId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<{ amount?: string; form?: string }>({});
  const plain = roundedAmount(amount, 0).trim();

  const upload = useUpload<InvoicePackage>({
    profile: "document",
    maxBytes: PROOF_MAX_BYTES,
    // The amount is typed after the file is picked, and both leave together.
    autoStart: false,
    send: async (file, ctx) => {
      const pack = await uploadInvoiceBill(invoiceId, file, { dictionary_item_id: charge.dictionary_item_id, amount: plain, note: note.trim() }, ctx);
      // Here, and not when all are done: Retry sends one file without saying so.
      onAdded(pack);
      return pack;
    },
  });

  async function add() {
    if (charge.repaid && plain === "") return setErrors({ amount: tr("Enter the amount on this bill.") });
    setErrors({});
    if (from === "UPLOAD") return upload.items.length ? upload.start() : setErrors({ form: tr("Choose the bill to upload.") });
    if (!docId) return setErrors({ form: tr("Choose a document of the file.") });
    setBusy(true);
    try {
      onAdded(await addInvoiceBill(invoiceId, { dictionary_item_id: charge.dictionary_item_id, doc_id: docId, amount: plain === "" ? null : Number(plain), note: note.trim() || null }));
    } catch (e) {
      setErrors({ form: errMsg(e) });
    } finally {
      setBusy(false);
    }
  }

  const working = busy || upload.busy;
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      dismissible={!working}
      title={tv("Add a Bill to {{charge}}", { charge: chargeName(charge) })}
      description={tr("A new file also goes on the file's reconciliation, where Operations sees it.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={working}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void add()} loading={working}>
            {tr("Add Bill")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Segmented<From>
          label={tr("Where the bill comes from")}
          value={from}
          onChange={(next) => {
            setErrors({});
            setFrom(next);
          }}
          options={[
            { value: "UPLOAD", label: tr("Upload New") },
            { value: "FILE", label: tr("Already in This File") },
          ]}
        />
        {from === "UPLOAD" ? (
          <div className="space-y-2">
            <FilePicker accept={PROOF_ACCEPT} onPick={upload.pick} label={tr("Attach the bill or receipt")} hint={tr("PDF, photo, Word or Excel, up to 15 MB.")} />
            <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
          </div>
        ) : (
          <FileDocuments invoiceId={invoiceId} already={new Set(charge.bills.map((b) => b.doc_id))} value={docId} onPick={setDocId} />
        )}
        <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <Field
            label={tr("Amount on the Bill")}
            required={charge.repaid}
            error={errors.amount}
            hint={charge.repaid ? tv("{{amount}} left to prove", { amount: money(left, "XAF") }) : undefined}
          >
            <AmountInput className="num text-right" value={amount} onChange={setAmount} decimals={0} />
          </Field>
          <Field label={tr("Note for the Client")} about={tr("Optional. It is printed beside the bill in the package, for a bill whose name differs from the invoice's.")}>
            <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {errors.form && <ErrorState message={errors.form} />}
      </div>
    </Dialog>
  );
}

/** What the operations file already holds, less this app's own papers. */
function FileDocuments({ invoiceId, already, value, onPick }: { invoiceId: string; already: Set<string>; value: string; onPick: (docId: string) => void }) {
  const docs = useResource(() => listInvoiceFileDocuments(invoiceId), [invoiceId], { fresh: true });
  const [find, setFind] = React.useState("");
  if (docs.error) return <ErrorState message={docs.error} />;
  if (!docs.data) return <SkeletonTable rows={3} cols={2} />;
  const free = docs.data.filter((d) => !already.has(d.doc_id));
  if (!free.length) return <EmptyState title={tr("No other document on this file")} hint={tr("Upload the bill instead.")} />;
  const words = find.trim().toLowerCase();
  const nameOf = (d: FileDocument) => d.file_name || tr("Document");
  const shown = words ? free.filter((d) => `${nameOf(d)} ${d.kind_en ?? ""} ${d.kind_fr ?? ""}`.toLowerCase().includes(words)) : free;
  return (
    <div className="space-y-2">
      {free.length > 6 && <Input type="search" aria-label={tr("Search the file's documents")} placeholder={tr("Search")} value={find} onChange={(e) => setFind(e.target.value)} />}
      <div className="max-h-64 overflow-y-auto rounded-lg border border-line p-3">
        {shown.length ? (
          <RadioGroup
            aria-label={tr("Documents of This File")}
            value={value}
            onValueChange={onPick}
            options={shown.map((d) => ({
              value: d.doc_id,
              label: nameOf(d),
              hint: [localName(d.kind_en, d.kind_fr), d.uploaded_by_name ? cell(d.uploaded_by_name) : null, d.uploaded_at ? dateFmt(d.uploaded_at) : null].filter(Boolean).join(" · "),
            }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Nothing matches your search.")}</p>
        )}
      </div>
    </div>
  );
}
