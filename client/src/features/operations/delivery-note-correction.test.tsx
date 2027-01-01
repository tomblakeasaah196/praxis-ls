/**
 * SIG-01: a signed paper is not edited, it is corrected, and the delivery note
 * does it as the transit order does (APP-50): the open padlock, the reason, its
 * form, and nothing changed before that form is saved. And the versions before.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type * as api from "@/lib/operations-api";

const h = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: Record<string, unknown> }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.calls.push({ path, method: opts.method, body: opts.body ?? {} });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { forgetDoors } from "@/lib/door-places-api";
import { DeliveryNote360Page } from "./delivery-note-360";
import { EarlierVersions } from "./earlier-versions";
import { versionLine } from "./paper-version";

const MANAGER = { "MOD-32": ["read", "create", "edit", "approve"], "MOD-29": ["read"] };
const OPERATIONS = { "MOD-32": ["read", "create", "edit"], "MOD-29": ["read"] };

const paper = (over: Partial<api.PaperVersions> = {}): api.PaperVersions => ({ signed: false, asked: false, locked: false, version: 1, earlier: [], ...over });
const SIGNED = paper({ signed: true, locked: true });
const SHIPMENT = {
  dossier: { dossier_id: "d-1", ref: "F-1" }, field_set: null, facets: {}, facet_order: [], route_label: "Antwerp to Douala", groups: [],
  containers: { enabled: false, lines: [] }, completeness: { total: 0, filled: 0, missing_required: [], is_complete: false },
};
const NOTE = {
  delivery_note_id: "dn-1", dossier_id: "d-1", dossier_ref: "F-1", client_name: "Acme", ref: "DN-1", status: "DELIVERED", proof: "SIGNED", approval_state: "APPROVED",
  shipment_details: SHIPMENT, received_by_name: "Awa Ndiaye", received_at: "2026-12-28T10:00:00Z", address: "Zone Bassa", consignee: "Acme",
  allowed_transitions: [], issue_blockers: [], containers: [], lines: [{ delivery_note_line_id: "l-1", label: "Cartons", qty: 2 }], paper: SIGNED,
} as unknown as api.DeliveryNote;

function show(ui: React.ReactElement, actions: Record<string, string[]>, routes: Record<string, RouteFixture> = {}) {
  const access = { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes, path: "/operations/delivery-notes/dn-1", pattern: "/operations/delivery-notes/:noteId" },
  );
}
async function page(over: object = {}, actions: Record<string, string[]> = MANAGER, routes: Record<string, RouteFixture> = {}) {
  const out = show(<DeliveryNote360Page />, actions, {
    "/delivery-notes/dn-1": { ...NOTE, ...over },
    "/delivery-notes/progress": { total: 0, captures_containers: false, boxes: [], groups: [] },
    "/delivery-notes/prefill": { body: {}, inferred: [], file: { ref: "F-1", captures_cargo: true, captures_containers: false } },
    ...routes,
  });
  await screen.findByRole("heading", { level: 1, name: "DN-1" });
  return out;
}
const padlock = () => screen.queryByRole("button", { name: "Request Unlock" });
const edit = () => screen.queryByRole("button", { name: "Edit" });
async function menu() {
  await userEvent.click(screen.getByRole("button", { name: "Delivery note actions" }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}
async function unlock(user: ReturnType<typeof userEvent.setup>) {
  await user.click(padlock()!);
  const box = await screen.findByRole("dialog", { name: "Unlock This Delivery Note" });
  await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "The gate was wrong");
  return box;
}

beforeEach(() => {
  h.calls.length = 0;
  forgetDoors();
});

describe("correcting a delivery note the client has signed", () => {
  it("is the padlock beside View, as on a transit order, and nothing behind the three dots", async () => {
    await page();
    expect(edit()).toBeNull();
    expect(padlock()).toBeInTheDocument();
    expect((await menu()).join()).not.toMatch(/Correct/);
  });

  it("is for whoever may approve: nobody else is offered it", async () => {
    await page({}, OPERATIONS);
    expect(padlock()).toBeNull();
    expect(edit()).toBeNull();
  });

  it.each([
    ["a draft somebody signed all the same", { status: "DRAFT", approval_state: null, proof: null, received_at: null }],
    ["one the first of two people has signed", { status: "ISSUED", proof: null, received_at: null, client_signature: { name: "Awa", at: "2026-12-28" } }],
  ])("is the way for %s too", async (_name, over) => {
    await page(over);
    expect(padlock()).toBeInTheDocument();
    expect(edit()).toBeNull();
  });

  it("is refused on a closed file", async () => {
    await page({ file_closed: true });
    expect(padlock()).toBeNull();
  });

  it("says what will happen, and changes nothing until its form is saved", async () => {
    const user = userEvent.setup();
    await page();
    const box = await unlock(user);
    expect(box).toHaveTextContent("Nothing changes until you save your correction. The client has signed this note. It goes back to draft as version 2, with the same number");
    await user.click(within(box).getByRole("button", { name: "Unlock and Edit" }));
    const form = await screen.findByRole("dialog", { name: "Edit DN-1" });
    expect(form).toHaveTextContent("back to draft as version 2, with the same number");
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit DN-1" })).toBeNull());
    expect(h.calls).toEqual([]);
  });

  it("becomes its next version by the save, with the reason and the correction in one move", async () => {
    const user = userEvent.setup();
    await page();
    await user.click(within(await unlock(user)).getByRole("button", { name: "Unlock and Edit" }));
    const form = await screen.findByRole("dialog", { name: "Edit DN-1" });
    const address = await within(form).findByDisplayValue("Zone Bassa");
    await user.clear(address);
    await user.type(address, "Gate 4");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    // Its own address: it takes the client's signature out of force, and asks for another grant than an edit.
    expect(h.calls[0]).toMatchObject({ path: "/delivery-notes/dn-1/correct", method: "POST", body: { reason: "The gate was wrong", address: "Gate 4" } });
    for (const key of ["dossier_id", "entity_id", "unlock_reason"]) expect(h.calls[0].body).not.toHaveProperty(key, expect.anything());
  });

  it("takes another place with its address and the person known there", async () => {
    const user = userEvent.setup();
    await page({}, MANAGER, {
      "/door-places": {
        client_id: "c-1", file_contacts: {}, tile_url: null,
        places: [{
          key: "parc a bois", name: "Parc à bois", contact: { contact_name: "Paul", contact_phone: "+237 6", gate_note: "Blue gate" },
          point: { geo_place_id: "gp-1", formatted: "Ndobo, Douala", region: null, country: "CM", kind: "ADDRESS", source: "MANUAL", latitude: 4.1, longitude: 9.6 },
        }],
      },
    });
    await user.click(within(await unlock(user)).getByRole("button", { name: "Unlock and Edit" }));
    const form = await screen.findByRole("dialog", { name: "Edit DN-1" });
    await user.click(await within(form).findByRole("button", { name: "Place of Delivery" }));
    await user.click(await within(form).findByRole("option", { name: /Parc à bois/ }));
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).toMatchObject({ city_zone: "Parc à bois", address: "Ndobo, Douala", contact_person: "Paul", phone: "+237 6", gate_note: "Blue gate" });
  });

  it("delivered without their signature, it does not say that they signed", async () => {
    const user = userEvent.setup();
    await page({ proof: "NONE", proof_reason: "The driver has it" });
    const box = await unlock(user);
    expect(box).toHaveTextContent("It goes back to draft as version 2, with the same number, and everybody signs it again.");
    expect(box).not.toHaveTextContent("The client has signed");
  });
});

it("one that is out and not signed is unlocked, and saved as an edit under the version it has", async () => {
  const user = userEvent.setup();
  await page({ status: "ISSUED", proof: null, received_at: null, sent_at: "2026-12-26T10:00:00Z", our_signature: { name: "Us", at: "2026-12-26" } });
  const box = await unlock(user);
  expect(box).toHaveTextContent("the client's link stops working");
  await user.click(within(box).getByRole("button", { name: "Unlock and Edit" }));
  const form = await screen.findByRole("dialog", { name: "Edit DN-1" });
  await within(form).findByDisplayValue("Zone Bassa");
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(h.calls[0]).toMatchObject({ path: "/delivery-notes/dn-1", method: "PATCH", body: { unlock_reason: "The gate was wrong" } }));
});

it("lists the versions before, with why and by whom, and opens the signed file of those that have one", async () => {
  const earlier = [
    { version_no: 2, replaced_at: "2026-12-26T10:00:00Z", replaced_by_name: "Awa Ndongo", reason: "Wrong vessel", doc_id: "doc-2" },
    { version_no: 1, replaced_at: "2026-12-24T10:00:00Z", replaced_by_name: null, reason: "Wrong port", doc_id: null },
  ];
  show(<EarlierVersions paper={paper({ version: 3, earlier })} />, MANAGER);
  const [second, first] = screen.getAllByRole("listitem");
  expect(second).toHaveTextContent(/Version 2.*Replaced .*Awa Ndongo · Wrong vessel/);
  expect(first).toHaveTextContent(/Version 1.*Wrong port/);
  expect(within(second).getByRole("button", { name: "View Signed File" })).toBeInTheDocument();
  expect(within(first).queryByRole("button")).toBeNull();
});

it("says nothing of versions while there is only one", () => {
  const { container } = show(<EarlierVersions paper={paper()} />, MANAGER);
  expect(container.textContent).toBe("");
  expect(versionLine(paper())).toBeNull();
  expect(versionLine(paper({ version: 2 }))).toBe("Version 2");
});
