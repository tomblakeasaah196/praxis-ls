/**
 * Screen harness — render a real routed screen in a test, with its data faked.
 *
 * WHY (Phase 4 validation: "Per-area a11y gate (axe, zero violations)").
 *
 * Everything the client tested before this was a PRIMITIVE. That is the right
 * place to start — `Field`'s label association fixes 565 call sites at once —
 * but it cannot see the defects that only exist once a screen is assembled: a
 * page with two `<h1>`s, a table whose action column has no accessible name, an
 * empty state that renders nothing at all, a loading branch that returns a bare
 * string. Those are exactly the per-screen checklist items in Phase 4, and none
 * of them are visible from a primitive's own test.
 *
 * It is also the only way to check the states honestly. A screen has four —
 * loading, error, empty, populated — and the audit found screens that had one
 * (F10: 28 ad-hoc "Loading…" strings; F11: 11 screens with no empty state at
 * all). Asserting "this screen renders" against a happy path would have passed
 * on every one of them.
 *
 * WHAT IT FAKES, and why that is enough. Screens reach the network through
 * exactly two places — `tenant()` / `tenantPaged()` in `lib/api-client`, and the
 * typed `lib/*-api` wrappers that themselves call `tenant()`. Faking the client
 * covers both, so a screen under test runs its REAL hooks, its REAL derivation
 * and filtering, and its REAL render tree. Nothing about the component is
 * stubbed; only the socket is.
 *
 * @example
 * vi.mock("@/lib/api-client", async () => apiClientMock());
 *
 * const { container } = renderScreen(<InvoicesPage />, {
 *   routes: { "/final-invoices": [{ invoice_id: "1", doc_number: "INV-1" }] },
 * });
 * expect(await axe(container)).toHaveNoViolations();
 */
import * as React from "react";
import { render, type RenderResult } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * What a faked endpoint returns: a payload, or a thrown ApiError.
 *
 * `fields` carries per-field validation messages — the half of a 422 that API F-2
 * was about. Without it here, no test could cover a form marking the control that
 * was rejected, which is the whole point of the server sending them.
 */
export type RouteFixture =
  | unknown
  | {
      __error: {
        status: number;
        message: string;
        code?: string;
        fields?: Record<string, string[]>;
      };
    };

export type ScreenFixtures = {
  /**
   * path → payload. Matched by longest-prefix on the path WITHOUT its query
   * string, so `"/clients"` serves `/clients?limit=50` too. A path with no entry
   * resolves to `[]` rather than throwing: an unmocked lookup should leave the
   * screen empty, not crash the test with a message about the harness.
   *
   * A function answers from the path it was asked for, for a list the SERVER
   * filters: whether the screen sent the filter is then part of the test.
   */
  routes?: Record<string, RouteFixture>;
  /** Never resolve, so the screen stays in its loading branch. */
  pending?: boolean;
  /** The route the MemoryRouter starts on, when the screen reads params. */
  path?: string;
  /** Route pattern, when the screen uses `useParams`. */
  pattern?: string;
};

/** Build the ApiError shape screens branch on, without importing the real class. */
export function apiError(
  status: number,
  message: string,
  code = "ERROR",
  fields?: Record<string, string[]>,
) {
  return { __error: { status, message, code, fields } };
}

/**
 * What a REGISTER answers: a page of rows, how many there are on all the pages,
 * and the figures the server counted over every one of them. A plain array says
 * neither, so its screen counts nothing; a fixture whose tiles matter says both.
 */
export function pageOf(rows: unknown[], figures: Record<string, unknown> = {}, total = rows.length) {
  return { __page: { rows, figures, total } };
}

/**
 * A register too long for one page, answering as the server does: the rows that
 * hold the word typed, from `offset`, `limit` of them, 50 when it is not told.
 * What it was asked goes into `asked`, for a test of the address.
 *
 * @example
 * routes: { "/clients": registerOf(many(120, (n) => ({ client_id: `c-${n}`, name: `Client ${n}` }))) }
 */
