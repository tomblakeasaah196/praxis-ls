/**
 * Budget Reconciliation — what the sheet must not lose.
 *
 * WHAT THESE PIN, and why each is a defect waiting to happen.
 *
 * 1. THE PRE-FILL IS A HYPOTHESIS, NOT AN ANSWER. An untouched line shows what
 *    was disbursed — "we gave you 119 250, is that what you spent?" — and the
 *    sheet says so. A regression that rendered it as a confirmed actual would be
 *    invisible: the number is right, the claim about it is not.
 *
 * 2. THE FOOTER MOVES AS YOU TYPE. The legacy's `calculateTotals()` re-footed on
 *    every keystroke and it is the one thing about that screen worth copying. A
 *    footer that waits for the server reads as a frozen page.
 *
 * 3. A LINE CANNOT BE INVENTED HERE. Owner decision Q11: no spend on an
 *    operations file without an approved costing. The sheet has to say where the
 *    fix is, not offer an "add line" button.
 *
 * 4. THE + IS THE PROOF AFFORDANCE. A line that owes a receipt and has none
 *    shows it; one that has two shows the count. Losing that is losing the whole
 *    of the owner's "we probably just get a + for each line".
 *
 * 5. NO APPROVED COSTING IS A SENTENCE, NOT AN EMPTY TABLE.
 */
import { describe, it, expect, vi } from "vitest";
import { act, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf } from "@/test/choose";

import { apiClientMock, apiError, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/components/pdf-pages", () => ({ PdfPages: () => null }));
const saved = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob: saved }));

/**
 * The Full view's charts are mocked AT THE WRAPPER SEAM (chart.tsx), with
 * the wrapper's real ConsumptionTrack / Chart shell kept — recharts itself
 * is jsdom's enemy (ResponsiveContainer wants a ResizeObserver), and mocking
 * the impl module makes the drawer triple-suspend the same dynamic import,
 * which the jsdom scheduler drops one of (all three resolve in the real
 * bundle: ROUTE_LOCAL_VENDOR keeps them out of the page chunk statically).
 * What this pins instead, and what Q15 is actually about: the drawer asks
 * the wrapper for charts, the charts appear ONCE OPENED, the timeline fetch
 * exists only because somebody asked for the picture — and no test ever had
 * to know what a d3 scale is. The wrapper-to-impl lazy seam has its own unit
 * test in components/ui/chart.test.tsx, one Suspense at a time.
 */
vi.mock("@/components/ui/chart", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/chart")>();
  return {
    ...actual,
    SeriesBars: () => <div data-testid="bars-chart" />,
    Waterfall: () => <div data-testid="waterfall-chart" />,
    Trend: () => <div data-testid="trend-chart" />,
  };
});

import * as apiClient from "@/lib/api-client";
import { ReconciliationPage } from "./reconciliation";

const DOSSIER = "d-1";

const line = (over: Record<string, unknown> = {}) => ({
  costing_line_id: "cl-1",
  line_id: null,
  line_no: 1,
  label: "Port Charges",
  item_code: "PORT_CHARGES",
  is_disbursement: true,
  qty: 1,
  unit_cost: 100000,
  net: 100000,
  vat: 19250,
  budget_ttc: 119250,
  committed: 119250,
  pending: 0,
  disbursed: 119250,
  actual_ttc: 119250,
  actual_source: "DERIVED",
  variance: 0,
  returned_amount: 0,
  outstanding: 0,
  justification_required: false,
  document_count: 0,
  funded: true,
  over_budget: false,
  reason_required: false,
  reason_missing: false,
  proof_missing: false,
  documents: [],
  ...over,
});

const sheet = (over: Record<string, unknown> = {}) => ({
  dossier_id: DOSSIER,
  reconciliation_id: null,
  status: "OPEN",
  revision: 1,
  can_reconcile: true,
  blocked_reason: null,
  lines: [line()],
  documents: [],
  allowance: { amount: 1000 },
  blockers: [],
  totals: {
    budget_ttc: 119250, committed: 119250, disbursed: 119250, actual_ttc: 119250,
    returned: 0, outstanding: 0, variance: 0, lines: 1, lines_over_budget: 0,
    reasons_missing: 0, proofs_missing: 0, actual_ht: 100000, margin_ht: null,
  },
  grades: {
    execution: { key: "PENDING", label: "Awaiting inputs", percent: null },
    accountability: { key: "ACCOUNTED", label: "Fully accounted for", amount: 0 },
    margin: { key: "NO_QUOTE", label: "No accepted quotation", percent: null },
  },
  ...over,
});

/** Pick the file, which is what makes the sheet fetch.
 *
 *  `OperationsFilePicker` is a combobox INPUT whose results are a portaled
 *  popover (13930) — not the trigger button the old SearchSelect had. Focusing
 *  the input opens the list; the row is a real `option`. */
async function pickFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: /operations file/i }));
  await user.click(await screen.findByRole("option", { name: /SLAS-OPS-2026-0117/ }));
}

/** What waits behind the three dots of the sheet. */
async function fromMenu(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  await user.click(await screen.findByRole("button", { name: "Reconciliation actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

const TIMELINE = {
  days: [
    { day: "2026-09-01", actual_ttc: 50000 },
    { day: "2026-09-04", actual_ttc: 69250 },
  ],
  budget_ttc: 119250,
  currency: "XAF",
  grades: null,
};

const routes = (s: unknown, extra: Record<string, unknown> = {}) => ({
  "/operations": [{ dossier_id: DOSSIER, ref: "SLAS-OPS-2026-0117" }],
  [`/costing/reconciliations/${DOSSIER}`]: s,
  [`/costing/reconciliations/${DOSSIER}/timeline`]: TIMELINE,
  [`/costing/reconciliations/${DOSSIER}/settle/preview`]: { currency: "XAF", held: [], unheld: 0 },
  "/smartcomm/colleagues": [
    { user_id: "u-2", full_name: "Alice Ngo" },
    { user_id: "u-3", full_name: "Jean Mballa" },
  ],
  ...extra,
});

describe("a file budgeted in another currency", () => {
  it("prints every amount in the currency of its costing, and a cost nobody budgeted in francs", async () => {
    const user = userEvent.setup();
    const cost = { cost_entry_id: "ce-1", amount: 59625, category: null, spent_on: "2026-09-02", created_at: "2026-09-02T08:00:00Z" };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        currency: "EUR",
        lines: [line({ budget_ttc: 300, disbursed: 300, actual_ttc: 200.5, variance: 99.5, outstanding: 99.5 })],
        unaccounted: [cost],
        totals: { ...sheet().totals, budget_ttc: 300, disbursed: 300, actual_ttc: 200.5, variance: 99.5, outstanding: 99.5 },
      })),
    });
    await pickFile(user);
    await screen.findByText("Port Charges");
    expect(screen.getAllByText("300.00 EUR").length).toBeGreaterThan(3);
    expect(screen.getAllByText("+99.50 EUR").length).toBeGreaterThan(1);
    expect(screen.getByText("59,625 XAF")).toBeInTheDocument();
    expect(screen.getAllByText(/XAF/)).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Port Charges" }));
    expect(within(screen.getByRole("dialog")).queryByText(/XAF/)).toBeNull();
    expect(within(screen.getByRole("dialog")).getByText("200.50 EUR")).toBeInTheDocument();
  });
});

