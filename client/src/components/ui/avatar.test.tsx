/**
 * A profile picture that fails to load falls back to the initials.
 *
 * 7 Dec 2026: after the switch to R2 storage, a changed avatar drew the
 * browser's broken-image frame on the sign-in and lock screens of every device
 * (src/shared/http/media-delivery.js has the cause). The server fix makes the
 * picture load; this makes sure a picture that still fails, for any reason,
 * never draws a broken frame again.
 */
import { describe, it, expect } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { Avatar } from "./avatar";

describe("Avatar", () => {
  it("draws the photo while it loads", () => {
    const { container } = render(<Avatar name="JBS Praxis" src="/media/tenant_t/avatars/u_1.png" />);
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("falls back to the initials when the photo fails", () => {
    const { container } = render(<Avatar name="JBS Praxis" src="/media/tenant_t/avatars/u_1.png" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("JP");
  });

  it("stands the initials on a disc in the company's colour, unless the caller gives a ground", () => {
    const { container, rerender } = render(<Avatar name="JBS Praxis" />);
    const disc = () => container.querySelector("span")!.className;
    expect(disc()).toContain("bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))]");
    // `bg-primary/10` compiles to nothing: --primary is a whole colour, not channels.
    expect(disc()).not.toMatch(/bg-primary\/\d/);
    rerender(<Avatar name="JBS Praxis" className="bg-accent" />);
    expect(disc()).toContain("bg-accent");
    expect(disc()).not.toContain("color-mix");
  });

  it("tries a NEW photo again after an earlier one failed", () => {
    const { container, rerender } = render(<Avatar name="JBS Praxis" src="/media/tenant_t/avatars/u_1.png" />);
    fireEvent.error(container.querySelector("img")!);
    rerender(<Avatar name="JBS Praxis" src="/media/tenant_t/avatars/u_2.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/media/tenant_t/avatars/u_2.png");
  });
});
