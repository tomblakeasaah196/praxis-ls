/**
 * The Help Center's API (doc/HELP_CENTER.md §9). Every answer arrives already
 * cut to the reader: the client never parses Markdown and never decides who
 * may read what, it renders the tree it is given.
 *
 * The search and Ask are POSTs, so the words never travel in an address a log
 * keeps (§8.5); the box refuses exactly what the API refuses (`help.searchBody`,
 * `help.answerBody`).
 */
import {
  help,
  type HelpAnswer,
  type HelpChapter,
  type HelpContents,
  type HelpForScreen,
  type HelpSearchResults,
} from "@praxis/shared";
import { fetchObjectUrl, tenant } from "@/lib/api-client";

export type {
  HelpAnswer,
  HelpAnswerSource,
  HelpBlock,
  HelpChapter,
  HelpContents,
  HelpForScreen,
  HelpInline,
  HelpMoment,
  HelpSearchResult,
  HelpSearchResults,
  HelpSection,
} from "@praxis/shared";

export const helpHref = help.helpHref;
export const momentHref = help.momentHref;
/** Where a chapter opens: whole when it is short, else on the list of its parts. */
export const chapterHref = (slug: string) => `/help?chapter=${encodeURIComponent(slug)}`;

/** `lang`: the reader's own; chapters with a French file come back in French. */
export const getContents = (lang: "en" | "fr", signal?: AbortSignal) => tenant<HelpContents>(`/help?lang=${lang}`, { signal });

/** `lang`: the reader's own, for the chapter's words (where it has its French) and its video moments. */
export const getChapter = (slug: string, lang: "en" | "fr", signal?: AbortSignal) =>
  tenant<HelpChapter>(`/help/chapters/${encodeURIComponent(slug)}?lang=${lang}`, { signal });

/** `lang`: the language a moment's line is shown in on the panel, the reader's own. */
export const getForScreen = (route: string, lang: "en" | "fr", signal?: AbortSignal) =>
  tenant<HelpForScreen>(`/help/for-screen?route=${encodeURIComponent(route)}&lang=${lang}`, { signal });

/** True when the words are ones the API would search. */
export const searchableHelp = (q: string) => help.searchBody.safeParse({ q }).success;

const NONE: HelpSearchResults = { results: [], total: 0, offset: 0, limit: 0, moments: [], meaning: false };

export async function searchHelp(
  q: string,
  opts: { offset?: number; limit?: number; prefix?: boolean; lang?: "en" | "fr"; signal?: AbortSignal } = {},
): Promise<HelpSearchResults> {
  const body = help.searchBody.safeParse({
    q,
    ...(opts.offset ? { offset: opts.offset } : {}),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.prefix ? { prefix: true } : {}),
    ...(opts.lang ? { lang: opts.lang } : {}),
  });
  if (!body.success) return NONE;
  return tenant<HelpSearchResults>("/help/search", { method: "POST", body: body.data, signal: opts.signal });
}

/**
 * Ask (§8.4): the short cited answer, or `answer: null` when there is none to
 * give (AI off, the budget used up, a failed call, results that do not answer).
 * Null is not an error: the results stand alone.
 */
export async function askHelp(q: string, lang: "en" | "fr", signal?: AbortSignal): Promise<HelpAnswer> {
  const body = help.answerBody.safeParse({ q, lang });
  if (!body.success) return { answer: null };
  return tenant<HelpAnswer>("/help/answer", { method: "POST", body: body.data, signal });
}

/**
 * A picture, as an object URL: it is served to a signed-in reader only, so a
 * plain `src` (which cannot carry the Bearer token) would be refused. The
 * caller revokes it (use-help-picture.ts).
 */
export const fetchPicture = (chapter: string, shot: string, device: "desktop" | "phone", signal?: AbortSignal) =>
  fetchObjectUrl(`/tenant/help/images/${encodeURIComponent(chapter)}/${encodeURIComponent(`${shot}.${device}.webp`)}`, signal);