export function registerOf<T extends Record<string, unknown>>(rows: T[], asked: string[] = []) {
  return (path: string) => {
    asked.push(path);
    const ask = new URLSearchParams(path.split("?")[1]);
    const word = (ask.get("q") ?? "").toLowerCase();
    const found = rows.filter((r) => Object.values(r).join(" ").toLowerCase().includes(word));
    const from = Number(ask.get("offset") ?? 0);
    return found.slice(from, from + Number(ask.get("limit") ?? 50));
  };
}

/** `count` rows, numbered from "001", so they sort and are found by their number. */
export const many = <T,>(count: number, row: (n: string) => T): T[] =>
  Array.from({ length: count }, (_, i) => row(String(i + 1).padStart(3, "0")));

type Page = ReturnType<typeof pageOf>["__page"];
const asPage = (v: unknown): Page | null => (v as { __page?: Page } | null)?.__page ?? null;

function isErrorFixture(
  v: unknown,
): v is {
  __error: {
    status: number;
    message: string;
    code?: string;
    fields?: Record<string, string[]>;
  };
} {
  return (
    !!v && typeof v === "object" && "__error" in (v as Record<string, unknown>)
  );
}

/**
 * Resolve a request path against the fixtures.
 *
 * Longest-prefix rather than exact match because screens build paths with query
 * strings and ids (`/operations/${id}/milestones`), and a fixture map that had
 * to enumerate every one would be a test of the harness rather than the screen.
 */
export function resolveFixture(
  path: string,
  routes: Record<string, RouteFixture>,
): RouteFixture {
  const bare = path.split("?")[0];
  let best: string | null = null;
  for (const key of Object.keys(routes)) {
    if (
      (bare === key || bare.startsWith(key)) &&
      (best === null || key.length > best.length)
    )
      best = key;
  }
  return best === null ? [] : routes[best];
}

/**
 * Install the api-client fake. Call at MODULE level in the test file — `vi.mock`
 * is hoisted above imports, so it cannot be called from inside a test body.
 *
 * The fixture map is read at call time from a mutable holder, which is what lets
 * one mock serve every state a screen has.
 */
export const fixtures: { current: ScreenFixtures } = { current: {} };

/**
 * The api-client replacement. Pass it to `vi.mock` AT THE TOP LEVEL of a test
 * file — `vi.mock` is hoisted above imports, so it cannot be wrapped in a helper
 * that the test file calls. (It "worked" wrapped, because hoisting moved it, but
 * Vitest warns that the apparent order is a lie and will make it an error.)
 *
 *   vi.mock("@/lib/api-client", async () => apiClientMock());
 *
 * The fixture map is read at CALL time from `fixtures.current`, which is what
 * lets one mock serve all four states of every screen.
 */
export async function apiClientMock() {
  const { vi } = await import("vitest");
  const actual =
    await vi.importActual<typeof import("@/lib/api-client")>(
      "@/lib/api-client",
    );

  async function answer(path: string) {
    const f = fixtures.current;
    if (f.pending) return new Promise(() => {}); // never settles — the loading branch
    const found = resolveFixture(path, f.routes ?? {});
    const hit = typeof found === "function" ? found(path) : found;
    if (isErrorFixture(hit)) {
      throw new actual.ApiError(
        hit.__error.code ?? "ERROR",
        hit.__error.message,
        hit.__error.status,
        hit.__error.fields,
      );
    }
    return hit;
  }
  const fake = async (p: string) => {
    const hit = await answer(p);
    return asPage(hit)?.rows ?? hit;
  };
  // The fake `Paged<T>`: extend when `Paged<T>` extends. `limit`/`offset` stay
  // null because a screen test's fixture is already the whole result; `hasMore`
  // false so a screen never renders a next-page button that could never resolve.
  const paged = async (p: string) => {
    const hit = await answer(p);
    const page = asPage(hit);
    return {
      data: page ? page.rows : hit,
      total: page ? page.total : null,
      limit: null,
      offset: null,
      hasMore: false,
      meta: page ? { total: page.total, figures: page.figures } : null,
    };
  };

  // A file (a document's pages) arrives, or fails like any other read of its
  // path. What is in it is the reader's own stand-in: `@/test/pdf-pages`.
  const file = async (p: string) => {
    await fake(p);
    return new Blob(["%PDF-1.7"], { type: "application/pdf" });
  };

  return {
    ...actual,
    tenantBlob: file,
    tenantBlobPost: file,
    // A file read by its address (a CV, a vaulted scan). There is no server
    // behind a screen test unless it stubs `fetch`, and the real `send` would
    // record that as a lost connection, which every later screen in the same
    // file would then show in place of its own state.
    send: (url: string, init: RequestInit) => fetch(url, init),
    api: (p: string) => fake(p),
    tenant: (p: string) => fake(p),
    tenantWithProgress: async (
      p: string,
      _body: unknown,
      onProgress: (percent: number) => void,
    ) => {
      onProgress?.(0);
      const value = await fake(p);
      onProgress?.(100);
      return value;
    },
    platform: (p: string) => fake(p),
    tenantPaged: paged,
    apiPaged: paged,
    download: async () => {},
    tenantDownload: async () => {},
  };
}

