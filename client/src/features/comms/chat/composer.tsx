/** Chat composer: one tools menu, list-aware editing, durable scheduling.
 * Uploads and unsent words are retained until a successful post. Draft writes
 * are serialized so a late autosave cannot resurrect a sent message.
 *
 * ── SENDING LIKE WHATSAPP (owner decisions, 8 Dec 2026) ─────────────────────
 *
 * With `onQueue`, pressing Enter hands the message to the thread and is DONE:
 * the box empties at once, the thread draws the bubble with a clock, and the
 * reader is already typing the next one. The thread owns the send, its order,
 * its retry and its failure (a "Not sent" bubble with Retry), so nothing here
 * waits on the network and the editor is never disabled under the reader's
 * fingers. The message carries a `client_ref`, so a retry of a send whose
 * answer was lost is the same message, not a second one.
 *
 * And focus never leaves the box. The editor used to be disabled for the
 * length of a send, which blurs it, and nothing gave focus back, so every
 * message cost a click into the composer before the next. The Send button
 * also refuses focus on press (`onMouseDown` preventDefault), so on a phone
 * tapping it does not drop the keyboard just to raise it again.
 *
 * ── CLEAN UP AND SEND (owner decisions, 24 Dec 2026) ────────────────────────
 *
 * With `cleanUp`, a finished message can be corrected by Praxis AI and sent in
 * one press (clean-up-button.tsx). The corrected words go through the SAME
 * send as typed ones, so the bubble, the order and the retry are the thread's. */
import * as React from "react";
import type { Editor } from "@tiptap/react";
import { Button } from "@/components/ui/button";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { pasteFileFromEvent } from "@/components/ui/upload-paste";
import { useToast } from "@/components/ui/toast";
import { useUpload } from "@/lib/use-upload";
import { useFabFloor } from "@/lib/fab-floor";
import { tr } from "@/lib/i18n";
import { messageWords } from "./message-words";
import { errMsg } from "@/lib/use-resource";
import { chatCleanUp, linkDetect } from "@praxis/shared";
import * as api from "@/lib/smartcomm-api";
import type {
  CommMessage,
  ErpCard,
  LinkPreview,
  PostedAttachment,
  UploadedAttachment,
} from "@/lib/smartcomm-api";
import { VoiceRecorder, type Recording } from "./voice-recorder";
import { ErpCardView } from "./erp-card";
import { ComposerActions } from "./composer-actions";
import { CleanUpButton } from "./clean-up-button";
import { cleanUpFailure } from "./clean-up-failure";
import { CleanUpWaitingNote } from "./clean-up-waiting";
import { waitingCleanUps, type WaitingCleanUp } from "./waiting-clean-ups";
import { MessageEditor, type MentionQuery, type MentionWiring } from "./message-editor";
import { MentionPicker } from "./mentions";
import { mentionOptions, mentionOptionText, type MentionOption, type MentionPerson } from "./mention-model";
import { LinkPreviewStrip } from "./link-card";
import { useKeepDrawerOpen } from "../drawer/comms-surface";

/** Draft writes on their way, per conversation. Outside the component because
 *  the drawer can shrink and open again before the last one lands, and the new
 *  composer must not read the words from before it. */
const draftWrites = new Map<string, Promise<unknown>>();
/** Clean-ups on their way, per conversation, for the same reason: a person who
 *  leaves and comes back meanwhile must not find the words about to be sent. */
const cleanUps = new Map<string, Promise<unknown>>();

/** What the composer hands the thread when the thread owns the send. */
export type QueuedSend = {
  client_ref: string;
  body: string;
  attachments: PostedAttachment[];
  reply_to: string | null;
};

/** A v4 id for `client_ref`. `randomUUID` is missing on an insecure origin
 *  (a LAN IP in development), and the server only needs it unique per sender. */
