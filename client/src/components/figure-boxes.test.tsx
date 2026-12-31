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
import { act, fireEvent, screen } from "@testing-library/react";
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
type SheetLines = React.ComponentProps<typeof Worksheet>["sheet"]["lines"];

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

/** The box with a form around it, holding what was typed. */
function Amount({ decimals, onHeld }: { decimals?: number; onHeld: (v: string) => void }) {
  const [value, setValue] = React.useState("");
  const keep = (v: string) => {
    setValue(v);
    onHeld(v);
  };
  return <AmountInput aria-label="Amount" decimals={decimals} value={value} onChange={keep} />;
}

describe("an amount of money is rounded to its currency once the box is left (E2E-83)", () => {
  const typeAndLeave = (decimals: number | undefined, typed: string) => {
    const held = vi.fn();
    renderScreen(<Amount decimals={decimals} onHeld={held} />);
    const box = screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: typed } });
    const whileTyping = box.value;
    fireEvent.blur(box);
    return { whileTyping, shown: box.value, held: held.mock.lastCall?.[0] };
  };

  it("a franc has no cents, on screen and in what is sent", () => {
    expect(typeAndLeave(0, "91437.5")).toEqual({ whileTyping: "91437.5", shown: "91,438", held: "91438" });
  });

  it("a euro keeps them", () => {
    expect(typeAndLeave(2, "91437.5")).toEqual({ whileTyping: "91437.5", shown: "91,437.5", held: "91437.5" });
  });

  it("the price of one keeps them in any currency", () => {
    expect(typeAndLeave(undefined, "1288.89")).toEqual({ whileTyping: "1288.89", shown: "1,288.89", held: "1288.89" });
  });
});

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

  it("on the price of a quotation's family", () => {
    renderScreen(
      <Worksheet
        sheet={{ lines: [{ ...line, qty: "1", unit_cost: "184800", unit_price: "184800" }] as unknown as SheetLines, familyOrder: null, billing: {}, prices: {}, units: {} }}
        onSheet={() => {}}
        registry={[]}
        currency="XAF"
        readOnly={false}
        taxCodes={[]}
        taxCodesDegraded={false}
        open={new Set()}
        onOpen={() => {}}
        asked={false}
      />,
    );
    const box = screen.getByRole("textbox", { name: /^Price of/ }) as HTMLInputElement;
    expect(box.value).not.toBe("184800");
    expect(enter(box)).toBe("184800");
  });
});
