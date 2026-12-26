/**
 * What can be done to a transit order, in the order it happens: approve, sign,
 * send to the client, record their signature, record the declaration.
 *
 * Approving it numbers it and puts the last approver's signature on it, so the
 * person who sends it finds it ready. Sign is the next step only when nobody
 * could sign as they approved: no approval chain, or a seal nobody gave them.
 *
 * One button at a time is the next step; everything else is in the menu. The
 * server says which moves the order's state allows (`allowed_transitions`), the
 * grants say which of them this reader may make, and a step is offered only
 * when both agree.
 *
 * Three different acts carry a signature, and their names keep them apart:
 *   Record Client Signature  files the copy the client signed by hand
 *   Send to Client           can ask them to sign online, from the email
 *   Sign                     puts OUR signature and seal on the document
 */
import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { DocButton } from "@/components/doc-button";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { ErrorState } from "@/components/ui/states";
import { SendForSignatureModal, SignDocumentModal } from "@/features/vault/sign-document";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { AskDialog } from "./ask-dialog";
import { PaperSendDialog } from "./paper-send-dialog";
import { paperWord } from "./paper-words";
import { SignedCopyField } from "./signed-copy-field";
import { usePaperApproval } from "./use-paper-approval";
import { useSignedCopy } from "./use-signed-copy";

type Open = "send" | "signed" | "lodge" | "cancel" | "countersign" | "request";

export function OrderActions({
  order,
  onEdit,
  onChanged,
}: {
  order: api.TransitOrder;
  onEdit: () => void;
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
  const approval = usePaperApproval({
    kind: "TRANSIT_ORDER",
    id,
    submit: api.submitTransitOrder,
    withdraw: api.withdrawTransitOrder,
    issue: api.issueTransitOrder,
    onDone: onChanged,
  });

  const { status } = order;
  const may = (s: api.TransitStatus) => (order.allowed_transitions || []).includes(s) && mayMove(s);
  const draft = status === "DRAFT";
  // Its file is closed: nothing on it changes, and a draft goes nowhere. What
  // went out before can still be signed, or sent again.
  const over = Boolean(order.file_closed);
  const pending = draft && order.approval_state === "PENDING";
  // Approved before approving gave the number (26/12/2026): it still asks for it.
  const approved = draft && !over && order.approval_state === "APPROVED";
  const unsigned = Boolean(order.awaits_our_signature);
  const numbered = !draft && status !== "CANCELLED";
  const sent = Boolean(order.sent_at);
  const entityRef = `transit_order:${id}`;

  const sendButton = can("create") && numbered && !unsigned ? (
    <Button size="sm" disabled={approval.busy} onClick={() => setOpen("send")}>
      {tr("Send to Client")}
    </Button>
  ) : null;
  const maySend = Boolean(sendButton);
  let next: React.ReactNode = null;
  if (pending) {
    next = can("create") ? (
      <Button size="sm" variant="outline" loading={approval.busy} onClick={() => void approval.onWithdraw()}>
        {tr("Withdraw")}
      </Button>
    ) : null;
  } else if (approved) {
    next = may("ISSUED") ? (
      <Button size="sm" loading={approval.busy} onClick={() => void approval.onIssue()}>
        {paperWord("TRANSIT_ORDER", "issueLabel")}
      </Button>
    ) : null;
  } else if (unsigned) {
    next = canSign("approve") ? (
      <Button size="sm" onClick={() => setOpen("countersign")}>
        {tr("Sign")}
      </Button>
    ) : null;
  } else if (draft) {
    next = can("create") && !over ? (
      <Button size="sm" loading={approval.busy} disabled={Boolean(order.issue_blockers?.length)} onClick={() => void approval.onSubmit()}>
        {tr("Send for Approval")}
      </Button>
    ) : null;
  } else if (status === "ISSUED") {
    next = (
      <>
        {may("SIGNED") ? (
          <Button size="sm" variant={sent || !maySend ? "default" : "outline"} onClick={() => setOpen("signed")}>
            {tr("Record Client Signature")}
          </Button>
        ) : null}
        {!sent && sendButton}
      </>
    );
  } else if (may("LODGED")) {
    next = (
      <Button size="sm" onClick={() => setOpen("lodge")}>
        {tr("Record Declaration")}
      </Button>
    );
  }

  const items = [
    unsigned && may("SIGNED") ? (
      <DropdownItem key="signed" onSelect={() => setOpen("signed")}>
        {tr("Record Client Signature")}
      </DropdownItem>
    ) : null,
    numbered && maySend && (sent || status !== "ISSUED") ? (
      <DropdownItem key="send" onSelect={() => setOpen("send")}>
        {sent ? tr("Send Again") : tr("Send to Client")}
      </DropdownItem>
    ) : null,
    status === "ISSUED" && !unsigned && canSign("create") ? (
      <DropdownItem key="request" onSelect={() => setOpen("request")}>
        {tr("Send for Signature")}
      </DropdownItem>
    ) : null,
  ].filter(Boolean);
  const cancel = may("CANCELLED") && !pending;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <DocButton docType="TRANSIT_ORDER" id={id} title={order.ref || tr("Transit Order")} label={tr("View")} />
      {!pending && !over && status !== "LODGED" && status !== "CANCELLED" && can("edit") ? (
        <Button size="sm" variant="outline" onClick={onEdit}>
          {tr("Edit")}
        </Button>
      ) : null}
      {next}
      {items.length || cancel ? (
        <MoreMenu label={paperWord("TRANSIT_ORDER", "actions")} disabled={approval.busy}>
          {items}
          {cancel ? (
            <>
              {items.length ? <DropdownSeparator /> : null}
              <DropdownItem destructive onSelect={() => setOpen("cancel")}>
                {paperWord("TRANSIT_ORDER", "cancelLabel")}
              </DropdownItem>
            </>
          ) : null}
        </MoreMenu>
      ) : null}

      {approval.dialog}
      {open === "send" ? (
        <PaperSendDialog
          kind="TRANSIT_ORDER"
          id={id}
          again={sent}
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
      {open === "cancel" ? (
        <AskDialog
          destructive
          title={paperWord("TRANSIT_ORDER", "cancelTitle")}
          body={draft ? tr("It is withdrawn and can no longer be used.") : tr("Its number is kept and never used again. The reason explains the gap in the numbering.")}
          label={tr("Reason")}
          placeholder={paperWord("TRANSIT_ORDER", "cancelExample")}
          confirmLabel={paperWord("TRANSIT_ORDER", "cancelLabel")}
          cancelLabel={tr("Keep It")}
          act={(reason) => api.cancelTransitOrder(id, reason)}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      <SignDocumentModal open={open === "countersign"} entityRef={entityRef} docType="TRANSIT_ORDER" reasonCode="APPROVED_DISPATCH" onClose={close} onSaved={onChanged} />
      <SendForSignatureModal open={open === "request"} entityRef={entityRef} docType="TRANSIT_ORDER" onClose={close} onSent={onChanged} />
    </div>
  );
}

/**
 * The client signed on paper: their signature is the authorisation to declare,
 * so the scan is asked for here, at the moment somebody says it exists. It is
 * uploaded first and the order moves after, so an order is never marked as
 * signed with nothing behind it.
 */
function SignedCopyDialog({ order, onClose, onDone }: { order: api.TransitOrder; onClose: () => void; onDone: () => void }) {
  const [name, setName] = React.useState("");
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
      confirmDisabled={!copy.ready}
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
          {error ? <ErrorState message={error} /> : null}
        </div>
      }
    />
  );
}
