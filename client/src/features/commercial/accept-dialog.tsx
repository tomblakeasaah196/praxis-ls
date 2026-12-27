/**
 * Record Acceptance (owner and CEO, 27/12/2026; QUO-8): how the client said
 * yes, and what proves it. Three ways, and the fields follow the one chosen: an
 * email found in the mailbox, the copy they signed, or their purchase order
 * with its number. The proof is required, because recording it opens the
 * operations file and cannot be undone; it is kept on the quotation and among
 * the documents of that file.
 *
 * `Accepted` is what the quotation then says about it.
 */
import * as React from "react";
import { quotation as shared, type QuotationAcceptanceWay } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { VaultPreviewDialog } from "@/components/vault-preview-dialog";
import { SignedCopyField } from "@/features/operations/signed-copy-field";
import { useSignedCopy } from "@/features/operations/use-signed-copy";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { acceptanceEmailsPath, recordAcceptance, uploadAcceptanceFile, type AcceptanceEmail, type Quotation } from "@/lib/quotation-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { serverWords } from "@/lib/server-words";
import { errMsg } from "@/lib/use-resource";
import { partyName } from "./quotation-model";

const WAY_LABEL: Record<QuotationAcceptanceWay, string> = {
  EMAIL: "By Email",
  SIGNED_COPY: "Signed Copy",
  PURCHASE_ORDER: "Purchase Order",
};

type Props = { onClose: () => void; q: Quotation; onDone: () => void };

export function AcceptDialog({ open, ...rest }: Props & { open: boolean }) {
  return open ? <AcceptWindow {...rest} /> : null;
}

