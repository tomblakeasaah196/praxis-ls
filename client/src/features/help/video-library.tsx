/**
 * The help video library (doc/HELP_CENTER.md §7.4, §7.5): the reader's videos
 * in folders. It opens on the families, Getting Started first; a family opens on
 * its modules; a module on its videos, each a card with its poster, length and
 * chapters, opening the player. A video that explains several modules is in each
 * of them. **Search Videos** looks through every folder, open or not.
 *
 * Two exports. `VideoLibrary` is the browser on its own, for /help to place in
 * its Videos section, where it shows the families and sends a folder to the
 * page. `VideoLibraryPage` is /help/videos, where the folder open is the
 * address's `?family=` and `?module=`, so Back and a shared link both work.
 *
 * The list is the server's: published, of this release's length, gated by the
 * screens each video films, each with the modules the reader can open. The
 * families are the reader's own top bar (video-folders.ts). A reader with no
 * video sees one sentence, not an empty grid.
 */
import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import i18n, { navT, tr, useLang } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useResource } from "@/lib/use-resource";
import { useShell } from "@/app/layout/shell-context";
import { buildRibbon, FAMILY_ICON, iconForArea } from "@/app/layout/ribbon-model";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import {
  fetchLibrary,
  formatMoment,
  seriesLine,
  type Lang,
  type LibraryVideo,
} from "./video-api";
import {
  buildFolders,
  folderLink,
  placeLine,
  searchFolders,
  videoCount,
  type VideoFamilyFolder,
} from "./video-folders";

const langOf = (): Lang => (i18n.language?.startsWith("fr") ? "fr" : "en");
const navLabel = (english: string) => navT(i18n.t.bind(i18n), english);

/** "3 Videos", "1 Video". */
const countOf = (n: number) => `${n} ${n === 1 ? tr("Video") : tr("Videos")}`;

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
          {v.seen && (
            <span className="absolute left-2 top-2">
              <Pill tone={v.seen === "finished" ? "ok" : "blue"}>
                <>{v.seen === "finished" ? tr("Finished") : tr("Watched")}</>
              </Pill>
            </span>
          )}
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

/** A folder: its icon, its name, what it holds. */
function FolderTile({
  to,
  label,
  count,
  Icon,
}: {
  to: string;
  label: string;
  count: string;
  Icon: (p: { className?: string }) => React.JSX.Element;
}) {
  return (
    <li>
      <Link
        to={to}
        className="group flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-primary-ink">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium group-hover:text-primary-ink">
            {label}
          </span>
          <span className="micro block">{count}</span>
        </span>
      </Link>
    </li>
  );
}

const gridClass = (columns: 2 | 3 | 4) =>
  cn(
    "grid gap-4 sm:grid-cols-2",
    columns >= 3 && "lg:grid-cols-3",
    columns === 4 && "xl:grid-cols-4",
  );

const familyIcon = (f: VideoFamilyFolder) =>
  f.flat ? iconForArea("Help Center") : (FAMILY_ICON[f.key] ?? iconForArea(f.label));

