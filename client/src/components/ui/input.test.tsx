/**
 * What the browser may offer in a field (APP-02): nothing in a business field,
 * and still an email, a phone, a password or a person's name.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Field } from "./modal";
import { Input } from "./input";

const show = (el: React.ReactElement) => {
  render(<Field label="It">{el}</Field>);
  return screen.getByLabelText("It");
};

describe("old values in a field", () => {
  it.each([undefined, "text", "number", "search"])("a business field (type %s) offers none", (type) => {
    const el = show(<Input type={type} />);
    expect(el).toHaveAttribute("autocomplete", "off");
    expect(el).not.toHaveAttribute("name");
  });

  it.each([
    ["email", "email"],
    ["tel", "phone"],
  ])("type %s is offered, and remembered as %s rather than by a generated id", (type, name) => {
    const el = show(<Input type={type} />);
    expect(el).not.toHaveAttribute("autocomplete");
    expect(el).toHaveAttribute("name", name);
  });

  it("a password is left to the browser", () => {
    const el = show(<Input type="password" />);
    expect(el).not.toHaveAttribute("autocomplete");
    expect(el).not.toHaveAttribute("name");
  });

  it("what the screen asks for always wins", () => {
    const el = show(<Input autoComplete="on" name="contact_name" />);
    expect(el).toHaveAttribute("autocomplete", "on");
    expect(el).toHaveAttribute("name", "contact_name");
  });
});
