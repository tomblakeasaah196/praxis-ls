/**
 * The quotation worksheet and New Quotation (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md
 * §3.4; owner, 17/12/2026).
 *
 * What is pinned here, because none of it fails anywhere else when it breaks:
 *
 *   WORKSHEET      cost, price and margin on each line, the totals moving as a
 *                  price is typed; One Price is kept on the family and shared
 *                  over its services; the save carries each line's cost, how
 *                  each family prints and the prices typed for them.
 *   APPROVAL       a draft is sent for approval before it can be sent; while
 *                  it waits it is locked and offers Withdraw; a refusal shows
 *                  the approver's reason.
 *   ACTIONS        Send posts To, Cc, Subject and Message; Revise, Revoke and
 *                  Record Acceptance each ask first, and Record Acceptance
 *                  says it opens the operations file and asks for the proof
 *                  that goes with the way the client accepted.
 *   NEW QUOTATION  a prospect gets one too: the draft is made from the company
 *                  row and the editor opens on it.
 *   OLD LINKS      `?focus=<id>` and a proposal's own link open the editor.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { Route, Routes, useLocation } from "react-router-dom";
import { entityRoute } from "@shared";
import i18n from "@/lib/i18n";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: unknown };
const calls: Call[] = [];
/** Set, every write is refused with it. */
const refuse: { current: Error | null } = { current: null };
const routes: { current: Record<string, unknown> } = { current: {} };

function answer(path: string, method: string): unknown {
  const bare = path.split("?")[0];
  let best: string | null = null;
  for (const k of Object.keys(routes.current)) {
    const [m, p] = k.includes(" ") ? k.split(" ") : ["GET", k];
    if (m !== method && !(m === "GET" && method === "GET")) continue;
    if ((bare === p || bare.startsWith(p)) && (best === null || k.length > best.length)) best = k;
  }
  return best === null ? [] : routes.current[best];
}

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const method = o.method || "GET";
    calls.push({ path, method, body: o.body });
    if (refuse.current && method !== "GET") throw refuse.current;
    return answer(path, method);
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    uploadFile: async (path: string, file: File, o: { fields?: Record<string, unknown> } = {}) => {
      calls.push({ path, method: "UPLOAD", body: { name: file.name, ...o.fields } });
      return { doc_id: "44444444-4444-4444-8444-444444444444" };
    },
    // A page made by the server: its bytes do not matter here, what it was asked for does.
    tenantBlob: async (path: string) => {
      calls.push({ path, method: "GET", body: undefined });
      return pdfOf(1);
    },
    tenantBlobPost: async (path: string, body: unknown) => {
      calls.push({ path, method: "POST", body });
      const out = routes.current[`PAGES ${path}`];
      if (out instanceof Error) throw out;
      return pdfOf(1);
    },
    tenantPaged: async (p: string) => ({ data: await tenant(p), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The company's look: the subject of the send window is in its style (LAN-04).
const look = vi.hoisted(() => ({ emailSubjectStyle: null as string | null }));
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: look }) }));
vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock(1));

import { QuotationEditorPage } from "./quotation-editor";
import { QuotationsPage } from "./quotations";
import { ProposalLinkPage } from "@/features/sales/old-links";
import { amount } from "@/lib/format";
import * as record360 from "@/lib/record-360";
import { axe } from "jest-axe";
import { ApiError } from "@/lib/api-client";
import { findSheet, pdfOf } from "@/test/pdf-pages";
import { ShellContext, useShell } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS, type WorksheetView, type ShellPrefs } from "@/lib/preferences";
import { LeadRecordView } from "@/features/sales/lead-360";

const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const NEXT = "1f0e0d0c-0b0a-4908-8706-050403020101";
const SALES = "2f0e0d0c-0b0a-4908-8706-050403020102";

function quotation(over: Record<string, unknown> = {}) {
  return {
    quotation_id: ID,
    doc_number: "QT-2026-001",
    title: null,
    status: "DRAFT",
    version: 1,
    client_id: null,
    client_name: null,
    lead_name: "Cimencam",
    lead: { lead_id: "l1", company_name: "Cimencam", client_id: null },
    entity_id: "2f0e0d0c-0b0a-4908-8706-050403020102",
    currency: "XAF",
    quote_model: "HT_ON_TOP",
    language: "EN",
    languages: ["EN"],
    default_output: "EXTRACT",
    template_id: null,
    notes: null,
    terms: "Payment on receipt.",
    payment_terms_days: 30,
    family_billing: {},
    approval_state: null,
    approval_note: null,
    total_ht: 1_000_000,
    total_ttc: 1_192_500,
    margin_percent: null,
    own_cost_total: null,
    own_costs: null,
    valid_until: "2026-12-31",
    lines: [
      { quotation_line_id: "ql1", dictionary_item_id: null, label: "Road haulage", qty: 1, unit_cost: 800_000, unit_price: 1_000_000, is_disbursement: false, tax_code_id: "tc-std", client_heading: "Transport" },
      { quotation_line_id: "ql2", dictionary_item_id: null, label: "Handling", qty: 2, unit_cost: 50_000, unit_price: 50_000, is_disbursement: false, tax_code_id: "tc-std", client_heading: "Transport" },
      { quotation_line_id: "ql3", dictionary_item_id: null, label: "Port dues", qty: 1, unit_cost: 200_000, unit_price: 200_000, is_disbursement: true, tax_code_id: null, client_heading: "Transport" },
    ],
    sections: [],
    quote_request: { quote_request_id: "r1", public_ref: "SQ-2026-0042", stage: "QUOTED", title: null, lead_id: "l1" },
    costing: null,
    loss_reason: null,
    views: [],
    open_revision_id: null,
    share_active: false,
    updated_at: "2026-11-18T08:00:00Z",
    ...over,
  };
}

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

/** The shell as the app gives it: a person's view of the worksheet, kept as they change it, and what their role may do. */
const kept: Partial<ShellPrefs>[] = [];
type Rights = Record<string, string[]>;
function Shell({ view, rights, children }: { view: WorksheetView | null; rights?: Rights; children: React.ReactNode }) {
  const outside = useShell();
  const [prefs, setLocal] = React.useState<ShellPrefs>({ ...EMPTY_SHELL_PREFS, quotationView: view });
  const setPrefs = (patch: Partial<ShellPrefs>) => {
    kept.push(patch);
    setLocal((p) => ({ ...p, ...patch }));
  };
  const role = rights ? { access: { ...outside.access, actions: rights }, resolved: true } : {};
  return <ShellContext.Provider value={{ ...outside, ...role, prefs, setPrefs }}>{children}</ShellContext.Provider>;
}

