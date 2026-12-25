import { linkDetect } from "@praxis/shared";
import { areaForPath } from "@/app/layout/areas";
import { labelForPath } from "@/app/layout/nav-trail";
import { tr } from "@/lib/i18n";

export type DetectedLink = ReturnType<typeof linkDetect.extractLinks>[number];

/**
 * A page of this app whose whole address was copied from the browser bar
 * (MAI-26): the same link as the one Praxis writes itself, opening in the same
 * window. A record is named by what it is, any other screen by its name in the
 * menu. Everybody else's site, and an address of ours that is not a screen (a
 * file, a page of the website), come back as they were found.
 */
function asPage(link: DetectedLink): DetectedLink {
  if (link.kind !== "web") return link;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin) return link;
  const path = `${url.pathname}${url.search}`;
  const [record] = linkDetect.extractLinks(path);
  const named = record?.kind === "app" && record.raw === path ? record.label : null;
  if (!named && !areaForPath(url.pathname)) return link;
  // The rest of `link` is where it stands in the message, which is still the long address's place.
  return { ...link, kind: "app", href: path, label: named || labelForPath(url.pathname).label };
}

/** The links of a message, with our own pages recognised however they were written. */
export function messageLinks(text: string): DetectedLink[] {
  return linkDetect.extractLinks(text).map(asPage);
}

/** The words of a message where nothing can be pressed (the conversation list):
 *  a page of ours reads as its name, any other address as it was typed. */
export function wordsOf(text: string): string {
  let out = "";
  let cursor = 0;
  for (const link of messageLinks(text)) {
    out += text.slice(cursor, link.start) + (link.kind === "app" && link.label ? tr(link.label) : link.raw);
    cursor = link.end;
  }
  return out + text.slice(cursor);
}
