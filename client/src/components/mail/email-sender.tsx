/**
 * The fields of `use-email-sender.ts`: From, "Attach to an Existing
 * Conversation" and its search, then To, Cc, Bcc and the subject. The same in
 * every window that writes to somebody outside.
 */
import * as React from "react";
import { ConversationPicker } from "@/components/conversation-picker";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { RecipientField, type ExtraRecipient } from "@/features/comms/inbox/composer/recipient-field";
import { tr } from "@/lib/i18n";
import type { RecipientsOf, Sender } from "./use-email-sender";

export function SenderFields({
  sender,
  path,
  error,
  disabled,
  attachable = true,
}: {
  sender: Sender;
  /** Where this window's conversations are read. */
  path: string;
  error?: string;
  disabled?: boolean;
  /** False where the email has its conversation already: a reply kept in Drafts. */
  attachable?: boolean;
}) {
  const { choices, mailbox, attach, conversation, note } = sender;
  const options = [
    ...(choices.company || !choices.selected ? [{ id: "", address: choices.company || tr("The company's outgoing address") }] : []),
    ...choices.mailboxes.map((m) => ({ id: m.id, address: m.address })),
  ];
  const only = options.length === 1 ? options[0].address : null;
  const joins = choices.mailboxes.length > 0;
  if (!joins && !choices.company) return null;
  return (
    <>
      <Field label={tr("From")}>
        {only ? (
          <Input readOnly value={only} className="bg-muted" />
        ) : (
          <Select value={mailbox} disabled={disabled} onChange={(e) => sender.from(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.address}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {joins && attachable ? <Checkbox checked={attach} disabled={disabled} onCheckedChange={sender.tick} label={tr("Attach to an Existing Conversation")} /> : null}
      {note ? (
        <p role="status" className="text-xs text-muted-foreground">
          {note}
        </p>
      ) : null}
      {attach ? (
        <Field
          label={tr("Conversation")}
          required
          about={tr("The email leaves as a reply in it, to the same people and under the same subject. You only write the message.")}
          error={sender.unanswered ? error : undefined}
        >
          <ConversationPicker
            // Another mailbox is another list: what was found in the last one goes.
            key={mailbox}
            path={`${path}${path.includes("?") ? "&" : "?"}mailbox=${encodeURIComponent(mailbox)}`}
            value={conversation}
            onChange={sender.choose}
          />
        </Field>
      ) : null}
    </>
  );
}

export function Recipients({
  sender,
  people,
  extra,
  subject,
  onSubject,
  errors,
  many = false,
  to = true,
  copiesAbout,
}: {
  sender: Sender;
  people: RecipientsOf;
  /** To takes several people, as a request for documents does. */
  many?: boolean;
  /** False where the window says itself whom it writes to; "optional" where it may write to nobody. */
  to?: boolean | "optional";
  /** What people in copy get, where it is not the whole email. */
  copiesAbout?: string;
  /** The record's own people, offered in Cc. */
  extra?: ExtraRecipient[];
  /** The subject of a new email; a conversation has its own. */
  subject: string;
  onSubject: (next: string) => void;
  errors: Record<string, string>;
}) {
  const id = React.useId();
  const search = sender.choices.mailboxes.length > 0;
  const joined = sender.conversation;
  return (
    <>
      {!to ? null : many ? (
        <Field className="min-w-0" label={tr("To")} htmlFor={`${id}-to`} required={to === true} error={errors.to}>
          <RecipientField id={`${id}-to`} value={people.to} onChange={(to) => people.set({ to })} extra={extra} search={search} />
        </Field>
      ) : (
        <Field label={tr("To")} required={to === true} error={errors.to}>
          <Input type="email" value={people.to} onChange={(e) => people.set({ to: e.target.value })} autoComplete="off" />
        </Field>
      )}
      {/* min-w-0: in a grid, a long address would widen the whole window on a phone. */}
      <Field className="min-w-0" label={tr("Cc")} htmlFor={`${id}-cc`} about={copiesAbout} error={errors.cc}>
        <RecipientField id={`${id}-cc`} value={people.cc} onChange={(cc) => people.set({ cc })} extra={extra} search={search} />
      </Field>
      {sender.attach ? null : (
        <Field className="min-w-0" label={tr("Bcc")} htmlFor={`${id}-bcc`} about={tr("Hidden from everyone else on the email.")} error={errors.bcc}>
          <RecipientField id={`${id}-bcc`} value={people.bcc} onChange={(bcc) => people.set({ bcc })} extra={extra} search={search} />
        </Field>
      )}
      {joined ? <LockedSubject subject={joined.reply_subject} /> : (
        <Field label={tr("Subject")} required error={errors.subject}>
          <Input value={subject} onChange={(e) => onSubject(e.target.value)} />
        </Field>
      )}
    </>
  );
}

/** The conversation's subject, to read and not to change. */
export const LockedSubject = ({ subject }: { subject: string }) => (
  <Field label={tr("Subject")} about={tr("It is the conversation's own. Another subject would start a new conversation.")}>
    <Input readOnly value={subject} className="bg-muted" />
  </Field>
);

/** Shown while it leaves: the PDF is printed first, so it can take a few seconds. */
export const Sending = ({ on }: { on: boolean }) => (
  <p role="status" className="text-sm text-muted-foreground empty:hidden">
    {on ? tr("Sending the email. This can take a few seconds.") : null}
  </p>
);