function editorAt(q: Record<string, unknown>, more: Record<string, unknown> = {}, view: WorksheetView | null = null, rights?: Rights) {
  routes.current = {
    ...more,
    [`/quotations/${ID}/preview`]: { html: "<p>Preview</p>", language: "EN" },
    [`/quotations/${ID}`]: q,
    "/leads/l1": { lead_id: "l1", email: "buyer@cimencam.cm" },
    [`/quotations/${ID}/send-defaults`]: {
      contacts: [{ name: "Buyer", email: "buyer@cimencam.cm" }],
      from: { mailboxes: [{ id: SALES, address: "sales@company.example" }], company: "support@company.example", selected: SALES },
      conversation: { suggested: null },
      message: { EN: "Dear Sir or Madam,\n\nPlease find our quotation.", FR: "Madame, Monsieur,\n\nVeuillez trouver notre devis." },
    },
  };
  return renderScreen(
    <Shell view={view} rights={rights}>
      <Routes>
        <Route path="/sales/quotations/:quotationId" element={<QuotationEditorPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </Shell>,
    { path: `/sales/quotations/${ID}` },
  );
}

/** Open what a line keeps behind its Details button. */
const detailsOf = (line: string) => fireEvent.click(screen.getByRole("button", { name: `Details of ${line}` }));
const VAT_CODES = {
  "/tax-jurisdictions": [{ jurisdiction_id: "j-cm", code: "CM", name: "Cameroon" }],
  "/tax-jurisdictions/j-cm/codes": [
    { tax_code_id: "tc-std", code: "TVA_STD", rate_percent: "19.2500", kind: "VAT" },
    { tax_code_id: "tc-exp", code: "TVA_EXPORT", rate_percent: "0.0000", kind: "VAT" },
  ],
};
const CURRENCIES = {
  "/currencies": [
    { code: "XAF", name: "CFA Franc BEAC", is_active: true },
    { code: "EUR", name: "Euro", is_active: true },
    { code: "USD", name: "US Dollar", is_active: true },
  ],
};
const priceBox = (family: string) => screen.getByLabelText(`Price of ${family}`) as HTMLInputElement;
function typePrice(family: string, value: string) {
  fireEvent.change(priceBox(family), { target: { value } });
  fireEvent.blur(priceBox(family));
}
/** Save the worksheet, and what it sent. */
async function saved() {
  routes.current[`PATCH /quotations/${ID}`] = quotation();
  fireEvent.click(screen.getByRole("button", { name: "Save Worksheet" }));
  await waitFor(() => expect(writes(`/quotations/${ID}`)).toHaveLength(1));
  return writes(`/quotations/${ID}`)[0] as { body: { lines: { unit_cost: number | null; unit_price: number }[]; family_billing: Record<string, string>; family_prices: Record<string, number> } };
}
const writes = (suffix: string) => calls.filter((c) => c.method !== "GET" && c.path.split("?")[0].endsWith(suffix));

beforeEach(() => {
  calls.length = 0;
  refuse.current = null;
  kept.length = 0;
  routes.current = {};
});

/* ═══════════════════════════════ the worksheet ══════════════════════════ */

const marginCell = () => screen.getByRole("row", { name: /Transport Total/ });

describe("where a quotation is on its road", () => {
  const step = () => document.querySelector('[aria-current="step"]')?.textContent ?? null;
  it.each([
    ["a draft", { status: "DRAFT" }, "Prepare"],
    ["sent for approval", { status: "DRAFT", approval_state: "PENDING" }, "Approve"],
    ["refused by the approver", { status: "DRAFT", approval_state: "REJECTED" }, "Prepare"],
    ["approved", { status: "DRAFT", approval_state: "APPROVED" }, "Send"],
    ["with the client", { status: "SENT" }, "Client's Answer"],
    ["accepted", { status: "ACCEPTED" }, "Accepted"],
    ["invoiced", { status: "CONVERTED" }, "Accepted"],
    // Its road ended: the page says how.
    ["declined", { status: "REJECTED" }, null],
    ["expired", { status: "EXPIRED" }, null],
    ["replaced by a newer version", { status: "SENT", superseded_at: "2026-11-20T08:00:00Z" }, null],
  ])("%s", async (_what, over, at) => {
    editorAt(quotation(over));
    await screen.findByRole("tab", { name: "Worksheet" });
    expect(step()).toBe(at);
  });
});

describe("the worksheet: cost, price and margin as you type", () => {
  it("shows each line's margin and the family's, and the margin moves the moment a price is typed", async () => {
    editorAt(quotation(), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    // 1,300,000 billed against 1,100,000 of cost: 200,000, 15.4 %.
    expect(within(marginCell()).getByText(/15[.,]4%/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Unit price of Road haulage"), { target: { value: "1100000" } });
    // 1,400,000 against 1,100,000: 300,000, 21.4 %; nothing saved yet.
    expect(within(marginCell()).getByText(/21[.,]4%/)).toBeInTheDocument();
    expect(writes(`/quotations/${ID}`)).toHaveLength(0);
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
  });

  it("One Price is kept on the family and shared over its services: the lines show none of their own, and the save carries it", async () => {
    editorAt(quotation(), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    choose(screen.getByLabelText("How Transport prints"), "PRICE");
    typePrice("Transport", "1650000");
    // 1,650,000 against 1,100,000 of cost: 550,000, 33.3 %, on the family's row alone.
    await waitFor(() => expect(within(marginCell()).getByText(/33[.,]3%/)).toBeInTheDocument());
    for (const name of ["Road haulage", "Handling", "Port dues"]) expect(screen.queryByLabelText(`Unit price of ${name}`)).toBeNull();
    // Paid for the client: its price is still read, and an ⓘ says why it is not typed.
    expect(screen.getByRole("button", { name: "About the price of Port dues" })).toBeInTheDocument();
    const { body } = await saved();
    // 1,450,000 over the services by cost (800k : 100k), a franc having no cents (E2E-83).
    expect(body.lines.map((l) => l.unit_price)).toEqual([1_288_889, 80_555.5, 200_000]);
    expect(body.lines.map((l) => l.unit_cost)).toEqual([800_000, 50_000, 200_000]);
    expect(Object.values(body.family_billing)).toEqual(["PRICE"]);
    expect(Object.values(body.family_prices)).toEqual([1_650_000]);
  });

  it("Print All Families As is named, says how they print now, and sets them all (QUO-9)", async () => {
    editorAt(quotation());
    const all = await screen.findByLabelText("Print All Families As");
    expect(all).toHaveTextContent("One Total");
    choose(all, "LINES");
    expect(all).toHaveTextContent("Show Lines");
    expect(screen.getByLabelText("How Transport prints")).toHaveTextContent("Show Lines");
    expect(Object.values((await saved()).body.family_billing)).toEqual(["LINES"]);
  });

  it("a charge added to a family sold at one price does not change it, and shown line by line again the lines keep their share", async () => {
    editorAt(quotation(), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    choose(screen.getByLabelText("How Transport prints"), "PRICE");
    typePrice("Transport", "1650000");
    fireEvent.change(screen.getByLabelText("Unit cost of Handling"), { target: { value: "400000" } });
    // Handling costs 800,000 now, as much as the haulage: half each, and the family is still at its price.
    expect(priceBox("Transport").value).toBe("1,650,000");
    choose(screen.getByLabelText("How Transport prints"), "LINES");
    expect((screen.getByLabelText("Unit price of Road haulage") as HTMLInputElement).value).toBe("725,000");
    expect((screen.getByLabelText("Unit price of Handling") as HTMLInputElement).value).toBe("362,500");
    expect((await saved()).body.family_prices).toEqual({});
  });

  it("services at two rates of VAT cannot share a price: it says so on the family, and prices are typed on each", async () => {
    const taxed = quotation();
    taxed.lines[0] = { ...taxed.lines[0], tax_code_id: "tc-std" } as never;
    taxed.lines[1] = { ...taxed.lines[1], tax_code_id: "tc-exp" } as never;
    editorAt(taxed, VAT_CODES);
    const mode = await screen.findByLabelText("How Transport prints");
    fireEvent.click(screen.getByRole("button", { name: /^Transport/ }));
    detailsOf("Handling");
    await untilOffered(screen.getByLabelText("VAT rate on Handling"), "VAT 0% (Exports)");
    typePrice("Transport", "1650000");
    expect(await screen.findByRole("alert")).toHaveTextContent("These services have different VAT. Type a price on each.");
    expect(mode).not.toHaveTextContent("One Price");
    choose(mode, "PRICE");
    expect(screen.getByRole("alert")).toHaveTextContent("different VAT");
    expect(mode).not.toHaveTextContent("One Price");
    expect(screen.queryByText("Not saved yet")).toBeNull();
  });

  it("a price that does not cover what we pay for the client is refused where it is typed", async () => {
    editorAt(quotation());
    await screen.findByLabelText("How Transport prints");
    typePrice("Transport", "150000");
    expect(await screen.findByRole("alert")).toHaveTextContent("This price does not cover what we pay for the client in this family.");
    expect(priceBox("Transport")).toHaveAttribute("aria-invalid", "true");
    expect(priceBox("Transport").value).toBe("150,000");
    // Something else is changed: the box goes back to what the family is sold at.
    fireEvent.click(screen.getByRole("button", { name: /^Transport/ }));
    fireEvent.change(screen.getByLabelText("Quantity of Handling"), { target: { value: "3" } });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(priceBox("Transport").value).toBe("1,350,000");
    expect(priceBox("Transport")).not.toHaveAttribute("aria-invalid");
  });

  it("opened again, a family sold at one price shows the price typed, to the franc", async () => {
    // 7 pieces at 47,619.05 come to 333,333.35: the share kept is 333,334.
    const q = quotation({ family_billing: { "custom:transport": "PRICE" }, family_prices: { "custom:transport": 533_334 } });
    q.lines = [{ ...q.lines[1], qty: 7, unit_price: 47_619.05, line_ht: "333334.00", unit_cost: 10_000 } as never, { ...q.lines[2], line_ht: "200000.00" } as never];
    editorAt(q);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(priceBox("Transport").value).toBe("533,334");
    expect(screen.getAllByText(/533,334/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/533,333/)).toBeNull();
  });

  it("a cost from the costing is read, and changed in Details; any other is typed in the row", async () => {
    const q = quotation();
    q.lines[0] = { ...q.lines[0], cost_from_costing: true } as never;
    editorAt(q, {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByLabelText("Unit cost of Road haulage")).toBeNull();
    expect(screen.getByLabelText("Unit cost of Handling")).toBeInTheDocument();
    detailsOf("Road haulage");
    expect(screen.getByLabelText("Unit cost of Road haulage")).toBeInTheDocument();
  });

  it("another currency converts nothing, and says so", async () => {
    editorAt(quotation({ family_billing: { "custom:transport": "PRICE" }, family_prices: { "custom:transport": 1_300_000 } }), CURRENCIES);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await untilOffered(screen.getByLabelText("Currency"), "EUR (Euro)");
    routes.current[`PATCH /quotations/${ID}`] = quotation({ currency: "EUR" });
    choose(screen.getByLabelText("Currency"), "EUR (Euro)");
    expect(await screen.findByText("Now in EUR. Every figure stays as you typed it, family prices included. Nothing was converted.")).toBeInTheDocument();
  });

  it("the currency is one of the company's, chosen and never typed, and fixed once it is sent (QUO-30)", async () => {
    editorAt(quotation(), CURRENCIES);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const box = screen.getByRole("combobox", { name: "Currency" });
    await untilOffered(box, "USD (US Dollar)");
    routes.current[`PATCH /quotations/${ID}`] = quotation({ currency: "USD" });
    choose(box, "USD (US Dollar)");
    await waitFor(() => expect(writes(`/quotations/${ID}`)[0]?.body).toEqual({ currency: "USD" }));
  });

  it("sent, its currency is read and cannot be changed", async () => {
    editorAt(quotation({ status: "SENT", sent_at: "2026-11-10T09:00:00Z" }), CURRENCIES);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByRole("combobox", { name: "Currency" })).toBeDisabled();
  });

  it("the costing's notes are there to read and to copy, marked as ours alone, beside the notes that print (QUO-31)", async () => {
    const wrote = vi.fn().mockResolvedValue(undefined);
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: wrote } });
    try {
      editorAt(quotation({ costing: { costing_id: "c1", doc_number: "CST-2026-004", status: "APPROVED", notes: "Crane booked twice.\nAsk for the empty return." } }));
      const card = await screen.findByRole("group", { name: "Notes From the Costing" });
      expect(card).toHaveTextContent("Crane booked twice. Ask for the empty return.");
      expect(within(card).getByText("Internal")).toBeInTheDocument();
      expect((screen.getByRole("textbox", { name: "Notes" }) as HTMLTextAreaElement).value).toBe("");
      fireEvent.click(within(card).getByRole("button", { name: "Copy" }));
      await waitFor(() => expect(wrote).toHaveBeenCalledWith("Crane booked twice.\nAsk for the empty return."));
      expect(await screen.findByText("Notes copied")).toBeInTheDocument();
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it("a costing with nothing written on it says nothing", async () => {
    editorAt(quotation({ costing: { costing_id: "c1", doc_number: "CST-2026-004", status: "APPROVED", notes: null } }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByRole("group", { name: "Notes From the Costing" })).toBeNull();
  });

  it("in another currency it says the rate its invoice will use: today's, then the one it was sent with (E2E-74)", async () => {
    editorAt(quotation({ currency: "EUR", exchange: { rate: 655.957, fixed: false } }));
    expect(await screen.findByText("1 EUR = 655.957 XAF today. The rate is fixed when you send the quotation, and its invoice uses it.")).toBeInTheDocument();
  });

  it("sent, it keeps the rate it was sent with", async () => {
    editorAt(quotation({ status: "SENT", currency: "USD", exchange: { rate: 612.5, fixed: true } }));
    expect(await screen.findByText("1 USD = 612.5 XAF, the rate this quotation was sent with. Its invoice uses it.")).toBeInTheDocument();
  });

  it("with no rate on file it says so before anybody tries to send it, and nothing at all in francs", async () => {
    const { unmount } = editorAt(quotation({ currency: "USD", exchange: null }));
    expect(await screen.findByText("There is no USD rate on file. Add it in Master Data › Currencies before you send this quotation.")).toBeInTheDocument();
    unmount();
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByText(/ XAF today\.|rate on file/)).toBeNull();
  });

  it("each line shows its VAT as an amount beside the rate chosen, 0 where there is none", async () => {
    const q = quotation();
    const [haulage, handling, dues] = q.lines;
    editorAt(
      { ...q, lines: [{ ...haulage, tax_code_id: "tc-std" }, { ...handling, tax_code_id: "tc-exp" }, dues] },
      VAT_CODES,
      "LINE",
    );
    await screen.findByLabelText("Unit price of Handling");
    // Kept behind the line's Details: a first quotation rarely changes them.
    expect(screen.queryByLabelText("VAT rate on Handling")).toBeNull();
    for (const line of ["Road haulage", "Handling", "Port dues"]) detailsOf(line);
    await untilOffered(screen.getByLabelText("VAT rate on Handling"), "VAT 0% (Exports)");
    const row = (label: string) => screen.getByLabelText(label).closest("tr")!;
    expect(within(row("VAT rate on Road haulage")).getByText(amount(192_500, "XAF"))).toBeInTheDocument();
    expect(within(row("VAT rate on Handling")).getByText(amount(0, "XAF"))).toBeInTheDocument();
    // Paid for the client, it carries its supplier's VAT and never ours.
    expect(screen.queryByLabelText("VAT rate on Port dues")).toBeNull();
    expect(screen.getByLabelText("VAT on Port dues")).toBeDisabled();
    expect(within(row("Supplier VAT on Port dues")).getByText(amount(0, "XAF"))).toBeInTheDocument();
  });

  it("a charge paid for the client is billed at its cost, supplier VAT included: the cost is the one figure typed", async () => {
    const q = quotation();
    editorAt({ ...q, lines: q.lines.map((l) => (l.is_disbursement ? { ...l, supplier_vat_amount: "38500.00" } : l)) }, {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const dues = () => screen.getByRole("button", { name: "Details of Port dues" }).closest("tr")!;
    expect(within(dues()).getByText(amount(238_500, "XAF"))).toBeInTheDocument();
    // No margin, and no word for it (owner, 25/12/2026): a plain line, at 0.
    expect(within(dues()).getByText(amount(0, "XAF"))).toBeInTheDocument();
    expect(screen.queryByText(/at cost/i)).toBeNull();
    detailsOf("Port dues");
    fireEvent.change(screen.getByLabelText("Unit cost of Port dues"), { target: { value: "300000" } });
    // The price is the cost, and the VAT follows it at the rate it was charged: 19.25%.
    expect(within(dues()).getByText(amount(357_750, "XAF"))).toBeInTheDocument();
    routes.current[`PATCH /quotations/${ID}`] = quotation();
    fireEvent.click(screen.getByRole("button", { name: "Save Worksheet" }));
    await waitFor(() => expect(writes(`/quotations/${ID}`)).toHaveLength(1));
    const body = writes(`/quotations/${ID}`)[0].body as { lines: Record<string, unknown>[] };
    expect(body.lines[2]).toMatchObject({ unit_cost: 300_000, unit_price: 300_000, supplier_vat_amount: 57_750, tax_code_id: null });
  });

  it("a draft that priced such a charge otherwise is put back at its cost, says so, and saves it", async () => {
    const q = quotation();
    editorAt({ ...q, approval_state: "APPROVED", lines: q.lines.map((l) => (l.is_disbursement ? { ...l, unit_price: 260_000 } : l)) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Set back to cost.")).toBeInTheDocument();
    expect(screen.getByText(/billed at what it cost us: Port dues\. Save the worksheet to keep it\./)).toBeInTheDocument();
    // What is on screen is not what is stored yet, so it cannot go to the client.
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Save the worksheet first. A change after approval is approved again.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    routes.current[`PATCH /quotations/${ID}`] = quotation({ approval_state: "APPROVED" });
    fireEvent.click(screen.getByRole("button", { name: "Save Worksheet" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change It" }));
    await waitFor(() => expect(writes(`/quotations/${ID}`)).toHaveLength(1));
    expect((writes(`/quotations/${ID}`)[0].body as { lines: Record<string, unknown>[] }).lines[2]).toMatchObject({ unit_cost: 200_000, unit_price: 200_000 });
    await waitFor(() => expect(screen.queryByText("Set back to cost.")).toBeNull());
  });

  it("a sent quotation keeps the price it was sent with, whatever the rule says today", async () => {
    const q = quotation({ status: "SENT", sent_at: "2026-11-10T09:00:00Z" });
    editorAt({ ...q, lines: q.lines.map((l) => (l.is_disbursement ? { ...l, unit_price: 260_000 } : l)) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByText("Set back to cost.")).toBeNull();
    expect(screen.getAllByText(amount(260_000, "XAF")).length).toBeGreaterThan(0);
  });

  it("the Margin tab shows the margin by family", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await userEvent.click(screen.getByRole("tab", { name: "Margin" }));
    expect(await screen.findByRole("heading", { name: "Margin by Family" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Cost, price and margin of this quotation" })).toBeInTheDocument();
  });

  it("what the client is never billed comes off the margin, and is named", async () => {
    editorAt(quotation({ own_cost_total: "25000.00", own_costs: [{ label: "Staff Transport Fees", label_en: "Staff Transport Fees", label_fr: "Frais de transport du personnel", amount: 25_000 }] }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await userEvent.click(screen.getByRole("tab", { name: "Margin" }));
    const table = (await screen.findByRole("heading", { name: "Margin by Family" })).closest("section")!;
    // 1,300,000 billed, 1,100,000 of charges and 25,000 of our own: 175,000.
    expect(within(within(table).getByRole("row", { name: /^Total/ })).getByText(amount(175_000, "XAF"))).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /^Our Own Costs, Not Billed/ })).toBeInTheDocument();
    expect(within(table).getByText(/Left out, not billed to clients: Staff Transport Fees, 25,000/)).toBeInTheDocument();
  });

  it("offers no Full Proposal, no sections and no template", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByRole("radio", { name: "Full Proposal" })).toBeNull();
    expect(screen.queryByText("Your Needs")).toBeNull();
    expect(screen.queryByLabelText("Template")).toBeNull();
  });
});

/* ═══════════════════════════ by family, by line ═════════════════════════ */

describe("the worksheet by family or by line (QUO-01)", () => {
  const family = () => screen.getByRole("button", { name: /^Transport/ });
  const two = () => {
    const q = quotation();
    return { ...q, lines: q.lines.map((l, i) => (i === 2 ? { ...l, client_heading: "Port Charges" } : l)) };
  };

  it("opens by family: one row each with its cost, price and margin, and no line until it is opened", async () => {
    editorAt(two());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const row = screen.getByRole("row", { name: /^Transport/ });
    // Two services: 900,000 of cost, 1,100,000 billed.
    expect(within(row).getAllByText(amount(900_000, "XAF"))).toHaveLength(2);
    expect(within(row).getByText(amount(200_000, "XAF"))).toBeInTheDocument();
    expect(priceBox("Transport").value).toBe("1,100,000");
    expect(within(row).getByText(/18[.,]2%/)).toBeInTheDocument();
    // Only paid for the client: there is no price to type.
    expect(within(screen.getByRole("row", { name: /^Port Charges/ })).getAllByText(amount(200_000, "XAF"))).toHaveLength(4);
    expect(screen.queryByLabelText("Price of Port Charges")).toBeNull();
    expect(screen.queryByLabelText("Unit price of Road haulage")).toBeNull();

    expect(family()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(family());
    expect(family()).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByLabelText("Unit price of Road haulage"), { target: { value: "1100000" } });
    // The same line as by line, and the family's row follows it.
    expect(priceBox("Transport").value).toBe("1,200,000");
    // Only what was asked for opens.
    expect(screen.queryByLabelText("Unit cost of Port dues")).toBeNull();
    fireEvent.click(family());
    expect(screen.queryByLabelText("Unit price of Road haulage")).toBeNull();
  });

  it("the choice is kept for the person, and what they chose is what opens", async () => {
    const first = editorAt(two());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByRole("radio", { name: "By Family" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "By Line" }));
    expect(kept).toEqual([{ quotationView: "LINE" }]);
    expect(screen.getByLabelText("Unit price of Road haulage")).toBeInTheDocument();
    // A view is not a change to the quotation.
    expect(screen.queryByText("Not saved yet")).toBeNull();
    first.unmount();
    editorAt(two(), {}, "LINE");
    expect(await screen.findByLabelText("Unit price of Road haulage")).toBeInTheDocument();
  });

  it("a price typed on the family's row sells it at one price, its lines still closed", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    typePrice("Transport", "1650000");
    expect(screen.getByLabelText("How Transport prints")).toHaveTextContent("One Price");
    // 1,650,000 against 1,100,000 of cost: 550,000, 33.3 %.
    await waitFor(() => expect(within(screen.getByRole("row", { name: /^Transport/ })).getByText(/33[.,]3%/)).toBeInTheDocument());
    expect(screen.queryByLabelText("Unit price of Road haulage")).toBeNull();
  });

  it("a line added, or moved to another family, is never left in a closed one", async () => {
    editorAt(two());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    fireEvent.click(screen.getByRole("button", { name: "Add Line" }));
    expect(screen.getByRole("button", { name: /^Other Charges/ })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(family());
    detailsOf("Handling");
    choose(screen.getByLabelText(/^Family of Handling/), "Port Charges");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Port Charges/ })).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByLabelText("Unit price of Handling")).toBeInTheDocument();
  });

  it("a family is priced by the unit: its quantity times what one is sold at is its price, and the save carries both", async () => {
    const q = two();
    editorAt({ ...q, lines: q.lines.map((l, i) => ({ ...l, qty: 4, unit_cost: 300_000, unit_price: 300_000, client_heading: i === 2 ? "Port Charges" : "Transport" })) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const box = (what: string) => screen.getByLabelText(`${what} of Transport`) as HTMLInputElement;
    const type = (what: string, value: string) => {
      fireEvent.change(box(what), { target: { value } });
      fireEvent.blur(box(what));
    };
    // Two services of four: it opens at what one of each costs, together.
    expect([box("Quantity").value, box("Unit price").value, box("Price").value]).toEqual(["4", "600,000", "2,400,000"]);
    type("Unit price", "400000");
    expect(box("Price").value).toBe("1,600,000");
    type("Quantity", "5");
    expect([box("Unit price").value, box("Price").value]).toEqual(["400,000", "2,000,000"]);
    // What we pay for the client is read, never typed.
    expect(screen.queryByLabelText("Quantity of Port Charges")).toBeNull();
    const { body } = (await saved()) as unknown as { body: { family_units: object; family_prices: object } };
    expect(Object.values(body.family_units)).toEqual([{ qty: 5, unit_price: 400_000 }]);
    expect(Object.values(body.family_prices)).toEqual([2_000_000]);
  });

  it.each([
    ["on a computer", true],
    ["on a phone", false],
  ])("reads without a fault to a screen reader, %s", async (_, wide) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: wide, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      const { container } = editorAt(two());
      await screen.findByRole("heading", { name: /QT-2026-001/ });
      fireEvent.click(family());
      detailsOf("Road haulage");
      expect(screen.getByRole("checkbox", { name: /Road haulage/ })).toBeChecked();
      expect(screen.getByLabelText("VAT rate on Road haulage")).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* ═══════════════════════════ preview before saving ══════════════════════ */

describe("Preview shows the quotation as it is on the screen (QUO-06)", () => {
  const PAGES = `/quotations/${ID}/preview`;
  const asked = () => calls.filter((c) => c.path === PAGES && c.method === "POST");
  const toPreview = () => userEvent.click(screen.getByRole("tab", { name: "Preview" }));
  const typed = async (q = quotation()) => {
    editorAt(q, {}, "LINE");
    fireEvent.change(await screen.findByLabelText("Unit price of Road haulage"), { target: { value: "1100000" } });
  };

  it("before it is saved: the prices typed and how the families print go to the server, and nothing is saved", async () => {
    await typed();
    choose(screen.getByLabelText("How Transport prints"), "LINES");
    await toPreview();
    await findSheet({ name: /^Quotation Preview, Page 1/ });
    expect(asked()).toHaveLength(1);
    const body = asked()[0].body as { language: string; lines: { unit_price: number }[]; family_billing: Record<string, string> };
    expect(body.language).toBe("EN");
    expect(body.lines.map((l) => l.unit_price)).toEqual([1_100_000, 50_000, 200_000]);
    expect(Object.values(body.family_billing)).toEqual(["LINES"]);
    expect(screen.getByText("Your changes are shown here and not saved yet.")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
  });

  it("once saved, or never changed: the stored quotation, as Download prints it", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await toPreview();
    await findSheet({ name: /^Quotation Preview, Page 1/ });
    expect(asked()).toHaveLength(0);
    expect(calls.some((c) => c.path === `/document-templates/QUOTATION/${ID}/pdf?language=en`)).toBe(true);
    expect(screen.queryByText("Your changes are shown here and not saved yet.")).toBeNull();
  });

  it("what the save would refuse is said in the preview, naming the charge", async () => {
    await typed();
    routes.current[`PAGES ${PAGES}`] = new ApiError("PRICE_NOT_AT_COST", "Not at cost", 422, { lines: [{ label: "Port dues" }] } as never);
    await toPreview();
    expect(await screen.findByText(/billed at what it cost us: Port dues/)).toBeInTheDocument();
  });
});

/* ═══════════════════════════════ approval ═══════════════════════════════ */

describe("approval before it is sent", () => {
  it("a draft not yet approved offers Send for Approval, never Send", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    routes.current[`POST /quotations/${ID}/submit-for-approval`] = quotation({ approval_state: "PENDING" });
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(writes("/submit-for-approval")).toHaveLength(1));
  });

  it("priced at or below its cost, it asks why first, and sends the reason to the approver", async () => {
    const q = quotation();
    editorAt({ ...q, lines: q.lines.map((l) => ({ ...l, unit_price: l.unit_cost })) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current[`POST /quotations/${ID}/submit-for-approval`] = quotation({ approval_state: "PENDING" });
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    const ask = await screen.findByRole("dialog");
    expect(within(ask).getByText("No profit here. Why send it?")).toBeInTheDocument();
    const box = within(ask).getByRole("textbox");
    const go = within(ask).getByRole("button", { name: "Send for Approval" });
    // Too short to tell the approver anything.
    fireEvent.change(box, { target: { value: "ok" } });
    fireEvent.click(go);
    expect(writes("/submit-for-approval")).toHaveLength(0);
    fireEvent.change(box, { target: { value: "First job for this client, agreed with the MD." } });
    fireEvent.click(within(ask).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(writes("/submit-for-approval")).toHaveLength(1));
    expect(writes("/submit-for-approval")[0].body).toEqual({ loss_reason: "First job for this client, agreed with the MD." });
  });

  it("made only of costs passed on at cost, it asks for no reason (E2E-94)", async () => {
    const q = quotation();
    editorAt({ ...q, lines: q.lines.map((l) => ({ ...l, unit_price: l.unit_cost, is_disbursement: true })) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    // An empty line left at the end is not a charge of ours: it asks for nothing.
    fireEvent.click(screen.getByRole("button", { name: "Add Line" }));
    routes.current[`PATCH /quotations/${ID}`] = q;
    routes.current[`POST /quotations/${ID}/submit-for-approval`] = quotation({ approval_state: "PENDING" });
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(confirm).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(writes("/submit-for-approval")).toHaveLength(1));
    expect(writes("/submit-for-approval")[0].body ?? {}).not.toHaveProperty("loss_reason");
  });

  it("the approver reads that reason on the quotation", async () => {
    const q = quotation({ approval_state: "PENDING", loss_reason: "First job for this client." });
    editorAt({ ...q, lines: q.lines.map((l) => ({ ...l, unit_price: l.unit_cost })) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Priced at or below its cost.")).toBeInTheDocument();
    expect(screen.getByText("Reason given: First job for this client.")).toBeInTheDocument();
  });

  it("while it waits it is locked and offers Withdraw", async () => {
    editorAt(quotation({ approval_state: "PENDING" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Waiting for approval. It is locked while the approver decides.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Worksheet" })).toBeNull();
    routes.current[`POST /quotations/${ID}/withdraw-approval`] = quotation();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(writes("/withdraw-approval")).toHaveLength(1));
  });

  it("a refusal shows the approver's reason", async () => {
    editorAt(quotation({ approval_state: "REJECTED", approval_note: "Raise the haulage price." }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Raise the haulage price.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send for Approval" })).toBeInTheDocument();
  });
});

/* ═══════════════════════════ a service without VAT ══════════════════════ */

describe("a service without VAT says why (owner, 23/12/2026)", () => {
  const REASON = "Goods in transit to Chad, exempt.";
  const why = (of: string) => screen.queryByLabelText(`Reason for no VAT on ${of}`) as HTMLInputElement | null;
  /** The quotation with its first service, or the lines it is given, changed. */
  const untaxed = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
    const q = quotation(more);
    return { ...q, lines: q.lines.map((l, i) => (i === 0 ? { ...l, tax_code_id: null, ...over } : l)) };
  };

  type Kept = { tax_code_id?: string | null; vat_reason?: string | null }[];
  const vatKept = async () => ((await saved()).body.lines as Kept).map((l) => [l.tax_code_id, l.vat_reason]);
  const tick = (line: string) => screen.getByRole("checkbox", { name: new RegExp(line) });

  it("is a box to untick on the line, and one reason for the family, kept on the lines without it alone", async () => {
    editorAt(quotation(), VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await waitFor(() => expect(tick("Road haulage")).toBeEnabled());
    for (const line of ["Road haulage", "Handling"]) expect(tick(line)).toBeChecked();
    expect(why("Transport")).toBeNull();
    fireEvent.click(tick("Road haulage"));
    expect(tick("Road haulage")).not.toBeChecked();
    // Nothing is said to be missing while it is being written, and it is asked once.
    expect(why("Transport")).not.toHaveAttribute("aria-invalid");
    expect(why("Road haulage")).toBeNull();
    fireEvent.change(why("Transport")!, { target: { value: REASON } });
    expect(await vatKept()).toEqual([[null, REASON], ["tc-std", null], [null, null]]);
  });

  it("another line of the family unticked takes the reason already given, and ticked again it has its VAT back", async () => {
    editorAt(untaxed({ vat_reason: REASON }), VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await waitFor(() => expect(tick("Handling")).toBeChecked());
    fireEvent.click(tick("Handling"));
    expect(why("Transport")!.value).toBe(REASON);
    fireEvent.click(tick("Road haulage"));
    expect(await vatKept()).toEqual([["tc-std", REASON], [null, REASON], [null, null]]);
  });

  it("lines that already give different reasons keep their own", async () => {
    const q = untaxed({ vat_reason: REASON });
    editorAt({ ...q, lines: q.lines.map((l, i) => (i === 1 ? { ...l, tax_code_id: null, vat_reason: "Sold to an embassy, exempt." } : l)) }, VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await waitFor(() => expect(why("Handling")).not.toBeNull());
    expect(why("Road haulage")!.value).toBe(REASON);
    expect(why("Transport")).toBeNull();
  });

  it("Send for Approval shows the one still owed, from another tab and in a closed family, and sends nothing", async () => {
    editorAt(untaxed(), VAT_CODES);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await userEvent.click(screen.getByRole("tab", { name: "Margin" }));
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(why("Transport")).toHaveFocus());
    expect(why("Transport")).toHaveAttribute("aria-invalid", "true");
    expect(why("Transport")).toHaveAccessibleDescription("At least 10 characters.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);

    fireEvent.change(why("Transport")!, { target: { value: REASON } });
    expect(why("Transport")).not.toHaveAttribute("aria-invalid");
    routes.current[`PATCH /quotations/${ID}`] = untaxed({ vat_reason: REASON });
    routes.current[`POST /quotations/${ID}/submit-for-approval`] = quotation({ approval_state: "PENDING" });
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(writes("/submit-for-approval")).toHaveLength(1));
  });

  it("is not asked of a charge that is sold at 0 %, nor of a company that charges no VAT", async () => {
    const { unmount } = editorAt(untaxed({ sale_tax_rate_percent: "0.0000" }), VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(why("Transport")).toBeNull();
    // What we pay for the client has no VAT of ours to explain.
    expect(why("Port dues")).toBeNull();
    unmount();
    editorAt(untaxed({}, { sales_vat: { charged: false, regime: "FRANCHISE", tax_code_id: null, rate_percent: null } }), VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(why("Transport")).toBeNull();
  });

  it("is read by the approver above the worksheet, and on its line", async () => {
    editorAt(untaxed({ vat_reason: REASON }, { approval_state: "PENDING" }), VAT_CODES, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Sold without VAT.")).toBeInTheDocument();
    expect(screen.getByText(`Road haulage: ${REASON}`)).toBeInTheDocument();
    expect(screen.getByText(`No VAT: ${REASON}`)).toBeInTheDocument();
    expect(why("Transport")).toBeNull();
  });

  it.each([
    ["on a computer", true],
    ["on a phone", false],
  ])("reads without a fault to a screen reader, %s", async (_, wide) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: wide, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      const { container } = editorAt(untaxed(), VAT_CODES);
      await screen.findByRole("heading", { name: /QT-2026-001/ });
      fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
      await waitFor(() => expect(why("Transport")).toHaveFocus());
      expect(await axe(container)).toHaveNoViolations();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* ═══════════════════════════════ the actions ════════════════════════════ */

describe("actions on a quotation", () => {
  it("Send, once approved, posts To, Cc, Subject and Message, To defaulting to the company's email", async () => {
    editorAt(quotation({ approval_state: "APPROVED" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current[`POST /quotations/${ID}/send`] = {
      quotation: quotation({ status: "SENT" }),
      link: { url: "https://site.example/q/tok", expires_at: "2026-12-31T23:59:59Z" },
      mail: { delivered: true, suppressed: false, reason: null, attached: true, to: "buyer@cimencam.cm", cc: [] },
    };
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("textbox", { name: /^To/ });
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect((within(dialog).getByLabelText(/^To/) as HTMLInputElement).value).toBe("buyer@cimencam.cm"));
    // MAIL-2: a new quotation leaves from sales, unless the sender says otherwise.
    expect(within(dialog).getByRole("combobox", { name: "From" })).toHaveTextContent("sales@company.example");
    fireEvent.change(within(dialog).getByLabelText(/^Cc/), { target: { value: "ops@cimencam.cm" } });
    fireEvent.change(within(dialog).getByLabelText(/^Message/), { target: { value: "As discussed." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(writes("/send")).toHaveLength(1));
    const body = writes("/send")[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ from_connection_id: SALES, to: "buyer@cimencam.cm", cc: ["ops@cimencam.cm"], message: "As discussed.", language: "EN", follow_up: true });
    expect(body.output).toBeUndefined();
    expect(body.subject).toBe("Quotation // QT-2026-001 // Answer requested");
    expect(await screen.findByText(/Sent to buyer@cimencam.cm/)).toBeInTheDocument();
  });

  it("the subject is in the company's style and follows the language, until somebody writes their own (LAN-04)", async () => {
    look.emailSubjectStyle = "ACTION_FIRST";
    try {
      editorAt(quotation({ approval_state: "APPROVED", languages: ["EN", "FR"] }));
      await screen.findByRole("heading", { name: /QT-2026-001/ });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      // The window reads the mailboxes first, then draws its fields.
      await screen.findByLabelText(/^Subject/);
      const dialog = screen.getByRole("dialog");
      const subject = () => within(dialog).getByLabelText(/^Subject/) as HTMLInputElement;
      const pick = (name: string) => fireEvent.click(within(dialog).getByText(name, { exact: true }));
      expect(subject().value).toBe("[Answer requested] Quotation QT-2026-001");
      pick("FR");
      expect(subject().value).toBe("[Réponse attendue] Devis QT-2026-001");
      fireEvent.change(subject(), { target: { value: "Our offer" } });
      pick("EN");
      expect(subject().value).toBe("Our offer");
    } finally {
      look.emailSubjectStyle = null;
    }
  });

  it("the message is written already, follows the language, and is what leaves; typed over, it stays as typed", async () => {
    editorAt(quotation({ approval_state: "APPROVED", languages: ["EN", "FR"] }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByLabelText(/^Subject/);
    const dialog = screen.getByRole("dialog");
    const message = () => within(dialog).getByLabelText(/^Message/) as HTMLTextAreaElement;
    const pick = (name: string) => fireEvent.click(within(dialog).getByText(name, { exact: true }));
    expect(message().value).toBe("Dear Sir or Madam,\n\nPlease find our quotation.");
    pick("FR");
    expect(message().value).toBe("Madame, Monsieur,\n\nVeuillez trouver notre devis.");
    await waitFor(() => expect((within(dialog).getByLabelText(/^To/) as HTMLInputElement).value).toBe("buyer@cimencam.cm"));
    routes.current[`POST /quotations/${ID}/send`] = {
      quotation: quotation({ status: "SENT" }), link: null, mail: { delivered: true, suppressed: false, reason: null, attached: true, to: "buyer@cimencam.cm", cc: [] },
    };
    fireEvent.change(message(), { target: { value: "Voici notre offre." } });
    pick("EN");
    expect(message().value).toBe("Voici notre offre.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(writes("/send")[0]?.body).toMatchObject({ message: "Voici notre offre.", language: "EN" }));
  });

  it("Revise asks first, then opens the new version", async () => {
    editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current["POST /quotations/" + ID + "/revise"] = quotation({ quotation_id: NEXT, version: 2 });
    // The open padlock: a sent quotation is changed by its next version.
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText(/version 2/)).toBeInTheDocument();
    expect(writes("/revise")).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "Revise Quotation" }));
    await waitFor(() => expect(writes("/revise")).toHaveLength(1));
    // The editor reopens on version 2.
    await waitFor(() => expect(calls.some((c) => c.method === "GET" && c.path === `/quotations/${NEXT}`)).toBe(true));
  });

  it("Revoke asks first, as a destructive confirm, then revokes", async () => {
    editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current["POST /quotations/" + ID + "/share/revoke"] = quotation({ status: "SENT", share_active: false });
    await userEvent.click(screen.getByRole("button", { name: "Quotation actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Revoke Link" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText(/Cimencam: the link stops working/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Revoke Link" }));
    await waitFor(() => expect(writes("/share/revoke")).toHaveLength(1));
  });

  // An accepted quotation did not print as a pro forma: staff wrote one elsewhere (BIL-01).
  describe("Pro Forma, once the client has accepted", () => {
    const asked = (basis: string | null) => ({ basis, percent: null, amount: basis === "TOTAL" ? 1_192_500 : null, left: basis === "TOTAL" ? 0 : null, disbursements: 200_000, services: 992_500 });
    const at = () => screen.queryByTestId("where")?.textContent;

    it("is offered whichever way it was accepted, and asks for the deposit the first time", async () => {
      routes.current[`PUT /quotations/${ID}/deposit`] = quotation({ status: "ACCEPTED", deposit_asked: asked("TO_DISCUSS") });
      editorAt(quotation({ status: "ACCEPTED", deposit_asked: asked(null) }));
      await userEvent.click(await screen.findByRole("button", { name: "Pro Forma" }));
      const dialog = await screen.findByRole("dialog", { name: "Deposit to Ask" });
      await userEvent.click(within(dialog).getByRole("button", { name: "Save and Open the Pro Forma" }));
      await waitFor(() => expect(at()).toBe(`/documents/PRO_FORMA/${ID}`));
      expect(calls.find((c) => c.method === "PUT")).toMatchObject({ path: `/quotations/${ID}/deposit`, body: { basis: "TO_DISCUSS", value: null } });
    });

    it("opens the paper straight away once a deposit is asked, and is not there before the client accepts", async () => {
      const { unmount } = editorAt(quotation({ status: "CONVERTED", deposit_asked: asked("TOTAL") }));
      await userEvent.click(await screen.findByRole("button", { name: "Pro Forma" }));
      await waitFor(() => expect(at()).toBe(`/documents/PRO_FORMA/${ID}`));
      unmount();
      editorAt(quotation({ status: "SENT", deposit_asked: null }));
      await screen.findByRole("button", { name: "Send Again" });
      expect(screen.queryByRole("button", { name: "Pro Forma" })).toBeNull();
    });
  });

  describe("Record Acceptance asks how the client accepted, and for its proof (QUO-8)", () => {
    const DOC = "44444444-4444-4444-8444-444444444444";
    const record = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "Record Acceptance" }));
    const pdf = new File(["%PDF-1.4"], "order.pdf", { type: "application/pdf" });
    async function window_() {
      editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
      await screen.findByRole("heading", { name: /QT-2026-001/ });
      routes.current["POST /quotations/" + ID + "/accept"] = { quotation: quotation({ status: "ACCEPTED" }), invoice_id: null };
      await userEvent.click(screen.getByRole("button", { name: "Quotation actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Record Acceptance" }));
      return screen.findByRole("dialog");
    }

    it("by email: the message is searched and named, and nothing goes without one", async () => {
      const dialog = await window_();
      expect(within(dialog).getByText(/Opens an operations file for Cimencam\. Makes Cimencam a client\./)).toBeInTheDocument();
      record(dialog);
      expect(await within(dialog).findByText("Choose the email where the client accepted.")).toBeInTheDocument();
      expect(writes("/accept")).toHaveLength(0);

      routes.current[`/quotations/${ID}/acceptance-emails`] = [
        { email_message_id: "m1", subject: "Re: Your quotation", from_name: "Ama Buyer", from_address: "ama@example.test", received_at: "2026-11-12T09:00:00Z", mailbox: "sales@example.test", preview: "We accept." },
      ];
      fireEvent.click(within(dialog).getByRole("button", { name: "Their Email" }));
      fireEvent.mouseDown(await screen.findByRole("option", { name: /Re: Your quotation/ }));
      expect(await within(dialog).findByText(/Ama Buyer · .* · We accept\./)).toBeInTheDocument();
      record(dialog);
      await waitFor(() => expect(writes("/accept").map((c) => c.body)).toEqual([{ how: "EMAIL", message_id: "m1" }]));
    });

    it("by purchase order: its number and its file, sent once even when the first try is refused", async () => {
      const dialog = await window_();
      fireEvent.click(within(dialog).getByRole("radio", { name: "Purchase Order" }));
      expect(within(dialog).queryByText("Their Email")).toBeNull();
      record(dialog);
      expect(await within(dialog).findByText("Enter the number of the purchase order.")).toBeInTheDocument();
      expect(within(dialog).getByText("Upload the client's purchase order.")).toBeInTheDocument();

      fireEvent.change(within(dialog).getByLabelText(/Purchase Order Number/), { target: { value: " PO-77 " } });
      await userEvent.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, pdf);
      refuse.current = new ApiError("BAD_STATE", "The server is busy.", 503);
      record(dialog);
      expect(await within(dialog).findByText(/The server is busy\./)).toBeInTheDocument();
      refuse.current = null;
      record(dialog);
      const body = { how: "PURCHASE_ORDER", document_id: DOC, order_number: "PO-77" };
      await waitFor(() => expect(writes("/accept").map((c) => c.body)).toEqual([body, body]));
      expect(calls.filter((c) => c.method === "UPLOAD").map((c) => c.body)).toEqual([{ name: "order.pdf", how: "PURCHASE_ORDER" }]);
    });

    it("the accepted quotation says how, and opens the proof", async () => {
      editorAt(quotation({ status: "ACCEPTED", answered_at: "2026-11-12T09:00:00Z", answered_by_name: null, acceptance_how: "PURCHASE_ORDER", acceptance_order_number: "PO-77", acceptance_document_id: DOC }));
      expect(await screen.findByText(/Purchase order PO-77 · /)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open the Proof" }));
      expect(await screen.findByRole("dialog", { name: /Purchase order PO-77/ })).toBeInTheDocument();
    });
  });

  it("in TEST the send says so plainly and offers no link", async () => {
    editorAt(quotation({ approval_state: "APPROVED" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current[`POST /quotations/${ID}/send`] = {
      quotation: quotation({ status: "SENT" }),
      link: null,
      mail: { delivered: false, suppressed: true, reason: "TEST does not send emails or client links.", attached: true, to: "buyer@cimencam.cm", cc: [] },
    };
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("textbox", { name: /^To/ });
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect((within(dialog).getByLabelText(/^To/) as HTMLInputElement).value).toBe("buyer@cimencam.cm"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Quotation" }));
    expect(await screen.findByText("TEST does not send emails or client links.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Link")).toBeNull();
  });

  // The reason came in English on a French screen (E2E-103).
  it("in French, the reason the email did not go is in French", async () => {
    await i18n.changeLanguage("fr");
    try {
      editorAt(quotation({ approval_state: "APPROVED" }));
      await screen.findByRole("heading", { name: /QT-2026-001/ });
      routes.current[`POST /quotations/${ID}/send`] = {
        quotation: quotation({ status: "SENT" }),
        link: null,
        mail: { delivered: false, suppressed: true, reason: "TEST does not send emails or client links.", attached: true, to: "buyer@example.com", cc: [] },
      };
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));
      await screen.findByRole("textbox", { name: /^À/ });
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox", { name: /^À/ }), { target: { value: "buyer@example.com" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Envoyer le devis" }));
      expect(await screen.findByText("TEST n'envoie ni e-mails ni liens clients.")).toBeInTheDocument();
      expect(screen.queryByText(/TEST does not send/)).toBeNull();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("a sent quotation is read only: no line editing", async () => {
    editorAt(quotation({ status: "SENT", sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByRole("button", { name: "Save Worksheet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import From Costing" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send Again" })).toBeInTheDocument();
  });
});

/* ═════════════════ one worksheet for every paper (APP-50, D8) ═══════════ */

describe("the buttons of its worksheet", () => {
  const TASK = "3f0e0d0c-0b0a-4908-8706-050403020103";
  const waits = (over: object = {}) => ({ approval_task_id: TASK, decision: "approve", on_record: false, waits_for: "Managing Director", may_decide: false, can_override: false, ...over });
  /** Every button of the header, in its order: its words, or the name of its icon. */
  const offered = () => {
    const bar = screen.getByRole("button", { name: "Quotation actions" }).parentElement as HTMLElement;
    return within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent);
  };
  const behindTheDots = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Quotation actions" }));
    return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
  };
  const at = () => screen.queryByTestId("where")?.textContent;
  const typeAPrice = () => fireEvent.change(screen.getByLabelText("Unit price of Road haulage"), { target: { value: "1100000" } });

  it("waiting for the reader, it is approved on the page, and read again", async () => {
    editorAt(quotation({ approval_state: "PENDING", approval: waits({ may_decide: true }) }));
    expect(await screen.findByText("It waits for your approval. Read it, then approve or reject it.")).toBeInTheDocument();
    expect(offered().slice(0, 3)).toEqual(["Approve", "Reject", "View"]);
    routes.current[`/quotations/${ID}`] = quotation({ approval_state: "APPROVED" });
    routes.current[`POST /approvals/${TASK}/act`] = { advanced: false, entityRef: `quotation:${ID}` };
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(writes(`/approvals/${TASK}/act`)[0]?.body).toMatchObject({ action: "approve" }));
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("waiting for somebody else, it says who, and offers no strong button: only to take it back", async () => {
    editorAt(quotation({ approval_state: "PENDING", approval: waits() }));
    expect(await screen.findByText("Waiting for approval: Managing Director. It is locked while they decide.")).toBeInTheDocument();
    expect(offered()).toEqual(["Withdraw", "View", "Quotation actions"]);
  });

  it("sent, it waits for the client: Send Again is quiet, and the padlock opens its next version", async () => {
    editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByText("Waiting for the client's answer")).toBeInTheDocument();
    expect(offered()).toEqual(["Send Again", "View", "Revise", "Quotation actions"]);
    expect(await behindTheDots()).toEqual(["Record Acceptance", "Record Decline", "Copy Link", "Views", "Download PDF", "Print", "Revoke Link"]);
  });

  // Nothing else is left to do with a quotation that came to nothing: its next version is the next step.
  it.each(["REJECTED", "EXPIRED"])("%s, its next version is the one strong button", async (status) => {
    editorAt(quotation({ status, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(offered()).toEqual(["Revise", "View", "Quotation actions"]);
    routes.current[`POST /quotations/${ID}/revise`] = quotation({ quotation_id: "q-next" });
    fireEvent.click(screen.getByRole("button", { name: "Revise" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: /into version 2/ })).getByRole("button", { name: "Revise Quotation" }));
    await waitFor(() => expect(writes(`/quotations/${ID}/revise`)).toHaveLength(1));
  });

  it("already revised, or read by somebody who makes none, it offers no second one", async () => {
    const { unmount } = editorAt(quotation({ status: "REJECTED", sent_at: "2026-11-10T09:00:00Z", open_revision_id: "q-next" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(offered()).toEqual(["View", "Quotation actions"]);
    unmount();
    editorAt(quotation({ status: "EXPIRED", sent_at: "2026-11-10T09:00:00Z" }), {}, null, { "MOD-27": ["read"] });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(offered()).toEqual(["View", "Quotation actions"]);
  });

  it("its link to the list goes back to the list as it was left", async () => {
    const left = vi.spyOn(record360, "useListAsLeft").mockReturnValue("/sales/quotations?status=SENT&list_page=2");
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.getByRole("link", { name: "Quotations" })).toHaveAttribute("href", "/sales/quotations?status=SENT&list_page=2");
    expect(left).toHaveBeenCalledWith("/sales/quotations");
    left.mockRestore();
  });

  it("accepted, the pro forma is the next step and the invoice draft is behind the dots", async () => {
    editorAt(quotation({ status: "ACCEPTED", sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(offered()).toEqual(["Pro Forma", "View", "Quotation actions"]);
    expect(await behindTheDots()).toEqual(["Create Invoice Draft", "Views", "Download PDF", "Print"]);
  });

  // The refusal went by in a message that said to wait for Operations, when the costing was missing (INV-52).
  it("an invoice refused for its file says what the file lacks, with the way to it", async () => {
    editorAt(quotation({ status: "ACCEPTED", sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    refuse.current = new ApiError("RECONCILIATION_UNSETTLED", "This file's costing is not approved yet.", 422, { dossier_id: "file-1", cause: "COSTING_NOT_APPROVED", costing_id: "c-1" } as never);
    await behindTheDots();
    await userEvent.click(screen.getByRole("menuitem", { name: "Create Invoice Draft" }));
    const said = await screen.findByRole("dialog", { name: "Create Invoice Draft" });
    expect(within(said).getByText("This file cannot be invoiced yet")).toBeInTheDocument();
    expect(within(said).getByRole("link", { name: "Open Its Costing" })).toHaveAttribute("href", "/costing/costing/c-1");
    expect(screen.queryByText("Invoice draft created")).toBeNull();
  });

  it("read by a role that changes nothing, it can still be opened and printed", async () => {
    editorAt(quotation(), {}, null, { "MOD-27": ["read"] });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(offered()).toEqual(["View", "Quotation actions"]);
    expect(await behindTheDots()).toEqual(["Download PDF", "Print"]);
  });

  it("View saves what was typed first, then opens the paper", async () => {
    editorAt(quotation(), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    typeAPrice();
    routes.current[`PATCH /quotations/${ID}`] = quotation();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    await waitFor(() => expect(at()).toBe(`/documents/QUOTATION/${ID}?title=QT-2026-001`));
    expect(writes(`/quotations/${ID}`)).toHaveLength(1);
  });

  it("approved and changed since, nothing takes the approval off by surprise: it says to save first", async () => {
    editorAt(quotation({ approval_state: "APPROVED" }), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    typeAPrice();
    for (const name of ["Send", "View"]) fireEvent.click(screen.getByRole("button", { name }));
    expect((await screen.findAllByText("Save the worksheet first. A change after approval is approved again.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(at()).toBeUndefined();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  // QUO-11: the green line stayed while an approved price was being changed, and the page then said only "Saved".
  it("approved, a price being changed says before and after saving that the approval comes off", async () => {
    editorAt(quotation({ approval_state: "APPROVED", our_signature: { name: "Ada Test", title: null, signed_at: "2026-12-26T10:00:00Z" } }), {}, "LINE");
    expect(await screen.findByText("Approved and signed.")).toBeInTheDocument();
    typeAPrice();
    expect(await screen.findByText("Saving takes the approval off.")).toBeInTheDocument();
    expect(screen.getByText(/it is a draft again, to be approved once more\. Our signature comes off it too\./)).toBeInTheDocument();
    expect(screen.queryByText("Approved and signed.")).toBeNull();
    routes.current[`PATCH /quotations/${ID}`] = quotation({ approval_state: null });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Change It" }));
    expect(await screen.findByText("Saved. The approval is off: send it for approval once more.")).toBeInTheDocument();
    expect(screen.queryByText("Saving takes the approval off.")).toBeNull();
    // Typed again: what it says of the last save is over.
    fireEvent.change(screen.getByLabelText("Unit price of Road haulage"), { target: { value: "1200000" } });
    expect(await screen.findByText("Not saved yet")).toBeInTheDocument();
  });

  it("says why it was declined in the reader's words, with what the client wrote", async () => {
    editorAt(quotation({ status: "REJECTED", decline_reason: "Le prix est trop élevé: 10 %", decline: { label_en: "The price is too high", label_fr: "Le prix est trop élevé", note: "10 %" } }));
    expect(await screen.findByText("The price is too high: 10 %")).toBeInTheDocument();
  });

  it("a draft nobody had approved is saved, and that is all there is to say", async () => {
    editorAt(quotation(), {}, "LINE");
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    typeAPrice();
    expect(screen.queryByText("Saving takes the approval off.")).toBeNull();
    routes.current[`PATCH /quotations/${ID}`] = quotation();
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("a new version names the quotation it replaces, and opens it", async () => {
    editorAt(quotation({ doc_number: null, version: 3, supersedes_id: "q-before", replaces: { quotation_id: "q-before", doc_number: "QT-2026-001", version: 2 } }));
    expect(await screen.findByRole("link", { name: "Replaces QT-2026-001 v2" })).toHaveAttribute("href", "/sales/quotations/q-before");
  });

  it("with no line yet, Send for Approval says what is missing instead of being dead", async () => {
    editorAt(quotation({ lines: [] }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    fireEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    expect(await screen.findByText("Add at least one line before sending this quotation for approval.")).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("reads without a fault to a screen reader", async () => {
    const { container } = editorAt(quotation({ approval_state: "PENDING", approval: waits({ may_decide: true }), costing: { costing_id: "c1", doc_number: "CST-2026-004", status: "APPROVED", notes: "Crane booked twice." } }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("the language switch in the header", () => {
  const segment = (name: string) => within(screen.getByRole("radiogroup", { name: "Language" })).getByRole("radio", { name });
  const why = () => screen.queryByRole("button", { name: "About the language" });

  it("changes a draft's language, and has nothing to explain", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(why()).toBeNull();
    routes.current[`PATCH /quotations/${ID}`] = quotation({ language: "FR" });
    fireEvent.click(segment("FR"));
    await waitFor(() => expect(writes(`/quotations/${ID}`)).toHaveLength(1));
    expect(writes(`/quotations/${ID}`)[0].body).toEqual({ language: "FR" });
  });

  /* Meeting of 31/12/2026: an approved quotation lost its approval in one press. */
  const APPROVED = { approval_state: "APPROVED", our_signature: null, client_signature: null, awaits_our_signature: false };
  const AGAIN = "The quotation is a draft again. Send it for approval once more.";

  it("asks before it takes the approval off, and says so afterwards", async () => {
    editorAt(quotation(APPROVED));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    fireEvent.click(segment("FR"));
    const ask = await screen.findByRole("dialog", { name: "Change the language?" });
    expect(ask).toHaveTextContent("This quotation is approved. Changing its language makes it a draft again, to be approved once more.");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep It as Approved" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(`/quotations/${ID}`)).toHaveLength(0);
    expect(segment("EN")).toHaveAttribute("aria-checked", "true");

    routes.current[`PATCH /quotations/${ID}`] = quotation({ language: "FR", approval_state: null });
    fireEvent.click(segment("FR"));
    fireEvent.click(await screen.findByRole("button", { name: "Change It" }));
    expect(await screen.findByText(AGAIN)).toBeInTheDocument();
    expect(writes(`/quotations/${ID}`).map((w) => w.body)).toEqual([{ language: "FR" }]);
  });

  it("so does another currency, whose message says both things", async () => {
    editorAt(quotation({ ...APPROVED, our_signature: { name: "Ada Test", title: null, signed_at: "2026-12-26T10:00:00Z" } }), CURRENCIES);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await untilOffered(screen.getByLabelText("Currency"), "EUR (Euro)");
    routes.current[`PATCH /quotations/${ID}`] = quotation({ currency: "EUR", approval_state: null });
    choose(screen.getByLabelText("Currency"), "EUR (Euro)");
    const ask = await screen.findByRole("dialog", { name: "Change the currency?" });
    expect(ask).toHaveTextContent("to be approved once more. Our signature comes off it too.");
    fireEvent.click(within(ask).getByRole("button", { name: "Change It" }));
    expect(await screen.findByText(`Now in EUR. Every figure stays as you typed it. Nothing was converted. ${AGAIN}`)).toBeInTheDocument();
  });

  it("and a note typed in passing, which goes back to what it was when the approval is kept", async () => {
    editorAt(quotation({ ...APPROVED, notes: "As agreed." }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const notes = () => screen.getByRole("textbox", { name: /^Notes/ });
    fireEvent.change(notes(), { target: { value: "Something else." } });
    fireEvent.blur(notes());
    const ask = await screen.findByRole("dialog", { name: "Change this quotation?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep It as Approved" }));
    await waitFor(() => expect(notes()).toHaveValue("As agreed."));
    expect(writes(`/quotations/${ID}`)).toHaveLength(0);
  });

  const ENGLISH_ONLY = { "/document-templates/languages": { types: { QUOTATION: ["en"] }, families: {} } };

  it("is not there when the company's quotations are in one language (LAN-01)", async () => {
    editorAt(quotation(), ENGLISH_ONLY);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Language" })).toBeNull());
  });

  it("stays on a draft begun in the other one, so it can be moved", async () => {
    editorAt(quotation({ language: "FR" }), ENGLISH_ONLY);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    await waitFor(() => expect(segment("EN")).toBeEnabled());
  });

  it.each([
    ["sent", { status: "SENT", sent_at: "2026-11-10T09:00:00Z" }, undefined, "The language is fixed once the quotation is sent."],
    ["invoiced", { status: "CONVERTED", sent_at: "2026-11-10T09:00:00Z" }, undefined, "The language is fixed once the quotation is sent."],
    ["waiting for approval", { approval_state: "PENDING" }, undefined, "The language is fixed while the quotation waits for approval."],
    ["read by a role that cannot edit", {}, { "MOD-27": ["read"] }, "Your role can read this quotation but not change its language."],
  ])("%s: the other language is disabled and the reason is beside it", async (_state, over, rights, reason) => {
    editorAt(quotation(over), {}, null, rights as Rights | undefined);
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(segment("EN")).toBeChecked();
    expect(segment("EN")).toBeEnabled();
    expect(segment("FR")).toBeDisabled();
    expect(why()).toHaveAccessibleDescription(reason);
    fireEvent.click(segment("FR"));
    fireEvent.keyDown(segment("EN"), { key: "ArrowRight" });
    expect(writes(`/quotations/${ID}`)).toHaveLength(0);
  });
});

/* ═══════════════════════════════ New Quotation ══════════════════════════ */

describe("New Quotation for a prospect", () => {
  it("makes the draft from the company row and opens the editor", async () => {
    routes.current = {
      "/leads/l1/360": {
        lead: { lead_id: "l1", company_name: "Cimencam", status: "OPEN", is_client: false, client_id: null },
        next_step: { task_id: "t1", action: "Call back", due_at: "2026-12-03T08:00:00Z" },
        next_step_required: true,
        counts: { activity: 0, requests: 0, quotations: 0 },
        activity: [],
        requests: [],
        quotations: [],
        kpis: { money_visible: true },
        client: null,
      },
      "POST /quotations": quotation({ quotation_id: NEXT }),
    };
    renderScreen(
      <Routes>
        <Route path="/sales/leads/:leadId" element={<LeadRecordView leadId="l1" />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: "/sales/leads/l1" },
    );
    // New Quotation lives behind the record's ⋯ menu: the header keeps one
    // main button (the Next Move) and the composer icon.
    await userEvent.click(await screen.findByRole("button", { name: "Company Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "New Quotation" }));
    await waitFor(() => expect(writes("/quotations")).toHaveLength(1));
    expect(writes("/quotations")[0].body).toEqual({ lead_id: "l1", client_id: null, quote_request_id: null });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/sales/quotations/${NEXT}`));
  });
});

/* ═══════════════════════════════ old links ══════════════════════════════ */

describe("old links open the editor", () => {
  it("`?focus=<id>` on the list opens that quotation's editor", async () => {
    renderScreen(
      <Routes>
        <Route path="/sales/quotations" element={<QuotationsPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: `/sales/quotations?focus=${ID}` },
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/sales/quotations/${ID}`));
  });

  it("a proposal's link opens the quotation it became", async () => {
    routes.current = { "/quotations": [{ quotation_id: ID }] };
    renderScreen(
      <Routes>
        <Route path="/sales/proposals/:proposalId" element={<ProposalLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: "/sales/proposals/p1" },
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/sales/quotations/${ID}`));
    expect(calls.some((c) => c.path.includes("source_proposal_id=p1"))).toBe(true);
  });

  it("a proposal with no quotation lands on the list", async () => {
    routes.current = { "/quotations": [] };
    renderScreen(
      <Routes>
        <Route path="/sales/proposals/:proposalId" element={<ProposalLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: "/sales/proposals/p9" },
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/sales/quotations"));
  });

  it("notification refs for a quotation and an old proposal resolve through the shared route map", () => {
    expect(entityRoute.urlFor(`quotation:${ID}`)).toBe(`/sales/quotations/${ID}`);
    expect(entityRoute.urlFor("proposal:p1")).toBe("/sales/proposals/p1");
  });
});

/* ═══════════════════════════ approved and signed (QUO-7) ═══════════════ */

describe("our signature on it", () => {
  const OURS = { name: "Ada Test", title: "General Manager", signed_at: "2026-12-26T10:00:00Z" };

  test("approved and signed, it says who signed, what a change does, and offers Send", async () => {
    editorAt(quotation({ approval_state: "APPROVED", our_signature: OURS, client_signature: null, awaits_our_signature: false }));
    expect(await screen.findByText("Approved and signed.")).toBeInTheDocument();
    expect(screen.getByText(/A change takes the approval and the signature off/)).toBeInTheDocument();
    expect(screen.getByText("Ada Test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign" })).toBeNull();
  });

  test("approved and not signed, the next step is to sign it, not to send it", async () => {
    editorAt(quotation({ approval_state: "APPROVED", our_signature: null, client_signature: null, awaits_our_signature: true }));
    expect(await screen.findByRole("button", { name: "Sign" })).toBeInTheDocument();
    expect(screen.getByText("It waits for our signature before it can go to the client.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  test("somebody who may not sign for the company is not offered it", async () => {
    editorAt(quotation({ approval_state: "APPROVED", awaits_our_signature: true }), {}, null, { "MOD-27": ["read", "edit", "approve"] });
    expect(await screen.findByText("It waits for our signature before it can go to the client.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign" })).toBeNull();
  });

  test("accepted by an order or an email, the client's side says who accepted", async () => {
    editorAt(quotation({ status: "ACCEPTED", our_signature: OURS, client_signature: null, answered_by_name: "Awa Client", answered_at: "2026-12-27T10:00:00Z" }));
    await screen.findByText("Ada Test");
    expect(screen.getAllByText(/Awa Client/).length).toBeGreaterThan(1);
  });

  test("a company that signs nothing in the app sees no signatures", async () => {
    editorAt(quotation({ approval_state: "APPROVED", our_signature: null, client_signature: null, awaits_our_signature: false }));
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByText("Signatures")).toBeNull();
  });
});
