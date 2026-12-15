/**
 * Audit AP-05: the Alt Logo is the dark theme's logo, in the shell and on the
 * sign-in page. It was saved and then used by nothing in the app.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";

const brand = { logoUrl: "/media/logo.png", logoAltUrl: "/media/logo-dark.png" as string | null };
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({ branding: brand }),
}));

import { logoFor, useBrandLogo } from "./brand-logo";

function Probe() {
  return <span data-testid="logo">{useBrandLogo()}</span>;
}

describe("brand logo for the theme on screen", () => {
  beforeEach(() => {
    document.documentElement.className = "";
    brand.logoAltUrl = "/media/logo-dark.png";
  });

  it("picks the alt logo in dark only, and the logo when there is no alt", () => {
    expect(logoFor(brand, true)).toBe("/media/logo-dark.png");
    expect(logoFor(brand, false)).toBe("/media/logo.png");
    expect(logoFor({ logoUrl: "/a.png", logoAltUrl: null }, true)).toBe("/a.png");
    expect(logoFor({ logoUrl: null, logoAltUrl: null }, true)).toBeNull();
  });

  it("follows a theme change without a reload", async () => {
    render(<Probe />);
    expect(screen.getByTestId("logo")).toHaveTextContent("/media/logo.png");
    await act(async () => {
      document.documentElement.classList.add("dark");
      await Promise.resolve();
    });
    expect(screen.getByTestId("logo")).toHaveTextContent("/media/logo-dark.png");
  });
});
