import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import fs from "node:fs";
import path from "node:path";
import { StaffLock } from "./staff-lock";

vi.mock("@/features/auth/lock-screen", () => ({ LockLayer: () => <div data-testid="lock" /> }));

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <StaffLock />
    </MemoryRouter>,
  ).queryByTestId("lock");

describe("the lock screen covers the staff app and nothing else (SIG-04)", () => {
  it.each(["/sign/some-token", "/v/A4B7K92MXQ1P", "/verify", "/s/some-token", "/privacy", "/terms"])("never covers %s", (path) => {
    expect(at(path)).toBeNull();
  });

  it.each(["/", "/login", "/workspace", "/vault/documents", "/signatures", "/settings/verify"])("still covers %s", (path) => {
    expect(at(path)).not.toBeNull();
  });

  it("is told of every page the app shows without a login", () => {
    const app = fs.readFileSync(path.resolve(__dirname, "./app.tsx"), "utf8");
    const outside = app.slice(app.indexOf('<Route path="/reset-password"'), app.indexOf("<RequireAuth"));
    const open = [...outside.matchAll(/<Route path="(\/[^"]+)"/g)].map((m) => m[1]).filter((p) => p !== "/reset-password" && p !== "/login");
    expect(open.length).toBeGreaterThan(4);
    for (const p of open) expect({ p, covered: at(p.replace(/:\w+/g, "x")) !== null }).toEqual({ p, covered: false });
  });
});
