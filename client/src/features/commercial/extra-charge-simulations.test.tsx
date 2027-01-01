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
import { Route, Routes, useLocation } from "react-router-dom";
import { rowOffers } from "@/test/register-row";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { asked, containerTypes, estimate, rates } from "@/test/extra-charges";
import { priceIn, type Estimate } from "@/lib/extra-charges";
import { money } from "@/lib/format";
import { setLang } from "@/lib/i18n";

const net = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: Record<string, unknown> }[],
  saved: [] as unknown[],
  rates: null as unknown,
  files: [] as unknown[],
  file: null as ((id: string) => Promise<unknown>) | null,
  may: null as string[] | null,
  answer: null as ((body: Record<string, unknown>) => unknown) | null,
}));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const body = (o.body ?? {}) as Record<string, unknown>;
    net.calls.push({ path, method: o.method ?? "GET", body });
    if (path.startsWith("/extra-charge-simulations/rates")) return structuredClone(net.rates ?? rates);
    if (path.startsWith("/extra-charge-simulations/preview")) return net.answer!(body);
    if (path.startsWith("/extra-charge-simulations/file/")) return net.file!(path.split("/").at(-1)!);
    if (path.startsWith("/operations")) return structuredClone(net.files);
    if (path.split("?")[0] === "/extra-charge-simulations") return structuredClone(o.method === "POST" ? { ...(net.saved[0] as object), extra_charge_simulation_id: "new-one" } : net.saved);
    if (path.startsWith("/extra-charge-simulations/")) return structuredClone(net.saved[0]);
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

import { ExtraChargeSimulationPage } from "./extra-charge-simulation-360";
import { ExtraChargeSimulationsPage } from "./extra-charge-simulations";

const CHROME = "/extra-charge-simulations";
const previews = () => net.calls.filter((c) => c.path === `${CHROME}/preview`);
const window_ = () => screen.getByRole("dialog");
/** The rates are drawn twice, for a phone and for a table: this is the table's row. */
const row = async (name: RegExp) =>
  (await screen.findAllByText(name)).map((e) => e.closest("tr")).find(Boolean) as HTMLElement;
const PATH = "/sales/extra-charge-simulation";
const Here = () => <output aria-label="Here">{useLocation().pathname + useLocation().search}</output>;
const at = () => screen.getByLabelText("Here").textContent;
const show = (path = PATH) =>
  renderScreen(
    <>
      <Routes>
        <Route path={PATH} element={<ExtraChargeSimulationsPage />} />
        <Route path={`${PATH}/new`} element={<ExtraChargeSimulationPage />} />
        <Route path={`${PATH}/:simulationId`} element={<ExtraChargeSimulationPage />} />
      </Routes>
      <Here />
    </>,
    { path },
  );
/** Its page, once it is drawn. */
const opened = async () => {
  await screen.findByText("The Shipment");
  return screen;
};
const openNew = () => {
  show(`${PATH}/new`);
  return opened();
};
const openSaved = () => {
  show(`${PATH}/${savedRow.extra_charge_simulation_id}`);
  return opened();
};

beforeEach(() => {
  net.calls.length = 0;
  net.saved = [];
  net.rates = null;
  net.files = [];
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
    const w = await openNew();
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
    expect(await axe(document.querySelector("section") as HTMLElement)).toHaveNoViolations();
  });

  it("opens Storage into the parts of whoever shares it", async () => {
    const user = userEvent.setup();
    net.saved = [{ ...savedRow, result: { ...estimate, charges: estimate.charges.map((c) => (c.code === "STORAGE" ? { ...c, shares: [{ name: "PAD", amount: 47628 }, { name: "RTC", amount: 47628 }] } : c)) } }];
    const w = await openSaved();
    expect(w.queryByText("PAD share")).toBeNull();
    await user.click(w.getByRole("button", { name: "Storage" }));
    expect(w.getByText("PAD share")).toBeVisible();
    expect(w.getByText("RTC share")).toBeVisible();
  });

  it("shows an estimated discount as the PDF says it: the charges, the discount, then the total with it", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    net.answer = (b) => ({ ...structuredClone(estimate), discount: { percent: b.discount_percent, on: 778200, amount: 233460, total: 1039996, vat: 200199, total_with_vat: 1240195 } }) as Estimate;
    const w = await openSaved();
    expect(w.queryByText("Subject to the agreement of the shipping line")).toBeNull();
    await user.type(w.getByLabelText("Estimated Discount (%)"), "30");
    await waitFor(() => expect(previews().at(-1)?.body.discount_percent).toBe(30));
    // The figures never left the screen, so the box kept its place while typing.
    expect(w.getByLabelText("Estimated Discount (%)")).toHaveFocus();
    expect(await w.findByText("Estimated Discount (30%)")).toBeVisible();
    for (const n of [estimate.total, -233460, 200199, 1240195]) expect(w.getByText(money(n, "XAF"))).toBeVisible();
    expect(w.getByText("Subject to the agreement of the shipping line")).toBeVisible();
  });
});

