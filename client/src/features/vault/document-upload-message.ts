import { tr, tv } from "@/lib/i18n";

/**
 * What the toast says once every file is in: the file by its title when one file of the Library alone was
 * titled, otherwise how many. A record's paper is named by its type and number only once it is listed.
 * Its own file so `document-upload.tsx` exports components only (fast refresh).
 */
export function arrivedMessage({ newVersion, count, title }: { newVersion: boolean; count: number; title: string }): string {
  if (newVersion) return tr("The new version is in the Library.");
  if (count > 1) return tv("{{count}} documents are in the Library.", { count });
  if (title) return tv("{{name}} is in the Library.", { name: title });
  return tr("The document is in the Library.");
}
