/**
 * The composer.
 *
 * ── AUTOSAVE IS DEBOUNCED AND SENDS ONLY WHAT CHANGED ───────────────────────
 *
 * Every 1.5s of quiet, not every keystroke — and the payload carries the fields
 * that actually moved. The server reads an absent field as "not provided" and a
 * null as "clear it", so sending the whole draft on every save would be both
 * wasteful and, before that distinction existed, destructive.
 *
 * ── SENDING IS OPTIMISTIC ABOUT NOTHING ─────────────────────────────────────
 *
 * The composer closes when the server has accepted the message into the queue,
 * and the undo toast then owns the outcome. It does not close on click: a send
 * that is refused — no recipient, over the rate limit, a mailbox someone lost
 * access to — has to leave the person looking at their text, not at an empty
 * screen wondering where it went.
 *
 * ── OFFLINE ─────────────────────────────────────────────────────────────────
 *
 * A send that cannot reach the server is written to IndexedDB with the same
 * idempotency key it was minted with, and replayed on reconnect. The key is
 * minted ONCE per message, so a replay, a retry and a second tab all collapse
 * into one queued row server-side.
 *
 * ── EXTENSION SLOTS ─────────────────────────────────────────────────────────
 *
 * PR-2 through PR-5 add UI by passing a node into a named slot, never by editing
 * this file. Editing another PR's JSX is what makes parallel work fail.
 */
