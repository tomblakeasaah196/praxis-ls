/**
 * The data hooks: the F12 defect, the shim contract, and the F8 cache win.
 *
 * The double-wrap bug is the one live defect the audit found, and it is the kind
 * that reappears the moment someone reads `error` and reaches for `errMsg`
 * out of habit — so it is pinned here rather than only fixed at the call sites.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MockInstance } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "./api-client";
import * as apiClient from "./api-client";
import { makeQueryClient } from "./query-client";
import { tokenStore } from "./token-store";
import { callerSite, errMsg, useList, useResource } from "./use-resource";
import { DelayScreen } from "./use-resource-fixtures/delay-screen";
import { MailboxScreen } from "./use-resource-fixtures/mailbox-screen";

function wrapper() {
  // A fresh client per test: retries off and no gc, so one test's cache can
  // never satisfy another's assertion about request counts.
  const qc = makeQueryClient();
  qc.setDefaultOptions({
    queries: { retry: false, gcTime: 0, staleTime: 30_000 },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

// Typed from the spied function, not `ReturnType<typeof vi.spyOn>` — see the
// note in use-list-paged.test.tsx for why that idiom breaks under vitest 3.
let tenantSpy: MockInstance<typeof apiClient.tenant>;
beforeEach(() => {
  tenantSpy = vi.spyOn(apiClient, "tenant");
});
afterEach(() => {
  vi.restoreAllMocks();
});

/* ─────────────────────────── F12: the double wrap ────────────────────────── */

