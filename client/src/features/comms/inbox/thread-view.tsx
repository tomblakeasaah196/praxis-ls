/**
 * One conversation, opened: every message, newest on top (MBX-02).
 *
 * ── NEWEST ON TOP, THE REST FOLDED ──────────────────────────────────────────
 *
 * Outlook's default, and the owner's choice (16 Dec 2026): the thing you came
 * for is almost always the newest email, so it is first and open, and the
 * history is one-line summaries under it, available rather than in your way.
 * It used to be oldest first, which opened a long conversation at its start.
 *
 * ── THE ORIGIN TAG IS SHOWN, NOT HIDDEN ─────────────────────────────────────
 *
 * PR-0 stamps every outbound message with where it was sent from, so a reply a
 * colleague typed on their phone appears here labelled as such. That answers
 * "did anyone reply to this?" without anyone having to ask in chat — which was
 * the actual request behind the whole origin-tagging design.
 *
 * ── HTML BODIES ARE SANITIZED ON INGEST, AND RENDERED IN A SEALED FRAME ─────
 *
 * `body-html.js` (`cleanHtml`) runs once when the message is stored, so what
 * is in the database is already safe to keep. Since 14410 it keeps the
 * sender's styling, `<style>` blocks included, which makes the second half of
 * the invariant as important as the first: `body_html` is NEVER handed to
 * `dangerouslySetInnerHTML` in the app's own document. It goes through
 * `EmailFrame`, where its CSS can only reach itself and nothing in it runs.
 */
import * as React from "react";
import { withChunkReload } from "@/lib/chunk-reload";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { MoreMenu } from "@/components/ui/more-menu";
import { SplitButton } from "@/components/ui/split-button";
import {
  ArchiveIcon,
  ForwardIcon,
  ImageIcon,
  MailIcon,
  MailOpenIcon,
  ReplyIcon,
  SparklesIcon,
} from "@/components/ui/icons";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { dateTimeFmt, fileSizeFmt } from "@/lib/format";
import { tn, tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { recordKind } from "./arrange";
import { canWriteFrom } from "./composer/can-write-from";
import { useCan } from "@/lib/route-access";
import { scrollWithinParent } from "@/lib/scroll-parent";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { Dialog } from "@/components/ui/dialog";
import { ResponsiveImage } from "@/components/ui/responsive-image";
import type { AssistTone, Attachment, CertifiedCopy, Mailbox, MailFolder, MailStream, Message, ThreadDetail } from "@/lib/mail-api";
import {
  attachmentObjectUrl,
  certifiedCopyFilename,
  downloadAttachment,
  downloadMessageSource,
  getMessageBody,
  isUnknownSender,
  listMsgAttachments,
  messageSourceText,
  remoteImageObjectUrl,
  trustImageSender,
} from "@/lib/mail-api";
import { useObjectUrl } from "../chat/use-object-url";
import { NewMessageDialog } from "./composer/new-message";
import { ThreadSummary } from "./work/assist";
import { useAutoSummary, useMailAi } from "./use-mail-ai";
import { BindingChip } from "./work/binding";
import { ConvertDialog } from "./work/convert";
import { CertifiedCopyDialog } from "./work/certified-copy";
import { VerdictBanner, VerdictIcon } from "./work/guardrails";
import {
  hasVisibleContent,
  matchInlineParts,
  referencedCids,
  remoteImageRefs,
  renderBody,
  splitQuotedHtml,
  splitQuotedText,
  styleBlocks,
} from "./message-body";
import { EmailFrame } from "./email-frame";
import type { Mailto } from "./email-doc";
import { useEmailPalette, type EmailPalette } from "./email-ink";

/**
 * A sender as the reader names them: the name their mail carried, else the
 * name our records have for the address (`from_party_name`, owner 21 Dec
 * 2026), with the address beside it. A sender the sync could not read is
 * "Unknown sender", never the placeholder it is stored under.
 */
function senderLabel(m: Pick<Message, "from_address" | "from_name" | "from_party_name">): string {
  if (isUnknownSender(m.from_address)) return m.from_name || tr("Unknown sender");
  const name = m.from_name || m.from_party_name;
  return name ? `${name} <${m.from_address}>` : m.from_address;
}

const Composer = React.lazy(withChunkReload(() => import("./composer")));

const MOVE_TO: Exclude<MailFolder, "ARCHIVE" | "SENT" | "DRAFTS">[] = ["INBOX", "SPAM", "TRASH"];
/** Whole sentences: « Déplacer vers la corbeille » is not « Déplacer vers » and « Corbeille ». */
const MOVE_LABEL = { INBOX: "Move to Inbox", SPAM: "Move to Spam", TRASH: "Move to Trash" };

/** PR-0 origin tag → what to actually show a person. */
function originNote(m: Message): string | null {
  // A draft is in Drafts and was never sent (MAI-33): it says nothing here.
  if (m.direction !== "OUT" || m.folder === "DRAFTS") return null;
  const via = String(m.sent_via || "").toUpperCase();
  if (!via || via === "PRAXIS") return null;
  return tr("Sent from another device");
}

/** Bytes → the shortest honest string. Attachment sizes are the one number in
 *  this pane a person compares at a glance ("is that the 12 MB scan?"). */
function sizeLabel(bytes?: number | null): string {
  const n = Number(bytes || 0);
  return n ? fileSizeFmt(n) : "";
}

/**
 * A message's attachments, fetched once when it is opened (audit H-2).
 *
 * Before H-2, `has_attachment` rendered a pill reading "Attachment" and that
 * was the entire feature: the product could tell you a bill of lading had
 * arrived and could not show it to you.
 *
 * Fetched lazily, per message, only when the message is expanded and only when
 * it actually has one. A thread of forty messages must not fire forty requests
 * to draw a pane where thirty-nine of them are collapsed. The one list feeds
 * both the strip and the inline images in the body, so it is fetched once.
 */
function useMessageAttachments(messageId: string, wanted: boolean) {
  const [rows, setRows] = React.useState<Attachment[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    listMsgAttachments(messageId)
      .then((r) => { if (live) setRows(r || []); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [messageId, wanted]);
  return { rows, failed };
}

/**
 * Object URLs for the inline images the body references, revoked on unmount.
 *
 * Only the parts the body actually draws are fetched, and they are fetched
 * whether or not remote images are allowed: an inline part arrived WITH the
 * message and is served from our own store, so it reports to nobody.
 */
function useInlineImages(rows: Attachment[] | null, html: string) {
  const cids = React.useMemo(() => referencedCids(html), [html]);
  const matches = React.useMemo(() => matchInlineParts(rows || [], cids), [rows, cids]);
  const [urls, setUrls] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!matches.length) {
      setUrls({});
      return undefined;
    }
    let live = true;
    const controller = new AbortController();
    const made: string[] = [];
    Promise.all(
      matches.map(({ cid, part }) =>
        attachmentObjectUrl(part.email_attachment_id, controller.signal)
          .then((url) => {
            made.push(url);
            return [cid, url] as const;
          })
          .catch(() => {
            /* @silent:parse the defined fallback: this cid stays unresolved and
               draws as the broken image it always was, without costing the
               other images in the message */
            return null;
          }),
      ),
    ).then((pairs) => {
      if (!live) return;
      setUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => p !== null)));
    });
    return () => {
      live = false;
      controller.abort();
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [matches]);

  const drawn = React.useMemo(() => new Set(matches.map((m) => m.part.email_attachment_id)), [matches]);
  return { urls, drawn };
}