describe("a number that cannot be", () => {
  it("is said on its box, which keeps its place, and is neither counted nor saved", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    const w = await openSaved();
    const back = w.getByLabelText("Empty Back After (Days)");
    await user.type(back, "400");
    expect(await w.findByText("Enter a number of days, from 0 to 365.")).toBeVisible();
    expect(back).toHaveFocus();
    await new Promise((r) => setTimeout(r, 400));
    expect(previews().map((p) => p.body.return_days)).not.toContain(365);
    expect(previews().map((p) => p.body.return_days)).not.toContain(null);
    expect(w.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(w.getByRole("button", { name: "Simulation actions" })).toBeDisabled();
  });
});

describe("a saved simulation", () => {
  it("says what it said that day until something is changed", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    const w = await openSaved();
    expect(w.getByText(/As saved on 26 Dec 2026/)).toBeVisible();
    await new Promise((r) => setTimeout(r, 400));
    expect(previews()).toHaveLength(0);
    // Nothing changed, so nothing to save.
    expect(w.queryByRole("button", { name: "Save Changes" })).toBeNull();

    await user.type(w.getByLabelText(/^Free Time in Port/), "21");
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ free_port_days: 21 }));
    await waitFor(() => expect(w.getByRole("button", { name: "Save Changes" })).toBeEnabled());
    expect(w.queryByText(/As saved on/)).toBeNull();
    await user.click(w.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(net.calls.some((c) => c.method === "PATCH" && c.path.endsWith(savedRow.extra_charge_simulation_id))).toBe(true));
    // It stays on its page, and says again what is saved.
    expect(await w.findByText(/As saved on/)).toBeVisible();
    expect(at()).toBe(`${PATH}/${savedRow.extra_charge_simulation_id}`);
  });

  it("is saved as a new one behind the dots, which opens", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    const w = await openSaved();
    await user.type(w.getByLabelText(/^Free Time in Port/), "21");
    await waitFor(() => expect(w.getByRole("button", { name: "Simulation actions" })).toBeEnabled());
    await user.click(w.getByRole("button", { name: "Simulation actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save as New" }));
    await waitFor(() => expect(at()).toBe(`${PATH}/new-one`));
    expect(net.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("asks before a changed one is left by a link", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    const w = await openSaved();
    await user.type(w.getByLabelText(/^Free Time in Port/), "21");
    await user.click(w.getByRole("link", { name: /Extra-charge Simulation/ }));
    expect(await screen.findByText("Leave without saving?")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(at()).toBe(`${PATH}/${savedRow.extra_charge_simulation_id}`);
  });

  it("from before the present calculation is never written over", async () => {
    net.saved = [{ ...savedRow, asked: null, result: null }];
    const w = await openSaved();
    expect(w.getByText(/Saved before the present calculation/)).toBeVisible();
    expect(w.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(w.queryByRole("button", { name: "View" })).toBeNull();
    expect(w.getByRole("button", { name: "Save as New" })).toBeVisible();
  });

  it("offers no way to save to somebody who may only look", async () => {
    net.may = ["view"];
    net.saved = [savedRow];
    const w = await openSaved();
    expect(w.queryByRole("button", { name: /^Save/ })).toBeNull();
    await userEvent.type(w.getByLabelText(/^Free Time in Port/), "21");
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ free_port_days: 21 }));
    expect(w.queryByRole("button", { name: /^Save/ })).toBeNull();
  });
});