/**
 * The auth-context replacement, for the same reason and with the same rule as
 * `apiClientMock`: pass it to `vi.mock` at the TOP LEVEL of a test file.
 *
 *   vi.mock("@/app/auth/auth-context", async () => authContextMock());
 *
 * Screens rarely read auth directly, but the shell pieces and hooks they pull
 * in do (`useAiEnabled()` in the shell and the assistant). Without this, a screen
 * in the register can throw "useAuth must be used within AuthProvider" before
 * rendering a row.
 *
 * `ai_enabled: true` is deliberate: it renders any AI affordance, so it is inside
 * the axe scan rather than gated out of it. A gate that skips a surface is a
 * gate that will eventually be told that surface is clean.
 */
export async function authContextMock(user: Record<string, unknown> = {}) {
  const { vi } = await import("vitest");
  const actual = await vi.importActual<
    typeof import("@/app/auth/auth-context")
  >("@/app/auth/auth-context");
  const noop = async () => {};
  return {
    ...actual,
    useAuth: () => ({
      user: {
        user_id: "u-test",
        full_name: "Test Operator",
        email: "test@example.test",
        ai_enabled: true,
        channels: { comms: true },
        ...user,
      },
      status: "authed" as const,
      lockReason: null,
      unlockedElsewhere: 0,
      pendingToken: null,
      login: async () => ({ pending2fa: false }),
      verify2fa: noop,
      pinLogin: async () => ({ pending2fa: false }),
      passkeyLogin: noop,
      logout: noop,
      lockNow: noop,
      abandonLock: () => {},
      patchUser: () => {},
    }),
  };
}

/**
 * A QueryClient with retries and background refetching off.
 *
 * `retry: false` matters for the error state: with the app's `retry: 1` a failing
 * query resolves its error one tick later than the test expects, which reads as
 * a flake rather than as the setting it is.
 */
function testQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}

export function renderScreen(
  ui: React.ReactElement,
  f: ScreenFixtures = {},
): RenderResult {
  fixtures.current = f;
  const client = testQueryClient();
  const at = f.path ?? "/";

  /**
   * THE APP'S ROOT PROVIDERS, not just the router and the query client.
   *
   * `main.tsx` mounts ToastProvider and TooltipProvider above every screen, and
   * `useToast()` throws by design when it cannot find its provider — a good
   * design, because a toast that silently goes nowhere is worse than a crash.
   * The harness did not have them, so the first screen to announce a successful
   * save (the journal-entry form, migrated to `<Form>`) took down all four of
   * its state assertions with "useToast must be used inside <ToastProvider>".
   *
   * This is Addendum 5's shape again: the only path that exercised the harness
   * was the only path that could not see what it was missing. Fixed here rather
   * than by avoiding `useToast` in the form, because every form migrated after
   * this one will want to confirm that it saved.
   */
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TooltipProvider>
          <MemoryRouter initialEntries={[at]}>
            {f.pattern ? (
              <Routes>
                <Route path={f.pattern} element={ui} />
              </Routes>
            ) : (
              ui
            )}
          </MemoryRouter>
        </TooltipProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}
