/** What is lifted out of the page while it is shown, in which order, and where
 *  what it opens then goes. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DropdownItem, DropdownMenu } from "./dropdown-menu";
import { liftTopLayer } from "./on-top";
import { TopLayer } from "./top-layer";

type Popover = { showPopover?: () => void; hidePopover?: () => void };
const proto = HTMLElement.prototype as Popover;
const before = { show: proto.showPopover, hide: proto.hidePopover };
let order: string[];

beforeEach(() => {
  order = [];
  proto.showPopover = function (this: HTMLElement) { order.push(`up ${this.dataset.topLayer}`); };
  proto.hidePopover = function (this: HTMLElement) { order.push(`down ${this.dataset.topLayer}`); };
});
afterEach(() => {
  act(() => liftTopLayer(false));
  proto.showPopover = before.show;
  proto.hidePopover = before.hide;
});
const box = (rank: number) => document.querySelector<HTMLElement>(`[data-top-layer="${rank}"]`)!;

describe("the browser's top layer", () => {
  it("at rest it is a box that is not there", () => {
    render(<TopLayer rank={1}><p>Saved</p></TopLayer>);
    expect(box(1).hasAttribute("popover")).toBe(false);
    expect(order).toEqual([]);
  });

  it("the call is lifted last, whatever stands first on the page: it is above the messages", () => {
    render(<><TopLayer rank={2}><p>The call</p></TopLayer><TopLayer rank={1}><p>A message</p></TopLayer></>);
    act(() => liftTopLayer(true));
    expect(order).toEqual(["up 1", "up 2"]);
    expect(box(2).getAttribute("popover")).toBe("manual");
    act(() => liftTopLayer(false));
    expect(order.slice(2)).toEqual(["down 1", "down 2"]);
    expect(box(2).hasAttribute("popover")).toBe(false);
  });

  it("what arrives while the page is shown is lifted too", () => {
    act(() => liftTopLayer(true));
    render(<TopLayer rank={1}><p>A message</p></TopLayer>);
    expect(order).toEqual(["up 1"]);
  });

  it("a menu of the call opens in the lifted box, and one of the page in the page", async () => {
    const menu = (name: string) => (
      <DropdownMenu label={`${name} menu`} trigger={<button type="button">{name}</button>}>
        <DropdownItem>{name} item</DropdownItem>
      </DropdownMenu>
    );
    render(<>{menu("Page")}<TopLayer rank={2}>{menu("Call")}</TopLayer></>);
    await userEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(box(2).contains(await screen.findByRole("menuitem"))).toBe(false);
    await userEvent.keyboard("{Escape}");

    act(() => liftTopLayer(true));
    await userEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(box(2).contains(await screen.findByRole("menuitem"))).toBe(true);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Page" }));
    expect(box(2).contains(await screen.findByRole("menuitem"))).toBe(false);
  });
});
