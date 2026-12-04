/**
 * The inbox is paged, searchable and filterable. What these tests pin:
 *
 * 1. IT LOADS A PAGE AT A TIME. The first request asks for a page, "Load more"
 *    asks for the next at the right offset, and the line under the table says
 *    how many of the true total are showing. It used to take the newest 50 and
 *    count them, so Total topped out at 50.
 * 2. THE KPI CARDS ARE FILTERS. High Priority sets the priority filter (and
 *    toggles it off again), Unread sets unread, Total clears everything, and
 *    each says which one is on through `aria-pressed`.
 * 3. THE FIGURES ARE THE WHOLE INBOX. They come from /notifications/summary, so
 *    narrowing the list never changes them.
 * 4. FILTERS GO TO THE SERVER. Search, priority and category are query params,
 *    not a filter over the rows that happen to be loaded.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mod = await apiClientMock();
  return { ...mod, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { NotificationsPage } from "./notifications";

const row = (n: number, over: Record<string, unknown> = {}) => ({
  notification_id: `n${n}`,
  title: `Alert ${n}`,
  body: null,
  priority: "NORMAL",
  category: "system",
  event_type_key: "backup.stale",
  created_at: "2026-12-03T10:00:00Z",
  read_at: null,
  ...over,
});
const rows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => row(from + i));
const page = (data: unknown[], total: number, offset: number, hasMore: boolean) => ({
  data, total, limit: 25, offset, hasMore, meta: null,
});

const show = () =>
  renderScreen(<NotificationsPage />, {
    path: "/governance/notifications",
    routes: {
      "/notifications/summary": { total: 60, unread: 49, high: 10 },
      "/notifications/categories": [
        { key: "finance", label: "Finance", security: false },
        { key: "system", label: "System", security: false },
      ],
      "/notifications/preferences": [],
    },
  });

const asked = () => paged.mock.calls.map((c) => new URL(String(c[0]), "http://x"));

beforeEach(() => {
  paged.mockReset();
  paged.mockImplementation(async (p: string) => {
    const offset = Number(new URL(p, "http://x").searchParams.get("offset") || 0);
    return offset === 0 ? page(rows(1, 25), 60, 0, true) : page(rows(26, 50), 60, 25, true);
  });
});

describe("paging", () => {
  it("asks for one page and says how much of the total it is showing", async () => {
    show();
    expect((await screen.findAllByText("Alert 25")).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Alert 26")).toHaveLength(0);
    expect(await screen.findByText("Showing 25 of 60")).toBeInTheDocument();
    const first = asked()[0];
    expect(first.pathname).toBe("/notifications");
    expect(first.searchParams.get("limit")).toBe("25");
    expect(first.searchParams.get("offset")).toBe("0");
  });

  it("Load more appends the next page at the right offset", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText("Alert 25");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findAllByText("Alert 50")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Alert 1").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing 50 of 60")).toBeInTheDocument();
    expect(asked().at(-1)?.searchParams.get("offset")).toBe("25");
  });

  it("offers no Load more when the server says that was the last page", async () => {
    paged.mockResolvedValue(page(rows(1, 3), 3, 0, false));
    show();
    await screen.findAllByText("Alert 3");
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(screen.getByText("Showing 3 of 3")).toBeInTheDocument();
  });
});

describe("the KPI cards are filters", () => {
  it("shows the whole-inbox figures, not the size of the loaded page", async () => {
    show();
    const total = await screen.findByRole("button", { name: "Show all notifications" });
    await waitFor(() => expect(within(total).getByText("60")).toBeInTheDocument());
    expect(within(screen.getByRole("button", { name: "Show unread notifications" })).getByText("49")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: "Show high priority notifications" })).getByText("10")).toBeInTheDocument();
  });

  it("High Priority sets the priority filter, and a second click clears it", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText("Alert 25");
    const high = screen.getByRole("button", { name: "Show high priority notifications" });
    expect(high).toHaveAttribute("aria-pressed", "false");

    await user.click(high);
    await waitFor(() => expect(asked().at(-1)?.searchParams.get("priority")).toBe("HIGH"));
    expect(high).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("combobox", { name: "Priority" })).toHaveValue("HIGH");
    // Total is "no filter", so it is not the pressed one now.
    expect(screen.getByRole("button", { name: "Show all notifications" })).toHaveAttribute("aria-pressed", "false");

    await user.click(high);
    await waitFor(() => expect(asked().at(-1)?.searchParams.has("priority")).toBe(false));
    expect(high).toHaveAttribute("aria-pressed", "false");
  });

  it("Unread sets the unread filter", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText("Alert 25");
    await user.click(screen.getByRole("button", { name: "Show unread notifications" }));
    await waitFor(() => expect(asked().at(-1)?.searchParams.get("unread")).toBe("true"));
  });

  it("Total clears every filter at once", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText("Alert 25");
    await user.click(screen.getByRole("button", { name: "Show high priority notifications" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Category" }), "finance");
    await waitFor(() => expect(asked().at(-1)?.searchParams.get("category")).toBe("finance"));

    await user.click(screen.getByRole("button", { name: "Show all notifications" }));
    await waitFor(() => {
      const q = asked().at(-1)!.searchParams;
      expect(q.has("priority")).toBe(false);
      expect(q.has("category")).toBe(false);
    });
    expect(screen.getByRole("combobox", { name: "Priority" })).toHaveValue("");
  });
});

describe("filters are sent to the server", () => {
  it("search, priority and category become query params", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText("Alert 25");
    await user.type(screen.getByRole("searchbox", { name: "Search notifications" }), "backup");
    await waitFor(() => expect(asked().at(-1)?.searchParams.get("q")).toBe("backup"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Priority" }), "NORMAL");
    await user.selectOptions(screen.getByRole("combobox", { name: "Category" }), "system");
    await waitFor(() => {
      const q = asked().at(-1)!.searchParams;
      expect(q.get("priority")).toBe("NORMAL");
      expect(q.get("category")).toBe("system");
      expect(q.get("q")).toBe("backup");
      // A new filter starts from the first page again.
      expect(q.get("offset")).toBe("0");
    });
  });

  it("a filter that matches nothing offers to clear itself", async () => {
    const user = userEvent.setup();
    paged.mockImplementation(async (p: string) =>
      new URL(p, "http://x").searchParams.has("q")
        ? page([], 0, 0, false)
        : page(rows(1, 3), 3, 0, false),
    );
    show();
    await screen.findAllByText("Alert 3");
    await user.type(screen.getByRole("searchbox", { name: "Search notifications" }), "zzz");
    expect(await screen.findByText("No matching notifications")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect((await screen.findAllByText("Alert 3")).length).toBeGreaterThan(0);
  });
});
