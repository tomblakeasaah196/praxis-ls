/**
 * Supporting Bills: the second side of a final invoice (BIL-05, owner,
 * 28/12/2026: "a whole tab that permits us review everything, select what to
 * share, upload where absent and share everything as a full pack").
 *
 * Left, the invoice's charges in the order it prints them, each with the bills
 * that prove it. Right, whether everything agrees and the one thing to do next:
 * submit the invoice, ask for a new approval, or send it to the client.
 *
 * Every change is saved as it is made and answers with the whole page, so what
 * is on screen is always what the server would send.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { useLeavePage } from "@/app/layout/nav-trail-context";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ArrowLeftIcon, DownloadIcon, EyeIcon, SendIcon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { cell, dateTimeFmt, money } from "@/lib/format";
import { tn, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/invoice-package-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { saveBlob } from "@/lib/vault-file";
import { InvoiceEditForm, InvoiceSubmitForm } from "./invoice-forms";
import { InvoicePackagePreview } from "./invoice-package-preview";
import { InvoicePackageSendDialog } from "./invoice-package-send";
import { packageRefusal } from "./invoice-bills-data";
import { InvoiceTabs } from "./invoice-tabs";
import { AddBillDialog } from "./supporting-bill-add";
import { SupportingBillRow, type BillPatch } from "./supporting-bill-row";
import { SupportingCharge } from "./supporting-charge";
import { blockerText, chargeAnchor, invoiceName, stageTone, stageWord } from "./supporting-bills-words";

type Window = "submit" | "edit" | "send" | "preview" | null;

export function SupportingBillsPage() {
  const { id = "" } = useParams();
  const leavePage = useLeavePage("/billing/invoices", [`/documents/FINAL_INVOICE/${id}`]);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const can = useCan("MOD-51");
  const { data, error, reload } = useResource(() => api.getInvoicePackage(id), [id], { fresh: true });
  const [pack, setPack] = React.useState<api.InvoicePackage | null>(null);
  React.useEffect(() => setPack(data ?? null), [data]);

  const [adding, setAdding] = React.useState<api.InvoiceCharge | null>(null);
  const [window, setWindow] = React.useState<Window>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [busy, setBusy] = React.useState(false);
  const files = useOpenedFiles(id, pack);

  /** One change after another: an answer that arrives late never undoes the one after it. */
  const queue = React.useRef(Promise.resolve());
  const change = React.useCallback(
    (work: () => Promise<api.InvoicePackage>) => {
      queue.current = queue.current.then(async () => {
        try {
          setPack(await work());
        } catch (e) {
          toast.error(errMsg(e));
          reload();
        }
      });
      return queue.current;
    },
    [reload, toast],
  );
  async function act(work: () => Promise<api.InvoicePackage>, done: string) {
    setBusy(true);
    try {
      await queue.current;
      setPack(await work());
      toast.success(done);
    } catch (e) {
      toast.error(packageRefusal(e));
      reload();
    } finally {
      setBusy(false);
    }
  }

  if (error && !pack) {
    return (
      <section className="w-full animate-fade-in">
        <ErrorState
          message={error}
          action={
            <Button variant="outline" size="sm" icon={<ArrowLeftIcon width={16} height={16} />} onClick={leavePage}>
              {tr("Back")}
            </Button>
          }
        />
      </section>
    );
  }
  if (!pack) return <SkeletonTable rows={8} cols={4} />;

  const inv = pack.invoice;
  const editable = pack.editable && can("edit");
  const repaid = pack.charges.filter((c) => c.repaid);
  const services = pack.charges.filter((c) => !c.repaid);
  const wrong = [...pack.blockers, ...files.blockers.filter((b) => "doc_id" in b && !pack.blockers.some((p) => "doc_id" in p && p.doc_id === b.doc_id))];

  const patchBill = (itemId: string) => (bill: api.InvoiceBill, patch: BillPatch) =>
    void change(() => api.changeInvoiceBill(id, bill.doc_id, { dictionary_item_id: itemId, ...patch }));
  const previewBill = (bill: api.InvoiceBill) => setPreview({ doc_id: bill.doc_id, title: bill.file_name || tr("Supporting document") });

  async function removeBill(itemId: string, bill: api.InvoiceBill) {
    const ok = await confirm({
      title: tr("Take this bill off the invoice?"),
      body: bill.uploaded_here
        ? tr("It leaves this invoice and the reconciliation line it was put on. The document stays in the library.")
        : tr("It leaves this invoice only. The document stays on its file."),
      confirmLabel: tr("Take Off"),
    });
    if (ok) void change(() => api.removeInvoiceBill(id, bill.doc_id, itemId));
  }

  const chargeProps = (c: api.InvoiceCharge) => ({
    charge: c,
    files: files.found,
    editable,
    mayExplainDifference: pack.may_explain_difference,
    onAdd: () => setAdding(c),
    onChange: patchBill(c.dictionary_item_id),
    onRemove: (b: api.InvoiceBill) => void removeBill(c.dictionary_item_id, b),
    onReason: (reason: string | null) => void change(() => api.giveInvoiceReason(id, { dictionary_item_id: c.dictionary_item_id, reason })),
    onPreview: previewBill,
  });

  return (
    <section className="w-full animate-fade-in">
      {confirmDialog}
      <header className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="ghost" size="sm" icon={<ArrowLeftIcon width={16} height={16} />} onClick={leavePage}>
          {tr("Back")}
        </Button>
        <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate font-display text-xl tracking-tight">{invoiceName(inv)}</h1>
            <Pill tone={stageTone(pack.stage)}>{stageWord(pack.stage)}</Pill>
          </div>
          <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
            {inv.client_name && <span className="truncate">{inv.client_name}</span>}
            {inv.dossier_id && inv.dossier_ref && (
              <AccessLink to={`/operations/files/${inv.dossier_id}`} whenDenied="text" className="num hover:underline">
                {inv.dossier_ref}
              </AccessLink>
            )}
          </div>
        </div>
      </header>
      <div className="mb-4">
        <InvoiceTabs invoiceId={id} value="bills" count={pack.totals.documents} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <Panel
            title={tr("Charges the Client Repays")}
            subtitle={inv.dossier_ref ? tv("XAF · bills from the reconciliation of {{file}}", { file: inv.dossier_ref }) : "XAF"}
            about={tr("The ticked bills of each charge must come to the amount on the invoice. The client gets them in this order.")}
          >
            {repaid.length ? repaid.map((c) => <SupportingCharge key={c.dictionary_item_id} {...chargeProps(c)} />) : <EmptyState title={tr("This invoice has nothing the client repays")} hint={tr("It can be submitted without any bill.")} />}
          </Panel>

          {services.length > 0 && (
            <Panel
              title={tr("Our Own Services")}
              about={tr("No bill is needed here. What stands behind them shows what we paid, so nothing is ticked unless you tick it.")}
            >
              {services.map((c) => (
                <SupportingCharge key={c.dictionary_item_id} {...chargeProps(c)} />
              ))}
            </Panel>
          )}

          {pack.others.length > 0 && (
            <Panel title={tr("Other Documents of This File")} about={tr("They stand behind costs this invoice does not bill. Tick one to add it at the end of the package.")}>
              <ul className="space-y-2">
                {pack.others.map((b) => (
                  <SupportingBillRow
                    key={`${b.dictionary_item_id}:${b.doc_id}`}
                    bill={b}
                    file={files.found.get(b.doc_id)}
                    // A paper with no charge of its own has nowhere to be ticked: Add a Bill puts it on one.
                    editable={editable && Boolean(b.dictionary_item_id)}
                    onChange={(patch) => b.dictionary_item_id && patchBill(b.dictionary_item_id)(b, patch)}
                    onRemove={() => b.dictionary_item_id && void removeBill(b.dictionary_item_id, b)}
                    onPreview={() => previewBill(b)}
                  />
                ))}
              </ul>
            </Panel>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4" aria-label={tr("What to Do Next")}>
          <section className="space-y-3 rounded-xl border border-line p-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">{tr("Charges to Repay")}</dt>
              <dd className="num text-right">{money(pack.totals.billed, "XAF")}</dd>
              <dt className="text-muted-foreground">{tr("Bills")}</dt>
              <dd className="num text-right">{money(pack.totals.covered, "XAF")}</dd>
              <dt className="text-muted-foreground">{tr("Documents in the Package")}</dt>
              <dd className="num text-right">{pack.totals.documents}</dd>
            </dl>
            {wrong.length > 0 ? (
              <Callout tone="warn" title={tn(wrong.length, "{{n}} thing to complete", "{{n}} things to complete")}>
                <ul className="space-y-1">
                  {wrong.map((b) => (
                    <li key={`${b.code}:${"doc_id" in b ? b.doc_id : b.dictionary_item_id}`}>
                      {"doc_id" in b ? (
                        blockerText(b)
                      ) : (
                        <button type="button" className="text-left underline" onClick={() => document.getElementById(chargeAnchor(b.dictionary_item_id))?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                          {blockerText(b)}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Callout>
            ) : (
              <Callout tone="ok">{files.checking ? tr("The amounts agree. Opening the files…") : tr("Everything agrees, and every file opens.")}</Callout>
            )}
            {files.error && <ErrorState message={files.error} />}
            <Next
              pack={pack}
              canEdit={can("edit")}
              busy={busy}
              blocked={wrong.length > 0}
              open={setWindow}
              onSubmit={() => void act(() => api.submitInvoicePackage(id), tr("Sent for approval."))}
              onWithdraw={() => void act(() => api.withdrawInvoicePackage(id), tr("Taken back. You can change the bills."))}
            />
            <Button variant="outline" className="w-full" icon={<EyeIcon width={16} height={16} />} onClick={() => setWindow("preview")}>
              {tr("Preview the Package")}
            </Button>
          </section>

          <SentToClient
            pack={pack}
            canEdit={can("edit")}
            onStop={async () => {
              const ok = await confirm({
                title: tr("Stop sharing these documents?"),
                body: tr("The client no longer sees them with this invoice. The documents stay on the file."),
                confirmLabel: tr("Stop Sharing"),
                cancelLabel: tr("Keep Sharing"),
              });
              if (ok) void act(() => api.stopSharingInvoice(id).then(() => api.getInvoicePackage(id)), tr("No longer shared with the client."));
            }}
          />
        </aside>
      </div>

      {adding && (
        <AddBillDialog
          invoiceId={id}
          charge={adding}
          onClose={() => setAdding(null)}
          onAdded={(next) => {
            setPack(next);
            setAdding(null);
            toast.success(tr("Bill added."));
          }}
        />
      )}
      {window === "send" && (
        <InvoicePackageSendDialog
          invoiceId={id}
          again={pack.sends.length > 0}
          onClose={() => setWindow(null)}
          onChanged={(next) => (next ? setPack(next) : reload())}
        />
      )}
      {window === "preview" && <InvoicePackagePreview invoiceId={id} title={invoiceName(inv)} onClose={() => setWindow(null)} />}
      <InvoiceSubmitForm invoice={window === "submit" ? { invoice_id: id } : null} onClose={() => setWindow(null)} onSubmitted={reload} onEdit={() => setWindow("edit")} />
      <InvoiceEditForm invoiceId={window === "edit" ? id : null} onClose={() => setWindow(null)} onSaved={reload} />
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </section>
  );
}

/**
 * Whether each ticked file opens, asked apart from the page: twenty scans take
 * a moment. Asked again when what is ticked changes.
 */
function useOpenedFiles(id: string, pack: api.InvoicePackage | null) {
  const ticked = pack
    ? [...pack.charges.flatMap((c) => c.bills), ...pack.others]
        .filter((b) => b.included)
        .map((b) => b.doc_id)
        .sort()
        .join()
    : null;
  const [state, setState] = React.useState<{ found: Map<string, string>; blockers: api.PackageBlocker[]; checking: boolean; error: string | null }>({ found: new Map(), blockers: [], checking: false, error: null });
  React.useEffect(() => {
    if (ticked === null) return;
    let live = true;
    setState((s) => ({ ...s, checking: ticked !== "", error: null }));
    if (ticked === "") {
      setState({ found: new Map(), blockers: [], checking: false, error: null });
      return;
    }
    api
      .checkInvoicePackage(id)
      .then((r) => live && setState({ found: new Map(r.files.map((f) => [f.doc_id, f.state])), blockers: r.blockers, checking: false, error: null }))
      .catch((e) => live && setState((s) => ({ ...s, checking: false, error: errMsg(e) })));
    return () => {
      live = false;
    };
  }, [id, ticked]);
  return state;
}

/** The one thing to do next, by where the package stands. */
function Next({
  pack,
  canEdit,
  busy,
  blocked,
  open,
  onSubmit,
  onWithdraw,
}: {
  pack: api.InvoicePackage;
  canEdit: boolean;
  busy: boolean;
  blocked: boolean;
  open: (w: Window) => void;
  onSubmit: () => void;
  onWithdraw: () => void;
}) {
  const { stage } = pack;
  if (stage === "CLOSED") return <Callout tone="info">{tr("This invoice was cancelled. Its bills are kept as they were.")}</Callout>;
  if (stage === "WITH_INVOICE" || stage === "PENDING")
    return (
      <>
        <Callout tone="info">
          {stage === "PENDING"
            ? tr("These bills are waiting for approval. They cannot change until then.")
            : tr("The invoice and its bills are waiting for approval together. They cannot change until then.")}
        </Callout>
        <AccessLink to="/control/approvals" className="btn-surface inline-flex h-9 items-center justify-center rounded-lg px-3 text-[13px] no-underline">
          {tr("Open Approvals")}
        </AccessLink>
        {stage === "PENDING" && canEdit && (
          <Button variant="outline" className="w-full" loading={busy} onClick={onWithdraw}>
            {tr("Take Back to Change")}
          </Button>
        )}
      </>
    );
  if (!canEdit) return null;
  if (stage === "DRAFT")
    return (
      <>
        <Button className="w-full" disabled={blocked} onClick={() => open("submit")}>
          {tr("Submit Invoice")}
        </Button>
        <Button variant="outline" className="w-full" onClick={() => open("edit")}>
          {tr("Edit Invoice")}
        </Button>
      </>
    );
  if (stage === "APPROVED")
    return (
      <>
        <Button className="w-full" icon={<SendIcon width={16} height={16} />} disabled={blocked} onClick={() => open("send")}>
          {pack.sends.length ? tr("Send Again") : tr("Send to Client")}
        </Button>
        <p className="text-xs text-muted-foreground">{tr("A change to these bills asks for a new approval.")}</p>
      </>
    );
  return (
    <>
      {stage === "REJECTED" ? (
        <Callout tone="bad" title={tr("Sent Back by the Approver")}>
          {pack.approval_note ? cell(pack.approval_note) : tr("No reason was written.")}
        </Callout>
      ) : (
        <Callout tone="info">{pack.submitted_at ? tr("These bills changed after they were approved.") : tr("These bills were not part of the invoice's approval.")}</Callout>
      )}
      <Button className="w-full" loading={busy} disabled={blocked} onClick={onSubmit}>
        {tr("Send for Approval")}
      </Button>
    </>
  );
}

/** What the client was given: each email with the very file it carried, and the portal. */
function SentToClient({ pack, canEdit, onStop }: { pack: api.InvoicePackage; canEdit: boolean; onStop: () => void }) {
  const toast = useToast();
  const [saving, setSaving] = React.useState<string | null>(null);
  if (!pack.sends.length && !pack.portal) return null;

  async function save(s: api.PackageSend) {
    setSaving(s.send_id);
    try {
      saveBlob(await api.fetchSentInvoicePackage(pack.invoice.invoice_id, s.send_id), `${pack.invoice.doc_number || "invoice"}.pdf`);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(null);
    }
  }
  return (
    <section className="rounded-xl border border-line p-4">
      <h2 className="micro mb-3">{tr("Sent to the Client")}</h2>
      <ol className="space-y-3">
        {pack.sends.map((s) => (
          <li key={s.send_id} className="flex items-start justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div className="break-words">{s.withheld ? tv("Not sent to {{name}}: TEST does not send emails", { name: s.to || "" }) : tv("Emailed to {{name}}", { name: s.to || "" })}</div>
              <div className="text-xs text-muted-foreground">
                {[dateTimeFmt(s.sent_at), s.sent_by_name ? cell(s.sent_by_name) : null, tn(s.documents?.length ?? 0, "{{n}} document", "{{n}} documents")].filter(Boolean).join(" · ")}
              </div>
            </div>
            {s.has_file && (
              <Button size="icon" variant="ghost" loading={saving === s.send_id} aria-label={tv("Download what was sent on {{date}}", { date: dateTimeFmt(s.sent_at) })} title={tr("Download What Was Sent")} onClick={() => void save(s)}>
                <DownloadIcon width={16} height={16} />
              </Button>
            )}
          </li>
        ))}
        {pack.portal && (
          <li className="flex items-start justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div>{tr("Shared on the client's portal")}</div>
              <div className="text-xs text-muted-foreground">
                {[dateTimeFmt(pack.portal.published_at), tn(pack.portal.items.length, "{{n}} document", "{{n}} documents")].join(" · ")}
              </div>
            </div>
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={onStop}>
                {tr("Stop Sharing")}
              </Button>
            )}
          </li>
        )}
      </ol>
    </section>
  );
}

export default SupportingBillsPage;
