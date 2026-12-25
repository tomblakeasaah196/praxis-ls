/**
 * The top bar's language button (the CEO, 24/12/2026): it shows the language in
 * use, with its flag. It used to show the other one, so French read "EN".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/lib/i18n";

const mock = vi.hoisted(() => ({ choose: vi.fn() }));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { user_id: "u1" } }) }));
vi.mock("@/lib/language-sync", () => ({
  chooseLanguage: (id: string, lang: string) => {
    mock.choose(id, lang);
    void i18n.changeLanguage(lang);
  },
}));

import { LangToggle, SignInLangToggle } from "./lang-toggle";

const button = () => document.querySelector<HTMLButtonElement>("[data-lang-toggle]")!;
const flagOf = (el: Element) => el.querySelector("[data-flag]")?.getAttribute("data-flag");
/** jsdom has no PointerEvent type, so React reads the kind of pointer off the event. */
function enter(el: Element, pointerType: string) {
  const e = new MouseEvent("pointerover", { bubbles: true });
  Object.defineProperty(e, "pointerType", { value: pointerType });
  act(() => { el.dispatchEvent(e); });
}

beforeEach(async () => {
  mock.choose.mockClear();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the language button", () => {
  it("shows the language in use and its flag, and a click switches", () => {
    render(<LangToggle />);
    expect(button()).toHaveTextContent("EN");
    expect(flagOf(button())).toBe("gb");
    expect(button()).toHaveAccessibleName("EN, English. Passer en français");
    fireEvent.click(button());
    expect(mock.choose).toHaveBeenCalledWith("u1", "fr");
    expect(button()).toHaveTextContent("FR");
    expect(flagOf(button())).toBe("fr");
    fireEvent.click(button());
    expect(button()).toHaveTextContent("EN");
  });

  it("pointing at it drops down both at once, without taking the caret from a form", () => {
    render(<><input aria-label="Amount" /><LangToggle /></>);
    screen.getByLabelText("Amount").focus();
    enter(button(), "mouse");
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Amount")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Français" }));
    expect(mock.choose).toHaveBeenCalledWith("u1", "fr");
    expect(screen.queryByRole("button", { name: "Français" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Amount")).toHaveFocus();
  });

  it("a finger gets the switch alone, no list left behind", () => {
    render(<LangToggle />);
    enter(button(), "touch");
    expect(screen.queryByRole("button", { name: "Français" })).not.toBeInTheDocument();
  });
});

describe("the same button before anybody has signed in", () => {
  it("shows the language of the page and its flag, and a click switches the page", () => {
    render(<SignInLangToggle className="login-lang" />);
    const press = screen.getByRole("button", { name: "EN, English. Passer en français" });
    expect(flagOf(press)).toBe("gb");
    fireEvent.click(press);
    expect(i18n.language).toBe("fr");
    expect(flagOf(screen.getByRole("button", { name: "FR, Français. Switch to English" }))).toBe("fr");
    // Nobody is signed in, so there is no account to save it to yet.
    expect(mock.choose).not.toHaveBeenCalled();
  });
});
