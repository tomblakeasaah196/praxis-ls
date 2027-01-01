/**
 * The Emails tab of a company (LED-03, 22/12/2026).
 *
 * "Every email with this prospect, on the lead." Whichever of our mailboxes a
 * conversation is in, whoever may open the lead reads it here: who wrote, to
 * whom, the text and the files. Answering stays with the people who have that
 * mailbox, so they get Open in Mail and the others are told which mailbox it is.
 *
 * ── A FILE GOES ONTO THE REQUEST FROM HERE (LED-06) ─────────────────────────
 *
 * The packing list a client sent is one of the request's documents. One tap
 * puts it there, on the request it is for; the file is linked, never copied.
 *
 * ── THE PICTURES, AS IN MAIL (LED-13) ───────────────────────────────────────
 *
 * A picture that came with the email is drawn. One on somebody's website waits
 * for Show Images, unless Mail would show it at once for this sender; our server
 * fetches it, through the lead, so a reader with no mailbox sees it too and the
 * sender does not learn who opened the lead.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import {
  downloadLeadMailFile,
  fetchLeadMail,
  fileMailOnRequest,
  leadMailImage,
  leadMailPart,
  type LeadMailDetail,
  type LeadMailMessage,
  type LeadMailThread,
  type RequestCard,
} from "@/lib/lead-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownMenu } from "@/components/ui/dropdown-menu";
import { ChevronIcon, PaperclipIcon } from "@/components/ui/icons";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { EmailFrame } from "@/features/comms/inbox/email-frame";
import { useEmailPalette } from "@/features/comms/inbox/email-ink";
import { ImagesHeld } from "@/features/comms/inbox/images-held";
import { renderBody, splitQuotedHtml, splitQuotedText } from "@/features/comms/inbox/message-body";
import { useInlineImages, useRemoteImages } from "@/features/comms/inbox/use-mail-images";

type Filing = { requests: RequestCard[]; canFile: boolean };

const Retry = ({ onClick }: { onClick: () => void }) => (
  <Button size="sm" variant="outline" onClick={onClick}>{tr("Try Again")}</Button>
);

const requestName = (r: RequestCard) => r.public_ref || r.title || tr("Request");

function Attachment({ leadId, file, filing }: { leadId: string; file: LeadMailMessage["attachments"][number]; filing: Filing }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<"open" | "file" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const name = file.filename || tr("Document");

  const act = async (what: "open" | "file", run: () => Promise<unknown>, done?: string) => {
    setBusy(what);
    setError(null);
    try {
      await run();
      if (done) toast.success(done);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const fileOn = (r: RequestCard) =>
    void act("file", () => fileMailOnRequest(r.quote_request_id, file.email_attachment_id), tv("Filed on {{request}}.", { request: requestName(r) }));

  return (
    <li className="space-y-1">
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={busy === "open"} onClick={() => void act("open", () => downloadLeadMailFile(leadId, file.email_attachment_id, name))}>
          <PaperclipIcon width={14} height={14} />
          <span className="max-w-[16rem] truncate">{name}</span>
        </Button>
        {filing.canFile && file.vault_id && filing.requests.length === 1 ? (
          <Button size="sm" variant="ghost" loading={busy === "file"} onClick={() => fileOn(filing.requests[0])}>
            {tv("File on {{request}}", { request: requestName(filing.requests[0]) })}
          </Button>
        ) : null}
        {filing.canFile && file.vault_id && filing.requests.length > 1 ? (
          <DropdownMenu
            label={tv("Choose the request {{file}} is for", { file: name })}
            align="start"
            trigger={
              <Button size="sm" variant="ghost" loading={busy === "file"}>
                {tr("File on Request")}
                <ChevronIcon width={12} height={12} />
              </Button>
            }
          >
            {filing.requests.map((r) => (
              <DropdownItem key={r.quote_request_id} onSelect={() => fileOn(r)}>
                {[r.public_ref, r.title].filter(Boolean).join(" · ") || tr("Request")}
              </DropdownItem>
            ))}
          </DropdownMenu>
        ) : null}
      </span>
      {error ? <ErrorState message={error} /> : null}
    </li>
  );
}

function People({ label, people, names }: { label: string; people: string[] | null; names: Record<string, string> }) {
  if (!people?.length) return null;
  return (
    <p className="break-words text-xs text-muted-foreground">
      <span className="font-medium">{`${label}: `}</span>
      {people.map((p, i) => (
        <span key={p} title={p} className="text-foreground">{`${names[p.toLowerCase()] || p}${i < people.length - 1 ? ", " : ""}`}</span>
      ))}
    </p>
  );
}

function Mail({ leadId, mail, names, filing }: { leadId: string; mail: LeadMailMessage; names: Record<string, string>; filing: Filing }) {
  const palette = useEmailPalette();
  const [history, setHistory] = React.useState(false);
  const [asked, setAsked] = React.useState(false);
  const parts = React.useMemo(
    () => (mail.body_html ? splitQuotedHtml(mail.body_html) : splitQuotedText(mail.body_text || "")),
    [mail.body_html, mail.body_text],
  );
  const showRemote = asked || Boolean(mail.image_trust?.trusted);
  const loadPart = React.useCallback((id: string, signal: AbortSignal) => leadMailPart(leadId, id, signal), [leadId]);
  const loadImage = React.useCallback((id: string, url: string, signal: AbortSignal) => leadMailImage(leadId, id, url, signal), [leadId]);
  const files = React.useMemo(() => [...(mail.inline_parts || []), ...mail.attachments], [mail]);
  const { urls: cidUrls } = useInlineImages(files, mail.body_html || "", loadPart);
  const remoteUrls = useRemoteImages(mail.email_message_id, mail.body_html || "", showRemote, loadImage);
  const rendered = React.useMemo(() => {
    if (!mail.body_html) return null;
    const render = (body: string) => renderBody(body, { showRemote, remoteUrls, cidUrls, dark: palette.dark });
    return { visible: render(parts.visible), quoted: parts.quoted ? render(parts.quoted) : null };
  }, [mail.body_html, parts, showRemote, remoteUrls, cidUrls, palette]);
  const blocked = (rendered?.visible.blocked || 0) + (rendered?.quoted?.blocked || 0);
  const who = mail.from_name ? `${mail.from_name} <${mail.from_address}>` : mail.from_address;
  const draw = (html: string | undefined, body: string, title: string) =>
    html !== undefined ? (
      <EmailFrame html={html} title={title} ink={palette.ink} scheme={palette.scheme} />
    ) : (
      <div className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{body || tr("(no content)")}</div>
    );

  return (
    <article className="min-w-0 space-y-2 rounded-lg border border-border px-3 py-2">
      <header className="space-y-1">
        <p className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words text-sm font-medium">{`${tr("From")} ${who}`}</span>
          <span className="num shrink-0 text-xs text-muted-foreground">{dateTimeFmt(mail.received_at)}</span>
        </p>
        <People label={tr("To")} people={mail.to_address} names={names} />
        <People label={tr("Cc")} people={mail.cc_address} names={names} />
      </header>
      {mail.attachments.length ? (
        <ul className="space-y-1">
          {mail.attachments.map((a) => (
            <Attachment key={a.email_attachment_id} leadId={leadId} file={a} filing={filing} />
          ))}
        </ul>
      ) : null}
      {blocked > 0 && !showRemote ? (
        <ImagesHeld count={blocked} unverified={mail.image_trust?.reason === "held"} onShow={() => setAsked(true)} />
      ) : null}
      {draw(rendered?.visible.html, parts.visible, who)}
      {parts.quoted ? (
        <div className="space-y-2">
          <Button size="sm" variant="ghost" aria-expanded={history} onClick={() => setHistory((v) => !v)}>
            {history ? tr("Hide Earlier Messages") : tr("Show Earlier Messages")}
          </Button>
          {history ? <div className="border-l-2 border-border pl-3">{draw(rendered?.quoted?.html, parts.quoted, tr("Earlier messages"))}</div> : null}
        </div>
      ) : null}
    </article>
  );
}

function Conversation({ leadId, thread, filing }: { leadId: string; thread: LeadMailThread; filing: Filing }) {
  const res = useResource<LeadMailDetail>(() => fetchLeadMail(leadId, thread.email_thread_id), [leadId, thread.email_thread_id, thread.last_message_at]);
  if (res.error) return <ErrorState message={res.error} action={<Retry onClick={res.reload} />} />;
  if (!res.data) return <LoadingRow />;
  const names = res.data.names || {};
  return (
    <div className="space-y-2 border-t border-border px-3 py-3">
      {thread.can_open ? (
        <AccessLink to={`/comms/mail?thread=${encodeURIComponent(thread.email_thread_id)}`} className="inline-block text-sm font-medium text-primary-ink hover:underline">
          {tr("Open in Mail")}
        </AccessLink>
      ) : (
        <p className="text-xs text-muted-foreground">{tv("In {{mailbox}}. Someone who has this mailbox can answer.", { mailbox: thread.mailbox_address })}</p>
      )}
      {[...res.data.messages].reverse().map((m) => (
        <Mail key={m.email_message_id} leadId={leadId} mail={m} names={names} filing={filing} />
      ))}
    </div>
  );
}

export function MailsTab({
  leadId,
  mails,
  requests,
  canFile,
  onWrite,
}: {
  leadId: string;
  mails: { data: LeadMailThread[] | null; error: string | null; reload: () => void };
  /** The requests a file can go on. */
  requests: RequestCard[];
  canFile: boolean;
  /** Write to the company; absent for a reader who may not send. */
  onWrite?: () => void;
}) {
  const [open, setOpen] = React.useState<string | null>(null);
  if (mails.error) return <ErrorState message={mails.error} action={<Retry onClick={mails.reload} />} />;
  if (!mails.data) return <LoadingRow />;
  if (!mails.data.length) {
    return (
      <EmptyState
        title={tr("No emails with this company yet")}
        hint={tr("What is sent from here, and what the company answers, is filed here by itself.")}
        action={onWrite ? <Button size="sm" onClick={onWrite}>{tr("Write an Email")}</Button> : undefined}
      />
    );
  }
  const filing = { requests, canFile };
  return (
    <ul className="space-y-2">
      {mails.data.map((t) => {
        const isOpen = open === t.email_thread_id;
        return (
          <li key={t.email_thread_id} className="lux-card overflow-hidden">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : t.email_thread_id)}
              className={cn("flex w-full flex-col gap-0.5 p-3 text-left transition-colors", isOpen ? "index-row-open" : "hover:bg-muted")}
            >
              <span className="flex w-full items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm font-semibold">
                  {t.last_from_name || t.last_from_address}
                  {t.message_count > 1 ? <span className="num ml-1.5 font-normal text-muted-foreground">{t.message_count}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  {t.has_attachment ? <PaperclipIcon width={14} height={14} aria-label={tr("With Attachments")} /> : null}
                  <span className="num">{dateTimeFmt(t.last_message_at)}</span>
                </span>
              </span>
              <span className="w-full truncate text-sm text-foreground">{t.subject || tr("(no subject)")}</span>
              <span className="w-full truncate text-xs text-muted-foreground">{[t.mailbox_address, t.last_preview].filter(Boolean).join(" · ")}</span>
            </button>
            {isOpen ? <Conversation leadId={leadId} thread={t} filing={filing} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