describe("errMsg (F12 — the double-wrap defect)", () => {
  /**
   * F-GAP-09. A 403 used to render as the generic sentence WHATEVER the server
   * said, which threw away every message the authorization layer writes to name
   * the remedy ("You cannot change your own roles. Ask another administrator.").
   * The server's sentence now wins; the generic one is the fallback.
   */
  it("keeps the server's own message on a 403", () => {
    expect(
      errMsg(
        new ApiError(
          "SELF_ROLE_CHANGE",
          "You cannot change your own roles. Ask another administrator.",
          403,
        ),
      ),
    ).toBe("You cannot change your own roles. Ask another administrator.");
  });

  it("falls back to the permission sentence when a 403 carries no message", () => {
    expect(errMsg(new ApiError("FORBIDDEN", "", 403))).toBe(
      "You don't have permission to do this.",
    );
  });

  it("keeps the server's own message for other statuses", () => {
    expect(
      errMsg(
        new ApiError("CONFLICT", "Period 2026-03 is already closed.", 409),
      ),
    ).toBe("Period 2026-03 is already closed.");
  });

  it("unpacks 422 details into field-level text (Finance's version, now canonical)", () => {
    const e = new ApiError("VALIDATION", "Invalid", 422, {
      amount: ["must be positive"],
      date: "required",
    });
    expect(errMsg(e)).toBe("Amount must be positive. Date is required.");
  });

  /**
   * My HR printed the API's column names in its dialogs: "days: 27.5 day(s)
   * available for 2026.", "starts_on: Overlaps a requested request…",
   * "instalments: Choose fewer months.". A sentence the server wrote stands on
   * its own; the key is a column name nobody reading the dialog has seen.
   */
  it("prints a 422's field messages as sentences, never as `key: message`", () => {
    const e = new ApiError("INSUFFICIENT_LEAVE", "Not enough annual leave", 422, {
      days: ["27.5 days available for 2026."],
      starts_on: ["Overlaps a requested request from 21/12/2026 to 24/12/2026."],
      first_period_code: "Choose a month that has not been paid yet",
      instalments: ["Choose fewer months."],
    });
    const text = errMsg(e);
    expect(text).toBe(
      "27.5 days available for 2026. Overlaps a requested request from 21/12/2026 to 24/12/2026. " +
        "Choose a month that has not been paid yet. Choose fewer months.",
    );
    for (const key of ["days:", "starts_on", "first_period_code", "instalments"]) {
      expect(text).not.toContain(key);
    }
  });

  it("names the field in words when the message is a bare validator fragment", () => {
    expect(
      errMsg(
        new ApiError("VALIDATION_ERROR", "Invalid body", 422, {
          "lines.0.unit_price": ["Expected number, received string"],
          client_id: ["Invalid uuid"],
        }),
      ),
    ).toBe("Unit price: expected number, received string. Client: invalid uuid.");
  });

  it("never prints details that are not sentences: the server's own words stand", () => {
    const e = new ApiError("SALARY_CURRENCY", "Payroll is paid in XAF.", 422, { employees: [{ employee_name: "Ada" }] } as never);
    expect(errMsg(e)).toBe("Payroll is paid in XAF.");
  });

  it.each([
    ["the ids and codes of a charge with no Sale rule", { dictionary_item_id: "3f2a1111-2222-4333-8444-555555555555", context: "sale" }],
    ["what is still missing", { missing: ["client_id", "dossier_id"] }],
    ["a status, a figure and a day", { status: "DRAFT", principal_left: 500, date: "2026-12-24" }],
    ["the name of the line at fault", { costing_line_id: "3f2a1111-2222-4333-8444-555555555555", label: "Night delivery" }],
  ])("never prints %s in place of the refusal", (_what, fields) => {
    expect(errMsg(new ApiError("X", "The refusal itself.", 422, fields as never))).toBe("The refusal itself.");
  });

  it("says one repeated message once", () => {
    expect(
      errMsg(
        new ApiError("VALIDATION_ERROR", "Invalid body", 422, {
          ends_on: ["Pick an end date after the start."],
          starts_on: ["Pick an end date after the start."],
        }),
      ),
    ).toBe("Pick an end date after the start.");
  });

  /**
   * THE BUG. `useList`/`useResource` return `error` as an already-formatted
   * STRING. 16 sites passed that string through `errMsg` again — and because a
   * string is not an ApiError, it fell to the default branch and replaced the
   * real server message with the generic one. A 403's "You don't have permission
   * to do this." became "Something went wrong.", which is precisely the message
   * the helper exists to avoid.
   *
   * The 16 were fixed one by one and this test recorded why. More were written
   * since (Treasury, fault 894f8047, 21/12/2026), so the helper itself now
   * leaves a sentence alone.
   */
  it("leaves an already-formatted message as it is if applied twice", () => {
    const once = errMsg(new ApiError("FORBIDDEN", "nope", 403));
    expect(once).toBe("nope");
    expect(errMsg(once)).toBe(once);
    // Nothing to say is still not an answer.
    expect(errMsg("  ")).toBe("Something went wrong.");
  });
});

/* ────────────────────────── the shim's public shape ──────────────────────── */

function ListProbe({ path }: { path: string | null }) {
  const { rows, error, loading } = useList<{ id: string }>(path);
  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="error">{error ?? "none"}</span>
      <span data-testid="count">{rows === null ? "null" : rows.length}</span>
    </div>
  );
}

