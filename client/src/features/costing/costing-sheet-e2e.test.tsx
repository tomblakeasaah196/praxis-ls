/**
 * The costing sheet, as the end-to-end test of 17/12/2026 found it.
 *
 * E2E-01  a sheet saved straight after Suggest Charges was refused with
 *         "Lines: expected number, received string": the tax code's rate
 *         arrives as text and was sent on as text.
 * E2E-02  no validator and no Validate step: Submit for Approval puts the
 *         costing into the approval chain, the sheet says whom it waits on and
 *         links to Approvals, and Send to Sales / Create Quotation wait for
 *         the approval.
 * E2E-07  the supplier's VAT on a disbursement is said in words, the Suggest
 *         dialog says what the lines will carry, and "(PT)" is gone.
 * E2E-10  the VAT shown back is exactly the code chosen ("No VAT" is not
 *         the export rate, though both are 0%).
 * E2E-33  numbers in the house format, and a header total that follows the
 *         lines as they are typed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf, untilOffered } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

// Every request the screen makes, with its options, so a test can read the
// body that was SENT (the harness answers from fixtures and ignores bodies).
const rec = vi.hoisted(() => ({ calls: [] as { path: string; opts?: { method?: string; body?: unknown } }[] }));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      rec.calls.push({ path, opts });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CostingSheet360Page } from "./costing-sheet-360";

const ID = "c-1";

// Rates as TEXT, the way Postgres numerics reach the client.
const TAX_ROUTES = {
  "/tax-jurisdictions": [{ jurisdiction_id: "j-cm", code: "CM", name: "Cameroon" }],
  "/tax-jurisdictions/j-cm/codes": [
    { tax_code_id: "tc-std", code: "TVA_STD", rate_percent: "19.2500", kind: "VAT" },
    { tax_code_id: "tc-exp", code: "TVA_EXPORT", rate_percent: "0.0000", kind: "VAT" },
  ],
};

const OCEAN = {
  costing_line_id: "l-1",
  dictionary_item_id: "di-ocean",
  label: "Ocean Freight",
  item_code: "#E014",
  qty: "2.0000",
  unit_cost: "4500000.0000",
  is_disbursement: false,
  tax_code_id: "tc-std",
  tax_rate_percent: "19.2500",
  line_no: 1,
};

const CUSTOMS = {
  costing_line_id: "l-2",
  dictionary_item_id: "di-customs",
  label: "Customs Duties",
  item_code: "#D001",
  qty: "1.0000",
  unit_cost: "100000.0000",
  is_disbursement: true,
  upstream_vat_amount: "0.00",
  upstream_vat_rate_percent: "0.0000",
  upstream_vat_tax_code_id: null,
  line_no: 2,
};

const SHEET = {
  costing_id: ID,
  doc_number: "CST-2026-0050",
  dossier_id: "d-1",
  status: "DRAFT",
  currency: "XAF",
  exchange_rate_to_xaf: 1,
  remarks: null,
  created_at: "2026-12-17T09:00:00Z",
  lines: [OCEAN, CUSTOMS],
  file: {
    dossier_id: "d-1",
    ref: "SLAS-2026-0050",
    client_name: "Example Services",
    service_type_id: "st-1",
    service_type_key: "SEA_FREIGHT_IMPORT",
    service_name_en: "Sea Freight Import",
  },
  containers: [],
  shipment_details: null,
  amendment: null,
};

const SUGGESTION = {
  file: {
    dossier_id: "d-1",
    ref: "SLAS-2026-0050",
    service_type_key: "SEA_FREIGHT_IMPORT",
    service_name_en: "Sea Freight Import",
    rate_provider_name: null,
    containers: [],
  },
  tier: "FULL",
  bands: [
    {
      tier: "BASIC",
      lines: [
        {
          dictionary_item_id: "di-thc",
          item_code: "#D030",
          label: "Terminal Handling",
          is_disbursement: true,
          is_billable: true,
          disbursement_vat_transparent: true,
          tax_code_id: null,
          tax_code: null,
          tax_rate_percent: null,
          tier: "BASIC",
          container_type_ref_id: null,
          container_type_code: null,
          container_type_label: null,
          qty: 1,
          qty_basis: "DEFAULT",
          unit_cost: 254866,
          price_source: "CATALOGUE_DEFAULT",
          price_note: null,
        },
        {
          dictionary_item_id: "di-agency",
          item_code: "#R010",
          label: "Agency Fee",
          is_disbursement: false,
          is_billable: true,
          disbursement_vat_transparent: false,
          tax_code_id: "tc-std",
          tax_code: "TVA_STD",
          tax_rate_percent: "19.2500",
          tier: "BASIC",
          container_type_ref_id: null,
          container_type_code: null,
          container_type_label: null,
          qty: 1,
          qty_basis: "DEFAULT",
          unit_cost: 50000,
          price_source: "CATALOGUE_DEFAULT",
          price_note: null,
        },
      ],
    },
  ],
  counts: { total: 2, priced: 2, needs_price: 0, needs_quantity: 0, disbursements: 1 },
  // The entity's own default is missing: the dialog used to say "No VAT
  // offered" here, while the sheet gave every line TVA_STD.
  defaults: { tax_code_id: null, tax_code: null, tax_rate_percent: null, vat_regime: null, priced_on: "2026-12-17" },
};

const render = (sheet: Record<string, unknown> = SHEET) =>
  renderScreen(<CostingSheet360Page />, {
    path: `/costing/costing/${ID}`,
    pattern: "/costing/costing/:costingId",
    routes: {
      [`/costings/${ID}`]: sheet,
      "/costings/suggest": SUGGESTION,
      ...TAX_ROUTES,
    },
  });

/** Wait until the tax codes have loaded into the line's VAT box. */
const codesLoaded = async () =>
  untilOffered(await screen.findByLabelText(/VAT code, Ocean Freight/), "VAT 0% (Exports)");

