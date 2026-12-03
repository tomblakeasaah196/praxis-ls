/**
 * My Signature (14800): the history shows the FULL address to its owner, "That
 * Wasn't Me" asks first and then signs the person out, and Company Seals is
 * drawn only for holders of the signature settings permission.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const logout = vi.fn(async () => {});
vi.mock("@/app/auth/auth-context", () => ({
  useAuth: () => ({ user: { user_id: "u-1", email: "a@b.cm" }, logout }),
}));

const overview = vi.fn();
const history = vi.fn();
const disown = vi.fn(async (id: string) => ({ signature_id: id }));
const sealBoard = vi.fn(async () => ({ companies: [], people: [] }));
vi.mock("@/lib/my-signature-api", async () => {
  const real = await vi.importActual<typeof import("@/lib/my-signature-api")>("@/lib/my-signature-api");
  return {
    ...real,
    getMySignature: () => overview(),
    getHistory: () => history(),
    disown: (id: string) => disown(id),
    getSealBoard: () => sealBoard(),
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
  });

  it("shows Company Seals to an administrator of signature settings", async () => {
    overview.mockResolvedValue({ signature: null, name_stamp: null, seals: [], can_manage_seals: true });
    renderPage();
    expect(await screen.findByText("Company Seals")).toBeInTheDocument();
    await waitFor(() => expect(sealBoard).toHaveBeenCalled());
  });
});
