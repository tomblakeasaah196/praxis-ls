/**
 * One credit note, on its own page, and the list it is opened from (APP-51).
 *
 * A note is submitted, answered and corrected on its page, and the refund of what
 * the client overpaid is asked for there, once the reader has said yes. The row
 * only opens it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { rowOffers } from "@/test/register-row";
import { pageOf, renderScreen, type RouteFixture } from "@/test/screen-harness";

const h = vi.hoisted(() => ({ submit: vi.fn(), post: vi.fn(), pay: vi.fn(), decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/finance-api", async (original) => ({ ...(await original<object>()), submitCreditNote: h.submit, postCreditNote: h.post }));
vi.mock("@/lib/costing-api", async (original) => ({ ...(await original<object>()), requestPayment: h.pay }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { CreditNote360Page } from "./credit-note-360";
import { CreditNotesPage } from "./credit-notes";

const ID = "eeeeeeee-1111-4111-8111-111111111111";
const INVOICE = "dddddddd-1111-4111-8111-111111111111";
const DRAFT = {
  invoice_id: ID, type: "CREDIT_NOTE", status: "DRAFT", doc_number: null as string | null, entity_id: "ent-1", company_name: "Demo Freight SARL", client_id: "c-1", client_name: "Example Imports",
  dossier_id: "file-1", dossier_ref: "FILE-2026-0001", reverses_invoice_id: INVOICE, original_number: "INV-2026-0012", original_total: "309250.00", currency: "XAF",
  total_ttc: 0, lines_ht: 20000 as number | null, invoice_date: "2026-12-30", refundable: 0, refund_requests: [] as object[], approval: null as object | null, refusal: null, needs_approval: true as boolean | null,
  lines: [{ label: "File Opening", line_ht: 20000, is_disbursement: false }],
};
const POSTED = { ...DRAFT, status: "POSTED_LOCKED", doc_number: "CN-2026-0002", lines_ht: null, needs_approval: null, service_ht: 20000, disbursement_total: 0, vat_total: 3850, total_ttc: 23850, entry_id: "je-1" };
const TOTALS = { totals: { subtotal_ht: 20000, disbursement_total: 0, tax_total: 3850, total: 23850 }, line_count: 1, missing: [], unnamed: [], books: null, credit: null, needs_approval: true };

const Here = () => <output aria-label="Here">{useLocation().pathname}</output>;
const at = () => screen.getByLabelText("Here").textContent;
const show = (ui: React.ReactElement, actions: string[], options: Parameters<typeof renderScreen>[1]) =>
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-51"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-51": actions } } as unknown as NavAccess,
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
      <Here />
    </ShellContext.Provider>,
    options,
  );
const page = (note: object = DRAFT, actions = ["view", "create", "edit"], totals: object = TOTALS) =>
  show(<CreditNote360Page />, actions, { path: `/billing/credit-notes/${ID}`, pattern: "/billing/credit-notes/:noteId", routes: { [`/credit-notes/${ID}`]: note, [`/credit-notes/${ID}/totals`]: totals } });
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  vi.clearAllMocks();
  h.submit.mockResolvedValue({});
  h.post.mockResolvedValue({});
  h.pay.mockResolvedValue({ doc_number: "PAY-2026-0009" });
});

describe("Credit note: its page", () => {
  it("names a draft by the invoice it takes from, and says what it will come to", async () => {
    const { container } = page();
    expect(await screen.findByRole("heading", { level: 1, name: "Credit Note for INV-2026-0012" })).toBeInTheDocument();
    expect(screen.getByText("A draft: it can still be corrected. It takes nothing off the invoice until it is approved.")).toBeInTheDocument();
    expect((await screen.findByText("Total TTC")).nextSibling).toHaveTextContent("23,850 XAF");
    expect(screen.getByRole("link", { name: /INV-2026-0012/ })).toHaveAttribute("href", `/billing/invoices/${INVOICE}`);
    expect(document.body).not.toHaveTextContent(/DRAFT/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is submitted from its main button, on the day its window asks", async () => {
    const user = userEvent.setup();
    page();
    await user.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const window = await dialog();
    await waitFor(() => expect(window.getByRole("button", { name: "Submit for Approval" })).toBeEnabled());
    await user.click(window.getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(ID, { entry_date: expect.any(String) }));
  });

  it("where nobody is asked, whoever approves invoices posts it, and nobody else is offered it", async () => {
    const direct = { ...DRAFT, needs_approval: false };
    const clerk = page(direct, ["view", "edit"], { ...TOTALS, needs_approval: false });
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit|Post/ })).toBeNull();
    clerk.unmount();
    const user = userEvent.setup();
    page(direct, ["view", "approve"], { ...TOTALS, needs_approval: false });
    await user.click(await screen.findByRole("button", { name: "Post" }));
    const window = await dialog();
    await user.click(await window.findByRole("button", { name: "Post Credit Note" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(ID, { entry_date: expect.any(String) }));
  });

  it("whoever it waits for approves or rejects it here", async () => {
    page({ ...DRAFT, status: "SUBMITTED_FOR_APPROVAL", needs_approval: null, approval: { approval_task_id: "t-1", waits_for: "Finance Manager", may_decide: true, can_override: false } }, ["view", "approve"]);
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "reject"));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("asks before it asks Finance for the refund, and says how much, to whom", async () => {
    const user = userEvent.setup();
    page({ ...POSTED, refundable: 15000 });
    expect(await screen.findByText("In the books. The client paid more than they owe now: ask for the refund, or keep it for their next invoice.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Request Refund" }));
    const window = await dialog();
    expect(window.getByText(/give 15,000 XAF back to Example Imports/)).toBeInTheDocument();
    expect(h.pay).not.toHaveBeenCalled();
    await user.click(window.getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledWith({ source_kind: "CLIENT_REFUND", source_id: ID }));
  });

  it("asked for, it says so and leads to the request", async () => {
    page({ ...POSTED, refund_requests: [{ cash_request_id: "cr-1", doc_number: "PAY-2026-0009", status: "SUBMITTED", amount: 15000 }] });
    expect(await screen.findByText("In the books. The refund is requested, and Finance pays it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Refund" })).toBeNull();
    expect(screen.getByText("PAY-2026-0009")).toBeInTheDocument();
  });

  it("one with nothing to give back offers no refund", async () => {
    page(POSTED);
    expect(await screen.findByText("In the books, and taken off what the client owes.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Refund" })).toBeNull();
  });
});

describe("Credit notes: the list", () => {
  const ROWS = [DRAFT, { ...POSTED, invoice_id: "n-2" }];
  const list = (routes: Record<string, RouteFixture> = {}) =>
    show(<CreditNotesPage />, ["view", "create", "edit"], { path: "/billing/credit-notes", routes: { "/credit-notes": pageOf(ROWS, { all: 2, draft: 1, submitted_for_approval: 0, posted_locked: 1 }), ...routes } });

  it("a row carries no button, and a press opens its page", async () => {
    list();
    const draft = await rowOffers("Draft");
    expect(draft.buttons).toEqual([]);
    expect((await rowOffers("CN-2026-0002")).row).toHaveTextContent(/INV-2026-0012.*23,850 XAFPosted$/);
    await userEvent.setup().click(draft.open);
    await waitFor(() => expect(at()).toBe(`/billing/credit-notes/${ID}`));
  });

  it("its totals count every page, and each shows only its own", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    const answer = pageOf(ROWS, { all: 9, draft: 2, submitted_for_approval: 3, posted_locked: 4 });
    list({ "/credit-notes": (path: string) => { asked.push(path); return answer; } });
    await user.click(await screen.findByRole("button", { name: "To Approve: 3" }));
    await waitFor(() => expect(asked.at(-1)).toContain("status=SUBMITTED_FOR_APPROVAL"));
    await user.click(screen.getByRole("button", { name: "To Approve: 3" }));
    await waitFor(() => expect(asked.at(-1)).not.toContain("status="));
    await user.type(screen.getByRole("searchbox", { name: "Search credit notes" }), "INV-2026");
    await waitFor(() => expect(asked.at(-1)).toContain("q=INV-2026"));
  });
});
