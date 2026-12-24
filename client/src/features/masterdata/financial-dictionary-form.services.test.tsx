/**
 * What a save of a charge says about its services (E2E-67), and where its
 * account list comes from (E2E-65).
 *
 * Correcting an account on a line open to any operation sent an EMPTY list of
 * services, which took the line off all of them. The list is sent only when a
 * person changed it, and it is on screen for such a line now, so what Suggest
 * Charges reads is never hidden from the person editing it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, fixtures, renderScreen } from "@/test/screen-harness";

const patches: { path: string; body: Record<string, unknown> }[] = [];
const reads: string[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method === "PATCH") {
        // As it goes over the wire: an absent key is not an empty one.
        patches.push({ path, body: JSON.parse(JSON.stringify(init.body)) });
        return Promise.resolve({});
      }
      reads.push(path);
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock({ ai_enabled: false });
});

import { DictForm } from "./financial-dictionary-form";

const AIR = { service_type_id: "s-air", key: "AIR_FREIGHT_IMPORT", name_en: "Air Freight Import", name_fr: "Fret aérien import", is_active: true };
const SEA = { service_type_id: "s-sea", key: "SEA_FREIGHT_IMPORT", name_en: "Sea Freight Import", name_fr: "Fret maritime import", is_active: true };
const ROAD = { service_type_id: "s-road", key: "ROAD", name_en: "Road Transport", name_fr: "Transport routier", is_active: true };

const ROW = {
  dictionary_item_id: "di1",
  code: "#R004",
  label_fr: "Ouverture de dossier",
  label_en: "File Opening",
  category: "service",
  direction: "REVENUE",
  applicability_mode: "ANY_OPERATIONS",
  currency: "XAF",
  pricing_mode: "FLAT",
  is_billable: true,
  is_disbursement: false,
  requires_justification: false,
  receipt_requirement: "NOT_REQUIRED",
  disbursement_vat_transparent: false,
  posting_rules: [{ applies_context: "sale", debit_account: "4111", credit_account: "7061", tax_code_id: null, is_disbursement: false }],
  service_tiers: [
    { service_type_id: "s-air", tier: "BASIC", sort_order: 104, service_key: AIR.key, name_en: AIR.name_en, name_fr: AIR.name_fr },
    { service_type_id: "s-sea", tier: "ADVANCED", sort_order: 212, service_key: SEA.key, name_en: SEA.name_en, name_fr: SEA.name_fr },
  ],
};
const open = (row: object = ROW, services: object[] = [AIR, SEA, ROAD]) =>
  renderScreen(<DictForm row={row as never} onClose={() => {}} onSaved={() => {}} />, { routes: { "/service-types": services } });
const save = () => screen.getByRole("button", { name: "Save Changes" });
const sent = async () => {
  await waitFor(() => expect(patches).toHaveLength(1));
  return patches[0].body;
};

beforeEach(() => {
  patches.length = 0;
  reads.length = 0;
  fixtures.current = {};
});

describe("a charge's services", () => {
  it.each(["ANY_OPERATIONS", "SERVICE_SCOPED"])("says nothing of them when nobody changed them (%s)", async (applicability_mode) => {
    const user = userEvent.setup();
    open({ ...ROW, applicability_mode });
    await user.type(await screen.findByLabelText(/Name \(EN\)/), " Fee");
    await user.click(save());
    const body = await sent();
    expect(body.label_en).toBe("File Opening Fee");
    expect(body).not.toHaveProperty("service_tiers");
  });

  it("shows them on a line open to any operation, and sends the whole list once one is removed", async () => {
    const user = userEvent.setup();
    open();
    expect(await screen.findByText("Suggested On")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Remove Air Freight Import" }));
    await user.click(save());
    expect((await sent()).service_tiers).toEqual([{ service_type_id: "s-sea", tier: "ADVANCED" }]);
  });

  it("may be offered nowhere by itself, unlike a service-scoped line", async () => {
    const user = userEvent.setup();
    open({ ...ROW, service_tiers: [] });
    expect(await screen.findByText("No service offers it by itself.")).toBeInTheDocument();
    expect(save()).toBeEnabled();
    await user.click(screen.getByRole("radio", { name: "Service-Scoped" }));
    expect(screen.getByText("Add at least one service for a service-scoped line.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("switching a service-scoped line to any operation keeps them", async () => {
    const user = userEvent.setup();
    open({ ...ROW, applicability_mode: "SERVICE_SCOPED" });
    await user.click(await screen.findByRole("radio", { name: "Any Operation" }));
    await user.click(save());
    const body = await sent();
    expect(body.applicability_mode).toBe("ANY_OPERATIONS");
    expect(body).not.toHaveProperty("service_tiers");
  });

  describe("put on many services in one press, as Core (CST-09)", () => {
    const RAIL = { service_type_id: "s-rail", key: "RAIL_FREIGHT", transport_mode: "RAIL", name_en: "Rail Freight", name_fr: "Fret ferroviaire", is_active: true };
    const STORE = { service_type_id: "s-store", key: "WAREHOUSING", transport_mode: "STORAGE", name_en: "Warehousing", name_fr: "Entreposage", is_active: true };
    const ALL = [AIR, SEA, ROAD, RAIL, STORE];
    const group = async () => within(await screen.findByRole("group", { name: "Apply as Core" }));

    it("All Services links every one of them, and saving sends them all", async () => {
      const user = userEvent.setup();
      open({ ...ROW, applicability_mode: "SERVICE_SCOPED", service_tiers: [] }, ALL);
      expect(save()).toBeDisabled();
      const all = await (await group()).findByRole("button", { name: "All Services (5)" });
      await user.click(all);
      expect(all).toBeDisabled();
      expect(patches).toHaveLength(0);
      await user.click(save());
      expect((await sent()).service_tiers).toEqual(ALL.map((s) => ({ service_type_id: s.service_type_id, tier: "BASIC" })));
    });

    it.each([
      ["All Sea (1)", ["s-sea"]],
      ["All Air (1)", ["s-air"]],
      ["All Land (2)", ["s-road", "s-rail"]],
    ])("%s links only those", async (name, ids) => {
      const user = userEvent.setup();
      open({ ...ROW, service_tiers: [] }, ALL);
      await user.click(await (await group()).findByRole("button", { name }));
      await user.click(save());
      expect((await sent()).service_tiers).toEqual(ids.map((service_type_id) => ({ service_type_id, tier: "BASIC" })));
    });

    it("ticks the ones already there and leaves the services outside the group alone", async () => {
      const user = userEvent.setup();
      open({ ...ROW, service_tiers: [{ service_type_id: "s-store", tier: "FULL" }, { service_type_id: "s-rail", tier: "FULL" }] }, ALL);
      await user.click(await (await group()).findByRole("button", { name: "All Land (2)" }));
      await user.click(save());
      expect((await sent()).service_tiers).toEqual([
        { service_type_id: "s-store", tier: "FULL" },
        { service_type_id: "s-rail", tier: "BASIC" },
        { service_type_id: "s-road", tier: "BASIC" },
      ]);
    });

    it("offers no group the company has no service in", async () => {
      open(ROW, [SEA]);
      expect((await group()).getAllByRole("button").map((b) => b.textContent)).toEqual(["All Services (1)", "All Sea (1)"]);
    });
  });

  it("making it an overhead names the services it leaves, and waits for a yes", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("radio", { name: /Overhead/ }));
    await user.click(save());
    const ask = await screen.findByRole("dialog", { name: "Take this line off its services?" });
    expect(ask).toHaveTextContent("Suggest Charges offers it today on Air Freight Import, Sea Freight Import.");
    await user.click(within(ask).getByRole("button", { name: "Keep Editing" }));
    expect(patches).toHaveLength(0);

    await user.click(save());
    await user.click(within(await screen.findByRole("dialog", { name: "Take this line off its services?" })).getByRole("button", { name: "Take It Off and Save" }));
    const body = await sent();
    expect(body.applicability_mode).toBe("NON_OPERATIONAL");
    expect(body.service_tiers).toEqual([]);
  });
});

it("asks the server for the accounts a rule may name, class included", async () => {
  const user = userEvent.setup();
  open();
  await user.click(await screen.findByRole("button", { name: "Debit" }));
  await waitFor(() => expect(reads.some((p) => p.startsWith("/chart-of-accounts?purpose=rule&class=4"))).toBe(true));
  await user.keyboard("4011");
  await waitFor(() => expect(reads).toContain("/chart-of-accounts?purpose=rule&class=4&q=4011&limit=20"));
});
