/**
 * The Videos tab of the Help Center, /help/videos (doc/HELP_CENTER.md §7.4,
 * §7.5): the reader's videos in folders. It opens on the families, Getting
 * Started first; a family opens on its modules; a module on its videos, each a
 * card with its poster, length and chapters, opening the player. A video that
 * explains several modules is in each of them. **Search Videos** looks through
 * every folder, open or not. The folder open is the address's `?family=` and
 * `?module=`, so Back and a shared link both work.
 *
 * The list is the server's: published, of this release's length, gated by the
 * screens each video films, each with the modules the reader can open. The
 * families are the reader's own top bar (video-folders.ts). A reader with no
 * video sees one sentence, not an empty grid.
 */
import * as React from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import i18n, { navT, tr, tv, useLang } from "@/lib/i18n";
import { useResource } from "@/lib/use-resource";
import { useShell } from "@/app/layout/shell-context";
import { buildRibbon } from "@/app/layout/ribbon-model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState } from "@/components/ui/states";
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
import { openFolder } from "./folder-place";
import { FolderGrid, FolderSkeleton, FolderTile, FolderTrail } from "./folder-browser";
import { familyIcon, moduleIcon } from "./folder-icon";
import { HelpFrame } from "./help-frame";

const langOf = (): Lang => (i18n.language?.startsWith("fr") ? "fr" : "en");
const navLabel = (english: string) => navT(i18n.t.bind(i18n), english);

/** "3 Videos", "1 Video": one phrase, because French counts in lower case ("3 vidéos"). */
const countOf = (n: number) => (n === 1 ? tv("{{n}} Video", { n }) : tv("{{n}} Videos", { n }));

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
            {v.chapters.length === 1
              ? tv("{{n}} Chapter", { n: 1 })
              : tv("{{n}} Chapters", { n: v.chapters.length })}
          </div>
        </div>
      </Link>
    </li>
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

/** The folder the address names, or the families. */
function Browser({ folders, lang }: { folders: VideoFamilyFolder[]; lang: Lang }) {
  const [params] = useSearchParams();
  const { family, module } = openFolder(folders, params);
  const root = { label: tr("Videos"), to: folderLink() };
  if (family && module) {
    return (
      <div className="space-y-5">
        <FolderTrail
          steps={[
            root,
            // A family with one module opens on it (openFolder), so its name leads nowhere new.
            ...(family.flat
              ? []
              : [{ label: family.label, to: family.modules.length > 1 ? folderLink(family.key) : undefined }]),
            { label: module.label },
          ]}
        />
        <FolderGrid label={tr("Videos")}>
          {module.videos.map((v) => (
            <VideoCard key={v.slug} v={v} lang={lang} />
          ))}
        </FolderGrid>
      </div>
    );
  }
  if (family) {
    return (
      <div className="space-y-5">
        <FolderTrail steps={[root, { label: family.label }]} />
        <FolderGrid label={tr("Modules")}>
          {family.modules.map((m) => (
            <FolderTile
              key={m.key}
              to={folderLink(family.key, m.key)}
              label={m.label}
              count={countOf(m.videos.length)}
              inside={m.videos.map((v) => v.title[lang])}
              Icon={moduleIcon(m.key)}
            />
          ))}
        </FolderGrid>
      </div>
    );
  }
  return (
    <FolderGrid label={tr("Folders")}>
      {folders.map((f) => (
        <FolderTile
          key={f.key}
          to={folderLink(f.key)}
          label={f.label}
          count={countOf(videoCount(f))}
          inside={f.flat ? f.modules[0].videos.map((v) => v.title[lang]) : f.modules.map((m) => m.label)}
          Icon={familyIcon(f)}
        />
      ))}
    </FolderGrid>
  );
}

/** /help/videos, at the folder its address names. */
export function VideoLibraryPage() {
  useLang();
  const lang = langOf();
  const { access } = useShell();
  const { key } = useLocation();
  const [query, setQuery] = React.useState("");
  const { data, error, loading } = useResource(() => fetchLibrary(), []);
  const folders = React.useMemo(
    () => buildFolders(data || [], buildRibbon(access), lang, navLabel),
    [data, access, lang],
  );
  // Pressing Videos again, or a folder, is leaving the results.
  React.useEffect(() => setQuery(""), [key]);

  let body: React.ReactNode;
  if (loading) body = <FolderSkeleton label={tr("Loading videos")} />;
  else if (error) body = <ErrorState message={error} />;
  else if (!folders.length) body = <EmptyState title={tr("No videos for you yet")} />;
  else if (query.trim())
    body = <Results folders={folders} query={query} lang={lang} onClear={() => setQuery("")} />;
  else body = <Browser folders={folders} lang={lang} />;

  return (
    <HelpFrame
      tab="videos"
      description={tr(
        "Short videos of the screens you use, narrated in French with English subtitles. Click a line of the transcript to jump to it.",
      )}
      search={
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
        />
      }
    >
      {body}
    </HelpFrame>
  );
}
