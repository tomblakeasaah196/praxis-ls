/**
 * Correcting a transit order, and the day its client signed (review of
 * 26/12/2026). An approved order is opened by the correction that is saved, not
 * by the wish to make one; one that has its number stays on its file and its
 * company; and the paper carries the day the client signed, not the day somebody
 * filed the copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { TransitOrder } from "@/lib/operations-api";

const h = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: Record<string, unknown> }[], refuse: null as Error | null }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.calls.push({ path, method: opts.method, body: opts.body ?? {} });
      if (opts?.method && h.refuse) return Promise.reject(h.refuse);
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The scan is picked and filed by a hook with tests of its own.
vi.mock("./use-signed-copy", () => ({
  useSignedCopy: () => ({ items: [], problem: null, picked: true, ready: true, pick: () => {}, remove: () => {}, retry: () => {}, send: async () => "v-1" }),
}));

import TransitOrderOnDocument from "./transit-order-on-document";
import { TransitOrdersPage } from "./transit-orders";

const ORDER = {
  transit_order_id: "to-1", dossier_id: "d-1", dossier_ref: "F-1", client_name: "Acme", entity_id: "e-1", entity_name: "Acme Transit SARL",
  ref: "TRO-1", status: "ISSUED", approval_state: "APPROVED", issued_at: "2026-12-20T10:00:00Z",
  allowed_transitions: ["SIGNED", "CANCELLED"], issue_blockers: [], customs_regime: "IM4", service_direction: "IMPORT",
  declared_value: 1000, declared_currency: "XAF", submitted_docs: [], lines: [{ label: "Pump parts", packages: 3 }],
} as unknown as TransitOrder;
const FORM: Record<string, RouteFixture> = {
  "/transit-orders/currencies": [{ code: "XAF", name: "CFA Franc", rate_to_xaf: 1 }],
  "/transit-orders/document-types": [],
  "/transit-orders/prefill": { body: { dossier_id: "d-1", entity_id: "e-1", service_direction: "IMPORT", lines: [{ label: "Pump parts", packages: 3 }] }, inferred: [] },
  "/entities": [{ entity_id: "e-1", legal_name: "Acme Transit SARL" }],
  "/operations": [{ dossier_id: "d-1", ref: "F-1", client_name: "Acme" }],
  "/operations/d-1/shipment-details": {
    dossier: { dossier_id: "d-1", ref: "F-1", status: "OPEN" }, field_set: null, facets: {}, facet_order: [], route_label: null, groups: [],
    containers: { enabled: false, lines: [] }, completeness: { total: 0, filled: 0, missing_required: [], is_complete: false },
  },
};

function show(ui: React.ReactElement, routes: Record<string, RouteFixture>, more: string[] = []) {
  const actions = { "MOD-30": ["read", "create", "edit", ...more] };
  const access = { modules: ["MOD-30"], groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes: { ...FORM, ...routes } },
  );
}
const open = (over: Partial<TransitOrder> = {}, routes: Record<string, RouteFixture> = {}, more: string[] = []) =>
  show(<TransitOrderOnDocument id="to-1" onChanged={() => {}} />, { "/transit-orders/to-1": { ...ORDER, ...over }, ...routes }, more);

beforeEach(() => {
  h.calls.length = 0;
  h.refuse = null;
});
afterEach(() => vi.useRealTimers());

describe("correcting an approved order", () => {
  async function unlock(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Request Unlock" }));
    const box = await screen.findByRole("dialog", { name: "Unlock This Transit Order" });
    expect(box).toHaveTextContent("Nothing changes until you save your correction.");
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "The value is wrong");
    await user.click(within(box).getByRole("button", { name: "Unlock and Edit" }));
    return screen.findByRole("dialog", { name: "Edit TRO-1" });
  }

  it("changes nothing when the form is closed without saving", async () => {
    const user = userEvent.setup();
    open();
    const form = await unlock(user);
    expect(form).toHaveTextContent("Nothing changes until you save your correction.");
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit TRO-1" })).toBeNull());
    expect(h.calls).toEqual([]);
  });

  it("is opened by the save, with the reason and the correction in one move", async () => {
    const user = userEvent.setup();
    open();
    const form = await unlock(user);
    const value = within(form).getByRole("textbox", { name: /Declared Value/ });
    await user.clear(value);
    await user.type(value, "900");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ path: "/transit-orders/to-1", method: "PATCH", body: { unlock_reason: "The value is wrong", declared_value: 900 } });
  });

  it("starts from the client's own reason when they refused it, and says what saving does", async () => {
    const user = userEvent.setup();
    open({ sent_at: "2026-12-21T09:00:00Z", client_refusal: { reason: "Wrong port", name: "Awa Ndiaye", at: "2026-12-22T09:00:00Z" } });
    await user.click(await screen.findByRole("button", { name: "Correct the Order" }));
    const form = await screen.findByRole("dialog", { name: "Edit TRO-1" });
    expect(form).toHaveTextContent("the client's link stops working");
    expect(h.calls).toEqual([]);
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls[0]).toMatchObject({ method: "PATCH", body: { unlock_reason: "Wrong port" } }));
  });

  it("signed by the client, it becomes its next version when it is saved, not before", async () => {
    const user = userEvent.setup();
    open({ status: "SIGNED", allowed_transitions: ["LODGED"], paper: { signed: true, asked: false, locked: true, version: 1, earlier: [] } } as never, {}, ["approve"]);
    const form = await unlock(user);
    expect(form).toHaveTextContent("back to draft as version 2, with the same number");
    expect(h.calls).toEqual([]);
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    // Its own address: it takes the client's signature out of force, and asks for another grant than an edit.
    expect(h.calls[0]).toMatchObject({ path: "/transit-orders/to-1/correct", method: "POST", body: { reason: "The value is wrong", declared_value: 1000 } });
    expect(h.calls[0].body).not.toHaveProperty("dossier_id");
    expect(h.calls[0].body).not.toHaveProperty("unlock_reason");
  });

  it("opens with every other paper under its own name, and sends them all back", async () => {
    const user = userEvent.setup();
    const papers = [{ code: "INVOICE" }, { code: "OTHER", note: "Fumigation certificate" }, { code: "OTHER", note: "Certificate of analysis" }];
    open(
      { status: "SIGNED", allowed_transitions: ["LODGED"], submitted_docs: papers, paper: { signed: true, asked: false, locked: true, version: 1, earlier: [] } } as never,
      { "/transit-orders/document-types": [{ code: "INVOICE", label_en: "Invoice", label_fr: "Facture" }, { code: "OTHER", label_en: "Other", label_fr: "Autres" }] },
      ["approve"],
    );
    const form = await unlock(user);
    expect(within(form).getByRole("textbox", { name: /Name of the Other Document 1/ })).toHaveValue("Fumigation certificate");
    expect(within(form).getByRole("textbox", { name: /Name of the Other Document 2/ })).toHaveValue("Certificate of analysis");
    await user.click(within(form).getByRole("button", { name: "Add Another Document" }));
    await user.type(within(form).getByRole("textbox", { name: /Name of the Other Document 3/ }), "Packing photos");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ path: "/transit-orders/to-1/correct", body: { submitted_docs: [...papers, { code: "OTHER", note: "Packing photos" }] } });
  });

  it("keeps what was typed when the server refuses", async () => {
    const user = userEvent.setup();
    h.refuse = new ApiError("LOCKED", "The client has signed this transit order, so it is locked. Unlock it to correct it as a new version.", 422);
    open();
    const form = await unlock(user);
    const words = within(form).getByRole("textbox", { name: /Special Instructions/ });
    await user.type(words, "Handle with care");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    expect(await within(form).findByText(/so it is locked/)).toBeInTheDocument();
    expect(words).toHaveValue("Handle with care");
  });
});

describe("an order that has its number", () => {
  it("shows its file and its company, and sends neither", async () => {
    const user = userEvent.setup();
    open({ status: "DRAFT", approval_state: null, allowed_transitions: ["CANCELLED"] });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const form = await screen.findByRole("dialog", { name: "Edit TRO-1" });
    for (const [name, value] of [[/Operations File/, "F-1 · Acme"], [/Issuing Entity/, "Acme Transit SARL"]] as const) {
      const field = within(form).getByRole("textbox", { name });
      expect(field).toHaveValue(value);
      expect(field).toHaveAttribute("readonly");
    }
    expect(within(form).queryByRole("button", { name: "Change" })).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).not.toHaveProperty("dossier_id");
    expect(h.calls[0].body).not.toHaveProperty("entity_id");
  });

  it("a draft without one still chooses both", async () => {
    const user = userEvent.setup();
    open({ status: "DRAFT", approval_state: null, ref: null, allowed_transitions: ["CANCELLED"] });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const form = await screen.findByRole("dialog", { name: "Edit Transit Order" });
    expect(within(form).getByRole("combobox", { name: /Issuing Entity/ })).toHaveValue("e-1");
  });
});

describe("the client signed on paper", () => {
  const record = async (user: ReturnType<typeof userEvent.setup>) => {
    open({ sent_at: "2026-12-21T09:00:00Z" });
    await user.click(await screen.findByRole("button", { name: "Client Signed on Paper" }));
    return screen.findByRole("dialog", { name: "Record the Client's Signature" });
  };
  const day = (box: HTMLElement) => within(box).getByRole("textbox", { name: /Signed On/ });
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-26T12:00:00Z"), toFake: ["Date"] }));

  it("asks on which day, and sends it", async () => {
    const user = userEvent.setup();
    const box = await record(user);
    expect(day(box)).toHaveValue("26/12/2026");
    await user.clear(day(box));
    await user.type(day(box), "23122026");
    await user.click(within(box).getByRole("button", { name: "Record Signature" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ path: "/transit-orders/to-1/sign", body: { signed_at: "2026-12-23", signature_vault_id: "v-1" } });
  });

  it("takes neither a day to come nor one before the order was issued", async () => {
    const user = userEvent.setup();
    const box = await record(user);
    for (const [typed, says] of [["27122026", /still to come/], ["19122026", /before the day this order was issued/]] as const) {
      await user.clear(day(box));
      expect(within(box).getByRole("button", { name: "Record Signature" })).toBeDisabled();
      await user.type(day(box), typed);
      expect(await within(box).findByText(says)).toBeInTheDocument();
      expect(within(box).getByRole("button", { name: "Record Signature" })).toBeDisabled();
    }
    expect(h.calls).toEqual([]);
  });
});

describe("a new order", () => {
  function Where() {
    return <p data-testid="where">{useLocation().pathname}</p>;
  }

  it("is where its first save lands: its next step is there, not in the list", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("matchMedia", (media: string) => ({ matches: true, media, addEventListener: () => {}, removeEventListener: () => {} }));
    show(
      <>
        <TransitOrdersPage />
        <Where />
      </>,
      { "/transit-orders": { transit_order_id: "to-9" }, "/transit-orders/summary": { TOTAL: 0 } },
    );
    await user.click((await screen.findAllByRole("button", { name: "New Order" }))[0]);
    const form = await screen.findByRole("dialog", { name: "New Transit Order" });
    await user.click(within(form).getByRole("combobox", { name: /Operations File/ }));
    await user.click(await screen.findByRole("option", { name: /F-1/ }));
    expect(await within(form).findByDisplayValue("Pump parts")).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/operations/transit-orders/to-9"));
    vi.unstubAllGlobals();
  });

  it("says that nobody will be asked, when no approval chain applies", async () => {
    const user = userEvent.setup();
    open({ status: "DRAFT", approval_state: null, ref: null, allowed_transitions: ["CANCELLED"], approval_chain: false });
    await user.click(await screen.findByRole("button", { name: "Send for Approval" }));
    const box = await screen.findByRole("dialog", { name: "Issue this order?" });
    expect(box).toHaveTextContent("it is approved at once, gets its number and is locked");
    expect(within(box).getByRole("button", { name: "Issue Order" })).toBeInTheDocument();
  });
});
