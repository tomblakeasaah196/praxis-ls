/**
 * What can be done to a quotation, in the order it happens: approve, sign, send
 * to the client, record their answer, ask for the money.
 *
 * ── ONE NEXT STEP ───────────────────────────────────────────────────────────
 *
 * The same buttons as every other worksheet (owner, 31/12/2026, APP-50):
 * `<WorksheetActions>` draws them. Whoever the approval waits for reads Approve
 * and Reject here; while it is somebody else's turn there is no strong button.
 * Moving a button changed nobody's right to press it.
 *
 * ── NO PENCIL, AND A PADLOCK ────────────────────────────────────────────────
 *
 * A draft is written on this very page, so there is nothing for a pencil to
 * open. Once it is with the client it is locked, and the padlock is Revise: the
 * next version opens as a draft, to be approved again, and this one stays as it
 * was sent. Declined or expired, nothing else is left to do with it, so Revise is
 * the next step itself, and no padlock says it twice.
 *
 * ── WHAT IS TYPED AND NOT SAVED ─────────────────────────────────────────────
 *
 * The paper is drawn from the saved quotation, so View saves first. After an
 * approval it does not: that save would take the approval and our signature off,
 * and nobody pressing View or Send asked for it. They are told to save.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { transitionActions } from "@praxis/shared";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import { DepositInvoiceDialog } from "@/features/finance/deposit-invoice-dialog";
import { useDepositRights } from "@/features/finance/deposit-views";
import { FileNotReady } from "@/features/finance/file-not-ready";
import { fileRefused, type FileHeldUp } from "@/features/finance/file-not-ready-data";
import { SignDocumentModal } from "@/features/vault/sign-document";
import { startFrom } from "@/lib/deposit-invoice-api";
import { tr, tv } from "@/lib/i18n";
import {
  convertQuotation,
  downloadQuotationPdf,
  proFormaHref,
  quotationHref,
  reviseQuotation,
  revokeQuotationLink,
  shareQuotation,
  withdrawQuotationApproval,
  type Quotation,
} from "@/lib/quotation-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { AcceptDialog } from "./accept-dialog";
import { ProFormaDialog } from "./pro-forma-dialog";
import { DeclineDialog, SendDialog, ViewsDialog } from "./quotation-dialogs";
import { partyName, useCopy } from "./quotation-model";

type Open = "send" | "sign" | "accept" | "pro-forma" | "deposit" | "decline" | "views";

export function QuotationActions({
  q,
  language,
  unsaved,
  busy,
  onSave,
  onSubmit,
  act,
  onChanged,
  onSent,
}: {
  q: Quotation;
  language: "EN" | "FR";
  /** Something on the worksheet is typed and not saved. */
  unsaved: boolean;
  busy: boolean;
  /** Saves the worksheet; false when it was refused. */
  onSave: () => Promise<boolean>;
  /** Asks what is still owed, saves, and sends it for approval. */
  onSubmit: () => void;
  /** Runs one act, says it is done, and reads the quotation again. */
  act: (fn: () => Promise<unknown>, done?: string) => Promise<void>;
  onChanged: () => void;
  onSent: (q: Quotation) => void;
}) {
  const id = q.quotation_id;
  const can = useCan("MOD-27");
  // The signature engine is the Vault's: signing for the company is `approve` there.
  const canSign = useCan("MOD-64");
  const mayMove = useCanMove("MOD-27", transitionActions.quotationTransition);
  const deposits = useDepositRights();
  const navigate = useNavigate();
  const toast = useToast();
  const copy = useCopy();
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);
  /** Its file cannot be invoiced yet: why, with the way to what comes first (INV-52). */
  const [heldUp, setHeldUp] = React.useState<FileHeldUp | null>(null);
  const recorded = (said: string) => () => {
    close();
    toast.success(said);
    onChanged();
  };

  const superseded = Boolean(q.superseded_at);
  const draft = q.status === "DRAFT" && !superseded;
  const pending = draft && q.approval_state === "PENDING";
  const approved = draft && q.approval_state === "APPROVED";
  const withClient = q.status === "SENT" && !superseded;
  const accepted = q.status === "ACCEPTED" || q.status === "CONVERTED";

  const saveFirst = () => toast.info(tr("Save the worksheet first. A change after approval is approved again."));
  const whenSaved = (open_: Open) => () => (unsaved ? saveFirst() : setOpen(open_));
  async function beforeView() {
    if (!unsaved) return true;
    if (!approved) return onSave();
    saveFirst();
    return false;
  }

  async function withdraw() {
    const ok = await confirm({
      title: tr("Withdraw from approval?"),
      body: tr("The approval request is cancelled and you can change the quotation again. Send it for approval when it is ready."),
      confirmLabel: tr("Withdraw"),
      cancelLabel: tr("Keep Waiting"),
    });
    if (ok) await act(() => withdrawQuotationApproval(id), tr("Withdrawn from approval"));
  }

  async function revise() {
    const ok = await confirm({
      title: tv("Revise {{number}} into version {{next}}?", { number: q.doc_number || tr("this quotation"), next: (q.version || 1) + 1 }),
      body: tr("A draft copy opens with the same lines, notes and terms, to be approved again. Sending it withdraws this version and its link."),
      confirmLabel: tr("Revise Quotation"),
    });
    if (ok) await act(async () => navigate(quotationHref((await reviseQuotation(id)).quotation_id)));
  }

  /** Refused because of its file, the quotation says what the file lacks rather than a message that goes by. */
  const makeInvoice = () =>
    act(async () => {
      try {
        return await convertQuotation(id);
      } catch (e) {
        const file = fileRefused(e);
        if (!file) throw e;
        setHeldUp(file);
        return false;
      }
    }, tr("Invoice draft created"));

  async function revoke() {
    const ok = await confirm({
      title: tr("Revoke the link?"),
      body: `${partyName(q)}: ${tr("the link stops working at once, for everyone who has it.")}`,
      confirmLabel: tr("Revoke Link"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (ok) await act(() => revokeQuotationLink(id), tr("Link revoked"));
  }

  async function copyLink() {
    // The token is shown once and stored only as a hash, so copying a link
    // means making a new one, which retires the one already sent.
    if (q.share_active) {
      const ok = await confirm({
        title: tr("Make a new link?"),
        body: tr("The new link is copied, and the one already sent stops working."),
        confirmLabel: tr("Make New Link"),
      });
      if (!ok) return;
    }
    await act(async () => copy((await shareQuotation(id)).url));
  }

  const download = () => void downloadQuotationPdf(id, language, q.doc_number || "quotation").catch((e) => toast.error(errMsg(e)));

  const revisable = ["SENT", "REJECTED", "EXPIRED"].includes(q.status) && !q.open_revision_id && can("create");
  const reviseNext = revisable && !superseded && q.status !== "SENT";

  /** The step after an approval that waits, which `<WorksheetActions>` draws itself. */
  let next: WorksheetStep | null = null;
  if (draft && q.awaits_our_signature) {
    if (canSign("approve")) next = { label: tr("Sign"), onSelect: whenSaved("sign") };
  } else if (approved) {
    if (mayMove("SENT")) next = { label: tr("Send"), onSelect: whenSaved("send") };
  } else if (draft) {
    if (can("edit")) next = { label: tr("Send for Approval"), onSelect: onSubmit };
  } else if (withClient) {
    // The client's turn: it may be sent again, and nothing here is waiting for it.
    if (mayMove("SENT")) next = { label: tr("Send Again"), onSelect: () => setOpen("send"), quiet: true };
  } else if (accepted) {
    // The paper to pay on (BIL-01). The deposit is asked for once, then changed beside the paper.
    next = { label: tr("Pro Forma"), onSelect: () => (can("edit") && !q.deposit_asked?.basis ? setOpen("pro-forma") : navigate(proFormaHref(id))) };
  } else if (reviseNext) {
    next = { label: tr("Revise"), onSelect: () => void revise() };
  }

  return (
    <WorksheetActions
      menuLabel={tr("Quotation actions")}
      paper={{ docType: "QUOTATION", id, title: q.doc_number || tr("Draft Quotation"), beforeOpen: beforeView }}
      approval={pending ? q.approval : null}
      waiting={pending}
      withdraw={can("edit") ? { onSelect: () => void withdraw() } : null}
      next={next}
      change={revisable && !reviseNext ? { kind: "unlock", label: tr("Revise"), onSelect: () => void revise() } : null}
      more={[
        withClient && can("approve") && { label: tr("Record Acceptance"), onSelect: () => setOpen("accept") },
        withClient && mayMove("REJECTED") && { label: tr("Record Decline"), onSelect: () => setOpen("decline") },
        accepted && q.dossier_id && deposits.ask && { label: tr("Ask for a Deposit"), onSelect: () => setOpen("deposit") },
        q.status === "ACCEPTED" && can("edit") && { label: tr("Create Invoice Draft"), onSelect: () => void makeInvoice() },
        withClient && can("edit") && { label: tr("Copy Link"), onSelect: () => void copyLink() },
        q.sent_at && { label: tr("Views"), onSelect: () => setOpen("views") },
        { label: tr("Download PDF"), onSelect: download },
      ]}
      destructive={[q.share_active && can("edit") && { label: tr("Revoke Link"), onSelect: () => void revoke() }]}
      busy={busy}
      onChanged={onChanged}
    >
      {confirmDialog}
      <SendDialog open={open === "send"} onClose={close} q={q} language={language} onSent={(r) => onSent(r.quotation)} />
      <SignDocumentModal open={open === "sign"} entityRef={`quotation:${id}`} docType="QUOTATION" reasonCode="APPROVED" onClose={close} onSaved={onChanged} />
      <AcceptDialog open={open === "accept"} onClose={close} q={q} onDone={recorded(tr("Acceptance recorded"))} />
      <ProFormaDialog open={open === "pro-forma"} onClose={close} q={q} opens onSaved={() => navigate(proFormaHref(id))} />
      <DepositInvoiceDialog open={open === "deposit"} start={startFrom(q)} onClose={close} />
      <DeclineDialog open={open === "decline"} onClose={close} q={q} onDone={recorded(tr("Decline recorded"))} />
      <ViewsDialog open={open === "views"} onClose={close} q={q} />
      <Modal open={heldUp !== null} onClose={() => setHeldUp(null)} title={tr("Create Invoice Draft")}>
        <FileNotReady file={heldUp} />
      </Modal>
    </WorksheetActions>
  );
}
