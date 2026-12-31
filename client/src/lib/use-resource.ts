/**
 * Shared data-fetch hooks — the four-states helper every wired screen uses.
 *
 * `useList(path)` fetches a tenant list endpoint into `{ rows, error, loading,
 * reload }`; `useResource(fn, deps)` does the same for a single/custom fetch.
 * 403 becomes a permission message (never a crash), matching FE_DESIGN_RULES §3.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PHASE 2 (audit F8 / F16): these are now THIN SHIMS OVER TANSTACK QUERY.
 *
 * The public shape is deliberately byte-for-byte what it was, because 161 call
 * sites depend on it and this migration has to be incremental — a screen gets
 * caching, request deduplication and stale-while-revalidate without being
 * touched. New code that needs pagination, infinite lists, mutations or
 * optimistic updates should use `useQuery`/`useMutation` from
 * `@tanstack/react-query` directly rather than extending these.
 *
 * `error` is a FORMATTED STRING, not an Error. That is the contract, and 16
 * sites used to pass it through `errMsg()` a second time — which, because a
 * string is not an `ApiError`, fell to the default branch and replaced the real
 * server message (403 permission text included) with "Something went wrong."
 * Those are fixed; do not reintroduce the pattern. `errMsg` is for a caught
 * exception, never for the `error` these hooks return.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tenant, tenantPaged, ApiError } from "./api-client";
import { TENANT_KEY, tenantKey } from "./query-client";
import { booksDayOf, booksDayText } from "./books-day";
import { tr } from "./i18n";
import { FRAGMENT, fieldSentence, serverWords } from "./server-words";
import { tokenStore } from "./token-store";
import {
  SERVICE_PAUSED_MESSAGE,
  isServicePaused,
  reportFailure,
  reportOnce,
} from "./fault-capture";

/**
 * A list endpoint answered with something that is not a list.
 *
 * The screen still shows an empty table rather than crashing, as before; what
 * changes is that somebody hears about it. Until 08/12/2026 the person saw
 * "No clients yet" on a tenant with three hundred clients and nothing anywhere
 * said the endpoint had changed shape. Once per path per page.
 */
function reportWrongShape(path: string, got: unknown): void {
  const shape = got === null ? "null" : Array.isArray(got) ? "array" : typeof got;
  const keys =
    got && typeof got === "object" && !Array.isArray(got)
      ? Object.keys(got as object).slice(0, 6).join(",")
      : "";
  reportOnce(`shape:${path.split("?")[0]}`, {
    kind: "shape",
    name: "WrongResponseShape",
    message: `GET /tenant${path.split("?")[0]} answered ${shape}, expected a list`,
    severity: "error",
    fatal: false,
    detail: { got: shape, keys },
  });
}

function asList<T>(path: string | null, d: unknown): T[] {
  if (Array.isArray(d)) return d as T[];
  if (path && d !== undefined) reportWrongShape(path, d);
  return [] as T[];
}

/**
 * An untyped API row. The default `useList` element type, and what screens
 * rendering dynamic/report data work in. Relocated here from
 * `features/sales/ui.tsx:10`, where a shared type sat behind a feature folder.
 *
 * Prefer a real interface (`useList<Client>("/clients")`) wherever the shape is
 * known — `Row` is for genuinely dynamic payloads, not a shortcut past typing.
 */
export type Row = Record<string, unknown>;

/**
 * The sentences a refusal carries for one field. It also carries plain facts
 * for the screen to use: a status, an id, what is still missing, a line's name.
 * Printed, they hid the refusal itself: "3f2a… . Sale." for a charge with no
 * Sale rule, "Client_id." for an invoice with no client.
 */
export function fieldMessages(key: string, value: unknown): string[] {
  const listed = Array.isArray(value);
  return (listed ? value : [value]).filter((m): m is string => {
    if (typeof m !== "string") return false;
    const text = m.trim();
    return FRAGMENT.test(text) || (/\s/.test(text) && (listed || !/^(label|name)$/.test(key)));
  });
}

