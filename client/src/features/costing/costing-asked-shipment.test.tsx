/**
 * What a costing is priced for, before any operations file exists (owner's
 * costing session, 26/12/2026).
 *
 * The sheet named the request and nothing else: no route, no weight, no
 * containers, no delivery place, no note from Sales, no paper; and on a phone
 * not even the client. Whoever priced it kept going back to the queue. And the
 * list's Approved Total added every costing, drafts included.
 */
import i18n from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { ApiError } from "@/lib/api-client";
import { saveDraft } from "@/lib/form-draft";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const asked: string[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const answer = async (path: string) => {
    asked.push(path);
    const bare = path.split("?")[0];
    const key = Object.keys(routes.current).filter((k) => bare === k || bare.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
    const said = key ? routes.current[key] : [];
    if (said instanceof Error) throw said;
    return said;
  };
  return {
    ...actual,
    tenant: answer,
    tenantPaged: async (path: string) => ({ data: await answer(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CostingSheet360Page } from "./costing-sheet-360";
import { CostingPage } from "./pages";

const SHEET = {
  costing_id: "c-1", doc_number: "CST-2026-0050", dossier_id: null, status: "DRAFT", currency: "XAF", exchange_rate_to_xaf: 1, correctable: true, returns: [],
  created_at: "2026-12-20T09:00:00Z", totals: { total_ht: 500_000, total_vat: 0, total_ttc: 500_000 },
  lines: [{ costing_line_id: "l-1", dictionary_item_id: "di-1", label: "Haulage", item_code: "#E025", qty: 1, unit_cost: 500_000, is_disbursement: false, tax_code_id: null, line_no: 1 }],
  request: { quote_request_id: "q1", ref: "SQ-1", lead_id: "l1", client_name: "Acme Trading", service_type_id: "st-1", service_name_en: "Sea Freight Import", service_name_fr: "Fret maritime import" },
  costing_request: { costing_request_id: "cr1", status: "IN_PROGRESS", cancelled_at: null, request_stage: "CONTACTED" },
};
const ASK = {
  costing_request_id: "cr1", quote_request_id: "q1", lead_id: "l1", status: "IN_PROGRESS", costing_id: "c-1", due_at: "2099-01-05T16:00:00Z",
  created_at: "2026-12-20T09:00:00Z", public_ref: "SQ-1", company_name: "Acme Trading", requested_by_name: "Paul Ekambi", watchers: [],
  note: "They need it before the 5th.\nAsk for two rates.",
  origin_location: "Ningbo", destination_location: "Douala", delivery_location: "Yaoundé, Mvog-Mbi", incoterm: "DAP", estimated_weight: 900,
  containers_en: "2 × 40' HC", containers_fr: "2 × 40' HC",
  file: {
    facts: [
      { key: "pol", fact: "origin", label: "Port of Loading", value: "Shanghai", data_type: "GEO_PLACE" },
      { key: "gross_weight", fact: "weight", label: "Gross Weight", value: "12,500 kg", data_type: "NUMBER" },
      { key: "ready", fact: null, label: "Cargo Ready", value: "2099-01-20", data_type: "DATE" },
    ],
    covers: ["origin", "weight"],
  },
  documents: [{ doc_id: "d1", name: "packing-list.pdf", kind: "PRIMARY", document_kind: null, created_at: "2026-12-20T09:00:00Z" }],
};

const open = (over: Record<string, unknown> = {}, ask: unknown = ASK) => {
  routes.current = { "/costings/c-1": { ...SHEET, ...over }, "/costings/validators": [], "/costing-requests/cr1": ask };
  return renderScreen(<CostingSheet360Page />, { path: "/costing/costing/c-1", pattern: "/costing/costing/:costingId" });
};
/** The card that holds a text. */
const cardOf = (text: HTMLElement) => text.closest<HTMLElement>(".bg-card")!;

beforeEach(() => { asked.length = 0; });
afterEach(async () => { vi.unstubAllGlobals(); await i18n.changeLanguage("en"); });

describe("the shipment a costing is priced for, while no operations file exists", () => {
  it("shows what Sales chose, the client's own words for the rest, the note, the day and the papers", async () => {
    open();
    // One line for the route: the origin Sales corrected, the destination only the client gave.
    const panel = cardOf(await screen.findByText("Shanghai → Douala"));
    for (const text of ["Shipment", "12,500 kg", "Yaoundé, Mvog-Mbi", "DAP (Delivered at Place)", "2 × 40' HC", "20 Jan 2099", "Paul Ekambi"])
      expect(within(panel).getByText(text)).toBeInTheDocument();
    expect(panel).toHaveTextContent("Note From Sales");
    expect(panel).toHaveTextContent("Ask for two rates.");
    expect(within(panel).getByRole("button", { name: "packing-list.pdf" })).toBeInTheDocument();
    expect(panel.querySelector("time")).toHaveAttribute("dateTime", ASK.due_at);
    // Never two answers to one question.
    expect(panel).not.toHaveTextContent(/Ningbo|900/);
    expect(await axe(panel)).toHaveNoViolations();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    open();
    const panel = cardOf(await screen.findByText("Shanghai → Douala"));
    for (const text of ["Expédition", "Lieu de livraison", "Note des ventes", "Demandé par"]) expect(within(panel).getByText(text)).toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/costing-requests/cr1?lang=fr"))).toBe(true);
  });

  it("once the price went to Sales, no longer says when it is due, and says when it went", async () => {
    const sent = { priced_at: "2026-12-26T08:40:00Z", priced_by_name: "Serge Tchoua" };
    open({ status: "APPROVED_LOCKED", correctable: false, costing_request: { ...SHEET.costing_request, status: "PRICED", ...sent } }, { ...ASK, status: "PRICED", ...sent });
    const panel = cardOf(await screen.findByText("Shanghai → Douala"));
    expect(panel.querySelector("time")).toBeNull();
    expect(screen.getByText("Sent to Sales").closest("dl")).toHaveTextContent(/Sent to Sales\s*26 Dec 2026/);
  });

  it("leaves the sheet usable when the request cannot be read, and can be tried again", async () => {
    open({}, new ApiError("INTERNAL", "Something failed", 500));
    const again = await screen.findByRole("button", { name: "Try Again" });
    expect(screen.getByLabelText(/Unit cost, Haulage/)).toBeEnabled();
    routes.current["/costing-requests/cr1"] = ASK;
    fireEvent.click(again);
    expect(await screen.findByText("Shanghai → Douala")).toBeInTheDocument();
  });

  it("gives its place to the file's own details once there is one", async () => {
    open({ dossier_id: "d-1", file: { dossier_id: "d-1", ref: "OPS-1", client_name: "Acme Trading" }, request: null });
    expect(await screen.findByText("OPS-1 · Acme Trading")).toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/costing-requests/cr1"))).toBe(false);
  });

  it("says on a phone whom it is priced for, for what and how much", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    routes.current = { "/costings": [{ costing_id: "c-1", doc_number: "CST-2026-0050", status: "DRAFT" }], "/costings/kpis": { total: 1 }, "/costings/c-1": SHEET, "/costing-requests/cr1": ASK };
    renderScreen(<CostingPage />, { path: "/costing/costing?focus=c-1", pattern: "/costing/costing" });
    const dialog = await screen.findByRole("dialog");
    const head = cardOf(await within(dialog).findByRole("heading", { name: "Acme Trading" }));
    expect(await axe(head)).toHaveNoViolations();
    expect(head).toHaveTextContent(/Draft.*SQ-1.*Sea Freight Import · Total 500,000 XAF · Raised 20 Dec 2026/);
    expect(await within(dialog).findByText("Shanghai → Douala")).toBeInTheDocument();
  });
});

describe("the unsaved copy of a costing", () => {
  const keep = (lines: unknown[]) => saveDraft("costing:c-1", { lines, remarks: "", currency: "XAF", rateText: "1", familyOrder: null });
  afterEach(() => localStorage.clear());

  it("is not offered when it holds nothing", async () => {
    keep([]);
    open();
    await screen.findByText("Shanghai → Douala");
    expect(screen.queryByRole("button", { name: "Restore Them" })).toBeNull();
  });

  it("is offered when it holds a line", async () => {
    keep([{ dictionary_item_id: "di-1", label: "Haulage", qty: 2, unit_cost: 1 }]);
    open();
    expect(await screen.findByRole("button", { name: "Restore Them" })).toBeInTheDocument();
  });
});

describe("the costing list", () => {
  it("counts only what was approved in Approved Total", async () => {
    routes.current = { "/costings": [], "/costings/kpis": { total: 9, to_approve: 2, total_ttc_xaf: 329_107_784, approved_ttc_xaf: 314_849_942 } };
    renderScreen(<CostingPage />, { path: "/costing/costing", pattern: "/costing/costing" });
    await waitFor(() => expect(screen.getByText("314,849,942")).toBeInTheDocument());
    expect(screen.queryByText("329,107,784")).toBeNull();
  });
});
