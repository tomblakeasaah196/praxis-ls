/**
 * Tracker APR-03: maternity leave carries its document, picked in the leave
 * window and sent first, so the request can say which document it is. Sick
 * leave asks for none.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});
const uploadLeaveEvidence = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, uploadLeaveEvidence: (...a: unknown[]) => uploadLeaveEvidence(...a) };
});
vi.mock("@/lib/image-compress", async () => {
  const actual = await vi.importActual<typeof import("@/lib/image-compress")>("@/lib/image-compress");
  return { ...actual, compressImage: async (f: File) => f };
});

import { RequestLeaveForm } from "./my-hr";

const BALANCES = [
  { leave_type_id: "lt-sick", code: "SICK", name: "Sick leave", balance: 10, requires_document: false },
  { leave_type_id: "lt-mat", code: "MATERNITY", name: "Maternity leave", balance: 98, requires_document: true },
];

beforeEach(() => {
  tenant.mockReset();
  // The form also asks what the dates would cost; that answer is not the point here.
  tenant.mockImplementation(async (path: string) =>
    path.startsWith("/leave/mine/quote")
      ? { limited: false, year: 2027, projected: true, available: null, left: null, allow_negative: false, days: 5 }
      : { leave_request_id: "lr-1" });
  uploadLeaveEvidence.mockReset();
  uploadLeaveEvidence.mockImplementation(async (_f: File, _who: string | null, ctx?: { onProgress?: (n: number) => void }) => {
    ctx?.onProgress?.(100);
    return { doc_id: "doc-9", file_name: "certificate.pdf" };
  });
});

function view() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter>
          <RequestLeaveForm balances={BALANCES as never} onClose={() => {}} onSaved={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function fillDates(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.type(within(dialog).getByRole("textbox", { name: /^From/ }), "05012027");
  await user.type(within(dialog).getByRole("textbox", { name: /^To/ }), "09012027");
}

describe("leave evidence in the leave window", () => {
  it("sick leave asks for no document and sends at once", async () => {
    const user = userEvent.setup();
    view();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Supporting Document")).not.toBeInTheDocument();
    await fillDates(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Send Request" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/leave/mine", expect.objectContaining({ method: "POST" })));
    expect(uploadLeaveEvidence).not.toHaveBeenCalled();
  });

  it("maternity leave cannot be sent without its document, and carries it once picked", async () => {
    const user = userEvent.setup();
    view();
    const dialog = await screen.findByRole("dialog");
    choose(within(dialog).getByRole("combobox", { name: /Type/ }), "lt-mat");
    expect(await within(dialog).findByText("Supporting Document")).toBeInTheDocument();
    await fillDates(user, dialog);
    expect(within(dialog).getByRole("button", { name: "Send Request" })).toBeDisabled();

    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["%PDF-1.4"], "certificate.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Send Request" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Send Request" }));

    await waitFor(() => expect(uploadLeaveEvidence).toHaveBeenCalled());
    // Filed on the caller's own record (no employee id from the form).
    expect(uploadLeaveEvidence.mock.calls[0][1]).toBeNull();
    await waitFor(() =>
      expect(tenant).toHaveBeenCalledWith(
        "/leave/mine",
        expect.objectContaining({ body: expect.objectContaining({ leave_type_id: "lt-mat", document_vault_id: "doc-9" }) }),
      ),
    );
  });
});
