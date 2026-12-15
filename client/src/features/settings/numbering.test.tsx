import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";

/**
 * Settings › Document Numbering (Settings & Admin audit, 15/12/2026).
 *
 *   DN-01  what is typed is sent, "" included;
 *   DN-02  no Prefix field: each company's Document Prefix leads (D4);
 *   DN-08  a change to a series that has issued numbers is confirmed;
 *   DN-09  each company's next number, from the server's counters (D5);
 *   DN-13  a view-only role gets no inputs and no Save Scheme.
 */

let canEdit = true;
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => (action === "edit" ? canEdit : true) };
});

const READ = {
  module_key: "MOD-51",
  scheme: { code: "INV", padding: 5, reset: "yearly", separator: "-" },
  default_code: "INV",
  is_default: false,
  preview: "SLAS-INV-2026-00044",
  entities: [
    {
      entity_id: "e1", code: "SLAS", name: "Smart LS Agency", prefix: "SLAS", calendar_year: 2026,
      next: { yearly: 44, never: 1 }, next_number: "SLAS-INV-2026-00044",
      start_seq: null, issued_this_period: true, issued_ever: true,
    },
    {
      entity_id: "e2", code: "SLTR", name: "Smart LS Transit", prefix: "SLTR", calendar_year: 2026,
      next: { yearly: 1, never: 1 }, next_number: "SLTR-INV-2026-00001",
      start_seq: null, issued_this_period: false, issued_ever: false,
    },
  ],
};

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...args: unknown[]) => tenant(...args) };
});

import { NumberingEditor } from "./numbering";

beforeEach(() => {
  canEdit = true;
  tenant.mockReset();
  tenant.mockImplementation(async (_path: string, init?: { method?: string; body?: { scheme?: object } }) =>
    init?.method === "PUT" ? { ...READ, scheme: { ...READ.scheme, ...(init.body?.scheme || {}) } } : READ,
  );
});

describe("NumberingEditor", () => {
  it("shows each company's next number with its own prefix, and no Prefix field (DN-09, DN-02)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    expect(await screen.findByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-2026-00044");
    expect(screen.getByTestId("next-SLTR")).toHaveTextContent("SLTR-INV-2026-00001");
    expect(screen.queryByLabelText(/^Prefix/)).toBeNull();
    // The module key is not printed beside the name (DN-16).
    expect(screen.queryByText("MOD-51")).toBeNull();
  });

  it("still draws the scheme when the read carries no companies (no crash on .map)", async () => {
    tenant.mockImplementation(async () => ({ module_key: "MOD-51", scheme: READ.scheme, default_code: "INV" }));
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    expect(await screen.findByLabelText(/^Code/)).toHaveValue("INV");
    expect(screen.queryByTestId("next-SLAS")).toBeNull();
  });

  it("previews an edit with the server's counter", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const padding = await screen.findByLabelText(/^Padding/);
    fireEvent.change(padding, { target: { value: "4" } });
    expect(screen.getByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-2026-0044");
  });

  it("sends an empty Code as empty, after confirming what changes (DN-01, DN-08)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const code = await screen.findByLabelText(/^Code/);
    fireEvent.change(code, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Scheme/ }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText(/SLAS-INV-2026-00044 → SLAS-2026-00044/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Change Numbering/ }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/numbering-schemes/MOD-51", expect.objectContaining({ method: "PUT" })));
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT");
    expect(put?.[1].body).toEqual({ scheme: { code: "", padding: 5, reset: "yearly", separator: "-" } });
  });

  it("gives a view-only role no inputs and no Save Scheme (DN-13)", async () => {
    canEdit = false;
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const code = await screen.findByLabelText(/^Code/);
    expect(code).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /Save Scheme/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Set Starting Number/ })).toBeNull();
  });

  it("offers a starting number only where nothing is issued (D5)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    await screen.findByTestId("next-SLAS");
    // SLAS has issued this year; SLTR has not.
    expect(screen.getAllByRole("button", { name: /Set Starting Number/ })).toHaveLength(1);
  });
});

describe("Reset: Never", () => {
  it("previews the never-reset counter with no year", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const reset = await screen.findByLabelText(/^Reset/);
    fireEvent.change(reset, { target: { value: "never" } });
    expect(screen.getByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-00001");
  });
});