/** How many remote images are fetched at once: a newsletter can carry sixty. */
const REMOTE_IMAGE_CONCURRENCY = 6;
/** Images that land within this long of each other are drawn in one redraw of the frame. */
const REMOTE_IMAGE_BATCH_MS = 150;

/**
 * Object URLs for the remote images the body draws, fetched through OUR server
 * once they are shown, and revoked on unmount.
 *
 * The reader's browser never contacts the sender: each image comes from
 * `GET /mail/thread/:id/remote-image`, which serves only a URL this message
 * references (`remote-image.service.js`). Results are drawn as they land, a
 * short batch at a time, because every change to the frame's document reloads
 * it and sixty reloads for sixty images would flicker. An image that fails
 * stays an empty box and costs the others nothing.
 */
function useRemoteImages(messageId: string, html: string, wanted: boolean) {
  const refs = React.useMemo(() => (wanted && html ? remoteImageRefs(html) : []), [wanted, html]);
  const [urls, setUrls] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    setUrls({});
    if (!refs.length) return undefined;
    let live = true;
    const controller = new AbortController();
    const made: string[] = [];
    let pending: Record<string, string> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      if (live) setUrls((prev) => ({ ...prev, ...batch }));
    };

    let next = 0;
    const worker = async () => {
      while (live && next < refs.length) {
        const url = refs[next];
        next += 1;
        try {
          const objectUrl = await remoteImageObjectUrl(messageId, url, controller.signal);
          if (!live) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          made.push(objectUrl);
          pending[url] = objectUrl;
          if (!timer) timer = setTimeout(flush, REMOTE_IMAGE_BATCH_MS);
        } catch {
          /* @silent:parse the defined fallback: an image the proxy would not
             serve (refused, gone, not an image) is dropped from the frame and
             draws as its empty box, without costing the other images */
        }
      }
    };
    for (let i = 0; i < Math.min(REMOTE_IMAGE_CONCURRENCY, refs.length); i += 1) void worker();

    return () => {
      live = false;
      controller.abort();
      if (timer) clearTimeout(timer);
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [messageId, refs]);

  return urls;
}

const isImage = (a: Attachment) => /^image\//i.test(String(a.content_type || ""));

/** An image attachment shows itself, as Outlook does, so the wrong scan is caught at a glance. */
function AttachmentThumb({ attachment }: { attachment: Attachment }) {
  const { url } = useObjectUrl((signal) => attachmentObjectUrl(attachment.email_attachment_id, signal));
  if (!url) return <span aria-hidden className="block h-16 w-24 rounded bg-muted" />;
  return (
    <ResponsiveImage
      src={url}
      alt=""
      className="h-16 w-24 rounded object-cover"
    />
  );
}

/**
 * The strip of files on a message.
 *
 * Inline images the body draws in place are not listed: they are part of the
 * message, not something the sender attached. An inline part the body does
 * NOT reference is listed, because otherwise it would be nowhere.
 *
 * A list that did not load renders as a readable line rather than an empty
 * space, because the empty space is indistinguishable from "this message has no
 * attachments". One FILE that did not open is said under the files, by its name
 * and with the reason, and the others stay where they were.
 */
function AttachmentStrip({ rows, failed, drawn }: { rows: Attachment[] | null; failed: boolean; drawn: Set<string> }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [refused, setRefused] = React.useState<{ id: string; name: string; reason: string }[]>([]);

  if (failed) {
    return (
      <p className="text-xs text-muted-foreground">
        {tr("Could not load the attachments on this message.")}
      </p>
    );
  }
  if (!rows) return <LoadingRow />;
  const files = rows.filter((a) => !drawn.has(a.email_attachment_id));
  if (!files.length) return null;

  const strip = (
    <div className="flex flex-wrap gap-1.5">
      {files.map((a) => {
        const size = sizeLabel(a.size_bytes);
        const open = () => {
          setBusy(a.email_attachment_id);
          setRefused((was) => was.filter((r) => r.id !== a.email_attachment_id));
          downloadAttachment(a.email_attachment_id, a.filename)
            .catch((e: unknown) => setRefused((was) => [
              ...was,
              { id: a.email_attachment_id, name: a.filename || tr("Attachment"), reason: e instanceof Error ? serverWords(e.message) : "" },
            ]))
            .finally(() => setBusy(null));
        };
        if (isImage(a) && Number(a.size_bytes || 0) <= 10 * 1024 * 1024) {
          return (
            <button
              key={a.email_attachment_id}
              type="button"
              disabled={busy === a.email_attachment_id}
              onClick={open}
              title={a.filename || tr("Attachment")}
              className="flex flex-col items-start gap-1 rounded-md border border-border p-1 text-left hover:bg-muted disabled:opacity-60"
            >
              <AttachmentThumb attachment={a} />
              <span className="flex max-w-[6rem] items-baseline gap-1 text-xs">
                <span className="truncate">{a.filename || tr("Attachment")}</span>
                {size && <span className="num shrink-0 text-muted-foreground">{size}</span>}
              </span>
            </button>
          );
        }
        return (
          <Button
            key={a.email_attachment_id}
            size="sm"
            variant="outline"
            disabled={busy === a.email_attachment_id}
            onClick={open}
          >
            <span className="truncate max-w-[16rem]">{a.filename || tr("Attachment")}</span>
            {size && <span className="num ml-1.5 text-xs text-muted-foreground">{size}</span>}
          </Button>
        );
      })}
    </div>
  );
  if (!refused.length) return strip;
  return (
    <div className="space-y-1.5">
      {strip}
      {refused.map((r) => (
        <p key={r.id} role="alert" className="text-xs text-destructive">
          {tv("Could not open {{name}}. {{reason}}", { name: r.name, reason: r.reason }).trim()}
        </p>
      ))}
    </div>
  );
}