describe("the list", () => {
  it("has no button on its rows, and a row opens the simulation", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    show();
    const { open, buttons } = await rowOffers("Maersk");
    expect(buttons).toEqual([]);
    await user.click(open);
    expect(at()).toBe(`${PATH}/${savedRow.extra_charge_simulation_id}`);
    expect(await screen.findByRole("heading", { name: "Maersk" })).toBeVisible();
  });

  it("opens an empty one from New Simulation, and the one it saves", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    show();
    await user.click((await screen.findAllByRole("button", { name: "New Simulation" }))[0]);
    expect(at()).toBe(`${PATH}/new`);
    await opened();
    expect(screen.getByRole("button", { name: "Save Simulation" })).toBeDisabled();
    await user.type(screen.getByLabelText(/^Unloaded On/), "01/12/2026");
    fireEvent.blur(screen.getByLabelText(/^Unloaded On/));
    await user.click(screen.getByRole("combobox", { name: "Container type, line 1" }));
    await user.click(await screen.findByRole("option", { name: /40' HC/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Simulation" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save Simulation" }));
    await waitFor(() => expect(at()).toBe(`${PATH}/new-one`));
  });

  it("asks the server for what is searched and the total pressed", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    show();
    await user.click(await screen.findByRole("button", { name: /Without a File/ }));
    await user.type(screen.getByRole("searchbox"), "maersk");
    await waitFor(() => expect(net.calls.at(-1)?.path).toMatch(/made_for=NO_FILE/));
    await waitFor(() => expect(net.calls.at(-1)?.path).toMatch(/q=maersk/));
    expect(at()).toContain("made_for=NO_FILE");
  });
});

describe("what is done with a simulation", () => {
  it("prints the saved one at once, and saves a changed one first", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    const w = await openSaved();
    expect(w.getByRole("button", { name: "View" })).toBeEnabled();
    await user.type(w.getByLabelText(/^Free Time in Port/), "21");
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ free_port_days: 21 }));
    await waitFor(() => expect(w.getByRole("button", { name: "View" })).toBeEnabled());
    await user.click(w.getByRole("button", { name: "View" }));
    expect(await screen.findByText("Save this simulation first?")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Go Back" }));
    expect(net.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("quotes the figures on the screen", async () => {
    const user = userEvent.setup();
    net.saved = [savedRow];
    await openSaved();
    await user.click(await screen.findByRole("button", { name: "Add to a Quotation" }));
    await user.click(await screen.findByRole("button", { name: "Create Quotation" }));
    await waitFor(() => expect(net.calls.some((c) => c.path === "/extra-charge-simulations/quotation")).toBe(true));
    expect(net.calls.find((c) => c.path === "/extra-charge-simulations/quotation")?.body).toMatchObject({
      quotation_id: null, client_id: null, question: { port_place_id: savedRow.asked?.port_place_id },
    });
  });
});

