/**
 * The sign-in history is served a page at a time. What is proved: the first page
 * is 25 rows with the true count beside it, "Load More" appends the next page
 * from the right offset and goes away at the end, a search and a state filter
 * reach the server as `q` and `state` from the first row again (so they find
 * rows that are not loaded), and a search that matches nothing says so.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Column } from "@/components/data-list";
import { type Session } from "./shared";
import { SessionHistory } from "./session-history";
import { useSessionHistory } from "./use-session-history";

const tenantPaged = vi.fn();
vi.mock("@/lib/api-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/api-client")>()),
  tenantPaged: (...a: unknown[]) => tenantPaged(...a),
}));

const TOTAL = 40;
const row = (i: number): Session => ({ session_id: `s${i}`, ip: `10.0.0.${i}`, expired: true });
function answer(url: string) {
  const p = new URL(url, "http://x").searchParams;
  const limit = Number(p.get("limit"));
  const offset = Number(p.get("offset"));
  const q = p.get("q");
  if (q === "nothing") return { data: [], total: 0, limit, offset, hasMore: false, meta: null };
  const data = Array.from({ length: Math.min(limit, TOTAL - offset) }, (_, i) => row(offset + i + 1));
  return { data, total: TOTAL, limit, offset, hasMore: false, meta: null };
}

const columns: Column<Session>[] = [{ key: "ip", label: "IP", render: (r) => r.ip }];

function Screen() {
  const history = useSessionHistory("/sessions/mine");
  return (
    <SessionHistory
      history={history}
      columns={columns}
      emptyTitle="Signed in on this device only"
      labels={{ ended: "Ended", revoked: "Revoked" }}
    />
  );
}

/** Table rows only: DataList also draws each row as a card for narrow screens. */
const tableRows = () => document.querySelectorAll("tr[data-row-key]").length;

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  tenantPaged.mockReset();
  tenantPaged.mockImplementation(async (url: string) => answer(url));
});
afterEach(() => cleanup());

describe("SessionHistory", () => {
  it("shows 25 rows and the true count, then appends the rest on Load More", async () => {
    renderScreen();
    await screen.findByText("Showing 25 of 40");
    expect(tableRows()).toBe(25);
    expect(tenantPaged.mock.calls[0][0]).toContain("limit=25");
    expect(tenantPaged.mock.calls[0][0]).toContain("offset=0");

    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await screen.findByText("Showing 40 of 40");
    expect(tableRows()).toBe(40);
    expect(tenantPaged.mock.calls[1][0]).toContain("offset=25");
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });

  it("sends a state filter to the server", async () => {
    renderScreen();
    await screen.findByText("Showing 25 of 40");
    fireEvent.click(screen.getByRole("radio", { name: "Revoked" }));
    await waitFor(() => expect(tenantPaged.mock.calls.at(-1)?.[0]).toContain("state=revoked"));
    expect(tenantPaged.mock.calls.at(-1)?.[0]).toContain("offset=0");
  });

  it("sends a search to the server, and says so when nothing matches", async () => {
    renderScreen();
    await screen.findByText("Showing 25 of 40");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "nothing" } });
    await waitFor(() => expect(tenantPaged.mock.calls.at(-1)?.[0]).toContain("q=nothing"));
    await screen.findByText("No sessions match that search");
    expect(tenantPaged.mock.calls.at(-1)?.[0]).toContain("q=nothing");
  });
});