/**
 * The message itself: drawn as its sender made it, images held back until
 * trusted or asked for, history folded.
 *
 * ── A SEALED FRAME, NOT THE APP'S OWN DOCUMENT ──────────────────────────────
 *
 * The pane used to hand `body_html` to `dangerouslySetInnerHTML`, inside a
 * Tailwind `prose` wrapper, so a sender's email arrived in our fonts and our
 * colours with the layout stripped (and the ingest sanitizer had already taken
 * the styling off before it was stored). Bodies now keep their CSS, and CSS
 * that shares our document can restyle or cover it, so every HTML body goes
 * through `EmailFrame`. See that file for the sandbox and its policy.
 *
 * ── LIGHT MODE IS THE ORIGINAL; DARK MODE IS RECOLOURED ─────────────────────
 *
 * Owner decision, 15 Oct 2026: follow the reader's mode, recolour like new
 * Outlook in dark, and no per-message switch. `email-dark.ts` has the rules.
 *
 * ── IMAGES ──────────────────────────────────────────────────────────────────
 *
 * Remote images stay blocked until the reader asks, unless the server says
 * this reader trusts the sender (their own list, a party we know, a saved
 * contact person, somebody this reader or this mailbox has written to, our own
 * domain, or mail we sent; never a sender who failed verification). "Always
 * Show From" is §5.6.3's per-sender switch, stored per user and withdrawn from
 * My Mailbox. Inline `cid:` and `data:` images are always drawn: they came
 * with the message.
 *
 * ── REPAIR ON OPEN ──────────────────────────────────────────────────────────
 *
 * A body stored before formatting was kept has no `body_policy`. It is drawn as
 * stored at once, the server is asked to repair it, and the repaired body
 * replaces it when it lands. A failed repair changes nothing on screen.
 */
