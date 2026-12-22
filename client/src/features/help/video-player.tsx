/**
 * The help video player, /help/videos/:slug?t=134 (doc/HELP_CENTER.md §5, §7.4).
 *
 * The video, its chapters, and its transcript: every line the voice says, in
 * the reader's language, the one being spoken lit, and a click on any line
 * seeking to it. A line filmed on a screen the reader can open carries a link
 * to that screen. **Copy Link at This Moment** gives an address that opens here
 * at the second it was copied, which is the link the Help panel, ⌘K and Praxis
 * AI give when they answer "how do I…".
 *
 * Bytes come through ticketed addresses (a <video> cannot send the Bearer
 * header) that the server issued after checking this reader; the ticket names
 * the file's revision, so a link copied before the files were replaced loads
 * the new ones on reload. The voice is French and the captions are a <track>
 * in each language. They start OFF: the video already prints its English line
 * in the bar along its bottom (TRAINING_VIDEOS.md), and a reader who turns
 * them on keeps that choice for the next video (savedCaptions).
 *
 * Each opening is recorded (use-watch-record.ts): the seconds the video
 * actually plays, how far it gets, whether it ends. A reader holding MOD-81
 * view gets a **Viewers** button listing who watched it (video-viewers.tsx),
 * and the ⓘ by the title tells every reader that their company can see this.
 */
import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import i18n, { tr, useLang } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useResource } from "@/lib/use-resource";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { Button } from "@/components/ui/button";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useCanUseModule } from "@/lib/route-access";
import { FolderTrail } from "./folder-browser";
import { useWatchRecord } from "./use-watch-record";
import { VideoViewersDialog } from "./video-viewers";
import {
  applyCaptions,
  cueIndexAt,
  fetchVideo,
  formatMoment,
  momentFromQuery,
  momentLink,
  saveCaptions,
  savedCaptions,
  seriesLine,
  shownCaptions,
  type Lang,
  type PlayerVideo,
} from "./video-api";

const langOf = (): Lang => (i18n.language?.startsWith("fr") ? "fr" : "en");

export function VideoPlayerPage() {
  useLang();
  const { slug = "" } = useParams();
  const { data, error, errorCode, loading } = useResource(() => fetchVideo(slug), [slug]);
  const missing = errorCode === "HELP_VIDEO_NOT_FOUND";
  return (
    <PageContainer width="standard" className="pb-16">
      {loading ? (
        <LoadingRow label={tr("Loading the video")} />
      ) : missing ? (
        <>
          <BackToVideos />
          <PageHeader title={tr("Videos")} />
          <EmptyState
            title={tr("This video is not available")}
            action={
              <AccessLink to="/help/videos" className="text-primary-ink underline">
                {tr("See All Videos")}
              </AccessLink>
            }
          />
        </>
      ) : error || !data ? (
        <ErrorState message={error || tr("Could not load the video.")} />
      ) : (
        <Player video={data} />
      )}
    </PageContainer>
  );
}

/** Help Center › Videos: the tab a video is opened from, one press away. */
const BackToVideos = () => (
  <FolderTrail
    steps={[
      { label: tr("Help Center"), to: "/help" },
      { label: tr("Videos"), to: "/help/videos" },
    ]}
    className="mb-3"
  />
);

