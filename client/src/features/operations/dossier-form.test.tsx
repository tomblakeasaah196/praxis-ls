/**
 * Edit Operations File: it opens on what the file holds now, sends what was
 * changed, and marks the answer the server refuses.
 */
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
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

import { forgetDoors } from "@/lib/door-places-api";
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
  forgetDoors();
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

  it("sends what was changed and nothing else, a title taken off as nothing rather than not at all", async () => {
    const user = userEvent.setup();
    open();
    const vessel = await screen.findByRole("textbox", { name: /Vessel/ });
    await user.clear(vessel);
    await user.type(vessel, "CMA CGM LOBITO");
    await user.clear(screen.getByRole("textbox", { name: /Title/ }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ path: "/operations/d-1", method: "PATCH" });
    // What was not touched is not sent, so it cannot undo a colleague's save.
    expect(h.calls[0].body).toEqual({ title: null, details: { vessel_name: "CMA CGM LOBITO" } });
  });

  it("saves who the driver asks for, even when nothing else of the file changed", async () => {
    const user = userEvent.setup();
    const door = { ...field({ key: "place_delivery", label: "Place of Delivery", data_type: "GEO_PLACE", facet_role: "FINAL_DELIVERY", column_name: "place_delivery" }), value: "Chez Maman Rose", display: "Chez Maman Rose" };
    const form = ROUTES["/service-types/s-1/detail-form"] as object;
    const details = ROUTES["/operations/d-1/shipment-details"] as object;
    open({
      "/service-types/s-1/detail-form": { ...form, groups: group([COMMODITY, door]) },
      "/operations/d-1/shipment-details": { ...details, groups: group([{ ...COMMODITY, value: "Cocoa beans", display: "Cocoa beans" }, door]) },
      "/door-places": { client_id: "c-1", places: [], file_contacts: {}, tile_url: null },
      "/door-places/files/d-1": { file_contacts: {} },
    });
    expect(await screen.findByRole("button", { name: "Place of Delivery" })).toHaveTextContent("Chez Maman Rose");
    await user.type(screen.getByRole("textbox", { name: "Contact" }), "Marie");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.calls).toEqual([{
      path: "/door-places/files/d-1", method: "PUT",
      body: { places: [{ name: "Chez Maman Rose", contact_name: "Marie", contact_phone: null, gate_note: null }] },
    }]);
  });

  it("opens on the values just saved, not on a copy kept from an earlier opening", async () => {
    const routes = { ...ROUTES };
    let openAgain = () => {};
    // The first window stays mounted so the copy it read is still cached, as it
    // is for a few minutes after closing in the app (the harness drops it at once).
    function Twice() {
      const [again, setAgain] = useState(false);
      openAgain = () => setAgain(true);
      return (
        <>
          <DossierForm row={ROW} onClose={() => {}} onSaved={onSaved} />
          {again && <DossierForm row={ROW} onClose={() => {}} onSaved={onSaved} />}
        </>
      );
    }
    renderScreen(<Twice />, { routes });
    expect(await screen.findByRole("textbox", { name: /Vessel/ })).toHaveValue("MSC ARUSHI");
    const held = ROUTES["/operations/d-1/shipment-details"] as { groups: ReturnType<typeof group> };
    routes["/operations/d-1/shipment-details"] = { ...held, groups: group([COMMODITY, { ...VESSEL, value: "CMA CGM LOBITO" }]) };
    act(openAgain);
    await waitFor(() => {
      const boxes = screen.getAllByRole("textbox", { name: /Vessel/, hidden: true });
      expect(boxes).toHaveLength(2);
      expect(boxes[1]).toHaveValue("CMA CGM LOBITO");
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
    open();
    await screen.findByRole("textbox", { name: /Vessel/ });
    choose(screen.getByRole("combobox", { name: /Service Type/ }), "s-2");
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
