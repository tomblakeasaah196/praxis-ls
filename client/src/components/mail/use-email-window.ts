/**
 * What a record's email window holds (MAI-40): From, "Attach to an Existing
 * Conversation", the people in copy and the subject, over `use-email-sender.ts`.
 * For the windows whose own fields are something else (which documents, which
 * address to sign): they show `<EmailWindowFields>` (email-window.tsx) and send
 * `choice()` beside what they already sent.
 *
 * What it opens on comes from the server (mail/email-window.js, `opening`).
 */
import * as React from "react";
import { emailWindow, type EmailChoice } from "@shared";
import type { MailConversation } from "@/components/conversation-picker";
import { tr } from "@/lib/i18n";
import { fieldErrors, type FieldErrors } from "@/lib/zod-errors";
import { chooseConversation, NO_CHOICE, useRecipients, useSender, type FromChoices } from "./use-email-sender";

/** The server's part of a window's defaults. */
export type EmailOpening = {
  /**
   * What the paper lets this sender choose (mail/email-window.js, `offersFor`).
   * ALONE: it states somebody's pay, so only what nobody else reads. NONE: and
   * their own role hides pay, so it goes to the person and there is no choice.
   */
  offers?: "ALL" | "ALONE" | "NONE";
  from: FromChoices;
  /** Null for a sender with no mailbox here. */
  conversation: { suggested: MailConversation | null } | null;
  subject: string;
};

export function useEmailWindow({ opening, to, only }: { opening: EmailOpening; to: string; /** Whom this window writes to, where it says so itself. */ only?: string | string[] }) {
  const choices = opening.from ?? NO_CHOICE;
  const suggested = opening.conversation?.suggested ?? null;
  const start = choices.mailboxes.some((m) => m.id === suggested?.connection_id) ? suggested : null;
  const people = useRecipients({ to, cc: [], prefer: to ? [to] : [], only, conversation: start });
  const sender = useSender({ choices, suggested: start, onConversation: people.onConversation });
  const [subject, setSubject] = React.useState(opening.subject);
  const [errors, setErrors] = React.useState<FieldErrors>({});

  return {
    offers: opening.offers ?? "ALL",
    people,
    sender,
    subject,
    setSubject,
    errors,
    /** The server's refusals go under the same fields. */
    setErrors,
    /** What was chosen, as the server takes it, or null with what is missing said under its field. */
    choice(): EmailChoice | null {
      if (sender.unanswered) {
        setErrors({ conversation_id: chooseConversation() });
        return null;
      }
      if (!sender.conversation && !subject.trim()) {
        setErrors({ subject: tr("Write a subject.") });
        return null;
      }
      const { cc, bcc } = people.addresses();
      const parsed = emailWindow.choice.safeParse({
        ...(sender.mailboxId ? { from_connection_id: sender.mailboxId } : {}),
        ...(sender.conversation ? { conversation_id: sender.conversation.conversation_id } : {}),
        ...(cc.length ? { cc } : {}),
        ...(bcc ? { bcc } : {}),
        // The server's own, in the reader's language, unless somebody wrote theirs.
        ...(sender.conversation || subject.trim() === opening.subject ? {} : { subject }),
      });
      setErrors(parsed.success ? {} : fieldErrors(parsed.error));
      return parsed.success ? parsed.data : null;
    },
  };
}

export type EmailWindowOf = ReturnType<typeof useEmailWindow>;