/**
 * Turn a caught exception into a sentence for the user.
 *
 * THE ONE implementation (F6 — there were six: this file plus
 * `features/master/pages.tsx:22`, `features/sales/ui.tsx:12`,
 * `features/finance/pages.tsx:92`, `features/settings/master-data-pages.tsx:19`
 * and `features/settings/config-pages.tsx:23`).
 *
 * Five of the six were byte-identical. The sixth — Finance's `errMessage` — was
 * BETTER: it unpacked a 422's `details` into "field: message" instead of
 * showing the generic validation banner. Consolidating kept that behaviour and
 * gave it to the other five, rather than flattening to the lowest common
 * version. Every write surface in the ERP now tells the user WHICH field the
 * server rejected.
 *
 * (Routing those messages to the offending inputs rather than into one banner
 * is the remaining half of F12, and belongs to the Field/RHF work in PR2.)
 *
 * F-GAP-09 — WHY 403 NO LONGER DISCARDS THE SERVER'S SENTENCE.
 *
 * Every 403 used to render as the generic sentence below, whatever the server
 * said. The authorization layer goes to real trouble to write messages that name
 * the remedy, and all of them died here:
 *
 *   SELF_ROLE_CHANGE      "You cannot change your own roles. Ask another administrator."
 *   SELF_GRANT_FORBIDDEN  "You cannot grant yourself the APPROVER authority — another must."
 *   SELF_APPROVAL         "You raised this change — it must be approved by someone else."
 *   ROLE_ESCALATION       "You cannot grant Finance because you do not hold it."
 *   PRIVILEGED_TARGET     "Only a CEO can set a CEO's password…"
 *   NOT_ELIGIBLE          "This step requires the APPROVER authority"
 *   PERMISSION_DENIED     "No permission for MOD-03.approve"
 *
 * Observed cost: an administrator hit maker-checker on a client activation, was
 * told they lacked permission, and went hunting for a grant that was not the
 * problem. Three of those messages are not about a missing grant at all — they
 * are about WHO is acting, which no amount of granting will fix. Flattening them
 * sends the reader in the wrong direction, confidently.
 *
 * Note the asymmetry this removes: 422 field errors were already unpacked one
 * branch down. 403 was the only class blanked — the one where the server most
 * reliably knows the remedy.
 *
 * The generic sentence stays as the FALLBACK, for a 403 that carries no message.
 * Same shape as the `return e.message || …` on the last branch: prefer what the
 * server said, keep a sentence for when it said nothing.
 *
 * Call this in a `catch` block. Do NOT call it on the `error` string returned
 * by `useList`/`useResource` — that has already been through here.
 *
 * A 422's field messages are printed AS SENTENCES, never as `key: message`.
 * The API key is a column name ("starts_on", "first_period_code") that nobody
 * reading a dialog has ever seen; "starts_on: Overlaps a requested request…"
 * was what My HR's leave dialog showed. A message the server wrote as a
 * sentence stands alone. A bare validator fragment ("required", "Expected
 * number") says nothing without its subject, so it is given the field's NAME
 * in words, the way a label would read: "Date is required.", "Base salary:
 * expected number." Same shape as the calendar event dialog's `asSentence`.
 */
export function errMsg(e: unknown): string {
  // Already a sentence: `useResource(...).error` is this function's own answer,
  // and about ten screens hand it back in. The error behind it was judged the
  // first time; judged again as a bare string it lost its status, so a refusal
  // (403) was filed as a fault and the person read "Something went wrong."
  // instead of the reason (Treasury, fault 894f8047, 21/12/2026).
  if (typeof e === "string" && e.trim()) return e;
  // The central hook for the ~730 screens that catch, print errMsg and tell
  // nobody (audit 08/12/2026). Only failures on OUR side are sent, and an
  // error already reported (by the api client or the query cache) is not sent
  // again, so calling errMsg on every render costs nothing. A paused paid
  // service is never one of them (fault-capture's rule).
  reportFailure(e, { where: "errMsg" });
  return errText(e);
}

/**
 * `errMsg`'s words without its report, for a caller that reports by its own
 * rule (useAction honours a caller's `onError: "silent"`, and must not be
 * overruled by the wording helper it calls first).
 */
export function errText(e: unknown): string {
  // A paused paid service (owner's decision 4): a calm sentence on that
  // feature, never a red "Could not". The server raised the fault itself.
  if (isServicePaused(e)) return tr(SERVICE_PAUSED_MESSAGE);
  if (e instanceof ApiError) {
    if (e.status === 403)
      return serverWords(e.message) || tr("You don't have permission to do this.");
    const books = booksDayOf(e.fields);
    if (books) return booksDayText(books);
    if (e.status === 422 && e.fields && typeof e.fields === "object") {
      const parts: string[] = [];
      for (const [k, v] of Object.entries(e.fields)) {
        for (const m of fieldMessages(k, v)) {
          const text = fieldSentence(k, m);
          if (text && !parts.includes(text)) parts.push(text);
        }
      }
      if (parts.length) return parts.join(" ");
    }
    return serverWords(e.message) || tr("Something went wrong.");
  }
  return tr("Something went wrong.");
}

