/**
 * The two signatures of a paper, always in sight: ours, then the client's. On
 * the page of the transit order or the delivery note and beside its document, so
 * neither has to be looked for (TRO-05, DEL-03). `SignatureSides` is the panel itself, for any paper we sign when we
 * approve it: the quotation's page draws it too (QUO-7).
 */
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { PaperSignature, PaperTrail } from "@/lib/operations-api";
import { testSendsNoEmail } from "@/lib/test-mail";
import { howSigned } from "./paper-words";

function Side({ label, who, about, done, action }: { label: string; who: string; about?: string | null; done?: boolean; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 basis-40">
        <span className={done ? "font-semibold text-foreground" : "text-muted-foreground"}>{who}</span>
        {about ? <span className="block text-xs text-muted-foreground">{about}</span> : null}
      </dd>
      {action}
    </div>
  );
}

/** One side of a paper: who stands there, and since when. */
export type SignatureSide = { who: string; about: string | null; done: boolean };

/** What the panel reads of a paper: the client's signature is the day they signed the order, or received the goods. */
export type SignedPaper = PaperTrail & {
  status: string;
  signed_at?: string | null;
  signed_by_name?: string | null;
  /** The copy they signed by hand. */
  signature_vault_id?: string | null;
  /** What they wrote as they signed. */
  remarks?: string | null;
  /** The goods are with them and they have not signed: who has them, why, and their message. */
  handed?: { name: string; at?: string | null; reason?: string | null; message?: string | null } | null;
};

/** What stands on the client's side: signed, refused, asked, or not yet. */
function theirs(order: SignedPaper): SignatureSide {
  if (order.signed_at) {
    return {
      who: order.signed_by_name || order.client_signature?.name || tr("Signed"),
      // With no request behind it, one of ours filed the copy they signed by hand.
      about: howSigned(order.client_signature, order.signed_at, !order.signature_request_id),
      done: true,
    };
  }
  if (order.client_refusal) return { who: tr("Refused to sign"), about: dateFmt(order.client_refusal.at), done: false };
  if (order.sent_at && order.status === "ISSUED") {
    const at = { to: order.sent_to || "", date: dateFmt(order.sent_at) };
    return {
      who: tr("Waiting for their signature"),
      about: testSendsNoEmail() ? tv("Test mode: no email was sent to {{to}}, {{date}}", at) : tv("Sent to {{to}}, {{date}}", at),
      done: false,
    };
  }
  if (order.out_for_signature)
    return { who: tr("Waiting for their signature"), about: tv("Asked: {{to}}, {{date}}", { to: order.out_for_signature.names, date: dateFmt(order.out_for_signature.at) }), done: false };
  if (order.handed)
    return { who: tr("Not signed yet"), about: tv("Handed to {{name}}, {{date}}", { name: order.handed.name, date: dateFmt(order.handed.at) }), done: false };
  return { who: tr("Not yet"), about: null, done: false };
}

export function PaperSignatures({ order }: { order: SignedPaper }) {
  if (order.status === "CANCELLED") return null;
  return (
    <SignatureSides
      ours={order.our_signature}
      // A company that does not sign this paper in the app has no line of its own.
      missing={order.status === "DRAFT" ? tr("Signed when it is approved") : order.awaits_our_signature ? tr("Not yet") : null}
      client={theirs(order)}
      scan={order.signature_vault_id || order.client_signature?.copy}
      message={order.handed?.message}
      why={order.handed?.reason}
      remarks={order.remarks}
    />
  );
}

export function SignatureSides({ ours, missing, client, scan, message, why, remarks }: {
  ours?: PaperSignature | null;
  /** What our side says while nobody has signed; null leaves our side out. */
  missing: string | null;
  client: SignatureSide;
  /** The copy the client signed on paper. */
  scan?: string | null;
  /** Their message, where it stands in for a signature not given yet, and why there is none. */
  message?: string | null;
  why?: string | null;
  /** What they wrote as they signed. */
  remarks?: string | null;
}) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  return (
    <Panel title={tr("Signatures")}>
      <dl className="-my-2 divide-y divide-line">
        {ours || missing ? (
          <Side
            label={tr("Company")}
            who={ours?.name || missing || ""}
            about={ours ? [ours.title, dateFmt(ours.signed_at)].filter(Boolean).join(", ") : null}
            done={Boolean(ours)}
          />
        ) : null}
        <Side
          label={tr("Client")}
          who={client.who}
          about={client.about}
          done={client.done}
          action={
            scan ? (
              <Button size="sm" variant="outline" onClick={() => setPreview({ doc_id: scan, title: tr("Signed Copy") })}>
                {tr("View Signed Copy")}
              </Button>
            ) : message ? (
              <Button size="sm" variant="outline" onClick={() => setPreview({ doc_id: message, title: tr("Client's Message") })}>
                {tr("View Message")}
              </Button>
            ) : undefined
          }
        />
      </dl>
      {why ? (
        <p className="mt-3 border-t pt-3 text-sm">
          <span className="block text-muted-foreground">{tr("Why There Is No Signed Copy")}</span>
          {why}
        </p>
      ) : null}
      {remarks ? (
        <p className="mt-3 border-t pt-3 text-sm">
          <span className="block text-muted-foreground">{tr("Comments and Reservations")}</span>
          {remarks}
        </p>
      ) : null}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </Panel>
  );
}
