/**
 * The long lists of My HR (payslips, leave requests, advances) are read 25 at a
 * time from the server. The three things that go wrong with a pager are all
 * tested here: the range it announces, a search that only filters the page in
 * hand, and a new search that leaves you on page 4 of a different question.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { PagedView } from "./my-hr-paged";

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const row = (i: number) => ({ id: `r${i}`, name: `Payslip ${i}` });

beforeEach(() => {
  paged.mockReset();
  paged.mockImplementation(async (url: string) => {
    const q = new URL(url, "http://x").searchParams;
    const offset = Number(q.get("offset"));
    const limit = Number(q.get("limit"));
    const total = q.get("q") ? 3 : 112;
    const n = Math.max(0, Math.min(limit, total - offset));
    return { data: Array.from({ length: n }, (_, i) => row(offset + i + 1)), total, limit, offset, hasMore: offset + n < total, meta: null };
  });
});

function screenUnderTest() {
  renderScreen(
    <PagedView<{ id: string; name: string }>
      path="/payroll/mine"
      searchLabel="Search payslips"
      years
      empty="No payslip yet."
      emptyFiltered="No payslip matches that."
    >
      {(rows) => rows.map((r) => <div key={r.id}>{r.name}</div>)}
    </PagedView>,
    {},
  );
  return userEvent.setup();
}

describe("a paged My HR list", () => {
  it("reads 25 at a time and says where you are in how many", async () => {
    const user = screenUnderTest();
    expect(await screen.findByText("Payslip 1")).toBeInTheDocument();
    expect(screen.getByText("Payslip 25")).toBeInTheDocument();
    expect(screen.queryByText("Payslip 26")).not.toBeInTheDocument();
    expect(screen.getByText(/Showing 1 to 25 of 112/)).toBeInTheDocument();
    expect(paged.mock.calls[0][0]).toContain("limit=25");

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Payslip 26")).toBeInTheDocument();
    expect(screen.getByText(/Showing 26 to 50 of 112/)).toBeInTheDocument();
    expect(paged.mock.calls.at(-1)?.[0]).toContain("offset=25");
  });

  it("searches on the server, not just the rows already loaded", async () => {
    const user = screenUnderTest();
    await screen.findByText("Payslip 1");
    await user.type(screen.getByRole("searchbox", { name: "Search payslips" }), "march");
    // Debounced, so one request for the word and not five for its letters.
    expect(await screen.findByText(/Showing|Payslip 3/)).toBeInTheDocument();
    await vi.waitFor(() => expect(paged.mock.calls.at(-1)?.[0]).toContain("q=march"));
    const withQ = paged.mock.calls.filter((c) => String(c[0]).includes("q="));
    expect(withQ.every((c) => String(c[0]).includes("q=march"))).toBe(true);
  });

  it("goes back to the first page when the search changes", async () => {
    const user = screenUnderTest();
    await screen.findByText("Payslip 1");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Payslip 26");
    await user.type(screen.getByRole("searchbox", { name: "Search payslips" }), "m");
    await vi.waitFor(() => expect(paged.mock.calls.at(-1)?.[0]).toContain("offset=0"));
    expect(paged.mock.calls.at(-1)?.[0]).toContain("q=m");
  });

  it("narrows by year on the server", async () => {
    screenUnderTest();
    await screen.findByText("Payslip 1");
    const year = String(new Date().getFullYear() - 1);
    choose(screen.getByRole("combobox", { name: "Year" }), year);
    await vi.waitFor(() => expect(paged.mock.calls.at(-1)?.[0]).toContain(`year=${year}`));
  });

  it("says nothing matches rather than showing an empty list", async () => {
    paged.mockImplementation(async (url: string) => {
      const hasQ = new URL(url, "http://x").searchParams.get("q");
      return hasQ
        ? { data: [], total: 0, limit: 25, offset: 0, hasMore: false, meta: null }
        : { data: [row(1)], total: 1, limit: 25, offset: 0, hasMore: false, meta: null };
    });
    const user = screenUnderTest();
    await screen.findByText("Payslip 1");
    await user.type(screen.getByRole("searchbox", { name: "Search payslips" }), "zzz");
    expect(await screen.findByText("No payslip matches that.")).toBeInTheDocument();
  });
});
