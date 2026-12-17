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

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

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
import { RegieDetail } from "@/features/costing/regie-detail";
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

describe("a holder's own advance (RegieDetail with the My Requests port)", () => {
  beforeEach(() => vi.clearAllMocks());

  const routes = {
    "/regie/mine/r-1": ADVANCE,
    "/regie/mine/cash-boxes": [{ treasury_account_id: "box-1", label: "Petty cash Douala" }],
    "/payment-requests/mine/files": [{ dossier_id: "d-7", ref: "OPS-2026-0007", status: "OPEN" }],
  };

  it("offers a receipt and a cash return, never Finance's query, write-off or un-age", async () => {
    renderScreen(<RegieDetail advanceId="r-1" port={api.MY_ADVANCES} />, { routes });
    expect(await screen.findByRole("button", { name: "Justify" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Return Unspent Cash" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Query" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write off" })).not.toBeInTheDocument();
  });

  it("returns cash to a box from /regie/mine/cash-boxes, through /regie/mine", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<RegieDetail advanceId="r-1" port={api.MY_ADVANCES} />, { routes });
    await user.click(await screen.findByRole("button", { name: "Return Unspent Cash" }));
    await user.selectOptions(await screen.findByLabelText(/^cash box/i), "box-1");
    await user.type(screen.getByLabelText(/^amount/i), "30000");
    await user.click(screen.getByRole("button", { name: "Return cash" }));
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/regie/mine/r-1/return-cash" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({ body: { amount: 30000, treasury_account_id: "box-1" } });
    });
    expect(calls(spy).some((p) => p.startsWith("/treasury-accounts"))).toBe(false);
    spy.mockRestore();
  });

  it("files the receipt through the holder's own proof route, on one of their files", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const uploadFile = apiClient.uploadFile as ReturnType<typeof vi.fn>;
    renderScreen(<RegieDetail advanceId="r-1" port={api.MY_ADVANCES} />, { routes });
    await user.click(await screen.findByRole("button", { name: "Justify" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^amount/i), "20000");
    await user.selectOptions(within(dialog).getByLabelText(/^operations file/i), "d-7");
    await user.upload(
      within(dialog).getByLabelText("Attach the receipt or invoice"),
      new File([new Uint8Array(512)], "taxi.pdf", { type: "application/pdf" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Record retirement" }));
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
    expect(String(uploadFile.mock.calls[0][0])).toBe("/tenant/regie/mine/r-1/proof");
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/regie/mine/r-1/retire" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({
        body: { kind: "RECEIPT", amount: 20000, dossier_id: "d-7", proof_vault_id: "vault-proof-9" },
      });
    });
    spy.mockRestore();
  });
});

describe("My Requests: purchase", () => {
  beforeEach(() => vi.clearAllMocks());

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
});
