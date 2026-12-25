/**
 * The quotation worksheet and New Quotation (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md
 * §3.4; owner, 17/12/2026).
 *
 * What is pinned here, because none of it fails anywhere else when it breaks:
 *
 *   WORKSHEET      cost, price and margin on each line, the totals moving as a
 *                  price is typed; One Price spreads a family's price; the
 *                  save carries each line's cost and how each family prints.
 *   APPROVAL       a draft is sent for approval before it can be sent; while
 *                  it waits it is locked and offers Withdraw; a refusal shows
 *                  the approver's reason.
 *   ACTIONS        Send posts To, Cc, Subject and Message; Revise, Revoke and
 *                  Record Acceptance each ask first, and Record Acceptance
 *                  says it opens the operations file.
 *   NEW QUOTATION  a prospect gets one too: the draft is made from the company
 *                  row and the editor opens on it.
 *   OLD LINKS      `?focus=<id>` and a proposal's own link open the editor.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { Route, Routes, useLocation } from "react-router-dom";
import { entityRoute } from "@shared";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: unknown };
const calls: Call[] = [];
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
    return answer(path, method);
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (p: string) => ({ data: await tenant(p), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { QuotationEditorPage } from "./quotation-editor";
import { QuotationsPage } from "./quotations";
import { ProposalLinkPage } from "@/features/sales/old-links";
import { amount } from "@/lib/format";
import { LeadRecordView } from "@/features/sales/lead-360";

const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const NEXT = "1f0e0d0c-0b0a-4908-8706-050403020101";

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
      { quotation_line_id: "ql1", dictionary_item_id: null, label: "Road haulage", qty: 1, unit_cost: 800_000, unit_price: 1_000_000, is_disbursement: false, tax_code_id: null, client_heading: "Transport" },
      { quotation_line_id: "ql2", dictionary_item_id: null, label: "Handling", qty: 2, unit_cost: 50_000, unit_price: 50_000, is_disbursement: false, tax_code_id: null, client_heading: "Transport" },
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

function editorAt(q: Record<string, unknown>, more: Record<string, unknown> = {}) {
  routes.current = {
    ...more,
    [`/quotations/${ID}/preview`]: { html: "<p>Preview</p>", language: "EN" },
    [`/quotations/${ID}`]: q,
    "/leads/l1": { lead_id: "l1", email: "buyer@cimencam.cm" },
  };
  return renderScreen(
    <Routes>
      <Route path="/sales/quotations/:quotationId" element={<QuotationEditorPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { path: `/sales/quotations/${ID}` },
  );
}

const writes = (suffix: string) => calls.filter((c) => c.method !== "GET" && c.path.split("?")[0].endsWith(suffix));

beforeEach(() => {
  calls.length = 0;
  routes.current = {};
});

/* ═══════════════════════════════ the worksheet ══════════════════════════ */

const marginCell = () => screen.getByRole("row", { name: /Transport Total/ });

