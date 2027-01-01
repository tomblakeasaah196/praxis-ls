/**
 * A costing an approver sent back (owner's costing session, 26/12/2026).
 *
 * A rejection used to leave a sheet nobody could open again. It returns to its
 * author now, and every screen that shows it has to say so: the sheet with the
 * reason on top, the list among those to correct, the queue Operations work
 * from, and the request Sales follow.
 */
import i18n from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: unknown };
const calls: Call[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const answer = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method || "GET", body: o.body });
    const bare = path.split("?")[0];
    const key = Object.keys(routes.current).filter((k) => bare === k || bare.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
    return key ? routes.current[key] : [];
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
import { CostingRequestsPage } from "./costing-requests";
import { RequestSheet } from "@/features/sales/request-sheet";
import type { CostingRequest } from "@/lib/costing-request-api";

const WHY = "The haulage is last year's rate.\nUse 350,000.";
const RETURN = { at: "2026-12-24T09:05:00Z", by_name: "Diane Mbarga", reason: WHY };
const SHEET = {
  costing_id: "c-1", doc_number: "CST-2026-0050", dossier_id: null, status: "DRAFT", currency: "XAF", exchange_rate_to_xaf: 1,
  correctable: true, returns: [RETURN], sent_back: RETURN, created_at: "2026-12-20T09:00:00Z",
  lines: [{ costing_line_id: "l-1", dictionary_item_id: "di-1", label: "Haulage", item_code: "#E025", qty: 1, unit_cost: 500_000, is_disbursement: false, tax_code_id: null, line_no: 1 }],
  request: { quote_request_id: "q1", company_name: "Acme", service_type_id: "st-1", service_name_en: "Haulage" },
  costing_request: { costing_request_id: "cr1", status: "IN_PROGRESS", cancelled_at: null, request_stage: "CONTACTED" },
};
const ASK = {
  costing_request_id: "cr1", quote_request_id: "q1", lead_id: "l1", status: "IN_PROGRESS", costing_id: "c-1", costing_doc_number: "CST-2026-0050",
  costing_sent_back_at: RETURN.at, costing_sent_back_by_name: RETURN.by_name, costing_sent_back_reason: WHY, due_at: "2099-01-05T16:00:00Z", created_at: "2026-12-20T09:00:00Z", public_ref: "SQ-1", company_name: "Acme", watchers: [],
};
/** The same ask as its own page answers it: with what Sales chose, and the papers. */
const ASK_IN_FULL = { ...ASK, file: { facts: [], covers: [] }, documents: [] };
const REQUEST = { quote_request_id: "q1", lead_id: "l1", lead_company_name: "Acme", public_ref: "SQ-1", stage: "CONTACTED", intake_channel: "WEBSITE" };

const sheet = (over: Record<string, unknown> = {}) => {
  routes.current = { "/costings/c-1": { ...SHEET, ...over }, "/costings/validators": [{ user_id: "u-2", full_name: "Jean Mballa" }], "/costing-requests/cr1": ASK_IN_FULL };
  return renderScreen(<CostingSheet360Page />, { path: "/costing/costing/c-1", pattern: "/costing/costing/:costingId" });
};
const posted = (suffix: string) => calls.filter((c) => c.method !== "GET" && c.path.endsWith(suffix));

beforeEach(() => { calls.length = 0; });
afterEach(async () => { vi.unstubAllGlobals(); await i18n.changeLanguage("en"); });

describe("the costing sheet", () => {
  it("says who sent it back and why, on top, and opens to be corrected", async () => {
    sheet();
    const note = (await screen.findByText(/Diane Mbarga sent this costing back/)).closest("[role=status]")!;
    expect(note).toHaveTextContent("Use 350,000.");
    expect(note).toHaveTextContent("Correct it, then submit it for approval again.");
    expect(screen.getAllByText("Sent Back").length).toBeGreaterThan(1);
    // The lines are drawn one moment after the note.
    expect(await screen.findByLabelText(/Unit cost, Haulage/)).toBeEnabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeEnabled());
    expect(await axe(note)).toHaveNoViolations();
  });

  it("keeps the rejection and its reason in the Trail once approved, in the order it happened", async () => {
    sheet({ status: "APPROVED_LOCKED", correctable: false, sent_back: null, approver_id: "u-9", approved_by_name: "Awa Njoya", approved_at: "2026-12-26T10:00:00Z" });
    await screen.findByText("Trail");
    const reason = screen.getByText(/Use 350,000/);
    const trail = reason.closest("dl")!;
    expect(within(trail).getAllByRole("term").map((e) => e.textContent)).toEqual(["Sent Back", "Approved"]);
    expect(trail).toHaveTextContent(/Diane Mbarga.*Awa Njoya/);
    expect(await axe(trail)).toHaveNoViolations();
    expect(screen.queryByText(/sent this costing back/)).toBeNull();
  });

  it("asks why before it sends one back, and the reason goes with it", async () => {
    sheet({ status: "SUBMITTED_FOR_APPROVAL", correctable: false, sent_back: null, returns: [], approval: { approval_task_id: "t-9", on_record: true, waits_for: null, may_decide: false, can_override: false } });
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent("They read your reason, correct it and submit it again.");
    const why = within(ask).getByLabelText(/Reason/);
    fireEvent.change(why, { target: { value: "no" } });
    fireEvent.blur(why);
    expect(await within(ask).findByText("Say what to correct.")).toBeInTheDocument();
    expect(within(ask).getByRole("button", { name: "Reject Costing" })).toBeDisabled();
    fireEvent.change(why, { target: { value: "Add the toll." } });
    fireEvent.click(within(ask).getByRole("button", { name: "Reject Costing" }));
    await waitFor(() => expect(posted("/costings/c-1/status").map((c) => c.body)).toEqual([{ to: "REJECT", reason: "Add the toll." }]));
  });

  it("says when nobody waits for the price any more", async () => {
    sheet({ costing_request: { ...SHEET.costing_request, status: "CANCELLED", cancelled_at: "2026-12-25T10:00:00Z" } });
    expect(await screen.findByText(/^Sales withdrew this request on .*2026\. There is nothing left to price\.$/)).toBeInTheDocument();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    sheet();
    const note = (await screen.findByText(/Diane Mbarga a renvoyé ce chiffrage/)).closest("[role=status]")!;
    expect(note).toHaveTextContent("Corrigez-le, puis soumettez-le de nouveau pour approbation.");
    expect(screen.getAllByText("Renvoyé").length).toBeGreaterThan(1);
  });

  it("opens on a phone with the reason in sight", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    routes.current = { "/costings": [{ costing_id: "c-1", doc_number: "CST-2026-0050", status: "DRAFT", sent_back_at: RETURN.at }], "/costings/kpis": { total: 1 }, "/costings/c-1": SHEET, "/costing-requests/cr1": ASK_IN_FULL };
    renderScreen(<CostingPage />, { path: "/costing/costing?focus=c-1", pattern: "/costing/costing" });
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Diane Mbarga sent this costing back/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Submit for Approval" })).toBeInTheDocument();
  });
});