function MessageBody({
  message,
  palette,
  attachments,
  trustedSenders,
  onTrust,
  onMailto,
  onRepaired,
}: {
  message: Message;
  palette: EmailPalette;
  attachments: Attachment[] | null;
  trustedSenders: Set<string>;
  onTrust: (sender: string) => Promise<void>;
  onMailto?: (m: Mailto) => void;
  onRepaired: (messageId: string, html: string) => void;
}) {
  const [asked, setAsked] = React.useState(false);
  const [showQuote, setShowQuote] = React.useState(false);
  const [trusting, setTrusting] = React.useState<"idle" | "busy" | "failed">("idle");
  const [repaired, setRepaired] = React.useState<string | null>(null);
  const [, setRepair] = React.useState<"idle" | "done" | "failed">("idle");

  const stored = message.body_html || "";
  const html = repaired ?? stored;
  const needsRepair = Boolean(stored) && (message.body_policy === null || message.body_policy === undefined);

  React.useEffect(() => {
    if (!needsRepair) return undefined;
    let live = true;
    getMessageBody(message.email_message_id)
      .then((r) => {
        if (!live) return;
        setRepair("done");
        if (r && r.body_html && (r.source === "recleaned" || r.source === "provider")) {
          setRepaired(r.body_html);
          onRepaired(message.email_message_id, r.body_html);
        }
      })
      // The stored body is already on screen; a repair that did not happen
      // leaves it there, which is the state the reader had before.
      .catch(() => { if (live) setRepair("failed"); });
    return () => { live = false; };
    // onRepaired is the parent's setter wrapper; re-running on its identity
    // would re-request the repair on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.email_message_id, needsRepair]);

  const sender = String(message.from_address || "").toLowerCase();
  const trust = message.image_trust;
  const held = trust?.reason === "held";
  const trusted = !held && (Boolean(trust?.trusted) || trustedSenders.has(sender));
  const showRemote = asked || trusted;

  const { urls } = useInlineImages(attachments, html);
  const remoteUrls = useRemoteImages(message.email_message_id, html, showRemote);
  const parts = React.useMemo(
    () => (html ? splitQuotedHtml(html) : splitQuotedText(message.body_text || "")),
    [html, message.body_text],
  );
  const styles = React.useMemo(() => (html ? styleBlocks(html) : ""), [html]);
  const opts = { showRemote, remoteUrls, cidUrls: urls, dark: palette.dark };
  const visible = React.useMemo(
    () => (html ? renderBody(parts.visible, opts) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, parts.visible, showRemote, remoteUrls, urls, palette],
  );
  const quoted = React.useMemo(
    () => (html && parts.quoted ? renderBody(styles + parts.quoted, opts) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, parts.quoted, styles, showRemote, remoteUrls, urls, palette],
  );

  // An empty email says so. A blank box reads as one that did not load (MLB-08).
  const blank = html ? !hasVisibleContent(parts.visible) : !(parts.visible.trim() || message.body_preview);

  const blocked = (visible?.blocked || 0) + (quoted?.blocked || 0);
  const scheme = palette.scheme;
  const who = message.direction === "OUT"
    ? tr("Your message")
    : tv("Message from {{name}}", { name: senderLabel(message) });
  // Offered for a stranger only. Mail we sent needs no trust, and a sender who
  // failed verification must not be one click from permanent trust. Nor one
  // the sync could not read: there is nobody to trust.
  const canTrust = message.direction === "IN" && !held && Boolean(sender) && !isUnknownSender(sender);

  const trustSender = () => {
    setTrusting("busy");
    onTrust(sender)
      .then(() => setTrusting("idle"))
      .catch(() => setTrusting("failed"));
  };

  return (
    <div className="space-y-2">
      {blocked > 0 && !showRemote && (
        // Named and counted. "Images blocked" with no number reads as a setting;
        // "3 images" reads as a message that has something in it. The way to
        // see them is a real button, not underlined small print: at the demo of
        // 3 Dec 2026 a signature hidden behind the old link read as a broken
        // email (B-12).
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
          <span className="min-w-0 flex-1">
            {held
              ? tr("Images are held back: this sender could not be verified.")
              : blocked === 1
                ? tr("One image was not loaded. Remote images can tell the sender you opened this.")
                : `${blocked} ${tr("images were not loaded. Remote images can tell the sender you opened this.")}`}
            {trusting === "failed" && <span className="block">{tr("Could not remember this sender. Try again.")}</span>}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" icon={<ImageIcon width={16} height={16} />} onClick={() => setAsked(true)}>
              {tr("Show Images")}
            </Button>
            {canTrust && (
              <Button size="sm" variant="ghost" loading={trusting === "busy"} onClick={trustSender}>
                {tv("Always Show From {{sender}}", { sender: message.from_address })}
              </Button>
            )}
          </span>
        </div>
      )}

      {blank ? (
        <p className="text-sm text-muted-foreground">{tr("No text")}</p>
      ) : visible ? (
        <EmailFrame
          html={visible.html}
          title={who}
          ink={palette.ink}
          scheme={scheme}
          onMailto={onMailto}
        />
      ) : (
        <div className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">
          {parts.visible || message.body_preview}
        </div>
      )}

      {parts.quoted && (
        <div>
          {/* The ellipsis every mail client uses, because everybody already
              knows what it means. Folded, never dropped: this is the record of
              who said what, and it stays one click away. */}
          <button
            type="button"
            onClick={() => setShowQuote((v) => !v)}
            aria-expanded={showQuote}
            className="rounded border border-border px-2 py-0.5 text-xs leading-none text-muted-foreground hover:bg-muted hover:text-foreground"
            title={showQuote ? tr("Hide the earlier messages") : tr("Show the earlier messages")}
          >
            {showQuote ? tr("Hide earlier messages") : "···"}
          </button>
          {showQuote && (
            quoted ? (
              <div className="mt-2 border-l-2 border-border pl-3">
                <EmailFrame
                  html={quoted.html}
                  title={tr("Earlier messages")}
                          ink={palette.ink}
                  scheme={scheme}
                  onMailto={onMailto}
                />
              </div>
            ) : (
              <div className="mt-2 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {parts.quoted}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

/**
 * View source: the message exactly as the mail server holds it.
 *
 * Read from the provider each time, never stored (see body.service). Shown as
 * text with a size limit, because a message with a 20 MB attachment is 27 MB of
 * base64 and a `<pre>` of that hangs the tab; the download has all of it.
 */
const SOURCE_SHOWN = 2 * 1024 * 1024;

function SourceDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const filename = emlName(message.subject);

  React.useEffect(() => {
    const controller = new AbortController();
    messageSourceText(message.email_message_id, controller.signal)
      .then(setText)
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const status = (e as { status?: number } | null)?.status;
        setError(status === 404
          ? tr("The mail server no longer has the original of this message.")
          : tr("Could not load the original of this message."));
      });
    return () => controller.abort();
  }, [message.email_message_id]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Message Source")}
      size="wide"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{tr("Close")}</Button>
          <Button
            disabled={!text}
            onClick={() => { downloadMessageSource(message.email_message_id, filename).catch(() => setError(tr("Could not load the original of this message."))); }}
          >
            {tr("Download Original")}
          </Button>
        </>
      }
    >
      {error ? (
        <ErrorState message={error} />
      ) : text === null ? (
        <LoadingRow label={tr("Loading the original…")} />
      ) : (
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">
          {text.length > SOURCE_SHOWN ? text.slice(0, SOURCE_SHOWN) : text}
        </pre>
      )}
    </Dialog>
  );
}

/** The downloaded original's name: the subject, folded to what a file system accepts. */
function emlName(subject?: string | null): string {
  const base = String(subject || "")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${base || "message"}.eml`;
}

/** The server's own thresholds (assist.service): it has the last word on both. */
const SUMMARY_FROM = 5;
const LONG_EMAIL = 1800;

const NO_NAMES: Record<string, string> = {};

/** How many people a line names before the rest go behind "+7 more". */
const PEOPLE_SHOWN = 5;

/**
 * To, Cc and Bcc, under the sender (MAI-01, 22/12/2026): "the CEO must see who
 * else received it". By name where one is known, with the address on hover, and
 * by address where none is. One line each, so forty people copied do not push
 * the email off the screen.
 */
function PeopleLine({ label, people, names }: { label: string; people: string[]; names: Record<string, string> }) {
  const [all, setAll] = React.useState(false);
  if (!people.length) return null;
  const shown = all ? people : people.slice(0, PEOPLE_SHOWN);
  const rest = people.length - shown.length;
  return (
    <p className="break-words text-xs text-muted-foreground">
      <span className="font-medium">{`${tv("{{label}}:", { label })} `}</span>
      {shown.map((address, i) => (
        <span key={address} title={address} className="text-foreground">
          {`${names[address.toLowerCase()] || address}${i < shown.length - 1 ? ", " : ""}`}
        </span>
      ))}
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="ml-1 rounded font-medium text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {tn(rest, "+1 more", "+{{n}} more")}
        </button>
      )}
    </p>
  );
}

/** At most this many unread emails open together when a conversation opens. */
const OPEN_UNREAD_MAX = 3;

function MessageBlock({
  message,
  defaultOpen,
  repairedHtml,
  names,
  palette,
  trustedSenders,
  onTrust,
  onMailto,
  onCertify,
  onRepaired,
}: {
  message: Message;
  /** The name behind each address of the conversation. */
  names: Record<string, string>;
  defaultOpen: boolean;
  /** The body as repaired on open, once it has landed; decides which inline parts the body draws. */
  repairedHtml?: string;
  palette: EmailPalette;
  trustedSenders: Set<string>;
  onTrust: (sender: string) => Promise<void>;
  onMailto?: (m: Mailto) => void;
  /** Make a certified copy of this email. Absent without Export on Mail. */
  onCertify?: (messageId: string) => void;
  onRepaired: (messageId: string, html: string) => void;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [source, setSource] = React.useState(false);
  const origin = originNote(message);
  // Same reasoning as counterparties() in thread-list: guard the shape rather
  // than trust it, because the cost of being wrong here is the whole screen.
  const to = Array.isArray(message.to_address) ? message.to_address : [];
  const cc = Array.isArray(message.cc_address) ? message.cc_address : [];
  const bcc = Array.isArray(message.bcc_address) ? message.bcc_address : [];
  // Who sent it, on both sides: which colleague wrote from the shared mailbox is
  // the question the tenant asked of the sent ones. Who received it is under it.
  const who = tv("From {{name}}", {
    name: message.direction === "OUT" && message.origin_user_name
      ? `${message.origin_user_name} <${message.from_address}>`
      : senderLabel(message),
  });

  // Wanted for the strip AND for inline images, which can exist on a message
  // whose only "attachments" are the pictures in its signature. Read off the
  // repaired body when there is one: a pre-14410 IMAP body lost its `cid:`
  // references, and only the repaired copy says which parts it draws.
  const bodyHtml = repairedHtml || message.body_html || "";
  const wantsParts = open && (message.has_attachment || /cid:/i.test(bodyHtml));
  const { rows, failed } = useMessageAttachments(message.email_message_id, wantsParts);
  const drawn = React.useMemo(
    () => new Set(matchInlineParts(rows || [], referencedCids(bodyHtml)).map((m) => m.part.email_attachment_id)),
    [rows, bodyHtml],
  );

  return (
    <article
      className={cn(
        "min-w-0 rounded-lg border border-border",
        message.is_read ? "bg-card/40" : "bg-card",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium">{who}</span>
            {message.direction === "IN" && <VerdictIcon verdict={message.auth_verdict} />}
          </span>
          {!open && (
            <span className="block truncate text-xs text-muted-foreground">
              {message.body_preview || "—"}
            </span>
          )}
        </span>
        <span className="num shrink-0 text-xs text-muted-foreground">
          {dateTimeFmt(message.received_at)}
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-border px-3 py-2">
          {/* ONE row: who was copied on the left, the message menu on the
              right. This used to be a row of four pills with the Cc line under
              it. Sent or Received is the "To" or "From" two lines up, the
              folder is the row selected in the rail, the attachment is the
              strip below and the sender check is the banner below that: each
              pill repeated something already on screen. The one that stays is
              the one that says something new. */}
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 space-y-1 pt-2">
              {origin && <Pill tone="warn">{origin}</Pill>}
              <PeopleLine label={tr("To")} people={to} names={names} />
              <PeopleLine label={tr("Cc")} people={cc} names={names} />
              <PeopleLine label={tr("Bcc")} people={bcc} names={names} />
            </div>
            {/* Outlook's "View message source" and Gmail's "Show original":
                the message as the server holds it, read live, never stored. */}
            <MoreMenu label={tr("Message actions")} className="shrink-0">
              <DropdownItem onSelect={() => setSource(true)}>{tr("Message Source")}</DropdownItem>
              <DropdownItem
                onSelect={() => { downloadMessageSource(message.email_message_id, emlName(message.subject)).catch(() => setSource(true)); }}
              >
                {tr("Download Original")}
              </DropdownItem>
              {onCertify && (
                <DropdownItem onSelect={() => onCertify(message.email_message_id)}>{tr("Make a Certified Copy")}</DropdownItem>
              )}
            </MoreMenu>
          </div>

          {message.has_attachment && <AttachmentStrip rows={rows} failed={failed} drawn={drawn} />}

          <VerdictBanner
            verdict={message.auth_verdict}
            detail={
              typeof message.auth_detail?.reason === "string"
                ? serverWords(message.auth_detail.reason)
                : null
            }
          />
          <MessageBody
            message={message}
            palette={palette}
            attachments={rows}
            trustedSenders={trustedSenders}
            onTrust={onTrust}
            onMailto={onMailto}
            onRepaired={onRepaired}
          />
        </div>
      )}
      {source && <SourceDialog message={message} onClose={() => setSource(false)} />}
    </article>
  );
}

/** A square icon button on the conversation strip: named, with a tooltip,
 *  and the same 36px as the split button beside it. */
function StripIcon({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors",
        "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-50",
      )}
    >
      {children}
    </button>
  );
}

/** Reply All: the reply arrow, doubled. */
function ReplyAllGlyph() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 17 3 12l5-5" />
      <path d="M13 17 8 12l5-5" />
      <path d="M22 18v-2a4 4 0 0 0-4-4H8" />
    </svg>
  );
}

export function ThreadView({
  thread,
  loading,
  error,
  folder,
  onMove,
  onStream,
  onToggleRead,
  onDelete,
  onReplied,
  onLinked,
  followUp = false,
  onFollowUpStarted,
  mailboxes = [],
  busy,
}: {
  thread: ThreadDetail | null;
  loading: boolean;
  error?: string | null;
  /**
   * Which folder is being read. Decides whether Archive and each "Move to" are
   * offered — moving a conversation to the folder it is already in is a no-op
   * dressed as an action, which is the rule `ThreadList`'s BULK list already
   * applies to the same four verbs. Undefined while reading a saved view,
   * which cuts across folders: everything is then offered, because there is no
   * current folder for anything to be a no-op in.
   */
  folder?: MailFolder;
  onMove: (folder: MailFolder) => void;
  onStream: (stream: MailStream) => void;
  onToggleRead: (read: boolean) => void;
  /**
   * Delete this conversation for ever. Absent = not offered.
   *
   * Only supplied while reading Trash or Spam, where "move to Trash" is a
   * no-op and permanent deletion is the only remaining thing to want. The
   * server is retention-aware — anything sealed into `email_archive` is kept
   * and counted — so the caller reports what actually happened rather than
   * assuming a success.
   */
  onDelete?: () => void;
  /** Kept for the callers: the sheet that holds this pane on a phone owns
   *  closing it now, so the pane itself draws no Close. */
  onClose?: () => void;
  /** Called once a reply is accepted into the send queue, so the list refreshes. */
  onReplied?: () => void;
  /**
   * The conversation was linked to a record, unlinked, or turned into one.
   * Reloads the thread AND the list, because the linked-record pill is drawn
   * in both.
   */
  onLinked?: () => void;
  /** Opened from the 48-hour reminder: start a reply with the follow-up drafted. */
  followUp?: boolean;
  onFollowUpStarted?: () => void;
  /** The reader's mailboxes, so a reply can leave from another one (MAI-14). */
  mailboxes?: Mailbox[];
  busy: boolean;
}) {
  // Declared before the early returns below, because hooks cannot be conditional.
  // MOD-72: a reply or forward is `create` (POST /mail/thread/:id/reply,
  // /mail/send); deleting for ever is `delete` (DELETE /mail/threads/:id).
  const can = useCan("MOD-72");
  // Summarise is drawn only while the tenant's Mail AI is on (audit M4).
  const mailAi = useMailAi();
  const autoSummary = useAutoSummary();
  const [replying, setReplying] = React.useState<null | "REPLY" | "REPLY_ALL" | "FORWARD">(null);
  // The tone the assistant drafts in as soon as the composer opens; none, usually.
  const [draftAs, setDraftAs] = React.useState<AssistTone | null>(null);
  React.useEffect(() => { setReplying(null); setDraftAs(null); }, [thread?.email_thread_id]);
  const mayWrite = can("create");
  React.useEffect(() => {
    if (!followUp || !thread?.email_thread_id || !mayWrite) return;
    setDraftAs("followup");
    setReplying("REPLY");
    onFollowUpStarted?.();
  }, [followUp, thread?.email_thread_id, mayWrite, onFollowUpStarted]);

  /* Opening Reply brings the composer into view. It lives at the top of the
   * scrolling correspondence (see the note where it renders), and a reader
   * who scrolled down to an older email would not see it open. Its wrapper
   * exists before the lazy composer resolves, and growing downward does not
   * move its top, so one scroll on open is enough. */
  const composerRef = React.useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  React.useEffect(() => {
    if (!replying || !composerRef.current) return;
    // Only the pane that scrolls: scrollIntoView also moved the list beside it.
    scrollWithinParent(composerRef.current, { gap: 12, behavior: reducedMotion ? "auto" : "smooth" });
  }, [replying, reducedMotion]);

  /* ── WHAT IS LEFT OF THE WORK PANEL (tenant review, 16 Nov 2026) ───────────
   *
   * There was a 22rem column beside every conversation: claim, assign, status,
   * snooze, a record with six tabs, action cards, document filing, team notes
   * and sharing. The review kept two things out of it and asked for the rest
   * off the screen: linking a conversation to a file or a client, and the
   * summary. Neither needs a column. Linking is two items in the `⋯` menu and
   * a dialog; the summary is one button and a block above the messages. All
   * three are per-conversation, so they reset when the conversation changes. */
  const [linking, setLinking] = React.useState(false);
  const [converting, setConverting] = React.useState(false);
  // A certified copy of the emails: of the whole conversation ("all"), or of
  // the one whose menu it was asked from. `sending` is the copy being emailed.
  const [certifying, setCertifying] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState<CertifiedCopy | null>(null);
  /* The summary of a long conversation is there when it opens (MAI-11, the
   * owner's choice of 23/12/2026); on a short one it is a button. `null` is
   * "nobody has said": pressing Summarise or Hide decides for this one. */
  const [summaryChoice, setSummaryChoice] = React.useState<boolean | null>(null);
  // Is it on screen? Summarise is greyed only then: one that opened by itself and
  // had nothing to say used to grey the button that would have said why (MAI-16).
  const [summaryShown, setSummaryShown] = React.useState(false);
  React.useEffect(() => {
    setLinking(false);
    setConverting(false);
    setCertifying(null);
    setSending(null);
    setSummaryChoice(null);
  }, [thread?.email_thread_id]);

  // The colours every message frame is drawn against, read once per theme.
  const palette = useEmailPalette();

  // Senders trusted from THIS pane, so "Always Show From…" on one message
  // shows the images on every other message from them without a reload. The
  // server's own stamp (`image_trust`) covers the rest on the next open.
  const [trustedSenders, setTrustedSenders] = React.useState<Set<string>>(() => new Set());
  // Bodies repaired on open, so Reply quotes the sender's formatting rather
  // than the flattened copy the thread was loaded with.
  const [repaired, setRepaired] = React.useState<Record<string, string>>({});
  // A `mailto:` clicked inside a message, opened in the Praxis composer.
  const [mailto, setMailto] = React.useState<Mailto | null>(null);
  React.useEffect(() => {
    setTrustedSenders(new Set());
    setRepaired({});
    setMailto(null);
  }, [thread?.email_thread_id]);

  const onTrust = React.useCallback(async (sender: string) => {
    await trustImageSender(sender);
    setTrustedSenders((prev) => new Set(prev).add(sender));
  }, []);
  const onRepaired = React.useCallback((id: string, html: string) => {
    setRepaired((prev) => ({ ...prev, [id]: html }));
  }, []);

  if (error) return <ErrorState message={error} />;
  if (loading && !thread) return <LoadingRow label={tr("Opening conversation…")} />;
  if (!thread) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <p className="max-w-reading text-sm text-muted-foreground">
          {tr("Choose a conversation to read it.")}
        </p>
      </div>
    );
  }

  const messages = thread.messages || [];
  const lastIndex = messages.length - 1;
  // A notice is never worth a model call: a robot wrote it and nobody answers.
  const long = thread.stream !== "SYSTEM"
    && (messages.length >= SUMMARY_FROM || messages.some((m) => String(m.body_text || "").length > LONG_EMAIL));
  // By itself only while the company has that switched on (MLB-06, AI Settings).
  const summarising = summaryChoice ?? (long && autoSummary);
  /* NEWEST ON TOP (MBX-02, owner decision 16 Dec 2026), Outlook's default. A
   * long conversation used to open at its oldest email, and the one that
   * mattered was forty scrolls down. The newest is open; so is the run of
   * unread mail above the last one the reader opened, up to a few, so two
   * replies that came in together are both read. Everything older is a
   * one-line summary that opens on a click. `messages` stays in date order:
   * who a reply goes to and what it quotes are read from it. */
  const newestFirst = [...messages].reverse();
  const unreadRun = newestFirst.findIndex((m) => m.is_read);
  const opened = Math.max(1, Math.min(OPEN_UNREAD_MAX, unreadRun === -1 ? newestFirst.length : unreadRun));

  // Who a reply goes to: the last INBOUND sender, not simply the last message.
  // Replying to your own last message would address the mail to yourself. A
  // sender the sync could not read leaves To empty for the reader to fill,
  // rather than addressing the reply to the placeholder.
  const lastInbound = [...messages].reverse().find((m) => m.direction === "IN");
  const replyTo = lastInbound
    ? (isUnknownSender(lastInbound.from_address) ? [] : [lastInbound.from_address])
    : (messages[lastIndex]?.to_address || []);

  /* ── REPLY ALL, and the one address it must never carry ───────────────────
   *
   * Everyone who was on the last inbound message, minus the people already in
   * To, and minus OUR OWN MAILBOX. Leaving ourselves in the Cc of our own reply
   * is the classic reply-all defect: every answer lands back in the inbox it
   * was sent from, the thread doubles, and the unread count is permanently
   * wrong. `mailbox_address` is the one address on the thread that is
   * definitionally us.
   *
   * Compared lower-cased because an address is case-insensitive in its domain
   * and, in practice, everywhere — a Cc reading `Ops@maersk.com` beside a To of
   * `ops@maersk.com` is one recipient, not two, and sending to both is how a
   * counterparty gets the same mail twice.
   */
  const mine = String(thread.mailbox_address || "").toLowerCase();
  // Every mailbox a reply may leave from; the one that received the email stays
  // in the list whatever its state, as the one it leaves from unless changed.
  const senders = mailboxes.filter((m) => canWriteFrom(m) || m.email_connection_id === thread.email_connection_id);
  const source = lastInbound || messages[lastIndex] || null;
  const replyAllCc = (() => {
    const seen = new Set([mine, ...replyTo.map((a) => a.toLowerCase())]);
    const out: string[] = [];
    for (const a of [
      ...(Array.isArray(source?.to_address) ? source.to_address : []),
      ...(Array.isArray(source?.cc_address) ? source.cc_address : []),
    ]) {
      const k = String(a).toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(a);
    }
    return out;
  })();

  /* A FORWARD carries the message, not the conversation's recipients: the whole
   * point is that it goes to somebody who was not on it. So To starts empty and
   * the operator types who — and the quoted body below is what they are
   * actually sending. Prefixing Fwd: only when it is not already there keeps a
   * twice-forwarded subject from reading "Fwd: Fwd: Fwd:". */
  const subj = thread.subject || "";
  const replySubject = /^re:/i.test(subj) ? subj : `Re: ${subj}`.trim();
  const forwardSubject = /^fwd?:/i.test(subj) ? subj : `Fwd: ${subj}`.trim();

  return (
    /* `h-full`: the last link in the height chain — see inbox/index.tsx and the
       note on ThreadList's root. */
    <div className="flex h-full min-h-0 flex-col">
      {/* ── THE COMMAND STRIP ───────────────────────────────────────────────
       *
       * One compact row holding the four things a reader does to the
       * conversation in front of them, with the rest behind `⋯`.
       *
       * WHAT IT REPLACES. A wrapping row of two buttons and two bare
       * `<select>`s — "Move to…" and "Label…" as placeholder options — mixed in
       * with "This is a person", a full sentence on a button. Six controls of
       * four different shapes, wrapping to three rows at the widths a split
       * reading pane actually gets, above a header that spent `space-y-2` and
       * `py-3` on two lines of text.
       *
       * REPLY IS HERE, NOT ONLY IN THE FOOTER. Reply, Reply all and Forward
       * were the footer's whole contents, which was defensible while the footer
       * was pinned and is the convention Gmail uses — except the footer was
       * never pinned, because nothing on this screen had a height (see
       * inbox/index.tsx). On a forty-message thread the reply buttons sat
       * forty messages down a scrolling page. The footer still holds the
       * composer, and it no longer holds a second copy of these three buttons.
       *
       * ARCHIVE IS NEW HERE AND IS THE POINT OF THE STRIP. It is the most-used
       * triage verb in any mail client and the open conversation had no way to
       * reach it: you closed the thread, found its row again, ticked its
       * checkbox and pressed the bulk Archive. It is hidden while reading the
       * Archive, where it is a no-op dressed as an action — the same rule
       * `ThreadList`'s BULK filter already applies.
       */}
      <header className="shrink-0 border-b border-border px-4 py-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">
              {thread.subject || tr("(no subject)")}
            </h2>
            <p className="num truncate text-xs text-muted-foreground">
              {(Array.isArray(thread.participants) ? thread.participants : []).join(", ")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {thread.entity_ref && (
              <span title={thread.entity_label || undefined}>
                <Pill tone="blue">{thread.entity_label || tr(recordKind(thread.entity_ref))}</Pill>
              </span>
            )}
            {/* No Close here. Below `lg` the pane is a sheet with its own ✕
                in its title bar, and a second "Close" one line down spent
                the subject's width on a word (27 Nov 2026). */}
          </div>
        </div>

        {/* ONE row at every width (27 Nov 2026). Reply is a split button with
            Reply All and Forward behind its ▾, and the three triage verbs are
            icons. As six labelled buttons the strip wrapped to two or three
            rows on a phone, above the message it was about. Each icon carries
            its name in `aria-label` and `title`, so it is never the glyph
            alone. */}
        <div className="mt-2 flex items-center gap-1.5">
          {can("create") && (
          <>
          <SplitButton
            label={tr("Reply")}
            icon={<ReplyIcon width={16} height={16} />}
            onClick={() => setReplying("REPLY")}
            menuLabel={tr("More reply options")}
          >
            {/* Offered only when there IS somebody else on it. A "Reply all"
                that produces the same message as "Reply" is an item that
                teaches people the two are interchangeable, and then they use
                it on the thread where they are not. */}
            {replyAllCc.length > 0 && (
              <DropdownItem onSelect={() => setReplying("REPLY_ALL")}>
                <ReplyAllGlyph />
                <span className="min-w-0">
                  <span className="block">{tv("Reply All ({{n}})", { n: replyAllCc.length + replyTo.length })}</span>
                  <span className="num block truncate text-xs text-muted-foreground">
                    {tv("Also copies {{addresses}}", { addresses: replyAllCc.join(", ") })}
                  </span>
                </span>
              </DropdownItem>
            )}
            <DropdownItem onSelect={() => setReplying("FORWARD")}>
              <ForwardIcon width={16} height={16} />
              {tr("Forward")}
            </DropdownItem>
          </SplitButton>

          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />
          </>
          )}

          {/* Archive, Move and Notices are POST /mail/threads/:id/move|stream,
              MOD-72 `edit`. Mark Read is the reader's own state and is allowed
              at `view` (audit M3), so it is drawn for every reader. */}
          {can("edit") && folder !== "ARCHIVE" && (
            <StripIcon
              label={tr("Archive")}
              disabled={busy}
              onClick={() => onMove("ARCHIVE")}
            >
              <ArchiveIcon width={18} height={18} />
            </StripIcon>
          )}
          <StripIcon
            label={thread.unread_count > 0 ? tr("Mark Read") : tr("Mark Unread")}
            disabled={busy}
            onClick={() => onToggleRead(thread.unread_count > 0)}
          >
            {thread.unread_count > 0
              ? <MailOpenIcon width={18} height={18} />
              : <MailIcon width={18} height={18} />}
          </StripIcon>
          {mailAi && (
            <StripIcon
              label={tr("Summarise")}
              disabled={summarising && (summaryChoice === true || summaryShown)}
              onClick={() => setSummaryChoice(true)}
            >
              <SparklesIcon width={18} height={18} />
            </StripIcon>
          )}

          {/* Everything a reader does once in a while, most-used first and the
              irreversible one last behind a separator — more-menu.tsx's own
              rule. The two `<select>`s became real menu items: a placeholder
              option is not a label, and "Move to…" announced as the control's
              value rather than its purpose. */}
          {(can("edit") || can("export") || (!thread.entity_ref && can("create")) || (onDelete && can("delete"))) && (
          <MoreMenu label={tr("Conversation actions")} className="ml-auto" disabled={busy}>
            {can("edit") && (
              <>
                {/* Archive has its own button on the strip, so it is not offered
                    a second time here. */}
                {MOVE_TO.filter((f) => f !== folder).map((f) => (
                  <DropdownItem key={f} onSelect={() => onMove(f)}>
                    {tr(MOVE_LABEL[f])}
                  </DropdownItem>
                ))}
                <DropdownSeparator />
                <DropdownItem
                  onSelect={() => onStream(thread.stream === "SYSTEM" ? "HUMAN" : "SYSTEM")}
                >
                  {thread.stream === "SYSTEM"
                    ? tr("Not a notice: move to Inbox")
                    : tr("Move to Notices")}
                </DropdownItem>
                {/* Linking is MOD-72 `edit`; turning a thread into a record starts
                    with POST /mail/threads/:id/convert, MOD-72 `create`. */}
                <DropdownSeparator />
                <DropdownItem onSelect={() => setLinking(true)}>
                  {thread.entity_ref ? tr("Change the Linked Record") : tr("Link to a File or Client")}
                </DropdownItem>
              </>
            )}
            {!thread.entity_ref && can("create") && (
              <DropdownItem onSelect={() => setConverting(true)}>
                {tr("Turn Into a Record")}
              </DropdownItem>
            )}
            {can("export") && (
              <DropdownItem onSelect={() => setCertifying("all")}>
                {tr("Make a Certified Copy")}
              </DropdownItem>
            )}
            {onDelete && can("delete") && (
              <>
                {(can("edit") || can("export") || (!thread.entity_ref && can("create"))) && <DropdownSeparator />}
                <DropdownItem destructive onSelect={onDelete}>
                  {tr("Delete for ever")}
                </DropdownItem>
              </>
            )}
          </MoreMenu>
          )}
        </div>

        {/* WHY the classifier put this here, in words. A verdict without a
            reason is one people learn to distrust, and the control that
            overrides it is one item down the `⋯` menu. */}
        {thread.stream === "SYSTEM" && thread.stream_reason && (
          <p className="mt-2 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
            {tv("Filed as a notice: {{reason}}", { reason: serverWords(thread.stream_reason) })}
          </p>
        )}
      </header>

      <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto p-3">
        {/* Written once and kept: opening the conversation again reads the saved
            one, so a long exchange costs one model call and not one per
            reader. `key`, so the next conversation never shows this one's. */}
        {summarising && mailAi && (
          <ThreadSummary
            key={thread.email_thread_id}
            threadId={thread.email_thread_id}
            auto={summaryChoice === null}
            onShown={setSummaryShown}
            onClose={() => setSummaryChoice(false)}
          />
        )}
        {/* THE COMPOSER SITS ABOVE THE NEWEST EMAIL (16 Dec 2026), where the
            reader already is, as Outlook places it with newest on top. Before
            that it sat at the end of the list, under the newest email.

            THE COMPOSER SCROLLS WITH THE CONVERSATION (30 Nov 2026). It was a
            `shrink-0` footer under this list. From `lg` up the page itself does
            not scroll (see inbox/index.tsx), and a reply composer is taller
            than a laptop's reading pane: the editor alone is 14.4rem. So the
            footer took the whole pane, the correspondence shrank to a sliver,
            Send was clipped off the bottom and nothing anywhere could scroll.
            Inside the list, the one scrollbar reaches every part of it at any
            window height. Loaded lazily:
            TipTap and ProseMirror are ~150 kB gzipped and most of the time
            somebody is reading, not writing (see vite.config.ts). */}
        {replying && can("create") && (
          <div ref={composerRef} className="pt-1">
            <React.Suspense fallback={<LoadingRow label={tr("Opening the composer…")} />}>
              <Composer
                // Remounted when the mode changes, so switching from Reply to
                // Reply all actually re-seeds the recipients. `initialTo` is read
                // once, on mount — without the key, the second choice would open
                // the first choice's composer and quietly lose the Cc.
                key={replying}
                connectionId={thread.email_connection_id}
                mailboxes={senders}
                mailboxKind={thread.mailbox_kind || null}
                threadId={thread.email_thread_id}
                replyToMessageId={messages[lastIndex]?.email_message_id || null}
                kind={replying}
                initialTo={replying === "FORWARD" ? [] : replyTo}
                initialCc={replying === "REPLY_ALL" ? replyAllCc : []}
                initialSubject={replying === "FORWARD" ? forwardSubject : replySubject}
                quotedHtml={
                  (messages[lastIndex] && repaired[messages[lastIndex].email_message_id])
                  || messages[lastIndex]?.body_html
                  || null
                }
                quotedText={messages[lastIndex]?.body_text || null}
                entityRef={thread.entity_ref || null}
                draftAs={draftAs}
                onClose={() => { setReplying(null); setDraftAs(null); }}
                onSent={onReplied}
                onDiscarded={onReplied}
              />
            </React.Suspense>
          </div>
        )}
        {newestFirst.map((m, i) => (
          <MessageBlock
            key={m.email_message_id}
            message={m}
            defaultOpen={i < opened}
            repairedHtml={repaired[m.email_message_id]}
            names={thread.names || NO_NAMES}
            palette={palette}
            trustedSenders={trustedSenders}
            onTrust={onTrust}
            // A `mailto:` opens the composer, which is `create`. A reader
            // without it is not offered a composer they cannot send from (M12).
            onMailto={can("create") ? setMailto : undefined}
            onCertify={can("export") ? setCertifying : undefined}
            onRepaired={onRepaired}
          />
        ))}
      </div>

      {linking && (
        <Dialog
          open
          onClose={() => setLinking(false)}
          title={thread.entity_ref ? tr("Change the Linked Record") : tr("Link to a File or Client")}
          footer={<Button variant="outline" onClick={() => setLinking(false)}>{tr("Close")}</Button>}
        >
          <BindingChip
            threadId={thread.email_thread_id}
            entityRef={thread.entity_ref || null}
            entityLabel={thread.entity_label}
            onChanged={onLinked || (() => {})}
            startOpen={!thread.entity_ref}
          />
        </Dialog>
      )}
      {converting && (
        <ConvertDialog
          threadId={thread.email_thread_id}
          onClose={() => setConverting(false)}
          onConverted={onLinked || (() => {})}
        />
      )}

      {certifying && can("export") && (
        <CertifiedCopyDialog
          threadId={thread.email_thread_id}
          messages={messages}
          startWith={certifying === "all" ? null : certifying}
          onClose={() => setCertifying(null)}
          onSend={(copy) => { setCertifying(null); setSending(copy); }}
        />
      )}
      {sending?.document_vault_id && (
        <NewMessageDialog
          open
          title={tr("Send by Email")}
          onClose={() => setSending(null)}
          onSent={() => setSending(null)}
          subject={certifiedCopyFilename(sending).replace(/\.pdf$/, "")}
          vaultAttachments={[{ vault_id: sending.document_vault_id, filename: certifiedCopyFilename(sending) }]}
          entityRef={thread.entity_ref || null}
          connectionId={thread.email_connection_id}
        />
      )}

      {/* A `mailto:` link inside a message, as Outlook and Gmail handle one:
          their own composer, from the mailbox this conversation is on. */}
      {mailto && can("create") && (
        <NewMessageDialog
          open
          onClose={() => setMailto(null)}
          onSent={() => setMailto(null)}
          to={mailto.to}
          cc={mailto.cc}
          subject={mailto.subject}
          bodyText={mailto.body}
          connectionId={thread.email_connection_id}
        />
      )}

    </div>
  );
}
