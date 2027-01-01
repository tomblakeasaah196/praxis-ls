/**
 * The LIST's half of a record 360 — how a row opens, and where `?focus=` goes.
 *
 * Split from `components/record-360.tsx` because that file exports components
 * and this exports a hook and two path helpers; `react-refresh/only-export-
 * components` is right that mixing them costs fast refresh, and the same
 * convention already separates `features/operations/shared.ts` from its
 * `components.tsx`.
 *
 * The components that draw a 360 are in `components/record-360.tsx`. The rule
 * the pair implements is doc/FRONTEND_GUIDE.md §3.11.
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useIsDesktop } from "@/lib/use-media-query";
import { sameScreen } from "@/app/layout/nav-trail";
import { useNavTrail, useRecordParam } from "@/app/layout/nav-trail-context";

/** What an address says about the INSIDE of a record (`lib/use-url-tab.ts`):
 *  its tab, the field to ring, the window to open on arrival. */
const INSIDE = ["tab", "field", "edit", "row"] as const;

/**
 * Those parts of an address, for the other shell of the same record. Without
 * them "look at the milestones of this file", sent from a desktop, opened on a
 * phone as the file's first tab. The rest of the query is the list's own.
 */
export function insideRecord(search: string | URLSearchParams): string {
  const from = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of INSIDE) {
    const value = from.get(key);
    if (value) kept.set(key, value);
  }
  return kept.toString();
}

/** `<base>/<id>` — the one place the route is spelled. `inside` is what
 *  `insideRecord` kept of the address the reader came with. */
export const recordPath = (basePath: string, id: string, inside = "") =>
  `${basePath}/${encodeURIComponent(id)}${inside ? `?${inside}` : ""}`;

/** `<base>?focus=<id>` — the sheet's address, and the deep link every screen
 *  that predates the route already writes. */
export const recordSheetPath = (basePath: string, id: string, inside = "") =>
  `${basePath}?focus=${encodeURIComponent(id)}${inside ? `&${inside}` : ""}`;

/** A list's own address: a record that was open over it is not where a reader goes back to. */
export function listAddress(url: string): string {
  const [path, query] = url.split("?");
  const kept = new URLSearchParams(query);
  for (const key of ["focus", ...INSIDE]) kept.delete(key);
  return kept.size ? `${path}?${kept}` : path;
}

/**
 * The address of a list as the reader left it: its search, its total, its page.
 * For the "← Transit Orders" link of a record's page, which went to the bare
 * list and lost all three. Opened from a link, with no list behind it, a record
 * goes back to the whole list.
 *
 * A list that is a view of another page (`/billing/invoices?view=ageing`) is found
 * by its view too: the other views of that page are other lists. `isList` is for a
 * page whose bare address shows one of its views to some and another to others
 * (`/hr/training`): it says which of them the record is in.
 */
export function useListAsLeft(basePath: string, isList?: (query: URLSearchParams) => boolean): string {
  const { steps } = useNavTrail();
  const own = [...new URLSearchParams(basePath.split("?")[1])];
  const holds = isList ?? ((query: URLSearchParams) => own.every(([key, value]) => query.get(key) === value));
  const left = steps(-1).find(
    ({ entry }) => sameScreen(entry.url, basePath) && holds(new URLSearchParams(entry.url.split("?")[1])),
  )?.entry.url;
  return left ? listAddress(left) : basePath;
}

/**
 * How a row opens, decided in JavaScript rather than in CSS.
 *
 * `hidden lg:block` is the right tool when both branches are cheap markup and
 * the wrong one here: it would mount the record twice, put a live focus trap in
 * a phone's accessibility tree and give a screen reader two of every heading.
 * `lib/use-media-query.ts` opens with that reasoning. It asks `matchMedia` on
 * the first render — it has to, because the exchange effect below runs in the
 * first commit, and a phone that reads as a desktop for that one commit is sent
 * to the route, handed back to `?focus=` by `<Record360Page>`, and sent to the
 * route again, forever (`record-360.test.tsx`).
 *
 * `?focus=<id>` means "open this record" wherever it came from — a drill-in from
 * another 360, a notification, the back arrow. On a phone that is the sheet,
 * which `useRecordParam` has already opened; on a desktop it is the page, so the
 * parameter is exchanged for the route with `replace` (nobody navigated to the
 * list-with-a-parameter as a destination, and leaving it in the history puts a
 * flicker between the record and the list on the way back).
 */
export function useRecordOpener<T>(
  basePath: string,
  rows: readonly T[] | null | undefined,
  idOf: (row: T) => string,
): {
  isDesktop: boolean;
  /** Give this to `onRowClick`. */
  openRecord: (row: T) => void;
  /** The record the SHEET should show. Always null on desktop. */
  sheetId: string | null;
  /**
   * The same record as a ROW, once the list holding it has loaded.
   *
   * A sheet that can paint its title on the first frame should — the row is
   * already in hand, and a dialog that opens headless and fills in a moment
   * later reads as a stutter. Detail views that fetch everything by id can
   * ignore this and use `sheetId`.
   */
  sheetRecord: T | null;
  closeSheet: () => void;
} {
  const isDesktop = useIsDesktop();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { id: focusId, record, open, close } = useRecordParam(rows, idOf, { inside: INSIDE });
  const focusParam = params.get("focus");
  const inside = insideRecord(params);

  React.useEffect(() => {
    if (isDesktop && focusParam)
      navigate(recordPath(basePath, focusParam, inside), { replace: true });
  }, [isDesktop, focusParam, inside, navigate, basePath]);

  const openRecord = React.useCallback(
    (row: T) => {
      if (isDesktop) navigate(recordPath(basePath, idOf(row)));
      // `open` writes `?focus=`, which is what makes the sheet a step the back
      // and forward arrows can reach (app/layout/nav-trail-context.tsx).
      else open(row);
    },
    // `idOf` is an inline arrow at every call site, so it is deliberately not a
    // dependency — same reasoning as useRecordParam's own ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDesktop, navigate, basePath, open],
  );

  return {
    isDesktop,
    openRecord,
    sheetId: isDesktop ? null : focusId,
    sheetRecord: isDesktop ? null : record,
    closeSheet: close,
  };
}