/**
 * Invalidate every tenant query, so all mounted screens refetch.
 *
 * This replaces the `const [nonce, setNonce] = useState(0)` +
 * `reload = () => setNonce(n => n + 1)` pattern that the shadow
 * `features/sales/ui.tsx` `useList(path, nonce)` forced on its callers. Call it
 * after a write:
 *
 * @example
 * const refresh = useRefresh();
 * async function save() {
 *   await tenant("/clients", { method: "POST", body });
 *   refresh();
 * }
 *
 * It is deliberately coarse. A write in an ERP usually invalidates more than
 * the list it happened on (posting a journal entry moves the trial balance, the
 * ageing report and the dossier's cost roll-up), and the old per-page nonce
 * silently refreshed none of them. When you know the blast radius precisely,
 * prefer `queryClient.invalidateQueries({ queryKey: tenantKey("/clients") })`.
 */
export function useRefresh(): () => void {
  const qc = useQueryClient();
  return React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: [TENANT_KEY] });
  }, [qc]);
}

/** How long a saved message waits for the screen to be read again. */
const READ_AGAIN_MS = 3000;

/**
 * `useRefresh`, and wait until what is on screen has been read again: then say
 * it is saved. A message that comes first stands over the old name for a
 * moment, and a person reads that as "it did not take" (PPL-08).
 *
 * A read that fails or drags never holds the message back: the write is done,
 * so after three seconds it is said anyway.
 *
 * @example
 * const readAgain = useReadAgain();
 * const saved = await api.updateClient(id, patch);
 * await readAgain();
 * toast.success(tr("Client saved"));
 */
export function useReadAgain(): () => Promise<void> {
  const qc = useQueryClient();
  return React.useCallback(async () => {
    let timer: number | undefined;
    await Promise.race([
      qc.invalidateQueries({ queryKey: [TENANT_KEY] }),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, READ_AGAIN_MS);
      }),
    ]);
    window.clearTimeout(timer);
  }, [qc]);
}

/**
 * Invalidate every paged read of ONE list endpoint, whatever its filters.
 *
 * `useListPaged().reload` refreshes the one URL it was built from. A screen that
 * reads the same endpoint several times (the table, plus a one-row request per
 * status chip for its count) needs all of them refreshed after a write, or the
 * chips keep the previous numbers until something else changes their key. That
 * was the Operations Files list on 08/12/2026: a file moved from Open to In
 * Progress and both chips still read the old counts.
 *
 * Matches `path` itself and `path?…`, never `path/…`, so a file's own 360
 * (`/operations/<id>`) is not refetched by a refresh of the list.
 */
export function useRefreshList(path: string): () => void {
  const qc = useQueryClient();
  return React.useCallback(() => {
    void qc.invalidateQueries({
      predicate: (q) => {
        const [root, , key] = q.queryKey as readonly unknown[];
        return (
          root === TENANT_KEY &&
          typeof key === "string" &&
          (key === path || key.startsWith(`${path}?`))
        );
      },
    });
  }, [qc, path]);
}

/** `/currencies?all=1` in another order: the order goes last, so what stands before it is the list. */
const SORT_LAST = /[?&]sort=[^&]*$/;
const inOrder = (path: string, sort: string) => `${path}${path.includes("?") ? "&" : "?"}sort=${encodeURIComponent(sort)}`;