/** Videos › Monitor › Control Tower: each step but the last opens its folder. */
function Trail({ family, module }: { family?: VideoFamilyFolder; module?: { key: string; label: string } }) {
  const steps: { label: string; to?: string }[] = [{ label: tr("Videos"), to: folderLink() }];
  if (family) steps.push({ label: family.label, to: module && !family.flat ? folderLink(family.key) : undefined });
  if (family && module && !family.flat) steps.push({ label: module.label });
  if (!family) steps[0].to = undefined;
  return (
    <nav aria-label={tr("Folders")} className="text-sm">
      <ol className="flex flex-wrap items-center gap-1.5">
        {steps.map((s, i) => (
          <li key={`${i}-${s.label}`} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className="text-muted-foreground">›</span>}
            {s.to ? (
              <Link to={s.to} className="text-primary-ink hover:underline">
                {s.label}
              </Link>
            ) : (
              <span aria-current="page" className="font-medium">
                {s.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** What a search found, modules first, then videos, each with where it lives. */
function Results({
  folders,
  query,
  lang,
  onClear,
}: {
  folders: VideoFamilyFolder[];
  query: string;
  lang: Lang;
  onClear: () => void;
}) {
  const found = searchFolders(folders, query);
  if (!found.modules.length && !found.videos.length) {
    return (
      <EmptyState
        title={tr("No video matches this search.")}
        action={
          <Button variant="outline" size="sm" onClick={onClear}>
            {tr("Clear Search")}
          </Button>
        }
      />
    );
  }
  return (
    <div className="space-y-6">
      {found.modules.length > 0 && (
        <section aria-labelledby="video-search-modules" className="space-y-2">
          <h3 id="video-search-modules" className="text-sm font-semibold">
            {tr("Modules")}
          </h3>
          <ul className="divide-y rounded-lg border bg-card">
            {found.modules.map((p) => (
              <li key={`${p.family.key}/${p.module.key}`}>
                <Link
                  to={folderLink(p.family.key, p.family.flat ? undefined : p.module.key)}
                  className="flex items-center justify-between gap-3 p-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-medium">{placeLine(p)}</span>
                  <span className="micro shrink-0">{countOf(p.module.videos.length)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {found.videos.length > 0 && (
        <section aria-labelledby="video-search-videos" className="space-y-2">
          <h3 id="video-search-videos" className="text-sm font-semibold">
            {tr("Videos")}
          </h3>
          <ul className="divide-y rounded-lg border bg-card">
            {found.videos.map(({ video: v, places }) => (
              <li key={v.slug}>
                <Link
                  to={`/help/videos/${encodeURIComponent(v.slug)}`}
                  className="flex items-center justify-between gap-3 p-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{v.title[lang]}</span>
                    <span className="micro block">{places.map(placeLine).join(", ")}</span>
                  </span>
                  <span className="micro shrink-0 tabular-nums">{formatMoment(v.duration)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * The reader's videos in folders. `empty="nothing"` is for a page that places
 * it among other things (/help): while loading, on a failure or with no videos it
 * draws nothing, heading included, so the page around it is never held up.
 * `follow` reads the folder open from the address (the page); without it the
 * browser shows the families and a folder opens the page.
 */
export function VideoLibrary({
  empty = "sentence",
  heading,
  headingId,
  columns = 3,
  follow = false,
}: {
  empty?: "sentence" | "nothing";
  /** Drawn above the browser, inside a section it names (by `headingId`), only when there are videos. */
  heading?: React.ReactNode;
  headingId?: string;
  /** On a computer: 3 from lg, or 4 from xl (the Help Center's home, decision 30). Phones: 1, then 2. */
  columns?: 2 | 3 | 4;
  /** Open the folder the address names (`?family=`, `?module=`). */
  follow?: boolean;
}) {
  useLang();
  const lang = langOf();
  const { access } = useShell();
  const [params] = useSearchParams();
  const [query, setQuery] = React.useState("");
  const { data, error, loading } = useResource(() => fetchLibrary(), []);
  const families = React.useMemo(() => buildRibbon(access), [access]);
  const folders = React.useMemo(
    () => buildFolders(data || [], families, lang, navLabel),
    [data, families, lang],
  );
  const quiet = empty === "nothing";
  if (loading)
    return quiet ? null : <LoadingRow label={tr("Loading videos")} />;
  if (error) return quiet ? null : <ErrorState message={error} />;
  if (!data || !data.length || !folders.length)
    return quiet ? null : <EmptyState title={tr("No videos for you yet")} />;

  // The folder open: the address's, when it names one of this reader's.
  const family = follow ? folders.find((f) => f.key === params.get("family")) : undefined;
  const module = family
    ? family.flat
      ? family.modules[0]
      : family.modules.find((m) => m.key === params.get("module"))
    : undefined;

  const typed = query.trim().length > 0;
  let body: React.ReactNode;
  if (typed) {
    body = <Results folders={folders} query={query} lang={lang} onClear={() => setQuery("")} />;
  } else if (module) {
    body = (
      <ul className={gridClass(columns)} aria-label={tr("Videos")}>
        {module.videos.map((v) => (
          <VideoCard key={v.slug} v={v} lang={lang} />
        ))}
      </ul>
    );
  } else if (family) {
    body = (
      <ul className={gridClass(columns)} aria-label={tr("Modules")}>
        {family.modules.map((m) => (
          <FolderTile
            key={m.key}
            to={folderLink(family.key, m.key)}
            label={m.label}
            count={countOf(m.videos.length)}
            Icon={iconForArea(
              families.flatMap((f) => f.areas).find((a) => a.area.key === m.key)?.area.label ?? m.label,
            )}
          />
        ))}
      </ul>
    );
  } else {
    body = (
      <ul className={gridClass(columns)} aria-label={tr("Folders")}>
        {folders.map((f) => (
          <FolderTile
            key={f.key}
            to={folderLink(f.key)}
            label={f.label}
            count={countOf(videoCount(f))}
            Icon={familyIcon(f)}
          />
        ))}
      </ul>
    );
  }

  const browser = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {follow ? <Trail family={family} module={family && !family.flat ? module : undefined} /> : <span />}
        <Input
          type="search"
          aria-label={tr("Search Videos")}
          placeholder={tr("Search Videos")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              setQuery("");
            }
          }}
          className="w-full sm:w-64"
        />
      </div>
      {body}
    </div>
  );
  if (!heading) return browser;
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      {heading}
      {browser}
    </section>
  );
}

/** /help/videos, at the folder its address names. */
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
      <VideoLibrary follow />
    </PageContainer>
  );
}

