/**
 * Folders in an address, for both tabs of the Help Center (doc/HELP_CENTER.md
 * §5.5, §7.5): `?family=monitor`, then `&module=workspace`. The folder open is
 * in the address, so Back, a reload and a shared link all land in it.
 */

/** Where a folder opens: the tab's own page, at a family, or at one of its modules. */
export function folderHref(tab: "/help" | "/help/videos", family?: string, module?: string): string {
  if (!family) return tab;
  const q = new URLSearchParams({ family });
  if (module && module !== family) q.set("module", module);
  return `${tab}?${q.toString()}`;
}

/** A family as both tabs draw it. `flat`: it holds its items directly, with no modules to choose from. */
export type Folder<M extends { key: string }> = { key: string; label: string; flat: boolean; modules: M[] };

/**
 * The folder an address names, among this reader's own: an address naming one
 * they do not have opens none. A family with ONE module in it opens on that
 * module: a page showing a single folder is a press that chooses nothing.
 */
export function openFolder<M extends { key: string }>(
  folders: Folder<M>[],
  params: URLSearchParams,
): { family?: Folder<M>; module?: M } {
  const family = folders.find((f) => f.key === params.get("family"));
  if (!family) return {};
  const module =
    family.flat || family.modules.length === 1
      ? family.modules[0]
      : family.modules.find((m) => m.key === params.get("module"));
  return { family, module };
}
