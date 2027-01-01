/**
 * CYCLE COUNTS: the row opens the count and carries no button; what was found,
 * line by line, and its paper are on its page.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { showAs } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CycleCountsPage } from "./cycle-count";
import { CycleCount360Page } from "./cycle-count-360";

const OFF = { lines: 2, off_lines: 1, net_variance: -1, absolute_variance: 1, has_discrepancy: true };
const COUNT = {
  cycle_count_id: "c-1", doc_number: "CC-0002", zone: "A", aisle: "3", location_id: "l-1", counted_by_name: "Demo Counter",
  created_at: "2026-12-30T08:00:00Z", discrepancy_summary: OFF, paper: { state: "UNSENT" }, approval: null,
  lines: [{ item: "Pallet A", sku: "PA-1", expected: 12, counted: 11 }, { item: "Pallet B", expected: 4, counted: 4 }],
};
const SCREENS = { "/wms/cycle-counts": <CycleCountsPage />, "/wms/cycle-counts/:countId": <CycleCount360Page /> };
const asked: string[] = [];
const answers = {
  "/cycle-counts": (path: string) => {
    asked.push(path);
    return pageOf([COUNT], { all: 5, matched: 4, off: 1 });
  },
  "/cycle-counts/c-1": COUNT,
};
const show = (path: string, actions: string[]) => showAs({ actions: { "MOD-38": actions } }, path, answers, SCREENS);

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
});

describe("the list", () => {
  it("opens the count from its row, which carries no button", async () => {
    show("/wms/cycle-counts", ["edit"]);
    const { row, open, buttons } = await rowOffers("CC-0002");
    expect(buttons).toEqual([]);
    expect(row).toHaveTextContent("1 off, net -1");
    await userEvent.click(open);
    expect(await screen.findByRole("heading", { level: 1, name: "CC-0002" })).toBeInTheDocument();
  });

  it("is filtered by what the count found, on the server", async () => {
    show("/wms/cycle-counts", []);
    await rowOffers("CC-0002");
    await userEvent.click(screen.getByRole("button", { name: "Stock Off: 1" }));
    await waitFor(() => expect(asked.at(-1)).toContain("result=OFF"));
  });
});

describe("the page", () => {
  it("shows what was expected, found and missing", async () => {
    show("/wms/cycle-counts/c-1", []);
    const row = (await screen.findByText("Pallet A")).closest("tr");
    expect(row).toHaveTextContent("Pallet APA-11211-1");
    expect(screen.getByText(/By Demo Counter/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send for Approval" })).toBeNull();
  });

  it("sends an older count's paper for approval, for whoever may edit it", async () => {
    show("/wms/cycle-counts/c-1", ["edit"]);
    await userEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(sent).toMatchObject([{ path: "/document-templates/CYCLE_COUNT_SHEET/c-1/ask-approval" }]));
  });
});
