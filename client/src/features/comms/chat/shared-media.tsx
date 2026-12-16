/**
 * A conversation's photos and files (owner, 16 Dec 2026), shown on the person
 * card and in Group Info:
 *
 *   - a tap on a photo opens it full size, with Show in Chat, which opens the
 *     message it came in, scrolled to and marked (jump-to-message.ts);
 *   - "18 photos, 3 files" opens every one of them, a page at a time, photos
 *     in a grid and files in a list, each one opening its message.
 *
 * Every byte comes through the membership-gated media read, never a public
 * URL: these are a private conversation's attachments.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, Spinner } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { dateDmy } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/smartcomm-api";
import { useObjectUrl } from "./use-object-url";
import { messageHref } from "./jump-to-message";
import { sharedCountText } from "./shared-count";

/** One photo the viewer can show: its bytes, and the message it came in. */
export type ViewerPhoto = { media_id: string; message_id?: string | null };

/** A photo, square, cropped to fill, through the gated media read. */
export function SharedThumb({
  mediaId,
  onOpen,
  label,
  className,
}: {
  mediaId: string;
  onOpen: () => void;
  label?: string;
  className?: string;
}) {
  const fetcher = React.useMemo(() => (signal: AbortSignal) => api.mediaObjectUrl(mediaId, signal), [mediaId]);
  const { url } = useObjectUrl(fetcher);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label || tr("Open the photo")}
      data-shared-photo={mediaId}
      className={cn(
        "aspect-square overflow-hidden rounded-md border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
    </button>
  );
}

function FullPhoto({ mediaId }: { mediaId: string }) {
  const fetcher = React.useMemo(() => (signal: AbortSignal) => api.mediaObjectUrl(mediaId, signal), [mediaId]);
  const { url, loading, error } = useObjectUrl(fetcher);
  if (error) return <ErrorState message={tr("This photo did not load.")} />;
  if (!url || loading) {
    return (
      <div className="grid h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  return <img src={url} alt={tr("Shared photo, full size")} className="max-h-[70vh] w-full object-contain" />;
}

/**
 * The photo viewer: one photo full size, the ones beside it a tap or an arrow
 * key away, and Show in Chat. Show in Chat closes everything that opened it
 * and lands on the message in its conversation.
 */
export function PhotoViewer({
  groupId,
  photos,
  index,
  onIndex,
  onClose,
  onShowInChat,
}: {
  groupId: string;
  photos: ViewerPhoto[];
  /** Which photo is open; null keeps the viewer shut. */
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
  /** Called before the chat opens, so the dialogs under the viewer can close too. */
  onShowInChat?: () => void;
}) {
  const navigate = useNavigate();
  const open = index !== null && index >= 0 && index < photos.length;
  const photo = open ? photos[index as number] : null;
  const canPrev = open && (index as number) > 0;
  const canNext = open && (index as number) < photos.length - 1;
  // Left and right step through the photos while the viewer is open.
  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && canPrev) onIndex((index as number) - 1);
      if (e.key === "ArrowRight" && canNext) onIndex((index as number) + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, canPrev, canNext, onIndex]);
  if (!photo) return null;
  const showInChat = () => {
    if (!photo.message_id) return;
    onClose();
    onShowInChat?.();
    navigate(messageHref(groupId, photo.message_id));
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={photos.length > 1 ? tv("Photo {{n}} of {{total}}", { n: (index as number) + 1, total: photos.length }) : tr("Photo")}
      size="wide"
      bodyClassName="p-0"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" icon={null} disabled={!canPrev} onClick={() => onIndex((index as number) - 1)}>
              {tr("Previous")}
            </Button>
            <Button variant="ghost" size="sm" icon={null} disabled={!canNext} onClick={() => onIndex((index as number) + 1)}>
              {tr("Next")}
            </Button>
          </div>
          {photo.message_id && (
            <Button size="sm" icon={null} onClick={showInChat} data-show-in-chat>
              {tr("Show in Chat")}
            </Button>
          )}
        </div>
      }
    >
      <FullPhoto key={photo.media_id} mediaId={photo.media_id} />
    </Dialog>
  );
}

function fileSize(bytes?: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return tv("{{n}} KB", { n: Math.max(1, Math.round(bytes / 1024)) });
  return tv("{{n}} MB", { n: (bytes / (1024 * 1024)).toFixed(1) });
}

/** One kind of a conversation's attachments, a page at a time. */
function useSharedPages(groupId: string, kind: "PHOTOS" | "FILES", enabled: boolean) {
  const [items, setItems] = React.useState<api.SharedItem[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(
    async (beforeId: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.listShared(groupId, kind, { beforeId, limit: 60 });
        setItems((prev) => (beforeId ? [...prev, ...page.items] : page.items));
        setHasMore(page.has_more);
      } catch (e) {
        setError(errMsg(e));
      } finally {
        setLoading(false);
      }
    },
    [groupId, kind],
  );
  React.useEffect(() => {
    if (enabled) void load(null);
  }, [enabled, load]);
  const more = () => {
    const last = items[items.length - 1];
    if (last && !loading) void load(last.message_id);
  };
  return { items, hasMore, loading, error, more, retry: () => void load(null) };
}