export function useList<T = Record<string, unknown>>(
  path: string | null,
  /** `sort`: what a reader sorted a whole list by (`useListOrder`), as `?sort=` takes it. */
  { sort }: { sort?: string } = {},
) {
  const qc = useQueryClient();
  const url = path && sort ? inOrder(path, sort) : path;
  const q = useQuery({
    queryKey: tenantKey(url ?? ""),
    queryFn: () => tenant<T[]>(url as string),
    enabled: !!url,
    // The API returns a bare array; a non-array body means the endpoint changed
    // shape, and rendering a table off it would throw. Coerce, as before.
    select: (d) => asList<T>(url, d),
    // The same list in another order keeps its rows until they come back sorted:
    // a blank would close the record open beside it. Another list never does.
    placeholderData: (was, before) =>
      path && String(before?.queryKey[2] ?? "").replace(SORT_LAST, "") === path ? was : undefined,
  });

  const reload = React.useCallback(() => {
    if (url) void qc.invalidateQueries({ queryKey: tenantKey(url) });
  }, [qc, url]);

  // The ONE correct errMsg call on a hook error: q.error is a thrown ApiError,
  // not the formatted string. Callers receive the string — see the header.
  const error = q.error ? errMsg(q.error) : null;

  return {
    rows: q.data ?? null,
    error,
    /** @see errorCode — the machine-readable half of `error`. */
    errorCode: errCode(q.error),
    // Matches the previous `rows === null && !error`: a disabled hook (null
    // path) reports loading, exactly as the old effect-early-return did.
    loading: q.data === undefined && !error,
    reload,
  };
}

/**
 * The API's error CODE, for screens that must branch on WHICH failure occurred.
 *
 * WHY THIS WAS NEEDED (found by the Phase 4 screen axe gate).
 *
 * `error` is a formatted sentence, and that is the right default — screens
 * should display it, not parse it. But four screens needed to distinguish two
 * genuinely different failures, and with only a sentence available they did the
 * only thing they could: regex the prose.
 *
 *     // features/vault/pages.tsx, before
 *     const isGated = (msg) => /feature|not enabled|disabled|forbidden|permission/i.test(msg);
 *
 * `errMsg` renders EVERY 403 as "You don't have permission to do this.", which
 * matches `/permission/`. So a user who simply lacked the reports grant was told
 * **"Reporting isn't enabled for this tenant"** — and pointed at a developer
 * dashboard feature flag that was already on. They would ask an admin to enable
 * a feature that is enabled; the admin would look in the wrong place; the actual
 * cause — a missing role grant — is never mentioned. It is the same shape as the
 * Control Tower defect Addendum 6 records, where a 403 rendered as "All clear".
 *
 * The backend has always distinguished these properly:
 *   FEATURE_DISABLED  middleware/feature-gate.js — the tenant does not have it
 *   FORBIDDEN         the caller does not have the grant
 *
 * So the discriminator existed at the source and was being thrown away one layer
 * from the screen. This exposes it. `error` is unchanged, so the 161 call sites
 * that only display it are untouched.
 */
export function errCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}

/** True when the failure is "this tenant doesn't have the feature", NOT "you lack access". */
export function isFeatureDisabled(code: string | null | undefined): boolean {
  return code === "FEATURE_DISABLED";
}

/** Query-string params for {@link useListPaged}. `q` is the free-text search. */
export type ListParams = {
  /** ZERO-based, matching `<Pagination>`'s `page` prop. */
  page?: number;
  pageSize?: number;
  q?: string;
} & Record<string, string | number | undefined>;

/** What {@link useListPaged} hands back, on top of `useList`'s shape. */
export type PagedList<T> = {
  rows: T[] | null;
  error: string | null;
  /** The machine-readable half of `error`, as `useList` has it. */
  errorCode: string | null;
  loading: boolean;
  reload: () => void;
  /** Rows matching the filter across ALL pages, not just the loaded one. */
  total: number;
  /** What the server counted over all of them for the tiles above the list, when it did. */
  figures: Record<string, unknown> | null;
  /** ZERO-based, echoing the `page` param. */
  page: number;
  pageSize: number;
  pageCount: number;
};

/**
 * A SERVER-PAGED list — one page of rows plus the true total.
 *
 * Use this, not `useList`, for any screen that renders a table the user
 * searches or scrolls. `useList` fetches whatever the API's default `LIMIT`
 * allows (50) and gives no indication that more exist, so a screen that filters
 * its result in the browser is filtering a truncated set. That is not a
 * performance nit: the Finance hub told users "No invoices match" for invoices
 * that existed, because the match sat past row 50. Paging and searching both
 * have to happen server-side for the answer to be correct.
 *
 * `total` comes from the `X-Total-Count` header. Endpoints that don't send one
 * report `total: 0` and `pageCount: 1`, which renders as a single page rather
 * than as a broken pager.
 *
 * @example
 * const [page, setPage] = React.useState(0);
 * const invoices = useListPaged<InvoiceRow>("/final-invoices", { page, pageSize: 25, q });
 * <DataList rows={invoices.rows} … />
 * <Pagination page={invoices.page} pageSize={invoices.pageSize}
 *             total={invoices.total} onPageChange={setPage} />
 */
