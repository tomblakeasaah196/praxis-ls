/**
 * What a list is narrowed to, kept in the address: the search and the filters.
 *
 * ── WHY THE ADDRESS ────────────────────────────────────────────────────────
 *
 * A row opens a PAGE now (owner, 31 December 2026). The list behind it is
 * unmounted, so a search held in `useState` was gone when the reader pressed
 * Back: find a client's five drafts, open the first, come back to four hundred
 * records. The arrows of the left rail return to an ADDRESS, so what the reader
 * chose is written there, with `replace`: one step per list, not one per letter.
 * A link sent to a colleague opens the same rows.
 *
 * ── WHAT IT GIVES BACK ─────────────────────────────────────────────────────
 *
 *   asked        everything asked for, for `useRegister`. Nothing chosen is "".
 *   search       the props of `<SearchField>`, less its label. It waits for the
 *                reader to stop typing, so there is no debounce to add.
 *   set(k, v)    one filter. Choosing the value it already has takes it off,
 *                which is what a second press on a total does.
 *   change({..}) several at once, in one step: another status takes off what
 *                only the first one had.
 *   narrowed     something is asked for: `filtered` of `<ListPage>`.
 *   clear()      everything off, in one step.
 *
 * `opensOn` is what a list shows before anybody chose, when that is not
 * "everything": `{ status: "OPEN" }`. It is not written in the address, and
 * `narrowed` does not count it.
 *
 * @example
 * const find = useListFilters(["status"]);
 * const list = useRegister<Order>("/orders", find.asked, { opensBy: "-created_at", pageInAddress: true });
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { PAGE_PARAM } from "@/lib/use-register";

const SEARCH = "q";

/**
 * What every list writes in the address besides its own filters: its search, its
 * page and the row a link names. `leaves` of `useUrlTab`, for views that are
 * each a list: page 2 of one is not page 2 of the other.
 */
export const LIST_PARAMS: readonly string[] = [SEARCH, PAGE_PARAM, "focus"];

export function useListFilters<K extends string = never>(
  names: readonly K[] = [],
  opensOn: Partial<Record<K, string>> = {},
) {
  const [params, setParams] = useSearchParams();
  // Written at the call site, so new on every render: compared by what they say.
  const spec = JSON.stringify([names, opensOn]);

  const asked = React.useMemo(() => {
    const [keys, first] = JSON.parse(spec) as [K[], Partial<Record<K, string>>];
    const all = { q: (params.get(SEARCH) ?? "").trim() } as Record<K | "q", string>;
    for (const key of keys) all[key] = params.get(key) ?? first[key] ?? "";
    return all;
  }, [params, spec]);

  const write = React.useCallback(
    (changes: Partial<Record<K | "q", string>>) => {
      const [, first] = JSON.parse(spec) as [K[], Partial<Record<K, string>>];
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(changes) as [K | "q", string][]) {
            // An empty word is written when the list opens on something else:
            // "all of them" is then a choice, and Back has to find it.
            const opens = key === SEARCH ? "" : (first[key as K] ?? "");
            if (value === opens) next.delete(key);
            else next.set(key, value);
          }
          // Another question starts on its first page.
          next.delete(PAGE_PARAM);
          return next;
        },
        { replace: true },
      );
    },
    [setParams, spec],
  );

  const set = React.useCallback(
    (key: K, value: string) => write({ [key]: value === asked[key] ? "" : value } as Partial<Record<K | "q", string>>),
    [write, asked],
  );

  const clear = React.useCallback(() => {
    const [keys, first] = JSON.parse(spec) as [K[], Partial<Record<K, string>>];
    write(Object.fromEntries([[SEARCH, ""], ...keys.map((k) => [k, first[k] ?? ""])]) as Record<K | "q", string>);
  }, [write, spec]);

  const onSearch = React.useCallback((q: string) => write({ q } as Partial<Record<K | "q", string>>), [write]);

  return {
    asked,
    // As typed, with its last space: the box would drop it under the reader's hand.
    search: { value: params.get(SEARCH) ?? "", onChange: onSearch },
    set,
    change: write,
    clear,
    narrowed: !!asked.q || (names as readonly K[]).some((k) => asked[k] !== (opensOn[k] ?? "")),
  };
}
