/**
 * The Help Center's API (doc/HELP_CENTER.md §9). Every answer arrives already
 * cut to the reader: the client never parses Markdown and never decides who
 * may read what, it renders the tree it is given.
 *
 * The search is a POST, so the words never travel in an address a log keeps
 * (§8.5); the box refuses exactly what the API refuses (`help.searchBody`).
 */
import {
  help,
  type HelpChapter,
  type HelpContents,
  type HelpForScreen,
  type HelpSearchResults,
} from "@praxis/shared";
import { fetchObjectUrl, tenant } from "@/lib/api-client";

export type {
  HelpBlock,
  HelpChapter,
  HelpContents,
  HelpForScreen,
  HelpInline,
  HelpSearchResult,
  HelpSearchResults,
} from "@praxis/shared";

export const helpHref = help.helpHref;

export const getContents = (signal?: AbortSignal) => tenant<HelpContents>("/help", { signal });

export const getChapter = (slug: string, signal?: AbortSignal) =>
  tenant<HelpChapter>(`/help/chapters/${encodeURIComponent(slug)}`, { signal });

export const getForScreen = (route: string, signal?: AbortSignal) =>
  tenant<HelpForScreen>(`/help/for-screen?route=${encodeURIComponent(route)}`, { signal });

/** True when the words are ones the API would search. */
export const searchableHelp = (q: string) => help.searchBody.safeParse({ q }).success;

const NONE: HelpSearchResults = { results: [], total: 0, offset: 0, limit: 0 };

export async function searchHelp(
  q: string,
  opts: { offset?: number; limit?: number; prefix?: boolean; signal?: AbortSignal } = {},
): Promise<HelpSearchResults> {
  const body = help.searchBody.safeParse({
    q,
    ...(opts.offset ? { offset: opts.offset } : {}),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.prefix ? { prefix: true } : {}),
  });
  if (!body.success) return NONE;
  return tenant<HelpSearchResults>("/help/search", { method: "POST", body: body.data, signal: opts.signal });
}

/**
 * A picture, as an object URL: it is served to a signed-in reader only, so a
 * plain `src` (which cannot carry the Bearer token) would be refused. The
 * caller revokes it (use-help-picture.ts).
 */
export const fetchPicture = (chapter: string, shot: string, device: "desktop" | "phone", signal?: AbortSignal) =>
  fetchObjectUrl(`/tenant/help/images/${encodeURIComponent(chapter)}/${encodeURIComponent(`${shot}.${device}.webp`)}`, signal);
