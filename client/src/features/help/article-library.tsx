/**
 * The Articles tab (doc/HELP_CENTER.md §5.5): the reader's folders, one press
 * at a time. The families, Getting Started first and Topics last; a family's
 * modules; a module's articles. The folder open is the address's `?family=` and
 * `?module=`, and `?chapter=` opens a long article on the list of its parts.
 *
 * Every list here comes from the contents, which the page already holds, so a
 * folder opens at once. An article's own words are asked for when its list is
 * opened: its introduction sits under the list, and its parts are then ready.
 */
import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { EmptyState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { chapterHref, helpHref } from "./help-api";
import { GuideBody } from "./guide-body";
import { FolderGrid, FolderTile, FolderTrail } from "./folder-browser";
import { familyIcon, moduleIcon } from "./folder-icon";
import { folderHref, openFolder } from "./folder-place";
import {
  articleCount,
  insideFamily,
  insideModule,
  nestParts,
  placeOf,
  soleArticle,
  type ArticleFamily,
  type ArticleGroup,
  type ArticleModule,
  type Chapter,
  type Part,
} from "./article-folders";
import { articleSteps, type Step } from "./article-steps";
import { useHelpChapter } from "./use-help";

/** "3 Articles", "1 Article": one phrase, because French counts in lower case ("3 articles"). */
const countOf = (n: number) => (n === 1 ? tv("{{n}} Article", { n }) : tv("{{n}} Articles", { n }));

export function ArticleLibrary({
  folders,
  opening,
  missing,
}: {
  folders: ArticleFamily[];
  /** A long article the address names: its list of parts is the page. */
  opening: Chapter | null;
  /** The address names something this reader does not have. */
  missing: boolean;
}) {
  const [params] = useSearchParams();
  const { family, module } = openFolder(folders, params);

  if (opening) {
    const place = placeOf(folders, opening.slug);
    const steps = articleSteps(place, opening);
    return (
      <Inside steps={steps}>
        <Opening chapter={opening} title={steps[steps.length - 1].label} />
      </Inside>
    );
  }
  if (family && module) {
    return (
      <Inside steps={articleSteps({ family, module }, null)}>
        <ModuleFolder module={module} />
      </Inside>
    );
  }
  if (family) {
    return (
      <Inside steps={[{ label: tr("Articles"), to: "/help" }, { label: family.label }]}>
        <FolderGrid label={tr("Modules")}>
          {family.modules.map((m) => (
            <FolderTile
              key={m.key}
              to={folderHref("/help", family.key, m.key)}
              label={m.label}
              count={countOf(articleCount([m]))}
              inside={insideModule(m)}
              Icon={moduleIcon(m.key)}
            />
          ))}
        </FolderGrid>
      </Inside>
    );
  }
  return (
    <>
      {missing ? <EmptyState title={tr("That part of Help is not available to you.")} className="p-6" /> : null}
      {folders.length ? (
        <FolderGrid label={tr("Folders")}>
          {folders.map((f) => (
            <FolderTile
              key={f.key}
              to={folderHref("/help", f.key)}
              label={f.label}
              count={countOf(articleCount(f.modules))}
              inside={insideFamily(f)}
              Icon={familyIcon(f)}
            />
          ))}
        </FolderGrid>
      ) : (
        <EmptyState title={tr("Help has no articles yet.")} />
      )}
    </>
  );
}

function Inside({ steps, children }: { steps: Step[]; children: React.ReactNode }) {
  return (
    <div className="space-y-5">
      <FolderTrail steps={steps} />
      {children}
    </div>
  );
}

/**
 * A module's articles. One long article alone IS the module's page: its parts,
 * with no single card to press on the way. Several are a card each, their parts
 * under them; a short one is its card, which opens it.
 */
function ModuleFolder({ module: m }: { module: ArticleModule }) {
  const articles = m.groups.filter((g) => !g.elsewhere);
  const also = m.groups.filter((g) => g.elsewhere).flatMap((g) => g.parts);
  const sole = soleArticle(m);
  if (sole) {
    return (
      <>
        <Opening chapter={sole.chapter} title={m.label} />
        {also.length ? <Also parts={also} /> : null}
      </>
    );
  }
  return (
    <section aria-labelledby="help-folder" className="space-y-5">
      {/* The trail just above names the folder; this names the region under it. */}
      <h2 id="help-folder" className="sr-only">
        {m.label}
      </h2>
      {articles.length ? (
        <ul aria-label={tr("Articles")} className="gap-x-4 lg:columns-2 2xl:columns-3">
          {articles.map((g) => (
            <ArticleCard key={g.chapter.slug} group={g} />
          ))}
        </ul>
      ) : (
        <PartList parts={also} />
      )}
      {articles.length && also.length ? <Also parts={also} /> : null}
    </section>
  );
}

/** Parts of another module's article about this one. */
function Also({ parts }: { parts: Part[] }) {
  return (
    <section aria-labelledby="help-also" className="space-y-3 border-t pt-5">
      <h3 id="help-also" className="text-base font-semibold">
        {tr("See Also")}
      </h3>
      <PartList parts={parts} />
    </section>
  );
}

function ArticleCard({ group: { chapter: c, title, parts } }: { group: ArticleGroup }) {
  return (
    <li className="mb-4 break-inside-avoid rounded-lg border bg-card p-4">
      <h3 className="font-medium">
        <Link to={chapterHref(c.slug)} className="text-primary-ink hover:underline">
          {title}
        </Link>
      </h3>
      <p className="mt-0.5 text-sm text-muted-foreground">{c.summary}</p>
      {c.whole ? null : (
        <ul className="mt-3 gap-x-6 border-t pt-2 sm:columns-2">
          {parts.map((p) => (
            <li key={p.id} className="break-inside-avoid">
              <Link to={helpHref(p.id)} className="block py-1 text-sm hover:text-primary-ink hover:underline">
                {p.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** A long article before a part is chosen: its parts first, then its introduction. */
function Opening({ chapter: c, title }: { chapter: Chapter; title: string }) {
  const { data } = useHelpChapter(c.slug);
  return (
    <section aria-labelledby="help-article" className="space-y-4">
      {/* The trail just above names the article; this names the region under it. */}
      <h2 id="help-article" className="sr-only">
        {title}
      </h2>
      <p className="max-w-reading text-sm text-muted-foreground">{c.summary}</p>
      <PartList parts={c.sections} />
      {data?.intro.length ? (
        <section aria-labelledby="help-introduction" lang={data.lang} className="max-w-reading space-y-3 border-t pt-5">
          <h3 id="help-introduction" className="text-base font-semibold">
            {tr("Introduction")}
          </h3>
          <GuideBody blocks={data.intro} chapter={data.slug} from="page" />
        </section>
      ) : null}
    </section>
  );
}

const ROW =
  "block rounded-md border bg-card px-3 py-2.5 text-sm transition-colors hover:border-primary hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The parts of an article, read down each column; a screen's tabs under their screen. */
function PartList({ parts }: { parts: Part[] }) {
  const rows = nestParts(parts);
  return (
    <ul aria-label={tr("Articles")} className={cn("gap-x-4", rows.length > 1 && "sm:columns-2", rows.length > 6 && "xl:columns-3")}>
      {rows.map(({ part, under }) => (
        <li key={part.id} className="mb-2 break-inside-avoid">
          <Link to={helpHref(part.id)} className={cn(ROW, "font-medium")}>
            {part.title}
          </Link>
          {under.length ? (
            <ul className="ml-3 mt-1 border-l pl-3">
              {under.map((p) => (
                <li key={p.id}>
                  <Link to={helpHref(p.id)} className="block py-1 text-sm hover:text-primary-ink hover:underline">
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