afterEach(() => {
  rec.calls.length = 0;
  localStorage.clear();
});

describe("E2E-01: a sheet saves straight after Suggest Charges", () => {
  it("sends every rate as a number, with the code it was picked as", async () => {
    const user = userEvent.setup();
    render({ ...SHEET, lines: [] });
    await screen.findByText("CST-2026-0050");
    await user.click((await screen.findAllByRole("button", { name: "Suggest Charges" }))[0]);
    // E2E-07: the dialog says the VAT each line WILL carry, worked out by the
    // same rule the import uses, and no longer claims "No VAT offered".
    expect(await screen.findByText("Supplier VAT 19.25%")).toBeInTheDocument();
    expect(screen.getByText("VAT 19.25%")).toBeInTheDocument();
    expect(screen.queryByText(/No VAT offered/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 2 Lines" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Costing saved")).toBeInTheDocument();
    const patch = rec.calls.find((c) => c.path === `/costings/${ID}` && c.opts?.method === "PATCH");
    const lines = (patch?.opts?.body as { lines: Record<string, unknown>[] }).lines;
    const thc = lines.find((l) => l.dictionary_item_id === "di-thc")!;
    expect(thc.upstream_vat_rate_percent).toBe(19.25);
    expect(typeof thc.upstream_vat_rate_percent).toBe("number");
    expect(thc.upstream_vat_tax_code_id).toBe("tc-std");
    // Whole francs (E2E-83): 49,061.71 is not an amount anybody can pay.
    expect(thc.upstream_vat_amount).toBe(49_062);
    for (const l of lines) {
      expect(typeof l.qty).toBe("number");
      expect(typeof l.unit_cost).toBe("number");
    }
  });
});

describe("E2E-10: the VAT shown back is the code chosen", () => {
  it("a disbursement saved with No VAT reloads as No VAT, not as an export", async () => {
    render();
    await codesLoaded();
    expect(screen.getByLabelText(/VAT rate, Customs Duties/)).toHaveAttribute("value", "none");
  });

  it("a disbursement saved at the export rate reloads at the export rate", async () => {
    render({ ...SHEET, lines: [OCEAN, { ...CUSTOMS, upstream_vat_tax_code_id: "tc-exp" }] });
    await codesLoaded();
    expect(screen.getByLabelText(/VAT rate, Customs Duties/)).toHaveAttribute("value", "tc-exp");
  });

  it("picking a code sends that code", async () => {
    const user = userEvent.setup();
    render();
    await codesLoaded();
    choose(screen.getByLabelText(/VAT rate, Customs Duties/), "VAT 19.25%");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Costing saved");
    const patch = rec.calls.find((c) => c.path === `/costings/${ID}` && c.opts?.method === "PATCH");
    const customs = (patch?.opts?.body as { lines: Record<string, unknown>[] }).lines[1];
    expect(customs.upstream_vat_tax_code_id).toBe("tc-std");
    expect(customs.upstream_vat_rate_percent).toBe(19.25);
  });

  it("says the rate in words, and never shows the code behind it (E2E-07)", async () => {
    render();
    await codesLoaded();
    // A service of ours: the rates it can be sold at. A supplier's zero rate is
    // "No VAT", said once.
    expect(optionsOf(screen.getByLabelText(/VAT code, Ocean Freight/))).toEqual(["No VAT", "VAT 19.25%", "VAT 0% (Exports)"]);
    const rates = optionsOf(screen.getByLabelText(/VAT rate, Customs Duties/));
    expect(rates.slice(0, 2)).toEqual(["No VAT", "VAT 19.25%"]);
    expect(rates.join(" ")).not.toContain("TVA_");
    expect(document.body.textContent).not.toContain("TVA_");
  });

  it("while pricing, every line shows its VAT as an amount under the rate chosen (owner, 23/12/2026)", async () => {
    render();
    await codesLoaded();
    const cell = (name: RegExp) => screen.getByLabelText(name).closest("td")!;
    expect(cell(/VAT code, Ocean Freight/)).toHaveTextContent(/1,732,500$/);
    expect(cell(/VAT rate, Customs Duties/)).toHaveTextContent(/Supplier VAT\s*0$/);
  });

  it("an approved sheet shows one VAT column: an amount and its words on every line", async () => {
    render({ ...SHEET, status: "APPROVED_LOCKED" });
    await screen.findByText("Approved");
    const rows = await screen.findAllByRole("row");
    const ocean = rows.find((r) => within(r).queryByText("Ocean Freight"))!;
    const customs = rows.find((r) => within(r).queryByText("Customs Duties"))!;
    await waitFor(() => expect(within(ocean).getByText("VAT 19.25%")).toBeInTheDocument());
    expect(within(ocean).getByText("1,732,500")).toBeInTheDocument();
    expect(within(customs).getByText("No VAT")).toBeInTheDocument();
    expect(within(customs).getAllByText("0").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/\(PT\)|—/);
  });
});

