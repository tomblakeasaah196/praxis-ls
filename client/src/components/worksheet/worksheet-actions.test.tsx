/** The buttons of a worksheet: one next step for this reader, View, one icon, and the three dots. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@/lib/api-client";
import type { PendingApproval } from "@/lib/approval-state";
import i18n from "@/lib/i18n";

const decide = vi.hoisted(() => vi.fn(async () => true));
const pdf = vi.hoisted(() => ({ fetch: vi.fn(async () => new Blob()), print: vi.fn(async () => {}) }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [decide, null] }));
vi.mock("@/lib/document-api", async (real) => ({ ...(await real<object>()), fetchDocumentPdf: pdf.fetch }));
vi.mock("@/lib/pdf-print", () => ({ printPdf: pdf.print }));

import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorksheetActions, WorksheetHeader, type WorksheetActionsProps } from "@/components/worksheet";

const changed = vi.fn();
const nothing = () => {};
const PAPER = { docType: "COSTING", id: "c-1", title: "CST-1" };
const MINE: PendingApproval = { approval_task_id: "a-1", decision: "approve", waits_for: "CEO", may_decide: true, can_override: false };
const THEIRS: PendingApproval = { ...MINE, may_decide: false };

const wrap = (ui: React.ReactElement) => render(
  <MemoryRouter>
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <ToastProvider>{ui}</ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </MemoryRouter>,
);
const show = (props: Partial<WorksheetActionsProps> = {}) =>
  wrap(<WorksheetActions menuLabel="Costing actions" paper={PAPER} onChanged={changed} {...props} />);
/** What is on the page, in its order: the words of each button, or the name of an icon. */
const offered = () => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent);
const press = (name: string) => userEvent.setup().click(screen.getByRole("button", { name }));
async function menu() {
  await press("Costing actions");
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}

beforeEach(() => vi.clearAllMocks());

