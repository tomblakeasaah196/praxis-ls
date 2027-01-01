/**
 * An open form is never reset by a refresh (APP-01, launch review rule 1).
 *
 * Every list is read again when the window regains focus, and after any action
 * on the page. The page behind a form then hands it NEW objects for the same
 * record. Each form below is opened, typed in, refreshed that way, and must
 * still hold what was typed. A form that reopens must start clean, which is the
 * other half: a guard that never seeds again passes the first half alone.
 *
 * Request Costing has its own file (request-costing-dialog.test.tsx).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method || "GET", body: (o.body || {}) as Record<string, unknown> });
    const hit = routes.current[path.split("?")[0]];
    return structuredClone(hit ?? []);
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (p: string) => ({ data: await tenant(p), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock({ is_ceo: true }));

import { AskModal } from "@/features/portal/client-ask";
import { AssetActions } from "@/features/finance/asset-actions";
import { AssetCreateForm } from "@/features/finance/asset-forms";
import { EnquiryActions } from "@/features/sales/enquiry-actions";
import { EnquiryCreateForm } from "@/features/sales/enquiry-forms";
import { StoryForm } from "@/features/sales/success-stories";
import { NextStepDialog } from "@/features/sales/lead-dialogs";
import { LeadForm } from "@/features/sales/lead-forms";
import { QuoteRequestForm } from "@/features/sales/quote-request-forms";
import { ExtraChargeRates } from "@/features/commercial/extra-charge-rates";
import { rates } from "@/test/extra-charges";
import { KpiPicker } from "@/features/dashboard/components/kpi-picker";
import type { KpiCatalog } from "@/features/dashboard/kpi-model";
import type { AssetDetail } from "@/lib/finance-api";
import type { EnquiryRecord } from "@/lib/enquiry-api";
import type { LeadRecord } from "@/lib/lead-api";
import { setLang } from "@/lib/i18n";

const nothing = () => {};

/** The page behind a form: each refresh draws it again with new objects, and reads every list again. */
let refresh: () => Promise<void> = async () => {};
let setOpen: (open: boolean) => void = nothing;
function open(draw: (open: boolean) => React.ReactElement) {
  function Page() {
    const client = useQueryClient();
    const [, again] = React.useReducer((n: number) => n + 1, 0);
    const [isOpen, set] = React.useState(true);
    setOpen = (next) => act(() => set(next));
    refresh = async () => {
      await act(async () => {
        await client.invalidateQueries();
        again();
      });
      await act(async () => again());
    };
    return draw(isOpen);
  }
  return renderScreen(<Page />);
}
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  calls.length = 0;
  routes.current = {};
});

