/**
 * The Help Center (doc/HELP_CENTER.md §3, §5): the product's own guide, every
 * chapter cut on the server to the screens and grants of the person reading.
 *
 *   /help                         search, Getting Started, the chapters by area
 *   /help?id=<section|task>       the chapter holding it, scrolled to it
 *   /help?id=…&step=4             …and the reader's own step 4, marked
 *   /help?chapter=<slug>          a chapter from its top
 *
 * The search words stay in the page, never in the address: an address is
 * what a reload sends to the server, and nothing typed into Help is kept (§8.5).
 */
import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { openRaiseTicket } from "@/features/support/raise-ticket-bus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, LoadingRow } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { tr } from "@/lib/i18n";
import { helpHref, type HelpContents } from "./help-api";
import { GuideBody } from "./guide-body";
import { HelpResults } from "./help-results";
import {
  useHelpAnswer,
  useHelpChapter,
  useHelpContents,
  useHelpSearch,
} from "./use-help";
import { AnswerCard, AskButton } from "./help-answer";
import { VideoLibrary } from "./video-library";
import { ChaptersRail, PageRail } from "./chapter-rails";

/** The chapter that holds a section or task, from the reader's own contents. */
function chapterOf(contents: HelpContents, id: string): string | null {
  for (const c of contents.chapters) {
    for (const s of c.sections) {
      if (s.id === id || s.tasks.some((t) => t.id === id)) return c.slug;
    }
  }
  return null;
}

export function HelpPage() {
  const [params] = useSearchParams();
  const id = params.get("id");
  const stepRaw = Number(params.get("step"));
  const step = Number.isInteger(stepRaw) && stepRaw > 0 ? stepRaw : null;
  const contents = useHelpContents();

  if (contents.error) {
    return (
      <PageContainer width="reading">
        <PageHeader title={tr("Help Center")} />
        <ScreenError
          message={contents.error}
          what={tr("Help Center")}
          onRetry={contents.reload}
        />
      </PageContainer>
    );
  }
  if (!contents.data) {
    return (
      <PageContainer width="reading">
        <PageHeader title={tr("Help Center")} />
        <LoadingRow />
      </PageContainer>
    );
  }
  const slug =
    params.get("chapter") || (id ? chapterOf(contents.data, id) : null);
  if (slug && contents.data.chapters.some((c) => c.slug === slug)) {
    return (
      <ChapterView
        slug={slug}
        focusId={id}
        step={step}
        contents={contents.data}
      />
    );
  }
  return (
    <HomeView
      contents={contents.data}
      missing={Boolean(id || params.get("chapter"))}
    />
  );
}

