/**
 * Send to Client, for a final invoice and its supporting bills (BIL-05): one
 * PDF by email, and the same documents on the client's portal. It opens on what
 * the server proposes; From, the conversation and the addresses are the ones of
 * every email window (components/mail/use-email-sender.ts).
 */
import * as React from "react";
import { invoicePackage } from "@shared";
import { ContactPicks } from "@/components/mail/contact-picks";
import { Recipients, Sending, SenderFields } from "@/components/mail/email-sender";
import { chooseConversation, NO_CHOICE, useRecipients, useSender } from "@/components/mail/use-email-sender";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { tn, tr, tv } from "@/lib/i18n";
import { getPackageSendDefaults, packageConversations, sendInvoicePackage, type InvoicePackage, type PackageMail, type PackageSendDefaults } from "@/lib/invoice-package-api";
import type { PaperLanguage } from "@/lib/operations-api";
import { serverWords } from "@/lib/server-words";
import { testNoEmailTitle, testSendsNoEmail } from "@/lib/test-mail";
import { useResource } from "@/lib/use-resource";
import { packageRefusal } from "./invoice-bills-data";

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function InvoicePackageSendDialog({
  invoiceId,
  again,
  onClose,
  onChanged,
}: {
  invoiceId: string;
  /** It has been sent before. */
  again: boolean;
  onClose: () => void;
  /** The package as it stands after the send; null when it has to be read again. */
  onChanged: (pack: InvoicePackage | null) => void;
}) {
  const defaults = useResource(() => getPackageSendDefaults(invoiceId), [invoiceId], { fresh: true });
  const [mail, setMail] = React.useState<PackageMail | null>(null);
  const title = again ? tr("Send Again") : tr("Send to Client");

  if (mail) return <SentDialog mail={mail} onClose={onClose} />;
  // Its approval may have changed since the page was read: the server's reason is shown, not a form.
  if (!defaults.data || !defaults.data.may_send)
    return (
      <Dialog open onClose={onClose} size="lg" title={title} footer={defaults.data ? <Button onClick={onClose}>{tr("Close")}</Button> : undefined}>
        {defaults.error ? <ErrorState message={defaults.error} /> : defaults.data ? <Callout tone="warn">{serverWords(defaults.data.why_not)}</Callout> : <SkeletonTable rows={4} cols={2} />}
      </Dialog>
    );
  return (
    <SendForm
      invoiceId={invoiceId}
      title={title}
      defaults={defaults.data}
      onClose={onClose}
      onFailed={() => onChanged(null)}
      onSent={(r) => {
        setMail(r.mail);
        onChanged(r.package);
      }}
    />
  );
}

