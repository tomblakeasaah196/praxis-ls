/**
 * Edit Operations File: it opens on what the file holds, sends what is on the
 * form, and marks the answer the server refuses.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, apiError, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import type * as api from "@/lib/operations-api";

const h = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: Record<string, unknown> }[], asked: [] as string[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.calls.push({ path, method: opts.method, body: opts.body ?? {} });
      else h.asked.push(path);
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DossierForm } from "./dossier-form";

const field = (o: Record<string, unknown>) => ({
  data_type: "TEXT", width: "HALF", is_required: false, is_client_visible: true, facet_role: null, column_name: null, ...o,
});
const COMMODITY = field({ key: "commodity", label: "Commodity", is_required: true });
const VESSEL = field({ key: "vessel_name", label: "Vessel" });
const group = (fields: Record<string, unknown>[]) => [{ code: "CARGO", label: "Cargo", seq: 10, fields }];

const ROW = {
  dossier_id: "d-1", ref: "F-1", status: "OPEN", title: "Cocoa for Antwerp",
  entity_id: "e-1", client_id: "c-1", client_name: "Acme",
  service_type_id: "s-1", service_name_en: "Sea Freight Export",
} as unknown as api.Dossier;

const ROUTES: Record<string, RouteFixture> = {
  "/entities": [{ entity_id: "e-1", legal_name: "Acme Logistics SARL" }],
  "/service-types": [
    { service_type_id: "s-1", key: "SEA_FREIGHT_EXPORT", name_en: "Sea Freight Export" },
    { service_type_id: "s-2", key: "AIR_FREIGHT_EXPORT", name_en: "Air Freight Export" },
  ],
  "/operations/d-1/shipment-details": {
    dossier: { dossier_id: "d-1", ref: "F-1", status: "OPEN" },
    field_set: { service_type_field_set_id: "fs-1", version: 1 },
    facets: {}, facet_order: [], route_label: null,
    groups: group([
      { ...COMMODITY, value: "Cocoa beans", display: "Cocoa beans" },
      { ...VESSEL, value: "MSC ARUSHI", display: "MSC ARUSHI" },
    ]),
    containers: { enabled: false, lines: [] },
    completeness: { total: 2, filled: 2, missing_required: [], is_complete: true },
  },
  "/service-types/s-1/detail-form": {
    field_set: { service_type_field_set_id: "fs-1", version: 1 },
    containers: { enabled: false },
    groups: group([COMMODITY, VESSEL]),
  },
  "/service-types/s-2/detail-form": {
    field_set: { service_type_field_set_id: "fs-2", version: 1 },
    containers: { enabled: false },
    groups: group([COMMODITY]),
  },
  "/operations/d-1": { dossier_id: "d-1" },
};

const onSaved = vi.fn();
const open = (over: Record<string, RouteFixture> = {}) =>
  renderScreen(<DossierForm row={ROW} onClose={() => {}} onSaved={onSaved} />, { routes: { ...ROUTES, ...over } });

beforeEach(() => {
  h.calls.length = 0;
  h.asked.length = 0;
  onSaved.mockClear();
});

describe("Edit Operations File", () => {
  it("opens on what the file holds, in the form it was opened with", async () => {
    open();
    expect(await screen.findByRole("textbox", { name: /Commodity/ })).toHaveValue("Cocoa beans");
    expect(screen.getByRole("textbox", { name: /Vessel/ })).toHaveValue("MSC ARUSHI");
    expect(screen.getByRole("textbox", { name: /Title/ })).toHaveValue("Cocoa for Antwerp");
    expect(h.asked.some((p) => p.startsWith("/service-types/s-1/detail-form") && p.includes("dossier_id=d-1"))).toBe(true);
  });

  it("sends what is on it, a title taken off as nothing rather than not at all", async () => {
    const user = userEvent.setup();
    open();
    const vessel = await screen.findByRole("textbox", { name: /Vessel/ });
    await user.clear(vessel);
    await user.type(vessel, "CMA CGM LOBITO");
    await user.clear(screen.getByRole("textbox", { name: /Title/ }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({
      path: "/operations/d-1",
      method: "PATCH",
      body: { entity_id: "e-1", client_id: "c-1", title: null, details: { commodity: "Cocoa beans", vessel_name: "CMA CGM LOBITO" } },
    });
  });

  describe("the person in charge", () => {
    const held = async () => {
      renderScreen(<DossierForm row={{ ...ROW, owner_ops_id: "u-1", in_charge_name: "Ama Koffi" }} onClose={() => {}} onSaved={onSaved} />, {
        routes: { ...ROUTES, "/operations/in-charge-candidates": [{ user_id: "u-9", name: "Brice Mbarga", job_title: "Transit Officer" }] },
      });
      const box = await screen.findByRole("button", { name: "Person in Charge" });
      expect(box).toHaveTextContent("Ama Koffi");
      return box;
    };
    const saved = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(h.calls).toHaveLength(1));
      return h.calls[0].body.owner_ops_id;
    };

    it("is given to somebody else", async () => {
      const user = userEvent.setup();
      await user.click(await held());
      await user.click(await screen.findByRole("option", { name: /Brice Mbarga/ }, { timeout: 3000 }));
      expect(await saved(user)).toBe("u-9");
    });

    it("is taken off the file, as nothing rather than not at all", async () => {
      const user = userEvent.setup();
      await held();
      await user.click(screen.getByRole("button", { name: "Clear Person in Charge" }));
      expect(await saved(user)).toBeNull();
    });
  });

  it("does not save without a required answer, and says which", async () => {
    const user = userEvent.setup();
    open();
    await user.clear(await screen.findByRole("textbox", { name: /Commodity/ }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Commodity/ })).toHaveAttribute("aria-invalid", "true"));
    expect(h.calls).toEqual([]);
  });

  it("asks the new service's own questions after a change, and warns about the answers it drops", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole("textbox", { name: /Vessel/ });
    await user.selectOptions(screen.getByRole("combobox", { name: /Service Type/ }), "s-2");
    expect(await screen.findByText("You are changing the service of this file")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /Vessel/ })).toBeNull());
    expect(screen.getByRole("textbox", { name: /Commodity/ })).toHaveValue("Cocoa beans");
    // As it stands today, not as this file was opened with.
    expect(h.asked.filter((p) => p.startsWith("/service-types/s-2/detail-form")).every((p) => !p.includes("dossier_id"))).toBe(true);
  });

  it("marks the answer the server refuses", async () => {
    const user = userEvent.setup();
    open({ "/operations/d-1": apiError(422, "Invalid body", "VALIDATION_ERROR", { vessel_name: ["This text is too long."] }) });
    await user.type(await screen.findByRole("textbox", { name: /Vessel/ }), "!");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("This text is too long.")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