describe("the sheet", () => {
  it("pre-fills an untouched line with what was disbursed, and says nobody confirmed it", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);

    const row = (await screen.findByText("Port Charges")).closest("tr")!;
    expect(within(row).getByLabelText(/actual spent/i)).toHaveValue("119,250");
    // The claim about the number, not the number.
    expect(within(row).getByText(/not confirmed/i)).toBeInTheDocument();
  });

  it("confirms the amount offered with one click", async () => {
    const user = userEvent.setup();
    const calls = vi.spyOn(apiClient, "tenant");
    renderScreen(<ReconciliationPage />, {
      routes: routes(
        sheet({ grades: { ...sheet().grades, accountability: { key: "UNCONFIRMED", label: "Not confirmed yet", amount: 119250 } } }),
        { [`/costing/reconciliations/${DOSSIER}/lines/cl-1`]: sheet({ lines: [line({ line_id: "rl-1", actual_source: "CONFIRMED" })] }) },
      ),
    });
    await pickFile(user);

    // Cash a person took is not "accounted for" because the sheet offers it.
    expect(await screen.findByText("Not confirmed yet")).toBeInTheDocument();
    expect(screen.getByText(/119,250 XAF was paid out in cash\. Say what was spent\./)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirm what was spent on Port Charges" }));
    await waitFor(() => {
      const saved = calls.mock.calls.find(([p]) => String(p).endsWith("/lines/cl-1"));
      expect(saved?.[1]).toMatchObject({ body: { actual_ttc: 119250 } });
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Confirm what was spent/ })).toBeNull());
    expect(screen.getByText("Fully accounted for")).toBeInTheDocument();
    calls.mockRestore();
  });

  it("asks nobody to confirm a supplier's bill, nor a payment made straight from an account", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [
          line({ disbursed: 0, advanced: 0, actual_ttc: 59625, recorded_ttc: 59625 }),
          line({ costing_line_id: "cl-2", label: "Inland Freight", disbursed: 113288, advanced: 0, actual_ttc: 113288, recorded_ttc: 0 }),
        ],
      })),
    });
    await pickFile(user);
    await screen.findByText("Inland Freight");
    expect(screen.queryByText(/not confirmed/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Confirm what was spent/ })).toBeNull();
  });

  it("re-foots the total as the actual is typed, with no round trip", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);

    const input = within((await screen.findByText("Port Charges")).closest("tr")!)
      .getByLabelText(/actual spent/i);
    await user.clear(input);
    await user.type(input, "131250");

    // The footer's Actual cell has moved without anything being saved.
    await waitFor(() => {
      const foot = screen.getByText("Total").closest("tr")!;
      expect(within(foot).getByText(/131,250|131 250/)).toBeInTheDocument();
    });
  });

  it("a refetch on focus does not clobber a dirty actual (the b6294e1 lesson)", async () => {
    // The named §9 regression. Type a new actual WITHOUT blurring (the server
    // has not been told), then let the window-focus refetch fire against a
    // route mock that still holds the ORIGINAL sheet — so the merge, not a
    // changed server value, is what is under test. The typed value must
    // survive, and the totals must keep reflecting it.
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);

    const input = within((await screen.findByText("Port Charges")).closest("tr")!)
      .getByLabelText(/actual spent/i);
    await user.clear(input);
    await user.type(input, "131250");
    // No blur — the draft is live state, keyed by line, independent of the
    // resource underneath it.

    // The established focus mechanism in this codebase (see
    // app/layout/permission-resilience.test.tsx), not an invented one.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    // The typed figure, not the 119250 the refetched sheet carries.
    expect(input).toHaveValue("131250");
    // The footer still re-foots from the draft, not from the refetch.
    const foot = screen.getByText("Total").closest("tr")!;
    expect(within(foot).getByText(/131,250|131 250/)).toBeInTheDocument();
  });

  it("offers a + on a line that owes a receipt and has none", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [line({ line_id: "rl-1", justification_required: true, proof_missing: true })],
      })),
    });
    await pickFile(user);
    const row = (await screen.findByText("Port Charges")).closest("tr")!;
    expect(within(row).getByLabelText(/attach proof/i)).toBeInTheDocument();
  });

  it("shows the count once evidence is attached, because a second document is normal", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [line({ line_id: "rl-1", justification_required: true, document_count: 2 })],
      })),
    });
    await pickFile(user);
    const row = (await screen.findByText("Port Charges")).closest("tr")!;
    expect(within(row).getByRole("button", { name: "2" })).toBeInTheDocument();
  });

  // Customs Clearance had its receipt attached and a dash in this column (E2E-106).
  it("shows the count on a line that owed no proof, and a dash only where there is none", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [
          line({ line_id: "rl-1", justification_required: false, document_count: 1 }),
          line({ line_id: "rl-2", label: "Nothing Attached", justification_required: false, document_count: 0 }),
        ],
      })),
    });
    await pickFile(user);
    const withOne = (await screen.findByText("Port Charges")).closest("tr")!;
    expect(within(withOne).getByRole("button", { name: "1" })).toBeInTheDocument();
    const without = screen.getByText("Nothing Attached").closest("tr")!;
    expect(within(without).queryByLabelText(/attach proof/i)).toBeNull();
    expect(within(without).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("points at the costing instead of offering to add a line (Q11)", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);

    expect(await screen.findByText(/the costing is the budget/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add line/i })).not.toBeInTheDocument();
  });

  it("explains itself when the file has no approved budget", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        can_reconcile: false,
        blocked_reason: "This file has no costing yet. The costing is the budget, so there is nothing to reconcile against.",
        lines: [],
      })),
    });
    await pickFile(user);
    expect(await screen.findByText(/no approved budget on this file/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing to reconcile against/i)).toBeInTheDocument();
  });

  it("names what is outstanding before Finance can be asked", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [line({ line_id: "rl-1", justification_required: true, proof_missing: true, over_budget: true, reason_required: true, reason_missing: true, actual_ttc: 131250, variance: -12000 })],
        totals: { ...sheet().totals, reasons_missing: 1, proofs_missing: 1 },
      })),
    });
    await pickFile(user);
    expect(await screen.findByText(/before it can go to finance/i)).toBeInTheDocument();
    expect(screen.getByText(/1 line needs a supporting document/i)).toBeInTheDocument();
    expect(screen.getByText(/1 line is over budget and needs a reason/i)).toBeInTheDocument();
  });

  it("asks for the day the money left and for one receipt, before Finance would refuse them", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ receipt_missing: true, totals: { ...sheet().totals, days_missing: 2 } })),
    });
    await pickFile(user);
    expect(await screen.findByText(/before it can go to finance/i)).toBeInTheDocument();
    expect(screen.getByText(/2 lines need the day their money left/i)).toBeInTheDocument();
    expect(screen.getByText("Attach at least one receipt for the cash that was spent.")).toBeInTheDocument();
  });

  it("says a missing document once: the line's own request covers the receipt", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ receipt_missing: true, totals: { ...sheet().totals, proofs_missing: 1 } })),
    });
    await pickFile(user);
    expect(await screen.findByText(/1 line needs a supporting document/i)).toBeInTheDocument();
    expect(screen.queryByText(/at least one receipt/i)).toBeNull();
  });

  it("offers to hand back no more than the file still has to account for", async () => {
    const user = userEvent.setup();
    // 30,000 left on one line paid 10,000 of another: 20,000 comes back.
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        status: "SUBMITTED",
        reconciliation_id: "r-1",
        lines: [
          line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 89250, outstanding: 30000 }),
          line({ line_id: "rl-2", costing_line_id: "cl-2", label: "Inland Freight", actual_source: "OVERRIDDEN", disbursed: 50000, actual_ttc: 60000, outstanding: -10000 }),
        ],
      })),
    });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    const box = within(screen.getByRole("dialog"));
    expect(box.getByRole("textbox", { name: "Handed back on Port Charges" })).toHaveValue("20,000");
    expect(box.queryByRole("textbox", { name: /Inland Freight/ })).toBeNull();
    // The line is asked for what the file still lacks, and where the rest of its cash went is said.
    const row = box.getByRole("row", { name: /Port Charges/ });
    expect(row).toHaveTextContent("20,000 XAF");
    expect(row).toHaveTextContent("10,000 XAF of its cash paid for other lines.");
    expect(box.getByRole("row", { name: /^Total/ })).toHaveTextContent("20,000 XAF20,000 XAF");
  });

  /** It listed 20,000 to account for beside a box holding 0, on a file with nothing left (click test, 01/01/2027). */
  it("asks for nothing when the cash left on one line paid for another", async () => {
    const user = userEvent.setup();
    const asked = vi.spyOn(apiClient, "tenant");
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        status: "SUBMITTED",
        reconciliation_id: "r-1",
        lines: [
          line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 99250, outstanding: 20000 }),
          line({ line_id: "rl-2", costing_line_id: "cl-2", label: "Inland Freight", actual_source: "OVERRIDDEN", disbursed: 50000, actual_ttc: 70000, outstanding: -20000 }),
        ],
      })),
    });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    const box = within(screen.getByRole("dialog"));
    expect(box.getByText("All the cash paid out on this file is accounted for. Nothing to hand back.")).toBeInTheDocument();
    expect(box.queryByRole("table")).toBeNull();
    expect(box.queryByText(/20,000/)).toBeNull();
    await user.click(box.getByRole("button", { name: "Settle" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(`/costing/reconciliations/${DOSSIER}/settle`, { method: "POST", body: { returned: {} } }));
    asked.mockRestore();
  });

  /** Accepted on the line, sent to Finance, and refused only by Settle (click test, 01/01/2027). */
  it("says on the line that it went under what was already settled, with the two ways out", async () => {
    const user = userEvent.setup();
    const under = [{ cash_request_id: "cr-1", cash_request_ref: "DFR-2026-0007", justified: 857000, accounted: 847000, missing: 10000, costing_line_ids: ["cl-1"] }];
    const lines = [line({ line_id: "rl-1", actual_source: "OVERRIDDEN" }), line({ line_id: "rl-2", costing_line_id: "cl-2", label: "Inland Freight" })];
    const { unmount } = renderScreen(<ReconciliationPage />, { routes: routes(sheet({ reconciliation_id: "r-1", lines, under_books: under })) });
    await pickFile(user);
    const said = "857,000 XAF of payment request DFR-2026-0007 is already justified in the books, and this sheet now accounts for 847,000 XAF of it.";
    const line1 = (await screen.findByRole("textbox", { name: /Actual spent on Port Charges/ })).closest("tr")!;
    const beneath = line1.nextElementSibling!;
    expect(beneath).toHaveTextContent(said);
    expect(beneath).toHaveTextContent("If the 10,000 XAF missing was spent on another line, add it there. If it came back in cash, put the amount back on its line and hand the cash to Finance: it goes into the books with the next cash count of the till.");
    // Once, on the line that was lowered, and among what it waits for.
    expect(screen.getAllByText(/spent on another line, add it there/)).toHaveLength(1);
    const waits = screen.getByText("Before It Can Go to Finance").closest("[role=status]") as HTMLElement;
    expect(within(waits).getByText(said)).toBeInTheDocument();
    unmount();

    // With Finance, who corrects no line: what is true, and who puts it right.
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ status: "SUBMITTED", reconciliation_id: "r-1", lines, under_books: under })) });
    await pickFile(user);
    expect(await screen.findByText(new RegExp(`^${said} Send the sheet back to Operations`))).toBeInTheDocument();
    expect(screen.queryByText(/spent on another line, add it there/)).toBeNull();
  });

  it("says who still has how much to account for, with what is typed, before the file is settled", async () => {
    const user = userEvent.setup();
    const asked = vi.spyOn(apiClient, "tenant");
    const preview = `/costing/reconciliations/${DOSSIER}/settle/preview`;
    renderScreen(<ReconciliationPage />, {
      routes: {
        ...routes(sheet({
          status: "SUBMITTED",
          reconciliation_id: "r-1",
          lines: [line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 89250, outstanding: 30000 })],
        })),
        [preview]: {
          currency: "XAF",
          held: [{ cash_request_id: "cr-1", cash_request_ref: "DFR-2026-0007", holder_user_id: "u-3", holder_name: "Jean Mballa", amount: 20000 }],
          unheld: 5000,
        },
      },
    });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    const box = within(screen.getByRole("dialog"));
    expect(await box.findByText("Jean Mballa still has 20,000 XAF to account for, on payment request DFR-2026-0007.")).toBeInTheDocument();
    expect(box.getByText(/^5,000 XAF was paid without a cash advance, so nobody is held to it\./)).toBeInTheDocument();
    expect(box.getByText(/^You can settle the file now\./)).toBeInTheDocument();

    const back = box.getByRole("textbox", { name: "Handed back on Port Charges" });
    await user.clear(back);
    await user.type(back, "10000");
    await waitFor(() => expect(asked).toHaveBeenCalledWith(preview, { method: "POST", body: { returned: { "cl-1": 10000 } } }));
    await user.click(box.getByRole("button", { name: "Settle" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(`/costing/reconciliations/${DOSSIER}/settle`, { method: "POST", body: { returned: { "cl-1": 10000 } } }));
    asked.mockRestore();
  });

  /** The server counts all that came back on the line: given the new part alone, it refused the file. */
  it("adds what is handed back now to what was handed back before, on a file settled again", async () => {
    const user = userEvent.setup();
    const asked = vi.spyOn(apiClient, "tenant");
    const at = `/costing/reconciliations/${DOSSIER}/settle`;
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        status: "SUBMITTED",
        reconciliation_id: "r-1",
        lines: [line({ line_id: "rl-1", actual_source: "OVERRIDDEN", disbursed: 30000, actual_ttc: 21500, returned_amount: 6000, outstanding: 2500 })],
      })),
    });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    const box = within(screen.getByRole("dialog"));
    expect(box.getByRole("textbox", { name: "Handed back on Port Charges" })).toHaveValue("2,500");
    expect(box.getByText("6,000 XAF handed back before.")).toBeInTheDocument();
    await waitFor(() => expect(asked).toHaveBeenCalledWith(`${at}/preview`, { method: "POST", body: { returned: { "cl-1": 8500 } } }));
    await user.click(box.getByRole("button", { name: "Settle" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(at, { method: "POST", body: { returned: { "cl-1": 8500 } } }));
    asked.mockRestore();
  });

  /** The refusal used to land on the page behind the window: the button seemed to do nothing. */
  it.each([
    ["Settle", "settle", async () => {}],
    ["Send Back", "reject", async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(within(screen.getByRole("dialog")).getByRole("textbox", { name: /Reason/ }), "The haulage is wrong");
    }],
  ])("says inside the window why %s was refused, and forgets it once closed", async (button, route, fill) => {
    const user = userEvent.setup();
    const why = "The advance of payment request DFR-2026-0007 already has more handed back.";
    renderScreen(<ReconciliationPage />, {
      routes: {
        ...routes(sheet({ status: "SUBMITTED", reconciliation_id: "r-1" })),
        [`/costing/reconciliations/${DOSSIER}/${route}`]: apiError(422, why, "REGIE_OVER_RETIRED"),
        [`/costing/reconciliations/${DOSSIER}/settle/preview`]: { currency: "XAF", held: [], unheld: 0 },
      },
    });
    await pickFile(user);
    const open = async () =>
      button === "Settle" ? user.click(await screen.findByRole("button", { name: button })) : fromMenu(user, button);
    await open();
    await fill(user);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: button }));
    expect(await within(screen.getByRole("dialog")).findByText(why)).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await open();
    expect(within(await screen.findByRole("dialog")).queryByText(why)).toBeNull();
  });

  it.each([
    ["OPEN", "Prepare"],
    ["SUBMITTED", "With Finance"],
    ["SETTLED", "Settled"],
  ])("%s: its road says it is at %s", async (status, step) => {
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ status, reconciliation_id: "r-1" })) });
    await pickFile(userEvent.setup());
    await screen.findByText("Port Charges");
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent(step);
  });

  it("stops offering the editor once the sheet is with Finance", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ status: "SUBMITTED", reconciliation_id: "r-1" })),
    });
    await pickFile(user);
    await screen.findByText("Port Charges");
    expect(screen.queryByLabelText(/actual spent/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /settle/i })).toBeInTheDocument();
  });
});