describe("useList", () => {
  it("returns rows, and reports loading until they arrive", async () => {
    tenantSpy.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    render(<ListProbe path="/clients" />, { wrapper: wrapper() });

    expect(screen.getByTestId("loading")).toHaveTextContent("true");
    await waitFor(() =>
      expect(screen.getByTestId("count")).toHaveTextContent("2"),
    );
    expect(screen.getByTestId("loading")).toHaveTextContent("false");
  });

  it("surfaces error as a FORMATTED STRING, not an Error — the contract F12 depends on", async () => {
    tenantSpy.mockRejectedValue(new ApiError("FORBIDDEN", "nope", 403));
    render(<ListProbe path="/clients" />, { wrapper: wrapper() });

    // F-GAP-09: the server's own 403 message survives to the screen.
    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent("nope"),
    );
  });

  it("does not fetch when the path is null (the shadow hook's `enabled` argument)", async () => {
    render(<ListProbe path={null} />, { wrapper: wrapper() });
    await waitFor(() =>
      expect(screen.getByTestId("loading")).toHaveTextContent("true"),
    );
    expect(tenantSpy).not.toHaveBeenCalled();
  });

  it("coerces a non-array body to [] rather than letting a table throw", async () => {
    tenantSpy.mockResolvedValue({ unexpected: "shape" } as unknown as {
      id: string;
    }[]);
    render(<ListProbe path="/clients" />, { wrapper: wrapper() });
    await waitFor(() =>
      expect(screen.getByTestId("count")).toHaveTextContent("0"),
    );
  });

  /**
   * F8. finance/hub.tsx fires nine concurrent unpaginated requests on load, and
   * /clients + /operations are pulled by many screens purely to build an
   * id→name map. Deduplication is the whole reason TanStack Query is here.
   */
  it("deduplicates concurrent readers of the same path to ONE request (F8)", async () => {
    tenantSpy.mockResolvedValue([{ id: "a" }]);
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ListProbe path="/clients" />
        <ListProbe path="/clients" />
        <ListProbe path="/clients" />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("count")[0]).toHaveTextContent("1"),
    );
    expect(tenantSpy).toHaveBeenCalledTimes(1);
  });

  /**
   * THE STALE-TOGGLE REGRESSION. Before env was in the cache key, this
   * sequence would return the LIVE payload to the sandbox render — the exact
   * defect the reporter saw in the screenshots (LIVE data on-screen after
   * switching to TEST, until a browser reload wiped the QueryClient).
   *
   * The assertion has two halves:
   *   (a) `tenant` is called TWICE — once for each env — proving the sandbox
   *       render didn't just satisfy itself from LIVE's cached entry;
   *   (b) the render actually shows the sandbox payload, proving the mount
   *       consumed the correct entry rather than the leftover LIVE one.
   */
  it("does NOT serve one env's cached data to the other after a switch", async () => {
    // Route responses by the header the api-client is sending. This models the
    // real backend (which returns different data per env) inside the spy.
    tenantSpy.mockImplementation(async () => {
      const env = tokenStore.getEnv();
      return env === "sandbox"
        ? [{ id: "sandbox-1" }, { id: "sandbox-2" }]
        : [{ id: "live-1" }];
    });

    const originalEnv = tokenStore.getEnv();
    try {
      tokenStore.setEnv("live");
      const Wrapper = wrapper();

      // First mount under LIVE — should see the single LIVE row.
      const { unmount } = render(
        <Wrapper>
          <ListProbe path="/clients" />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId("count")).toHaveTextContent("1"),
      );

      // The env-switch: header flips, and the shell would remount its content
      // under `key={env}` in real life. Simulate the remount by unmounting and
      // rendering a fresh probe under the SAME wrapper (same QueryClient) so
      // the cache is genuinely shared across the two envs.
      unmount();
      tokenStore.setEnv("sandbox");

      render(
        <Wrapper>
          <ListProbe path="/clients" />
        </Wrapper>,
      );

      // The sandbox count is 2. Before the fix this waitFor would time out
      // because the LIVE-keyed cache entry answered instantly with count=1
      // and TanStack considered it fresh (staleTime=30s).
      await waitFor(() =>
        expect(screen.getByTestId("count")).toHaveTextContent("2"),
      );
      expect(tenantSpy).toHaveBeenCalledTimes(2);
    } finally {
      tokenStore.setEnv(originalEnv);
    }
  });
});

/* ───────────────────────────────  useResource  ───────────────────────────── */

function ResourceProbe({
  label,
  fetcher,
}: {
  label: string;
  fetcher: () => Promise<{ v: string }>;
}) {
  const { data, error, loading } = useResource(fetcher, [label]);
  return (
    <div>
      <span data-testid={`${label}-loading`}>{String(loading)}</span>
      <span data-testid={`${label}-error`}>{error ?? "none"}</span>
      <span data-testid={`${label}-value`}>{data?.v ?? "none"}</span>
    </div>
  );
}

