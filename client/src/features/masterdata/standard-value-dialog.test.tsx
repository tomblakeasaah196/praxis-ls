/**
 * Operating Standards: one value of a list, added or edited.
 *
 * WHY THIS IS GUARDED. A container type saved with no TEU is accepted by every
 * consumer and read as zero (`Number(undefined) || 0`), with no key for the rate
 * card; a unit saved with no weight leaves a costing without a quantity. Nothing
 * raises, and a report quietly under-counts, so the window refuses them before
 * the server is asked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/toast";
import type { DictRef, DictRefKind } from "@/lib/masterdata-api";

const createDictRef = vi.fn();
const updateDictRef = vi.fn();
vi.mock("@/lib/masterdata-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/masterdata-api")>("@/lib/masterdata-api")),
  createDictRef: (...a: unknown[]) => createDictRef(...a),
  updateDictRef: (...a: unknown[]) => updateDictRef(...a),
}));

import { StandardValueDialog } from "./standard-value-dialog";

const onSaved = vi.fn();
const open = (kind: DictRefKind, row?: Partial<DictRef>) =>
  render(
    <ToastProvider>
      <StandardValueDialog kind={kind} row={row as DictRef} onClose={() => {}} onSaved={onSaved} />
    </ToastProvider>,
  );
/** A box by the words its label starts with: a required one has a mark after them. */
const box = (label: string) => screen.getByRole(/TEU|Kilograms/.test(label) ? "spinbutton" : "textbox", { name: (n) => n.startsWith(label) });
const type = async (fields: [string, string][]) => {
  const user = userEvent.setup();
  for (const [label, text] of fields) await user.type(box(label), text);
  return user;
};
const add = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Add to the List" }));
/** Refused, in these words, with the cursor on the field one moment later: typing before that would land in the wrong box. */
async function refused(words: string, field: string) {
  expect(await screen.findByText(words)).toBeInTheDocument();
  await waitFor(() => expect(box(field)).toHaveFocus());
}
const sent = () => createDictRef.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  createDictRef.mockResolvedValue({ ref_id: "new" });
  updateDictRef.mockResolvedValue({ ref_id: "r1" });
});

describe("a container type", () => {
  it("is refused with no TEU, and with no size key, each said on its field", async () => {
    open("CONTAINER_TYPE");
    const user = await type([["Code", "FT50HC"], ["Name (FR)", "50' HC"]]);
    await add(user);
    expect(await screen.findByText("A container type needs a TEU greater than 0.")).toBeInTheDocument();
    expect(screen.getByText("A container type needs a size: its rates are looked up by it.")).toBeInTheDocument();
    expect(createDictRef).not.toHaveBeenCalled();
  });

  it("sends teu, size and family in `extra` when the form is complete", async () => {
    open("CONTAINER_TYPE");
    const user = await type([
      ["Code", "FT50HC"], ["Name (FR)", "50' HC"], ["Name (EN)", "50' High Cube"],
      ["TEU", "2.5"], ["Size Key", "50HC"], ["Also Known As", "50hq, 50dc"],
    ]);
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({
      kind: "CONTAINER_TYPE", code: "FT50HC", name_fr: "50' HC", name_en: "50' High Cube",
      // `marks_token` was left blank, so the derived value is stored rather than
      // nothing: a type with no token prints `01*` on a bill of lading. "High
      // cube" is a type in legacy's vocabulary, hence 50'HC and not 50HC'DC.
      extra: { teu: 2.5, size: "50HC", family: "DRY", aliases: ["50hq", "50dc"], marks_token: "50'HC" },
    });
  });

  it("stores a typed marks token over the derived one", async () => {
    open("CONTAINER_TYPE");
    const user = await type([["Code", "FT50HC"], ["Name (FR)", "50' HC"], ["TEU", "2.5"], ["Size Key", "50HC"], ["Marks Token", "50'HQ"]]);
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledTimes(1));
    expect(sent().extra.marks_token).toBe("50'HQ");
  });
});

