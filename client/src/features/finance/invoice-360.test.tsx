/**
 * One invoice, on its own page, and the list it is opened from (APP-51).
 *
 *   1. the page names the invoice from the response alone, so a link from an
 *      alert or a chat card opens it with no list behind;
 *   2. it says where the invoice stands and whose turn it is;
 *   3. it is submitted, answered, sent and corrected here, each offered only to
 *      whoever may (MOD-51 `edit`), and never from the row.
 *
 * Its Supporting Bills tab is `supporting-bills.test.tsx`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { ShellContext } from "@/app/layout/shell-context";
import { setLang } from "@/lib/i18n";
import type * as PackageApi from "@/lib/invoice-package-api";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { choose, untilOffered } from "@/test/choose";
import { rowOffers } from "@/test/register-row";
import { pageOf, renderScreen, type RouteFixture } from "@/test/screen-harness";

const h = vi.hoisted(() => ({ pack: null as unknown, submit: vi.fn(), create: vi.fn(), decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/invoice-package-api", async (original) => ({ ...(await original<typeof PackageApi>()), getInvoicePackage: async () => h.pack }));
vi.mock("@/lib/finance-api", async (original) => ({ ...(await original<object>()), submitInvoice: h.submit, createInvoiceDraft: h.create }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { Invoice360Page } from "./invoice-360";
import { InvoicesPage } from "./invoices";

const ID = "dddddddd-1111-4111-8111-111111111111";
const NOTE = "eeeeeeee-1111-4111-8111-111111111111";
const DRAFT = {
  invoice_id: ID, type: "FINAL", status: "DRAFT", doc_number: null as string | null, entity_id: "ent-1", company_name: "Demo Freight SARL", client_id: "c-1", client_name: "Example Imports",
  dossier_id: "file-1", dossier_ref: "FILE-2026-0001", quotation_id: "q-1", quotation_ref: "QUO-2026-0004", currency: "XAF", total_ttc: 0, lines_ht: 290000 as number | null, invoice_date: "2026-12-20", payment_due_on: null as string | null,
  owed: null as number | null, paid: null as number | null, credited: null as number | null, payments: [] as object[], credit_notes: [] as object[], approval: null as object | null, refusal: null as object | null, needs_approval: true as boolean | null,
  lines: [
    { label: "File Opening", qty: 1, unit_price: 100000, line_ht: 100000, is_disbursement: false },
    { label: "Port Charges", qty: 2, unit_price: 95000, line_ht: 190000, is_disbursement: true, container_type_en: "40 ft standard", container_type_fr: "40 pieds standard" },
  ],
};
const POSTED = {
  ...DRAFT, status: "POSTED_LOCKED", doc_number: "INV-2026-0012", lines_ht: null, total_ttc: 309250, service_ht: 100000, disbursement_total: 190000, vat_total: 19250, payment_due_on: "2099-01-05", entry_id: "je-1", needs_approval: null,
  owed: 109250, paid: 200000, credited: 0,
  payments: [
    { kind: "DEPOSIT", id: null, number: null, received_on: null, amount: 50000 },
    { kind: "DEPOSIT", id: "adv-1", number: "DEP-2026-0003", received_on: "2026-12-01", amount: 100000 },
    { kind: "RECEIPT", id: "rec-1", number: "REC-2026-0007", received_on: "2026-12-29", amount: 50000 },
  ],
  credit_notes: [{ invoice_id: NOTE, doc_number: null, status: "DRAFT", total_ttc: 0, lines_ht: 20000, invoice_date: "2026-12-30" }],
};
const TOTALS = { totals: { subtotal_ht: 100000, disbursement_total: 190000, tax_total: 19250, total: 309250 }, advance_applied: 100000, net_due: 209250, line_count: 2, missing: [], books: null };
const pack = (over: object = {}) => ({
  invoice: { invoice_id: ID, doc_number: null, status: "DRAFT", issued: false }, sheet_status: "SETTLED", stage: "DRAFT", editable: true, may_explain_difference: false, approval_note: null, submitted_at: null,
  charges: [], others: [], blockers: [], totals: { billed: 0, covered: 0, documents: 3 }, sends: [], portal: null, ...over,
});
const waits = (over: object = {}) => ({ approval_task_id: "t-1", waits_for: "Finance Manager", may_decide: false, can_override: false, ...over });

const shell = (ui: React.ReactElement, actions: string[]) => (
  <ShellContext.Provider
    value={{
      access: { modules: ["MOD-51"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-51": actions } } as unknown as NavAccess,
      ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
    }}
  >
    {ui}
  </ShellContext.Provider>
);
const Here = () => {
  const { pathname, search } = useLocation();
  return <output aria-label="Here">{pathname + search}</output>;
};
const at = () => screen.getByLabelText("Here").textContent;
const page = (invoice: object = DRAFT, actions = ["view", "create", "edit"]) =>
  renderScreen(shell(<><Invoice360Page /><Here /></>, actions), {
    path: `/billing/invoices/${ID}`, pattern: "/billing/:section/:invoiceId", routes: { [`/final-invoices/${ID}`]: invoice, [`/final-invoices/${ID}/totals`]: TOTALS },
  });
const buttons = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  h.pack = pack();
  h.submit.mockResolvedValue({});
  h.create.mockResolvedValue({ invoice_id: "new" });
});

describe("Invoice: what its page says", () => {
  it("names a draft by its file, says what it will come to, and what to do", async () => {
    page();
    expect(await screen.findByRole("heading", { level: 1, name: "Invoice for FILE-2026-0001" })).toBeInTheDocument();
    expect(screen.getByText("A draft: it can still be corrected. Send it for approval when it is complete.")).toBeInTheDocument();
    expect(screen.getByText("Port Charges").closest("td")).toHaveTextContent("2 at 95,000 XAF · 40 ft standard · Paid for the client, at cost");
    // Its VAT and its deposits are counted by the server, as posting would.
    expect((await screen.findByText("Advance to Deduct")).nextSibling).toHaveTextContent("-100,000 XAF");
    expect(screen.getByText("Still to Pay").nextSibling).toHaveTextContent("209,250 XAF");
    expect(document.body).not.toHaveTextContent(/DRAFT/);
  });

  it("posted, says what paid it, by what, and what is linked to it", async () => {
    h.pack = pack({ stage: "APPROVED" });
    page(POSTED);
    expect(await screen.findByRole("heading", { level: 1, name: "INV-2026-0012" })).toBeInTheDocument();
    expect(await screen.findByText("In the books, and approved with its bills. It is still to be sent to the client.")).toBeInTheDocument();
    expect(screen.getByText("Deposit DEP-2026-0003")).toBeInTheDocument();
    expect(screen.getByText("Receipt REC-2026-0007").closest("tr")).toHaveTextContent("50,000 XAF");
    expect(screen.getByRole("link", { name: /Credit Note.*Draft/ })).toHaveAttribute("href", `/billing/credit-notes/${NOTE}`);
    expect(document.body).not.toHaveTextContent(/POSTED_LOCKED/);
  });

  it("reads well with a screen reader, sent back and paid alike", async () => {
    const back = page({ ...DRAFT, refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "Wrong container count" } });
    expect(await screen.findByText("Wrong container count")).toBeInTheDocument();
    expect(await axe(back.container)).toHaveNoViolations();
    back.unmount();
    h.pack = pack({ stage: "APPROVED", sends: [{ send_id: "s1", sent_at: "2026-12-28T10:00:00Z", documents: [] }] });
    const paid = page({ ...POSTED, owed: 0, paid: 309250 });
    expect(await screen.findByText("In the books, and nothing is left to pay on it.")).toBeInTheDocument();
    expect(await axe(paid.container)).toHaveNoViolations();
  });

  it("a link that calls a credit note an invoice opens the note's page", async () => {
    page({ ...DRAFT, type: "CREDIT_NOTE" });
    await waitFor(() => expect(at()).toBe(`/billing/credit-notes/${ID}`));
  });

  it("reads in French", async () => {
    act(() => setLang("fr"));
    try {
      page();
      expect(await screen.findByRole("heading", { level: 1, name: "Facture pour FILE-2026-0001" })).toBeInTheDocument();
      expect(screen.getByText("Ce qui est facturé")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Justificatifs/ })).toBeInTheDocument();
    } finally {
      act(() => setLang("en"));
    }
  });
});

describe("Invoice: what can be done on its page", () => {
  it("a draft is submitted from its main button, on the day its window asks", async () => {
    const user = userEvent.setup();
    page();
    await user.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const window = within(await screen.findByRole("dialog"));
    await waitFor(() => expect(window.getByRole("button", { name: "Submit Invoice" })).toBeEnabled());
    await user.click(window.getByRole("button", { name: "Submit Invoice" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(ID, { entry_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });

  it("where nobody is asked, the button does not promise an approval", async () => {
    page({ ...DRAFT, needs_approval: false });
    expect(await screen.findByRole("button", { name: "Submit Invoice" })).toBeInTheDocument();
    expect(screen.getByText("A draft: it can still be corrected. Submitting it gives it its number and puts it in the books.")).toBeInTheDocument();
  });

  it("whoever it waits for approves or rejects it here; nobody else is offered anything", async () => {
    const user = userEvent.setup();
    const waiting = { ...DRAFT, status: "SUBMITTED_FOR_APPROVAL", needs_approval: null };
    h.pack = pack({ stage: "WITH_INVOICE", editable: false });
    const other = page({ ...waiting, approval: waits() });
    expect(await screen.findByText("Waiting for approval: Finance Manager. It is locked while they decide.")).toBeInTheDocument();
    expect(buttons()).not.toEqual(expect.arrayContaining([expect.stringMatching(/Approve|Reject|Edit|Submit/)]));
    other.unmount();
    page({ ...waiting, approval: waits({ may_decide: true }) }, ["view", "approve"]);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve"));
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("its bills, changed since, are answered from the same two buttons", async () => {
    h.pack = pack({ stage: "PENDING", editable: false, approval: waits({ approval_task_id: "t-bills", may_decide: true }) });
    page(POSTED, ["view", "approve"]);
    expect(await screen.findByText("In the books. Its supporting bills changed and wait for your approval: read them, then approve or reject them.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-bills" }), "approve"));
  });

  it("approved, its next step is the client; sent once, it is behind the dots", async () => {
    const user = userEvent.setup();
    h.pack = pack({ stage: "APPROVED" });
    const first = page(POSTED);
    expect(await screen.findByRole("button", { name: "Send to Client" })).toBeInTheDocument();
    first.unmount();
    h.pack = pack({ stage: "APPROVED", sends: [{ send_id: "s1", sent_at: "2026-12-28T10:00:00Z", documents: [] }] });
    page(POSTED);
    expect(await screen.findByText("Sent to the client. It is still to be paid.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Invoice actions" }));
    expect(await screen.findByRole("menuitem", { name: "Send Again" })).toBeInTheDocument();
  });

  it("whoever may only read is offered its paper, and nothing to change", async () => {
    page(DRAFT, ["view"]);
    expect(await screen.findByRole("button", { name: "View" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit|Edit/ })).toBeNull();
  });

  it("its Supporting Bills are the second tab, and the address says which is open", async () => {
    page();
    await userEvent.setup().click(await screen.findByRole("button", { name: /^Supporting Bills/ }));
    expect(await screen.findByText("Charges the Client Repays")).toBeInTheDocument();
    expect(at()).toBe(`/billing/invoices/${ID}?tab=bills`);
  });
});

describe("Invoices: the list", () => {
  const ROWS = [
    { ...DRAFT },
    { ...POSTED, invoice_id: "p-1", payment_due_on: "2020-01-05" },
    { ...POSTED, invoice_id: "p-2", doc_number: "INV-2026-0011", owed: 0, paid: 309250 },
    { ...POSTED, invoice_id: "p-3", doc_number: "INV-2026-0010", owed: 0, paid: 0, credited: 309250 },
  ];
  const list = (routes: Record<string, RouteFixture> = {}, actions = ["view", "create", "edit"]) =>
    renderScreen(shell(<><InvoicesPage /><Here /></>, actions), {
      path: "/billing/invoices", routes: { "/final-invoices": pageOf(ROWS, { all: 4, draft: 1, waiting: 0, unpaid: 1, paid: 2, billed: 927750 }), "/entities": [{ entity_id: "ent-1", legal_name: "Demo Freight SARL", code: "DEMO" }], ...routes },
    });

  it("a row carries no button and says where its invoice stands", async () => {
    list();
    const draft = await rowOffers("Draft");
    expect(draft.buttons).toEqual([]);
    expect(draft.row).toHaveTextContent(/Example ImportsFILE-2026-000120 Dec 2026draft saved290,000 XAFbefore VAT/);
    expect((await rowOffers("INV-2026-0012")).row).toHaveTextContent(/109,250 XAF05 Jan 2020PostedOverdue/);
    expect((await rowOffers("INV-2026-0011")).row).toHaveTextContent(/Paid$/);
    expect((await rowOffers("INV-2026-0010")).row).toHaveTextContent(/Credited$/);
  });

  it("a press opens its page", async () => {
    list();
    await userEvent.setup().click((await rowOffers("Draft")).open);
    await waitFor(() => expect(at()).toBe(`/billing/invoices/${ID}`));
  });

  it("its totals count every page, and each shows only its own", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    const answer = pageOf(ROWS, { all: 40, draft: 5, waiting: 1, unpaid: 12, paid: 22, billed: 927750 });
    list({ "/final-invoices": (path: string) => { asked.push(path); return answer; } });
    expect(await screen.findByText("927,750 XAF")).toBeInTheDocument();
    const drafts = await screen.findByRole("button", { name: "Drafts: 5" });
    await user.click(drafts);
    await waitFor(() => expect(asked.at(-1)).toContain("state=DRAFT"));
    await user.click(screen.getByRole("button", { name: "Drafts: 5" }));
    await waitFor(() => expect(asked.at(-1)).not.toContain("state="));
    await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "FILE-2026");
    await waitFor(() => expect(asked.at(-1)).toContain("q=FILE-2026"));
  });

  it("one just begun opens on its page", async () => {
    const user = userEvent.setup();
    list();
    await user.click(await screen.findByRole("button", { name: "New Invoice" }));
    const form = within(await screen.findByRole("dialog"));
    const company = form.getByRole("combobox", { name: /^Entity/ });
    await untilOffered(company, /Demo Freight/);
    choose(company, /Demo Freight/);
    await user.click(form.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(at()).toBe("/billing/invoices/new"));
  });

  it("offers no new invoice to whoever may only read", async () => {
    list({}, ["view"]);
    await rowOffers("Draft");
    expect(screen.queryByRole("button", { name: "New Invoice" })).toBeNull();
  });
});
