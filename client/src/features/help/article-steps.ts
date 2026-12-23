/**
 * The trail above an article: Articles › Monitor › My Workspace › Tasks
 * (doc/HELP_CENTER.md §5.5). Every step but the last goes back to it, and the
 * last is the page being read.
 */
import { tr } from "@/lib/i18n";
import { chapterHref, helpHref } from "./help-api";
import { folderHref } from "./folder-place";
import { nestParts, soleArticle, type ArticlePlace, type Chapter, type Part } from "./article-folders";

export type Step = { label: string; to?: string };

/**
 * @param place    the folder it is in; null when no folder of this reader's lists it
 * @param chapter  the article, or null for the folder's own page
 * @param part     the part being read, when the article opens a part at a time
 */
export function articleSteps(place: ArticlePlace | null, chapter: Chapter | null, part: Part | null = null): Step[] {
  const steps: Step[] = [{ label: tr("Articles"), to: "/help" }];
  if (place) {
    const { family, module } = place;
    // A family with one module opens on it (openFolder), so its name leads nowhere new.
    if (!family.flat) {
      steps.push({ label: family.label, to: family.modules.length > 1 ? folderHref("/help", family.key) : undefined });
    }
    steps.push({ label: module.label, to: folderHref("/help", family.key, module.key) });
  }
  if (chapter) {
    const group = place?.module.groups.find((g) => g.chapter.slug === chapter.slug);
    // A module's one long article is the module's own page, so it is not a step of its own;
    // neither is another module's, for a part of it read from this one's folder.
    const isFolder = Boolean(place && group && (group.elsewhere || soleArticle(place.module) === group));
    if (!isFolder) steps.push({ label: group?.title ?? chapter.title, to: chapterHref(chapter.slug) });
  }
  if (chapter && part) {
    const over = nestParts(chapter.sections).find((n) => n.under.some((p) => p.id === part.id));
    if (over) steps.push({ label: over.part.title, to: helpHref(over.part.id) });
    steps.push({ label: part.title });
  }
  const last = steps[steps.length - 1];
  steps[steps.length - 1] = { label: last.label };
  return steps;
}