/**
 * §8.1 — UNACCOUNTED SPEND (owner decision B, 17/09/2026). Spend the approved
 * costing does not carry: the entry posted, the tray says so, and the file
 * cannot go to Finance until each one is mapped to a line or the costing is
 * amended. The tray renders ABOVE the grid, because it is not one of the
 * grid's lines — it has no budget at all.
 */
const unaccounted = (over: Record<string, unknown> = {}) => ({
  cost_entry_id: "ce-1",
  amount: 198000,
  category: "procurement",
  spent_on: "2026-09-10",
  created_at: "2026-09-10T09:00:00.000Z",
  dictionary_item_id: "di-9",
  item_code: "#D114",
  item_label_en: "Terminal Handling",
  item_label_fr: "Manutention portuaire",
  supplier_invoice_id: "si-1",
  bill_number: "SIN-2026-0007",
  supplier_name: "Example Port Services",
  document_ref: null,
  ...over,
});

const PICKER = /budget line for/i;
const PUT = "Put on This Line";

describe("unaccounted spend — the tray above the grid (guide §8.1)", () => {
  it("lists every unmapped cost by its charge and its bill, with a line picker, and says so in the TL;DR", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ unaccounted: [unaccounted()] })),
    });
    await pickFile(user);

    expect(await screen.findByText("Unaccounted Spend")).toBeInTheDocument();
    // What the cost is, in the reader's words: never an internal id.
    expect(screen.getByText("Terminal Handling")).toBeInTheDocument();
    expect(screen.getByText(/SIN-2026-0007.*Example Port Services/)).toBeInTheDocument();
    // The amount is the ledger's: francs, once, on the row.
    expect(screen.getByText(/198,000|198 000/)).toBeInTheDocument();
    // The TL;DR block carries the attention row while the count is above zero.
    expect(screen.getByText(/before it can go to finance/i)).toBeInTheDocument();
    expect(screen.getByText(/1 cost must be put on a budget line/i)).toBeInTheDocument();
    // The section sits ABOVE the grid, not inside it: document order.
    const body = document.body.textContent ?? "";
    expect(body.indexOf("Unaccounted Spend")).toBeGreaterThanOrEqual(0);
    expect(body.indexOf("Unaccounted Spend")).toBeLessThan(body.indexOf("Port Charges"));
  });

  it("a cost recorded without a charge says what recorded it", async () => {
    const user = userEvent.setup();
    const bare = { dictionary_item_id: null, item_code: null, item_label_en: null, item_label_fr: null, supplier_invoice_id: null, bill_number: null, supplier_name: null };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ unaccounted: [
        unaccounted({ ...bare, category: "driver_labour" }),
        unaccounted({ ...bare, cost_entry_id: "ce-2", category: "Parking", document_ref: "TICKET 7" }),
      ] })),
    });
    await pickFile(user);
    expect(await screen.findByText("Driver Labour")).toBeInTheDocument();
    expect(screen.getByText("Parking")).toBeInTheDocument();
    expect(screen.getByText(/TICKET 7/)).toBeInTheDocument();
    expect(screen.getByText(/2 costs must be put on a budget line/i)).toBeInTheDocument();
  });

  it("proposes the budget line of the same charge, and a person still confirms it", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [line(), line({ costing_line_id: "cl-2", line_no: 2, label: "Handling at the Port", dictionary_item_id: "di-9" })],
        unaccounted: [unaccounted()],
      })),
    });
    await pickFile(user);
    await screen.findByText("Unaccounted Spend");
    expect(screen.getByRole("combobox", { name: PICKER })).toHaveTextContent("Handling at the Port");
    expect(screen.getByRole("button", { name: PUT })).toBeEnabled();
  });

  /* A costing prices one charge per container size, so a file has several lines
     of the same name. The picker offered "Port Charges" twice. */
  it("tells two lines of one charge apart by their container, and proposes neither", async () => {
    const user = userEvent.setup();
    const handling = { label: "Terminal Handling", dictionary_item_id: "di-9" };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        lines: [
          line({ ...handling, container_type_code: "FT40HC", container_type_en: "40' High Cube", container_type_fr: "40' High Cube" }),
          line({ ...handling, costing_line_id: "cl-2", line_no: 2, container_type_code: "RF20", container_type_en: "20' Reefer", container_type_fr: "20' frigorifique" }),
        ],
        unaccounted: [unaccounted()],
      })),
    });
    await pickFile(user);
    await screen.findByText("Unaccounted Spend");
    const picker = screen.getByRole("combobox", { name: PICKER });
    expect(optionsOf(picker)).toEqual(["Pick a budget line…", "Terminal Handling · 40' High Cube", "Terminal Handling · 20' Reefer"]);
    expect(screen.getByRole("button", { name: PUT })).toBeDisabled();
  });

  it("maps an entry to a budget line, and mapping the last one clears the gate", async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, "tenant");
    renderScreen(<ReconciliationPage />, {
      routes: routes(
        sheet({ unaccounted: [unaccounted()] }),
        {
          [`/costing/reconciliations/${DOSSIER}/unaccounted/ce-1/map`]: sheet({ unaccounted: [] }),
        },
      ),
    });
    await pickFile(user);
    await screen.findByText("Unaccounted Spend");

    // Two charges that are not the same: nothing is guessed.
    expect(screen.getByRole("button", { name: PUT })).toBeDisabled();
    choose(screen.getByRole("combobox", { name: PICKER }), "cl-1");
    await user.click(screen.getByRole("button", { name: PUT }));

    await waitFor(() => {
      const call = postSpy.mock.calls.find(
        ([p, o]) =>
          String(p).endsWith(`/unaccounted/ce-1/map`) && (o as { method?: string })?.method === "POST",
      );
      expect(call).toBeTruthy();
      expect(call?.[1]).toMatchObject({ body: { costing_line_id: "cl-1" } });
    });

    // The map returns the whole sheet with the tray empty: the section and
    // its TL;DR row are gone — which is what re-enables submit.
    await waitFor(() => expect(screen.queryByText("Unaccounted Spend")).toBeNull());
    expect(screen.queryByText(/unaccounted spend/i)).toBeNull();
    postSpy.mockRestore();
  });

  it("shows nothing at all when there is nothing unaccounted — the common case", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await screen.findByText("Port Charges");
    expect(screen.queryByText("Unaccounted Spend")).toBeNull();
  });

  it("on a sheet that is not OPEN, the tray is readable but not mappable", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ status: "SETTLED", reconciliation_id: "r-1", unaccounted: [unaccounted()] })),
    });
    await pickFile(user);
    expect(await screen.findByText("Unaccounted Spend")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: PICKER })).not.toBeInTheDocument();
    expect(screen.getByText(/settled\. it reopens when the facts change/i)).toBeInTheDocument();
  });
});

