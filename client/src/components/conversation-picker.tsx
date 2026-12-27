/**
 * The conversation an email joins, instead of starting a new one (TRO-07).
 *
 * Closed, it says which one, or that the email starts its own. Open, it lists
 * the latest conversations with this client, and typing searches the mailboxes
 * this person can send from. For any paper with its own Send: `path` answers
 * both, `/transit-orders/:id/conversations` for one (mail/record-conversations.js).
 */
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { dateFmt } from "@/lib/format";
import { tr } from "@/lib/i18n";

export type MailConversation = {
  conversation_id: string;
  subject: string | null;
  /** The mailbox it is in, which the reply leaves from. */
  mailbox: string;
  /** Who wrote last, or who we wrote to. */
  with: string | null;
  participants: string[];
  preview: string | null;
  last_message_at: string;
};

const subjectOf = (row: Row) => String((row as unknown as MailConversation).subject || tr("(no subject)"));
const keyOf = (row: Row) => String((row as unknown as MailConversation).conversation_id);

function ConversationRow({ of }: { of: MailConversation }) {
  return (
    <>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{of.subject || tr("(no subject)")}</span>
        <span className="micro shrink-0 text-muted-foreground">{dateFmt(of.last_message_at)}</span>
      </span>
      <span className="micro block truncate text-muted-foreground">{[of.with, of.preview].filter(Boolean).join(" · ")}</span>
      <span className="micro block truncate text-muted-foreground">{of.mailbox}</span>
    </>
  );
}

export function ConversationPicker({
  path,
  value,
  onChange,
  ...field
}: {
  path: string;
  value: MailConversation | null;
  onChange: (next: MailConversation | null) => void;
  /** Given by the surrounding `<Field>`. */
  id?: string;
  "aria-describedby"?: string;
}) {
  return (
    <SearchSelect
      {...field}
      path={path}
      label={tr("Conversation")}
      placeholder={tr("New Conversation")}
      value={value ? value.subject || tr("(no subject)") : null}
      getKey={keyOf}
      getLabel={subjectOf}
      renderRow={(row) => <ConversationRow of={row as unknown as MailConversation} />}
      // Found by what was written in it, not only by its subject.
      narrow={false}
      noMatch={tr("No conversation found.")}
      onSelect={(row) => onChange(row as unknown as MailConversation)}
      onClear={() => onChange(null)}
    />
  );
}
