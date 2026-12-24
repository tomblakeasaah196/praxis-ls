/**
 * Typing over a figure replaces it, in every box that reads "184,800" and is
 * typed in as "184800": the costing's price, the quotation's price, a salary.
 *
 * Rewriting the text as the caret enters drops the selection Tab makes, and
 * the next figure was then added to the old one: 12345 typed over 184,800
 * saved a price of 18,480,012,345. Nothing else fails when that comes back.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")),
  tenant: async () => [],
  api: async () => [],
  tenantPaged: async () => ({ data: [], total: 0, limit: null, offset: null, hasMore: false, meta: null }),
}));
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { AmountInput } from "@/components/amount-input";
import { LineGrid } from "@/features/costing/costing-lines";
import { Worksheet } from "@/features/commercial/quotation-worksheet";

type GridLines = React.ComponentProps<typeof LineGrid>["lines"];
type SheetLines = React.ComponentProps<typeof Worksheet>["lines"];

/** What Tab does to a box: the browser selects its text as the caret enters. */
function enter(box: HTMLInputElement) {
  act(() => {
    box.select();
    box.focus();
  });
  return box.value.slice(box.selectionStart ?? 0, box.selectionEnd ?? 0);
}

const line = {
  dictionary_item_id: "d1",
  label: "Air freight",
  qty: 1,
  unit_cost: 184_800,
  unit_price: 184_800,
  is_disbursement: false,
  tax_code_id: null,
};

describe("a figure box keeps its figure selected when the caret enters", () => {
  it("on an amount, such as a salary", () => {
    renderScreen(<AmountInput aria-label="Gross salary" value="184800" onChange={() => {}} />);
    const box = screen.getByRole("textbox", { name: "Gross salary" }) as HTMLInputElement;
    expect(box.value).not.toBe("184800");
    expect(enter(box)).toBe("184800");
  });

  it("on a costing line", () => {
    renderScreen(<LineGrid lines={[line] as unknown as GridLines} currency="XAF" vatCodes={[]} readOnly={false} onChange={() => {}} />);
    const box = screen.getByRole("textbox", { name: /^Unit cost/ }) as HTMLInputElement;
    expect(box.value).not.toBe("184800");
    expect(enter(box)).toBe("184800");
  });

  it("on a quotation line", () => {
    renderScreen(
      <Worksheet
        lines={[{ ...line, qty: "1", unit_cost: "184800", unit_price: "184800" }] as unknown as SheetLines}
        onChange={() => {}}
        currency="XAF"
        readOnly={false}
        familyOrder={null}
        onFamilyOrder={() => {}}
        billing={{}}
        onBilling={() => {}}
        taxCodes={[]}
        taxCodesDegraded={false}
      />,
    );
    const box = screen.getByRole("textbox", { name: /^Unit price of/ }) as HTMLInputElement;
    expect(box.value).not.toBe("184800");
    expect(enter(box)).toBe("184800");
  });
});