describe("useResource", () => {
  it("returns data and a formatted error string", async () => {
    render(
      <ResourceProbe
        label="a"
        fetcher={() => Promise.resolve({ v: "hello" })}
      />,
      { wrapper: wrapper() },
    );
    await waitFor(() =>
      expect(screen.getByTestId("a-value")).toHaveTextContent("hello"),
    );
  });

  it("formats a rejection through errMsg exactly once", async () => {
    render(
      <ResourceProbe
        label="b"
        fetcher={() => Promise.reject(new ApiError("FORBIDDEN", "nope", 403))}
      />,
      { wrapper: wrapper() },
    );
    await waitFor(() =>
      expect(screen.getByTestId("b-error")).toHaveTextContent("nope"),
    );
  });

  /**
   * Two useResource calls with IDENTICAL deps must not collide. The cache key
   * includes the fetcher's source text for exactly this reason — keying on deps
   * alone would serve one call site the other's data, which in a ledger app
   * means showing the wrong account's balance.
   */
  it("keeps two fetchers with identical deps in separate cache entries", async () => {
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ResourceProbe
          label="same"
          fetcher={() => Promise.resolve({ v: "FIRST" })}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("same-value")).toHaveTextContent("FIRST"),
    );

    render(
      <Wrapper>
        <ResourceProbe
          label="same"
          fetcher={() => Promise.resolve({ v: "SECOND-DIFFERENT-BODY" })}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("same-value")
          .some((n) => n.textContent === "SECOND-DIFFERENT-BODY"),
      ).toBe(true),
    );
  });

  /**
   * The 3 Dec 2026 crash. In the production build two fetchers in two chunks
   * minified to the same text, `()=>Js()`: My Mailbox (a list) and an
   * Operations delay read (an object). Keyed on the text alone they shared one
   * cache entry, and Comms → Setup died on `w.filter is not a function`.
   * The two screens reproduce it: two FILES (two chunks), identical fetcher
   * text, different answers.
   */
  it("keeps identical fetcher TEXT in two files apart (the minified-build collision)", async () => {
    const delays = vi.fn(async () => ({ by_tier: [], by_stage: [] }) as unknown);
    const mailboxes = vi.fn(async () => [{ kind: "PERSONAL" }] as unknown);
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <DelayScreen Js={delays} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByTestId("delays")).toHaveTextContent("object"));
    render(
      <Wrapper>
        <MailboxScreen Js={mailboxes} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByTestId("mailboxes")).toHaveTextContent("list"));
    expect(mailboxes).toHaveBeenCalledTimes(1);
  });

  /**
   * The regression the first fix caused: keyed on file, line AND column, Team
   * Mailboxes' list and its Edit Settings dialog (one file, one fetcher) each
   * kept a copy, and a Save refreshed only the list's. The dialog reopened on
   * the host from before the Save. In one file they share one copy again, and
   * a reload anywhere refreshes every call of that fetcher.
   */
  it("shares one entry between two calls of one fetcher in one file, and reloads both", async () => {
    let host = "old.example.com";
    const load = vi.fn(async () => ({ host }));
    let reloadList: (() => void) | null = null;
    function List() {
      const r = useResource(() => load(), []);
      reloadList = r.reload;
      return <span data-testid="list-host">{r.data?.host ?? "none"}</span>;
    }
    function Dialog() {
      const r = useResource(() => load(), []);
      return <span data-testid="dialog-host">{r.data?.host ?? "none"}</span>;
    }
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <List />
        <Dialog />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByTestId("dialog-host")).toHaveTextContent("old.example.com"));
    expect(load).toHaveBeenCalledTimes(1);
    host = "new.example.com";
    reloadList!();
    await waitFor(() => expect(screen.getByTestId("dialog-host")).toHaveTextContent("new.example.com"));
    expect(screen.getByTestId("list-host")).toHaveTextContent("new.example.com");
  });
});