import * as React from "react";
import { dateDmy, dateTimeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { SplitButton } from "@/components/ui/split-button";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { ClockIcon, MicIcon, SendIcon, SparklesIcon, XIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { useResource } from "@/lib/use-resource";
import { screenLang, tn, tr, trc, trx, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { useCan } from "@/lib/route-access";
import { reportActionError } from "@/lib/action-error";
import * as api from "@/lib/mail-api";
import { stays } from "../begun-outside";
import { useComposerEditor, type JSONContent } from "./use-editor";
import { textToParagraphs } from "./text-to-doc";
import { EditorSurface } from "./editor";
import { ComposerToolbar } from "./toolbar";
import { SlashMenu } from "./slash-menu";
import {
  AttachmentTray,
  AttachButton,
  MAIL_ATTACHMENT_ACCEPT,
} from "./attachment-tray";
import { UploadProgress } from "@/components/ui/upload-progress";
import { pasteFileFromEvent } from "@/components/ui/upload-paste";
import { RecipientField, type ExtraRecipient } from "./recipient-field";
import { isAddress, parseAddresses } from "./addresses";
import { useFromMailbox } from "./use-from-mailbox";
import { UndoSendToast, type UndoState } from "./undo-toast";
import { useSendOutcome } from "./use-send-outcome";
import { AssistToolbar } from "../work/assist";
import { useMailAi } from "../use-mail-ai";
import { GuardrailBar } from "../work/guardrails";
import { useGuardrails } from "../work/use-guardrails";
import { useThreadLock } from "../work/use-thread-lock";
import { useKeepDrawerOpen } from "../../drawer/comms-surface";
import { useRecipientHealth } from "../work/use-recipient-health";
import { SchedulePicker } from "../work/schedule";
import { schedulePayload, type ScheduleChoice } from "../work/schedule-payload";
import { newIdempotencyKey, rememberSend, forgetSend } from "./offline-queue";
import { answered, chooseConversation } from "@/components/mail/use-email-sender";
import type { MailConversation } from "@/components/conversation-picker";
import { useConfirm } from "@/components/ui/use-confirm";

/** PR-2..PR-5 register into these rather than editing the markup. */
export type ComposerSlots = {
  "composer.toolbar.right"?: React.ReactNode;
  "composer.footer.left"?: React.ReactNode;
  "composer.footer.right"?: React.ReactNode;
  "composer.presend"?: React.ReactNode;
};

export type ComposerProps = {
  connectionId: string;
  mailboxes?: api.Mailbox[];
  /**
   * The kind of the mailbox this opens on, for a caller that does not pass the
   * `mailboxes` list (a reply knows its thread's mailbox, not the whole set). A
   * SHARED mailbox draws the per-message Sign As choice.
   */
  mailboxKind?: api.MailboxKind | null;
  threadId?: string | null;
  replyToMessageId?: string | null;
  kind?: api.Draft["kind"];
  /**
   * "Attach to an Existing Conversation", as the window around it stands
   * (MAIL-1): ticked or not, and the conversation chosen. One chosen fills To
   * and Cc and lends its subject, which is then locked; taken off, what was
   * there comes back.
   */
  attach?: { on: boolean; conversation: MailConversation | null; /** Sent with none chosen: the window says it under its own field. */ onMissing?: () => void };
  /**
   * A saved draft to reopen, rather than a set of initial values.
   *
   * The composer autosaves every 1.5 seconds and, until the Drafts screen
   * existed, could never open on what it had saved. Passing the ROW rather than
   * an id matters: the composer adopts its `email_draft_id`, so the first
   * autosave after reopening updates that row instead of forking a second draft
   * of the same message — which is how a Drafts list fills up with three copies
   * of one unfinished email.
   *
   * Its fields win over the `initial*` props below, which are for a composer
   * opened from a record.
   */
  draft?: api.Draft | null;
  /** What came with a draft begun outside Praxis (MAI-33): the pictures in its text, and files left behind. */
  begunOutside?: api.ContinuedDraft | null;
  /** The newest save was taken from the mailbox in its place. The caller opens on it. */
  onReopened?: (from: api.ContinuedDraft) => void;
  initialTo?: string[];
  initialCc?: string[];
  /** Said beside Cc: what people in copy can do with this email that the writer may not expect (MAI-43). */
  copiesHint?: string;
  initialBcc?: string[];
  initialSubject?: string | null;
  /**
   * The number of the record this is written from, "ACME-SQ-2026-0012: "
   * (LED-05, 22/12/2026). The subject opens on it and whatever is typed, or
   * written by the assistant, follows it, so the answer can be found, and filed,
   * by its number. Alone it is not a subject yet.
   */
  subjectPrefix?: string;
  /** Open the AI panel and draft a reply in this tone (the 48-hour reminder). */
  draftAs?: api.AssistTone | null;
  /** Plain text to open the body on — a covering note the operator then edits. */
  initialBodyText?: string | null;
  /**
   * Formatted HTML to open the body on: a recruitment template filled in for
   * one candidate (14760), with its list of interview details and its upload
   * link. Wins over `initialBodyText` when both are passed. It goes through
   * the editor's own schema, so anything the serializer cannot send is
   * dropped here rather than silently at the server.
   */
  initialBodyHtml?: string | null;
  /**
   * Files already in the vault to hang off this draft the moment it exists.
   *
   * The document case: the PDF is rendered and vaulted BEFORE the composer
   * opens, so the operator never sees a compose window whose attachment is
   * still being produced — writing the note, pressing send, and only then
   * learning the document was missing is not a recoverable order of events.
   */
  initialVaultAttachments?: { vault_id: string; filename?: string | null }[];
  /**
   * Addresses this record supplies, offered in To/Cc beside the search.
   *
   * Gated searches can legitimately return nothing for someone who may raise a
   * document but not browse the party register; the counterparty the document
   * is addressed to still has to be reachable. See recipient-field.tsx.
   */
  recipientExtras?: ExtraRecipient[];
  /** The message being replied to, already rendered. Appended below the reply. */
  quotedHtml?: string | null;
  quotedText?: string | null;
  entityRef?: string | null;
  /** The message left (or is in its undo window). Never called for a draft thrown away. */
  onSent?: () => void;
  /**
   * The draft was discarded: nothing was sent. Its own signal, because callers
   * act on `onSent` (an interview was marked "Invite Sent" and a toast read
   * "Email sent." for an email that had just been thrown away).
   */
  onDiscarded?: () => void;
  onClose?: () => void;
  slots?: ComposerSlots;
};

/**
 * The addresses in a recipient row.
 *
 * `parseAddresses` and not `split(/[,;]/)`: the row can carry a display-name
 * form (`Jean Dupont <jean@acme.cm>` — what a mail client puts on the
 * clipboard) whose own comma is not a separator, and the server's `send`
 * schema parses it the same way. Two definitions of "two recipients" is how a
 * pasted address became `VALIDATION_ERROR: cc`.
 */
const splitAddresses = parseAddresses;

const NOT_ATTACHED = { on: false, conversation: null };

export function Composer({
  connectionId,
  mailboxes = [],
  mailboxKind = null,
  threadId: ownThread = null,
  replyToMessageId = null,
  kind = "NEW",
  attach: attached = NOT_ATTACHED,
  draft = null,
  begunOutside = null,
  onReopened,
  initialTo = [],
  initialCc = [],
  copiesHint,
  initialBcc = [],
  initialSubject = null,
  subjectPrefix = "",
  draftAs = null,
  initialBodyText = null,
  initialBodyHtml: givenBodyHtml = null,
  initialVaultAttachments = [],
  recipientExtras = [],
  quotedHtml = null,
  quotedText = null,
  entityRef = null,
  onSent,
  onDiscarded,
  onClose,
  slots = {},
}: ComposerProps) {
  // Sending, now or later, is POST /mail/send: `create` on MOD-72. Every way
  // in (Compose, Reply) asks already; this asks again where Send is drawn.
  const can = useCan("MOD-72");
  const joined = attached.conversation;
  const threadId = joined?.conversation_id ?? ownThread;
  /* Seeded from the caller's decision and then owned here — but re-seeded when
   * the CALLER decides differently, which is the whole of `use-from-mailbox`.
   * A reopened draft is no exception: `new-message.tsx` starts it on its own
   * mailbox, so one written from billing@ reopens there, and the From list
   * beside it can then change it. Reading the draft's mailbox here as well
   * would hold the draft on it whatever that list said. */
  const [from, setFrom] = useFromMailbox(connectionId);
  const [to, setTo] = React.useState((draft?.to_address || initialTo).join(", "));
  const [cc, setCc] = React.useState((draft?.cc_address || initialCc).join(", "));
  const [showCc, setShowCc] = React.useState((draft?.cc_address || initialCc).length > 0);
  /* Bcc. The column, the draft field, the send payload and the serializer have
   * carried it since PR-1B; the only thing missing was a box to type it into,
   * so the one address a forwarder most often needs to hide — the colleague
   * copied on a rate quotation, the accountant on a payment chase — could only
   * be added by putting them in Cc, where the counterparty sees them. */
  const [bcc, setBcc] = React.useState<string>((draft?.bcc_address || initialBcc).join(", "));
  const [showBcc, setShowBcc] = React.useState((draft?.bcc_address || initialBcc).length > 0);
  /* The draft in the mailbox this one goes on from. It was never edited here
   * until it has a document of its own, so it opens on the text it came with. */
  const continues = draft?.continues || null;
  const initialBodyHtml = continues && !draft?.body_json ? draft?.body_html || null : givenBodyHtml;
  const [newerThere, setNewerThere] = React.useState(continues?.changed === true);
  // Nobody is hidden from a conversation: its people are in To and Cc. Somebody
  // put in Bcc in Outlook stays there, in sight, rather than left out unsaid.
  const bccInConversation = Boolean(continues && draft?.bcc_address?.length);
  const hidden = showBcc && (!attached.on || bccInConversation);
  const [subject, setSubject] = React.useState(draft?.subject || initialSubject || subjectPrefix);
  // The number alone is not yet a subject: the assistant may still write one
  // after it, and the check for a missing subject still speaks up.
  const prefixOnly = subjectPrefix !== "" && subject.trim() === subjectPrefix.trim();
  // The lead (or client, or file) this message is about. A draft reopened from
  // the Drafts folder has lost the screen it was started on, so it carries it.
  const writtenFrom = entityRef || draft?.entity_ref || null;
  // Adopted, not minted. See the `draft` prop.
  const [draftId, setDraftId] = React.useState<string | null>(draft?.email_draft_id || null);
  const [tray, setTray] = React.useState<api.AttachmentTray | null>(null);
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [error, setError] = React.useState<string | null>(null);
  const [savedAt, setSavedAt] = React.useState<string | null>(null);

  const [queued, setQueued] = React.useState<api.QueuedSend | null>(null);
  const [undoState, setUndoState] = React.useState<UndoState>("held");
  const [undoError, setUndoError] = React.useState<string | null>(null);

  /* ── PR-4 §8.8 and PR-5 §9.3 ──────────────────────────────────────────────
   *
   * `override` is the reason typed into the guardrail bar when the send is
   * blocked. It is sent as `guardrail_override_reason` and the SERVER decides
   * whether it releases the block — this component cannot let anything through
   * on its own, which is the correct amount of authority for a client.
   *
   * `schedule` and undo-send are the same mechanism with different delays, so
   * exactly one of them decides the release time. A scheduled message comes
   * back with `undo_seconds: 0` and must not draw a countdown toast. */
  const [override, setOverride] = React.useState("");
  const [schedule, setSchedule] = React.useState<ScheduleChoice>({ kind: "NOW" });
  const [scheduling, setScheduling] = React.useState(false);

  /* How a message from a SHARED mailbox is signed. The team and the person who
   * wrote it, unless they choose the team alone for this one message (the
   * tenant's CEO, 22/12/2026: a client must know who answered them). Not
   * remembered: each new message starts here again. */
  const [signAs, setSignAs] = React.useState<api.SignAs>("TEAM_AND_ME");
  const fromBox = mailboxes.find((m) => m.email_connection_id === from);
  /* Answering from another mailbox than the one that received the email (MAI-14).
   * The conversation keeps a copy, so its other readers know it was answered:
   * said here, before sending, because they are not always the same people. */
  const answeredIn = threadId && kind !== "NEW" && from !== connectionId
    ? mailboxes.find((m) => m.email_connection_id === connectionId)?.email_address || null
    : null;
  const fromShared = (fromBox ? fromBox.kind : mailboxKind) === "SHARED";

  /* Drag-and-drop onto the body (§5.6, "attachment-bar.tsx drag-drop"). The
   * Attach button worked; dropping a file did nothing at all — and dropping a
   * file on a compose window is what most people try first, so "nothing at all"
   * reads as the composer being broken rather than as a feature that is
   * missing. `dragging` only draws the ring; the drop handler does the work. */
  const [dragging, setDragging] = React.useState(false);
  // The AI tools are shut until asked for; see the one button on the toolbar.
  // With Mail AI off for the tenant they are not drawn at all (audit M4).
  const mailAi = useMailAi();
  const [aiOpen, setAiOpen] = React.useState(Boolean(draftAs));
  const [voiceOpen, setVoiceOpen] = React.useState(false);
  /* The last subject the assistant wrote into the field. While the field still
   * holds exactly this, it is the assistant's to replace on the next draft;
   * the first keystroke makes it the operator's. */
  const [aiSubject, setAiSubject] = React.useState<string | null>(null);
  const subjectByAi = aiSubject !== null && subject.trim() !== "" && subject === aiSubject;
  const [pasteMessage, setPasteMessage] = React.useState<string | null>(null);

  const [slash, setSlash] = React.useState<{ open: boolean; query: string }>({ open: false, query: "" });
  const commands = useResource(() => api.listCommands(screenLang()), []);

  const docRef = React.useRef<JSONContent | null>(null);
  const dirtyRef = React.useRef<Record<string, unknown>>({});
  const draftIdRef = React.useRef<string | null>(null);
  draftIdRef.current = draftId;

  /* What the caller filled in, for the FIRST save. Autosave sends what changed,
   * and a recipient nobody touched never changed: a reply or a lead's email,
   * closed and reopened from Drafts, was addressed to nobody (24/12/2026). */
  const [prefilled] = React.useState<Partial<api.Draft>>(() => {
    if (draft) return {};
    const line = initialSubject || subjectPrefix;
    return {
      ...(initialTo.length ? { to_address: initialTo } : {}),
      ...(initialCc.length ? { cc_address: initialCc } : {}),
      ...(initialBcc.length ? { bcc_address: initialBcc } : {}),
      ...(line ? { subject: line } : {}),
    };
  });

  const editor = useComposerEditor({
    // Read once, at mount — `useComposerEditor` builds the instance with an
    // empty dependency list so a keystroke never rebuilds it and loses the
    // caret. Reopening a different draft therefore needs a new component, which
    // is what the `key` on the composer's call sites provides.
    initial: (draft?.body_json as JSONContent | undefined) || undefined,
    placeholder: tr("Write your message: type / to insert from the system"),
    pictures: continues ? begunOutside?.pictures || {} : null,
    onChange: (doc) => {
      docRef.current = doc;
      dirtyRef.current.body_json = doc;
      touch();
    },
  });

  /* ── The body, for the assist toolbar and the guardrail check ─────────────
   *
   * Read and written THROUGH the editor rather than mirrored into state. Two
   * copies of a draft drift the moment anyone types into either one, and the
   * one that loses is always the one the user was looking at. */
  const getBodyText = React.useCallback(() => editor?.getText() || "", [editor]);
  const setBodyText = React.useCallback(
    (text: string) => {
      if (!editor) return;
      // A blank line is a paragraph and a single newline a line break, so the
      // document holds what the editor shows and the server sends (Q-06).
      // `true` tells the editor's own listeners, as typing does. Without it the
      // draft kept the text from before this one (MLB-02).
      editor.commands.setContent(textToParagraphs(text), true);
      editor.commands.focus("end");
    },
    [editor],
  );

  /* Advisory only. The authoritative run is inside the send path
   * (`mail/presend.js`), which is what makes §8.8's block a block rather than a
   * suggestion a client may decline to request. This exists so the operator
   * sees it BEFORE pressing send. */
  const guardrails = useGuardrails({
    enabled: true,
    html: editor?.getHTML() || "",
    subject: prefixOnly ? "" : subject,
    to: splitAddresses(to),
    attachments: (tray?.attachments || []).map((a) => ({ filename: a.filename || undefined })),
  });

  /* ── §9.2 · the soft lock, and §9.8 · the recipients ──────────────────────
   *
   * Both were built end to end and reached by nobody. The lock is taken for as
   * long as this component is mounted on a thread, which is what "opening the
   * composer takes a two-minute lock" means; the recipient check runs whenever
   * the To/Cc list settles. Neither can stop a send — one is advice about a
   * colleague, the other advice about an address, and the person at the
   * keyboard may have a reason for both. */
  const { heldByOther } = useThreadLock({ threadId, enabled: !!threadId });
  const recipients = useRecipientHealth({
    addresses: [...splitAddresses(to), ...splitAddresses(cc)],
  });

  /* ── Autosave ───────────────────────────────────────────────────────────── */

  /* An email being written keeps the Chat and Mail drawer open when the page is
   * clicked: a reply is written with a figure on that page in view, and shrunk
   * and enlarged again, the drawer would show the thread with the reply shut. */
  useKeepDrawerOpen(undoState !== "sent");

  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // One save at a time: a second one started before the first came back would
  // not know the draft's id yet, and would write the same email twice.
  const saving = React.useRef<Promise<void>>(Promise.resolve());
  // The message is on its way: nothing left here is a draft any more.
  const gone = React.useRef(false);
  const save = React.useCallback(async () => {
    const changed = dirtyRef.current;
    if (!Object.keys(changed).length) return;
    dirtyRef.current = {};
    try {
      const saved = await api.saveDraft({
        email_draft_id: draftIdRef.current || undefined,
        email_connection_id: from,
        email_thread_id: threadId,
        reply_to_message_id: replyToMessageId,
        kind,
        ...(writtenFrom ? { entity_ref: writtenFrom } : {}),
        ...(draftIdRef.current ? {} : prefilled),
        ...changed,
      });
      draftIdRef.current = saved.email_draft_id;
      setDraftId(saved.email_draft_id);
      setSavedAt(saved.updated_at || new Date().toISOString());
      setWarnings(saved.warnings || []);
    } catch (err) {
      // An autosave that fails must not interrupt typing. It is retried on the
      // next change, and Send does its own save first.
      Object.assign(dirtyRef.current, changed);
      reportActionError(err);
    }
  }, [from, threadId, replyToMessageId, kind, writtenFrom, prefilled]);
  const flush = React.useCallback(() => {
    saving.current = saving.current.then(save);
    return saving.current;
  }, [save]);

  const touch = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1500);
  }, [flush]);

  /* Leaving before the pause that saves: closed, or the drawer it is in shrunk.
   * The last words are written now, or Drafts would hold the email without them. */
  const flushRef = React.useRef(flush);
  flushRef.current = flush;
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (!gone.current) void flushRef.current();
  }, []);

  const setField = (key: string, value: unknown, set: (v: never) => void) => {
    set(value as never);
    dirtyRef.current[key] = value;
    touch();
  };

  /* A conversation was chosen, or taken off, in the window around this one.
   * A draft from the mailbox came with its own people and subject, so taking
   * its conversation off leaves them. */
  const before = React.useRef<{ to: string; cc: string; bcc: string; subject: string } | null>(joined && !continues ? { to: "", cc: "", bcc: "", subject: "" } : null);
  const joinedNow = React.useRef(joined);
  React.useEffect(() => {
    if (joinedNow.current === joined) return;
    joinedNow.current = joined;
    const own = before.current ?? { to, cc, bcc, subject };
    before.current = joined ? own : null;
    const next = joined ? { ...answered(joined, own, initialTo), subject: joined.reply_subject } : own;
    setTo(next.to);
    setCc(next.cc);
    setBcc(next.bcc);
    setSubject(next.subject);
    // People can be added to a conversation in Cc, so the row is there to use.
    if (joined || next.cc) setShowCc(true);
    setError(null);
    Object.assign(dirtyRef.current, {
      email_thread_id: joined?.conversation_id ?? null,
      to_address: splitAddresses(next.to), cc_address: splitAddresses(next.cc), bcc_address: splitAddresses(next.bcc),
      subject: next.subject,
    });
    touch();
  }, [joined, to, cc, bcc, subject, initialTo, touch]);

  /**
   * The autosaved draft agrees with what the send will actually use.
   *
   * `flush` reads `from` on its next save anyway, but only if something else
   * made the draft dirty — a mailbox changed and nothing typed after it would
   * otherwise leave the row pointing at the old one, and a draft that reopens
   * on a different sender than it was left on is the same wrong-sender bug one
   * step removed. Marking it here covers both the parent's decision and the
   * composer's own From row.
   */
  const savedFrom = React.useRef(from);
  React.useEffect(() => {
    if (savedFrom.current === from || !from) return;
    savedFrom.current = from;
    dirtyRef.current.email_connection_id = from;
    touch();
  }, [from, touch]);

  /* ── Attachments ────────────────────────────────────────────────────────── */

  const reloadTray = React.useCallback(async (id: string) => {
    try { setTray(await api.draftAttachments(id)); } catch (err) { reportActionError(err); }
  }, []);

  /**
   * The draft id, creating the row if this is the first thing to need one.
   *
   * An attachment hangs off a draft, so on a NEW message — where nothing has
   * been typed yet and autosave has not fired — the row has to be brought into
   * existence before the first file can be attached.
   */
  const ensureDraft = React.useCallback(async () => {
    let id = draftIdRef.current;
    if (!id) {
      await flush();
      id = draftIdRef.current;
    }
    if (!id) {
      const saved = await api.saveDraft({
        email_connection_id: from, email_thread_id: threadId, kind,
        ...(writtenFrom ? { entity_ref: writtenFrom } : {}),
        ...prefilled,
      });
      id = saved.email_draft_id;
      setDraftId(id);
    }
    return id;
  }, [flush, from, threadId, kind, writtenFrom, prefilled]);

  /* A reopened draft brings its files back. Without this the tray is empty and
   * the operator, seeing no attachment, adds the PDF a second time — and the
   * server still has the first, so the message goes out with two. */
  const reopened = React.useRef(false);
  React.useEffect(() => {
    if (reopened.current || !draft?.email_draft_id) return;
    reopened.current = true;
    void reloadTray(draft.email_draft_id);
  }, [draft?.email_draft_id, reloadTray]);

  /* ── Seeded attachments ───────────────────────────────────────────────────
   *
   * Runs once, on open. The PDF was rendered and vaulted by the endpoint that
   * produced this prefill, so all that is left is to point the draft at it.
   *
   * A failure here is LOUD, unlike an autosave failure: the whole reason this
   * composer opened is to send that document, and a silent miss means the
   * operator sends a covering note attached to nothing. */
  const seeded = React.useRef(false);
  React.useEffect(() => {
    if (seeded.current || !initialVaultAttachments.length) return;
    seeded.current = true;
    (async () => {
      setBusy(true);
      try {
        const id = await ensureDraft();
        if (!id) throw new Error(tr("The draft could not be created."));
        for (const a of initialVaultAttachments) {
           
          await api.attachFromVault({
            email_draft_id: id, vault_id: a.vault_id, filename: a.filename || undefined,
          });
        }
        await reloadTray(id);
      } catch (err) {
        setError((err as { message?: string })?.message || tr("The document could not be attached."));
      } finally {
        setBusy(false);
      }
    })();
  }, [initialVaultAttachments, ensureDraft, reloadTray]);

  /* The covering note, once. Written through the editor rather than mirrored
     into state, for the reason `setBodyText` documents. */
  const bodySeeded = React.useRef(false);
  React.useEffect(() => {
    // tiptap can throw away the first editor of a slow first mount and hand over
    // another. Writing into the discarded one is a silent no-op, so the first
    // prefilled email after a page load opened blank. The new editor runs this again.
    if (bodySeeded.current || !editor || editor.isDestroyed || (!initialBodyText && !initialBodyHtml)) return;
    bodySeeded.current = true;
    if (initialBodyHtml) {
      // `emitUpdate: true` so the editor's own onUpdate records the document
      // the autosave writes, exactly as typing would.
      editor.commands.setContent(initialBodyHtml, true);
      editor.commands.focus("start");
    } else if (initialBodyText) {
      setBodyText(initialBodyText);
    }
    dirtyRef.current.body_json = docRef.current;
    touch();
  }, [editor, initialBodyText, initialBodyHtml, setBodyText, touch]);

  /** Which attachment is going up, and how far. */
  const [attaching, setAttaching] = React.useState<{
    name: string;
    index: number;
    of: number;
  } | null>(null);
  const [attachPercent, setAttachPercent] = React.useState<number | null>(null);

  async function attach(files: File[]) {
    if (!files.length) return;
    setPasteMessage(null);
    setBusy(true);
    setError(null);
    try {
      const id = await ensureDraft();
      // One at a time, each with its own percentage: attaching four scans and
      // watching a single spinner tells you nothing about which one is slow, or
      // whether anything is happening at all.
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        setAttaching({ name: file.name, index: i + 1, of: files.length });
        setAttachPercent(0);
         
        await api.uploadAttachment(
          file,
          { email_draft_id: id },
          setAttachPercent,
        );
      }
      setAttachPercent(100);
      await reloadTray(id);
    } catch (err) {
      // Shown in the composer rather than the global banner: it is about the
      // file the person just picked and belongs next to the tray.
      setError((err as { message?: string })?.message || tr("That file could not be attached."));
    } finally {
      setBusy(false);
      setAttaching(null);
      setAttachPercent(null);
    }
  }

  async function detach(attachmentId: string) {
    if (!draftId) return;
    setBusy(true);
    try {
      await api.removeAttachment(draftId, attachmentId);
      await reloadTray(draftId);
    } catch (err) { reportActionError(err); } finally { setBusy(false); }
  }

  /**
   * Throw this draft away.
   *
   * Asked before, not undone after: `DELETE /mail/drafts/:id` takes the row and
   * its attachments with it, and there is no restore. A pending flush landing
   * after the delete would recreate the draft the person just discarded, which
   * is the sort of thing that only shows up once somebody types fast and then
   * changes their mind.
   *
   * THE TIMER IS CLEARED BEFORE THE QUESTION, NOT AFTER IT. That ordering is
   * load-bearing and it is the one thing the move off `window.confirm` had to
   * get right here. The native confirm BLOCKED THE EVENT LOOP, so no autosave
   * could fire while the question was on screen and clearing the timer
   * afterwards was sufficient. An awaited dialog does not block anything: the
   * 1500ms timer keeps running behind it, and a person who reads the sentence
   * before answering is exactly the person who outlasts it. The flush that then
   * fires is an UPSERT — `saveDraft` with no `email_draft_id` creates a row —
   * so once `discard()` has nulled the id, a retry of that flush writes back a
   * brand-new copy of the draft that was just thrown away.
   *
   * Clearing first closes the window. If they say "Keep editing", `touch()`
   * re-arms it; a flush with nothing dirty returns immediately, so re-arming
   * unconditionally is safe.
   */
  async function discard() {
    // Thrown away before its first save: leaving must not write it after all.
    if (!draftId) { dirtyRef.current = {}; onClose?.(); return; }
    if (timer.current) clearTimeout(timer.current);
    const ok = await confirm({
      title: tr("Discard this draft?"),
      body: `${tr("It is deleted, along with anything attached to it. This cannot be undone.")}${continues ? ` ${stays(continues)}` : ""}`,
      confirmLabel: tr("Discard Draft"),
      cancelLabel: tr("Keep Editing"),
      destructive: true,
    });
    if (!ok) { touch(); return; }
    dirtyRef.current = {};
    setBusy(true);
    try {
      await api.discardDraft(draftId);
      setDraftId(null);
      onDiscarded?.();   // the drafts list has one fewer row; nothing was sent
      onClose?.();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Take the newest save from the mailbox, in place of what is written here.
   * The save on the timer is stopped first, as in `discard`: it would write the
   * text back under a draft that has just been replaced.
   */
  async function openNewer() {
    if (!continues) return;
    if (timer.current) clearTimeout(timer.current);
    const ok = await confirm({
      title: tr("Open the newer version?"),
      body: tr("What you wrote here is replaced by the draft as it is in the mailbox now."),
      confirmLabel: tr("Open Newer Version"),
      cancelLabel: tr("Keep Editing"),
      destructive: true,
    });
    if (!ok) { touch(); return; }
    setBusy(true);
    try {
      dirtyRef.current = {};
      await saving.current;
      const from = await api.continueServerDraft(continues.email_server_draft_id, { fresh: true, anyway: true });
      gone.current = true;
      onReopened?.(from);
    } catch (err) {
      setError(serverWords((err as { message?: string })?.message) || tr("The newer version could not be opened."));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Send, and ask when the server says the draft it finishes was sent by a
   * colleague or saved again in Outlook. Null when they decide not to.
   */
  async function deliver(body: Parameters<typeof api.sendMessage>[0]) {
    try {
      return await api.sendMessage(body);
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string };
      if (code !== "SERVER_DRAFT_SENT" && code !== "SERVER_DRAFT_CHANGED") throw err;
      const changed = code === "SERVER_DRAFT_CHANGED";
      if (changed) setNewerThere(true);
      const ok = await confirm({
        title: tr("Send this email anyway?"),
        body: `${serverWords(message)} ${changed
          ? tr("If you send it, the email goes as it is here, and the newer draft stays in the mailbox.")
          : tr("If you send it too, the email goes out twice.")}`,
        confirmLabel: tr("Send Anyway"),
        cancelLabel: tr("Keep Editing"),
      });
      return ok ? api.sendMessage({ ...body, send_anyway: true }) : null;
    }
  }

  /* ── Slash commands ─────────────────────────────────────────────────────── */

  React.useEffect(() => {
    if (!editor) return undefined;
    const onKey = () => {
      const { state } = editor;
      const before = state.doc.textBetween(Math.max(0, state.selection.from - 40), state.selection.from, "\n", "\0");
      // Open on a "/" that starts a word, so a URL's slashes do not trigger it.
      const m = /(?:^|\s)\/([a-z]*)$/.exec(before);
      setSlash(m ? { open: true, query: m[1] } : { open: false, query: "" });
    };
    editor.on("selectionUpdate", onKey);
    editor.on("update", onKey);
    return () => { editor.off("selectionUpdate", onKey); editor.off("update", onKey); };
  }, [editor]);

  async function runCommand(c: api.CommandDescriptor) {
    setSlash({ open: false, query: "" });
    if (!editor) return;
    try {
      const res = await api.runCommand(c.key, {
        entity_ref: writtenFrom, email_thread_id: threadId, lang: screenLang(),
      });
      // Replace the "/word" the user typed, then insert the block.
      const { state } = editor;
      const before = state.doc.textBetween(Math.max(0, state.selection.from - 40), state.selection.from, "\n", "\0");
      const m = /(?:^|\s)(\/[a-z]*)$/.exec(before);
      const chain = editor.chain().focus();
      if (m) chain.deleteRange({ from: state.selection.from - m[1].length, to: state.selection.from });
      chain.insertContent(res.node as never).run();

      if (res.attach?.vault_id && draftIdRef.current) {
        await api.attachFromVault({ email_draft_id: draftIdRef.current, vault_id: res.attach.vault_id });
        await reloadTray(draftIdRef.current);
      }
    } catch (err) {
      reportActionError(err);
    }
  }

  /**
   * Swap a large attachment for a secure link (§9.4).
   *
   * `outbox.service` has computed `offer_secure_link` since PR-1B — a
   * SECURE_LINK_HINT_BYTES constant, a flag on every tray response, and a
   * caption in the composer reading "arrives in a later release". It arrived
   * with PR-5 and the caption stayed, which is worse than never having promised
   * it: the operator reads it, believes the feature is missing, and attaches the
   * 18 MB PDF anyway.
   *
   * The link goes into the BODY and the attachment comes off. Doing only the
   * first would send both, which is the 18 MB message plus a link to it.
   */
  async function sendAsSecureLink(a: {
    email_attachment_id: string;
    vault_id?: string | null;
    filename?: string | null;
  }) {
    if (!a.vault_id) return;
    setBusy(true);
    try {
      const link = await api.createSecureLink({
        target_kind: "VAULT_DOC",
        target_ref: a.vault_id,
        label: a.filename || undefined,
        days: 7,
      });
      const url = link.url || (link.token ? `${window.location.origin}/s/${link.token}` : "");
      if (!url) throw new Error(tr("The link came back without an address."));
      editor
        ?.chain()
        .focus("end")
        .insertContent(
          // `target="_blank"`: the link opens a fresh browser tab, never
          // inside whatever embedded view the recipient reads mail in.
          `<p>${a.filename || tr("Document")}: <a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a> ` +
          `<em>(${tv("expires {{date}}", { date: dateDmy(link.expires_at) })})</em></p>`,
        )
        .run();
      await detach(a.email_attachment_id);
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  /* ── Sending ────────────────────────────────────────────────────────────── */

  async function send() {
    setError(null);
    const recipients = splitAddresses(to);
    if (attached.on && !joined) { attached.onMissing?.(); setError(chooseConversation()); return; }
    if (!recipients.length) { setError(tr("Add at least one recipient.")); return; }

    /* Said here, in the composer, rather than by the server twenty milliseconds
     * later as `VALIDATION_ERROR: cc`. The server still refuses the same
     * addresses — it has to, this check is a client's opinion — but a refusal
     * that names the address and the row it is in is one the operator can act
     * on, and it arrives with the field still on screen. */
    const rows: [string, string[]][] = [
      [tr("To"), recipients],
      [tr("Cc"), showCc ? splitAddresses(cc) : []],
      [tr("Bcc"), hidden ? splitAddresses(bcc) : []],
    ];
    for (const [label, list] of rows) {
      const bad = list.filter((a) => !isAddress(a));
      if (bad.length) {
        setError(tv("{{label}}: {{value}}", {
          label,
          value: tn(bad.length, "{{addresses}} is not an email address", "{{addresses}} are not email addresses", {
            addresses: bad.map((a) => tv("\"{{typed}}\"", { typed: a })).join(", "),
          }),
        }));
        return;
      }
    }

    setBusy(true);
    setSending(true);
    // Minted ONCE per message: a replay, a retry and a second tab all carry this
    // and collapse into one queued row server-side.
    const key = newIdempotencyKey();
    const body = {
      connectionId: from,
      to: recipients,
      cc: showCc ? splitAddresses(cc) : undefined,
      bcc: hidden ? splitAddresses(bcc) : undefined,
      subject: subject || null,
      // What is on the screen, read now. A copy kept while typing was empty for a
      // text the app prepared or a draft reopened, and older than a text the
      // assistant rewrote: refused, or sent with the words from before (MLB-02).
      body_json: editor ? editor.getJSON() : docRef.current,
      email_draft_id: draftId,
      email_thread_id: threadId,
      reply_to_message_id: replyToMessageId,
      // The record this was written from: the conversation is linked to it.
      ...(writtenFrom ? { entity_ref: writtenFrom } : {}),
      quoted_html: quotedHtml,
      quoted_text: quotedText,
      idempotency_key: key,
      // Exactly one of `send_at` / `send_in_recipient_morning`, or neither.
      // See `work/schedule.tsx` — there is deliberately no "best time to send".
      ...schedulePayload(schedule),
      // Empty unless the guardrail bar is showing a block and the operator has
      // typed a reason. The server refuses the send without one, and writes it
      // to the immutable ledger with their name on it when there is.
      guardrail_override_reason: override.trim() || undefined,
      // Read by the server only for a SHARED mailbox. Sent as the default when
      // the choice is not on screen, so the server never has to guess.
      sign_as: fromShared ? signAs : undefined,
    };

    try {
      await flush();
      const res = await deliver(body);
      if (!res) return;
      gone.current = true;
      setQueued(res);
      setUndoState("held");
      onSent?.();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === undefined || status === 0) {
        // No answer at all — the network, not a refusal. Keep it and replay.
        await rememberSend({ idempotency_key: key, body, queued_at: Date.now(), attempts: 1 });
        setError(tr("You appear to be offline. This will send when the connection comes back."));
      } else {
        setError((err as { message?: string })?.message || tr("That message could not be sent."));
      }
    } finally {
      setSending(false);
      setBusy(false);
    }
  }

  /* The window closed: find out whether it left, so the toast can say so and
   * the composer can close. The thread is reloaded once more on success, since
   * the reload at Send time ran before the message existed. */
  useSendOutcome(queued, undoState === "held", (o) => {
    if (o.kind === "sent") {
      setUndoState("sent");
      onSent?.();
    } else {
      gone.current = false;
      setUndoState("failed");
      setUndoError(o.reason);
    }
  });

  async function undo() {
    if (!queued) return;
    setUndoState("cancelling");
    try {
      await api.cancelSend(queued.email_send_queue_id);
      await forgetSend(queued.email_send_queue_id);
      gone.current = false;
      setUndoState("cancelled");
    } catch (err) {
      // A 409 means the flusher won the race. That is not an error to apologise
      // for — it is the honest answer, and the toast says so.
      setUndoState("gone");
      setUndoError((err as { message?: string })?.message || null);
    }
  }

  // An empty editor is not a body. The server refuses such a message — a
  // serialized shell is not content (2026-08-25: recipients got a subject
  // with nothing under it) — and the undo window must not start for a mail
  // that has nothing to say. A reply may be empty in the editor only when it
  // still carries the quoted mail, which the serializer appends below the
  // reply. `editor.isEmpty` is TipTap's own rule: false for a document that
  // carries only an image or an ERP block, which are legitimate bodies.
  const hasBody = editor ? !editor.isEmpty : false;
  const canSend =
    Boolean(from) &&
    splitAddresses(to).length > 0 &&
    (hasBody || Boolean(quotedHtml)) &&
    !busy;

  return (
    <section
      className="flex min-h-0 flex-col rounded-xl border border-border bg-card"
      aria-label={tr("Compose a message")}
    >
      {confirmDialog}
      <header className="space-y-1.5 border-b border-border px-3 py-2">
        {mailboxes.length > 1 && (
          <Field label={tr("From")}>
            <Select
              value={from}
              onChange={(e) => {
                const next = e.target.value;
                setField("email_connection_id", next, setFrom as never);
                // Copied on the email being answered, and now its sender: a
                // reply to all must not come back to the mailbox it left from.
                const own = mailboxes.find((m) => m.email_connection_id === next)?.email_address?.toLowerCase();
                const copied = splitAddresses(cc);
                const others = copied.filter((a) => a.toLowerCase() !== own);
                if (others.length !== copied.length) {
                  setCc(others.join(", "));
                  dirtyRef.current.cc_address = others;
                }
              }}
              className="h-8 text-xs"
            >
              {/* Senders only: a disconnected or retired mailbox cannot send,
                  so it is not offered as a From — except the one already
                  chosen, which stays visible so a draft written from a mailbox
                  that has since been retired still shows where it was going
                  from instead of a blank row. The send itself is still refused
                  server-side with MAILBOX_ARCHIVED. A mailbox whose last SYNC
                  failed can still send, and is offered (see `canWriteFrom`). */}
              {mailboxes
                .filter((m) => m.status === "CONNECTED" || m.status === "ERROR" || m.email_connection_id === from)
                .map((m) => (
                  <option key={m.email_connection_id} value={m.email_connection_id}>{m.email_address}</option>
                ))}
            </Select>
          </Field>
        )}
        {answeredIn && (
          <p className="text-xs text-muted-foreground">
            {tv("This conversation keeps a copy, for everyone who reads {{address}}.", { address: answeredIn })}
          </p>
        )}
        {continues && (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              {continues.written_in
                ? tv("This draft was begun in {{program}}.", { program: continues.written_in })
                : tr("This draft was begun outside Praxis.")}
              <InfoHint label={tr("About this draft")}>
                {`${tr("The draft in the mailbox stays as it is until this email has really been sent. Then it moves to the mailbox's Trash.")}${continues.own_signature ? ` ${tr("The signature in the text is kept, so Praxis does not add another.")}` : ""}`}
              </InfoHint>
            </p>
            {continues.sent_at && (
              <Callout tone="warn">
                {continues.sent_by_name
                  ? tv("{{name}} already sent this email from Praxis.", { name: continues.sent_by_name })
                  : tr("This email was already sent from Praxis.")}
              </Callout>
            )}
            {newerThere && (
              <Callout
                tone="warn"
                action={onReopened && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void openNewer()}>
                    {tr("Open Newer Version")}
                  </Button>
                )}
              >
                {tr("This draft was saved again in the mailbox after you opened it here.")}
              </Callout>
            )}
            {begunOutside && begunOutside.files_missing > 0 && (
              <Callout tone="warn">
                {begunOutside.missing_names.length > 0
                  ? tv("Not attached: {{names}}. Attach them again before you send.", { names: begunOutside.missing_names.join(", ") })
                  : tr("A file of this draft could not be brought along. Attach it again before you send.")}
              </Callout>
            )}
          </div>
        )}
        {fromShared && !continues?.own_signature && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground sm:w-10 sm:shrink-0" aria-hidden="true">{trc("Sign", "with")}</span>
            <Segmented
              label={tr("Sign As")}
              value={signAs}
              onChange={setSignAs}
              options={[
                { value: "TEAM", label: tr("Team") },
                { value: "TEAM_AND_ME", label: tr("Team + Me") },
              ]}
            />
          </div>
        )}
        {/* Below `sm` each label sits ABOVE its field, so the field gets the
            whole width: beside it, a 40px "Subject" column cut a phone's
            subject line to "Re: Smart Services Logistics Ltd, windin"
            (27 Nov 2026). Cc, Bcc and Close stay on the label's line. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
          <label htmlFor="composer-to" className="text-xs text-muted-foreground sm:w-10 sm:shrink-0">{tr("To")}</label>
          <div className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
            <RecipientField
              id="composer-to"
              value={to}
              onChange={(v) => setField("to_address", splitAddresses(v), (() => setTo(v)) as never)}
              extra={recipientExtras}
            />
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
            {!showCc && (
              <button
                type="button"
                onClick={() => setShowCc(true)}
                className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
              >
                {tr("Cc")}
              </button>
            )}
            {!showBcc && (!attached.on || bccInConversation) && (
              <button
                type="button"
                onClick={() => setShowBcc(true)}
                className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
              >
                {tr("Bcc")}
              </button>
            )}
            {/* Close KEEPS the draft: that is what autosave is for, and it is
                findable in Drafts. It was a word at the far end of the footer;
                it is the ✕ every sheet on a phone already has. */}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={tr("Close")}
                title={tr("Close")}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <XIcon width={16} height={16} />
              </button>
            )}
          </span>
        </div>
        {showCc && (
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <label htmlFor="composer-cc" className="text-xs text-muted-foreground sm:w-10 sm:shrink-0">{tr("Cc")}</label>
            {/* The same picker as To. Cc is where a colleague gets copied, so
                searching staff from it is the whole point — typing a
                remembered address was the only way before. */}
            <RecipientField
              id="composer-cc"
              value={cc}
              onChange={(v) => setField("cc_address", splitAddresses(v), (() => setCc(v)) as never)}
              extra={recipientExtras}
              aria-describedby={copiesHint ? "composer-copies" : undefined}
            />
          </div>
        )}
        {copiesHint && (showCc || hidden) ? <p id="composer-copies" className="text-xs text-muted-foreground sm:pl-12">{copiesHint}</p> : null}
        {hidden && (
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <label htmlFor="composer-bcc" className="text-xs text-muted-foreground sm:w-10 sm:shrink-0">{tr("Bcc")}</label>
            <RecipientField
              id="composer-bcc"
              value={bcc}
              onChange={(v) => setField("bcc_address", splitAddresses(v), (() => setBcc(v)) as never)}
              extra={recipientExtras}
            />
            {/* Said next to the field, not in a tooltip. Bcc is the one
                recipient row whose behaviour a person can get wrong in a way
                the recipients see and they do not. */}
            <span className="shrink-0 text-[0.6875rem] text-muted-foreground">
              {tr("hidden from everyone else")}
            </span>
          </div>
        )}
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
          <label htmlFor="composer-subject" className="text-xs text-muted-foreground sm:w-10 sm:shrink-0">{tr("Subject")}</label>
          <div className="relative min-w-0 flex-1">
            <Input
              id="composer-subject"
              value={subject}
              readOnly={Boolean(joined)}
              title={joined ? tr("It is the conversation's own. Another subject would start a new conversation.") : undefined}
              onChange={(e) => setField("subject", e.target.value, (() => setSubject(e.target.value)) as never)}
              className={cn("h-8", subjectByAi && "pr-8", joined && "bg-muted/40")}
            />
            {/* The assistant wrote this subject and nobody has touched it since.
                A SIBLING of the input, not inside the label: an image's name
                inside a <label> joins the field's accessible name. It goes the
                moment the operator edits the subject, because then it is
                theirs, and a later draft leaves it alone. */}
            {subjectByAi && (
              <span
                role="img"
                aria-label={tr("Subject written by AI")}
                title={tr("Subject written by AI")}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-primary-ink"
              >
                <SparklesIcon width={14} height={14} />
              </span>
            )}
          </div>
        </div>
      </header>

      <ComposerToolbar
        editor={editor}
        slotRight={
          <>
            {/* THE AI controls, as two icons at the end of the formatting bar
                (27 Nov 2026). ✨ opens the panel: tones, drafting, rewriting
                and translation, which used to sit open under every draft, ten
                controls a person writing two lines scrolled past. 🎤 opens the
                same panel straight on dictation, so speaking a reply is one
                tap, not two. */}
            {mailAi && (
            <>
            <button
              type="button"
              aria-label={tr("Dictate")}
              title={tr("Dictate")}
              aria-pressed={aiOpen && voiceOpen}
              onClick={() => {
                const next = !(aiOpen && voiceOpen);
                setVoiceOpen(next);
                if (next) setAiOpen(true);
              }}
              className={cn(
                "inline-flex h-7 w-7 items-center justify-center rounded transition-colors",
                aiOpen && voiceOpen ? "index-row-open text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <MicIcon width={16} height={16} />
            </button>
            <button
              type="button"
              aria-label={tr("Write With AI")}
              title={tr("Write With AI")}
              aria-expanded={aiOpen}
              aria-controls="composer-ai"
              onClick={() => setAiOpen((v) => !v)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded px-1.5 text-xs font-medium transition-colors",
                aiOpen ? "index-row-open text-primary-ink" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <SparklesIcon width={16} height={16} />
              <span className="hidden sm:inline">{tr("Write With AI")}</span>
            </button>
            </>
            )}
            {slots["composer.toolbar.right"]}
          </>
        }
      />

      {/* Drag-and-drop layered over the Attach button below, which is what a
          keyboard or AT user activates — the same bargain `ui/file-drop.tsx`
          makes. The drop target is a pointer shortcut and does not replace the
          control, so giving this div a role would announce a button that does
          nothing to a screen reader rather than help anyone. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="relative"
        id="composer-body"
        // `dragOver` must preventDefault or the browser navigates away to the
        // file — the single most common way a drop target silently does not
        // work. `dragLeave` fires on every child too, so the ring is cleared on
        // the drop and on leaving the container, not on every internal crossing.
        onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(e) => {
          const files = [...(e.dataTransfer?.files || [])];
          if (!files.length) return; // dragging text inside the editor: let it be
          e.preventDefault();
          setDragging(false);
          setPasteMessage(null);
          void attach(files);
        }}
        onPaste={(e) => {
          const result = pasteFileFromEvent(e, MAIL_ATTACHMENT_ACCEPT);
          if (result.kind === "accepted") {
            e.preventDefault();
            setPasteMessage(null);
            void attach([result.file]);
            return;
          }
          if (result.kind === "rejected") {
            e.preventDefault();
            setPasteMessage(
              tr("That file type isn't accepted here: choose a file instead."),
            );
          }
        }}
      >
        <EditorSurface editor={editor} />
        {dragging && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-primary/5 text-sm font-medium text-foreground"
          >
            {tr("Drop to attach")}
          </div>
        )}
        {slash.open && (
          <SlashMenu
            commands={commands.data || []}
            loading={commands.loading}
            query={slash.query}
            onPick={runCommand}
            onClose={() => setSlash({ open: false, query: "" })}
            ownerEl={(editor?.view?.dom as HTMLElement) || null}
          />
        )}
      </div>
      {/* Only when a paste was refused. The standing "drop a file here" line
          that used to share this slot explained the Attach button two rows
          below it; dragging a file over the editor says "Drop to attach". */}
      {pasteMessage && (
        <p className="px-3 pt-1 text-[0.6875rem] text-destructive" role="status">
          {pasteMessage}
        </p>
      )}

      {/* §8. Everything it produces lands in THIS editor. Nothing is sent, and
          nothing is written to a record. */}
      {aiOpen && mailAi && (
        <div id="composer-ai" className="px-3 pt-2">
          <AssistToolbar
            threadId={threadId}
            getText={getBodyText}
            setText={setBodyText}
            draftAs={draftAs}
            getSubject={() => (prefixOnly ? "" : subject)}
            getRecipients={() => splitAddresses(to)}
            voiceOpen={voiceOpen}
            subjectFill={{
              canFill: () => !joined && (!subject.trim() || prefixOnly || (aiSubject !== null && subject === aiSubject)),
              fill: (written) => {
                const s = subjectPrefix && !written.startsWith(subjectPrefix.trim()) ? `${subjectPrefix}${written}` : written;
                setAiSubject(s);
                setField("subject", s, setSubject as never);
              },
            }}
          />
        </div>
      )}

      <AttachmentTray tray={tray} onRemove={detach} onSecureLink={sendAsSecureLink} busy={busy} />

      {/* §9.2. Named, and never a block: the second person can go and ask
          rather than wait out a lock whose end they cannot see. "Continue
          anyway" is not a button because nothing is stopping them. */}
      {heldByOther && (
        <div role="status" className="border-t border-border bg-warning/10 px-3 py-2 text-xs">
          <p>
            {`${tv(heldByOther.seconds_remaining ? "{{name}} started replying to this conversation a moment ago." : "{{name}} started replying to this conversation.", { name: heldByOther.locked_by_name || tr("A colleague") })} ${tr("You can carry on: this is a heads-up, not a lock on the reply.")}`}
          </p>
        </div>
      )}

      {/* §9.8. The end of "we emailed the invoice three times": the address is
          named, with what is known about it, while there is still somebody to
          ask for a better one. Nothing is disabled — a person may be sending to
          a mailbox they have just been told is fixed. */}
      {(recipients.hard.length > 0 || recipients.soft.length > 0) && (
        <div role="status" className="border-t border-border bg-warning/10 px-3 py-2 text-xs">
          {recipients.hard.map((r) => (
            <p key={r.email}>
              {trx("{{address}} has hard-bounced: the mailbox does not exist. Sending again will not reach anyone.", { address: <strong>{r.email}</strong> })}
            </p>
          ))}
          {recipients.soft.map((r) => (
            <p key={r.email}>
              {trx("{{address}} has been failing: mail to it may not arrive.", { address: <strong>{r.email}</strong> })}
            </p>
          ))}
        </div>
      )}

      {/* Warnings from the SERVER's serializer — the same code that will produce
          the message — so they are about what will actually be sent. */}
      {warnings.length > 0 && (
        <div role="status" className="border-t border-border bg-warning/10 px-3 py-2 text-xs">
          {warnings.map((w) => <p key={w}>{serverWords(w)}</p>)}
        </div>
      )}
      {/* §8.8. Warnings ride along and refuse nothing; the one hard block asks
          for a reason that goes to the permanent ledger. */}
      {(guardrails?.warnings?.length || guardrails?.blocks?.length) ? (
        <div className="border-t border-border px-3 py-2">
          <GuardrailBar
            result={guardrails}
            overrideReason={override}
            onOverrideChange={setOverride}
          />
        </div>
      ) : null}

      {error && <div className="px-3 pt-2"><ErrorState message={error} /></div>}
      {slots["composer.presend"]}

      {/* ONE row on a phone (27 Nov 2026): the paperclip, then Send taking
          the rest of the width with Send Later behind its ▾. Close is the ✕ on
          the To line. "Signature will be added when you send" is gone: the
          signature is in the preview, and a sentence under every reply saying
          so was one nobody read twice. */}
      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <AttachButton onFiles={attach} disabled={busy} />
        {can("create") && (
        <SplitButton
          label={sending ? tr("Sending…") : schedule.kind === "NOW" ? tr("Send") : tr("Schedule")}
          icon={<SendIcon width={16} height={16} />}
          onClick={send}
          disabled={!canSend}
          loading={busy}
          menuLabel={tr("More send options")}
          className="min-w-fit flex-1 sm:flex-none"
          mainClassName="flex-1"
        >
          <DropdownItem onSelect={() => setScheduling(true)}>
            <ClockIcon width={16} height={16} />
            {schedule.kind === "NOW" ? tr("Send Later") : tr("Change the Time")}
          </DropdownItem>
          {schedule.kind !== "NOW" && (
            <DropdownItem onSelect={() => setSchedule({ kind: "NOW" })}>
              <SendIcon width={16} height={16} />
              {tr("Send Now Instead")}
            </DropdownItem>
          )}
        </SplitButton>
        )}
        {attaching && attachPercent !== null && (
          <span className="flex min-w-0 items-center gap-2">
            <span className="micro max-w-[12rem] truncate text-muted-foreground">
              {attaching.of > 1
                ? `${attaching.name} (${attaching.index}/${attaching.of})`
                : attaching.name}
            </span>
            <UploadProgress
              className="w-40"
              state={attachPercent >= 100 ? "success" : "uploading"}
              percent={attachPercent}
              error={null}
            />
          </span>
        )}
        {slots["composer.footer.left"]}
        <span className="ml-auto flex items-center gap-2">
          {slots["composer.footer.right"]}
          {savedAt && <Pill tone="mute">{tr("Draft saved")}</Pill>}
          {/* Discard is the other half of Close's bargain (Close keeps the
              draft), offered here so somebody who has decided against a
              message does not have to go and find it in a list to throw it
              away. */}
          {draftId && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={discard}>
              {trc("Discard", "email")}
            </Button>
          )}
        </span>
        {/* The time picker, opened from the ▾, and the line that says when a
            scheduled message goes. Nothing at all while sending now. */}
        <div className="basis-full empty:hidden">
          <SchedulePicker
            value={schedule}
            onChange={setSchedule}
            open={scheduling}
            onOpenChange={setScheduling}
          />
        </div>
      </footer>

      {/* A SCHEDULED message has no undo window — it has a whole schedule to be
          cancelled within — and the server reports `undo_seconds: 0` for one.
          Drawing a countdown for a message going out on Tuesday would be a
          toast that expires while the message sits in the queue for six days. */}
      {queued && queued.undo_seconds !== 0 && (
        <div className="border-t border-border p-2">
          <UndoSendToast
            releaseAt={queued.release_at}
            state={undoState}
            error={undoError}
            onUndo={undo}
            onDismiss={() => { setQueued(null); onClose?.(); }}
          />
        </div>
      )}

      {queued && queued.undo_seconds === 0 && (
        <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground" role="status">
          {tv("Scheduled for {{when}}. You can cancel it from the outbox until then.", { when: dateTimeFmt(queued.release_at) })}
        </div>
      )}
    </section>
  );
}

export default Composer;