function Player({ video }: { video: PlayerVideo }) {
  const lang = langOf();
  const toast = useToast();
  const reduced = usePrefersReducedMotion();
  const [params] = useSearchParams();
  const ref = React.useRef<HTMLVideoElement>(null);
  const transcript = React.useRef<HTMLOListElement>(null);
  const [now, setNow] = React.useState(() => momentFromQuery(params.get("t"), video.duration));
  const start = React.useRef(now);
  const spoken = cueIndexAt(video.cues, now);
  const chapterNow = video.chapters.find((c) => now >= c.start && now < c.end) || null;
  // Who watched (help-video-views.service.js): this opening is recorded for the
  // Viewers list, and MOD-81 view offers that list.
  const record = useWatchRecord(ref, video.slug);
  const mayList = useCanUseModule("MOD-81");
  const [viewersOpen, setViewersOpen] = React.useState(false);

  // Seek once to ?t= when the browser knows the file's length; never again, so
  // a reader who scrubs is not pulled back.
  const onLoaded = () => {
    const v = ref.current;
    if (v && start.current > 0) v.currentTime = start.current;
    start.current = 0;
  };

  const seek = (seconds: number, play = true) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = seconds;
    setNow(seconds);
    if (play) {
      void v.play().catch(() => {
        /* @silent:teardown: the browser refused to play; the reader presses play */
      });
    }
  };

  // Captions: off unless this reader turned them on before, and whatever they
  // pick in the video's own menu is remembered for the next video. No track is
  // `default`, so nothing flashes on before this runs.
  React.useEffect(() => {
    const tracks = ref.current?.textTracks;
    if (!tracks) return;
    applyCaptions(tracks, savedCaptions());
    // jsdom's track list carries no events; every browser's does.
    if (typeof tracks.addEventListener !== "function") return;
    const onChange = () => saveCaptions(shownCaptions(tracks));
    tracks.addEventListener("change", onChange);
    return () => tracks.removeEventListener("change", onChange);
  }, []);

  // Keep the spoken line in view inside the transcript, without moving the page.
  React.useEffect(() => {
    const list = transcript.current;
    const row = list?.querySelector<HTMLElement>(`[data-cue="${spoken}"]`);
    if (!list || !row) return;
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: Math.max(0, top - list.clientHeight / 3), behavior: reduced ? "auto" : "smooth" });
    }
  }, [spoken, reduced]);

  const copyMoment = async () => {
    const link = momentLink(window.location.origin, video.slug, ref.current?.currentTime ?? now);
    try {
      await navigator.clipboard.writeText(link);
      toast.success(tr("Link copied"));
    } catch {
      toast.error(tr("Could not copy the link."));
    }
  };

  const series = seriesLine(video, lang);
  return (
    <>
      <BackToVideos />
      <PageHeader
        title={video.title[lang]}
        description={tr("Your company can see who watched its training videos, and for how long.")}
        action={
          <div className="flex flex-wrap gap-2">
            {mayList && (
              <Button variant="outline" size="sm" onClick={() => setViewersOpen(true)} icon={null}>
                {tr("Viewers")}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={copyMoment} icon={null}>
              {tr("Copy Link at This Moment")}
            </Button>
          </div>
        }
      />
      {mayList && (
        <VideoViewersDialog slug={video.slug} lang={lang} open={viewersOpen} onClose={() => setViewersOpen(false)} />
      )}
      {series && <div className="eyebrow -mt-2 mb-3">{series}</div>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <video
            ref={ref}
            controls
            playsInline
            preload="metadata"
            poster={video.media.poster}
            src={video.media.video}
            onLoadedMetadata={onLoaded}
            onTimeUpdate={(e) => {
              setNow(e.currentTarget.currentTime);
              record.onTimeUpdate();
            }}
            onSeeking={record.onSeeking}
            onSeeked={(e) => setNow(e.currentTarget.currentTime)}
            onPause={record.onPause}
            onEnded={record.onEnded}
            className="aspect-video w-full rounded-lg border bg-foreground"
            aria-label={video.title[lang]}
          >
            <track kind="subtitles" srcLang="en" label="English" src={video.media.captions.en} />
            <track kind="subtitles" srcLang="fr" label="Français" src={video.media.captions.fr} />
          </video>

          <section aria-labelledby="video-chapters">
            <h2 id="video-chapters" className="mb-2 text-sm font-semibold">
              {tr("Chapters")}
            </h2>
            <ol className="flex flex-wrap gap-2">
              {video.chapters.map((c) => (
                <li key={c.n}>
                  <button
                    type="button"
                    onClick={() => seek(c.start)}
                    aria-current={chapterNow?.n === c.n ? "true" : undefined}
                    className={cn(
                      "rounded-full border px-3 py-1 text-sm transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      chapterNow?.n === c.n && "border-primary bg-primary/10 text-primary-ink",
                    )}
                  >
                    <span className="tabular-nums text-muted-foreground">{formatMoment(c.start)}</span> {c.title[lang]}
                  </button>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <section aria-labelledby="video-transcript" className="min-w-0">
          <h2 id="video-transcript" className="mb-2 text-sm font-semibold">
            {tr("Transcript")}
          </h2>
          <ol ref={transcript} className="max-h-[32rem] space-y-1 overflow-y-auto rounded-lg border p-2">
            {video.cues.map((c, i) => (
              <li key={i} data-cue={i}>
                <button
                  type="button"
                  onClick={() => seek(c.start)}
                  aria-current={i === spoken ? "true" : undefined}
                  className={cn(
                    "flex w-full gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    i === spoken && "bg-primary/15 font-medium text-foreground ring-1 ring-inset ring-primary/40",
                  )}
                >
                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatMoment(c.start)}</span>
                  <span>{c[lang]}</span>
                </button>
                {c.route && i === spoken && (
                  <AccessLink to={c.route} className="ml-14 text-xs text-primary-ink underline">
                    {tr("Open This Screen")}
                  </AccessLink>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
