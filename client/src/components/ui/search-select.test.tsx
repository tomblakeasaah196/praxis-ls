/**
 * Opening a SearchSelect asks for "all", not for "matches for nothing".
 *
 * It sent `?q=&limit=20` before anything was typed. List endpoints whose `q`
 * is `min(1)` refuse that with a 422, which this control swallows as "no
 * results", so the costing picker on Quotation Lines opened empty every time
 * (VALIDATION_ERROR: q in the Faults screen, 21 Nov 2026).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const tenantMock = vi.fn(async (_path: string) => [] as unknown[]);
vi.mock("@/lib/api-client", () => ({ tenant: (path: string) => tenantMock(path) }));

import { SearchSelect } from "./search-select";

const renderIt = () =>
  render(
    <SearchSelect
      path="/costings"
      label="Costing"
      getLabel={(r) => String(r.doc_number ?? "")}
      getKey={(r) => String(r.costing_id ?? "")}
      onSelect={() => {}}
    />,
  );

beforeEach(() => tenantMock.mockClear());

describe("SearchSelect query", () => {
  it("sends no q on opening", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    await waitFor(() => expect(tenantMock).toHaveBeenCalled());
    expect(tenantMock).toHaveBeenLastCalledWith("/costings?limit=20");
  });

  it("sends the trimmed search word once one is typed", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Costing" }), { target: { value: "  CST 12 " } });
    await waitFor(() => expect(tenantMock).toHaveBeenLastCalledWith("/costings?q=CST%2012&limit=20"));
  });

  it("treats spaces alone as no search word", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Costing" }), { target: { value: "   " } });
    await waitFor(() => expect(tenantMock).toHaveBeenCalled());
    expect(tenantMock.mock.calls.every(([p]) => !p.includes("q="))).toBe(true);
  });
});