export function newClientRef(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const ACCEPT =
  "image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,application/pdf";

export function Composer({
  channelId,
  replyTo,
  onCancelReply,
  onSent,
  onTyping,
  editingMessage,
  onCancelEdit,
  onEditLast,
  onBusyChange,
  onQueue,
  noRecords = false,
  cleanUp = false,
  mentionPeople,
  allowMentionAll = false,
}: {
  channelId: string;
  /** Who `@` can name: the conversation's members, the writer left out. None
   *  (a direct conversation) and `@` is just a character. */
  mentionPeople?: MentionPerson[];
  /** `@all` in the picker: a group, not a two-person conversation. */
  allowMentionAll?: boolean;
  /** No record cards: an auditor's conversation takes words, files and voice
   *  notes only, and the server refuses the rest (SET-19). */
  noRecords?: boolean;
  /** Offer Clean Up and Send: Praxis AI is on for this company. */
  cleanUp?: boolean;
  replyTo?: {
    message_id: string;
    body?: string | null;
    sender?: string | null;
  } | null;
  onCancelReply?: () => void;
  onSent: () => void;
  onTyping?: () => void;
  editingMessage?: CommMessage | null;
  onCancelEdit?: () => void;
  onEditLast?: () => void;
  onBusyChange?: (busy: boolean) => void;
  /** The thread sends it (instant bubble, ordered queue, retry). Without it,
   *  the composer posts and waits, as it always did. */
  onQueue?: (send: QueuedSend) => void;
}) {
  const toast = useToast();
  const [text, setText] = React.useState("");
  const [editorReset, setEditorReset] = React.useState({ body: "" });
  // User updates stay inside ProseMirror. Only external replacements reset it;
  // echoing a React value back on every key can replay a stale batched update.
  const replaceText = (body: string) => {
    setText(body);
    setEditorReset({ body });
  };
  /**
   * The card for the link being typed, if there is one.
   *
   * The one place in this feature where a preview is WAITED FOR rather than read
   * from cache, and the only place that may be: a person is standing at the input
   * with a URL they just pasted, which is precisely the moment a card earns its
   * keep — "is this the page I meant" is answered before the message exists. Every
   * other path reads the cache, because a thread must never be slow because
   * Maersk's website is.
   *
   * Deliberately keyed on the URL rather than on the draft: the strip below then
   * disappears by itself when the link is edited away, and an answer that arrives
   * for a URL no longer on screen is discarded rather than shown.
   */
  const [linkPreview, setLinkPreview] = React.useState<LinkPreview | null>(null);
  const previewFor = React.useRef<string | null>(null);
  /**
   * The URL whose strip was ✕'d, if any.
   *
   * Per-URL, not a boolean: dismissing the strip for one link is a statement
   * about that link, so pasting a different one earns a fresh strip. And it is
   * only about the composer — the sent message still gets its card, because the
   * card on a bubble belongs to the reader, not to the drafting surface.
   */
  const [previewHiddenFor, setPreviewHiddenFor] = React.useState<string | null>(null);
  const [busy, setBusyState] = React.useState(false);
  const setBusy = (next: boolean) => {
    setBusyState(next);
    onBusyChange?.(next);
  };
  const busyRef = React.useRef(false);
  const [records, setRecords] = React.useState<ErpCard[]>([]);
  const editorRef = React.useRef<Editor | null>(null);
  const fileOpenRef = React.useRef<(() => void) | null>(null);
  const untouched = React.useRef(true);
  const textRef = React.useRef(text);
  textRef.current = text;
  const savedDraft = React.useRef<string | null>(null);
  const editRef = React.useRef(editingMessage);
  editRef.current = editingMessage;
  const draftTimer = React.useRef<number | null>(null);
  /** Words typed and not yet written to the draft; null once they are. */
  const unsaved = React.useRef<string | null>(null);
  const [draftReady, setDraftReady] = React.useState(false);
  const [pasteMessage, setPasteMessage] = React.useState<string | null>(null);
  /* One clean-up per message: spent when it is confirmed, and given back with
   * the next message (an empty box, or another message opened for editing), or
   * when it came to nothing. */
  const [cleanUpSpent, setCleanUpSpent] = React.useState(false);
  const [cleaning, setCleaning] = React.useState(false);
  /* Why the clean-up sent nothing: under the box, because a toast lands on Send,
   * the very button it says still works. Gone with the next letter typed. */
  const [cleanUpNote, setCleanUpNote] = React.useState<string | null>(null);
  React.useEffect(() => setCleanUpNote(null), [text]);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const boxEmpty = !text.trim();
  const editingId = editingMessage?.message_id ?? null;
  React.useEffect(() => {
    if (boxEmpty) setCleanUpSpent(false);
  }, [boxEmpty]);
  React.useEffect(() => setCleanUpSpent(false), [editingId]);
  /* Corrected, and kept back to be looked at: there until it is sent, put back
   * or cleared. Typing does not take it away, since putting something right is
   * what it asks for. */
  const waitingKey = editingId ?? channelId;
  const [, redrawWaiting] = React.useReducer((n: number) => n + 1, 0);
  const waiting = boxEmpty ? null : waitingCleanUps.get(waitingKey);
  function dropWaiting() {
    if (waitingCleanUps.drop(waitingKey)) redrawWaiting();
  }

  /* ── @MENTIONS ────────────────────────────────────────────────────────────
   * The editor reports the name being typed after `@`; the list of who it
   * could be is worked out here and shown above the box. Esc closes it for
   * THAT `@` only: typing another one opens it again. */
  const people = React.useMemo(() => mentionPeople || [], [mentionPeople]);
  const peopleRef = React.useRef<MentionPerson[]>(people);
  peopleRef.current = people;
  const [mentionQuery, setMentionQuery] = React.useState<MentionQuery | null>(null);
  const [mentionActive, setMentionActive] = React.useState(0);
  const [mentionClosedAt, setMentionClosedAt] = React.useState<number | null>(null);
  const mentionList = React.useMemo<MentionOption[]>(
    () =>
      mentionQuery && people.length
        ? mentionOptions(people, mentionQuery.query, { allowAll: allowMentionAll })
        : [],
    [mentionQuery, people, allowMentionAll],
  );
  const pickerOpen = mentionList.length > 0 && mentionClosedAt !== mentionQuery?.from;
  const pickerId = React.useId().replace(/:/g, "") + "-mentions";
  React.useEffect(() => {
    setMentionActive(0);
  }, [mentionQuery?.from, mentionQuery?.query]);
  function onMentionQuery(next: MentionQuery | null) {
    setMentionQuery((prev) =>
      prev && next && prev.from === next.from && prev.to === next.to && prev.query === next.query ? prev : next,
    );
    if (!next) setMentionClosedAt(null);
  }
  function pickMention(option: MentionOption) {
    const q = mentionQuery;
    const editor = editorRef.current;
    if (!q || !editor) return;
    untouched.current = false;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: q.from, to: q.to }, { type: "text", text: `${mentionOptionText(option)} ` })
      .run();
    setMentionQuery(null);
  }
  function onMentionKey(event: KeyboardEvent): boolean {
    if (!pickerOpen || !mentionQuery) return false;
    if (event.key === "ArrowDown") {
      setMentionActive((i) => (i + 1) % mentionList.length);
      return true;
    }
    if (event.key === "ArrowUp") {
      setMentionActive((i) => (i - 1 + mentionList.length) % mentionList.length);
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      pickMention(mentionList[Math.min(mentionActive, mentionList.length - 1)]);
      return true;
    }
    if (event.key === "Escape") {
      setMentionClosedAt(mentionQuery.from);
      return true;
    }
    return false;
  }
  const peopleVersion = React.useMemo(() => people.map((p) => `${p.user_id}:${p.name}`).join("|"), [people]);
  const mention: MentionWiring | undefined = people.length
    ? {
        people: peopleRef,
        version: peopleVersion,
        onQuery: onMentionQuery,
        onKey: onMentionKey,
        listboxId: pickerOpen ? pickerId : null,
        activeId: pickerOpen ? `${pickerId}-${mentionActive}` : null,
      }
    : undefined;

  const upload = useUpload<UploadedAttachment>({
    profile: "photo",
    multiple: true,
    autoStart: true,
    send: (file, { onProgress, signal }) =>
      api.uploadMedia(channelId, file, {}, onProgress, signal),
  });
  // What the saved words do not bring back keeps the Chat and Mail drawer open
  // when the page is clicked: files and records waiting to go, an edit half
  // made, and the message a reply is answering.
  useKeepDrawerOpen(
    busy || !!editingMessage || upload.items.length > 0 || records.length > 0 || (!!replyTo && !!text.trim()),
  );
  function stopDraftTimer() {
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current);
  }
  function writeDraft() {
    const words = unsaved.current;
    if (words === null) return;
    unsaved.current = null;
    const write = Promise.resolve(draftWrites.get(channelId))
      .then(async () => {
        if (words.trim()) await api.saveChannelDraft(channelId, words);
        else await api.clearChannelDraft(channelId);
      })
      .catch(() => {
        /* @silent:storage — preserve local words if draft persistence is unavailable */
      })
      .finally(() => {
        if (draftWrites.get(channelId) === write) draftWrites.delete(channelId);
      });
    draftWrites.set(channelId, write);
  }
  React.useEffect(() => {
    let alive = true;
    // The clean-up first: when it sends, clearing the draft is a write of its own.
    const settled = async () => {
      await cleanUps.get(channelId);
      await draftWrites.get(channelId);
      return api.getChannelDraft(channelId);
    };
    (cleanUps.has(channelId) || draftWrites.has(channelId) ? settled() : api.getChannelDraft(channelId))
      .then((d) => {
        if (!alive) return;
        waitingCleanUps.keepIf(channelId, (untouched.current && d?.body) || "");
        if (untouched.current && d?.body) {
          if (editRef.current) savedDraft.current = d.body;
          else replaceText(d.body);
        }
      })
      .catch(() => {
        /* @silent:storage — a missing draft must not block chat */
      })
      .finally(() => {
        if (alive) setDraftReady(true);
      });
    return () => {
      alive = false;
      stopDraftTimer();
      // Put right as far as it goes: this is what the box holds on return.
      const left = editRef.current ? null : waitingCleanUps.get(channelId);
      if (left) waitingCleanUps.set(channelId, { ...left, text: textRef.current });
      // Leaving before the pause that saves (the drawer shrinks the moment the
      // page is clicked): write the last words now, or they are lost.
      if (!untouched.current) writeDraft();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);
  React.useEffect(() => {
    stopDraftTimer();
    // Untouched: what is on screen is what is saved, so there is nothing to write.
    if (!draftReady || busy || editingMessage || untouched.current) return;
    unsaved.current = text;
    draftTimer.current = window.setTimeout(writeDraft, 700);
    return stopDraftTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, channelId, draftReady, busy, editingMessage]);
  // The paste-preview request. Same 700ms the draft autosave waits, because it is
  // the same question — "has the person stopped typing?" — and a shorter delay
  // would fetch half a URL while the last path segment is still being typed,
  // against somebody's real web server, from this tenant's address.
  React.useEffect(() => {
    if (busy || editingMessage) return;
    // A restored DRAFT is never previewed. The person is reading their own
    // half-written message, not asking a question about a link, and an outbound
    // fetch on their behalf — one that leaves a line in that third party's access
    // log — is not what opening a chat means. It starts once they type, which is
    // the moment the URL becomes a live question.
    if (untouched.current) return;
    const urls = linkDetect.webUrls(text);
    const url = urls.length ? urls[urls.length - 1] : null;
    if (!url) {
      previewFor.current = null;
      setLinkPreview(null);
      // The dismissal was about a URL that is no longer in the draft. Pasting
      // it again later is a new question, and it gets a new strip.
      setPreviewHiddenFor(null);
      return;
    }
    if (previewFor.current === url) return;
    previewFor.current = url;
    const timer = window.setTimeout(() => {
      void api
        .previewLink(url)
        .then((result) => {
          // Either the text moved on (a second URL typed, the link deleted) or the
          // page had nothing worth a card. Both mean: show nothing, quietly. A
          // failed preview is not a send failure, and the message never carried a
          // promise about a card in the first place.
          if (previewFor.current !== url) return;
          setLinkPreview(result.card && result.card.state === "OK" ? result.card : null);
        })
        .catch(() => {
          /* @silent:network — a preview that will not load leaves the draft alone */
          if (previewFor.current === url) setLinkPreview(null);
        });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [text, busy, editingMessage]);

  React.useEffect(() => {
    if (editingMessage) {
      stopDraftTimer();
      if (savedDraft.current === null) savedDraft.current = textRef.current;
      // Corrected before the person left, and still not saved: that, not the old words.
      const left = waitingCleanUps.get(editingMessage.message_id);
      replaceText(left?.text || editingMessage.body || "");
      requestAnimationFrame(() => editorRef.current?.commands.focus("end"));
    } else if (savedDraft.current !== null) {
      replaceText(savedDraft.current);
      savedDraft.current = null;
      requestAnimationFrame(() => editorRef.current?.commands.focus("end"));
    }
  }, [editingMessage]);

  const uploading = upload.busy;
  const failed = upload.items.filter((i) => i.state === "error");
  const ready = upload.items
    .filter((i) => i.state === "success" && i.result)
    .map((i) => i.result!);
  const canSend =
    !busy &&
    (editingMessage
      ? !!text.trim()
      : !uploading &&
        !failed.length &&
        (!!text.trim() || !!ready.length || !!records.length));
  function attachments(): PostedAttachment[] {
    return [
      ...ready,
      ...records.map((c) => ({
        attachment_kind: "ERP" as const,
        erp_kind: c.kind,
        erp_id: c.id,
        erp_label: c.ref || c.title,
      })),
    ];
  }
  function changeText(value: string) {
    if (!editRef.current) untouched.current = false;
    setPasteMessage(null);
    setText(value);
    if (!value.trim()) dropWaiting();
    onTyping?.();
  }
  function insertText(value: string) {
    untouched.current = false;
    editorRef.current
      ?.chain()
      .focus()
      .insertContent({ type: "text", text: value })
      .run();
  }
  async function clearDraft() {
    stopDraftTimer();
    // No words: a write that clears, in its turn behind any on its way.
    unsaved.current = "";
    writeDraft();
    await draftWrites.get(channelId);
  }
  /** Back into the box, at the end, after anything that took focus away. */
  function refocus() {
    requestAnimationFrame(() => editorRef.current?.commands.focus("end"));
  }
  /** Send what is in the box, or `words` in its place (a clean-up's). */
  async function submit(words: string = text): Promise<boolean> {
    if (!canSend || busyRef.current) return false;
    const body = words.trim();
    if (!editingMessage && onQueue) {
      dropWaiting();
      const send: QueuedSend = {
        client_ref: newClientRef(),
        body,
        attachments: attachments(),
        reply_to: replyTo?.message_id || null,
      };
      // Empty the box FIRST, then hand over: the next keystroke must land in an
      // empty composer, not race the send. The draft clear is serialised behind
      // any autosave already in flight, like the posting path's.
      untouched.current = false;
      stopDraftTimer();
      replaceText("");
      setRecords([]);
      upload.reset();
      setLinkPreview(null);
      previewFor.current = null;
      onCancelReply?.();
      void clearDraft();
      onQueue(send);
      refocus();
      return true;
    }
    busyRef.current = true;
    setBusy(true);
    stopDraftTimer();
    if (!editingMessage) {
      untouched.current = false;
      // On their way out: a draft written now would bring back a sent message.
      unsaved.current = null;
    }
    try {
      if (editingMessage) {
        if (body !== editingMessage.body)
          await api.editMessage(editingMessage.message_id, body);
        dropWaiting();
        onCancelEdit?.();
      } else {
          await api.postMessage(channelId, body, {
            attachments: attachments(),
            reply_to: replyTo?.message_id || null,
          });
        await clearDraft();
        dropWaiting();
        replaceText("");
        setRecords([]);
        upload.reset();
        onCancelReply?.();
      }
      onSent();
      return true;
    } catch (e) {
      // An edit that failed is not a send that failed (audit K18).
      toast.error(
        errMsg(e) ||
          (editingMessage
            ? tr("Couldn't save your edit. Your words are still here.")
            : tr("Couldn't send that message. Your draft is still here.")),
      );
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
      // The editor was disabled for the send, which blurred it.
      refocus();
    }
  }
  /**
   * Correct the message, then send it. The box is closed while the model
   * writes, so what is corrected is what is on screen, and everything read
   * below (the reply, the files, the conversation) is as it was at the press.
   * A person who opens another conversation meanwhile still has it sent: they
   * asked for that. A correction that needs a look first goes in the box
   * instead, and one that never came sends nothing and can be asked for again.
   */
  function cleanUpAndSend() {
    if (!canSend || busyRef.current || cleanUpSpent) return;
    const run = correctAndSend().finally(() => {
      if (cleanUps.get(channelId) === run) cleanUps.delete(channelId);
    });
    cleanUps.set(channelId, run);
  }
  async function correctAndSend() {
    setCleanUpSpent(true);
    setCleanUpNote(null);
    busyRef.current = true;
    setBusy(true);
    setCleaning(true);
    // The box may be gone before the answer comes: the words are kept first.
    stopDraftTimer();
    writeDraft();
    const original = text.trim();
    let corrected: string | null = null;
    let kept = false;
    try {
      const answer = await api.cleanUpMessage(channelId, original);
      corrected = answer.text;
      if (!corrected && answer.draft) {
        keepBack({ text: answer.draft, original, check: answer.check || [] });
        kept = true;
      }
    } catch (e) {
      const why = cleanUpFailure(e, !!editingMessage);
      // Said where they are now, if they have opened another conversation.
      if (mounted.current) setCleanUpNote(why);
      else toast.error(why);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setCleaning(false);
    }
    if (!corrected) {
      // Nothing was delivered, so the message still has its clean-up.
      if (!kept) setCleanUpSpent(false);
      refocus();
      return;
    }
    // An edit that then fails to save keeps the corrected words in the box.
    if (editingMessage) replaceText(corrected);
    await submit(corrected);
  }
  /** The corrected message, in the box and not sent, with what to look at. */
  function keepBack(waitingNow: WaitingCleanUp) {
    waitingCleanUps.set(waitingKey, waitingNow);
    if (mounted.current) {
      untouched.current = false;
      replaceText(waitingNow.text);
      return;
    }
    // They have gone elsewhere believing it sent: say so, and leave it ready.
    if (!editingMessage) {
      unsaved.current = waitingNow.text;
      writeDraft();
    }
    toast.info(
      tr(
        editingMessage
          ? "Your message was corrected but not saved. Edit it again to check it."
          : "Your message was corrected but not sent. Go back to the conversation to check it.",
      ),
    );
  }
  function putBackMyWords() {
    if (!waiting || busyRef.current) return;
    dropWaiting();
    if (!editingMessage) untouched.current = false;
    replaceText(waiting.original);
    refocus();
  }
  async function sendVoiceNote(rec: Recording) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const ext = rec.mimeType.includes("mp4")
        ? "m4a"
        : rec.mimeType.includes("ogg")
          ? "ogg"
          : "webm";
      const attachment = await api.uploadMedia(
        channelId,
        new File([rec.blob], `voice-note.${ext}`, { type: rec.mimeType }),
        {
          is_voice_note: true,
          duration_ms: rec.durationMs,
          waveform: rec.waveform,
        },
      );
      await api.postMessage(channelId, "", { attachments: [attachment] });
      onSent();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const cancelEdit = () => {
    if (busyRef.current) return;
    if (editingMessage) dropWaiting();
    onCancelEdit?.();
  };

  /*
   * The floating cluster is `fixed bottom-24 right-5` on touch, which is this
   * row's Send button — or the mic, when nothing is typed. It used to be hidden
   * on `/comms` for exactly that reason; it is not any more, so this element
   * publishes the height it needs kept clear and the cluster anchors above it.
   * See `lib/fab-floor.ts` for why it is a CSS variable and not a prop.
   */
  const rootRef = React.useRef<HTMLDivElement>(null);
  useFabFloor(rootRef);

  return (
    <div
      ref={rootRef}
      // A stable hook for the layout gate, which checks in a real browser that
      // the floating cluster ends above this element's top edge. A class-based
      // selector would go stale the first time this row is restyled, and the
      // assertion would then silently stop testing anything.
      data-composer
      className="relative max-h-[50%] shrink-0 overflow-y-auto border-t border-border bg-card"
    >
      {(editingMessage || replyTo) && (
        <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-3 py-2">
          <span className="min-w-0 flex-1 text-xs">
            <span className="block font-medium text-primary-ink">
              {tr(editingMessage ? "Editing message" : "Replying to")}{" "}
              {!editingMessage && replyTo?.sender}
            </span>
            <span className="block truncate text-muted-foreground">
              {editingMessage?.body || (replyTo?.body && messageWords(replyTo.body)) || tr("Attachment")}
            </span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={editingMessage ? cancelEdit : onCancelReply}
          >
            {tr("Cancel")}
          </Button>
        </div>
      )}
      {!editingMessage && (upload.items.length > 0 || records.length > 0) && (
        <div className="space-y-2 border-b border-border px-3 py-2">
          {/* The engine's own list: preview, 0→100%, an explicit complete, a
              retry on failure. Not re-implemented here — that is the whole
              point of the rule. */}
          <UploadList
            items={upload.items}
            onRemove={(id) => {
              if (!busyRef.current) {
                upload.remove(id);
              }
            }}
            onRetry={(id) => {
              if (!busyRef.current) upload.retry(id);
            }}
          />
          {records.map((c) => (
            <div key={`${c.kind}:${c.id}`} className="flex items-start gap-2">
              <ErpCardView card={c} className="flex-1" />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setRecords((r) =>
                    r.filter((x) => !(x.kind === c.kind && x.id === c.id)),
                  )
                }
                aria-label={tr("Remove this record")}
                className="mt-1 shrink-0 text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>
          ))}
          {failed.length > 0 && (
            <p className="text-micro text-muted-foreground">
              {tr(
                "Some files didn't upload. Retry them, or remove them to send the rest.",
              )}
            </p>
          )}
        </div>
      )}

      {linkPreview && previewHiddenFor !== linkPreview.url && (
        // One compact line above the input, WhatsApp-style — never the full
        // card. The full card used to render here and it hijacked the composer:
        // image plus title plus description pushed the text field below the
        // fold the moment a URL was typed. The strip's ✕ hides it for THIS url
        // only, and only in here — the sent message still carries its card.
        <div className="border-b border-border px-3 py-1.5">
          <LinkPreviewStrip
            preview={linkPreview}
            onDismiss={() => setPreviewHiddenFor(linkPreview.url)}
          />
        </div>
      )}

      {pickerOpen && (
        <MentionPicker
          id={pickerId}
          options={mentionList}
          active={Math.min(mentionActive, mentionList.length - 1)}
          onPick={pickMention}
          onHover={setMentionActive}
        />
      )}

      <div className="group flex items-end gap-2 px-2 py-2">
        <ComposerActions
          disabled={busy || !!editingMessage}
          onEmoji={(glyph) => insertText(glyph)}
          onFile={() => {
            setPasteMessage(null);
            fileOpenRef.current?.();
          }}
          onRecord={noRecords ? undefined : (card) => {
            setRecords((r) =>
              r.some((x) => x.kind === card.kind && x.id === card.id)
                ? r
                : [...r, card],
            );
          }}
        />
        <div className="hidden">
          <FilePicker
            variant="inline"
            openRef={fileOpenRef}
            accept={ACCEPT}
            multiple
            disabled={busy}
            label={tr("Attach a file")}
            onPick={(files) => {
              setPasteMessage(null);
              upload.pick(files);
            }}
          />
        </div>
        <div
          // Room for the clean-up button at the end of the box, kept from the
          // first letter so the words never move when it appears.
          className={`relative min-w-0 flex-1 max-sm:group-has-[[data-recording]]:hidden ${cleanUp ? "[&_.ProseMirror]:pr-12" : ""}`}
          onPaste={(e) => {
            if (busy || editingMessage) return;
            const result = pasteFileFromEvent(e, ACCEPT);
            if (result.kind === "accepted") {
              e.preventDefault();
              setPasteMessage(null);
              void upload.pick([result.file]);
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
          <MessageEditor
            reset={editorReset}
            onChange={changeText}
            onSend={() => {
              void submit();
            }}
            onEditLast={
              !editingMessage &&
              !ready.length &&
              !records.length &&
              !upload.items.length
                ? onEditLast
                : undefined
            }
            onCancel={editingMessage ? cancelEdit : undefined}
            disabled={busy}
            editorRef={editorRef}
            mention={mention}
          />
          {cleaning ? (
            <span
              role="status"
              className="absolute bottom-1 right-2 grid h-8 w-8 place-items-center text-primary-ink"
            >
              <span
                aria-hidden
                className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              <span className="sr-only">{tr("Cleaning up your message…")}</span>
            </span>
          ) : (
            cleanUp &&
            canSend &&
            !cleanUpSpent &&
            !waiting &&
            chatCleanUp.canCleanUp(text) && (
              <CleanUpButton
                editing={!!editingMessage}
                text={text}
                onConfirm={cleanUpAndSend}
                onKeepTyping={refocus}
              />
            )
          )}
        </div>
        {editingMessage ||
        text.trim() ||
        ready.length ||
        records.length ||
        uploading ? (
          <Button
            type="button"
            // Keep the caret in the box: a pressed button takes focus, and on a
            // phone that closes the keyboard only for refocus() to reopen it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              void submit();
            }}
            // While it is being cleaned up, the spinner is in the box, on the words.
            loading={busy && !cleaning}
            disabled={!canSend}
            size="sm"
            icon={null}
          >
            {tr(editingMessage ? "Save" : uploading ? "Uploading…" : "Send")}
          </Button>
        ) : (
          <VoiceRecorder onRecorded={sendVoiceNote} disabled={busy} />
        )}
      </div>
      {/* Only when a paste was refused. Two standing lines used to sit here,
          "Enter to send · Shift + Enter for a new line" and "Drop a file here
          or press Ctrl+V to attach it", under every message anyone ever wrote.
          The tenant asked for both to go (17 Nov 2026): Enter sending is what
          every chat does, and attaching is the + beside the box. */}
      {pasteMessage && (
        <p className="px-14 pb-2 text-[10px] text-destructive" role="status">
          {pasteMessage}
        </p>
      )}
      {waiting && !cleaning && (
        <CleanUpWaitingNote
          check={waiting.check}
          editing={!!editingMessage}
          disabled={busy}
          onPutBack={putBackMyWords}
        />
      )}
      {cleanUpNote && (
        <p className="px-14 pb-2 text-xs text-bad" role="alert">
          {cleanUpNote}
        </p>
      )}
    </div>
  );
}
