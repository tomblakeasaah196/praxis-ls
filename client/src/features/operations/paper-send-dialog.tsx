/**
 * Send to Client, for a transit order and a delivery note (owner, 23/12/2026:
 * "then sending via email as we do with quotations"). One dialog for both.
 *
 * It opens on what the server proposes: the client's contacts, their language,
 * and a subject in it. Sending an approved draft issues it first, so the
 * document the client reads carries its number; the server adds that number to
 * the subject.
 */
import * as React from "react";
import { filePaper, type FilePaperSendInput } from "@shared";
import { ConversationPicker, type MailConversation } from "@/components/conversation-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { PaperKind, PaperLanguage, PaperMail, PaperSendDefaults } from "@/lib/operations-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { paperWord } from "./paper-words";
import { serverWords } from "@/lib/server-words";
import { testNoEmailTitle, testSendsNoEmail } from "@/lib/test-mail";

const PATH: Record<PaperKind, string> = { TRANSIT_ORDER: "/transit-orders", DELIVERY_NOTE: "/delivery-notes" };
const conversationsOf = (kind: PaperKind, id: string) => `${PATH[kind]}/${id}/conversations`;

type Sent = { ref?: string | null; mail: PaperMail };

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A reply goes to the contact who is in the conversation, when the one written is not. */
function addresseeIn(conversation: MailConversation | null, { contacts }: PaperSendDefaults, to: string) {
  const inIt = (email: string) => Boolean(conversation?.participants.some((p) => sameAddress(p, email)));
  return inIt(to) ? to : (contacts.find((c) => inIt(c.email))?.email ?? to);
}

export function PaperSendDialog({
  kind,
  id,
  again,
  load,
  send,
  onClose,
  onChanged,
}: {
  kind: PaperKind;
  id: string;
  /** It has been sent before. */
  again: boolean;
  load: (id: string) => Promise<PaperSendDefaults>;
  send: (id: string, body: FilePaperSendInput) => Promise<Sent>;
  onClose: () => void;
  /** The paper changed on the server, whether or not the email left. */
  onChanged: () => void;
}) {
  const defaults = useResource(() => load(id), [id], { fresh: true });
  const [sent, setSent] = React.useState<Sent | null>(null);

  if (sent) return <SentDialog kind={kind} sent={sent} onClose={onClose} />;
  if (!defaults.data)
    return (
      <Dialog open onClose={onClose} size="lg" title={again ? tr("Send Again") : paperWord(kind, "sendTitle")}>
        {defaults.error ? <ErrorState message={defaults.error} /> : <SkeletonTable rows={4} cols={2} />}
      </Dialog>
    );
  return (
    <SendForm
      kind={kind}
      conversations={conversationsOf(kind, id)}
      again={again}
      defaults={defaults.data}
      send={(body) => send(id, body)}
      onClose={onClose}
      onSent={(r) => {
        setSent(r);
        onChanged();
      }}
      onChanged={onChanged}
    />
  );
}

