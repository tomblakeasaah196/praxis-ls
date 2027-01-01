/**
 * "Send by email" on a team message, and what each team message's email did
 * (tenant review of 29 Sep 2026, PR 1, owner decision D8).
 *
 *   SendByEmailDialog  the client's portal users who can see the conversation,
 *                      pre-ticked and editable, then ONE send: the key minted
 *                      when the dialog opens rides every retry, so a double
 *                      click or a retried request sends once. The email is the
 *                      tenant's branded layout with the sender's signature and
 *                      the message's files (portal_notify.emailTeamMessage).
 *   DeliveryLine       under each team message: "Emailed to Elisha Godwin ·
 *                      10:42 · by Tom", "Read in the portal — no email needed",
 *                      or "Not emailed: never signed in" — read from what the
 *                      portal sender already records.
 */
import * as React from "react";
import { clientPortal } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { tenant } from "@/lib/api-client";
import { errMsg, useResource } from "@/lib/use-resource";
import { dateTimeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { EmailWindowFields } from "@/components/mail/email-window";
import { SendRefused } from "@/components/mail/email-sender";
import { useEmailWindow, type EmailOpening } from "@/components/mail/use-email-window";
import { deliveryLines, type DeliveryPerson } from "./client-message-delivery";
import { serverWords } from "@/lib/server-words";

export type { DeliveryPerson, DeliveryState } from "./client-message-delivery";

type Recipient = { email: string; full_name: string | null; signed_in: boolean; emails_off: boolean };
type MessageWindow = { recipients: Recipient[]; email: EmailOpening & { refs: string[] } };
type MessageToSend = { message_id: string; body: string; created_at: string };

export function DeliveryLine({ people }: { people: DeliveryPerson[] | undefined | null }) {
  const lines = deliveryLines(people);
  if (!lines.length) return null;
  return (
    <div className="mt-0.5 text-right text-[11px] text-muted-foreground" aria-label={tr("Email delivery")}>
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </div>
  );
}

/** A fresh key per opening of the dialog — every retry of THIS send carries it. */
function mintKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** One team message, by email now, to the client's people who can see its conversation. */
export function SendByEmailDialog({ message, ...rest }: { message: MessageToSend | null; onClose: () => void; onSent: () => void }) {
  // By message: a second one opens on its own people, mailbox and key.
  return message ? <SendMessage key={message.message_id} message={message} {...rest} /> : null;
}

function SendMessage({ message, onClose, onSent }: { message: MessageToSend; onClose: () => void; onSent: () => void }) {
  const path = `/portal/chat/messages/${message.message_id}/recipients`;
  const { data, loading, error } = useResource(() => tenant<MessageWindow>(path), [path], { fresh: true });
  if (data?.recipients.length) return <MessageForm message={message} opening={data} onClose={onClose} onSent={onSent} />;
  return (
    <Modal open onClose={onClose} title={tr("Send by Email")}>
      <div className="grid gap-3">
        <Quoted message={message} />
        {loading ? <LoadingRow /> : error ? <ErrorState message={error} /> : (
          <p className="text-sm text-muted-foreground">{tr("Nobody at the client can see this conversation yet: give them portal access first.")}</p>
        )}
      </div>
    </Modal>
  );
}

const Quoted = ({ message }: { message: MessageToSend }) => (
  <blockquote className="max-h-32 overflow-y-auto rounded-lg border-l-2 border-primary bg-muted px-3 py-2 text-sm text-foreground">
    <p className="whitespace-pre-wrap break-words">{message.body || tr("(a file or a location)")}</p>
    <p className="mt-1 text-[11px] text-muted-foreground">{dateTimeFmt(message.created_at)}</p>
  </blockquote>
);

function MessageForm({ message, opening, onClose, onSent }: { message: MessageToSend; opening: MessageWindow; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const list = opening.recipients;
  const everybody = React.useMemo(() => list.map((r) => r.email.toLowerCase()), [list]);
  // Everyone who can see the conversation, pre-ticked.
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(everybody));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [key] = React.useState(mintKey);
  const to = everybody.filter((e) => picked.has(e));
  const email = useEmailWindow({ opening: opening.email, to: everybody[0], only: to });

  async function send() {
    const mail = email.choice();
    if (!mail) return;
    const body = { recipients: to, request_key: key, mail };
    const ok = clientPortal.messageEmail.safeParse(body);
    if (!ok.success) {
      setError(serverWords(ok.error.issues[0]?.message) || tr("Choose who receives it."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await tenant<{ emailed: string[]; already: string[] }>(`/portal/chat/messages/${message.message_id}/email`, {
        method: "POST",
        body: ok.data,
      });
      const n = out.emailed.length + out.already.length;
      toast.success(n === 1 ? tr("Emailed.") : tv("Emailed to {{n}} people.", { n }));
      onSent();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Send by Email")}
      description={tr("Sent now, as a branded email with your signature and its files attached. A reply comes back to you.")}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} disabled={!to.length} onClick={() => void send()}>
            {tr("Send Email")}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <Quoted message={message} />
        <ul className="grid gap-2" aria-label={tr("Recipients")}>
          {list.map((r) => {
            const k = r.email.toLowerCase();
            const notes = [
              !r.signed_in ? tr("has not signed in yet") : null,
              r.emails_off ? tr("switched message emails off but this one still goes") : null,
            ].filter(Boolean) as string[];
            return (
              <li key={k}>
                <Checkbox
                  checked={picked.has(k)}
                  onCheckedChange={(on) =>
                    setPicked((s) => {
                      const next = new Set(s);
                      if (on) next.add(k);
                      else next.delete(k);
                      return next;
                    })
                  }
                  label={r.full_name ? `${r.full_name} · ${r.email}` : r.email}
                  hint={notes.length ? notes.join(" · ") : undefined}
                />
              </li>
            );
          })}
        </ul>
        <EmailWindowFields
          email={email}
          refs={opening.email.refs.join(",")}
          to={false}
          copiesAbout={tr("With somebody in copy, or in a conversation, everybody ticked is on the same email. Otherwise each of them gets their own.")}
          disabled={busy}
        />
        <SendRefused message={error} />
      </div>
    </Modal>
  );
}
