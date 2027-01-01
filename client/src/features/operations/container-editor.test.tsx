/**
 * The containers window.
 *
 * WHAT THESE PIN. A box is the same box after a save as before it: the window
 * sends back the id each line and each box came with, because a delivery note
 * points at a box by its id (full QA, 23/12/2026: a save with nothing changed
 * made the file forget what had been delivered). What a note has handed over
 * cannot be taken off. And what is typed under More Details is actually SENT: a
 * regression there is silent, the number still saves.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const putDossierContainers = vi.fn();
const getDossierContainers = vi.fn();
const listDictRefs = vi.fn();

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/operations-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/operations-api")>("@/lib/operations-api")),
  getDossierContainers: (...a: unknown[]) => getDossierContainers(...a),
  putDossierContainers: (...a: unknown[]) => putDossierContainers(...a),
}));
vi.mock("@/lib/masterdata-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/masterdata-api")>("@/lib/masterdata-api")),
  listDictRefs: (...a: unknown[]) => listDictRefs(...a),
}));

import { ApiError } from "@/lib/api-client";
import { ContainerEditor } from "./container-editor";

const HC = "11111111-1111-4111-8111-111111111111";
const DRY = "22222222-2222-4222-8222-222222222222";
const LINE = "33333333-3333-4333-8333-333333333333";
const BOX = "44444444-4444-4444-8444-444444444444";
const TYPES = [
  { ref_id: HC, code: "FT40HC", name_en: "40' HC", name_fr: "40' HC", extra: { family: "DRY", teu: 2 }, is_active: true },
  { ref_id: DRY, code: "RF20", name_en: "20' Reefer", name_fr: "20' Frigo", extra: { family: "REEFER", teu: 1 }, is_active: true },
];

/** One line of two, one box of it identified and weighed. */
const file = (box: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => ({
  enabled: true,
  lines: [
    {
      dossier_container_line_id: LINE,
      container_type_ref_id: HC,
      load_mode_ref_id: null,
      qty: 2,
      handed_over: 0,
      units: [{ dossier_container_unit_id: BOX, container_no: "MSKU1234565", seal_no: "SL-9", gross_weight_kg: 21000, delivery_note: null, ...box }],
      ...line,
    },
  ],
});

const open = async (held: unknown) => {
  getDossierContainers.mockResolvedValue(held);
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderScreen(<ContainerEditor dossierId="d-1" onClose={onClose} onSaved={onSaved} />, { routes: {} });
  await screen.findByRole("button", { name: "Save Containers" });
  return { user: userEvent.setup(), onClose, onSaved };
};
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save Containers" }));
const sent = () => putDossierContainers.mock.calls[0][1];
const number = (n = 0) => screen.getAllByRole("textbox", { name: "Container Number" })[n];

beforeEach(() => {
  putDossierContainers.mockReset().mockResolvedValue(file());
  getDossierContainers.mockReset();
  listDictRefs.mockReset().mockImplementation((kind: string) => Promise.resolve(kind === "CONTAINER_TYPE" ? TYPES : []));
});

describe("what a save sends", () => {
  it("each line and each box with the id it came with", async () => {
    const { user, onSaved, onClose } = await open(file());
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toMatchObject({ dossier_container_line_id: LINE, qty: 2 });
    expect(sent()[0].units).toHaveLength(1);
    expect(sent()[0].units[0]).toMatchObject({ dossier_container_unit_id: BOX, container_no: "MSKU1234565", seal_no: "SL-9", gross_weight_kg: 21000 });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it("the detail under a box, kept out of the way until it is asked for", async () => {
    const { user } = await open(file());
    expect(screen.queryByRole("textbox", { name: "Gross Weight (Kg)" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More Details" }));
    expect(screen.getByRole("textbox", { name: "Gross Weight (Kg)" })).toHaveValue("21,000");
    // A reefer set to -18.5, with the comma a French keyboard offers.
    await user.type(screen.getByRole("textbox", { name: "Temperature (°C)" }), "-18,5");
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()[0].units[0]).toMatchObject({ gross_weight_kg: 21000, temperature_c: -18.5 });
  });

  it("no box nobody filled in", async () => {
    const { user } = await open(file());
    await user.click(screen.getByRole("button", { name: "Add Container Number" }));
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()[0].units).toHaveLength(1);
  });
});

describe("adding containers", () => {
  it("starts a file that has none with one line to fill in", async () => {
    const { user } = await open({ enabled: true, lines: [] });
    choose(screen.getByRole("combobox", { name: /Container Type/ }), DRY);
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()).toMatchObject([{ container_type_ref_id: DRY, qty: 1, units: [] }]);
  });

  it("always has a place for the numbers, whatever the service was once set to", async () => {
    // A server still on the previous version sends the retired setting.
    const { user } = await open({ enabled: true, mode: "GROUPED", lines: [] });
    choose(screen.getByRole("combobox", { name: /Container Type/ }), DRY);
    expect(screen.getByText("Container numbers: 0 of 1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add Container Number" }));
    await user.type(number(), "mscu4471820");
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()).toMatchObject([{ container_type_ref_id: DRY, qty: 1, units: [{ container_no: "MSCU4471820" }] }]);
  });

  it("raises the quantity when there are more boxes than it says", async () => {
    const { user } = await open(file());
    const add = screen.getByRole("button", { name: "Add Container Number" });
    await user.click(add);
    expect(screen.getByRole("textbox", { name: /Quantity/ })).toHaveValue("2");
    expect(number(1)).toHaveFocus();
    await user.click(add);
    expect(screen.getByRole("textbox", { name: /Quantity/ })).toHaveValue("3");
  });

  it("shares a pasted list of numbers out among the boxes", async () => {
    const { user } = await open(file({ container_no: "" }));
    fireEvent.paste(number(), { clipboardData: { getData: () => "MSKU 123456 5\nCSQU3054383, tghu-555000-1" } });
    expect(screen.getAllByRole("textbox", { name: "Container Number" }).map((el) => (el as HTMLInputElement).value))
      .toEqual(["MSKU1234565", "CSQU3054383", "TGHU5550001"]);
    expect(screen.getByRole("textbox", { name: /Quantity/ })).toHaveValue("3");
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()[0].units).toHaveLength(3);
  });
});

