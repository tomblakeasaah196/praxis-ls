/** Which record an address shows, for a note to be about it. */
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refAt, useAround } from "./on-screen";

const api = vi.hoisted(() => ({ around: vi.fn(async (_ref: string | null) => ({ record: null, meeting: null })) }));
vi.mock("@/lib/notes-api", async (real) => ({ ...(await real<object>()), ...api }));
const compact = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/use-media-query", async (real) => ({ ...(await real<object>()), useIsCompact: () => compact.on }));

const ID = "0f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e11";

describe("the record on screen", () => {
  it.each([
    [`/operations/files/${ID}`, "", `dossier:${ID}`],
    [`/operations/files/${ID}/`, "?tab=costs", `dossier:${ID}`],
    ["/operations/files", `?focus=${ID}`, `dossier:${ID}`],
    ["/master/clients", `?focus=${ID}`, `client:${ID}`],
    ["/billing/invoices", `?focus=${ID}`, `invoice:${ID}`],
    [`/documents/FINAL_INVOICE/${ID}`, "?title=INV-1", `invoice:${ID}`],
    [`/documents/PURCHASE_ORDER/${ID}`, "", `purchase_order:${ID}`],
    ["/procurement/purchase-orders", `?focus=${ID}`, `purchase_order:${ID}`],
    [`/procurement/purchase-orders/${ID}`, "", `purchase_order:${ID}`],
    ["/payments/payables", `?focus=${ID}`, `supplier_invoice:${ID}`],
    ["/workspace/calendar", `?event=${ID}`, `calendar_event:${ID}`],
  ])("%s%s", (path, search, ref) => expect(refAt(path, search)).toBe(ref));

  it("is nothing on a list, on a record a note is not linked to, or with something that is not an id", () => {
    expect(refAt("/operations/files", "")).toBeNull();
    expect(refAt("/operations/files/new", "")).toBeNull();
    expect(refAt(`/sales/leads/${ID}`, "")).toBeNull();
    expect(refAt(`/documents/PAYSLIP/${ID}`, "")).toBeNull();
    expect(refAt("/hr/employees", `?focus=${ID}`)).toBeNull();
    expect(refAt("/billing/invoices", "?focus=1")).toBeNull();
  });
});

describe("My Notes opened just after a record is closed", () => {
  beforeEach(() => api.around.mockClear());
  afterEach(() => vi.useRealTimers());

  /** On the file, then back on its list, then My Notes. */
  const closeThenOpen = (between = () => {}) => {
    const client = new QueryClient();
    const view = renderHook(({ open }) => ({ around: useAround(open), go: useNavigate() }), {
      initialProps: { open: false },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[`/operations/files?focus=${ID}`]}>{children}</MemoryRouter>
        </QueryClientProvider>
      ),
    });
    act(() => void view.result.current.go("/operations/files"));
    act(between);
    client.clear();
    api.around.mockClear();
    view.rerender({ open: true });
  };

  it("still offers the record on a phone, where it covered the icon", async () => {
    compact.on = true;
    closeThenOpen();
    await waitFor(() => expect(api.around).toHaveBeenCalledWith(`dossier:${ID}`));
  });

  it("lets it go after five minutes", async () => {
    compact.on = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    closeThenOpen(() => void vi.advanceTimersByTime(5 * 60_000 + 1));
    await waitFor(() => expect(api.around).toHaveBeenCalledWith(null));
    expect(api.around).not.toHaveBeenCalledWith(`dossier:${ID}`);
  });

  it("offers only what is on the screen on a computer", async () => {
    compact.on = false;
    closeThenOpen();
    await waitFor(() => expect(api.around).toHaveBeenCalledWith(null));
    expect(api.around).not.toHaveBeenCalledWith(`dossier:${ID}`);
  });
});
