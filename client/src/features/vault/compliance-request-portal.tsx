/**
 * Request Documents for somebody with no mailbox to send from. The client can
 * still be asked on its portal, but only the people who receive news from the
 * portal are told, so they are named; when there is nobody, that is what the
 * window says, and nothing can be sent (31/12/2026: a request nobody was told
 * of was shown as sent).
 */
import * as React from "react";
import { clientPortal } from "@shared";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { requestOnPortal, type RequestOptions } from "@/lib/compliance-api";
import { DocumentPicker } from "./compliance-request-picker";
import { useAsked } from "./use-asked";

const connect = () => (
  <AccessLink to="/comms/setup" className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline">
    {tr("Connect a Mailbox")}
  </AccessLink>
);

/** No mailbox, and the portal reaches nobody (or there is none). */
export function NobodyToTell({ client }: { client: boolean }) {
  return (
    <Callout tone="warn" title={tr("No mailbox to send from.")} action={connect()}>
      {client
        ? tr("Nobody can be told: you have no mailbox to send from, and nobody at this client receives news from the client portal yet. Nothing was requested.")
        : tr("Connect one in Smart Comms, then come back to send the request.")}
    </Callout>
  );
}

export function PortalRequestForm({
  options,
  partyId,
  onlyTypeId,
  onClose,
  onSent,
}: {
  options: RequestOptions;
  partyId: string;
  onlyTypeId?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  // One already asked for there cannot be asked for twice: the portal has it.
  const documents = options.documents.filter((d) => !d.requested);
  const asked = useAsked(documents, documents.some((d) => d.document_type_id === onlyTypeId) ? onlyTypeId : undefined);
  const [note, setNote] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [failure, setFailure] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const who = options.portal_people.map((p) => p.name || p.email).join(", ");

  async function send() {
    setFailure(null);
    const parsed = clientPortal.documentRequests.safeParse({
      items: [...[...asked.picked].map((document_type_id) => ({ document_type_id })), ...asked.others.map((other) => ({ other }))],
      note,
      due_on: asked.dueOn,
    });
    if (!parsed.success) {
      const other = asked.describing && asked.described.trim().length < 2;
      setErrors(other ? { others: tr("Describe the document you need.") } : { document_type_ids: "none" });
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await requestOnPortal(partyId, parsed.data);
      toast.success(tv("Requested in the client portal. Told: {{who}}.", { who }));
      onSent();
      onClose();
    } catch (e) {
      setFailure(errMsg(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      {failure && <ErrorState message={failure} />}
      <Callout tone="info" title={tr("Asked in the client portal only")} action={connect()}>
        {tv("You have no mailbox to send an email from. These people are told by the portal: {{who}}.", { who })}
      </Callout>
      <DocumentPicker documents={documents} asked={asked} errors={errors} />
      <Field label={tr("Note to the Client (Optional)")} htmlFor="portal-request-note">
        <Textarea id="portal-request-note" value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onClose} disabled={sending}>
          {tr("Cancel")}
        </Button>
        <Button onClick={() => void send()} loading={sending} disabled={!asked.count}>
          {asked.count > 1 ? tv("Request {{n}} Documents", { n: asked.count }) : tr("Send Request")}
        </Button>
      </div>
    </div>
  );
}
