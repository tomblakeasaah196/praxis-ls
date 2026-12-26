/**
 * E2E-06 (end-to-end test of 17/12/2026): Configure > Roles in Test mode
 * changed the LIVE roles without a word. Roles have no sandbox copy, so the
 * screen now says so before anything is changed, as the Users screen does
 * for logins; in live mode it says nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

let mockEnv = "live";
vi.mock("@/lib/token-store", () => ({
  tokenStore: { getEnv: () => mockEnv },
}));

import { LiveRolesNotice } from "./roles";
import { LiveUsersNotice } from "./shared";

describe("LiveRolesNotice (E2E-06)", () => {
  beforeEach(() => {
    mockEnv = "live";
  });

  it("warns in Test mode that a role change is a LIVE change", () => {
    mockEnv = "sandbox";
    render(<LiveRolesNotice />);
    expect(screen.getByText("Roles Are Always Live")).toBeTruthy();
    expect(screen.getByText(/changes what people can do in the LIVE company/)).toBeTruthy();
  });

  it("says the same of users and a person's access", () => {
    mockEnv = "sandbox";
    render(<LiveUsersNotice />);
    expect(screen.getByText("Users Are Always Live")).toBeTruthy();
    expect(screen.getByText(/users and their access are always live/)).toBeTruthy();
  });

  it("says nothing in live mode", () => {
    const { container } = render(<LiveRolesNotice />);
    expect(container.textContent).toBe("");
  });
});
