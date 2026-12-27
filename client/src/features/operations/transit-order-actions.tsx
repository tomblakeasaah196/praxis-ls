/**
 * What can be done to a transit order, in the order it happens: approve, sign,
 * send to the client, record their signature, record the declaration.
 *
 * ── ONE NEXT STEP ───────────────────────────────────────────────────────────
 *
 * The page is for people who are not used to software (owner, 26/12/2026,
 * TRO-01). It shows one button, the next step for THIS reader: whoever may
 * approve reads Approve and Reject here, not in another list. While it is
 * somebody else's turn there is no strong button at all. Beside it stand View
 * and one icon, the pencil or the open padlock; everything else is behind the
 * three dots. The server says which moves the order's state allows
 * (`allowed_transitions`) and whose turn it is (`approval`), the grants say
 * which of them this reader may make, and a step is offered only when both agree.
 *
 * ── LOCKED ──────────────────────────────────────────────────────────────────
 *
 * Approving it numbers it and puts the last approver's signature on it, so the
 * person who sends it finds it ready. Sign is the next step only when nobody
 * could sign as they approved: no approval chain, or a seal nobody gave them.
 *
 * An order changes until it is approved, and is locked from then on. The pencil
 * becomes an open padlock: say why, and its form opens. When the client is the
 * one who refused it, their reason is the reason, and Correct the Order is the
 * next step. The order itself is opened by SAVING that form, not before: it is
 * then a draft again under the same number, to be approved and signed again, and
 * whoever closes the form has changed nothing. Once the client has signed, that
 * save makes its next version: same number, signed again by both, and the one
 * they signed is kept.
 *
 * ── THREE SIGNATURES ────────────────────────────────────────────────────────
 *
 * Different acts carry one, and their names keep them apart:
 *   Send to Client          one email: the order, and the button that signs it
 *   Client Signed on Paper  files the copy the client signed by hand
 *   Send for Signature      when several people have to sign, each in turn
 *   Sign                    puts OUR signature and seal on the document
 */