describe("the costing list", () => {
  it("shows the one to correct as Sent Back, and lists only those on request", async () => {
    routes.current = { "/costings": [{ costing_id: "c-1", doc_number: "CST-2026-0050", status: "DRAFT", sent_back_at: RETURN.at }], "/costings/kpis": { total: 1 } };
    renderScreen(<CostingPage />, { path: "/costing/costing", pattern: "/costing/costing" });
    expect((await screen.findAllByText("CST-2026-0050")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Sent Back").length).toBeGreaterThan(1);
    expect(screen.queryByRole("radio", { name: "Rejected" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Sent Back" }));
    await waitFor(() => expect(calls.some((c) => c.path.startsWith("/costings?") && c.path.includes("status=SENT_BACK"))).toBe(true));
  });
});

describe("the queue Operations work from", () => {
  const queue = (ask: Record<string, unknown> = {}) => {
    routes.current = { "/costing-requests": [{ ...ASK, ...ask }], "/costing-requests/cr1": { ...ASK_IN_FULL, ...ask }, "/costing-requests/officers": [] };
    renderScreen(<CostingRequestsPage />, { path: "/costing/requests?focus=cr1" });
    return screen.findByRole("dialog");
  };

  it("names the ask Sent Back, says who and why, and what to do", async () => {
    const dialog = await queue();
    expect(await within(dialog).findByText(/^Diane Mbarga sent the costing back on 24 Dec 2026$/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Use 350,000\./)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Open it, correct it, then submit it for approval again.");
    expect(within(dialog).getByText("Sent Back")).toBeInTheDocument();
  });

  it("sends them to the costing for the reason when none was kept", async () => {
    const dialog = await queue({ costing_sent_back_by_name: null, costing_sent_back_reason: null });
    expect(await within(dialog).findByText(/^An approver sent the costing back on /)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Open it to read why, correct it, then submit it for approval again.");
  });
});

describe("the request Sales follow", () => {
  const open = (ask: Record<string, unknown> = {}) => {
    routes.current = { "/quote-requests/q1": REQUEST, "/costing-requests/cr1/cancel": { status: "CANCELLED" } };
    const onChanged = vi.fn();
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={onChanged} asks={[{ ...ASK, ...ask } as unknown as CostingRequest]} />);
    return onChanged;
  };

  it("says who sent it back and why, that it is being corrected, and offers nothing to ask twice", async () => {
    open();
    const note = (await screen.findByText(/^Diane Mbarga sent the costing back on 24 Dec 2026$/)).closest("[role=status]")!;
    expect(note).toHaveTextContent("The haulage is last year's rate.");
    expect(note).toHaveTextContent("Use 350,000.");
    expect(await axe(note)).toHaveNoViolations();
    expect(screen.getByText("Operations are correcting it. The price comes to you once it is approved.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Costing" })).toBeNull();
  });

  it("can be withdrawn while it is priced, after one question", async () => {
    const onChanged = open();
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw Costing Request" }));
    expect(await screen.findByText("Withdraw the costing request?")).toBeInTheDocument();
    expect(posted("/cancel")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw Request" }));
    await waitFor(() => expect(posted("/costing-requests/cr1/cancel")).toHaveLength(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("offers no withdrawal once the price is there", async () => {
    open({ status: "PRICED", costing_sent_back_at: null });
    expect(await screen.findByText("Priced")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw Costing Request" })).toBeNull();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    open();
    expect(await screen.findByText(/^Diane Mbarga a renvoyé le chiffrage le 24 déc\. 2026$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retirer la demande de chiffrage" })).toBeInTheDocument();
  });
});