/**
 * Every photo and file of one conversation (the "see all" behind the counts).
 * Photos open the viewer; a file opens its message, where it can be opened,
 * downloaded or filed.
 */
export function SharedMediaDialog({
  groupId,
  open,
  onClose,
  onShowInChat,
  title,
}: {
  groupId: string;
  open: boolean;
  onClose: () => void;
  /** Called before the chat opens, so the dialog under this one can close too. */
  onShowInChat?: () => void;
  title?: string;
}) {
  const navigate = useNavigate();
  const [tab, setTab] = React.useState<"PHOTOS" | "FILES">("PHOTOS");
  const photos = useSharedPages(groupId, "PHOTOS", open && tab === "PHOTOS");
  const files = useSharedPages(groupId, "FILES", open && tab === "FILES");
  const [viewing, setViewing] = React.useState<number | null>(null);
  if (!open) return null;
  const list = tab === "PHOTOS" ? photos : files;
  const openMessage = (messageId: string) => {
    onClose();
    onShowInChat?.();
    navigate(messageHref(groupId, messageId));
  };
  return (
    <>
      <Dialog open onClose={onClose} title={title || tr("Photos and Files")} size="lg">
        <div className="space-y-3" data-testid="shared-media">
          <Segmented
            label={tr("Photos and Files")}
            value={tab}
            onChange={setTab}
            options={[
              { value: "PHOTOS", label: tr("Photos") },
              { value: "FILES", label: tr("Files") },
            ]}
          />
          {list.error ? (
            <ErrorState message={list.error} />
          ) : !list.items.length && list.loading ? (
            <div className="grid place-items-center py-10">
              <Spinner />
            </div>
          ) : !list.items.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {tab === "PHOTOS" ? tr("No photos in this conversation yet.") : tr("No files in this conversation yet.")}
            </p>
          ) : tab === "PHOTOS" ? (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {photos.items.map((p, i) =>
                p.media_id ? (
                  <SharedThumb key={`${p.message_id}:${p.media_id}`} mediaId={p.media_id} onOpen={() => setViewing(i)} />
                ) : null,
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {files.items.map((f) => (
                <li key={`${f.message_id}:${f.vault_id}`}>
                  <button
                    type="button"
                    onClick={() => openMessage(f.message_id)}
                    className="flex w-full items-center justify-between gap-3 px-1 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-shared-file={f.vault_id || ""}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{f.filename || tr("File")}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[f.sender_name, dateDmy(f.created_at), fileSize(f.size_bytes)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-primary-ink">{tr("Show in Chat")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {list.hasMore && (
            <div className="flex justify-center">
              <Button variant="ghost" size="sm" icon={null} loading={list.loading} onClick={list.more}>
                {tr("Show More")}
              </Button>
            </div>
          )}
        </div>
      </Dialog>
      <PhotoViewer
        groupId={groupId}
        photos={photos.items.filter((p) => p.media_id).map((p) => ({ media_id: p.media_id as string, message_id: p.message_id }))}
        index={viewing}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
        onShowInChat={() => {
          onClose();
          onShowInChat?.();
        }}
      />
    </>
  );
}

/**
 * The strip Group Info shows: the latest photos, and the counts that open
 * everything. Nothing at all for a conversation that has shared nothing.
 */
export function SharedStrip({ groupId, onShowInChat }: { groupId: string; onShowInChat?: () => void }) {
  const [page, setPage] = React.useState<api.SharedPage | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [viewing, setViewing] = React.useState<number | null>(null);
  const [all, setAll] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    api.listShared(groupId, "PHOTOS", { limit: 6 }).then(
      (p) => alive && setPage(p),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [groupId]);
  if (failed || !page) return null;
  const counts = page.counts || { photos: page.items.length, files: 0 };
  const text = sharedCountText(counts.photos, counts.files);
  if (!text) return null;
  const photos = page.items.filter((p) => p.media_id).map((p) => ({ media_id: p.media_id as string, message_id: p.message_id }));
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold text-muted-foreground">{tr("Shared Files")}</h3>
      {photos.length > 0 && (
        <div className="grid grid-cols-6 gap-1.5">
          {photos.map((p, i) => (
            <SharedThumb key={`${p.message_id}:${p.media_id}`} mediaId={p.media_id} onOpen={() => setViewing(i)} />
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => setAll(true)}
        className="text-xs text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-shared-all
      >
        {text}
      </button>
      <PhotoViewer
        groupId={groupId}
        photos={photos}
        index={viewing}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
        onShowInChat={onShowInChat}
      />
      <SharedMediaDialog groupId={groupId} open={all} onClose={() => setAll(false)} onShowInChat={onShowInChat} />
    </section>
  );
}
