/**
 * Messages: an auditor's questions to the company's staff (SET-19).
 *
 * The owner's design: the auditor asks any member of staff by name, and that
 * person alone sees "(Auditor) <name>" appear in their Smart Comms chat, only
 * once something has been asked. Staff answer with words, documents and voice
 * notes; the auditor sends the same. The CEO and the people who manage Portal
 * Access can read every one of these conversations, so nothing said to an
 * auditor is hidden from the company.
 *
 * On a phone the list and a conversation take turns; on a desk the list stays
 * on the left. A conversation refreshes every fifteen seconds while it is on
 * screen, and not from a background tab.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import {
  portalAuditorPeople,
  portalAuditorConversations,
  portalAuditorStart,
  portalAuditorMessages,
  portalAuditorSend,
  portalAuditorRead,
  portalAuditorFile,
  portalAuditorFileDownload,
  type AuditorConversation,
  type AuditorMessage,
  type AuditorPerson,
  type ChatMessage,
} from "@/lib/portal-api";
import { cn } from "@/lib/cn";
import { usePageChrome, PageHeader } from "../shell/portal-shell";
import { Sheet, EmptyState, ErrorCard, Shimmer, errorText, useLoad, useToast } from "../ui/kit";
import { ChatIcon, PlusIcon, ChevronLeftIcon, SearchIcon } from "../ui/icons";
import { dayLabel, whenShort } from "../lib/when";
import { ChatFilesContext, type ChatFiles } from "../lib/chat-media";
import { Bubble, DayMarker, PhotoViewer } from "./chat-parts";
import { Composer, type Outgoing } from "./chat-composer";
import type { ChatAttachment } from "@/lib/portal-api";

const REFRESH_MS = 15_000;

/** The shape the chat's own bubbles draw. */
function asChat(m: AuditorMessage): ChatMessage {
  return {
    message_id: m.message_id,
    dossier_id: null,
    dossier_ref: null,
    direction: m.from_auditor ? "CLIENT" : "STAFF",
    body: m.body || "",
    created_at: m.created_at,
    author: { name: m.sender_name, email: null },
    mine: m.mine,
    seen: null,
    milestone: null,
    reference: null,
    location: null,
    attachments: m.attachments.map((a) => ({
      attachment_id: a.attachment_id,
      kind: a.kind,
      name: a.file_name,
      mime_type: a.mime_type,
      size: a.byte_size,
      width: a.width,
      height: a.height,
      duration_ms: a.duration_ms,
    })),
  };
}

