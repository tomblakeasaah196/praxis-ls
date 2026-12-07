/**
 * The help video library (doc/HELP_CENTER.md §7.4): the reader's videos, each
 * a card with its poster, length and chapters, opening the player.
 *
 * Two exports. `VideoLibrary` is the grid on its own, for /help to place in its
 * Videos section (whichever of Help Center PR 1 and PR 2 merges second puts it
 * there). `VideoLibraryPage` is /help/videos, the same grid as a page.
 *
 * The list is the server's: published, of this release's length, and gated by
 * the screens each video films (an introduction video is for everyone). A
 * reader with none sees one sentence, not an empty grid.
 */
import type * as React from "react";
import { Link } from "react-router-dom";
import i18n, { tr, useLang } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useResource } from "@/lib/use-resource";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import {
  fetchLibrary,
  formatMoment,
  seriesLine,
  type Lang,
  type LibraryVideo,
} from "./video-api";

const langOf = (): Lang => (i18n.language?.startsWith("fr") ? "fr" : "en");

function VideoCard({ v, lang }: { v: LibraryVideo; lang: Lang }) {
  const series = seriesLine(v, lang);
  return (
    <li>
      <Link
        to={`/help/videos/${encodeURIComponent(v.slug)}`}
        className="group block overflow-hidden rounded-lg border bg-card transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative aspect-video bg-muted">
          <img
            src={v.poster}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
          />
          <span className="absolute bottom-2 right-2 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium tabular-nums">
            {formatMoment(v.duration)}
          </span>
        </div>
        <div className="space-y-1 p-3">
          {series && <div className="eyebrow">{series}</div>}
          <div className="font-medium group-hover:text-primary-ink">
            {v.title[lang]}
          </div>
          <div className="micro">
            {v.chapters.length}{" "}
            {v.chapters.length === 1 ? tr("Chapter") : tr("Chapters")}
          </div>
        </div>
      </Link>
    </li>
  );
}

/**
 * The reader's videos as a grid. `empty="nothing"` is for a page that places it
 * among other things (/help): while loading, on a failure or with no videos it
 * draws nothing, heading included, so the page around it is never held up.
 */
export function VideoLibrary({
  empty = "sentence",
  heading,
  headingId,
  columns = 3,
}: {
  empty?: "sentence" | "nothing";
  /** Drawn above the grid, inside a section it names (by `headingId`), only when there are videos. */
  heading?: React.ReactNode;
  headingId?: string;
  /** On a computer: 3 from lg, or 4 from xl (the Help Center's home, decision 30). Phones: 1, then 2. */
  columns?: 2 | 3 | 4;
}) {
  useLang();
  const lang = langOf();
  const { data, error, loading } = useResource(() => fetchLibrary(), []);
  const quiet = empty === "nothing";
  if (loading)
    return quiet ? null : <LoadingRow label={tr("Loading videos")} />;
  if (error) return quiet ? null : <ErrorState message={error} />;
  const videos = data || [];
  if (!videos.length)
    return quiet ? null : <EmptyState title={tr("No videos for you yet")} />;
  const grid = (
    <ul
      className={cn(
        "grid gap-4 sm:grid-cols-2",
        columns >= 3 && "lg:grid-cols-3",
        columns === 4 && "xl:grid-cols-4",
      )}
      aria-label={tr("Videos")}
    >
      {videos.map((v) => (
        <VideoCard key={v.slug} v={v} lang={lang} />
      ))}
    </ul>
  );
  if (!heading) return grid;
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      {heading}
      {grid}
    </section>
  );
}

/** /help/videos */
export function VideoLibraryPage() {
  useLang();
  return (
    <PageContainer width="standard" className="pb-16">
      <PageHeader
        eyebrow={<HubCrumb area={tr("Help")} to="/help" />}
        title={tr("Videos")}
        description={tr(
          "Short videos of the screens you use, narrated in French with English subtitles. Click a line of the transcript to jump to it.",
        )}
      />
      <VideoLibrary />
    </PageContainer>
  );
}