export function useListPaged<T = Record<string, unknown>>(
  path: string | null,
  params: ListParams = {},
  /**
   * `poll`: re-fetch every `poll` ms while the tab is VISIBLE, keeping the
   * rows on screen while it does, as `useResource`'s `poll` does. For a list
   * that grows under someone watching it: Attendance › Today (ATT-02).
   */
  opts: { poll?: number } = {},
): PagedList<T> {
  const qc = useQueryClient();
  const { page: pageNo = 0, pageSize = 25, ...filters } = params;
  const safePage = Math.max(pageNo, 0);

  // Build the query string here so the cache key and the request cannot drift:
  // the key IS the URL. Empty/undefined filters are dropped so that clearing a
  // search box returns to the same cache entry as never having typed.
  const search = new URLSearchParams();
  search.set("limit", String(pageSize));
  search.set("offset", String(safePage * pageSize));
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== "")
      search.set(k, String(v).trim());
  });
  const url = path ? `${path}?${search.toString()}` : null;

  const query = useQuery({
    queryKey: tenantKey(url ?? ""),
    queryFn: () => tenantPaged<T[]>(url as string),
    enabled: !!url,
    // Without this the table blanks to the loading skeleton on every page step
    // and every keystroke, which reads as the data vanishing.
    placeholderData: (prev) => prev,
    ...(opts.poll ? { refetchInterval: opts.poll, refetchIntervalInBackground: false } : {}),
  });

  const reload = React.useCallback(() => {
    if (url) void qc.invalidateQueries({ queryKey: tenantKey(url) });
  }, [qc, url]);

  const error = query.error ? errMsg(query.error) : null;
  const raw = query.data?.data;
  const rows = raw === undefined ? null : asList<T>(url, raw);
  const total = query.data?.total ?? 0;

  return {
    rows,
    error,
    errorCode: errCode(query.error),
    loading: query.data === undefined && !error,
    reload,
    total,
    figures: (query.data?.meta?.figures as Record<string, unknown> | undefined) ?? null,
    page: safePage,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Stable cache key for a `useResource` call site.
 *
 * `deps` alone is not enough to identify a query: two `useResource` calls in
 * one component with the same deps (`useResource(() => getA(id), [id])` and
 * `useResource(() => getB(id), [id])`) would collide and serve each other's
 * data. The fetcher's source text discriminates them within one file.
 *
 * NOT ACROSS FILES IN A MINIFIED BUILD, which is what the CALL SITE is for.
 * The minifier renames every import to a short alias chosen per chunk, so two
 * different fetchers in two different chunks can print as the same text. On
 * 3 Dec 2026 `() => api.myMailboxes()` (Comms → Setup) and the delay
 * attribution read on an Operations screen both minified to `()=>Js()`. They
 * shared one cache entry, so opening Setup after that screen handed My Mailbox
 * an object of delay figures and the page died on `w.filter is not a
 * function`. Nothing failed in development, where the text is unminified.
 *
 * The call site is the FILE of the code that called `useResource` (the chunk,
 * in a production build), read off a stack trace once per mounted hook. Within
 * one chunk an import has one alias, so the same text means the same fetcher
 * and the calls SHARE one entry, as they always did: Team Mailboxes' list and
 * its Edit Settings dialog read one copy, so a Save refreshes both. (The first
 * version keyed on file, line AND column, and the dialog reopened within the
 * cache window showing the host from before the Save.) Where a runtime gives
 * no stack, the key is what it was before.
 *
 * The site is the LAST part of the key, and `reload` refreshes the key without
 * it: every call with the same fetcher text and deps, in any chunk, is fetched
 * again. A refresh of an entry that only looked the same costs one request;
 * missing one leaves a count on screen that is wrong.
 *
 * ENV IS PART OF THE KEY, same reason as `tenantKey`: without it a LIVE ↔ TEST
 * switch would return the other environment's cached data for `staleTime` and
 * flash the wrong data even outside it. Read at call time from tokenStore, so
 * a state-driven env change produces a new key on the next render and TanStack
 * fetches fresh under the new env's header.
 */
function resourceKey(
  fn: () => unknown,
  deps: React.DependencyList,
  site: string | null = null,
) {
  const serialisedDeps = deps.map((d) => {
    if (d === null || d === undefined) return String(d);
    if (typeof d === "object" || typeof d === "function") {
      try {
        return JSON.stringify(d);
      } catch {
        return "[unserialisable]";
      }
    }
    return String(d);
  });
  return [
    TENANT_KEY,
    tokenStore.getEnv(),
    "resource",
    fn.toString(),
    serialisedDeps,
    site ?? "",
  ] as const;
}

/**
 * The file of whoever called `useResource`, or null when the runtime gives no
 * usable stack. Frame 0 is `useResource` itself (the Error is built in its
 * body), so frame 1 is the caller. Lines with no `:line:col` (the "Error"
 * header V8 prints first) are not frames and are skipped. The line and column
 * are dropped: see `resourceKey` for why the file is the right grain.
 */
export function callerSite(stack: string | undefined): string | null {
  if (!stack) return null;
  const frames = stack
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /:\d+:\d+\)?$/.test(l));
  const frame = frames[1];
  if (!frame) return null;
  // V8: `at Cd (https://x/hub-b.js:10:5)` or `at https://x/hub-b.js:10:5`;
  // Firefox and Safari: `Cd@https://x/hub-b.js:10:5`.
  const inParens = /\(([^()]*)\)$/.exec(frame);
  const location = inParens ? inParens[1] : frame.replace(/^at\s+/, "").replace(/^[^@]*@/, "");
  return location.replace(/:\d+:\d+$/, "");
}