describe("E2E-02: Submit for Approval, straight into the chain", () => {
  it("a draft offers Submit for Approval, no validator, and no quotation yet", async () => {
    render();
    await screen.findByText("CST-2026-0050");
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeInTheDocument();
    expect(screen.queryByText("Validator")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Validate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create quotation/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send to Sales/i })).not.toBeInTheDocument();
  });

  it("submitting asks for no signature and sends SUBMIT_APPROVAL", async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText("CST-2026-0050");
    await user.click(screen.getByRole("button", { name: "Submit for Approval" }));
    expect(await screen.findByText("Submitted for approval")).toBeInTheDocument();
    const post = rec.calls.find((c) => c.path === `/costings/${ID}/status`);
    expect(post?.opts?.body).toEqual({ to: "SUBMIT_APPROVAL" });
  });

  it("in the chain, it says whom it waits on and links to Approvals, with no Approve button", async () => {
    render({
      ...SHEET,
      status: "SUBMITTED_FOR_APPROVAL",
      approval: { approval_task_id: "t-9", in_chain: true, role_name: "CEO", user_name: null },
    });
    expect(await screen.findAllByText("Waiting for CEO approval")).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "Open in Approvals" })).toHaveAttribute(
      "href",
      "/control/approvals?focus=t-9",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create quotation/i })).not.toBeInTheDocument();
  });

  it("with no chain configured, the decision is on the sheet", async () => {
    render({
      ...SHEET,
      status: "SUBMITTED_FOR_APPROVAL",
      approval: { approval_task_id: "t-9", in_chain: false, role_name: null, user_name: null },
    });
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getAllByText("Waiting for approval").length).toBeGreaterThan(0);
  });

  it("a costing the old flow left with a validator can be submitted on", async () => {
    render({ ...SHEET, status: "SUBMITTED_FOR_VALIDATION" });
    expect(await screen.findByText("Sent for validation before that step was retired")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeInTheDocument();
  });

  it("once approved, Create Quotation is offered", async () => {
    render({ ...SHEET, status: "APPROVED_LOCKED" });
    expect(await screen.findByRole("button", { name: /Create quotation/i })).toBeInTheDocument();
  });
});

describe("E2E-33: house number format, and a live total", () => {
  it("shows 4,500,000 and 1, never 4500000.0000 or 1.0000", async () => {
    render();
    await screen.findByText("CST-2026-0050");
    // The lines are drawn after the heading.
    expect(await screen.findByLabelText(/Unit cost, Ocean Freight/)).toHaveValue("4,500,000");
    expect(screen.getByLabelText(/Quantity, Customs Duties/)).toHaveValue("1");
    expect(document.body.textContent).not.toMatch(/\.0000/);
  });

  it("the header total follows the quantities as they are typed", async () => {
    const user = userEvent.setup();
    render();
    await codesLoaded();
    // 2 × 4,500,000 + 19.25% = 10,732,500; + 100,000 customs at No VAT.
    expect(await screen.findByText(/Total 10,832,500 XAF/)).toBeInTheDocument();
    const qty = screen.getByLabelText(/Quantity, Ocean Freight/);
    await user.clear(qty);
    await user.type(qty, "3");
    // 3 × 4,500,000 + 19.25% = 16,098,750; + 100,000.
    expect(await screen.findByText(/Total 16,198,750 XAF/)).toBeInTheDocument();
  });
});
