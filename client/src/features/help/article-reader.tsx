/**
 * An article being read (doc/HELP_CENTER.md decisions 29 and 40): one part of a
 * long one, with the part before and the part after at its foot, or the whole
 * of a short one.
 *
 * Its trail and its title come from the contents, so they are on the page at
 * once and only the words are waited for. Three columns on a computer: the
 * article's parts on the left from lg, On This Page and the video moments on
 * the right from xl, the text between them at a reading measure. A phone reads
 * the middle column, with On This Page as a box above the text.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { helpHref, type HelpSection } from "./help-api";
import { GuideBody } from "./guide-body";
import { useHelpChapter } from "./use-help";
import { ArticleRail, OnThisPage, PageRail } from "./chapter-rails";
import { FolderTrail } from "./folder-browser";
import { placeOf, type ArticleFamily, type Chapter, type Part } from "./article-folders";
import { articleSteps } from "./article-steps";
import { placesOf } from "./use-place-in-view";

const COLUMNS =
  "lg:grid lg:grid-cols-[15rem_minmax(0,52rem)] lg:justify-center lg:gap-10 xl:grid-cols-[15rem_minmax(0,52rem)_16rem]";

/** The shell's one scroll container (app-shell.tsx): the window itself never scrolls. */
function toTop() {
  const main = document.getElementById("main-content");
  if (main) main.scrollTop = 0;
}

export function ArticleReader({
  chapter,
  part,
  focusId,
  step,
  folders,
}: {
  chapter: Chapter;
  /** The part to read; null for an article that opens whole. */
  part: Part | null;
  /** The section or task the address names, and the reader's own step of it. */
  focusId: string | null;
  step: number | null;
  folders: ArticleFamily[];
}) {
  const { data, error, reload } = useHelpChapter(chapter.slug);
  const place = placeOf(folders, chapter.slug, part?.id);
  const sections = React.useMemo(
    () => (data ? (part ? data.sections.filter((s) => s.id === part.id) : data.sections) : []),
    [data, part],
  );
  const places = React.useMemo(() => placesOf(sections, Boolean(part)), [sections, part]);
  const focus = focusId ? { id: focusId, step } : null;

  // Arrive at what was asked for: the step, else the task or section; a page
  // opened for itself, from its top. Not again when the guide is checked behind it.
  const here = part?.id ?? null;
  const ready = Boolean(data);
  React.useEffect(() => {
    const at = focusId && step ? document.getElementById(`${focusId}-step-${step}`) : null;
    const target = at ?? (focusId && focusId !== here ? document.getElementById(focusId) : null);
    if (ready && target) target.scrollIntoView({ block: "start" });
    else toTop();
  }, [ready, chapter.slug, here, focusId, step]);

  const at = part ? chapter.sections.findIndex((s) => s.id === part.id) : -1;
  const before = at > 0 ? chapter.sections[at - 1] : null;
  const after = at >= 0 ? (chapter.sections[at + 1] ?? null) : null;

  return (
    <PageContainer width="wide" className="pb-16">
      <div className={COLUMNS}>
        <aside className="hidden lg:block">
          <ArticleRail chapter={chapter} part={part} place={place} />
        </aside>
        <article className="min-w-0">
          <FolderTrail steps={articleSteps(place, chapter, part)} className="mb-3" />
          <PageHeader title={part ? part.title : chapter.title} description={part ? undefined : chapter.summary} />
          {error ? (
            <ScreenError message={error} what={tr("Help Center")} onRetry={reload} />
          ) : !data ? (
            <ReadingSkeleton />
          ) : !sections.length ? (
            <EmptyState title={tr("That part of Help is not available to you.")} />
          ) : (
            <div lang={data.lang} className="space-y-8">
              {places.length > 1 ? (
                <div className="rounded-lg border bg-card p-4 xl:hidden">
                  <OnThisPage places={places} headingId="help-on-this-page-top" />
                </div>
              ) : null}
              {part ? (
                <section id={part.id} aria-label={part.title} className="space-y-3">
                  <GuideBody blocks={sections[0].blocks} chapter={data.slug} from="page" holder={part.id} focus={focus} under={1} />
                </section>
              ) : (
                <>
                  {data.intro.length ? (
                    <div className="space-y-3">
                      <GuideBody blocks={data.intro} chapter={data.slug} from="page" />
                    </div>
                  ) : null}
                  {sections.map((s) => (
                    <WholeSection key={s.id} section={s} chapter={data.slug} focus={focus} />
                  ))}
                </>
              )}
            </div>
          )}
          {before || after ? (
            <nav aria-label={tr("Previous and Next")} className="mt-10 grid gap-3 border-t pt-5 sm:grid-cols-2">
              {before ? <Turn part={before} label={tr("Previous")} /> : <span className="hidden sm:block" />}
              {after ? <Turn part={after} label={tr("Next")} next /> : null}
            </nav>
          ) : null}
        </article>
        <aside className="hidden xl:block">
          {data ? <PageRail places={places} sections={sections} moments={part ? [] : data.moments} /> : null}
        </aside>
      </div>
    </PageContainer>
  );
}

function WholeSection({
  section: s,
  chapter,
  focus,
}: {
  section: HelpSection;
  chapter: string;
  focus: { id: string; step: number | null } | null;
}) {
  return (
    <section id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-6 space-y-3 border-t pt-6">
      <h2 id={`${s.id}-title`} className="text-h3 font-semibold">
        {s.title}
      </h2>
      <GuideBody blocks={s.blocks} chapter={chapter} from="page" holder={s.id} focus={focus} />
    </section>
  );
}

/** The part before or after, by its name. */
function Turn({ part, label, next = false }: { part: Part; label: string; next?: boolean }) {
  return (
    <Link
      to={helpHref(part.id)}
      rel={next ? "next" : "prev"}
      className={cn(
        "group rounded-lg border bg-card px-4 py-3 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        next && "sm:text-right",
      )}
    >
      <span className="micro block">{label}</span>
      <span className="block text-sm font-medium group-hover:text-primary-ink">{part.title}</span>
    </Link>
  );
}

/** An article's words before they arrive, in the shape they will take. */
export function ReadingSkeleton() {
  return (
    <div role="status" aria-label={tr("Loading the article")} className="space-y-4">
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="aspect-[1440/900] w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
    </div>
  );
}