describe("what was typed stays after a refresh, and a reopened form starts clean", () => {
  it("Ask the client", async () => {
    routes.current["/portal/clients/c1/ask-options"] = {
      contacts: [], email: { from: { mailboxes: [], company: "hello@forwarder.test", selected: null }, conversation: null, subject: "We are waiting for something from you" },
    };
    open((o) => <AskModal open={o} clientId="c1" dossiers={[{ dossier_id: "d1", ref: "F-1" }]} onClose={nothing} onSaved={nothing} />);
    type(await screen.findByLabelText(/^Title/), "Packing list");
    type(screen.getByLabelText(/^Note to the Client/), "The signed one");
    type(screen.getByLabelText("Shipment"), "");
    await refresh();
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Packing list");
    expect(screen.getByLabelText(/^Note to the Client/)).toHaveValue("The signed one");
    expect(screen.getByLabelText("Shipment")).toHaveValue("");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByLabelText(/^Title/)).toHaveValue("");
    expect(screen.getByLabelText("Shipment")).toHaveValue("d1");
  });

  it("a new asset", async () => {
    const name = { selector: "input", exact: false } as const;
    open((o) => (o ? <AssetCreateForm onClose={nothing} onSaved={nothing} /> : <></>));
    const box = async () => (await screen.findAllByLabelText(/^Asset/, name))[0];
    type(await box(), "Forklift");
    await refresh();
    expect(await box()).toHaveValue("Forklift");
    setOpen(false);
    setOpen(true);
    expect(await box()).toHaveValue("");
  });

  // Read again by its page after every step: a new object each time.
  const asset = (): AssetDetail => ({
    asset_id: "a1", label: "Forklift", acquisition_cost: 500000, net_book_value: 400000, status: "ACTIVE",
    schedule: ["2026-11", "2026-12", "2027-01", "2027-02"].map((period_code, i) => ({ depreciation_id: period_code, period_code, amount: 10000, posted: i === 0 })),
  });

  it("the month to depreciate", async () => {
    open(() => <AssetActions asset={asset()} onChanged={nothing} />);
    fireEvent.click(await screen.findByRole("button", { name: "Post Depreciation" }));
    const month = await screen.findByRole("combobox", { name: /^Month/ });
    expect(month).toHaveTextContent("December 2026");
    await userEvent.click(month);
    await userEvent.click(await screen.findByRole("option", { name: "February 2027" }));
    await refresh();
    expect(screen.getByRole("combobox", { name: /^Month/ })).toHaveTextContent("February 2027");
  });

  it("the proceeds of a disposal", async () => {
    open(() => <AssetActions asset={asset()} onChanged={nothing} />);
    const ask = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Asset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Dispose" }));
      return screen.findByLabelText(/^Sold For/);
    };
    type(await ask(), "250000");
    await refresh();
    expect(screen.getByLabelText(/^Sold For/)).toHaveValue("250000");
    expect(screen.getByText(/Loss: 150,000/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await ask()).toHaveValue("");
  });

  // The page reads the enquiry again behind both windows: a new object each time.
  it.each([
    ["an enquiry's reply", "Reply by Email", /^Message/, "Good morning"],
    ["an enquiry's notes", "Type and Notes", /^Internal Notes/, "Ask Ama first"],
  ])("%s", async (_what, button, field, words) => {
    open(() => <EnquiryActions enquiry={{ contact_enquiry_id: "e1", status: "READ", email: "a@example.test", subject: "Rates", internal_notes: "", enquiry_type: "MEDIA" } as unknown as EnquiryRecord} known={null} onChanged={nothing} />);
    fireEvent.click(await screen.findByRole("button", { name: button }));
    type(await screen.findByLabelText(field), words);
    await refresh();
    expect(screen.getByLabelText(field)).toHaveValue(words);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(await screen.findByLabelText(field)).toHaveValue("");
  });

  it("a new enquiry", async () => {
    open((o) => <EnquiryCreateForm open={o} initial={{ name: "Ben" }} onClose={nothing} onSaved={nothing} />);
    expect(await screen.findByLabelText("Name")).toHaveValue("Ben");
    type(screen.getByLabelText("Subject"), "Two containers");
    await refresh();
    expect(screen.getByLabelText("Subject")).toHaveValue("Two containers");
  });

  it("a success story", async () => {
    routes.current["/success-stories/eligible-dossiers"] = { rows: [], total: 0, limit: 25, offset: 0 };
    open((o) => <StoryForm open={o} editing={{ success_story_id: "s1", title: "Cement" }} onClose={nothing} onSaved={nothing} />);
    type(await screen.findByLabelText(/^Title/), "Cement to Bangui");
    type(screen.getByLabelText(/^Executive summary/i), "Twelve days");
    await refresh();
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Cement to Bangui");
    expect(screen.getByLabelText(/^Executive summary/i)).toHaveValue("Twelve days");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByLabelText(/^Title/)).toHaveValue("Cement");
  });

  it("a lead", async () => {
    open((o) => <LeadForm open={o} editing={{ lead_id: "l1", contact_name: "Ama" }} onClose={nothing} onSaved={nothing} />);
    type(await screen.findByLabelText("Contact Name"), "Ama Mensah");
    await refresh();
    expect(screen.getByLabelText("Contact Name")).toHaveValue("Ama Mensah");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByLabelText("Contact Name")).toHaveValue("Ama");
  });

  // Its step comes from the company's page, which is read again: a new object each time.
  it("a company's next step, being changed", async () => {
    const lead = { lead_id: "l1" } as unknown as LeadRecord;
    open((o) => (
      <NextStepDialog open={o} lead={lead} step={{ task_id: "t1", action: "Send the quotation", due_at: "2026-12-28T16:00:00Z" }} onClose={nothing} onSaved={nothing} />
    ));
    type(await screen.findByRole("textbox", { name: /^Next Step/ }), "Ask for the packing list");
    await refresh();
    expect(screen.getByRole("textbox", { name: /^Next Step/ })).toHaveValue("Ask for the packing list");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByRole("textbox", { name: /^Next Step/ })).toHaveValue("Send the quotation");
  });

  it("proposes the next step in the reader's language", async () => {
    const lead = { lead_id: "l1" } as unknown as LeadRecord;
    act(() => setLang("fr"));
    try {
      open((o) => <NextStepDialog open={o} lead={lead} step={null} onClose={nothing} onSaved={nothing} />);
      expect(await screen.findByDisplayValue("Rappeler")).toBeInTheDocument();
    } finally {
      act(() => setLang("en"));
    }
  });

  it("a quote request", async () => {
    open((o) => <QuoteRequestForm open={o} editing={{ quote_request_id: "q1", title: "Cement" }} onClose={nothing} onSaved={nothing} />);
    type(await screen.findByLabelText("Title"), "Cement, 2 x 40HC");
    await refresh();
    expect(screen.getByLabelText("Title")).toHaveValue("Cement, 2 x 40HC");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByLabelText("Title")).toHaveValue("Cement");
  });

  it("a shipping line's rates", async () => {
    // Drawn by the tab, which is handed new objects at each refresh.
    open((o) => (o ? <ExtraChargeRates rates={structuredClone(rates)} error={null} onSaved={nothing} /> : <p>Closed</p>));
    const maersk = () => screen.getAllByText("Maersk").map((e) => e.closest("tr")).find(Boolean) as HTMLElement;
    const price = () => screen.getByLabelText("40' Dry, Detention");
    fireEvent.click(maersk());
    type(price(), "16000");
    await refresh();
    expect(price()).toHaveValue("16000");
    setOpen(false);
    setOpen(true);
    fireEvent.click(maersk());
    expect(price()).toHaveValue("15000");
  });
});

describe("a window that shows what the server holds follows it until something is changed", () => {
  it("the tiles of the dashboard", async () => {
    const tile = (id: string, labelKey: string) =>
      ({ id, domain: "money", unit: "money", module: "MOD-51", status: "live", tone: "orange", icon: "revenue", labelKey, hintKey: "", badgeKey: "", drillTo: null });
    const catalog = () =>
      ({
        maxTiles: 4,
        tiles: [tile("revenue", "dash.revenue"), tile("files_active", "dash.filesActive")],
        currentIds: ["revenue"], roleDefaultIds: ["revenue"], lockedIds: [], withheldCount: 0,
      }) as unknown as KpiCatalog;
    open((o) => <KpiPicker open={o} onClose={nothing} catalog={catalog()} bandSlotIds={["revenue"]} loading={false} error={null} />);
    const chosen = () => screen.queryAllByRole("button", { pressed: true }).length;
    expect(chosen()).toBe(1);
    fireEvent.click(screen.getByRole("button", { pressed: false }));
    expect(chosen()).toBe(2);
    await refresh();
    expect(chosen()).toBe(2);
    setOpen(false);
    setOpen(true);
    expect(chosen()).toBe(1);
  });
});
