/**
 * D3 of the Control audit (owner, 15/12/2026): only a CEO gives the CEO role.
 * The server refuses it (assertMayChangeRoles); the chip is not offered to
 * anyone else, so that refusal is never what a Super Admin meets.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import * as React from "react";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { RoleChips } from "./role-chips";
import type { Role } from "./shared";

const ROLES = [
  { role_id: "r-ceo", code: "CEO", name: "CEO / Executive" },
  { role_id: "r-fin", code: "FINANCE", name: "Finance / Treasury" },
  { role_id: "r-sales", code: "SALES", name: "Sales / CRM" },
] as unknown as Role[];

function As({ isCeo, children }: { isCeo: boolean; children: React.ReactNode }) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-67"], groups: [], byGroup: {}, isCeo, version: String(isCeo) },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {children}
    </ShellContext.Provider>
  );
}

describe("RoleChips", () => {
  it("offers a Super Admin every role but CEO", () => {
    render(
      <As isCeo={false}>
        <RoleChips roles={ROLES} value={["r-sales"]} onChange={() => {}} aria-label="Roles" />
      </As>,
    );
    expect(screen.queryByRole("button", { name: "CEO / Executive" })).toBeNull();
    expect(screen.getByRole("button", { name: "Finance / Treasury" })).toBeEnabled();
  });

  it("keeps a held CEO role in view, locked, for a non-CEO", () => {
    render(
      <As isCeo={false}>
        <RoleChips roles={ROLES} value={["r-ceo"]} onChange={() => {}} aria-label="Roles" />
      </As>,
    );
    expect(screen.getByRole("button", { name: "CEO / Executive" })).toBeDisabled();
  });

  it("offers the CEO role to a CEO", () => {
    render(
      <As isCeo>
        <RoleChips roles={ROLES} value={[]} onChange={() => {}} aria-label="Roles" />
      </As>,
    );
    expect(screen.getByRole("button", { name: "CEO / Executive" })).toBeEnabled();
  });
});