/**
 * THE PICTURE (PR 3). The ConsumptionTrack is the one visual on the sheet;
 * the Full view is three lazy charts behind a button (§6.2); the statement
 * is an export, and the operator picks its shape (Q19).
 */
describe("the picture and the statement (PR 3)", () => {
  it("renders the consumption track on the sheet, with the budget as the scale", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await screen.findByText("Port Charges");
    // One track, "% gone" caption — and NOT the old three-meter group it
    // replaced (MeterGroup stays in the kit, for screens that mean several
    // separate gauges on one scale; this sheet means ONE track).
    expect(await screen.findByText(/100% gone/)).toBeInTheDocument();
  });

  it("shows the three grades with their QUESTIONS (Q17)", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await screen.findByText("Port Charges");
    expect(screen.getByText(/Did we execute to plan\?/)).toBeInTheDocument();
    expect(screen.getByText(/Is the cash accounted for\?/)).toBeInTheDocument();
    expect(screen.getByText(/Did the file make money\?/)).toBeInTheDocument();
  });

  /* It read "Margin earned", the whole quoted price, before one cost was known. */
  it("does not say what the file earned before anybody has confirmed a cost", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({
        grades: {
          execution: { key: "PENDING", label: "Awaiting inputs", percent: null },
          accountability: { key: "ACCOUNTED", label: "Fully accounted for", amount: 0 },
          margin: { key: "PENDING", label: "Awaiting inputs", percent: null },
        },
      })),
    });
    await pickFile(user);
    await screen.findByText("Port Charges");
    expect(screen.getAllByText("Awaiting inputs")).toHaveLength(2);
    expect(screen.getAllByText("Nobody has confirmed the amounts yet.")).toHaveLength(2);
    expect(screen.queryByText(/quoted.*above their real cost/)).toBeNull();
  });

  it("says what was spent above the cash given, and says it again before the sheet goes to Finance", async () => {
    const user = userEvent.setup();
    const totals = { ...sheet().totals, disbursed: 400000, actual_ttc: 401500, outstanding: -1500, spent_above_cash: 1500 };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ totals, lines: [line({ disbursed: 400000, advanced: 400000, actual_ttc: 401500, actual_source: "TALLY", outstanding: -1500, variance_reason: "One more day at the port" })] })),
    });
    await pickFile(user);
    expect(await screen.findByText("Fully accounted for")).toBeInTheDocument();
    expect(screen.getByText("1,500 XAF spent above the cash given, paid by the officer.")).toBeInTheDocument();
    expect(screen.queryByText("What was not spent was handed back.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Submit to Finance" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("401,500 XAF was spent, 1,500 XAF of it above the cash given and paid by the officer.");
  });

  it("says what no payment request covers: on the sheet, before it goes to Finance, and before it is settled", async () => {
    const user = userEvent.setup();
    const totals = { ...sheet().totals, disbursed: 1877000, actual_ttc: 2278500, outstanding: -401500, spent_above_cash: 0, spent_unpaid: 401500 };
    const lines = [line({ disbursed: 0, advanced: 0, actual_ttc: 401500, actual_source: "TALLY", outstanding: -401500, variance_reason: "Typed by hand" })];
    const SAID = "401,500 XAF does not go into the books: no payment request covers it.";
    const { unmount } = renderScreen(<ReconciliationPage />, { routes: routes(sheet({ totals, lines })) });
    await pickFile(user);
    expect(await screen.findByText(`What was not spent was handed back. ${SAID}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit to Finance" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(SAID);
    unmount();

    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ status: "SUBMITTED", totals: { ...totals, disbursed: 0 }, lines }), {
        [`/costing/reconciliations/${DOSSIER}/settle/preview`]: { currency: "XAF", held: [], unheld: 0, spent_above_cash: 1500, spent_unpaid: 401500 },
      }),
    });
    await pickFile(user);
    expect(await screen.findByText(`No cash has left for this file yet. ${SAID}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Settle" }));
    const asked = within(await screen.findByRole("dialog"));
    expect(await asked.findByText(SAID)).toBeInTheDocument();
    expect(asked.getByText("1,500 XAF spent above the cash given, paid by the officer.")).toBeInTheDocument();
  });

  it("says why a sheet is back with Operations", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ reject_reason: "The port invoice is missing." })) });
    await pickFile(user);
    expect(await screen.findByText("Sent Back by Finance")).toBeInTheDocument();
    expect(screen.getByText("The port invoice is missing.")).toBeInTheDocument();
  });

  it("opens the Full view and the charts land lazily — the timeline fetch fires only now", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await screen.findByText("Port Charges");

    const tenantSpy = vi.spyOn(apiClient, "tenant");
    expect(tenantSpy.mock.calls.some(([p]) => String(p).includes("/timeline"))).toBe(false);

    await fromMenu(user, "Full View");
    expect(await screen.findByText("Full View of the File")).toBeInTheDocument();
    expect(await screen.findByTestId("bars-chart")).toBeInTheDocument();
    expect(await screen.findByTestId("waterfall-chart")).toBeInTheDocument();
    // The timeline is fetched only because the drawer asked — never when the
    // sheet alone was read (Q15: the page must not pay for its own picture).
    await waitFor(() => {
      expect(tenantSpy.mock.calls.some(([p]) => String(p).includes("/timeline"))).toBe(true);
    });
    expect(await screen.findByTestId("trend-chart")).toBeInTheDocument();
    tenantSpy.mockRestore();
  });

  it("View opens the statement as it prints, and it is downloaded from there as a PDF or in Excel (Q19)", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await screen.findByText("Port Charges");
    const pdfSpy = vi.spyOn(apiClient, "tenantBlob").mockResolvedValue(new Blob(["%PDF"]));
    const dlSpy = vi.spyOn(apiClient, "tenantDownload");

    await user.click(screen.getByRole("button", { name: "View" }));
    const paper = within(await screen.findByRole("dialog", { name: "Reconciliation Statement" }));
    expect(String(pdfSpy.mock.calls[0]?.[0])).toContain("statement?format=pdf");
    // The PDF is the one on screen: it is not made a second time.
    await waitFor(() => expect(paper.getByRole("button", { name: "Download PDF" })).toBeEnabled());
    await user.click(paper.getByRole("button", { name: "Download PDF" }));
    expect(saved).toHaveBeenCalledWith(expect.any(Blob), "reconciliation-file-r1.pdf");
    expect(pdfSpy).toHaveBeenCalledTimes(1);

    await user.click(paper.getByRole("button", { name: "Download Excel" }));
    await waitFor(() => expect(dlSpy).toHaveBeenCalledTimes(1));
    expect(String(dlSpy.mock.calls[0]?.[0])).toContain("statement?format=xlsx");
    pdfSpy.mockRestore();
    dlSpy.mockRestore();
  });

  it("posts the statement into Smart Comm, in-house only — a vault pointer, never bytes (Q19-C)", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ reconciliation_id: "r-1" })) });
    await pickFile(user);
    await screen.findByText("Port Charges");
    const postSpy = vi.spyOn(apiClient, "tenant");

    await fromMenu(user, "Send…");
    expect(await screen.findByText("Send the Statement")).toBeInTheDocument();
    // Default: the file's channel — not an email, not a DM.
    await user.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => {
      const sendCall = postSpy.mock.calls.find(([p, o]) =>
        String(p).includes("/statement/send") && (o as { method?: string })?.method === "POST");
      expect(sendCall).toBeTruthy();
      expect(sendCall?.[1]).toMatchObject({ body: { target: "channel" } });
    });
    postSpy.mockRestore();
  });

  it("sends it to any one person: found by name, past the first fifty (30/12/2026)", async () => {
    const user = userEvent.setup();
    const people = [
      ...many(60, (n) => ({ user_id: `u-${n}`, full_name: `Colleague ${n}`, email: `c${n}@example.test` })),
      { user_id: "u-last", full_name: "Zenab Oumarou", email: "zenab@example.test" },
    ];
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ reconciliation_id: "r-1" }), { "/smartcomm/colleagues": registerOf(people) }),
    });
    await pickFile(user);
    await screen.findByText("Port Charges");
    const postSpy = vi.spyOn(apiClient, "tenant");
    await fromMenu(user, "Send…");
    const box = await screen.findByRole("dialog", { name: "Send the Statement" });
    await user.click(within(box).getByRole("radio", { name: /Direct message/ }));
    // Nobody named yet, so there is nobody to send it to.
    expect(within(box).getByRole("button", { name: /^send$/i })).toBeDisabled();
    await user.click(within(box).getByRole("button", { name: "To" }));
    await user.type(await screen.findByRole("combobox", { name: "To" }), "zenab");
    await user.click(await screen.findByRole("option", { name: "Zenab Oumarou" }, { timeout: 2000 }));
    await user.click(within(box).getByRole("button", { name: /^send$/i }));
    await waitFor(() => {
      const sendCall = postSpy.mock.calls.find(([p, o]) =>
        String(p).includes("/statement/send") && (o as { method?: string })?.method === "POST");
      expect(sendCall?.[1]).toMatchObject({ body: { target: "direct", user_id: "u-last" } });
    });
    postSpy.mockRestore();
  });
});

