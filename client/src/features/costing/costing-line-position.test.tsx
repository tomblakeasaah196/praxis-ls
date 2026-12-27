/**
 * COST-4: a line's number can be typed, and the line goes there. From 11 to 2
 * was nine clicks on an arrow (owner's meeting of 26/12/2026).
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { useLineSelection } from "@/lib/client-families-state";
import { LineGrid } from "./costing-lines";
import { BLANK_LINE, moveTo, type LineDraft } from "./costing-model";

const NAMES = ["File Opening", "Ocean Freight", "Port Charges", "Customs Clearance", "Inland Freight"];

function Sheet({ readOnly = false }: { readOnly?: boolean }) {
  const [lines, setLines] = React.useState<LineDraft[]>(() => NAMES.map((label, i) => ({ ...BLANK_LINE, label, dictionary_item_id: `d-${i}`, qty: 1, unit_cost: 10 })));
  const selection = useLineSelection(lines.length);
  return (
    <>
      <p data-testid="order">{lines.map((l) => l.label).join(" > ")}</p>
      <p data-testid="ticked">{[...selection.selected].map((i) => lines[i].label).join(", ")}</p>
      <LineGrid lines={lines} currency="XAF" vatCodes={[]} readOnly={readOnly} onChange={setLines} selection={selection} />
      <button type="button">After</button>
    </>
  );
}
const show = (readOnly = false) => renderScreen(<Sheet readOnly={readOnly} />, { path: "/", pattern: "/", routes: {} });
const order = () => screen.getByTestId("order").textContent;
const place = (name: string) => screen.getByRole("textbox", { name: new RegExp(`^Position of ${name},`) });

describe("moveTo", () => {
  it("puts the row there and shifts the others, and stops at either end", () => {
    expect(moveTo(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(moveTo(["a", "b", "c"], 2, -4)).toEqual(["c", "a", "b"]);
  });
});

describe("a typed position", () => {
  it("moves the line on Enter and stays on it, ready for another number", async () => {
    const user = userEvent.setup();
    show();
    await user.click(place("Inland Freight"));
    await user.keyboard("2{Enter}");
    expect(order()).toBe("File Opening > Inland Freight > Ocean Freight > Port Charges > Customs Clearance");
    expect(place("Inland Freight")).toHaveFocus();
    expect(place("Inland Freight")).toHaveValue("2");
    await user.keyboard("4{Tab}");
    expect(order()).toBe("File Opening > Ocean Freight > Port Charges > Inland Freight > Customs Clearance");
    expect(place("Inland Freight")).toHaveFocus();
  });

  it("moves it when the box is left, and a number past the end is the end", async () => {
    const user = userEvent.setup();
    show();
    await user.click(place("File Opening"));
    await user.keyboard("40");
    await user.click(screen.getByRole("button", { name: "After" }));
    expect(order()).toBe("Ocean Freight > Port Charges > Customs Clearance > Inland Freight > File Opening");
  });

  it("changes nothing for Escape, an empty box or letters", async () => {
    const user = userEvent.setup();
    show();
    for (const keys of ["1{Escape}{Enter}", "{Backspace}{Enter}", "abc{Enter}"]) {
      await user.click(place("Port Charges"));
      await user.keyboard(keys);
      expect(order()).toBe(NAMES.join(" > "));
      expect(place("Port Charges")).toHaveValue("3");
    }
  });

  it("takes the line's tick with it, by the number and by the arrow", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("checkbox", { name: "Tick line 5" }));
    await user.click(place("Inland Freight"));
    await user.keyboard("1{Enter}");
    expect(screen.getByTestId("ticked")).toHaveTextContent("Inland Freight");
    await user.click(screen.getByRole("button", { name: "Move down, line 1" }));
    expect(order()).toMatch(/^File Opening > Inland Freight/);
    expect(screen.getByTestId("ticked")).toHaveTextContent("Inland Freight");
  });

  it("is only a number on a sheet that is read", () => {
    show(true);
    expect(screen.queryByRole("textbox", { name: /^Position of/ })).toBeNull();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("opens the number keyboard and moves the card", async () => {
      const user = userEvent.setup();
      show();
      expect(place("Inland Freight")).toHaveAttribute("inputmode", "numeric");
      await user.click(place("Inland Freight"));
      await user.keyboard("1{Enter}");
      expect(order()).toMatch(/^Inland Freight > File Opening/);
      expect(place("Inland Freight")).toHaveFocus();
    });
  });
});
