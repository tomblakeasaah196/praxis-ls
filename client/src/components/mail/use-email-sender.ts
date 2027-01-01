/**
 * The top of every window that writes an email to somebody outside (owner and
 * CEO, 26/12/2026: "So we're going to do that everywhere"; MAIL-1).
 *
 *   From              the mailbox it leaves from
 *   the checkbox      "Attach to an Existing Conversation"
 *   the conversation  looked for in that mailbox, when the box is ticked
 *
 * and, for a window with its own fields, `useRecipients`:
 * To, Cc, Bcc and the subject. A conversation fills To and Cc and lends its
 * subject, which is then locked: another subject would start a new
 * conversation (16/12/2026). Taking it off gives back what was there.
 *
 * Who may be chosen in From comes from the server (mail/send-from.js). Somebody
 * with no mailbox reads the company's address and is asked nothing.
 * What is drawn is in email-sender.tsx.
 */
import * as React from "react";
import type { MailConversation } from "@/components/conversation-picker";
import { parseAddresses } from "@/features/comms/inbox/composer/addresses";
import { tr, tv } from "@/lib/i18n";

export type FromChoices = {
  /** The mailboxes this person may send from. */
  mailboxes: { id: string; address: string; is_default?: boolean }[];
  /** The company's own outgoing address, when it is not one of them. */
  company: string | null;
  /** The mailbox to open on; null for the company's address. */
  selected: string | null;
};

export const NO_CHOICE: FromChoices = { mailboxes: [], company: null, selected: null };

const lower = (a: string) => a.trim().toLowerCase();

/* ── From, and the conversation ───────────────────────────────────────────── */

export function useSender({
  choices,
  suggested = null,
  onConversation,
}: {
  choices: FromChoices;
  /** The conversation it most likely belongs in: already chosen when the window opens. */
  suggested?: MailConversation | null;
  /** A conversation was chosen, or taken off (null). */
  onConversation?: (next: MailConversation | null) => void;
}) {
  const has = (id?: string | null) => Boolean(id && choices.mailboxes.some((m) => m.id === id));
  const [start] = React.useState(() => (suggested && has(suggested.connection_id) ? suggested : null));
  const [mailbox, setMailbox] = React.useState<string>(start?.connection_id ?? choices.selected ?? "");
  const [attach, setAttach] = React.useState(Boolean(start));
  const [conversation, setConversation] = React.useState<MailConversation | null>(start);
  const [note, setNote] = React.useState<string | null>(null);
  const addressOf = (id: string) => choices.mailboxes.find((m) => m.id === id)?.address ?? choices.company ?? "";
  /** Ticked on the company's address, which keeps no conversations: From moved by itself, and moves back. */
  const moved = React.useRef(false);

  const take = (next: MailConversation | null) => {
    if (next === conversation) return;
    setConversation(next);
    onConversation?.(next);
  };

  return {
    choices,
    mailbox,
    /** What the server is told: the mailbox, or null for the company's address. */
    mailboxId: mailbox || null,
    attach,
    conversation,
    note,
    /** Ticked, and none chosen yet: it cannot be sent like this. */
    unanswered: attach && !conversation,
    choose(next: MailConversation | null) {
      setNote(null);
      take(next);
    },
    from(id: string) {
      moved.current = false;
      setMailbox(id);
      if (!attach) return;
      if (conversation) {
        const was = conversation.mailbox || addressOf(mailbox);
        setNote(
          id
            ? tv("The conversation you chose is in {{mailbox}}, so it was taken off. Choose one in this mailbox.", { mailbox: was })
            : tv("The conversation you chose is in {{mailbox}}, so this is a new email now.", { mailbox: was }),
        );
      }
      take(null);
      if (!id) setAttach(false);
    },
    tick(on: boolean) {
      setAttach(on);
      setNote(null);
      if (on && !mailbox) {
        const own = choices.mailboxes.find((m) => m.is_default) ?? choices.mailboxes[0];
        if (own) {
          moved.current = true;
          setMailbox(own.id);
          setNote(tv("Conversations are kept in your mailboxes, so this now leaves from {{mailbox}}.", { mailbox: own.address }));
        }
      }
      if (!on) {
        take(null);
        if (moved.current) setMailbox("");
        moved.current = false;
      }
    },
  };
}

export type Sender = ReturnType<typeof useSender>;

/** The words under the search when the box is ticked and nothing was chosen. */
export const chooseConversation = () => tr("Choose a conversation, or untick the box to send a new email.");

/* ── To, Cc, Bcc and the subject ──────────────────────────────────────────── */

type Addresses = { to: string; cc: string; bcc: string };

/**
 * Whom an answer in this conversation goes to; `prefer` are people we hold on file, the first of them there is written to.
 * `only`: the window says itself whom it writes to, and the rest of the conversation is in copy.
 */
export function answered(conversation: MailConversation, was: Addresses, prefer: string[] = [], only?: string | string[]): Addresses {
  const on = [...(conversation.to ?? []), ...(conversation.cc ?? [])];
  const there = new Set([...on, ...conversation.participants].map(lower));
  const own = only === undefined ? null : [only].flat();
  const to = own ? own[0] ?? "" : [was.to, ...prefer].find((a) => a && there.has(lower(a))) ?? conversation.to?.[0] ?? was.to;
  const written = new Set((own ?? [to]).map(lower));
  return { to, cc: on.filter((a) => !written.has(lower(a))).join(", "), bcc: "" };
}

/**
 * The addresses of a window that writes to ONE person and copies others: the
 * papers that go to a client. `onConversation` goes to `useSender`.
 */
export function useRecipients({
  to,
  cc,
  prefer = [],
  only,
  conversation = null,
}: {
  to: string;
  cc: string[];
  prefer?: string[];
  /** Whom this window writes to, where it says so itself: a conversation never changes who that is. */
  only?: string | string[];
  conversation?: MailConversation | null;
}) {
  const [plain] = React.useState<Addresses>({ to, cc: cc.join(", "), bcc: "" });
  const [now, setNow] = React.useState<Addresses>(() => (conversation ? answered(conversation, plain, prefer, only) : plain));
  /** What was written before a conversation filled it in. */
  const before = React.useRef<Addresses | null>(conversation ? plain : null);
  const set = React.useCallback(
    (patch: Partial<Addresses> | ((n: Addresses) => Partial<Addresses>)) => setNow((n) => ({ ...n, ...(typeof patch === "function" ? patch(n) : patch) })),
    [],
  );
  return {
    ...now,
    set,
    onConversation: (next: MailConversation | null) => {
      const own = before.current ?? now;
      before.current = next ? own : null;
      setNow(next ? answered(next, own, prefer, only) : own);
    },
    /** As the server takes them. */
    addresses: () => ({
      to: now.to.trim(),
      cc: parseAddresses(now.cc),
      ...(parseAddresses(now.bcc).length ? { bcc: parseAddresses(now.bcc) } : {}),
    }),
  };
}

export type RecipientsOf = ReturnType<typeof useRecipients>;
