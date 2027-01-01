/**
 * My Workspace › My Requests (Transact restructure §8, TRX-70 to TRX-73).
 *
 * The page is ungated, so what keeps it honest is WHERE it calls: every read
 * and write must go to a `/mine` endpoint, whose owner the server takes from
 * the session. A call to Finance's `/cash-requests` or `/regie/:id` from here
 * would be refused for most people (no MOD-49), and worse, would be the wrong
 * door. These tests pin the doors, and that the shared Finance components
 * offer the requester only the requester's steps.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { behindDots } from "@/test/behind-dots";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    uploadFile: vi.fn(async (_path: string, _file: File, opts: { onProgress?: (p: number) => void } = {}) => {
      opts.onProgress?.(100);
      return { doc_id: "vault-proof-9" };
    }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import * as api from "@/lib/costing-api";
import { MyRequestsPage } from "./my-requests";
import { CashAdvance360 } from "@/features/costing/cash-advance-360";
import { CashRequest360 } from "@/features/costing/cash-request-360";

const MY_REQUEST = {
  cash_request_id: "cr-1",
  doc_number: "PR-2026-0042",
  status: "SUBMITTED",
  category: "OVH",
  beneficiary: "Office supplies",
  amount: 45000,
  currency: "XAF",
  created_at: "2026-12-10T09:00:00Z",
};

const ADVANCE = {
  regie_advance_id: "r-1",
  doc_number: "REG-2026-0201",
  state: "ISSUED",
  currency: "XAF",
  amount: 50000,
  open_balance: 50000,
  justified_amount: 0,
  returned_amount: 0,
  issued_on: "2026-12-01",
  days_to_window: 20,
  is_aged: false,
  next: ["RECEIPT", "CASH_RETURN", "QUERIED"],
  retirements: [],
};

const calls = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([p]) => String(p));

describe("My Requests: payment", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the person's own requests from /payment-requests/mine, and nothing of Finance's", async () => {
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests",
      routes: {
        "/payment-requests/mine/kpis": { total: 1, draft: 0, to_validate: 1, to_approve: 0 },
        "/payment-requests/mine": [MY_REQUEST],
      },
    });
    // The table and the phone cards both carry the row.
    expect((await screen.findAllByText("PR-2026-0042")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "New Payment Request" })).toBeInTheDocument();
    const paths = calls(spy);
    expect(paths.some((p) => p.startsWith("/payment-requests/mine"))).toBe(true);
    expect(paths.some((p) => p.startsWith("/cash-requests"))).toBe(false);
    spy.mockRestore();
  });

  it("brings the requests past the fiftieth when they are asked for", async () => {
    const user = userEvent.setup();
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests",
      routes: { "/payment-requests/mine/kpis": {}, "/payment-requests/mine": registerOf(many(61, (n) => ({ ...MY_REQUEST, cash_request_id: `cr-${n}`, doc_number: `PR-2026-1${n}` }))) },
    });
    expect((await screen.findAllByText("PR-2026-1050")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect((await screen.findAllByText("PR-2026-1061")).length).toBeGreaterThan(0);
  });

  it("opens the cash advances the person holds on their own sub-tab", async () => {
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests?view=advances",
      routes: { "/regie/mine": [ADVANCE] },
    });
    expect((await screen.findAllByText("REG-2026-0201")).length).toBeGreaterThan(0);
  });
});

describe("the requester's own worksheet (CashRequest360 with the My Requests port)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers Submit on a draft, with no print preview and no Finance step", async () => {
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashRequest360 id="cr-1" variant="modal" port={api.MY_REQUESTS} />, {
      routes: {
        "/payment-requests/mine/cr-1": {
          ...MY_REQUEST,
          status: "DRAFT",
          doc_number: null,
          lines: [{ cash_request_line_id: "l-1", label: "Paper", qty: 1, unit_cost: 45000 }],
        },
      },
    });
    expect(await screen.findByRole("button", { name: "Submit" })).toBeInTheDocument();
    // An overhead draft is typed line by line.
    expect(screen.getByRole("button", { name: "Add Line" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /print/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Validate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(calls(spy).some((p) => p.startsWith("/cash-requests"))).toBe(false);
    spy.mockRestore();
  });
});

describe("the cash a person got, acknowledged from My Requests", () => {
  it("they say it themselves, through their own route", async () => {
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashRequest360 id="cr-1" variant="modal" port={api.MY_REQUESTS} />, {
      routes: {
        "/payment-requests/mine/cr-1": {
          ...MY_REQUEST, status: "DISBURSED", lines: [], disbursed_amount: 45000,
          payments: [{ cash_request_payment_id: "pay-1", amount: 45000, paid_on: "2027-01-01", receiver_user_id: "u-test", receiver_name: "Test Operator" }],
        },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Acknowledge Receipt" }));
    await waitFor(() => expect(calls(spy)).toContain("/payment-requests/mine/cr-1/payments/pay-1/receipt"));
    spy.mockRestore();
  });
});

describe("the requester's own justification (15570)", () => {
  beforeEach(() => vi.clearAllMocks());

  const DISBURSED = {
    ...MY_REQUEST,
    status: "DISBURSED",
    regie_advance_id: "r-1",
    dossier_id: null,
    lines: [
      { cash_request_line_id: "l-1", label: "Paper", budget_amount: 30000, qty: 1, unit_cost: 30000 },
      { cash_request_line_id: "l-2", label: "Toner", budget_amount: 15000, qty: 1, unit_cost: 15000 },
    ],
  };

  it("submits each line with its receipt for Finance to check, and posts no date", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const uploadFile = apiClient.uploadFile as ReturnType<typeof vi.fn>;
    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, {
      routes: { "/payment-requests/mine/cr-1": DISBURSED },
    });
    await user.click(await screen.findByRole("button", { name: "Justify" }));
    const dialog = await screen.findByRole("dialog");
    const submit = await within(dialog).findByRole("button", { name: "Submit for Checking" });
    // An overhead advance has no file to carry its evidence: every spent line
    // needs its own receipt before it can go to Finance.
    expect(submit).toBeDisabled();
    expect(within(dialog).queryByLabelText(/^date/i)).not.toBeInTheDocument();
    const pickers = within(dialog).getAllByLabelText(/^Receipt: /);
    await user.upload(pickers[0], new File([new Uint8Array(512)], "paper.pdf", { type: "application/pdf" }));
    await user.upload(
      within(dialog).getByLabelText("Receipt: Toner"),
      new File([new Uint8Array(512)], "toner.pdf", { type: "application/pdf" }),
    );
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(2));
    expect(String(uploadFile.mock.calls[0][0])).toBe("/tenant/payment-requests/mine/cr-1/receipts");
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/payment-requests/mine/cr-1/justify" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toEqual({
        method: "POST",
        body: {
          lines: [
            { cash_request_line_id: "l-1", spent_amount: 30000, proof_vault_id: "vault-proof-9" },
            { cash_request_line_id: "l-2", spent_amount: 15000, proof_vault_id: "vault-proof-9" },
          ],
        },
      });
    });
    spy.mockRestore();
  });

  it("says the justification is with Finance, and offers no second one", async () => {
    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, {
      routes: {
        "/payment-requests/mine/cr-1": { ...DISBURSED, justification_submitted_at: "2026-12-12T09:00:00Z" },
      },
    });
    expect(await screen.findByText("With Finance for checking")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Justify" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm Justification" })).not.toBeInTheDocument();
  });

  it("shows why Finance sent it back, and lets the requester justify again", async () => {
    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, {
      routes: {
        "/payment-requests/mine/cr-1": {
          ...DISBURSED,
          justification_returned_at: "2026-12-13T09:00:00Z",
          justification_return_reason: "The toner receipt is for another order",
        },
      },
    });
    expect(await screen.findByText(/The toner receipt is for another order/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Justify Again" })).toBeInTheDocument();
  });
});

describe("a holder's own advance (CashAdvance360 with the My Requests port)", () => {
  beforeEach(() => vi.clearAllMocks());

  const routes = {
    "/regie/mine/r-1": ADVANCE,
    "/regie/mine/cash-boxes": [{ treasury_account_id: "box-1", label: "Petty cash Douala" }],
    "/payment-requests/mine/files": [{ dossier_id: "d-7", ref: "OPS-2026-0007", status: "OPEN" }],
  };

  it("offers a receipt and a cash return, never Finance's query, write-off or un-age", async () => {
    renderScreen(<CashAdvance360 id="r-1" port={api.MY_ADVANCES} />, { routes });
    expect(await screen.findByRole("button", { name: "Justify" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cash advance actions" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Return Unspent Cash"]);
    // The printed paper is Finance's as well.
    expect(screen.queryByRole("button", { name: "View" })).not.toBeInTheDocument();
  });

  it("declares cash returned to a box for Finance to confirm, with no date of its own", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashAdvance360 id="r-1" port={api.MY_ADVANCES} />, { routes });
    await behindDots(user, "Cash advance actions", "Return Unspent Cash");
    choose(await screen.findByLabelText(/^cash box/i), "box-1");
    await user.type(screen.getByLabelText(/^amount/i), "30000");
    // The holder declares; the posting date is Finance's, on confirmation.
    expect(screen.queryByLabelText(/^date/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit for Checking" }));
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/regie/mine/r-1/claims" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({ body: { kind: "CASH_RETURN", amount: 30000, treasury_account_id: "box-1" } });
      expect((call?.[1] as { body: Record<string, unknown> }).body).not.toHaveProperty("entry_date");
    });
    expect(calls(spy).some((p) => p.startsWith("/treasury-accounts"))).toBe(false);
    spy.mockRestore();
  });

  it("declares a receipt filed through the holder's own proof route, on one of their files", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const uploadFile = apiClient.uploadFile as ReturnType<typeof vi.fn>;
    renderScreen(<CashAdvance360 id="r-1" port={api.MY_ADVANCES} />, { routes });
    await user.click(await screen.findByRole("button", { name: "Justify" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^amount/i), "20000");
    await user.click(within(dialog).getByLabelText(/^operations file/i));
    await user.click(await screen.findByRole("option", { name: /OPS-2026-0007/ }));
    await user.upload(
      within(dialog).getByLabelText("Attach the receipt or invoice"),
      new File([new Uint8Array(512)], "taxi.pdf", { type: "application/pdf" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Submit for Checking" }));
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
    expect(String(uploadFile.mock.calls[0][0])).toBe("/tenant/regie/mine/r-1/proof");
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/regie/mine/r-1/claims" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({
        body: { kind: "RECEIPT", amount: 20000, dossier_id: "d-7", proof_vault_id: "vault-proof-9" },
      });
    });
    spy.mockRestore();
  });

  it("will not submit a receipt with no document attached", async () => {
    const user = userEvent.setup();
    renderScreen(<CashAdvance360 id="r-1" port={api.MY_ADVANCES} />, { routes });
    await user.click(await screen.findByRole("button", { name: "Justify" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^amount/i), "20000");
    await user.click(within(dialog).getByLabelText(/^operations file/i));
    await user.click(await screen.findByRole("option", { name: /OPS-2026-0007/ }));
    expect(within(dialog).getByRole("button", { name: "Submit for Checking" })).toBeDisabled();
  });

  it("shows what is waiting for Finance, and gives the holder no way to confirm it", async () => {
    renderScreen(<CashAdvance360 id="r-1" port={api.MY_ADVANCES} />, {
      routes: {
        ...routes,
        "/regie/mine/r-1": {
          ...ADVANCE,
          claims: [
            {
              regie_claim_id: "c-1",
              regie_advance_id: "r-1",
              kind: "CASH_RETURN",
              amount: 30000,
              status: "PENDING",
              submitted_by: "u-1",
              submitted_at: "2026-12-10T09:00:00Z",
            },
            {
              regie_claim_id: "c-2",
              regie_advance_id: "r-1",
              kind: "RECEIPT",
              amount: 5000,
              status: "RETURNED",
              decision_reason: "The receipt is unreadable",
              submitted_by: "u-1",
              submitted_at: "2026-12-09T09:00:00Z",
            },
          ],
        },
      },
    });
    expect(await screen.findByText("Waiting for Finance")).toBeInTheDocument();
    expect(screen.getByText("The receipt is unreadable")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Back" })).not.toBeInTheDocument();
  });
});

describe("My Requests: purchase", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists every purchase request the person ever made, fifty at a time (30/12/2026)", async () => {
    const user = userEvent.setup();
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests?tab=purchase",
      routes: { "/purchase-requests/mine": registerOf(many(54, (n) => ({ pr_id: `pr-${n}`, status: "APPROVED", justification: `Request ${n}`, line_count: 1, total: 1000 }))) },
    });
    expect((await screen.findAllByText("Request 050")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Request 051")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect((await screen.findAllByText("Request 054")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });

  it("lists and submits the person's own purchase request through /purchase-requests/mine", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests?tab=purchase",
      routes: {
        "/purchase-requests/mine/pr-1": {
          pr_id: "pr-1",
          status: "DRAFT",
          justification: "New printer toner",
          lines: [{ dictionary_item_id: "i-1", label: "Toner", qty: 2, unit_price: 15000 }],
        },
        "/purchase-requests/mine": [
          { pr_id: "pr-1", status: "DRAFT", justification: "New printer toner", line_count: 1, total: 30000 },
        ],
      },
    });
    await user.click((await screen.findAllByText("New printer toner"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Submit" }));
    // The confirmation opens over the detail, which it hides from the
    // accessibility tree while it is up.
    const question = await screen.findByText("Send this request for approval?");
    const confirm = question.closest("[role=dialog],[role=alertdialog]") as HTMLElement;
    await user.click(within(confirm).getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls(spy)).toContain("/purchase-requests/mine/pr-1/submit"));
    expect(calls(spy).some((p) => p === "/purchase-requests" || p.startsWith("/purchase-requests?"))).toBe(false);
    spy.mockRestore();
  });

  it("one that was refused says why, and is corrected by whoever asked for it", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const mine = {
      pr_id: "pr-1", status: "DRAFT", sent_back: true, asked_by: "Paul Eko", justification: "New printer toner", line_count: 1, total: 30000,
      refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "One is enough" },
      lines: [{ dictionary_item_id: "i-1", label: "Toner", qty: "2.000", unit_price: "15000.00" }],
    };
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests?tab=purchase",
      routes: { "/purchase-requests/mine/pr-1": mine, "/purchase-requests/mine": [mine] },
    });
    expect((await screen.findAllByText("Sent Back")).length).toBeGreaterThan(0);
    await user.click((await screen.findAllByText("New printer toner"))[0]);
    const dialog = await screen.findByRole("dialog", { name: "Purchase Request by Paul Eko, New printer toner" });
    expect(await within(dialog).findByText("One is enough")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Edit" }));
    const form = (await screen.findByText("Edit Purchase Request")).closest("[role=dialog]") as HTMLElement;
    const qty = within(form).getByLabelText("Quantity, line 1");
    expect(qty).toHaveValue(2);
    await user.clear(qty);
    await user.type(qty, "1");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      const sent = spy.mock.calls.find(([path, o]) => path === "/purchase-requests/mine/pr-1" && (o as { method?: string })?.method === "PATCH");
      expect((sent?.[1] as { body: unknown }).body).toMatchObject({ justification: "New printer toner", lines: [{ dictionary_item_id: "i-1", qty: 1, unit_price: 15000 }] });
    });
    spy.mockRestore();
  });

  it("asks for the item and the reason, and saves nothing until it has them", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const posts = () => spy.mock.calls.filter(([, o]) => (o as { method?: string })?.method === "POST");
    renderScreen(<MyRequestsPage />, {
      path: "/workspace/my-requests?tab=purchase",
      routes: { "/purchase-requests/mine": [] },
    });
    await user.click((await screen.findAllByRole("button", { name: "New Purchase Request" }))[0]);
    const dialog = await screen.findByRole("dialog");
    // Nothing is held against a form nobody has tried to save.
    expect(within(dialog).queryByText("Say why this is needed.")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Create request" }));
    expect(await within(dialog).findByText("Say why this is needed.")).toBeInTheDocument();
    expect(within(dialog).getByText("Choose at least one item to buy.")).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    // A reason alone is not enough: there is still nothing to buy.
    await user.type(within(dialog).getByLabelText(/^justification/i), "New printer toner");
    await user.click(within(dialog).getByRole("button", { name: "Create request" }));
    expect(within(dialog).queryByText("Say why this is needed.")).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    spy.mockRestore();
  });
});
