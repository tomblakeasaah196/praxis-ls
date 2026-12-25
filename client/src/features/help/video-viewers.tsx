/**
 * Who watched a training video: the Viewers panel on the player (MOD-81 view,
 * help-video-views.service.js). Owner request, 16 Dec 2026.
 *
 *   Watched          each person who opened it: how many times, the time they
 *                    actually PLAYED it (a paused tab adds nothing), how far
 *                    they got, Finished once they played to 90% of it, and
 *                    when they last watched. The most recent first.
 *   Not Watched Yet  the company's active people who may watch this video and
 *                    never opened it: the people a training reminder is for.
 *
 * A right-edge slide-over, so the video stays where it was behind it.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { dateTimeFmt, percentFmt } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { Modal } from "@/components/ui/modal";
import { Avatar } from "@/components/ui/avatar";
import { Pill } from "@/components/ui/pill";
import { Stat } from "@/components/ui/stat";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { fetchViewers, watchedFmt, type Lang, type VideoViewer, type VideoViewers } from "./video-api";

type Tab = "watched" | "not";

export function VideoViewersDialog({
  slug,
  lang,
  open,
  onClose,
}: {
  slug: string;
  lang: Lang;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={tr("Viewers")} placement="right" size="lg">
      {open && <ViewersBody slug={slug} lang={lang} />}
    </Modal>
  );
}

function ViewersBody({ slug, lang }: { slug: string; lang: Lang }) {
  const { data, error, loading } = useResource(() => fetchViewers(slug), [slug], { fresh: true });
  const [tab, setTab] = React.useState<Tab>("watched");
  if (loading) return <LoadingRow label={tr("Loading the viewers")} />;
  if (error || !data) return <ErrorState message={error || tr("Could not load the viewers.")} />;
  return <Viewers data={data} lang={lang} tab={tab} setTab={setTab} />;
}

function Viewers({ data, lang, tab, setTab }: { data: VideoViewers; lang: Lang; tab: Tab; setTab: (t: Tab) => void }) {
  const finished = data.viewers.filter((v) => v.finished).length;
  return (
    <div className="space-y-4">
      <div className="font-medium">{data.title[lang]}</div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={trc("Watched", "people")} value={data.viewers.length} />
        <Stat label={trc("Finished", "people")} value={finished} />
        <Stat label={trc("Not Watched Yet", "people")} value={data.not_watched.length} />
      </div>
      <Segmented<Tab>
        label={tr("Viewers")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "watched", label: `${trc("Watched", "people")} (${data.viewers.length})` },
          { value: "not", label: `${trc("Not Watched Yet", "people")} (${data.not_watched.length})` },
        ]}
      />
      {tab === "watched" ? (
        data.viewers.length ? (
          <ul className="divide-y rounded-lg border">
            {data.viewers.map((v) => (
              <ViewerRow key={v.user_id} v={v} duration={data.duration} />
            ))}
          </ul>
        ) : (
          <EmptyState title={tr("Nobody has opened this video yet")} />
        )
      ) : data.not_watched.length ? (
        <ul className="divide-y rounded-lg border">
          {data.not_watched.map((p) => (
            <li key={p.user_id} className="flex items-center gap-3 p-3">
              <Avatar name={p.name} src={p.avatar_ref} size="sm" />
              <span className="min-w-0 truncate font-medium">{p.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={tr("Everyone who can watch this video has opened it")} />
      )}
    </div>
  );
}

function ViewerRow({ v, duration }: { v: VideoViewer; duration: number }) {
  const reached = duration > 0 ? Math.min(100, Math.round((v.furthest_seconds / duration) * 100)) : 0;
  const opens = v.opens === 1 ? tr("Opened once") : tv("Opened {{n}} times", { n: v.opens });
  return (
    <li className="flex items-start gap-3 p-3">
      <Avatar name={v.name} src={v.avatar_ref} size="sm" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate font-medium">{v.name}</span>
          {v.finished && (
            <Pill tone="ok">
              <>{tr("Finished")}</>
            </Pill>
          )}
        </div>
        <div className="micro">
          {opens}, {tv("last on {{date}}", { date: dateTimeFmt(v.last_seen_at) })}
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="shrink-0 tabular-nums" title={tr("Time Watched")}>
            {watchedFmt(v.watched_seconds)}
          </span>
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
            role="meter"
            aria-label={tr("Furthest Point Reached")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={reached}
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${reached}%` }} />
          </div>
          <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{percentFmt(reached)}</span>
        </div>
      </div>
    </li>
  );
}