/* Today's "Cash to Account For" sends a person to the line that owes a
   receipt. It used to link /costing/reconciliation/<dossier>, a route that
   does not exist, so "Upload" landed on the Control Tower. */
describe("the deep link from Today", () => {
  it("opens the named file with the named line's modal open", async () => {
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet()),
      path: `/costing/reconciliation?dossier=${DOSSIER}&line=cl-1`,
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Port Charges")).toBeInTheDocument();
  });

  it("opens the file alone when the line is not on its sheet", async () => {
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet()),
      path: `/costing/reconciliation?dossier=${DOSSIER}&line=gone`,
    });
    expect(await screen.findByText("Port Charges")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/** What the owner asked for on 31/12/2026 (CST-27, 28, 29, 31, 32). */
describe("typing what was spent", () => {
  const AT = `/costing/reconciliations/${DOSSIER}`;
  const over = (o: Record<string, unknown> = {}) =>
    line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 131250, variance: -12000, over_budget: true, reason_required: true, reason_missing: true, ...o });
  const box = async () => within((await screen.findByText("Port Charges")).closest("tr")!).getByLabelText(/actual spent/i);
  const type = async (user: ReturnType<typeof userEvent.setup>, amount: string) => {
    const input = await box();
    await user.clear(input);
    await user.type(input, amount);
    await user.tab();
    return input;
  };
  it("is grey and says why, while nothing was paid for the file", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ nothing_paid: true, lines: [line({ disbursed: 0, actual_ttc: 0 })] })) });
    await pickFile(user);
    expect(await screen.findByText("Cash has not yet been disbursed for this file, so you cannot reconcile.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/actual spent/i)).toBeNull();
    for (const name of ["Submit to Finance", "Same Day for All Lines"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Payment Requests" })).toBeInTheDocument();
  });

  it("asks before it sends the sheet to Finance, with what was spent and what is still to be handed back", async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, "tenant");
    const sent = () => postSpy.mock.calls.filter(([url]) => url === `${AT}/submit`).length;
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ lines: [line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 100000, outstanding: 19250 })] }), { [`${AT}/submit`]: sheet({ status: "SUBMITTED" }) }),
    });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Submit to Finance" }));
    const asked = await screen.findByRole("dialog");
    expect(asked.textContent!.replace(/\s/g, " ")).toMatch(/100,000 XAF was spent, and 19,250 XAF is still to be handed back/);
    await user.click(within(asked).getByRole("button", { name: "Cancel" }));
    expect(sent()).toBe(0);

    await user.click(screen.getByRole("button", { name: "Submit to Finance" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit to Finance" }));
    await waitFor(() => expect(sent()).toBe(1));
    postSpy.mockRestore();
  });

  it("says that sending confirms the cash nobody confirmed, and asks nothing while something is missing", async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, "tenant");
    const sent = () => postSpy.mock.calls.filter(([url]) => url === `${AT}/submit`).length;
    const unconfirmed = { ...sheet().grades, accountability: { key: "UNCONFIRMED", label: "Not confirmed yet", amount: 119250 } };
    const first = renderScreen(<ReconciliationPage />, { routes: routes(sheet({ grades: unconfirmed })) });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Submit to Finance" }));
    expect((await screen.findByRole("dialog")).textContent!.replace(/\s/g, " ")).toMatch(/119,250 XAF of it is cash paid out that nobody confirmed line by line/);
    first.unmount();

    const blockers = [{ costing_line_id: "cl-1", label: "Port Charges", kind: "PROOF", detail: "needs a receipt" }];
    renderScreen(<ReconciliationPage />, { routes: routes(sheet({ blockers }), { [`${AT}/submit`]: apiError(422, "1 line needs a supporting document.", "SUBMISSION_BLOCKED") }) });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Submit to Finance" }));
    await waitFor(() => expect(sent()).toBe(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    postSpy.mockRestore();
  });

  it("says Saved beside a figure once the server has it", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet(), { [`${AT}/lines/cl-1`]: sheet({ lines: [line({ line_id: "rl-1", actual_source: "OVERRIDDEN", actual_ttc: 100000 })] }) }),
    });
    await pickFile(user);
    await type(user, "100000");
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a figure the server refused, and says it is not saved", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet(), { [`${AT}/lines/cl-1`]: apiError(422, "This sheet is with Finance.", "NOT_OPEN") }) });
    await pickFile(user);
    const input = await type(user, "98765");
    expect(await screen.findByText("Not saved")).toBeInTheDocument();
    expect(input).toHaveValue("98,765");
    expect(screen.getByText("This sheet is with Finance.")).toBeInTheDocument();
  });

  it("asks why at once when a line goes over its budget, and does not close without an answer", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet(), {
        [`${AT}/lines/cl-1`]: sheet({ lines: [over()] }),
        [`${AT}/reasons`]: sheet({ lines: [over({ reason_missing: false, variance_reason: "The port was closed one day" })] }),
      }),
    });
    await pickFile(user);
    await type(user, "131250");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Port Charges is 12,000 XAF over its budget of 119,250 XAF.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByText("Write the reason, or correct the amount, to go on.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "The port was closed one day");
    await user.click(within(dialog).getByRole("button", { name: "Save Reason" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // In the small letters of the Reason column.
    expect(screen.getByText("The port was closed one day")).toHaveClass("micro");
  });

  it("lets a mistyped amount be corrected in that window, and then asks for no reason", async () => {
    const user = userEvent.setup();
    const answers = [
      sheet({ lines: [over({ actual_ttc: 1192500 })] }),
      sheet({ lines: [line({ line_id: "rl-1", actual_source: "OVERRIDDEN" })] }),
    ];
    renderScreen(<ReconciliationPage />, { routes: routes(sheet(), { [`${AT}/lines/cl-1`]: () => answers.shift() }) });
    await pickFile(user);
    const asked = vi.spyOn(apiClient, "tenant");
    await type(user, "1192500");
    const dialog = await screen.findByRole("dialog");
    const amount = within(dialog).getByRole("textbox", { name: /Actual/ });
    await user.clear(amount);
    await user.type(amount, "119250");
    expect(within(dialog).queryByRole("textbox", { name: /Reason/ })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = asked.mock.calls.filter(([at, o]) => String(at).startsWith(AT) && (o as { method?: string })?.method).map(([, o]) => (o as { body?: unknown }).body);
    expect(sent).toEqual([{ actual_ttc: 1192500 }, { actual_ttc: 119250 }]);
    asked.mockRestore();
  });

  it("gives every line the same day, asked once", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ lines: [line({ spent_on: "2027-01-05" })] }), { [`${AT}/day`]: sheet({ lines: [line({ spent_on: "2027-01-05" })] }) }),
    });
    await pickFile(user);
    expect(await screen.findByText(/paid 05 Jan 2027/)).toBeInTheDocument();
    const asked = vi.spyOn(apiClient, "tenant");
    await user.click(screen.getByRole("button", { name: "Same Day for All Lines" }));
    await user.click(await screen.findByRole("button", { name: "Use This Day" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(`${AT}/day`, { method: "POST", body: { spent_on: "2027-01-05" } }));
    asked.mockRestore();
  });

  it("does not lose a receipt chosen and not attached yet when the window closes", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Port Charges" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Upload and Attach" })).toBeNull();
    await user.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["%PDF-1.4"], "receipt.pdf", { type: "application/pdf" }));
    expect(await within(dialog).findByRole("button", { name: "Upload and Attach" })).toBeInTheDocument();
    await user.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(await screen.findByText("The document you chose is not attached to this line yet. Closing leaves it out.")).toBeInTheDocument();
  });

  /** INV-61: the supplier's invoice is the proof of what was paid, and its VAT is deducted. */
  it("says whose invoice it is and its VAT, filled in when it was begun in Payables", async () => {
    const user = userEvent.setup();
    const LINE = `${AT}/lines/cl-1/documents`;
    const invoice = { costing_line_id: "cl-1", supplier: { id: "sup-1", name: "Example Haulage" }, supplier_ref: "F-12", invoice_date: "2027-01-04", amount: "119250", vat: "19250" };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ lines: [line({ is_disbursement: false })] }), {
        [LINE]: sheet({ lines: [line({ is_disbursement: false, documents: [{ recon_document_id: "r-9", doc_id: "doc-9", costing_line_id: "cl-1", supplier_id: "sup-1", supplier_name: "Example Haulage", supplier_ref: "F-12", amount: 119250, vat_amount: 19250 }] })] }),
      }),
      path: { pathname: "/costing/reconciliation", search: `?dossier=${DOSSIER}&line=cl-1`, state: { invoice } } as never,
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/The invoice you were entering is filled in below/)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: /^Supplier's Invoice Number/ })).toHaveValue("F-12");
    await user.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" }));
    const asked = vi.spyOn(apiClient, "tenant");
    const sent = vi.spyOn(apiClient, "uploadFile").mockResolvedValue({ doc_id: "doc-9" });
    await user.click(await within(dialog).findByRole("button", { name: "Upload and Attach" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(LINE, {
      method: "POST",
      body: expect.objectContaining({ doc_id: "doc-9", amount: 119250, invoice: { supplier_id: "sup-1", supplier_ref: "F-12", invoice_date: "2027-01-04", vat_amount: 19250 } }),
    }));
    expect(await within(dialog).findByText("Example Haulage · F-12")).toBeInTheDocument();
    // It is attached: nothing is waiting any more, and the next paper starts empty.
    await waitFor(() => expect(within(dialog).queryByText(/The invoice you were entering is filled in below/)).toBeNull());
    expect(within(dialog).queryByRole("combobox", { name: /^What This Is/ })).toBeNull();
    await user.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["%PDF-1.4"], "second.pdf", { type: "application/pdf" }));
    expect(await within(dialog).findByRole("textbox", { name: /^Amount on the Document/ })).toHaveValue("");
    asked.mockRestore();
    sent.mockRestore();
  });

  it("calls a proof what the statement calls it, and never by a name of the machine", async () => {
    const proof = { recon_document_id: "r-9", doc_id: "doc-9", costing_line_id: "cl-1", original_name: "doc_5b8b39e928c15612.png", name: { en: "Receipt", fr: "Reçu" } };
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet({ lines: [line({ documents: [proof] })] })),
      path: `/costing/reconciliation?dossier=${DOSSIER}&line=cl-1`,
    });
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Receipt")).toBeInTheDocument();
    expect(within(dialog).queryByText(/doc_5b8b/)).toBeNull();
  });

  it("waits to be told what a paper is before it attaches it", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, { routes: routes(sheet()) });
    await pickFile(user);
    await user.click(await screen.findByRole("button", { name: "Port Charges" }));
    const dialog = screen.getByRole("dialog");
    await user.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["%PDF-1.4"], "receipt.pdf", { type: "application/pdf" }));
    const attach = await within(dialog).findByRole("button", { name: "Upload and Attach" });
    expect(attach).toBeDisabled();
    choose(within(dialog).getByRole("combobox", { name: /^What This Is/ }), "Supplier's Invoice");
    expect(attach).toBeDisabled();
    // Paid for the client: the VAT is theirs, so it is not asked.
    expect(within(dialog).queryByRole("textbox", { name: /^VAT on This Line/ })).toBeNull();
    choose(within(dialog).getByRole("combobox", { name: /^What This Is/ }), "Receipt or Other Paper");
    expect(attach).toBeEnabled();
  });

  it("sets the company's own amount from the three dots, and keeps its other rules", async () => {
    const user = userEvent.setup();
    renderScreen(<ReconciliationPage />, {
      routes: routes(sheet(), { "/settings/finance/reconciliation": { value: { overspend_allowance_amount: 1000, other: "kept" } } }),
    });
    await pickFile(user);
    await screen.findByText("Port Charges");
    const asked = vi.spyOn(apiClient, "tenant");
    await fromMenu(user, "Overspend Allowance…");
    const amount = await screen.findByLabelText(/Amount in Francs/);
    await user.clear(amount);
    await user.type(amount, "2500");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith("/settings/finance/reconciliation", {
      method: "PUT", body: { value: { overspend_allowance_amount: 2500, other: "kept" } },
    }));
    asked.mockRestore();
  });
});