describe("the worksheet: cost, price and margin as you type", () => {
  it("shows each line's margin and the family's, and the margin moves the moment a price is typed", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    // 1,300,000 billed against 1,100,000 of cost: 200,000, 15.4 %.
    expect(within(marginCell()).getByText(/15[.,]4%/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Unit price of Road haulage"), { target: { value: "1100000" } });
    // 1,400,000 against 1,100,000: 300,000, 21.4 %; nothing saved yet.
    expect(within(marginCell()).getByText(/21[.,]4%/)).toBeInTheDocument();
    expect(writes(`/quotations/${ID}`)).toHaveLength(0);
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
  });

  it("One Price spreads the family's price over its services, disbursements kept at cost, and the save carries costs and the choice", async () => {
    editorAt(quotation());
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    choose(screen.getByLabelText("How Transport prints"), "PRICE");
    const price = screen.getByLabelText("Price of Transport");
    fireEvent.change(price, { target: { value: "1650000" } });
    fireEvent.blur(price);
    // 1,650,000 less 200,000 of port dues = 1,450,000 over the services by cost (800k : 100k).
    // The boxes read in the house format (E2E-33), and a franc has no cents (E2E-83).
    await waitFor(() => expect((screen.getByLabelText("Unit price of Road haulage") as HTMLInputElement).value).toBe("1,288,889"));
    // Paid for the client: it stays at its cost, and there is no price to type.
    expect(screen.queryByLabelText("Unit price of Port dues")).toBeNull();
    routes.current[`PATCH /quotations/${ID}`] = quotation();
    fireEvent.click(screen.getByRole("button", { name: "Save Worksheet" }));
    await waitFor(() => expect(writes(`/quotations/${ID}`)).toHaveLength(1));
    const body = writes(`/quotations/${ID}`)[0].body as { lines: { unit_cost: number | null; unit_price: number }[]; family_billing: Record<string, string> };
    expect(body.lines.map((l) => l.unit_cost)).toEqual([800_000, 50_000, 200_000]);
    expect(body.lines[2].unit_price).toBe(200_000);
    expect(Object.values(body.family_billing)).toEqual(["PRICE"]);
  });

  it("each line shows its VAT as an amount beside the rate chosen, 0 where there is none", async () => {
    const q = quotation();
    const [haulage, handling, dues] = q.lines;
    editorAt(
      { ...q, lines: [{ ...haulage, tax_code_id: "tc-std" }, { ...handling, tax_code_id: "tc-exp" }, dues] },
      {
        "/tax-jurisdictions": [{ jurisdiction_id: "j-cm", code: "CM", name: "Cameroon" }],
        "/tax-jurisdictions/j-cm/codes": [
          { tax_code_id: "tc-std", code: "TVA_STD", rate_percent: "19.2500", kind: "VAT" },
          { tax_code_id: "tc-exp", code: "TVA_EXPORT", rate_percent: "0.0000", kind: "VAT" },
        ],
      },
    );
    await untilOffered(await screen.findByLabelText("VAT on Handling"), "VAT 0% (Exports)");
    const row = (label: string) => screen.getByLabelText(label).closest("tr")!;
    expect(within(row("VAT on Road haulage")).getByText(amount(192_500, "XAF"))).toBeInTheDocument();
    expect(within(row("VAT on Handling")).getByText(amount(0, "XAF"))).toBeInTheDocument();
    // Paid for the client, it carries its supplier's VAT and never ours.
    expect(screen.queryByLabelText("VAT on Port dues")).toBeNull();
    expect(within(row("Supplier VAT on Port dues")).getByText(amount(0, "XAF"))).toBeInTheDocument();
  });

  it("a charge paid for the client is billed at its cost, supplier VAT included: the cost is the one figure typed", async () => {
    const q = quotation();
    editorAt({ ...q, lines: q.lines.map((l) => (l.is_disbursement ? { ...l, supplier_vat_amount: "38500.00" } : l)) });
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    const dues = () => screen.getByLabelText("Unit cost of Port dues").closest("tr")!;
    expect(within(dues()).getByText(amount(238_500, "XAF"))).toBeInTheDocument();
    expect(within(dues()).getByText("At Cost")).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    routes.current[`PATCH /quotations/${ID}`] = quotation({ approval_state: "APPROVED" });
    fireEvent.click(screen.getByRole("button", { name: "Save Worksheet" }));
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
    expect(screen.getByText("Waiting for approval.")).toBeInTheDocument();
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
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect((within(dialog).getByLabelText(/^To/) as HTMLInputElement).value).toBe("buyer@cimencam.cm"));
    fireEvent.change(within(dialog).getByLabelText(/^Cc/), { target: { value: "ops@cimencam.cm" } });
    fireEvent.change(within(dialog).getByLabelText(/^Message/), { target: { value: "As discussed." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(writes("/send")).toHaveLength(1));
    const body = writes("/send")[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ to: "buyer@cimencam.cm", cc: ["ops@cimencam.cm"], message: "As discussed.", language: "EN", follow_up: true });
    expect(body.output).toBeUndefined();
    expect(String(body.subject)).toContain("QT-2026-001");
    expect(String(body.subject)).toContain("Cimencam");
    expect(await screen.findByText(/Sent to buyer@cimencam.cm/)).toBeInTheDocument();
  });

  it("Revise asks first, then opens the new version", async () => {
    editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current["POST /quotations/" + ID + "/revise"] = quotation({ quotation_id: NEXT, version: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Quotation actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Revise" }));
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

  it("Record Acceptance names what it does before it does it", async () => {
    editorAt(quotation({ status: "SENT", share_active: true, sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    routes.current["POST /quotations/" + ID + "/accept"] = { quotation: quotation({ status: "ACCEPTED" }), invoice_id: null };
    await userEvent.click(screen.getByRole("button", { name: "Quotation actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Record Acceptance" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText(/Opens an operations file for Cimencam\. Makes Cimencam a client\./)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Record Acceptance" }));
    await waitFor(() => expect(writes("/accept")).toHaveLength(1));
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
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect((within(dialog).getByLabelText(/^To/) as HTMLInputElement).value).toBe("buyer@cimencam.cm"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Quotation" }));
    expect(await screen.findByText("TEST does not send emails or client links.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Link")).toBeNull();
  });

  it("a sent quotation is read only: no line editing", async () => {
    editorAt(quotation({ status: "SENT", sent_at: "2026-11-10T09:00:00Z" }));
    await screen.findByRole("heading", { name: /QT-2026-001/ });
    expect(screen.queryByRole("button", { name: "Save Worksheet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import From Costing" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send Again" })).toBeInTheDocument();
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