describe("a file chosen for a simulation", () => {
  const ghent = "77777777-7777-4777-8777-777777777777";
  const files = [
    { dossier_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ref: "FILE-A", client_name: "First Client" },
    { dossier_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ref: "FILE-B", client_name: "Second Client" },
  ];
  const facts = (id: string, over = {}) => ({
    file: {
      dossier_id: id, ref: "FILE", rate_provider_id: null, shipping_line: null, port_place_id: rates.ports[0].port_place_id, port_name: "Douala",
      port_country: "CM", place_delivery: null, arrived_on: "2026-12-01", free_port_days: null, free_empty_days: null,
      containers: [{ container_type_ref_id: containerTypes[0].ref_id, qty: 1 }], ...over,
    },
    missing: [], result: null,
  });
  const choose = async (user: ReturnType<typeof userEvent.setup>, w: typeof screen, ref: RegExp) => {
    const change = w.queryByRole("button", { name: "Change" });
    if (change) await user.click(change);
    await user.type(w.getByPlaceholderText(/^Search by reference/), "FILE");
    await user.click(await screen.findByRole("option", { name: ref }));
  };

  it("fills in the Free Time agreed, and a port no rates are listed for", async () => {
    const user = userEvent.setup();
    net.files = files;
    net.file = async (id) => facts(id, { port_place_id: ghent, port_name: "Limbe", free_port_days: 21 });
    const w = await openNew();
    await choose(user, w, /FILE-A/);
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ port_place_id: ghent, free_port_days: 21, dossier_id: files[0].dossier_id }));
    expect(w.getByText("Limbe")).toBeVisible();
  });

  it("keeps the last one chosen, whichever answers last", async () => {
    const user = userEvent.setup();
    net.files = files;
    let first: (v: unknown) => void = () => {};
    net.file = (id) => (id === files[0].dossier_id
      ? new Promise((r) => { first = () => r(facts(id, { free_port_days: 99 })); })
      : Promise.resolve(facts(id, { free_port_days: 14 })));
    const w = await openNew();
    await choose(user, w, /FILE-A/);
    await choose(user, w, /FILE-B/);
    await waitFor(() => expect(w.getByLabelText(/^Free Time in Port/)).toHaveValue("14"));
    first(null);
    await new Promise((r) => setTimeout(r, 400));
    expect(w.getByLabelText(/^Free Time in Port/)).toHaveValue("14");
    expect(previews().at(-1)?.body).toMatchObject({ dossier_id: files[1].dossier_id, free_port_days: 14 });
  });
});

describe("the rates", () => {
  it.each([["7,092", 7092], ["7 092", 7092], ["7.092", 7092], ["13465.2", 13465.2], ["12,5", 12.5], ["0", 0], ["ask", null], ["12 a day", null], ["", null]])(
    "read a price typed as %j", (typed, expected) => expect(priceIn(typed as string)).toBe(expected),
  );

  it("say the day new ones start, and open on those", async () => {
    const user = userEvent.setup();
    const next = structuredClone(rates.lines[2].body!);
    next.prices.DRY[40].first = 9999;
    net.rates = { ...rates, lines: rates.lines.map((l, i) => (i === 2 ? { ...l, next: { effective_from: "2027-02-01", source_name: "List", source_url: null, body: next } } : l)) };
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    expect(within(await row(/^MSC/)).getByText("New ones from 01 Feb 2027")).toBeInTheDocument();
    await user.click(await row(/^MSC/));
    const w = within(await screen.findByRole("dialog"));
    expect(w.getByText(/These rates start on 01 Feb 2027/)).toBeVisible();
    expect(w.getByLabelText("40' Dry, Demurrage, First Price")).toHaveValue("9999");
    expect(w.getByLabelText(/^Applies From/)).toHaveValue("01/02/2027");
  });

  it("leave the search and the page of the simulations behind", async () => {
    show(`${PATH}?q=msc&made_for=FILE&list_page=2`);
    await userEvent.click(await screen.findByRole("button", { name: "Rates" }));
    expect(at()).toBe(`${PATH}?tab=rates`);
  });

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

  it("refuse more days than a year, and keep what was typed", async () => {
    const user = userEvent.setup();
    renderScreen(<ExtraChargeSimulationsPage />, { path: "/?tab=rates" });
    await user.click(await row(/^MSC/));
    const w = within(await screen.findByRole("dialog"));
    const cell = w.getByLabelText("Days at the First Price");
    fireEvent.change(cell, { target: { value: "400" } });
    await user.click(w.getByRole("button", { name: "Save Rates" }));
    expect(await w.findByText("Enter a number of days, from 0 to 365.")).toBeVisible();
    expect(cell).toHaveValue("400");
    expect(net.calls.some((c) => c.method === "PUT")).toBe(false);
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
      show(`${PATH}/${savedRow.extra_charge_simulation_id}`);
      const w = screen;
      await w.findByText("L'expédition");
      for (const word of ["Surestaries", "Magasinage", "Encombrement", "Branchement frigo", "Détention", "Franchise jusqu'au", "Estimation"]) expect(w.getByText(word)).toBeVisible();
    } finally {
      setLang("en");
    }
  });
});
