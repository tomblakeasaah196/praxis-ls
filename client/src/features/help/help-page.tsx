/**
 * The Help Center's Articles (doc/HELP_CENTER.md §3, §5): the product's own
 * guide, every article cut on the server to the screens and grants of the
 * person reading.
 *
 *   /help                              the folders: Getting Started, the families, Topics
 *   /help?family=monitor               the modules of a family
 *   /help?family=monitor&module=ai     the articles of a module
 *   /help?chapter=<slug>               an article: whole when it is short, else its parts
 *   /help?id=<section|task>            the part holding it, at the task
 *   /help?id=…&step=4                  …and the reader's own step 4, marked
 *
 * The Videos tab beside it is `/help/videos` (video-library.tsx).
 *
 * The search words stay in the page, never in the address: an address is
 * what a reload sends to the server, and nothing typed into Help is kept (§8.5).
 */
import * as React from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { buildRibbon } from "@/app/layout/ribbon-model";
import { useShell } from "@/app/layout/shell-context";
import { PageContainer } from "@/components/layout/page-container";
import { Input } from "@/components/ui/input";
import { ScreenError } from "@/components/connection/screen-error";
import i18n, { navT, tr, useLang } from "@/lib/i18n";
import { HelpFrame } from "./help-frame";
import { HelpResults } from "./help-results";
import { AnswerCard, AskButton } from "./help-answer";
import { useHelpAnswer, useHelpContents, useHelpSearch } from "./use-help";
import { FolderSkeleton } from "./folder-browser";
import { ArticleLibrary } from "./article-library";
import { ArticleReader, ReadingSkeleton } from "./article-reader";
import { buildArticleFolders, findArticle } from "./article-folders";

const navLabel = (english: string) => navT(i18n.t.bind(i18n), english);

export function HelpPage() {
  useLang();
  const lang = i18n.language?.startsWith("fr") ? "fr" : "en";
  const [params] = useSearchParams();
  const { access } = useShell();
  const contents = useHelpContents();
  const folders = React.useMemo(
    () => buildArticleFolders(contents.data?.chapters ?? [], buildRibbon(access), lang, navLabel),
    [contents.data, access, lang],
  );

  const id = params.get("id");
  const slug = params.get("chapter");
  const asked = Boolean(id || slug);
  const found = contents.data ? findArticle(contents.data, slug, id) : null;

  if (found && (found.part || found.chapter.whole)) {
    const n = Number(params.get("step"));
    return (
      <ArticleReader
        chapter={found.chapter}
        part={found.chapter.whole ? null : found.part}
        focusId={found.part ? id : null}
        step={Number.isInteger(n) && n > 0 ? n : null}
        folders={folders}
      />
    );
  }
  // A link into an article, before the contents say which: the shape of an
  // article, never the folders for a moment on the way to it.
  if (asked && !contents.data && !contents.error) {
    return (
      <PageContainer width="wide" className="pb-16">
        <div className="mx-auto max-w-[52rem]">
          <ReadingSkeleton />
        </div>
      </PageContainer>
    );
  }
  return (
    <ArticlesTab
      ask={Boolean(contents.data?.ask)}
      failure={contents.error ? <ScreenError message={contents.error} what={tr("Help Center")} onRetry={contents.reload} /> : null}
      waiting={!contents.data}
    >
      <ArticleLibrary folders={folders} opening={found?.chapter ?? null} missing={asked && !found} />
    </ArticlesTab>
  );
}

/** The tab: the search, and under it the results while there are words in the box, else the folders. */
function ArticlesTab({
  ask,
  waiting,
  failure,
  children,
}: {
  /** The organisation has Praxis AI on and budget left (decision 23). */
  ask: boolean;
  waiting: boolean;
  failure: React.ReactNode;
  children: React.ReactNode;
}) {
  const { key } = useLocation();
  const [q, setQ] = React.useState("");
  const search = useHelpSearch(q, { limit: 20 });
  const answer = useHelpAnswer(q);
  const typed = q.trim().length > 0;

  // Pressing Articles again, or a step of the trail, is leaving the results.
  React.useEffect(() => setQ(""), [key]);

  let body: React.ReactNode;
  if (failure) body = failure;
  else if (typed)
    body = (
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
    );
  else if (waiting) body = <FolderSkeleton label={tr("Loading the articles")} />;
  else body = children;

  return (
    <HelpFrame
      tab="articles"
      description={tr("Step-by-step guides to the screens you can open. Press ? on any screen to open Help beside it.")}
      search={
        <form
          role="search"
          className="flex gap-2"
          onSubmit={(e) => {
            // Enter asks, with AI on (§8.4), as in the panel.
            e.preventDefault();
            if (ask && typed) answer.ask();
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
          {ask ? <AskButton onAsk={answer.ask} busy={answer.loading} disabled={q.trim().length < 2} /> : null}
        </form>
      }
    >
      {body}
    </HelpFrame>
  );
}

export default HelpPage;