export function AuditorMessagesPage() {
  const { t } = useTranslation();
  const { groupId = null } = useParams<{ groupId?: string }>();
  const navigate = useNavigate();
  usePageChrome(null);
  const [asking, setAsking] = React.useState(false);
  const [tick, setTick] = React.useState(0);
  const list = useLoad(() => portalAuditorConversations(), `list:${tick}`);
  const open = (id: string) => navigate(`/portal/messages/${encodeURIComponent(id)}`);
  const current = (list.data || []).find((c) => c.group_id === groupId) || null;

  return (
    <div>
      <PageHeader
        title={t("portal.auditorChat.title")}
        action={
          <button type="button" className="pt-btn pt-btn-primary" onClick={() => setAsking(true)}>
            <PlusIcon size={16} />
            {t("portal.auditorChat.ask")}
          </button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <section className={cn("pt-card overflow-hidden", groupId && "hidden lg:block")} aria-label={t("portal.auditorChat.title")}>
          {list.error && !list.data ? (
            <ErrorCard message={list.error} onRetry={list.reload} />
          ) : !list.data ? (
            <div className="grid gap-2 p-4">
              <Shimmer className="h-14" />
              <Shimmer className="h-14" />
            </div>
          ) : !list.data.length ? (
            <EmptyState icon={<ChatIcon size={28} />} title={t("portal.auditorChat.none")} hint={t("portal.auditorChat.noneHint")} />
          ) : (
            <ul className="pt-rows">
              {list.data.map((c) => (
                <li key={c.group_id}>
                  <button
                    type="button"
                    className="pt-chat-thread w-full text-left"
                    aria-current={c.group_id === groupId ? "true" : undefined}
                    onClick={() => open(c.group_id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">{c.staff.name || t("portal.auditorChat.formerStaff")}</span>
                      <span className="block truncate text-xs text-muted-foreground">{preview(c, t)}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {c.last ? <span className="text-xs text-muted-foreground">{whenShort(c.last.at)}</span> : null}
                      {c.unread ? <span className="pt-badge">{c.unread}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {groupId ? (
          <Thread
            key={groupId}
            groupId={groupId}
            who={current?.staff.name || null}
            onBack={() => navigate("/portal/messages")}
            onChanged={() => setTick((n) => n + 1)}
          />
        ) : (
          <section className="pt-card hidden place-items-center p-10 lg:grid">
            <EmptyState icon={<ChatIcon size={28} />} title={t("portal.auditorChat.pick")} />
          </section>
        )}
      </div>

      <AskSheet
        open={asking}
        onClose={() => setAsking(false)}
        onOpened={(id) => {
          setAsking(false);
          setTick((n) => n + 1);
          open(id);
        }}
      />
    </div>
  );
}

function preview(c: AuditorConversation, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (!c.last) return t("portal.auditorChat.nothingYet");
  const text = c.last.body || (c.last.attachments ? t("portal.auditorChat.attachment") : "");
  return c.last.mine ? t("portal.auditorChat.you", { text }) : text;
}

/** One conversation: the messages, newest at the bottom, and the composer. */
function Thread({ groupId, who, onBack, onChanged }: { groupId: string; who: string | null; onBack: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [messages, setMessages] = React.useState<AuditorMessage[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const [photo, setPhoto] = React.useState<ChatAttachment | null>(null);
  const [older, setOlder] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(false);
  const bottom = React.useRef<HTMLDivElement>(null);
  // Read through a ref: the page passes a new arrow on every render, and a
  // load that depended on it would run again each time the list refreshed,
  // which a read mark itself causes.
  const changed = React.useRef(onChanged);
  changed.current = onChanged;

  const files = React.useMemo<ChatFiles>(
    () => ({
      key: `auditor:${groupId}`,
      blob: (id) => portalAuditorFile(groupId, id),
      download: (id, name) => portalAuditorFileDownload(groupId, id, name),
    }),
    [groupId],
  );

  const load = React.useCallback(async () => {
    try {
      const r = await portalAuditorMessages(groupId);
      setMessages((prev) => {
        // Keep the earlier pages already loaded; replace the newest page.
        if (!prev) return r.messages;
        const first = r.messages[0]?.created_at;
        const kept = first ? prev.filter((m) => m.created_at < first) : [];
        return [...kept, ...r.messages];
      });
      setHasMore((h) => h || r.messages.length >= 50);
      setError(null);
      void portalAuditorRead(groupId).then(() => changed.current(), () => {
        /* @silent:teardown a read mark that fails is set again on the next refresh */
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, [groupId]);

  React.useEffect(() => {
    void load();
    const h = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => window.clearInterval(h);
  }, [load]);

  const count = messages?.length ?? 0;
  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function earlier() {
    if (!messages?.length) return;
    setOlder(true);
    try {
      const r = await portalAuditorMessages(groupId, messages[0].created_at);
      setMessages((prev) => [...r.messages, ...(prev || [])]);
      setHasMore(r.messages.length >= 50);
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setOlder(false);
    }
  }

  async function send(items: Outgoing[]) {
    setSending(true);
    try {
      for (const it of items) {
        if (it.kind === "TEXT") await portalAuditorSend(groupId, { body: it.body });
        else if (it.kind === "IMAGE" || it.kind === "FILE") await portalAuditorSend(groupId, { body: it.body }, it.file);
        else if (it.kind === "VOICE") {
          await portalAuditorSend(groupId, { voice: true, duration_ms: it.recording.durationMs }, it.recording.file);
        }
      }
      await load();
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setSending(false);
    }
  }

  let lastDay = "";
  let lastAuthor = "";
  return (
    <section className="pt-card flex min-h-[28rem] flex-col overflow-hidden" aria-label={who || t("portal.auditorChat.title")}>
      <header className="flex items-center gap-2 border-b border-[rgb(var(--line))] px-4 py-3">
        <button type="button" className="pt-icon-btn lg:hidden" aria-label={t("portal.common.back")} onClick={onBack}>
          <ChevronLeftIcon />
        </button>
        <h2 className="truncate text-base font-semibold text-foreground">{who || t("portal.auditorChat.formerStaff")}</h2>
      </header>
      <ChatFilesContext.Provider value={files}>
        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          {error && !messages ? (
            <ErrorCard message={error} onRetry={() => void load()} />
          ) : !messages ? (
            <div className="grid gap-2 py-4">
              <Shimmer className="h-12 w-2/3" />
              <Shimmer className="ml-auto h-12 w-1/2" />
            </div>
          ) : !messages.length ? (
            <EmptyState icon={<ChatIcon size={28} />} title={t("portal.auditorChat.emptyTitle")} hint={t("portal.auditorChat.emptyHint")} />
          ) : (
            <>
              {hasMore ? (
                <div className="flex justify-center py-2">
                  <button type="button" className="pt-chip" onClick={() => void earlier()} disabled={older}>
                    {t("portal.chat.earlier")}
                  </button>
                </div>
              ) : null}
              <ol className="grid gap-1.5 pb-2 pt-2" role="log" aria-live="polite">
                {messages.map((raw) => {
                  const m = asChat(raw);
                  const day = dayLabel(m.created_at);
                  const marker = day !== lastDay ? day : null;
                  const author = `${m.direction}:${m.author.name || ""}`;
                  const showAuthor = !!marker || author !== lastAuthor;
                  lastDay = day;
                  lastAuthor = author;
                  return (
                    <React.Fragment key={m.message_id}>
                      {marker ? <DayMarker label={marker} /> : null}
                      <Bubble m={m} showAuthor={showAuthor && !m.mine} onOpenPhoto={setPhoto} />
                    </React.Fragment>
                  );
                })}
              </ol>
            </>
          )}
          <div ref={bottom} />
        </div>
        <div className={cn("border-t border-[rgb(var(--line))]", sending && "pointer-events-none opacity-70")} aria-busy={sending || undefined}>
          <Composer onSend={(items) => void send(items)} stage={null} onClearStage={() => undefined} withPlace={false} />
        </div>
        <PhotoViewer att={photo} onClose={() => setPhoto(null)} />
      </ChatFilesContext.Provider>
    </section>
  );
}

/** "Ask Someone": a member of staff, found by name. */
function AskSheet({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: (groupId: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = React.useState("");
  const [term, setTerm] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  React.useEffect(() => {
    const h = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(h);
  }, [q]);
  React.useEffect(() => {
    if (!open) setQ("");
  }, [open]);
  const people = useLoad<AuditorPerson[]>(() => (open ? portalAuditorPeople(term) : Promise.resolve([])), `${open}:${term}`);

  async function pick(p: AuditorPerson) {
    setBusy(p.user_id);
    try {
      const r = await portalAuditorStart(p.user_id);
      onOpened(r.group_id);
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t("portal.auditorChat.askTitle")}>
      <label htmlFor="ask-q" className="pt-label">
        {t("portal.auditorChat.searchPeople")}
      </label>
      <div className="relative mb-3">
        <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input id="ask-q" type="search" className="pt-field !pl-9" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      {people.error ? (
        <ErrorCard message={people.error} onRetry={people.reload} />
      ) : !people.data || (people.loading && !people.data.length) ? (
        <div className="grid gap-2">
          <Shimmer className="h-12" />
          <Shimmer className="h-12" />
        </div>
      ) : !people.data.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("portal.auditorChat.noPeople")}</p>
      ) : (
        <ul className="grid gap-1">
          {people.data.map((p) => (
            <li key={p.user_id}>
              <button
                type="button"
                className="pt-card pt-card-press flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                disabled={!!busy}
                onClick={() => void pick(p)}
              >
                <span className="truncate text-sm font-semibold text-foreground">{p.full_name}</span>
                {busy === p.user_id ? <span className="text-xs text-muted-foreground">{t("portal.common.loading")}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
