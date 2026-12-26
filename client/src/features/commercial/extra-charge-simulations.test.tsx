/**
 * The extra-charge simulator, as a person uses it (owner, 26/12/2026).
 *
 * 1. There is no Calculate button: the answer comes as soon as the port, the
 *    unloading date and one container are there.
 * 2. Rates that are not a line's or a port's own say Estimate, in one word.
 * 3. A saved simulation says what it said that day, and is counted again only
 *    once something in it is changed.
 * 4. Only whoever holds Approve can change a rate; the others read it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { asked, containerTypes, estimate, rates } from "@/test/extra-charges";
import type { Estimate } from "@/lib/extra-charges";
import { money } from "@/lib/format";
import { setLang } from "@/lib/i18n";

const net = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: Record<string, unknown> }[],
  saved: [] as unknown[],
  file: null as unknown,
  may: null as string[] | null,
  answer: null as ((body: Record<string, unknown>) => unknown) | null,
}));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const body = (o.body ?? {}) as Record<string, unknown>;
    net.calls.push({ path, method: o.method ?? "GET", body });
    if (path.startsWith("/extra-charge-simulations/rates")) return structuredClone(rates);
    if (path.startsWith("/extra-charge-simulations/preview")) return net.answer!(body);
    if (path.startsWith("/extra-charge-simulations/file/")) return structuredClone(net.file);
    if (path === "/extra-charge-simulations") return o.method === "POST" ? {} : structuredClone(net.saved);
    if (path.includes("CONTAINER_TYPE")) return containerTypes;
    if (path.startsWith("/currencies") || path.includes("currenc")) return [{ code: "XAF", name: "CFA franc", is_active: true }];
    return [];
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (path: string) => ({ data: await tenant(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock({ is_ceo: true }));
vi.mock("@/lib/route-access", async (original) => {
  const actual = await original<typeof import("@/lib/route-access")>();
  return { ...actual, useCan: () => (action: string) => net.may === null || net.may.includes(action) };
});

import { ExtraChargeSimulationsPage } from "./extra-charge-simulations";

const CHROME = "/extra-charge-simulations";
const previews = () => net.calls.filter((c) => c.path === `${CHROME}/preview`);
const window_ = () => screen.getByRole("dialog");
/** The list draws each row twice, for a phone and for a table: this is the table's. */
const row = async (name: RegExp) =>
  (await screen.findAllByText(name)).map((e) => e.closest("tr")).find(Boolean) as HTMLElement;

beforeEach(() => {
  net.calls.length = 0;
  net.saved = [];
  net.file = null;
  net.may = null;
  net.answer = () => structuredClone(estimate);
});

const savedRow = {
  extra_charge_simulation_id: "11111111-1111-4111-8111-111111111111",
  dossier_id: null, dossier_ref: null, shipping_line: "Maersk", gate_out: "2026-12-31",
  total_ht: "1273456", total_amount: "1518596", currency: "XAF", created_at: "2026-12-26T10:00:00Z",
  asked, result: estimate,
};