function SendForm({
  invoiceId,
  title,
  defaults,
  onClose,
  onFailed,
  onSent,
}: {
  invoiceId: string;
  title: string;
  defaults: PackageSendDefaults;
  onClose: () => void;
  onFailed: () => void;
  onSent: (r: { package: InvoicePackage; mail: PackageMail }) => void;
}) {
  const choices = defaults.from ?? NO_CHOICE;
  const suggested = defaults.conversation?.suggested ?? null;
  // A suggestion counts only in a mailbox that can be chosen.
  const opening = choices.mailboxes.some((m) => m.id === suggested?.connection_id) ? suggested : null;
  const people = useRecipients({ to: defaults.to, cc: defaults.cc, prefer: defaults.contacts.map((c) => c.email), conversation: opening });
  const sender = useSender({ choices, suggested: opening, onConversation: people.onConversation });
  const [language, setLanguage] = React.useState<PaperLanguage>(defaults.language);
  const [subject, setSubject] = React.useState(defaults.subject[defaults.language]);
  const [message, setMessage] = React.useState(defaults.message[defaults.language]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  /** The subject and the message follow the language until somebody writes their own. */
  function speak(next: PaperLanguage) {
    if (subject === defaults.subject[language]) setSubject(defaults.subject[next]);
    if (message === defaults.message[language]) setMessage(defaults.message[next]);
    setLanguage(next);
  }

  async function submit() {
    if (sender.unanswered) return setErrors({ conversation_id: chooseConversation() });
    const parsed = invoicePackage.send.safeParse({
      ...people.addresses(),
      subject: subject.trim() || (sender.conversation?.reply_subject ?? ""),
      ...(sender.mailboxId ? { from_connection_id: sender.mailboxId } : {}),
      ...(sender.conversation ? { conversation_id: sender.conversation.conversation_id } : {}),
      // Left as it opened, the server writes it: it knows by then how the document travels.
      message: message === defaults.message[language] ? null : message.trim() || null,
      language,
    });
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const i of parsed.error.issues) found[String(i.path[0] ?? "form")] ||= serverWords(i.message);
      return setErrors(found);
    }
    setErrors({});
    setBusy(true);
    try {
      onSent(await sendInvoicePackage(invoiceId, parsed.data));
    } catch (e) {
      setErrors({ form: packageRefusal(e) });
      onFailed();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      size="lg"
      title={title}
      description={tr("The invoice, the list of its charges and every ticked bill leave in one PDF.")}
      onClose={onClose}
      // The answer says whether the client has it: the window waits for it.
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            {busy ? tr("Sending…") : tr("Send to Client")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {testSendsNoEmail() && (
          <Callout tone="info" title={testNoEmailTitle()}>
            {tr("The document moves on as if the email had left, so you can try the next steps.")}
          </Callout>
        )}
        <Callout tone="info">
          {tn(defaults.documents, "The invoice and {{n}} bill, in one PDF.", "The invoice and {{n}} bills, in one PDF.")}{" "}
          {defaults.on_portal ? tr("The client also finds them on their portal.") : tr("Your client portal is off, so they get the email only.")}
        </Callout>
        <SenderFields sender={sender} path={packageConversations(invoiceId)} error={errors.conversation_id} disabled={busy} />
        <ContactPicks
          contacts={defaults.contacts}
          chosen={defaults.contacts.find((c) => sameAddress(c.email, people.to))}
          onPick={(c) => {
            people.set({ to: c.email });
            if (defaults.languages.includes(c.language)) speak(c.language);
          }}
        />
        <Recipients sender={sender} people={people} extra={defaults.contacts} subject={subject} onSubject={setSubject} errors={errors} />
        <Field label={tr("Message")} about={tr("What the client reads first. The details of the document, and what we ask of them, are added under it. If you empty it, this standard text is sent.")} error={errors.message}>
          <Textarea rows={6} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        {defaults.languages.length > 1 && (
          <Segmented
            label={tr("Language of the email and the PDF")}
            value={language}
            options={defaults.languages.map((l) => ({ value: l, label: l }))}
            onChange={speak}
          />
        )}
        {errors.form && <ErrorState message={errors.form} />}
        <Sending on={busy} />
      </div>
    </Dialog>
  );
}

/** What became of it: who has it, or why nobody does. */
function SentDialog({ mail, onClose }: { mail: PackageMail; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={mail.delivered ? tr("Invoice Sent") : tr("No Email Was Sent")} footer={<Button onClick={onClose}>{tr("Done")}</Button>}>
      <div className="space-y-3">
        {mail.delivered ? (
          <Callout tone="ok" title={tv("Sent to {{to}}.", { to: mail.to })}>
            {mail.link
              ? tr("The PDF is too heavy for an email, so it carries a private link to it.")
              : tn(mail.pages, "The PDF is attached: {{n}} page.", "The PDF is attached: {{n}} pages.")}
            {mail.conversation ? ` ${tv("It is in the conversation {{subject}}.", { subject: mail.conversation.subject })}` : null}
          </Callout>
        ) : (
          <Callout tone="warn" title={tr("The email was not delivered.")}>
            {serverWords(mail.reason) || tr("TEST does not send emails or client links.")}
          </Callout>
        )}
        {mail.on_portal && <Callout tone="ok">{tr("The same documents are on the client's portal.")}</Callout>}
        {mail.portal_failed && (
          <Callout tone="warn" title={tr("They are not on the portal yet.")}>
            {tr("The email left, but sharing them on the portal failed. Send again to try once more.")}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