describe("what is wrong is said beside the box it is about", () => {
  it("a line with no type, and a number that is not one", async () => {
    const { user } = await open(file());
    await user.clear(number());
    await user.type(number(), "MSKU12");
    await user.click(screen.getByRole("button", { name: "Add Line" }));
    expect(screen.queryByText("Choose a container type.")).toBeNull();
    await save(user);
    expect(screen.getByText("Choose a container type.")).toBeTruthy();
    expect(screen.getByText(/four letters and seven digits/)).toBeTruthy();
    await waitFor(() => expect(number()).toHaveFocus());
    expect(putDossierContainers).not.toHaveBeenCalled();

    await user.clear(number());
    await user.type(number(), "MSKU1234565");
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
  });

  it("the same number twice, and a mistake hidden under More Details", async () => {
    const { user } = await open(file());
    await user.click(screen.getByRole("button", { name: "Add Container Number" }));
    await user.type(number(1), "msku1234565");
    const second = screen.getByRole("group", { name: "Container 2" });
    await user.click(within(second).getByRole("button", { name: "More Details" }));
    await user.type(within(second).getByRole("textbox", { name: "Temperature (°C)" }), "cold");
    await user.click(within(second).getByRole("button", { name: "Fewer Details" }));
    await save(user);
    expect(screen.getByText("This container number is already on this file.")).toBeTruthy();
    expect(within(second).getByText("Enter a temperature.")).toBeTruthy();
  });

  /** OPS-15: six digits were let through. */
  it("asks for the seventh digit of a new number, and lets one the file already has be", async () => {
    const { user } = await open(file({ container_no: "MSKU123456" }));
    await user.click(screen.getByRole("button", { name: "Add Container Number" }));
    await user.type(number(1), "MSKU765432");
    await save(user);
    expect(screen.getAllByText(/four letters and seven digits/)).toHaveLength(1);
    expect(putDossierContainers).not.toHaveBeenCalled();
    await user.clear(number(1));
    await user.type(number(1), "CSQU3054383");
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
    expect(sent()[0].units.map((u: { container_no: string }) => u.container_no)).toEqual(["MSKU123456", "CSQU3054383"]);
  });

  /** OPS-19: it was said only once Save was pressed. */
  it("says a number is too short when its box is left, and not while it is typed", async () => {
    const { user } = await open(file());
    await user.clear(number());
    await user.type(number(), "MSKU123456");
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
    await user.tab();
    expect(screen.getByText(/four letters and seven digits/)).toBeTruthy();
    // Corrected, it goes as they type: not once the number is whole.
    await user.type(number(), "5");
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
    await user.tab();
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
  });

  /** The line it takes moved the button pressed from under the pointer: the click was lost. */
  it("says it once the press that left the box is over", async () => {
    const { user } = await open(file());
    await user.clear(number());
    await user.type(number(), "MSKU123456");
    const more = screen.getByRole("button", { name: "More Details" });
    await user.pointer({ keys: "[MouseLeft>]", target: more });
    expect(number()).not.toHaveFocus();
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
    await user.pointer({ keys: "[/MouseLeft]", target: more });
    expect(await screen.findByText(/four letters and seven digits/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fewer Details" })).toBeTruthy();
  });

  it("says nothing of an empty box, nor of a short number the file already holds", async () => {
    const { user } = await open(file({ container_no: "MSKU123456" }));
    await user.click(number());
    await user.tab();
    await user.click(screen.getByRole("button", { name: "Add Container Number" }));
    expect(number(1)).toHaveFocus();
    await user.tab();
    expect(screen.queryByText(/four letters and seven digits/)).toBeNull();
  });

  it("warns of a last digit that does not fit, and saves it all the same", async () => {
    const { user } = await open(file({ container_no: "MSKU1234567" }));
    expect(screen.getByText(/^Check this number/)).toBeTruthy();
    await save(user);
    await waitFor(() => expect(putDossierContainers).toHaveBeenCalled());
  });
});

describe("what a delivery note has handed over stays on the file", () => {
  it("names the note on the box and offers to remove neither the box nor its line", async () => {
    const { user } = await open(file({ delivery_note: { doc_number: "SLS-DN-2026-0001", status: "ISSUED" } }));
    expect(screen.getByText("On delivery note SLS-DN-2026-0001")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Container 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Line" })).toBeNull();
    // Its number can be corrected, not emptied: the note names the box by it.
    await user.clear(number());
    await save(user);
    expect(screen.getByText("This container is already on a delivery note, so it needs its number.")).toBeTruthy();
    expect(putDossierContainers).not.toHaveBeenCalled();
  });

  it("counts what left a line without a number", async () => {
    await open(file({}, { units: [], handed_over: 2 }));
    expect(screen.getByText("Already on a delivery note without a number: 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Line" })).toBeNull();
  });
});

describe("leaving", () => {
  it("asks when something changed, and not when nothing did", async () => {
    const { user, onClose } = await open(file());
    await user.click(screen.getByRole("button", { name: "Remove Container 1" }));
    await user.keyboard("{Escape}");
    expect(await screen.findByText("Close without saving?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Close Without Saving" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("says why a save was refused and keeps what was typed", async () => {
    putDossierContainers.mockRejectedValue(new ApiError("LOCKED", "This file is completed, so it can no longer be changed.", 422));
    const { user, onClose } = await open(file());
    await save(user);
    expect(await screen.findByText("This file is completed, so it can no longer be changed.")).toBeTruthy();
    expect(number()).toHaveValue("MSKU1234565");
    expect(onClose).not.toHaveBeenCalled();
  });
});
