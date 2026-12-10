/**
 * My Signature (14800): the history shows the FULL address to its owner, "That
 * Wasn't Me" asks first and then signs the person out, and Company Seals is
 * drawn only for holders of the signature settings permission.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { ApiError } from "@/lib/api-client";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const logout = vi.fn(async () => {});
vi.mock("@/app/auth/auth-context", () => ({
  useAuth: () => ({ user: { user_id: "u-1", email: "a@b.cm" }, logout }),
}));

const overview = vi.fn();
const history = vi.fn();
const removeMark = vi.fn(async (..._a: unknown[]) => ({}));
const proof = vi.fn(async () => ({ method: "password", token: "t" }));
vi.mock("@/components/signing/use-signing-proof", () => ({
  useSigningProof: () => [proof, null],
}));
const disown = vi.fn(async (id: string) => ({ signature_id: id }));
const sealBoard = vi.fn(async () => ({ companies: [], people: [] }));
const sealRules = vi.fn(async (): Promise<Record<string, Record<string, boolean>>> => ({}));
const setSealRules = vi.fn(async (_v: unknown) => ({}));
const previewSeal = vi.fn(async (..._a: unknown[]) => ({ image: "data:image/png;base64,AAAA", background_removed: true }));
vi.mock("@/lib/my-signature-api", async () => {
  const real = await vi.importActual<typeof import("@/lib/my-signature-api")>("@/lib/my-signature-api");
  return {
    ...real,
    getMySignature: () => overview(),
    getHistory: (_lang: string, page?: { limit?: number; offset?: number }) => history(page),
    removeMark: (...a: unknown[]) => removeMark(...a),
    disown: (id: string) => disown(id),
    getSealBoard: () => sealBoard(),
    getSealRules: () => sealRules(),
    setSealRules: (v: unknown) => setSealRules(v),
    previewSeal: (...a: unknown[]) => previewSeal(...a),
  };
});

import { MySignaturePage } from "./my-signature-page";
import { ToastProvider } from "@/components/ui/toast";

const ROW = {
  signature_id: "s-1",
  entity_ref: "costing:c-1",
  doc_type: "COSTING",
  document_number: "CST-2026-0042",
  status: "SIGNED",
  signed_at: "2026-11-20T10:00:00Z",
  revoked_at: null,
  revoke_reason: null,
  disowned_at: null,
  ip: "197.210.44.12",
  user_agent: "Mozilla/5.0",
  device: "Chrome on Windows",
  assurance_words: "Verified by password",
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <MySignaturePage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: false });
  history.mockResolvedValue([ROW]);
  disown.mockClear();
  logout.mockClear();
  sealBoard.mockClear();
  sealRules.mockClear();
  setSealRules.mockClear();
});

describe("My Signature", () => {
  it("shows the person their own full IP address and the method", async () => {
    renderPage();
    expect(await screen.findByText("197.210.44.12")).toBeInTheDocument();
    expect(screen.getByText("CST-2026-0042")).toBeInTheDocument();
    expect(screen.getByText("Verified by password")).toBeInTheDocument();
  });

  it("That Wasn't Me asks first, then reports it and signs the person out", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "That Wasn't Me" }));
    const dialog = await screen.findByRole("dialog", { name: "Report this signature as not yours?" });
    expect(disown).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "That Wasn't Me" }));
    await waitFor(() => expect(disown).toHaveBeenCalledWith("s-1"));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it("draws Company Seals only for holders of the signature settings permission", async () => {
    renderPage();
    await screen.findByText("197.210.44.12");
    expect(screen.queryByText("Company Seals")).not.toBeInTheDocument();
    expect(sealBoard).not.toHaveBeenCalled();
    expect(screen.queryByText("Seal Rules")).not.toBeInTheDocument();
    expect(sealRules).not.toHaveBeenCalled();
  });

  it("gives an administrator the seal rules the settings page used to hold (SET-02)", async () => {
    overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: true });
    sealRules.mockResolvedValueOnce({ PAYSLIP: { require_seal: true } });
    renderPage();
    expect(await screen.findByText("Seal Rules")).toBeInTheDocument();
    // A required seal shows its tick ticked and locked.
    const payslip = (await screen.findByText("Payslip")).closest("fieldset") as HTMLElement;
    const locked = within(payslip).getByRole("checkbox", { name: "Company Seal Ticked" });
    expect(locked).toBeChecked();
    expect(locked).toBeDisabled();
    // Ticking one saves the whole rule set, with the other types left alone.
    const invoice = screen.getByText("Invoice").closest("fieldset") as HTMLElement;
    await userEvent.click(within(invoice).getByRole("checkbox", { name: "Requires Company Seal" }));
    await waitFor(() => expect(setSealRules).toHaveBeenCalledWith({
      PAYSLIP: { require_seal: true },
      FINAL_INVOICE: { require_seal: true },
    }));
  });

  it("shows Company Seals to an administrator of signature settings", async () => {
    overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: true });
    renderPage();
    expect(await screen.findByText("Company Seals")).toBeInTheDocument();
    await waitFor(() => expect(sealBoard).toHaveBeenCalled());
  });

  it("sits under My Workspace with its tabs, like the other sections", async () => {
    renderPage();
    await screen.findByText("197.210.44.12");
    expect(screen.getByRole("banner").textContent).toMatch(/Hub › My Workspace/);
  });

  it("names the kind of document in words, not the stored code", async () => {
    renderPage();
    expect(await screen.findByText("Costing")).toBeInTheDocument();
    expect(screen.queryByText("COSTING")).not.toBeInTheDocument();
  });

  it("draws Upload as a button beside Draw, not as a link", async () => {
    renderPage();
    const upload = (await screen.findAllByText("Upload"))[0];
    expect(upload.closest("label")).toHaveClass("btn-surface");
    expect(screen.getByRole("button", { name: "Draw" })).toBeInTheDocument();
  });

  it("dates a saved mark through one sentence, and confirms a removal", async () => {
    const user = userEvent.setup();
    overview.mockResolvedValue({
      signature: { image: "data:image/png;base64,AA", set_at: "2026-11-20T10:00:00Z" },
      name_stamp: null,
      seals: [],
      can_manage_seals: false,
    });
    renderPage();
    expect(await screen.findByText(/^Set 20 Nov 2026/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove your signature?" });
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeMark).toHaveBeenCalled());
    expect(await screen.findByText("Your signature is removed.")).toBeInTheDocument();
  });

  it("pages the history: one more row than the page says there is a next", async () => {
    const user = userEvent.setup();
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...ROW, signature_id: `s-${from + i}`, document_number: `DOC-${from + i}` }));
    history.mockImplementation(async (p?: { offset?: number }) => (p?.offset ? page(26, 3) : page(1, 26)));
    renderPage();
    expect(await screen.findByText("DOC-25")).toBeInTheDocument();
    expect(screen.queryByText("DOC-26")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect(await screen.findByText("DOC-28")).toBeInTheDocument();
    expect(history).toHaveBeenLastCalledWith({ limit: 26, offset: 25 });
    expect(screen.queryByRole("button", { name: "Load More" })).not.toBeInTheDocument();
  });

  it("says plainly when signatures are off for the company, with no cards", async () => {
    overview.mockRejectedValue(new ApiError("FEATURE_DISABLED", "Feature 'signatures' is off for this tenant", 403));
    renderPage();
    expect(await screen.findByText("Signatures are not turned on for your company.")).toBeInTheDocument();
    expect(screen.queryByText(/Feature 'signatures'/)).not.toBeInTheDocument();
    expect(screen.queryByText("Signing History")).not.toBeInTheDocument();
  });

  it("prints a long legal name in full, never cut off (SIG-02)", async () => {
    const LONG = "Smart Logistics Solutions Cameroun Société Anonyme avec Conseil d'Administration";
    overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: true });
    sealBoard.mockResolvedValueOnce({
      companies: [{ entity_id: "e-1", legal_name: LONG, seal: null, holders: [] }],
      people: [],
    } as never);
    renderPage();
    const heading = await screen.findByRole("heading", { name: LONG });
    expect(heading).not.toHaveClass("truncate");
  });

  it("shows a picked seal as it will be saved, and says when the background stays (SIG-01)", async () => {
    const user = userEvent.setup();
    overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: true });
    sealBoard.mockResolvedValueOnce({
      companies: [{ entity_id: "e-1", legal_name: "Smart LS", seal: null, holders: [] }],
      people: [],
    } as never);
    previewSeal.mockResolvedValueOnce({ image: "data:image/png;base64,BBBB", background_removed: false });
    renderPage();
    const section = (await screen.findByRole("heading", { name: "Smart LS" })).closest("section") as HTMLElement;
    const input = section.querySelector("input[type=file]") as HTMLInputElement;
    await user.upload(input, new File([new Uint8Array([137, 80, 78, 71])], "seal.png", { type: "image/png" }));
    expect(await within(section).findByText("Will Be Saved As")).toBeInTheDocument();
    await waitFor(() => expect(previewSeal).toHaveBeenCalled());
    expect(previewSeal.mock.calls[0][0]).toBe("e-1");
    expect(await within(section).findByText(/background is not one plain colour/i)).toBeInTheDocument();
  });
});
