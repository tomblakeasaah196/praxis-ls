/**
 * Chase Again: the same email window as every other (MAIL-1, MAI-40), opened on
 * the request's own people, mailbox and conversation, with the words already in
 * it. Once a day for a request: the server refuses the second and says from when
 * (MAI-41).
 */
import * as React from "react";
import { compliance } from "@shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Recipients, SenderFields, Sending } from "@/components/mail/email-sender";
import { chooseConversation, useRecipients, useSender } from "@/components/mail/use-email-sender";
import { parseAddresses } from "@/features/comms/inbox/composer/addresses";
import { chase, chaseOptions, type ChaseInput, type ChaseOptions } from "@/lib/compliance-api";
import { tr, tv } from "@/lib/i18n";
import { conversationsPath } from "@/lib/mail-api-work";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { fieldErrors, type FieldErrors } from "@/lib/zod-errors";
import { NobodyToTell } from "./compliance-request-portal";

type Props = { requestId: string; onClose: () => void; onSent: () => void };

export function ChaseDialog({ requestId, onClose, onSent }: Props) {
  const opts = useResource(() => chaseOptions(requestId), [requestId], { fresh: true });
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Chase Again")}
      description={opts.data ? tv("Still outstanding: {{documents}}.", { documents: opts.data.documents.join(", ") }) : undefined}
    >
      {opts.error ? (
        <ErrorState message={opts.error} />
      ) : !opts.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : !opts.data.mailboxes.length ? (
        <NobodyToTell client={false} />
      ) : (
        <ChaseForm options={opts.data} onClose={onClose} onSent={onSent} />
      )}
    </Dialog>
  );
}

function ChaseForm({ options, onClose, onSent }: { options: ChaseOptions; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  // The conversations are read from the mail module, by somebody who may write there.
  const mayWrite = useCan("MOD-72")("create");
  const mayAsk = useCan("MOD-65")("edit");
  const own = mayWrite ? options.conversation : null;
  const people = useRecipients({ to: options.to.join(", "), cc: options.cc, prefer: options.contacts.map((c) => c.email) });
  const sender = useSender({
    choices: {
      mailboxes: options.mailboxes.map((m) => ({ id: m.email_connection_id, address: m.email_address, is_default: m.is_default })),
      company: null,
      selected: options.mailbox,
    },
    suggested: own,
    onConversation: people.onConversation,
  });
  const [subject, setSubject] = React.useState(options.subject);
  const [message, setMessage] = React.useState(options.message);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [failure, setFailure] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);

  async function send() {
    setFailure(null);
    if (sender.unanswered) return setErrors({ conversation_id: chooseConversation() });
    const joined = sender.conversation;
    const bcc = parseAddresses(people.bcc);
    const body: ChaseInput = {
      connection_id: sender.mailbox,
      to: parseAddresses(people.to),
      cc: parseAddresses(people.cc),
      ...(joined ? { conversation_id: joined.conversation_id } : bcc.length ? { bcc } : {}),
      // Its own conversation could not be offered: left as it is, the email still answers the request.
      ...(joined || (!own && subject === options.subject) ? {} : { subject: subject.trim() || undefined }),
      intro: message.trim() || undefined,
    };
    const parsed = compliance.chase.safeParse(body);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setSending(true);
    try {
      const res = await chase(options.request_id, body);
      toast.success(
        res.test_mode
          ? tr("Reminder recorded. TEST mode holds the email: nothing is delivered.")
          : tv("Reminder sent to {{to}}.", { to: body.to.join(", ") }),
      );
      onSent();
      onClose();
    } catch (e) {
      setFailure(errMsg(e));
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      {failure && <ErrorState message={failure} />}
      <SenderFields sender={sender} attachable={mayWrite} path={conversationsPath(`${options.party.kind}:${options.party.party_id}`)} error={errors.conversation_id} />
      <Recipients
        many
        sender={sender}
        people={people}
        extra={options.contacts.map((c) => ({ name: c.name, email: c.email, note: c.title || (c.is_primary ? tr("Primary contact") : tr("Contact")) }))}
        subject={subject}
        onSubject={setSubject}
        errors={errors}
      />
      <Field label={tr("Message")} about={tr("The list of documents and the reply instructions are added under your message.")} error={errors.intro}>
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} />
      </Field>
      <Sending on={sending} />
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onClose} disabled={sending}>
          {tr("Cancel")}
        </Button>
        {mayAsk && (
          <Button onClick={() => void send()} loading={sending}>
            {tr("Send Reminder")}
          </Button>
        )}
      </div>
    </div>
  );
}