describe("a new simulation", () => {
  it("answers as soon as it knows the port, the date and a container, and never before", async () => {
    const user = userEvent.setup();
    renderScreen(<ExtraChargeSimulationsPage />);
    await user.click((await screen.findAllByRole("button", { name: "New Simulation" }))[0]);
    const w = within(await screen.findByRole("dialog"));
    expect(w.getByText("Fill in the unloading date and the containers")).toBeVisible();
    // The port whose rates are its own is already chosen.
    expect(w.getByText("Douala")).toBeVisible();

    await user.type(w.getByLabelText(/^Unloaded On/), "01/12/2026");
    fireEvent.blur(w.getByLabelText(/^Unloaded On/));
    await new Promise((r) => setTimeout(r, 400));
    expect(previews()).toHaveLength(0);

    await user.click(w.getByRole("combobox", { name: "Container type, line 1" }));
    await user.click(await screen.findByRole("option", { name: /40' HC/ }));
    await waitFor(() => expect(previews()).toHaveLength(1));
    expect(previews()[0].body).toMatchObject({
      arrived_on: "2026-12-01", zone: "CITY", leave_on: null, discount_percent: null,
      containers: [{ container_type_ref_id: containerTypes[0].ref_id, qty: 1 }],
    });

    expect(await w.findByText(money(estimate.today.total, "XAF"))).toBeVisible();
    expect(w.getByText("15 days ago")).toBeVisible();
    expect(w.getByText("Estimate")).toBeVisible();
    expect(await axe(window_())).toHaveNoViolations();
  });

  it("opens Storage into the parts of whoever shares it", async () => {
    const user = userEvent.setup();
    net.saved = [{ ...savedRow, result: { ...estimate, charges: estimate.charges.map((c) => (c.code === "STORAGE" ? { ...c, shares: [{ name: "PAD", amount: 47628 }, { name: "RTC", amount: 47628 }] } : c)) } }];
    renderScreen(<ExtraChargeSimulationsPage />);
    await user.click(await row(/^Maersk$/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.queryByText("PAD share")).toBeNull();
    await user.click(w.getByRole("button", { name: "Storage" }));
    expect(w.getByText("PAD share")).toBeVisible();
    expect(w.getByText("RTC share")).toBeVisible();
  });

  it("sends a discount only as a try, beside the full price", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    net.answer = (b) => ({ ...structuredClone(estimate), discount: { percent: b.discount_percent, on: 778200, amount: 233460, total: 1039996 } }) as Estimate;
    renderScreen(<ExtraChargeSimulationsPage />);
    await user.click(await row(/^Maersk$/));
    const w = within(await screen.findByRole("dialog"));
    await user.type(w.getByLabelText("Try a Discount (%)"), "30");
    await waitFor(() => expect(previews().at(-1)?.body.discount_percent).toBe(30));
    // The figures never left the screen, so the box kept its place while typing.
    expect(w.getByLabelText("Try a Discount (%)")).toHaveFocus();
    expect(await w.findByText("With 30% off, before VAT")).toBeVisible();
    expect(w.getByText(money(1039996, "XAF"))).toBeVisible();
    expect(w.getByText(money(estimate.total, "XAF"))).toBeVisible();
  });
});

describe("a saved simulation", () => {
  it("says what it said that day until something is changed", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    renderScreen(<ExtraChargeSimulationsPage />);
    await user.click(await row(/^Maersk$/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.getByText(/As saved on 26 Dec 2026/)).toBeVisible();
    await new Promise((r) => setTimeout(r, 400));
    expect(previews()).toHaveLength(0);
    expect(w.getByRole("button", { name: "Save Changes" })).toBeDisabled();

    await user.type(w.getByLabelText(/^Free Days at the Port/), "21");
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ free_port_days: 21 }));
    await waitFor(() => expect(w.getByRole("button", { name: "Save Changes" })).toBeEnabled());
    expect(w.queryByText(/As saved on/)).toBeNull();
    await user.click(w.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(net.calls.some((c) => c.method === "PATCH" && c.path.endsWith(savedRow.extra_charge_simulation_id))).toBe(true));
  });

  it("from before the present calculation shows the total that was kept", async () => {
    net.saved = [{ ...savedRow, asked: null, result: null }];
    renderScreen(<ExtraChargeSimulationsPage />);
    await userEvent.click(await row(/^Maersk$/));
    expect(await screen.findByText(/Only the total of this one was kept/)).toBeVisible();
  });

  it("offers no way to save to somebody who may only look", async () => {
    net.may = ["view"];
    net.saved = [savedRow];
    renderScreen(<ExtraChargeSimulationsPage />);
    await userEvent.click(await row(/^Maersk$/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.queryByRole("button", { name: /^Save/ })).toBeNull();
  });
});

describe("the rates", () => {
  it("are red until they are the port's or the line's own", async () => {
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    expect(within(await row(/^Douala$/)).getByText("Own Rates")).toBeVisible();
    expect(within(await row(/^Kribi$/)).getByText("Estimate")).toBeVisible();
    expect(within(await row(/^MSC/)).getByText("Borrowed from Maersk")).toBeVisible();
  });

  it("start from the borrowed ones, and save as that line's own", async () => {
    const user = userEvent.setup();
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    await user.click(await row(/^MSC/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.getByText(/has no rates of its own yet/)).toBeVisible();
    const cell = w.getByLabelText("40' Dry, Demurrage, First Price");
    expect(cell).toHaveValue("13465");
    fireEvent.change(cell, { target: { value: "14 000" } });
    expect(await axe(window_())).toHaveNoViolations();
    await user.click(w.getByRole("button", { name: "Save Rates" }));
    await waitFor(() => expect(net.calls.some((c) => c.method === "PUT")).toBe(true));
    const sent = net.calls.find((c) => c.method === "PUT")!;
    expect(sent.path).toBe(`${CHROME}/rates/line`);
    expect(sent.body).toMatchObject({ rate_provider_id: rates.lines[2].rate_provider_id, country: "CM", is_estimate: false, source_name: null });
    expect((sent.body.body as { prices: { DRY: { 40: { first: number } } } }).prices.DRY[40].first).toBe(14000);
  });

  it("refuse a word where a price goes, under its box", async () => {
    const user = userEvent.setup();
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    await user.click(await row(/^MSC/));
    const w = within(await screen.findByRole("dialog"));
    fireEvent.change(w.getByLabelText("40' Dry, Detention"), { target: { value: "ask" } });
    await user.click(w.getByRole("button", { name: "Save Rates" }));
    expect(await w.findByText("Enter a price, 0 or more.")).toBeVisible();
    expect(net.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("of a port take a new step and refuse shares that do not make 100", async () => {
    const user = userEvent.setup();
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    await user.click(await row(/^Douala$/));
    const w = within(await screen.findByRole("dialog"));
    expect(await axe(window_())).toHaveNoViolations();
    await user.click(w.getByRole("button", { name: "Add a Step" }));
    fireEvent.change(w.getByLabelText("Step 4, up to day"), { target: { value: "100" } });
    fireEvent.change(w.getByLabelText("Share 1, in percent"), { target: { value: "40" } });
    await user.click(w.getByRole("button", { name: "Save Rates" }));
    expect(await w.findByText("The parts must come to 100 % together.")).toBeVisible();
    fireEvent.change(w.getByLabelText("Share 2, in percent"), { target: { value: "60" } });
    await user.click(w.getByRole("button", { name: "Save Rates" }));
    await waitFor(() => expect(net.calls.some((c) => c.method === "PUT")).toBe(true));
    const body = net.calls.find((c) => c.method === "PUT")!.body.body as { storage: { bands: { to: number | null }[]; shares: { percent: number }[] } };
    expect(body.storage.bands.map((b) => b.to)).toEqual([20, 40, 70, 100, null]);
    expect(body.storage.shares.map((s) => s.percent)).toEqual([40, 60]);
  });

  it("can be read, not changed, without Approve", async () => {
    net.may = ["view", "create", "edit"];
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    await userEvent.click(await row(/^Douala$/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.getByLabelText("Step 1, up to day")).toBeDisabled();
    expect(w.queryByRole("button", { name: "Save Rates" })).toBeNull();
  });
});

describe("in French", () => {
  it("says the trade's own words", async () => {
    setLang("fr");
    try {
      net.saved = [savedRow];
      renderScreen(<ExtraChargeSimulationsPage />);
      await userEvent.click(await row(/^Maersk$/));
      const w = within(await screen.findByRole("dialog"));
      for (const word of ["Surestaries", "Magasinage", "Encombrement", "Branchement frigo", "Détention", "Franchise jusqu'au", "Estimation"]) expect(w.getByText(word)).toBeVisible();
    } finally {
      setLang("en");
    }
  });
});
