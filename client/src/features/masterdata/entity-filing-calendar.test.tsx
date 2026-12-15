/**
 * Corporate entities · Filing Calendar (audit E-06, decision D8).
 *
 * The API has always offered Generate, Done, Waive and Assign on an entity's
 * tax obligations under MOD-01 edit. The calendar was a read-only table, so a
 * filing that had been made stayed PENDING until it turned LATE.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { FilingCalendar } from "./entity-filing-calendar";
import type * as api from "@/lib/masterdata-api";

const OBLIGATIONS: api.TaxObligation[] = [
  {
    tax_calendar_id: "o1",
    obligation: "VAT_RETURN",
    due_on: "2026-12-15",
    status: "PENDING",
    period_code: "2026-11",
    country_code: "CM",
  },
  {
    tax_calendar_id: "o2",
    obligation: "VAT_RETURN",
    due_on: "2026-11-15",
    status: "DONE",
    period_code: "2026-10",
    country_code: "CM",
    responsible_name: "Awa Tchoua",
  },
];

type Call = { path: string; body?: unknown };

function mount(canEdit: boolean, answer: (c: Call) => unknown = () => ({})) {
  const calls: Call[] = [];
  const readThrough = apiClient.tenant;
  vi.spyOn(apiClient, "tenant").mockImplementation((async (
    path: string,
    init?: { method?: string; body?: unknown },
  ) => {
    if (init?.method === "POST") {
      const c = { path, body: init.body };
      calls.push(c);
      return answer(c);
    }
    return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
  }) as typeof apiClient.tenant);
  const onChanged = vi.fn();
  renderScreen(
    <FilingCalendar
      entityId="e1"
      obligations={OBLIGATIONS}
      canEdit={canEdit}
      onChanged={onChanged}
    />,
    { routes: { "/users": [{ user_id: "u1", full_name: "Ebo Manga" }] } },
  );
  return { calls, onChanged };
}

const rowOf = (period: string) =>
  screen.getByText(period).closest("tr") as HTMLElement;

afterEach(() => vi.restoreAllMocks());

describe("Filing Calendar · D8", () => {
  it("reads periods and obligations as words, and offers nothing without edit", () => {
    mount(false);
    expect(screen.getByText("Nov 2026")).toBeInTheDocument();
    expect(screen.getAllByText(/VAT Return/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Generate Now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark Done" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign" })).toBeNull();
  });

  it("Generate Now runs the generator and says what it added", async () => {
    const user = userEvent.setup();
    const { calls, onChanged } = mount(true, () => ({ created: 2 }));
    await user.click(screen.getByRole("button", { name: "Generate Now" }));
    await waitFor(() =>
      expect(calls).toEqual([{ path: "/entities/e1/tax-obligations/generate", body: {} }]),
    );
    expect(await screen.findByText("2 filings added.")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("Mark Done on a pending filing, Reopen on a done one", async () => {
    const user = userEvent.setup();
    const { calls } = mount(true);
    expect(within(rowOf("Oct 2026")).queryByRole("button", { name: "Mark Done" })).toBeNull();
    expect(within(rowOf("Oct 2026")).getByRole("button", { name: "Reopen" })).toBeInTheDocument();
    await user.click(within(rowOf("Nov 2026")).getByRole("button", { name: "Mark Done" }));
    await waitFor(() =>
      expect(calls).toEqual([
        { path: "/entities/e1/tax-obligations/o1/status", body: { status: "DONE" } },
      ]),
    );
  });

  it("Waive asks for the reason and sends it", async () => {
    const user = userEvent.setup();
    const { calls } = mount(true);
    await user.click(within(rowOf("Nov 2026")).getByRole("button", { name: "Waive" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Dormant in November");
    await user.click(within(dialog).getByRole("button", { name: "Waive Filing" }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          path: "/entities/e1/tax-obligations/o1/status",
          body: { status: "WAIVED", reason: "Dormant in November" },
        },
      ]),
    );
    expect(await screen.findByText("Filing waived.")).toBeInTheDocument();
  });

  it("Assign names the person who files it", async () => {
    const user = userEvent.setup();
    const { calls } = mount(true);
    await user.click(within(rowOf("Nov 2026")).getByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog", { name: /assign filing/i });
    const select = within(dialog).getByRole("combobox");
    await waitFor(() =>
      expect(within(select).getByRole("option", { name: "Ebo Manga" })).toBeTruthy(),
    );
    await user.selectOptions(select, "u1");
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(calls).toEqual([
        { path: "/entities/e1/tax-obligations/o1/assign", body: { responsible_user_id: "u1" } },
      ]),
    );
  });
});

describe("obligation names keep their acronyms", () => {
  it("reads VAT Return, not Vat return; DSF stays DSF", async () => {
    const { obligationLabel } = await import("./entity-labels");
    expect(obligationLabel("VAT_RETURN")).toBe("VAT Return");
    expect(obligationLabel("IS_INSTALMENT")).toBe("Corporate Tax Instalment");
    expect(obligationLabel("DSF")).toBe("DSF");
  });
});