export function useResource<T>(
  fn: () => Promise<T>,
  deps: React.DependencyList,
  /**
   * `fresh: true` re-fetches every time the screen mounts, instead of trusting
   * a copy younger than the client's 30-second `staleTime`.
   *
   * For a view DERIVED from records another tab edits. Meeting 5 (21 Sep 2026):
   * the PO box was changed on "Contacts & addresses", the Letterhead tab was
   * opened a few seconds later, and it showed the cached composition with the
   * old BP — nothing had changed its query key, and 30 s had not passed. The
   * cached copy still renders at once; the fresh one replaces it when it lands.
   */
  opts: {
    fresh?: boolean;
    /**
     * Re-fetch every `poll` ms while the tab is VISIBLE, keeping the current
     * data on screen while it does (no skeleton, no flicker). For a screen
     * that changes under an operator who is looking at it, with nothing to
     * press: Compliance Flags, where a client's emailed reply lands with the
     * mailbox sync (every 60 s) and used to need a reload (DOC-08). Paused
     * while the tab is hidden, like the bell's poll; coming back to the tab
     * re-fetches through the client's `refetchOnWindowFocus`.
     */
    poll?: number;
  } = {},
) {
  const qc = useQueryClient();
  // The fetcher closes over render-scope values, so it must not be frozen into
  // the query — the KEY is what identifies the request; the latest closure is
  // what runs. Without this a stale closure would refetch with old arguments.
  const fnRef = React.useRef(fn);
  fnRef.current = fn;

  // Read once per mounted hook: a stack trace is not free, and the answer
  // cannot change for the life of the component. See `resourceKey`.
  const site = React.useRef<string | null | undefined>(undefined);
  if (site.current === undefined) site.current = callerSite(new Error().stack);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const key = React.useMemo(() => resourceKey(fn, deps, site.current ?? null), deps);

  const q = useQuery({
    queryKey: key,
    queryFn: () => fnRef.current(),
    ...(opts.fresh ? { staleTime: 0, refetchOnMount: "always" as const } : {}),
    ...(opts.poll ? { refetchInterval: opts.poll, refetchIntervalInBackground: false } : {}),
  });

  const reload = React.useCallback(() => {
    // Without the call site: every call of this fetcher with these deps.
    void qc.invalidateQueries({ queryKey: key.slice(0, -1) });
  }, [qc, key]);

  // The ONE correct errMsg call on a hook error: q.error is a thrown ApiError,
  // not the formatted string. Callers receive the string — see the header.
  const error = q.error ? errMsg(q.error) : null;

  return {
    data: (q.data ?? null) as T | null,
    error,
    /** @see errCode — the machine-readable half of `error`, matching `useList`.
     *  Without it a `useResource` screen can only regex the sentence, which is
     *  the exact defect documented above `errCode`: every 403 renders as
     *  "You don't have permission to do this.", so a tenant whose FEATURE is
     *  off and a user missing a GRANT were told the same thing and sent to
     *  different wrong places. */
    errorCode: errCode(q.error),
    loading: q.data === undefined && !error,
    reload,
  };
}