function SendForm({
  kind,
  conversations,
  again,
  defaults,
  send,
  onClose,
  onSent,
  onChanged,
}: {
  kind: PaperKind;
  /** Where the conversations it can join are read. */
  conversations: string;
  again: boolean;
  defaults: PaperSendDefaults;
  send: (body: FilePaperSendInput) => Promise<Sent>;
  onClose: () => void;
  onSent: (r: Sent) => void;
  onChanged: () => void;
}) {
  const [conversation, setConversation] = React.useState<MailConversation | null>(defaults.conversation?.suggested ?? null);
  const [to, setTo] = React.useState(() => addresseeIn(conversation, defaults, defaults.to));
  const [cc, setCc] = React.useState(defaults.cc.join(", "));
  const [language, setLanguage] = React.useState<PaperLanguage>(defaults.language);
  const [subject, setSubject] = React.useState(defaults.subject[defaults.language]);
  const [message, setMessage] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  // Only somebody we hold on file is asked to sign: the code goes to that address.
  const contact = defaults.contacts.find((c) => sameAddress(c.email, to));
  const online = defaults.sign_online;
  // Not a choice: a paper that waits for the client's signature always asks for
  // it. The PDF beside the button is there for whoever signs by hand.
  const askToSign = Boolean(online?.available && contact);

  function join(next: MailConversation | null) {
    setConversation(next);
    setTo(addresseeIn(next, defaults, to));
  }

  /** The subject follows the language until somebody writes their own. */
  function speak(next: PaperLanguage) {
    if (subject === defaults.subject[language]) setSubject(defaults.subject[next]);
    setLanguage(next);
  }

  async function submit() {
    const parsed = filePaper.send.safeParse({
      to: to.trim(),
      cc: cc.split(/[,;\s]+/).filter(Boolean),
      subject: subject.trim(),
      ...(conversation ? { conversation_id: conversation.conversation_id } : {}),
      message: message.trim() || null,
      language,
      ...(online ? { sign_online: askToSign } : {}),
    });
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const i of parsed.error.issues) found[String(i.path[0] ?? "form")] ||= serverWords(i.message);
      setErrors(found);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onSent(await send(parsed.data));
    } catch (e) {
      // The paper may be issued even though the email did not leave.
      setErrors({ form: errMsg(e) });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={again ? tr("Send Again") : paperWord(kind, "sendTitle")}
      description={
        askToSign
          ? tr("The client gets the PDF, and a button to view it and sign online. They confirm with a code sent to this address.")
          : tr("The PDF is attached. The email says what the shipment is and what the client has to do.")
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            {tr("Send to Client")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {testSendsNoEmail() ? (
          <Callout tone="info" title={testNoEmailTitle()}>
            {tr("The document moves on as if the email had left, so you can try the next steps.")}
          </Callout>
        ) : null}
        {defaults.contacts.length > 1 ? (
          <div role="group" aria-label={tr("Contacts on File")} className="flex flex-wrap gap-2">
            {defaults.contacts.map((c) => {
              const on = c === contact;
              return (
                <button
                  key={c.email}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setTo(c.email);
                    if (defaults.languages.includes(c.language)) speak(c.language);
                  }}
                  className={cn(
                    "min-h-9 rounded-md border px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {c.name}
                  {c.role ? ` · ${c.role}` : ""}
                </button>
              );
            })}
          </div>
        ) : null}
        <Field label={tr("To")} required error={errors.to}>
          <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" />
        </Field>
        <Field label={tr("Cc")} error={errors.cc}>
          <Input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="name@example.com, …" autoComplete="off" />
        </Field>
        {defaults.conversation ? (
          <Field
            label={tr("Conversation")}
            about={tr("Choose a conversation you already have with the client, and the email leaves as a reply in it. Otherwise it starts a new one.")}
            hint={conversation ? tv("A reply from {{mailbox}}, under the same subject.", { mailbox: conversation.mailbox }) : undefined}
            error={errors.conversation_id}
          >
            <ConversationPicker path={conversations} value={conversation} onChange={join} />
          </Field>
        ) : null}
        {conversation ? null : (
          <Field label={tr("Subject")} required error={errors.subject}>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
        )}
        <Field label={tr("Message")} about={tr("Optional. It is added to the standard text of the email.")} error={errors.message}>
          <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        {defaults.languages.length > 1 ? (
          <Segmented
            label={tr("Language of the email and the PDF")}
            value={language}
            options={defaults.languages.map((l) => ({ value: l, label: l }))}
            onChange={speak}
          />
        ) : null}
        {online?.available && !contact ? (
          <Callout tone="warn" title={tr("This address cannot sign online.")}>
            {tr("Only a contact of the client can be asked to sign online. They get the PDF only.")}
          </Callout>
        ) : null}
        {online?.reason === "UNDER_WAY" ? (
          <Callout tone="info">{tr("This order is already out for signature with several people. Their links keep working.")}</Callout>
        ) : null}
        {errors.form ? <ErrorState message={errors.form} /> : null}
      </div>
    </Dialog>
  );
}

/** What became of it: who has it, or why nobody does. */
function SentDialog({ kind, sent, onClose }: { kind: PaperKind; sent: Sent; onClose: () => void }) {
  const { mail } = sent;
  const title = mail.delivered ? paperWord(kind, "sentTitle") : tr("No Email Was Sent");
  return (
    <Dialog open onClose={onClose} title={sent.ref ? `${title} · ${sent.ref}` : title} footer={<Button onClick={onClose}>{tr("Done")}</Button>}>
      {mail.delivered ? (
        <Callout tone="ok" title={tv("Sent to {{to}}.", { to: mail.to })}>
          {mail.signing && mail.sign_before
            ? tv("The PDF is attached, with a link to sign online that opens until {{date}}.", { date: dateFmt(mail.sign_before) })
            : tr("The PDF is attached.")}
          {mail.conversation ? ` ${tv("It is in the conversation {{subject}}.", { subject: mail.conversation.subject })}` : null}
        </Callout>
      ) : (
        <Callout tone="warn" title={tr("The email was not delivered.")}>
          {serverWords(mail.reason) || tr("TEST does not send emails or client links.")}
        </Callout>
      )}
    </Dialog>
  );
}