function HomeView({
  contents,
  missing,
}: {
  contents: HelpContents;
  missing: boolean;
}) {
  const navigate = useNavigate();
  const [q, setQ] = React.useState("");
  const search = useHelpSearch(q, { limit: 20 });
  const answer = useHelpAnswer(q);
  const typed = q.trim().length > 0;
  const first = contents.chapters.filter((c) => c.order !== null);
  const byArea = contents.chapters.filter((c) => c.order === null);

  return (
    // A phone reads it as one column, as it always has; a computer uses its width
    // (decision 30): the guides and videos as grids, and the answer beside the results.
    <PageContainer width="wide" className="pb-16">
      <PageHeader
        title={tr("Help Center")}
        description={tr(
          "Step-by-step guides to the screens you can open. Press ? on any screen to open Help beside it.",
        )}
        action={
          <div className="flex flex-wrap gap-2">
            {/* The way into the training videos, in the tenant's accent so it stands
                apart from the outlined report button beside it. */}
            <Button onClick={() => navigate("/help/videos")}>
              {tr("Watch Videos")}
            </Button>
            {/* @access:open reporting a problem to Praxis needs a session and no grant (support.routes.js is ungated). */}
            <Button variant="outline" onClick={() => openRaiseTicket()}>
              {tr("Report a Problem")}
            </Button>
          </div>
        }
      />

      <form
        role="search"
        className="mb-6 flex gap-2"
        onSubmit={(e) => {
          // Enter asks, with AI on (§8.4), as in the panel.
          e.preventDefault();
          if (contents.ask && typed) answer.ask();
        }}
      >
        <label htmlFor="help-search" className="sr-only">
          {tr("Search Help")}
        </label>
        <Input
          id="help-search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Search Help")}
          autoComplete="off"
          maxLength={120}
          className="min-w-0 flex-1"
        />
        {contents.ask ? (
          <AskButton
            onAsk={answer.ask}
            busy={answer.loading}
            disabled={q.trim().length < 2}
          />
        ) : null}
      </form>

      {typed ? (
        // One column on a phone (the answer, the sections, the moments); on a
        // computer the sections on the left and the answer and moments beside them.
        <div className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,28rem)] lg:items-start lg:gap-x-8 lg:gap-y-4 lg:space-y-0">
          {answer.asked ? (
            <div className="lg:col-start-2 lg:row-start-1">
              <AnswerCard {...answer} />
            </div>
          ) : null}
          <HelpResults
            results={search.data ? search.data.results : null}
            moments={search.data ? search.data.moments : []}
            loading={search.loading}
            error={search.error}
            split
          />
        </div>
      ) : (
        <div className="space-y-8">
          {missing ? (
            <EmptyState
              title={tr("That part of Help is not available to you.")}
              className="p-6"
            />
          ) : null}
          {!contents.chapters.length ? (
            <EmptyState title={tr("Help has no chapters yet.")} />
          ) : null}
          {first.map((c) => (
            <ChapterCard key={c.slug} chapter={c} lead />
          ))}
          {byArea.length ? (
            <section aria-labelledby="help-by-area" className="space-y-3">
              <h2 id="help-by-area" className="text-h3 font-semibold">
                {tr("Guides by Area")}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {byArea.map((c) => (
                  <ChapterCard key={c.slug} chapter={c} />
                ))}
              </div>
            </section>
          ) : null}
          <VideoLibrary
            empty="nothing"
            columns={4}
            headingId="help-videos"
            heading={
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="help-videos" className="text-h3 font-semibold">
                  {tr("Videos")}
                </h2>
                <Link
                  to="/help/videos"
                  className="text-sm text-primary-ink hover:underline"
                >
                  {tr("See All Videos")}
                </Link>
              </div>
            }
          />
        </div>
      )}
    </PageContainer>
  );
}