describe("the buttons of a worksheet", () => {
  it("draws one main button, then View, one icon and the three dots", () => {
    show({ next: { label: "Send to Client", onSelect: nothing }, change: { kind: "edit", onSelect: nothing } });
    expect(offered()).toEqual(["Send to Client", "View", "Edit", "Costing actions"]);
  });

  it("the icon is an open padlock once the record is locked", async () => {
    const unlock = vi.fn();
    show({ change: { kind: "unlock", onSelect: unlock } });
    expect(offered()).toEqual(["View", "Request Unlock", "Costing actions"]);
    await press("Request Unlock");
    expect(unlock).toHaveBeenCalled();
  });

  it("keeps everything else behind the three dots, what cannot be taken back last", async () => {
    show({
      more: [{ label: "Send Again", onSelect: nothing }, null, false],
      onHistory: nothing,
      destructive: [{ label: "Cancel Costing", onSelect: nothing }],
    });
    expect(await menu()).toEqual(["Send Again", "Print", "History", "Cancel Costing"]);
    expect(screen.getAllByRole("separator")).toHaveLength(2);
  });

  it("opens a paper made on demand in the record's own window, where View always is", async () => {
    const onView = vi.fn();
    show({ paper: null, onView, change: { kind: "edit", onSelect: nothing } });
    expect(offered()).toEqual(["View", "Edit"]);
    await press("View");
    expect(onView).toHaveBeenCalled();
  });

  it("draws no three dots with nothing behind them", () => {
    show({ paper: null });
    expect(offered()).toEqual([]);
  });

  it("beside the document itself, offers neither to open nor to print it", async () => {
    show({ beside: true, onHistory: nothing });
    expect(offered()).toEqual(["Costing actions"]);
    expect(await menu()).toEqual(["History"]);
  });

  it("prints the paper from the menu, once what was typed is saved", async () => {
    const beforeOpen = vi.fn(async () => false);
    const { unmount } = show({ paper: { ...PAPER, beforeOpen } });
    await menu();
    await userEvent.setup().click(screen.getByRole("menuitem", { name: "Print" }));
    await waitFor(() => expect(beforeOpen).toHaveBeenCalled());
    expect(pdf.fetch).not.toHaveBeenCalled();
    unmount();

    show({ paper: { ...PAPER, beforeOpen: async () => true } });
    await menu();
    await userEvent.setup().click(screen.getByRole("menuitem", { name: "Print" }));
    await waitFor(() => expect(pdf.print).toHaveBeenCalledWith(expect.any(Blob), "CST-1"));
    expect(pdf.fetch).toHaveBeenCalledWith("COSTING", "c-1", null);
  });

  it("presses nothing twice while something runs", () => {
    show({ busy: true, next: { label: "Send for Approval", onSelect: nothing, loading: true } });
    expect(screen.getByRole("button", { name: "Send for Approval" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Costing actions" })).toBeDisabled();
  });
});

describe("while a worksheet waits for approval", () => {
  const next = { label: "Send to Client", onSelect: nothing };
  const withdraw = { onSelect: vi.fn() };

  it("asks whoever's turn it is on the page itself, and reads the page again", async () => {
    show({ approval: MINE, next, withdraw });
    expect(offered()).toEqual(["Approve", "Reject", "View", "Costing actions"]);
    await press("Approve");
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(decide).toHaveBeenCalledWith(MINE, "approve");
    expect(await menu()).toEqual(["Withdraw", "Print"]);
  });

  it("calls a yes what the step calls it: the server refuses the other word", async () => {
    show({ approval: { ...MINE, decision: "validate" } });
    expect(offered()).toEqual(["Validate", "Reject", "View", "Costing actions"]);
    await press("Validate");
    await waitFor(() => expect(decide).toHaveBeenCalledWith(expect.anything(), "validate"));
  });

  it("shows no main button while it is somebody else's turn, only a quiet Withdraw for whoever sent it", () => {
    const { unmount } = show({ approval: THEIRS, next });
    expect(offered()).toEqual(["View", "Costing actions"]);
    unmount();
    show({ approval: THEIRS, next, withdraw });
    expect(offered()).toEqual(["Withdraw", "View", "Costing actions"]);
  });

  it("draws no bin on Withdraw in French, where the word is also the one for Remove", async () => {
    await i18n.changeLanguage("fr");
    try {
      show({ approval: THEIRS, next, withdraw });
      expect(screen.getByRole("button", { name: "Retirer" }).querySelector("svg")).toBeNull();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("says why an answer was refused, and still reads the page again", async () => {
    decide.mockRejectedValueOnce(new ApiError("ALREADY_ACTED", "Already decided", 422));
    show({ approval: MINE });
    await press("Reject");
    expect(await screen.findByText(/Already decided/)).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
  });

  it("with no chain, the record's own step is the answer, or its own way to decide", async () => {
    const own = { ...MINE, on_record: true };
    const { unmount } = show({ approval: own, next: { label: "Approve the Costing", onSelect: nothing } });
    expect(offered()).toEqual(["Approve the Costing", "View", "Costing actions"]);
    unmount();
    const answer = vi.fn(async () => true);
    show({ approval: own, onDecide: answer });
    await press("Approve");
    await waitFor(() => expect(answer).toHaveBeenCalledWith("approve"));
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("the header of a worksheet", () => {
  const header = (variant: "page" | "modal") =>
    wrap(<WorksheetHeader variant={variant} title="CST-1" pills={<span>Draft</span>} meta={["Client", null, "File F-1"]} actions={<button type="button">Go</button>} />);

  it("names the record on its page, and leaves that to the title bar of a sheet", async () => {
    const { container, unmount } = header("page");
    expect(screen.getByRole("heading", { level: 1, name: "CST-1" })).toBeInTheDocument();
    expect(screen.getByText("Client · File F-1")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    unmount();
    header("modal");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go" })).toBeInTheDocument();
  });
});