describe("a value with a name and nothing else", () => {
  it("sends no `extra`, and makes its code from the name when none is typed", async () => {
    open("LOAD_MODE");
    expect(screen.queryByRole("spinbutton")).toBeNull();
    const user = await type([["Name (FR)", "Vrac liquide"]]);
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledWith({ kind: "LOAD_MODE", code: "VRAC_LIQUIDE", name_fr: "Vrac liquide" }));
  });
});

describe("a customs regime", () => {
  it("needs one of its two codes, and is kept under the old one when it has both", async () => {
    open("CUSTOMS_REGIME");
    const user = await type([["Name (FR)", "Admission temporaire"]]);
    await add(user);
    await refused("Enter at least one of the two codes.", "CAMCIS Code");
    await user.type(box("CAMCIS Code"), "adt");
    await user.type(box("Old Code"), "im5");
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ code: "IM5", extra: { camcis: "ADT", direction: null } });
  });

  it("keeps its old code on an edit, and sends back what this window does not show", async () => {
    open("CUSTOMS_REGIME", { ref_id: "r1", kind: "CUSTOMS_REGIME", code: "IM4", name_fr: "Mise à la consommation", name_en: "Home Use", extra: { camcis: "IMP", direction: "IMPORT", special: true } });
    expect(box("Old Code")).toBeDisabled();
    const user = userEvent.setup();
    await user.clear(box("Name (EN)"));
    await user.type(box("When to Use It (EN)"), "The goods stay.");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(updateDictRef).toHaveBeenCalledWith("r1", {
      name_fr: "Mise à la consommation", name_en: null,
      extra: { camcis: "IMP", direction: "IMPORT", special: true, when_fr: null, when_en: "The goods stay." },
    }));
    expect(onSaved).toHaveBeenCalled();
  });
});

describe("an Incoterm", () => {
  it("is three letters, and says whether it is for the sea alone", async () => {
    open("INCOTERM");
    const user = await type([["Code", "DELIV"], ["Name (FR)", "Rendu au terminal"]]);
    await add(user);
    await refused("An Incoterm code has 3 letters, like FOB.", "Code");
    await user.clear(box("Code"));
    await user.type(box("Code"), "des");
    await user.click(screen.getByRole("checkbox", { name: "Sea and Inland Waterway Only" }));
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ kind: "INCOTERM", code: "DES", name_fr: "Rendu au terminal", extra: { sea_only: true, when_fr: null, when_en: null } });
  });

  it("of the ICC keeps the ICC's name, and when to use it is the company's to word", () => {
    open("INCOTERM", { ref_id: "r1", kind: "INCOTERM", code: "FOB", name_fr: "Franco à bord", name_en: "Free On Board", is_system: true, extra: { sea_only: true } });
    expect(box("Name (FR)")).toBeDisabled();
    expect(box("Name (EN)")).toBeDisabled();
    expect(box("When to Use It (EN)")).toBeEnabled();
  });
});

describe("a weight unit", () => {
  it("says what one weighs, because costings convert by it", async () => {
    open("WEIGHT_UNIT");
    const user = await type([["Name (FR)", "Quintal"]]);
    await add(user);
    await refused("Say what one weighs in kilograms, more than 0.", "Symbol");
    await user.type(box("Kilograms in One"), "100");
    await user.type(box("Symbol"), "q");
    await add(user);
    await waitFor(() => expect(createDictRef).toHaveBeenCalledWith({ kind: "WEIGHT_UNIT", code: "QUINTAL", name_fr: "Quintal", extra: { kg: 100, symbol: "q" } }));
  });

  it("we ship keeps its weight", () => {
    open("WEIGHT_UNIT", { ref_id: "r1", kind: "WEIGHT_UNIT", code: "TON", name_fr: "tonne", is_system: true, extra: { kg: 1000, symbol: "t" } });
    expect(box("Kilograms in One")).toBeDisabled();
    expect(box("Symbol")).toBeEnabled();
  });
});
