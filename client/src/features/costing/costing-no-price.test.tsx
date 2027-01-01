/**
 * A charge nobody has priced (owner's costing session, 26/12/2026).
 *
 * It arrived as 0 and went for approval as a charge that costs nothing. The
 * sheet shows it empty now, says how many are left to price, and a costing is
 * not sent for approval before each has a price. A 0 somebody types is one.
 */
import i18n from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: unknown };
const calls: Call[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const answer = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method || "GET", body: o.body });
    const bare = path.split("?")[0];
    const key = Object.keys(routes.current).filter((k) => bare === k || bare.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
    const found = key ? routes.current[key] : [];
    if (found instanceof Error) throw found;
    return found;
  };
  return {
    ...actual,
    tenant: answer,
    tenantPaged: async (path: string) => ({ data: await answer(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ApiError } from "@/lib/api-client";
import { CostingSheet360Page } from "./costing-sheet-360";

const line = (n: number, label: string, more: Record<string, unknown> = {}) => ({
  costing_line_id: `l-${n}`, dictionary_item_id: `di-${n}`, label, qty: 2, unit_cost: 0, is_disbursement: false, tax_code_id: null, line_no: n, price_missing: false, ...more,
});
const HAULAGE = line(1, "Haulage", { unit_cost: 150_000 });
const TOLL = line(2, "Toll", { price_missing: true });
const DEMURRAGE = line(3, "Demurrage", {
  price_missing: true, item_label_en: "Demurrage", item_label_fr: "Surestaries", container_type_ref_id: "ct-1",
  container_type_en: "40' High Cube", container_type_fr: "40' High Cube", container_type_code: "FT40HC",
});
const SHEET = {
  costing_id: "c-1", doc_number: null, dossier_id: null, status: "DRAFT", currency: "XAF", exchange_rate_to_xaf: 1, correctable: true, returns: [],
  created_at: "2026-12-20T09:00:00Z", lines: [HAULAGE, TOLL, DEMURRAGE],
  request: { quote_request_id: "q1", company_name: "Acme", service_type_id: "st-1", service_name_en: "Haulage" },
};
const open = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
  routes.current = { "/costings/c-1": { ...SHEET, ...over }, ...more };
  return renderScreen(<CostingSheet360Page />, { path: "/costing/costing/c-1", pattern: "/costing/costing/:costingId" });
};
const posted = (suffix: string) => calls.filter((c) => c.method !== "GET" && c.path.endsWith(suffix));
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => { calls.length = 0; });
afterEach(async () => { await i18n.changeLanguage("en"); });

describe("a line with a name and no charge", () => {
  it("says which it is in its box, for whoever corrects it", async () => {
    open({ lines: [HAULAGE, line(2, "Crane hire", { dictionary_item_id: null, unit_cost: 90_000 })] });
    expect(await screen.findByText("Pick the charge: Crane hire")).toBeInTheDocument();
    expect(screen.queryByText(/^Pick the charge: Haulage/)).toBeNull();
  });
});

describe("a charge nobody has priced", () => {
  it("has an empty box and no total, and the sheet says how many are left", async () => {
    open();
    const toll = await screen.findByLabelText(/^Unit cost, Toll/);
    expect(toll).toHaveValue("");
    expect(toll).toHaveAttribute("placeholder", "No price yet");
    expect(screen.getByLabelText(/^Unit cost, Haulage/)).toHaveValue("150,000");
    expect(screen.getByText("2 charges without a price")).toBeInTheDocument();
  });

  it("stops the costing on its way to approval, names each charge with its box, and marks what to fill in", async () => {
    open();
    await screen.findByLabelText(/^Unit cost, Toll/);
    fireEvent.click(button("Submit for Approval"));
    expect(await screen.findByText(/No price yet for Toll, Demurrage \(40' High Cube\)\. Type it, or 0 if it costs nothing, then submit again\./)).toBeInTheDocument();
    expect(posted("/status")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText(/^Unit cost, Toll/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/^Unit cost, Haulage/)).not.toHaveAttribute("aria-invalid", "true");
    expect(await axe(screen.getByLabelText(/^Unit cost, Toll/).closest("tr, li, div")!)).toHaveNoViolations();
  });

  it("takes a typed 0 as its price, and saves an emptied box as none", async () => {
    open({ lines: [HAULAGE, TOLL] });
    const toll = await screen.findByLabelText(/^Unit cost, Toll/);
    fireEvent.click(button("Submit for Approval"));
    await screen.findByText(/No price yet for Toll\./);
    fireEvent.change(toll, { target: { value: "0" } });
    expect(screen.getByLabelText(/^Unit cost, Toll/)).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("1 charge without a price")).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Unit cost, Haulage/), { target: { value: "" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const { lines } = calls.find((c) => c.method === "PATCH")!.body as { lines: { label: string; unit_cost: number | null }[] };
    expect(lines.map((l) => [l.label, l.unit_cost])).toEqual([["Haulage", null], ["Toll", 0]]);
  });

  it("is said in the families view, and in the list of what changed since the approval", async () => {
    open({
      lines: [HAULAGE, TOLL],
      amendment: {
        added: [{ key: "b", label: "Weighing", qty: 1, unit_cost: 0, amount: 0, delta: 0, is_disbursement: false, price_missing: true }], removed: [],
        changed: [{ key: "a", label: "Toll", qty: 1, unit_cost: 0, amount: 0, delta: -5000, was_amount: 5000, is_disbursement: false, price_missing: true }],
        unchanged_count: 1, before_ht: 305_000, after_ht: 300_000, delta_ht: -5000, delta_percent: -1.6, has_changes: true, since_revision: 1, approved_at: "2026-12-22T09:00:00Z",
      },
    });
    expect(await screen.findByText(/^5,000 XAF → No price yet$/)).toBeInTheDocument();
    const before = screen.getAllByText(/No price yet/).length;
    fireEvent.click(screen.getByRole("radio", { name: /^By Family/ }));
    expect((await screen.findAllByText(/No price yet/)).length).toBeGreaterThanOrEqual(before);
    expect(screen.queryByLabelText(/^Unit cost, Toll/)).toBeNull();
  });

  it("reads in French, from the sheet and from the server's own refusal", async () => {
    await i18n.changeLanguage("fr");
    open({ lines: [HAULAGE, DEMURRAGE] });
    expect(await screen.findByText("1 frais sans prix")).toBeInTheDocument();
    fireEvent.click(button("Soumettre pour approbation"));
    expect(await screen.findByText(/Pas encore de prix pour Surestaries \(40' High Cube\)\. Saisissez-le, ou 0 si cela ne coûte rien, puis soumettez de nouveau\./)).toBeInTheDocument();
  });

  it("puts the server's refusal in the reader's words when somebody else emptied the price meanwhile", async () => {
    await i18n.changeLanguage("fr");
    open({ lines: [HAULAGE] }, {
      "/costings/c-1/status": new ApiError("LINE_NEEDS_PRICE", "No price yet for Demurrage. Type it, or 0 if it costs nothing, then submit again.", 422, { lines: [DEMURRAGE] } as never),
    });
    await screen.findByLabelText(/^Coût unitaire, Haulage/);
    fireEvent.click(button("Soumettre pour approbation"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Soumettre pour approbation" }));
    expect(await screen.findByText(/Pas encore de prix pour Surestaries \(40' High Cube\)\./)).toBeInTheDocument();
  });
});