import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { DocButton } from "@/components/doc-button";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { PencilIcon, UnlockIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import { SendForSignatureModal, SignatureChainOnRecord, SignaturesOnRecord, SignDocumentModal } from "@/features/vault/sign-document";
import { fetchDocumentPdf } from "@/lib/document-api";
import { toDateInput, todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { printPdf } from "@/lib/pdf-print";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { AskDialog } from "./ask-dialog";
import { PaperHistoryDialog } from "./paper-history";
import { PaperSendDialog } from "./paper-send-dialog";
import { correctionEffect, paperWord } from "./paper-words";
import { SignedCopyField } from "./signed-copy-field";
import { usePaperApproval } from "./use-paper-approval";
import { useSignedCopy } from "./use-signed-copy";

type Open = "send" | "signed" | "lodge" | "cancel" | "countersign" | "request" | "unlock" | "history";

export function OrderActions({
  order,
  beside = false,
  onEdit,
  onChanged,
}: {
  /** Drawn beside the document itself, which needs no button to open or print it. */
  beside?: boolean;
  order: api.TransitOrder;
  /** Opens its form. `unlock` is why an approved or signed order is corrected: saving the form opens it again. */
  onEdit: (unlock?: string) => void;
  onChanged: () => void;
}) {
  const id = order.transit_order_id;
  const can = useCan("MOD-30");
  // A status move asks for a different grant per target state: the map is the
  // one the route mounts.
  const mayMove = useCanMove("MOD-30", transitionActions.transitOrderTransition);
  // The signatures engine is the vault's (MOD-64): countersigning is `approve`,
  // sending a chain is `create`.
  const canSign = useCan("MOD-64");
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);
  const toast = useToast();
  const [busy, setBusy] = React.useState<DecideAction | "print" | null>(null);
  const [decide, decideDialogs] = useDecideApproval();
  const approval = usePaperApproval({
    kind: "TRANSIT_ORDER",
    id,
    submit: api.submitTransitOrder,
    withdraw: api.withdrawTransitOrder,
    issue: api.issueTransitOrder,
    asks: order.approval_chain,
    onDone: onChanged,
  });

  const { status } = order;
  const may = (s: api.TransitStatus) => (order.allowed_transitions || []).includes(s) && mayMove(s);
  const draft = status === "DRAFT";
  // Its file is closed: nothing on it changes, and a draft goes nowhere. What
  // went out before can still be signed, or sent again.
  const over = Boolean(order.file_closed);
  const pending = draft && order.approval_state === "PENDING";
  const myTurn = pending && Boolean(order.approval?.may_decide);
  // Approved before approving gave the number (26/12/2026): it still asks for it.
  const approved = draft && !over && order.approval_state === "APPROVED";
  const unsigned = Boolean(order.awaits_our_signature);
  const numbered = !draft && status !== "CANCELLED";
  const sent = Boolean(order.sent_at);
  // The client has it, by our email or by a request to sign of its own.
  const out = sent || Boolean(order.out_for_signature);
  // Nothing more is asked of them: what leaves now is their copy (SIGN-4).
  const signedByClient = status === "SIGNED" || status === "LODGED";
  const entityRef = `transit_order:${id}`;
  const refusal = order.client_refusal;
  const mayUnlock = can("edit") && !over && (status === "ISSUED" || approved);
  // Signed by the client, it opens as its next version, for whoever may take a signature out of force.
  const mayCorrect = status === "SIGNED" && !over && can("edit") && can("approve");
  const maySend = can("create") && numbered && !unsigned;

  /** One act of the reader's; whatever comes of it, the page is read again. */
  async function run(what: NonNullable<typeof busy>, act: () => Promise<unknown>) {
    setBusy(what);
    try {
      await act();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }
  const answer = (action: DecideAction) => void run(action, () => decide(order.approval || {}, action));
  /** The client said why: nobody types it again. */
  const correct = () => onEdit((refusal?.reason || tr("The client refused to sign.")).slice(0, 500));
  const print = () =>
    void run("print", async () => {
      await printPdf(await fetchDocumentPdf("TRANSIT_ORDER", id, null), order.ref || tr("Transit Order"));
    });

  const step = (label: string, onClick: () => void, more: { quiet?: boolean; loading?: boolean } = {}) => (
    <Button size="sm" variant={more.quiet ? "outline" : "default"} disabled={Boolean(busy) || approval.busy} loading={more.loading} onClick={onClick}>
      {label}
    </Button>
  );
  const onPaper = may("SIGNED");
  let next: React.ReactNode = null;
  if (myTurn) {
    next = (
      <>
        {step(tr("Approve"), () => answer("approve"), { loading: busy === "approve" })}
        {step(tr("Reject"), () => answer("reject"), { quiet: true, loading: busy === "reject" })}
      </>
    );
  } else if (pending) {
    next = can("create") ? step(tr("Withdraw"), () => void approval.onWithdraw(), { quiet: true, loading: approval.busy }) : null;
  } else if (approved) {
    next = may("ISSUED") ? step(paperWord("TRANSIT_ORDER", "issueLabel"), () => void approval.onIssue(), { loading: approval.busy }) : null;
  } else if (unsigned) {
    next = canSign("approve") ? step(tr("Sign"), () => setOpen("countersign")) : null;
  } else if (draft && !over) {
    // Something is missing on it: filling that in is the step, not a dead button.
    if (order.issue_blockers?.length) next = can("edit") ? step(tr("Complete the Order"), () => onEdit()) : null;
    else next = can("create") ? step(tr("Send for Approval"), () => void approval.onSubmit(), { loading: approval.busy }) : null;
  } else if (refusal && mayUnlock) {
    next = step(tr("Correct the Order"), correct);
  } else if (status === "ISSUED" && maySend && !out) {
    next = step(tr("Send to Client"), () => setOpen("send"));
  } else if (status === "ISSUED" && onPaper) {
    // The client's turn. Online it comes back by itself; on paper somebody files it.
    next = step(tr("Client Signed on Paper"), () => setOpen("signed"), { quiet: true });
  } else if (may("LODGED")) {
    next = step(tr("Record Declaration"), () => setOpen("lodge"));
  }
  const paperIsNext = status === "ISSUED" && !unsigned && !(refusal && mayUnlock) && !(maySend && !out);

  const item = (label: string, onSelect: () => void) => (
    <DropdownItem key={label} onSelect={onSelect}>
      {label}
    </DropdownItem>
  );
  const items = [
    maySend && (out || refusal || status !== "ISSUED") ? item(signedByClient ? tr("Send the Signed Copy") : out ? tr("Send Again") : tr("Send to Client"), () => setOpen("send")) : null,
    onPaper && !paperIsNext ? item(tr("Client Signed on Paper"), () => setOpen("signed")) : null,
    status === "ISSUED" && !unsigned && canSign("create") ? item(tr("Send for Signature"), () => setOpen("request")) : null,
    myTurn && can("create") ? item(tr("Withdraw"), () => void approval.onWithdraw()) : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {next}
      {beside ? null : <DocButton docType="TRANSIT_ORDER" id={id} title={order.ref || tr("Transit Order")} label={tr("View")} />}
      {draft && !pending && !approved && !over && can("edit") ? (
        <Tooltip content={tr("Edit")}>
          <Button size="icon" variant="outline" className="h-9 w-9" aria-label={tr("Edit")} onClick={() => onEdit()}>
            <PencilIcon />
          </Button>
        </Tooltip>
      ) : null}
      {(mayUnlock && !refusal) || mayCorrect ? (
        <Tooltip content={tr("Request Unlock")}>
          <Button size="icon" variant="outline" className="h-9 w-9" aria-label={tr("Request Unlock")} onClick={() => setOpen("unlock")}>
            <UnlockIcon />
          </Button>
        </Tooltip>
      ) : null}
      <MoreMenu label={paperWord("TRANSIT_ORDER", "actions")} disabled={approval.busy || Boolean(busy)}>
        {items}
        {items.length ? <DropdownSeparator /> : null}
        {beside ? null : item(tr("Print"), print)}
        {item(tr("History"), () => setOpen("history"))}
        {may("CANCELLED") && !pending ? (
          <>
            <DropdownSeparator />
            <DropdownItem destructive onSelect={() => setOpen("cancel")}>
              {paperWord("TRANSIT_ORDER", "cancelLabel")}
            </DropdownItem>
          </>
        ) : null}
      </MoreMenu>

      {approval.dialog}
      {decideDialogs}
      {open === "history" ? (
        <PaperHistoryDialog title={tr("Transit Order History")} load={() => api.transitOrderHistory(id)} onClose={close}>
          <SignatureChainOnRecord entityRef={entityRef} title={tr("Out for Signature")} />
          <SignaturesOnRecord entityRef={entityRef} title={tr("Signatures on This Order")} />
        </PaperHistoryDialog>
      ) : null}
      {open === "send" ? (
        <PaperSendDialog
          kind="TRANSIT_ORDER"
          id={id}
          again={out}
          load={api.transitOrderSendDefaults}
          send={api.sendTransitOrder}
          onClose={close}
          onChanged={onChanged}
        />
      ) : null}
      {open === "signed" ? <SignedCopyDialog order={order} onClose={close} onDone={onChanged} /> : null}
      {open === "lodge" ? (
        <AskDialog
          title={tr("Record the Customs Declaration")}
          body={tr("This order becomes final. Its file takes this number and completes its declaration milestone, if it has one.")}
          label={tr("Declaration Reference")}
          placeholder={tr("e.g. D-4471/2026")}
          confirmLabel={tr("Record Declaration")}
          act={(ref) => api.lodgeTransitOrder(id, ref)}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "unlock" ? (
        <AskDialog
          title={tr("Unlock This Transit Order")}
          body={`${tr("Nothing changes until you save your correction.")} ${correctionEffect(order)}`}
          label={tr("Reason")}
          placeholder={tr("e.g. The declared value is wrong")}
          confirmLabel={tr("Unlock and Edit")}
          act={async (reason) => onEdit(reason)}
          onDone={() => {}}
          onClose={close}
        />
      ) : null}
      {open === "cancel" ? (
        <AskDialog
          destructive
          title={paperWord("TRANSIT_ORDER", "cancelTitle")}
          body={draft && !order.ref ? tr("It is withdrawn and can no longer be used.") : tr("Its number is kept and never used again. The reason explains the gap in the numbering.")}
          label={tr("Reason")}
          placeholder={paperWord("TRANSIT_ORDER", "cancelExample")}
          confirmLabel={paperWord("TRANSIT_ORDER", "cancelLabel")}
          cancelLabel={tr("Keep It")}
          act={(reason) => api.cancelTransitOrder(id, reason)}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      <SignDocumentModal open={open === "countersign"} entityRef={entityRef} docType="TRANSIT_ORDER" reasonCode="REVIEWED_ACCEPTED" onClose={close} onSaved={onChanged} />
      <SendForSignatureModal open={open === "request"} entityRef={entityRef} docType="TRANSIT_ORDER" onClose={close} onSent={onChanged} />
    </div>
  );
}

/**
 * The client signed on paper: their signature is the authorisation to declare,
 * so the scan is asked for here, at the moment somebody says it exists. It is
 * uploaded first and the order moves after, so an order is never marked as
 * signed with nothing behind it. The paper prints the day THEY signed beside
 * their name, which is often not the day the copy is filed.
 */
function SignedCopyDialog({ order, onClose, onDone }: { order: api.TransitOrder; onClose: () => void; onDone: () => void }) {
  const [name, setName] = React.useState("");
  const today = todayISO();
  const issued = toDateInput(order.issued_at);
  const [signedOn, setSignedOn] = React.useState(today);
  const wrongDay =
    signedOn > today
      ? tr("The client cannot have signed on a day that is still to come.")
      : signedOn && issued && signedOn < issued
        ? tr("The client cannot have signed before the day this order was issued.")
        : undefined;
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const copy = useSignedCopy({
    docType: "TRANSIT_ORDER_SIGNED",
    entityRef: `transit_order:${order.transit_order_id}`,
    dossierId: order.dossier_id,
  });

  async function record() {
    setBusy(true);
    setError(null);
    try {
      const doc = await copy.send();
      if (!doc) return;
      await api.signTransitOrder(order.transit_order_id, {
        signed_by_name: name.trim() || undefined,
        // Today is the server's to say, by the company's own clock.
        signed_at: signedOn === today ? undefined : signedOn,
        signature_vault_id: doc,
      });
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      busy={busy}
      onClose={onClose}
      title={tr("Record the Client's Signature")}
      confirmLabel={tr("Record Signature")}
      cancelLabel={tr("Cancel")}
      confirmDisabled={!copy.ready || !signedOn || Boolean(wrongDay)}
      onConfirm={() => void record()}
      body={
        <div className="space-y-3">
          <SignedCopyField
            copy={copy}
            required
            about={tr("The copy the client signed and stamped. It is their authorisation to declare, so the order cannot move on without it.")}
          />
          <Field label={tr("Signed By")}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("The name on the client's stamp")} />
          </Field>
          <Field label={tr("Signed On")} about={tr("The day on the client's signature. The order prints it beside their name.")} error={wrongDay} required>
            <DateField value={signedOn} onChange={setSignedOn} min={issued || undefined} max={today} required />
          </Field>
          {error ? <ErrorState message={error} /> : null}
        </div>
      }
    />
  );
}
