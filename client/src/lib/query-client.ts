/**
 * The app's single QueryClient (audit F8, F16).
 *
 * WHY THIS EXISTS. Before this, `useList`/`useResource` were bare
 * `useState` + `useEffect` with no cache, no deduplication and no
 * stale-while-revalidate, so every mount refetched from zero. The measured
 * consequence: `features/finance/hub.tsx` fires NINE concurrent unpaginated
 * requests on load — /clients, /operations, /final-invoices, /proformas/advances,
 * /receivables, /journal-entries, /treasury-accounts, trial balance and ageing —
 * filters the results entirely client-side, and then refetches all nine every
 * time the user navigates back to it. `/clients` and `/operations` in particular
 * are pulled by many screens purely to build an id→name map.
 *
 * With a shared cache those become one request each per `staleTime` window,
 * shared across every screen that asks for them, and returning to a hub renders
 * instantly from cache while revalidating behind the scenes.
 *
 * DEFAULTS, and the reasoning for each:
 *
 *   staleTime 30s          An ERP is not a live ticker. Thirty seconds is long
 *                          enough to make back-navigation and cross-screen
 *                          lookups free, short enough that a colleague's edit
 *                          shows up without a manual refresh. Writes call
 *                          `useRefresh()` and do not wait for it.
 *   gcTime 5m              Keeps a screen's data warm across a detour into
 *                          another module.
 *   refetchOnWindowFocus   ON. Operators leave a dossier open on one monitor
 *                          for hours; coming back to stale numbers in a system
 *                          of record is worse than one extra request.
 *   retry 1, not 3         The API returns 403 for permission and 422 for
 *                          validation, and retrying either is pure latency. The
 *                          predicate below retries transport failures only, so
 *                          the real server message still reaches the user fast
 *                          (which is the whole point of the F12 fix).
 */
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api-client";
import { reportFailure } from "./fault-capture";
import { tokenStore } from "./token-store";
import { changesLists, onWrite } from "./write-signal";

/** What a query key names, for the report: `[tenant, env, path]` → path, `[tenant, "workspace", …]` → workspace. */
function keyLabel(key: readonly unknown[]): string {
  const words = key.filter((k): k is string => typeof k === "string" && k !== TENANT_KEY);
  return (words.find((k) => k.startsWith("/")) ?? words[0] ?? "query").slice(0, 80);
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    /**
     * Every query and mutation failure passes through here, which is what lets
     * 565 hook calls in 184 files report without each being edited (audit
     * 08/12/2026: none of them reported). `reportFailure` keeps only what is
     * ours: a bug in a queryFn or `select`, an unreadable answer, a 5xx. A
     * refusal, a validation error, a cancel or an offline device stays out, and
     * an error the api client already reported is not sent twice.
     */
    queryCache: new QueryCache({
      onError: (error, query) =>
        reportFailure(error, { where: `query ${keyLabel(query.queryKey)}` }),
    }),
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) =>
        reportFailure(error, {
          where: `mutation ${mutation.options.mutationKey ? keyLabel(mutation.options.mutationKey) : ""}`.trim(),
        }),
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          // 4xx is a decision the server has already made — do not re-ask.
          if (
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500
          )
            return false;
          return failureCount < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}

export const queryClient = makeQueryClient();

/**
 * Root of every tenant-scoped query key, so a single `invalidateQueries` after
 * a write can refresh everything the user is looking at. See `useRefresh()`.
 */
export const TENANT_KEY = "tenant" as const;

/**
 * After a write, no list is trusted for the rest of its half minute.
 *
 * A record now opens on its own page, so what changes it is no longer on the
 * list's screen: a draft was submitted on its page, and Back showed it still a
 * draft until the page was reloaded (click tests of 1 January 2027: payables,
 * purchase requests, transit orders, costings). Each page had to remember to say
 * so (`useRecordRefresh`); now the API client says it for all of them.
 *
 * Nothing is read at that moment. What is on screen is read again by the page
 * that made the change, as before, and a list when somebody goes back to it: it
 * shows its rows at once and puts the new ones in their place.
 */
export function forgetListsAfterAWrite(qc: QueryClient): () => void {
  return onWrite((path) => {
    if (changesLists(path)) void qc.invalidateQueries({ queryKey: [TENANT_KEY], refetchType: "none" });
  });
}
forgetListsAfterAWrite(queryClient);

/**
 * Build the cache key for a tenant-scoped fetch.
 *
 * ENV IS PART OF THE KEY — do not remove it. The api-client sends
 * `X-Praxis-Env` on every request, so a response is inherently scoped to LIVE
 * or SANDBOX. Before env was in the key, both environments shared one entry
 * per path, and switching LIVE ↔ TEST would return the OTHER environment's
 * data from cache — visibly for `staleTime` (30 s) and, even outside that,
 * as a flash of wrong data while the background revalidation was in flight.
 * A browser refresh appeared to "fix" it only because it wiped the in-memory
 * QueryClient. See `EnvToggle` / `switchEnv` in `app/layout/app-shell.tsx`.
 *
 * The env is read at CALL SITE from `tokenStore.getEnv()` — the same source
 * the request header uses, so the key can never disagree with the header the
 * response arrived under. Callers that pass this to `useQuery` re-run on
 * every render, so a state-change env switch produces a NEW key immediately
 * and TanStack treats it as a distinct query (fresh fetch, no staleness).
 *
 * Order matters: `[TENANT_KEY, env, path]` keeps `useRefresh()` — which
 * invalidates the whole `[TENANT_KEY]` prefix — working for both envs.
 */
export const tenantKey = (path: string) =>
  [TENANT_KEY, tokenStore.getEnv(), path] as const;
