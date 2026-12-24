/**
 * My HR › Documents (15/12/2026): every paper on the employee's record and
 * every request HR made of them, in one list, and sending a paper from it.
 *
 * The owner's answers pinned here: their own files open; they may send a
 * paper nobody asked for; they read a simple status and HR's send-back reason.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type { MyPapers } from "@/lib/hr-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const sendMyPaper = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, sendMyPaper: (...a: unknown[]) => sendMyPaper(...a) };
});
vi.mock("@/lib/image-compress", async () => {
  const actual = await vi.importActual<typeof import("@/lib/image-compress")>("@/lib/image-compress");
  return { ...actual, compressImage: async (f: File) => f };
});
const fetchVaultPreview = vi.fn();
vi.mock("@/lib/vault-file", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vault-file")>("@/lib/vault-file");
  return { ...actual, fetchVaultPreview: (...a: unknown[]) => fetchVaultPreview(...a) };
});

import { MyHrPage } from "./my-hr";

const PAPERS: MyPapers = {
  documents: [
    {
      document_id: "d-cv",
      name: "Curriculum vitae",
      status: "ACCEPTED",
      expires_on: null,
      filed_on: "2026-03-02",
      sent_by_me: false,
      sent_back_reason: null,
      has_file: true,
      filename: "cv.pdf",
    },
    {
      document_id: "d-dip",
      name: "Diploma",
      status: "TO_CHECK",
      expires_on: null,
      filed_on: "2026-12-10",
      sent_by_me: true,
      sent_back_reason: null,
      has_file: true,
      filename: "diploma.jpg",
    },
    {
      document_id: "d-med",
      name: "Medical certificate",
      status: "SENT_BACK",
      expires_on: null,
      filed_on: "2026-12-01",
      sent_by_me: true,
      sent_back_reason: "The stamp cannot be read",
      has_file: true,
      filename: "med.pdf",
    },
    {
      document_id: "d-dl",
      name: "Driving licence",
      status: "EXPIRING",
      expires_on: "2027-01-05",
      filed_on: "2022-01-05",
      sent_by_me: false,
      sent_back_reason: null,
      has_file: false,
      filename: null,
    },
  ],
  requests: [
    {
      request_id: "r-id",
      document_type_id: "t-id",
      name: "National ID card",
      status: "OPEN",
      note: "The new one, please",
      due_on: "2026-12-31",
      sent_back_reason: null,
      asks_expiry: true,
      document_id: null,
      asked_on: "2026-12-14",
    },
    {
      request_id: "r-old",
      document_type_id: "t-cv",
      name: "Bank letter",
      status: "CANCELLED",
      note: null,
      due_on: null,
      sent_back_reason: null,
      asks_expiry: false,
      document_id: null,
      asked_on: "2026-11-01",
    },
  ],
  types: [
    { document_type_id: "t-id", name: "National ID card", asks_expiry: true },
    { document_type_id: "t-cv", name: "Curriculum vitae", asks_expiry: false },
    { document_type_id: "t-med", name: "Medical certificate", asks_expiry: false },
  ],
};

function open(path = "/workspace/my-hr?tab=documents", papers: MyPapers = PAPERS) {
  renderScreen(<MyHrPage />, { routes: { "/employees/mine/papers": papers, "/employees/mine": { linked: true } }, path });
  return userEvent.setup();
}

beforeEach(() => {
  sendMyPaper.mockReset();
  sendMyPaper.mockImplementation(async (_f: File, _fields: unknown, ctx?: { onProgress?: (n: number) => void }) => {
    ctx?.onProgress?.(100);
    return PAPERS;
  });
  fetchVaultPreview.mockReset();
  fetchVaultPreview.mockResolvedValue({ kind: "download", reason: "type" });
});

describe("My HR › Documents", () => {
  it("lists what HR is waiting for first, then every paper on file with a simple status", async () => {
    open();
    const list = await screen.findByRole("list", { name: "My Documents" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("National ID card");
    expect(rows[0]).toHaveTextContent("Requested");
    expect(rows[0]).toHaveTextContent("The new one, please");
    expect(rows[0]).toHaveTextContent(/Send by 31 Dec 2026/);
    expect(within(list).getByText("Curriculum vitae").closest("li")).toHaveTextContent("Accepted");
    expect(within(list).getByText("Diploma").closest("li")).toHaveTextContent("To Check");
    expect(within(list).getByText("Driving licence").closest("li")).toHaveTextContent(/Expires 0?5 Jan 2027/);
    expect(within(list).getByText("Medical certificate").closest("li")).toHaveTextContent("Reason: The stamp cannot be read");
    expect(within(list).getByText("Bank letter").closest("li")).toHaveTextContent("No Longer Needed");
  });

  it("counts on the tab only what is waiting on the person", async () => {
    open();
    await screen.findByRole("list", { name: "My Documents" });
    const nav = screen.getByRole("navigation", { name: "My HR sections" });
    // One request is waiting; the sent-back unasked paper is shown but HR has not asked again.
    const names = within(nav).getAllByRole("button").map((t) => t.textContent);
    expect(names).toContain("Documents1");
  });

  it("opens their own file through their own record, not the vault", async () => {
    const user = open();
    const row = (await screen.findByText("Curriculum vitae")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(fetchVaultPreview).toHaveBeenCalledWith("d-cv", "/api/tenant/employees/mine/papers/d-cv"));
    // A paper on file with no scan has nothing to open.
    const paper = screen.getByText("Driving licence").closest("li") as HTMLElement;
    expect(within(paper).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  });

  it("sends a requested paper with its expiry date", async () => {
    const user = open();
    const row = (await screen.findByText("The new one, please")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Send" }));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Send to HR" });
    expect(send).toBeDisabled();
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["%PDF-1.4"], "cni.pdf", { type: "application/pdf" }));
    // The ID card lapses, so its date is asked for before it can go.
    expect(send).toBeDisabled();
    await user.type(within(dialog).getByRole("textbox", { name: /Expiry Date/ }), "01052031");
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(sendMyPaper).toHaveBeenCalled());
    expect(sendMyPaper.mock.calls[0][1]).toEqual({ request_id: "r-id", expires_on: "2031-05-01" });
    expect(await screen.findByText("Sent to HR. It is waiting for their check.")).toBeInTheDocument();
  });

  it("sends a paper nobody asked for, of the person's choosing", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Add Document" }));
    const dialog = await screen.findByRole("dialog");
    choose(within(dialog).getByRole("combobox", { name: /Document/ }), "t-cv");
    // A CV does not lapse: no date is asked for.
    expect(within(dialog).queryByRole("textbox", { name: /Expiry Date/ })).not.toBeInTheDocument();
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" }));
    await user.click(within(dialog).getByRole("button", { name: "Send to HR" }));
    await waitFor(() => expect(sendMyPaper).toHaveBeenCalled());
    expect(sendMyPaper.mock.calls[0][1]).toEqual({ document_type_id: "t-cv", expires_on: null });
  });

  it("a paper sent back is sent again as the same paper", async () => {
    const user = open();
    const row = (await screen.findByText("Medical certificate")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Send Again" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: /Document/ })).toHaveValue("t-med");
  });

  it("a request shows on the Overview as waiting on the person", async () => {
    const user = open("/workspace/my-hr");
    const waiting = (await screen.findByText("Waiting on You")).closest("section, div") as HTMLElement;
    expect(await within(document.body).findByText("National ID card")).toBeInTheDocument();
    expect(waiting).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("list", { name: "My Documents" })).toBeInTheDocument();
  });

  it("an empty record says so", async () => {
    open(undefined, { documents: [], requests: [], types: [] });
    expect(await screen.findByText("No documents on your record yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Document" })).not.toBeInTheDocument();
  });
});