function ChapterCard({
  chapter: c,
  lead = false,
}: {
  chapter: HelpContents["chapters"][number];
  lead?: boolean;
}) {
  // Getting Started stands on its own (h2); an area's chapter sits under
  // Guides by Area (h3).
  const Heading = lead ? "h2" : "h3";
  return (
    // Getting Started spans the page on a computer: its name and summary on the
    // left, its sections in columns beside them. A phone stacks them, as before.
    <article
      className={
        lead
          ? "rounded-xl border border-primary bg-card p-4 lg:grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-x-10 lg:p-6"
          : "rounded-xl border bg-card p-4"
      }
    >
      <div>
        <Heading
          className={lead ? "text-h3 font-semibold" : "text-base font-semibold"}
        >
          <Link
            to={`/help?chapter=${encodeURIComponent(c.slug)}`}
            className="hover:text-primary-ink"
          >
            {c.title}
          </Link>
        </Heading>
        <p className="mt-0.5 text-sm text-muted-foreground">{c.summary}</p>
      </div>
      <ul
        className={
          lead
            ? "mt-3 space-y-1 lg:mt-0 lg:columns-2 lg:gap-8 xl:columns-3"
            : "mt-3 space-y-1"
        }
      >
        {c.sections.map((s) => (
          <li key={s.id}>
            <Link
              to={helpHref(s.id)}
              className="text-sm text-primary-ink hover:underline"
            >
              {s.title}
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

function ChapterView({
  slug,
  focusId,
  step,
  contents,
}: {
  slug: string;
  focusId: string | null;
  step: number | null;
  contents: HelpContents;
}) {
  const chapter = useHelpChapter(slug);
  const data = chapter.data;

  // Arrive at what was asked for: the step, else the section or task.
  React.useEffect(() => {
    if (!data || !focusId) {
      window.scrollTo({ top: 0 });
      return;
    }
    const target =
      (step && document.getElementById(`${focusId}-step-${step}`)) ||
      document.getElementById(focusId);
    target?.scrollIntoView({ block: "start" });
  }, [data, focusId, step]);

  // Three columns on a computer (decision 29): the chapters on the left from lg,
  // On This Page and the chapter's video moments on the right from xl, the text
  // between them at a reading measure. A phone reads the middle column alone.
  return (
    <PageContainer width="wide" className="pb-16">
      <div className="lg:grid lg:grid-cols-[15rem_minmax(0,52rem)] lg:justify-center lg:gap-10 xl:grid-cols-[15rem_minmax(0,52rem)_16rem]">
        {data ? (
          <aside className="hidden lg:block">
            <ChaptersRail contents={contents} current={data} />
          </aside>
        ) : null}
        <div className={data ? "min-w-0" : "min-w-0 lg:col-span-full"}>
          <div className="mx-auto max-w-reading lg:max-w-none">
            <nav aria-label={tr("Breadcrumb")} className="mb-2 text-sm">
              <Link to="/help" className="text-primary-ink hover:underline">
                {tr("Help Center")}
              </Link>
            </nav>
            {chapter.error ? (
              <ScreenError
                message={chapter.error}
                what={tr("Help Center")}
                onRetry={chapter.reload}
              />
            ) : !data ? (
              <LoadingRow />
            ) : (
              <article className="space-y-8">
                <PageHeader title={data.title} description={data.summary} />
                <nav
                  aria-labelledby="help-in-chapter"
                  className="rounded-xl border bg-card p-4 lg:hidden"
                >
                  <h2
                    id="help-in-chapter"
                    className="mb-2 text-sm font-semibold"
                  >
                    {tr("In This Chapter")}
                  </h2>
                  <ul className="space-y-1 text-sm">
                    {data.sections.map((s) => (
                      <li key={s.id}>
                        <a
                          href={`#${s.id}`}
                          className="text-primary-ink hover:underline"
                        >
                          {s.title}
                        </a>
                        {s.blocks.some((b) => b.kind === "task") ? (
                          <ul className="mt-1 space-y-1 border-l pl-3">
                            {s.blocks.flatMap((b) =>
                              b.kind === "task"
                                ? [
                                    <li key={b.id}>
                                      <a
                                        href={`#${b.id}`}
                                        className="text-muted-foreground hover:text-primary-ink hover:underline"
                                      >
                                        {b.title}
                                      </a>
                                    </li>,
                                  ]
                                : [],
                            )}
                          </ul>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </nav>
                {data.intro.length ? (
                  <div className="space-y-3">
                    <GuideBody
                      blocks={data.intro}
                      chapter={data.slug}
                      from="page"
                    />
                  </div>
                ) : null}
                {data.sections.map((s) => (
                  <section
                    key={s.id}
                    id={s.id}
                    aria-labelledby={`${s.id}-title`}
                    className="scroll-mt-24 space-y-3 border-t pt-6"
                  >
                    <h2 id={`${s.id}-title`} className="text-h3 font-semibold">
                      {s.title}
                    </h2>
                    <GuideBody
                      blocks={s.blocks}
                      chapter={data.slug}
                      from="page"
                      holder={s.id}
                      focus={focusId ? { id: focusId, step } : null}
                    />
                  </section>
                ))}
              </article>
            )}
          </div>
        </div>
        {data ? (
          <aside className="hidden xl:block">
            <PageRail chapter={data} />
          </aside>
        ) : null}
      </div>
    </PageContainer>
  );
}

export default HelpPage;
