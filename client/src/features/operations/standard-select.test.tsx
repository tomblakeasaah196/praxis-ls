/** The company's own lists on a form: what a choice says, how it is found, and who may add one. */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const rights = vi.hoisted(() => ({ may: true }));
vi.mock("@/lib/route-access", async () => ({
  ...(await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access")),
  useCan: () => () => rights.may,
}));

import { asSelectOptions, fromOption, standardKindOf } from "./standard-choices";
import { StandardSelect } from "./standard-select";

const REGIMES = [
  { value: "IM4", label_fr: "IMP (IM4) Mise à la consommation", label_en: "IMP (IM4) Home Use", hint_en: "The goods stay in the country.", direction: "IMPORT" },
  { value: "EX1", label_fr: "EXD (EX1) Exportation définitive", label_en: "EXD (EX1) Permanent Export", direction: "EXPORT" },
  { value: "IM5", label_fr: "ADT (IM5) Admission temporaire", label_en: "ADT (IM5) Temporary Admission", direction: "IMPORT" },
].map(fromOption);
/** Enough of them for the list to have a search box. */
const MANY = [...REGIMES, ...Array.from({ length: 10 }, (_, i) => ({ value: `X${i}`, label: `Other ${i}` }))];

describe("the choices", () => {
  it("say when to use each, imports before exports", () => {
    expect(asSelectOptions(REGIMES).map((o) => [o.group, o.label, o.hint])).toEqual([
      ["Import", "IMP (IM4) Home Use", "The goods stay in the country."],
      ["Import", "ADT (IM5) Temporary Admission", undefined],
      ["Export", "EXD (EX1) Permanent Export", undefined],
    ]);
  });

  it("set the Incoterms for the sea alone apart", () => {
    const terms = [{ value: "FOB", label_fr: "FOB", sea_only: true }, { value: "EXW", label_fr: "EXW" }].map(fromOption);
    expect(asSelectOptions(terms).map((o) => [o.value, o.group])).toEqual([["EXW", "Any Transport"], ["FOB", "Sea and Inland Waterway Only"]]);
  });

  it("weight units stand under no heading", () => {
    expect(asSelectOptions([{ value: "KG", label: "kg" }])[0].group).toBeUndefined();
  });

  it("know which question is answered from which list", () => {
    expect(standardKindOf({ facet_role: "INCOTERM" })).toBe("INCOTERM");
    expect(standardKindOf({ facet_role: null, column_name: "weight_unit" })).toBe("WEIGHT_UNIT");
    expect(standardKindOf({ facet_role: "CUSTODY_STATUS", column_name: null })).toBeNull();
  });
});

describe("the field", () => {
  const show = () => renderScreen(<StandardSelect kind="CUSTOMS_REGIME" choices={MANY} value="" onChange={() => {}} blank="Choose…" aria-label="Customs Regime" />, { routes: {} });

  it("finds a regime by its old code or its new one, whichever is typed", async () => {
    const user = userEvent.setup();
    show();
    fireEvent.click(screen.getByRole("combobox", { name: "Customs Regime" }));
    const search = await screen.findByPlaceholderText("Search…");
    for (const typed of ["im4", "imp", "home"]) {
      await user.clear(search);
      await user.type(search, typed);
      expect(screen.getAllByRole("option").map((o) => o.dataset.value)).toContain("IM4");
      expect(screen.queryByRole("option", { name: /Permanent Export/ })).toBeNull();
    }
  });

  it("offers to add one to whoever may change the lists, and to nobody else", () => {
    show();
    expect(screen.getByRole("button", { name: "Add a Customs Regime" })).toBeInTheDocument();
    document.body.innerHTML = "";
    rights.may = false;
    show();
    expect(screen.queryByRole("button", { name: "Add a Customs Regime" })).toBeNull();
    rights.may = true;
  });
});