describe("callerSite", () => {
  it("reads the caller's frame from a V8 stack", () => {
    const stack = [
      "Error",
      "    at useResource (https://app.example.com/assets/index-a.js:1:200)",
      "    at Cd (https://app.example.com/assets/hub-b.js:10:5678)",
      "    at renderWithHooks (https://app.example.com/assets/vendor-c.js:3:99)",
    ].join("\n");
    expect(callerSite(stack)).toBe("https://app.example.com/assets/hub-b.js");
  });

  it("gives the same site for two calls in one file and different sites for two files", () => {
    const at = (file: string, line: number) =>
      ["Error", "    at useResource (https://app.example.com/assets/index-a.js:1:200)", `    at Fn (${file}:${line}:7)`].join("\n");
    const a = "https://app.example.com/assets/comms-a.js";
    const b = "https://app.example.com/assets/ops-b.js";
    expect(callerSite(at(a, 10))).toBe(callerSite(at(a, 900)));
    expect(callerSite(at(a, 10))).not.toBe(callerSite(at(b, 10)));
  });

  it("reads a frame with no function name, and a dev server path with @ in it", () => {
    expect(
      callerSite(["Error", "    at x (https://a/b.js:1:1)", "    at https://app.example.com/assets/hub-b.js:10:5678"].join("\n")),
    ).toBe("https://app.example.com/assets/hub-b.js");
    expect(
      callerSite(["useResource@http://localhost:5173/src/lib/use-resource.ts:1:1", "Cd@http://localhost:5173/@fs/C:/app/src/x.tsx:3:4"].join("\n")),
    ).toBe("http://localhost:5173/@fs/C:/app/src/x.tsx");
  });

  it("reads the caller's frame from a Firefox or Safari stack", () => {
    const stack = [
      "useResource@https://app.example.com/assets/index-a.js:1:200",
      "Cd@https://app.example.com/assets/hub-b.js:10:5678",
    ].join("\n");
    expect(callerSite(stack)).toBe("https://app.example.com/assets/hub-b.js");
  });

  it("gives null when there is no stack, so the key falls back to the fetcher text", () => {
    expect(callerSite(undefined)).toBeNull();
    expect(callerSite("Error")).toBeNull();
  });
});

/* ──────────── DOC-08: a board that re-reads itself, without flicker ──────────── */

function PollProbe({
  fetcher,
  poll,
}: {
  fetcher: () => Promise<{ v: string }>;
  poll: number;
}) {
  const { data, loading } = useResource(fetcher, ["poll-probe"], { poll });
  // Once something is on screen, a later render with no data or a loading
  // state is the flicker a skeleton would show.
  const shown = React.useRef(false);
  const flickered = React.useRef(false);
  if (shown.current && (!data || loading)) flickered.current = true;
  if (data) shown.current = true;
  return (
    <div>
      <span data-testid="poll-value">{data?.v ?? "none"}</span>
      <span data-testid="poll-flicker">{String(flickered.current)}</span>
    </div>
  );
}

describe("useResource with poll", () => {
  it("re-reads on its own and keeps the current data on screen while it does", async () => {
    let n = 0;
    const fetcher = () => Promise.resolve({ v: `read ${++n}` });
    render(<PollProbe fetcher={fetcher} poll={40} />, { wrapper: wrapper() });
    await waitFor(() =>
      expect(screen.getByTestId("poll-value")).toHaveTextContent("read 1"),
    );
    // Nothing pressed: the next reads replace the data in place.
    await waitFor(
      () => expect(screen.getByTestId("poll-value")).toHaveTextContent("read 3"),
      { timeout: 2000 },
    );
    expect(screen.getByTestId("poll-flicker")).toHaveTextContent("false");
  });
});
