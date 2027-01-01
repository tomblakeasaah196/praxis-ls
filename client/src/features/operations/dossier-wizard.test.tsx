/**
 * Opening a file, in three steps.
 *
 * WHAT THESE PIN
 *
 *   - Step 1 never grows past six controls, whatever the service type defines.
 *     That is the whole reason the wizard exists: the old form put twenty-five
 *     fields on one screen and people abandoned it.
 *   - The carrier is HOISTED by role, not by name. Step 1 renders whichever
 *     field carries `facet_role = 'CARRIER'`, and step 2 must not render it
 *     again — asking twice is how the two answers come to disagree.
 *   - Step 1 creates a DRAFT rather than a file. It is what gives step 3 a real
 *     `dossier_id` to attach documents to, and it must not go anywhere near
 *     `POST /operations`.
 *   - Nothing is promoted until the last button. A wizard abandoned at step 2
 *     leaves a draft that appears in no list and gets swept.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock({ display_name: "Ama Koffi" }));

const createDossierDraft = vi.fn();
const saveDossierDraft = vi.fn();
const promoteDossier = vi.fn();
const getDetailForm = vi.fn();
const getItinerary = vi.fn();
const replaceItinerary = vi.fn();

vi.mock("@/lib/operations-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations-api")>(
    "@/lib/operations-api",
  );
  return {
    ...actual,
    createDossierDraft: (...a: unknown[]) => createDossierDraft(...a),
    saveDossierDraft: (...a: unknown[]) => saveDossierDraft(...a),
    promoteDossier: (...a: unknown[]) => promoteDossier(...a),
    getDetailForm: (...a: unknown[]) => getDetailForm(...a),
    getItinerary: (...a: unknown[]) => getItinerary(...a),
    replaceItinerary: (...a: unknown[]) => replaceItinerary(...a),
  };
});

/** Does this person keep the carriers register? MOD-84 `create`, which Operations is not given. */
const rights = vi.hoisted(() => ({ register: true }));
vi.mock("@/lib/route-access", async () => ({
  ...(await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access")),
  useCan: (module: string) => (action: string) => (module === "MOD-84" && action === "create" ? rights.register : true),
}));

import { DossierWizard } from "./dossier-wizard";
import * as masterdataApi from "@/lib/masterdata-api";

const f = (o: Record<string, unknown>) => ({
  key: "k",
  label: "L",
  data_type: "TEXT",
  width: "HALF",
  is_required: false,
  is_client_visible: true,
  facet_role: null,
  column_name: null,
  ...o,
});

/** A sea form: a carrier, a required BL, and enough else to be realistic. */
const SEA_FORM = {
  field_set: { service_type_field_set_id: "fs1", version: 1 },
  containers: { enabled: true },
  groups: [
    {
      code: "TRANSPORT",
      label: "Transport",
      seq: 10,
      fields: [
        f({
          key: "shipping_line",
          label: "Shipping line",
          data_type: "RATE_PROVIDER",
          facet_role: "CARRIER",
          column_name: "rate_provider_id",
          ref_kind: "SHIPPING_LINE",
        }),
        f({
          key: "bl_number",
          label: "Bill of Lading",
          is_required: true,
          column_name: "bl_mawb",
        }),
        f({ key: "vessel_name", label: "Vessel" }),
        f({ key: "voyage_no", label: "Voyage No" }),
        f({ key: "pol", label: "Port of loading" }),
        f({ key: "pod", label: "Port of discharge" }),
      ],
    },
  ],
};

/**
 * The same form plus the delivery-place field 0678 made a real place field on
 * every sea service type. It is the only control that asks where the cargo is
 * delivered — see the "asks for the delivery place once" test.
 */
const WITH_DELIVERY_FORM = {
  ...SEA_FORM,
  groups: [
    {
      ...SEA_FORM.groups[0],
      fields: [
        ...SEA_FORM.groups[0].fields,
        f({
          key: "place_delivery",
          label: "Place of delivery",
          data_type: "GEO_PLACE",
          facet_role: "FINAL_DELIVERY",
          column_name: "place_delivery",
        }),
      ],
    },
  ],
};

const ROUTES = {
  "/entities": [
    { entity_id: "e1", legal_name: "JBS Praxis SA", code: "JBS" },
    { entity_id: "e2", legal_name: "Praxis Logistics Tchad", code: "TCD" },
  ],
  "/clients": [{ client_id: "c1", name: "Bolloré" }],
  "/service-types": [
    {
      service_type_id: "st1",
      name_en: "Sea freight import",
      key: "SEA_FREIGHT_IMPORT",
      has_active_template: true,
    },
    {
      service_type_id: "st2",
      name_en: "Customs clearance",
      key: "CUSTOMS",
      has_active_template: true,
    },
  ],
  "/rate-providers": [
    {
      rate_provider_id: "rp1",
      kind: "SHIPPING_LINE",
      code: "MAERSK",
      name: "Maersk",
      is_active: true,
    },
  ],
  "/financial-dictionary/refs": [
    {
      ref_id: "dt1",
      kind: "DOCUMENT_TYPE",
      code: "BL",
      name_fr: "Connaissement",
      name_en: "Bill of Lading",
      is_active: true,
    },
  ],
};

const view = () => {
  const onCreated = vi.fn();
  const onClose = vi.fn();
  renderScreen(<DossierWizard onClose={onClose} onCreated={onCreated} />, {
    routes: ROUTES,
  });
  return { onCreated, onClose };
};

/**
 * Choose from one of step 1's lists.
 *
 * The lists load asynchronously and the select renders immediately with only its
 * first line, so waiting for the CONTROL is not the same as waiting for the
 * option: that race is what makes this helper exist.
 */
async function pick(label: RegExp, value: string) {
  const el = await screen.findByRole("combobox", { name: label });
  await untilOffered(el, value);
  choose(el, value);
}

/** Search a list that is searched, and take the answer. */
async function find(
  user: ReturnType<typeof userEvent.setup>,
  box: string,
  answer: RegExp,
) {
  await user.click(await screen.findByRole("button", { name: box }));
  await user.click(
    await screen.findByRole("option", { name: answer }, { timeout: 3000 }),
  );
}
const pickClient = (user: ReturnType<typeof userEvent.setup>) =>
  find(user, "Client", /Bolloré/);
const pickCarrier = (user: ReturnType<typeof userEvent.setup>) =>
  find(user, "Shipping line", /Maersk/);
const goOn = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Continue" }));

async function completeStep1(user: ReturnType<typeof userEvent.setup>) {
  await pick(/Entity/, "e1");
  await pickClient(user);
  await pick(/Service Type/, "st1");
  await pickCarrier(user);
  await goOn(user);
}

beforeEach(() => {
  createDossierDraft.mockReset();
  saveDossierDraft.mockReset();
  promoteDossier.mockReset();
  getDetailForm.mockReset();
  getItinerary.mockReset();
  replaceItinerary.mockReset();
  rights.register = true;
  fixtures.current = { routes: ROUTES };
  getDetailForm.mockResolvedValue(SEA_FORM);
  createDossierDraft.mockResolvedValue({
    dossier_id: "d-draft",
    status: "DRAFT",
    ref: "DRAFT-abc",
  });
  saveDossierDraft.mockResolvedValue({
    dossier_id: "d-draft",
    status: "DRAFT",
    ref: "DRAFT-abc",
  });
  getItinerary.mockResolvedValue([]);
  replaceItinerary.mockResolvedValue([]);
  promoteDossier.mockResolvedValue({
    dossier_id: "d-draft",
    status: "OPEN",
    ref: "SLAS-2026-0007",
  });
});

describe("the creation wizard", () => {
  it("shows six controls on step 1 and not the rest of the form", async () => {
    view();
    await pick(/Service Type/, "st1");
    await screen.findByRole("button", { name: "Shipping line" });

    // Entity, client, service type, carrier, title, person in charge.
    expect(screen.getByRole("combobox", { name: /Entity/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Client" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Service Type/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shipping line" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Title/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Person in Charge" })).toBeTruthy();
    // The service type defines five more. None of them belong here.
    expect(screen.queryByLabelText(/Bill of Lading/)).toBeNull();
    expect(screen.queryByLabelText(/Vessel/)).toBeNull();
    expect(screen.queryByLabelText(/Port of loading/)).toBeNull();
  });

  it("says beside each control what is missing, and goes nowhere, until entity, client, service type and carrier are answered", async () => {
    const user = userEvent.setup();
    view();
    await screen.findByRole("combobox", { name: /Entity/ });
    // Nothing is marked before anybody has tried.
    expect(screen.queryByText("Choose an entity.")).toBeNull();
    await goOn(user);
    expect(screen.getByText("Choose an entity.")).toBeTruthy();
    expect(screen.getByText("Choose a client from the list.")).toBeTruthy();
    expect(screen.getByText("Choose a service type.")).toBeTruthy();
    // The first of them has the focus, and each mark goes as it is answered.
    await waitFor(() => expect(screen.getByRole("combobox", { name: /Entity/ })).toHaveFocus());

    await pick(/Entity/, "e1");
    expect(screen.queryByText("Choose an entity.")).toBeNull();
    await pickClient(user);
    await pick(/Service Type/, "st1");
    await screen.findByRole("button", { name: "Shipping line" });
    await goOn(user);
    expect(screen.getByText("Choose a carrier from the list.")).toBeTruthy();
    expect(createDossierDraft).not.toHaveBeenCalled();

    await pickCarrier(user);
    await goOn(user);
    await waitFor(() => expect(createDossierDraft).toHaveBeenCalledTimes(1));
  });

  describe("who is in charge of the file", () => {
    // The owner, 24/12/2026: "Suggest my name not forcing."
    const ROSTER = { ...ROUTES, "/operations/in-charge-candidates": [{ user_id: "u-9", name: "Brice Mbarga", job_title: "Transit Officer" }] };
    const start = async (user: ReturnType<typeof userEvent.setup>) => {
      renderScreen(<DossierWizard onClose={vi.fn()} onCreated={vi.fn()} />, { routes: ROSTER });
      await pick(/Entity/, "e1");
      await pickClient(user);
      await pick(/Service Type/, "st1");
      await pickCarrier(user);
    };
    const sent = async (user: ReturnType<typeof userEvent.setup>) => {
      await goOn(user);
      await waitFor(() => expect(createDossierDraft).toHaveBeenCalled());
      return (createDossierDraft.mock.calls[0][0] as { owner_ops_id: string | null }).owner_ops_id;
    };

    it("suggests whoever is opening it", async () => {
      const user = userEvent.setup();
      await start(user);
      expect(screen.getByRole("button", { name: "Person in Charge" })).toHaveTextContent("Ama Koffi");
      expect(await sent(user)).toBe("u-test");
    });

    it("takes somebody else", async () => {
      const user = userEvent.setup();
      await start(user);
      await find(user, "Person in Charge", /Brice Mbarga/);
      expect(await sent(user)).toBe("u-9");
    });

    it("opens the file with nobody, when the name is taken off", async () => {
      const user = userEvent.setup();
      await start(user);
      await user.click(screen.getByRole("button", { name: "Clear Person in Charge" }));
      expect(screen.getByRole("button", { name: "Person in Charge" })).toHaveTextContent("Nobody for now");
      expect(await sent(user)).toBeNull();
    });
  });

  it("asks nothing where there is one company to open files for", async () => {
    fixtures.current = { routes: { ...ROUTES, "/entities": ROUTES["/entities"].slice(0, 1) } };
    renderScreen(<DossierWizard onClose={vi.fn()} onCreated={vi.fn()} />, { routes: { ...ROUTES, "/entities": ROUTES["/entities"].slice(0, 1) } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: /Entity/ })).toHaveValue("e1"));
  });

  it("lets a road-only transit open without a shipping line when its service type says so", async () => {
    // Live QA, 08/12/2026: a Hinterland Transit file that moves only by truck
    // (an excavator from Cameroon to Mongoumba) could not be opened without
    // naming a shipping line, and the list offered no hauliers. The owner's
    // decision: on Hinterland Transit the sea leg is optional. The carrier is
    // still OFFERED in step 1, but it no longer blocks.
    const user = userEvent.setup();
    getDetailForm.mockResolvedValue({ ...SEA_FORM, carrier_required: false });
    view();

    await pick(/Entity/, "e1");
    await pickClient(user);
    await pick(/Service Type/, "st1");
    // Still on step 1, still pickable.
    await screen.findByRole("button", { name: "Shipping line" });
    await goOn(user);
    await waitFor(() => expect(createDossierDraft).toHaveBeenCalled());
    // Nothing picked, so no carrier is sent: an empty value is not a choice.
    const sent = createDossierDraft.mock.calls[0][0] as { details: Record<string, unknown> };
    expect(sent.details.shipping_line ?? null).toBeNull();
  });

  describe("where the list has no carrier of the kind asked for", () => {
    // A company starts with shipping lines and airlines, and no haulier: without
    // adding one, nobody could open a road or a rail file (23/12/2026).
    const start = async (user: ReturnType<typeof userEvent.setup>) => {
      renderScreen(<DossierWizard onClose={vi.fn()} onCreated={vi.fn()} />, { routes: { ...ROUTES, "/rate-providers": [] } });
      await pick(/Entity/, "e1");
      await pickClient(user);
      await pick(/Service Type/, "st1");
      return screen.findByRole("button", { name: "Shipping line" });
    };

    it("whoever opens files adds it, by its name alone, and it is chosen on the file", async () => {
      rights.register = false;
      const add = vi.spyOn(masterdataApi, "addCarrierFromFile").mockResolvedValue({ rate_provider_id: "rp-new", name: "Sahel Lines" } as never);
      const user = userEvent.setup();
      const carrier = await start(user);
      await user.click(carrier);
      await user.type(screen.getByRole("combobox", { name: "Shipping line" }), "Sahel Lines");
      await user.click(await screen.findByRole("button", { name: /Add carrier/ }, { timeout: 3000 }));
      const box = await screen.findByRole("dialog", { name: "New Carrier" });
      // One kind fits this field, so it is not asked; the rest is Finance's.
      expect(within(box).getAllByRole("textbox")).toHaveLength(1);
      expect(within(box).queryByRole("combobox")).toBeNull();
      await user.click(within(box).getByRole("button", { name: "Add Carrier" }));
      expect(add).toHaveBeenCalledWith({ name: "Sahel Lines", kind: "SHIPPING_LINE" });
      await waitFor(() => expect(screen.getByRole("button", { name: "Shipping line" })).toHaveTextContent("Sahel Lines"));
      await goOn(user);
      await waitFor(() => expect(createDossierDraft).toHaveBeenCalled());
      expect((createDossierDraft.mock.calls[0][0] as { details: object }).details).toEqual({ shipping_line: "rp-new" });
    });

    it("whoever keeps the register is asked for its country and trade code too", async () => {
      const user = userEvent.setup();
      await user.click(await start(user));
      await user.type(screen.getByRole("combobox", { name: "Shipping line" }), "Sahel Lines");
      await user.click(await screen.findByRole("button", { name: /Add carrier/ }, { timeout: 3000 }));
      expect(within(await screen.findByRole("dialog", { name: "New Carrier" })).getByRole("textbox", { name: /Trade Code/ })).toBeInTheDocument();
    });

    it("is still asked for, and says how to add one", async () => {
      const user = userEvent.setup();
      const carrier = await start(user);
      await goOn(user);
      expect(await screen.findByText("Choose a carrier from the list.")).toBeTruthy();
      expect(createDossierDraft).not.toHaveBeenCalled();
      await user.click(carrier);
      expect((await screen.findAllByText("Nothing here yet. Type a name to add it.", {}, { timeout: 3000 })).length).toBeGreaterThan(0);
    });
  });

  it("asks for the carrier where there is one to choose, whoever is asking", async () => {
    rights.register = false;
    const user = userEvent.setup();
    view();
    await pick(/Entity/, "e1");
    await pickClient(user);
    await pick(/Service Type/, "st1");
    expect(await screen.findByRole("button", { name: "Shipping line" })).toHaveTextContent("Search a carrier…");
    await goOn(user);
    expect(await screen.findByText("Choose a carrier from the list.")).toBeTruthy();
    expect(createDossierDraft).not.toHaveBeenCalled();
  });

  it("opens a DRAFT on continue — never a file", async () => {
    const user = userEvent.setup();
    view();
    await completeStep1(user);

    await waitFor(() => expect(createDossierDraft).toHaveBeenCalledTimes(1));
    const body = createDossierDraft.mock.calls[0][0];
    expect(body.entity_id).toBe("e1");
    expect(body.client_id).toBe("c1");
    expect(body.service_type_id).toBe("st1");
    // The carrier travels as a DETAIL, because it belongs to the service type's
    // own form — not as a top-level rate_provider_id the form decided on.
    expect(body.details).toEqual({ shipping_line: "rp1" });
    expect(body).not.toHaveProperty("rate_provider_id");
    // And nothing is promoted yet.
    expect(promoteDossier).not.toHaveBeenCalled();
  });

  it("does not ask for the carrier a second time on step 2", async () => {
    const user = userEvent.setup();
    view();
    await completeStep1(user);

    // Step 2 renders the rest of the service type's form…
    expect(await screen.findByLabelText(/Bill of Lading/)).toBeTruthy();
    expect(screen.getByLabelText(/Vessel/)).toBeTruthy();
    // …and not the field step 1 already answered.
    expect(screen.queryByRole("button", { name: "Shipping line" })).toBeNull();
  });

  it("still names the carrier when somebody comes back to step 1", async () => {
    // Found in TEST on 24/12/2026: the field forgot the name when the step
    // changed, and showed the carrier's id.
    const user = userEvent.setup();
    view();
    await completeStep1(user);
    await screen.findByRole("textbox", { name: /Bill of Lading/ });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: "Shipping line" })).toHaveTextContent("Maersk");
  });

  it("holds step 2 on the service type's own required fields, and marks them", async () => {
    const user = userEvent.setup();
    view();
    await completeStep1(user);
    const bill = await screen.findByRole("textbox", { name: /Bill of Lading/ });
    await goOn(user);
    expect(screen.getByText("Fill this in.")).toBeTruthy();
    await waitFor(() => expect(bill).toHaveFocus());
    expect(bill).toHaveAttribute("aria-invalid", "true");

    await user.type(bill, "MAEU123456");
    expect(screen.queryByText("Fill this in.")).toBeNull();
    await goOn(user);
    expect(await screen.findByRole("button", { name: "Create File" })).toBeTruthy();
  });

  it("says a word is not a number before the last step, not after it", async () => {
    const user = userEvent.setup();
    getDetailForm.mockResolvedValue({
      ...SEA_FORM,
      groups: [{ ...SEA_FORM.groups[0], fields: [...SEA_FORM.groups[0].fields, f({ key: "volume", label: "Volume", data_type: "NUMBER", validation: { min: 0 } })] }],
    });
    view();
    await completeStep1(user);
    await user.type(await screen.findByRole("textbox", { name: /Bill of Lading/ }), "X");
    await user.type(screen.getByRole("textbox", { name: "Volume" }), "two");
    await goOn(user);
    expect(screen.getByText("Enter a number.")).toBeTruthy();
    // A decimal comma is a decimal: 12,5 m³.
    await user.clear(screen.getByRole("textbox", { name: "Volume" }));
    await user.type(screen.getByRole("textbox", { name: "Volume" }), "12,5");
    await goOn(user);
    await user.click(await screen.findByRole("button", { name: "Create File" }));
    await waitFor(() => expect(promoteDossier).toHaveBeenCalled());
    expect(promoteDossier.mock.calls[0][1].details.volume).toBe("12.5");
  });

  it("corrects the draft it opened when somebody goes back, and leaves no second one", async () => {
    const user = userEvent.setup();
    view();
    await completeStep1(user);
    await user.type(await screen.findByRole("textbox", { name: /Bill of Lading/ }), "MAEU123456");
    await user.click(screen.getByRole("button", { name: "Back" }));
    // Nothing changed: nothing is sent.
    await goOn(user);
    await screen.findByRole("textbox", { name: /Bill of Lading/ });
    expect(saveDossierDraft).not.toHaveBeenCalled();

    // Another service, which asks for the Bill of Lading and not for a vessel.
    await user.click(screen.getByRole("button", { name: "Back" }));
    getDetailForm.mockResolvedValue({
      field_set: { service_type_field_set_id: "fs2", version: 1 },
      containers: { enabled: false },
      groups: [{ code: "T", label: "Transport", seq: 10, fields: [f({ key: "bl_number", label: "Bill of Lading", is_required: true })] }],
    });
    await pick(/Service Type/, "st2");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Shipping line" })).toBeNull());
    await goOn(user);
    await waitFor(() => expect(saveDossierDraft).toHaveBeenCalledTimes(1));
    expect(saveDossierDraft.mock.calls[0][0]).toBe("d-draft");
    expect(createDossierDraft).toHaveBeenCalledTimes(1);

    // What both ask for is still answered, and only that is sent.
    expect(await screen.findByRole("textbox", { name: /Bill of Lading/ })).toHaveValue("MAEU123456");
    await goOn(user);
    await user.click(await screen.findByRole("button", { name: "Create File" }));
    await waitFor(() => expect(promoteDossier).toHaveBeenCalled());
    expect(promoteDossier.mock.calls[0][1].details).toEqual({ bl_number: "MAEU123456" });
  });

  it("asks before what was entered is thrown away, and not when nothing was", async () => {
    const user = userEvent.setup();
    const { onClose } = view();
    await screen.findByRole("combobox", { name: /Entity/ });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Coffee");
    await user.keyboard("{Escape}");
    expect(await screen.findByText("Close without saving?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    // Cancel is a decision already: it does not ask again.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("promotes only on the final button, sending everything gathered", async () => {
    const user = userEvent.setup();
    const { onCreated } = view();
    await completeStep1(user);
    await user.type(
      await screen.findByLabelText(/Bill of Lading/),
      "MAEU123456",
    );
    await user.type(screen.getByLabelText(/Vessel/), "MSC ARUSHI");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3 — equipment and documents, against the real draft id.
    expect(
      await screen.findByRole("button", { name: "Add Containers" }),
    ).toBeTruthy();
    expect(promoteDossier).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Create File" }));
    await waitFor(() => expect(promoteDossier).toHaveBeenCalledTimes(1));
    expect(promoteDossier.mock.calls[0][0]).toBe("d-draft");
    expect(promoteDossier.mock.calls[0][1].details).toMatchObject({
      shipping_line: "rp1",
      bl_number: "MAEU123456",
      vessel_name: "MSC ARUSHI",
    });
    // The file itself: the list opens it.
    expect(onCreated).toHaveBeenCalledWith(await promoteDossier.mock.results[0].value);
  });

  it("says there is no equipment when the service type does not track it", async () => {
    const user = userEvent.setup();
    getDetailForm.mockResolvedValue({
      ...SEA_FORM,
      containers: { enabled: false },
    });
    view();
    await completeStep1(user);
    await user.type(await screen.findByLabelText(/Bill of Lading/), "X");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/does not track containers/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Add Containers" }),
    ).toBeNull();
  });

  it("sends a rejected field back to the step that owns it", async () => {
    const user = userEvent.setup();
    promoteDossier.mockRejectedValue(
      Object.assign(new Error("Invalid body"), {
        details: { bl_number: ["required for this service type"] },
      }),
    );
    view();
    await completeStep1(user);
    await user.type(await screen.findByLabelText(/Bill of Lading/), "X");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(
      await screen.findByRole("button", { name: "Create File" }),
    );

    // Back on step 2, with the message against the control rather than a banner
    // over a form the user can no longer see.
    await waitFor(() =>
      expect(screen.getByLabelText(/Bill of Lading/)).toBeTruthy(),
    );
    expect(screen.getByText("required for this service type")).toBeTruthy();
  });

  /**
   * The delivery address is ONE fact, and the wizard used to ask for it twice.
   *
   * It carried its own "Deliver to the consignee" toggle with a place picker, which
   * appended a FINAL_DELIVERY leg after promotion — on top of the FINAL_DELIVERY
   * leg every freight template has declared since 0673. So a sea import ended up
   * with two delivery legs, two identical lines on the map, and the address stored
   * both in a leg and in the `place_delivery` field sitting on this very form.
   *
   * `itinerary.legsFromTemplate` now builds the legs from the file's own places, so
   * the field is the only control and promotion is the only call.
   */
  it("asks for the delivery place once, in the service type's own field", async () => {
    const user = userEvent.setup();
    getDetailForm.mockResolvedValue(WITH_DELIVERY_FORM);
    view();
    await completeStep1(user);
    await user.type(
      await screen.findByLabelText(/Bill of Lading/),
      "MAEU123456",
    );

    // The service type's field, rendered as the same verified picker every other
    // location field uses.
    expect(
      screen.getAllByRole("button", { name: "Place of delivery" }),
    ).toHaveLength(1);
    // And nothing else asking the same question.
    expect(screen.queryByLabelText(/Deliver to the consignee/i)).toBeNull();
    expect(screen.queryByLabelText(/Collect from the shipper/i)).toBeNull();
    expect(screen.queryByText(/Door-to-door legs/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Delivery place/ })).toBeNull();
  });

  it("creating a file is one call — the itinerary comes from promotion", async () => {
    const user = userEvent.setup();
    getDetailForm.mockResolvedValue(WITH_DELIVERY_FORM);
    view();
    await completeStep1(user);
    await user.type(
      await screen.findByLabelText(/Bill of Lading/),
      "MAEU123456",
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(
      await screen.findByRole("button", { name: "Create File" }),
    );

    await waitFor(() => expect(promoteDossier).toHaveBeenCalledTimes(1));
    // No follow-up itinerary write. Two of them were how the duplicate legs got
    // there, and a second call after promotion is also a second failure mode on a
    // file the operator has already been told was created.
    expect(replaceItinerary).not.toHaveBeenCalled();
    expect(getItinerary).not.toHaveBeenCalled();
  });

  it("reads a rejected field from `fields`, the canonical shape", async () => {
    // API F-2: `.fields` is canonical and `.details` is the deprecated alias. The
    // wizard read only the alias, so a server sending the current shape had its
    // per-field messages dropped and the operator got a banner with no field
    // marked.
    const user = userEvent.setup();
    promoteDossier.mockRejectedValue(
      Object.assign(new Error("Invalid body"), {
        fields: {
          place_delivery: ['"Yaonde" is not a place in the catalogue yet.'],
        },
      }),
    );
    getDetailForm.mockResolvedValue(WITH_DELIVERY_FORM);
    view();
    await completeStep1(user);
    await user.type(await screen.findByLabelText(/Bill of Lading/), "X");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(
      await screen.findByRole("button", { name: "Create File" }),
    );

    expect(
      await screen.findByText(/"Yaonde" is not a place in the catalogue yet\./),
    ).toBeTruthy();
  });

  it("marks progress so a screen reader can say where you are", async () => {
    const user = userEvent.setup();
    view();
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(
      within(steps)
        .getByText(/Who & What/)
        .closest("li"),
    ).toHaveAttribute("aria-current", "step");

    await completeStep1(user);
    await waitFor(() =>
      expect(
        within(steps)
          .getByText(/The Details/)
          .closest("li"),
      ).toHaveAttribute("aria-current", "step"),
    );
  });
});