function AcceptWindow({ onClose, q, onDone }: Props) {
  const id = q.quotation_id;
  const party = partyName(q);
  const readsMail = useCanOpenRoute()("/comms/mail");
  const ways = shared.ACCEPTANCE_WAYS.filter((w) => w !== "EMAIL" || readsMail);
  const [how, setHow] = React.useState<QuotationAcceptanceWay>(ways[0]);
  const [email, setEmail] = React.useState<AcceptanceEmail | null>(null);
  const [number, setNumber] = React.useState("");
  const [name, setName] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const entityRef = `quotation:${id}`;
  // One each: a scan picked as the signed copy is not their order.
  const signed = useSignedCopy({ docType: "QUOTATION_SIGNED", entityRef, sendTo: (file, ctx) => uploadAcceptanceFile(id, "SIGNED_COPY", file, ctx) });
  const order = useSignedCopy({ docType: "CLIENT_PURCHASE_ORDER", entityRef, sendTo: (file, ctx) => uploadAcceptanceFile(id, "PURCHASE_ORDER", file, ctx) });

  async function go() {
    const missing: Record<string, string> = {};
    if (how === "EMAIL" && !email) missing.message_id = tr("Choose the email where the client accepted.");
    if (how === "SIGNED_COPY" && !signed.ready) missing.document_id = tr("Upload the signed copy.");
    if (how === "PURCHASE_ORDER" && !number.trim()) missing.order_number = tr("Enter the number of the purchase order.");
    if (how === "PURCHASE_ORDER" && !order.ready) missing.document_id = tr("Upload the client's purchase order.");
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const doc = how === "EMAIL" ? null : await (how === "SIGNED_COPY" ? signed : order).send();
      // The file's own card says why it could not be sent.
      if (how !== "EMAIL" && !doc) return;
      await recordAcceptance(id, {
        how,
        ...(how === "EMAIL" ? { message_id: email?.email_message_id } : { document_id: doc }),
        ...(how === "PURCHASE_ORDER" ? { order_number: number.trim() } : {}),
        ...(how === "SIGNED_COPY" && name.trim() ? { by_name: name.trim() } : {}),
      });
      onDone();
    } catch (e) {
      setErrors({ form: serverWords(errMsg(e)) || errMsg(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tv("Record the Acceptance of {{number}}", { number: q.doc_number || tr("this quotation") })}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Not Yet")}
          </Button>
          <Button onClick={() => void go()} loading={busy}>
            {tr("Record Acceptance")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{tr("How did the client accept?")}</p>
          <Segmented
            label={tr("How did the client accept?")}
            value={how}
            onChange={(w) => {
              setHow(w);
              setErrors({});
            }}
            options={ways.map((w) => ({ value: w, label: tr(WAY_LABEL[w]) }))}
          />
        </div>

        {how === "EMAIL" ? (
          <Field
            label={tr("Their Email")}
            required
            error={errors.message_id}
            about={tr("A copy is kept on the quotation, where everyone who can open the quotation reads it, and in the documents of the operations file.")}
          >
            <SearchSelect
              path={acceptanceEmailsPath(id)}
              label={tr("Their Email")}
              placeholder={tr("Search by subject, sender or a word in it")}
              value={email ? [email.subject || tr("(no subject)"), dateFmt(email.received_at)].join(" · ") : null}
              getKey={(r) => asEmail(r).email_message_id}
              getLabel={(r) => asEmail(r).subject || tr("(no subject)")}
              renderRow={(r) => <EmailRow of={asEmail(r)} />}
              // Found by what was written in it, not only by its subject.
              narrow={false}
              noMatch={tr("No email found. Search for a word in it, or choose another way.")}
              onSelect={(r) => {
                setEmail(asEmail(r));
                setErrors({});
              }}
              onClear={() => setEmail(null)}
            />
          </Field>
        ) : null}
        {how === "EMAIL" && email ? (
          <p className="text-sm text-muted-foreground">
            {[email.from_name || email.from_address, dateTimeFmt(email.received_at), email.preview].filter(Boolean).join(" · ")}
          </p>
        ) : null}

        {how === "PURCHASE_ORDER" ? (
          <Field label={tr("Purchase Order Number")} required error={errors.order_number}>
            <Input value={number} maxLength={80} onChange={(e) => setNumber(e.target.value)} />
          </Field>
        ) : null}
        {how === "EMAIL" ? null : (
          <SignedCopyField
            key={how}
            copy={how === "SIGNED_COPY" ? signed : order}
            label={how === "SIGNED_COPY" ? tr("Signed Copy") : tr("Purchase Order")}
            error={errors.document_id}
            required
            about={tr("It is kept on the quotation and in the documents of the operations file.")}
          />
        )}
        {how === "SIGNED_COPY" ? (
          <Field label={tr("Signed By")}>
            <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={tr("The name on the client's stamp")} />
          </Field>
        ) : null}

        <Callout tone="info">
          {[
            tv("Opens an operations file for {{company}}.", { company: party }),
            q.client_id ? "" : tv("Makes {{company}} a client.", { company: party }),
            tr("The request is marked Won. This cannot be undone."),
          ]
            .filter(Boolean)
            .join(" ")}
        </Callout>
        {errors.form ? <ErrorState message={errors.form} /> : null}
      </div>
    </Dialog>
  );
}

const asEmail = (row: Row) => row as unknown as AcceptanceEmail;

function EmailRow({ of }: { of: AcceptanceEmail }) {
  return (
    <>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{of.subject || tr("(no subject)")}</span>
        <span className="micro shrink-0 text-muted-foreground">{dateFmt(of.received_at)}</span>
      </span>
      <span className="micro block truncate text-muted-foreground">{[of.from_name || of.from_address, of.preview].filter(Boolean).join(" · ")}</span>
      <span className="micro block truncate text-muted-foreground">{of.mailbox}</span>
    </>
  );
}

/** That it was accepted: by whom, how, on what day, and the proof to open. */
export function Accepted({ q }: { q: Quotation }) {
  const [seen, setSeen] = React.useState(false);
  const how =
    q.acceptance_how === "PURCHASE_ORDER" ? tv("Purchase order {{number}}", { number: q.acceptance_order_number || "" })
    : q.acceptance_how === "SIGNED_COPY" ? tr("On a signed copy")
    : q.acceptance_how === "EMAIL" ? (q.acceptance_email?.subject ? tv("By email: {{subject}}", { subject: q.acceptance_email.subject }) : tr("By email"))
    : null;
  const proof = q.acceptance_document_id;
  return (
    <Callout
      tone="ok"
      title={tr("Accepted.")}
      action={
        proof ? (
          <Button size="sm" variant="outline" icon={null} onClick={() => setSeen(true)}>
            {tr("Open the Proof")}
          </Button>
        ) : undefined
      }
    >
      {[how, q.answered_by_name, q.answered_by_email, dateFmt(q.answered_at)].filter(Boolean).join(" · ")}
      <VaultPreviewDialog document={proof && seen ? { doc_id: proof, title: how || tr("Accepted") } : null} onClose={() => setSeen(false)} />
    </Callout>
  );
}
