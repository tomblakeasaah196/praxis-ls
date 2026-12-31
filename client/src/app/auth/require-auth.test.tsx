/**
 * After a sign-in the same record is open again (owner, 31/12/2026, PPL-28).
 *
 * The gate kept the path and dropped the rest of the address, where the open
 * record and its tab are: somebody signed out on a client came back to the first
 * client of the list.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { apiClientMock, authContextMock } from "@/test/screen-harness";

const auth = vi.hoisted(() => ({ status: "anon" }));
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("./auth-context", async () => {
  const mock = await authContextMock();
  return { ...mock, useAuth: () => ({ ...mock.useAuth(), status: auth.status }) };
});

import { RequireAuth } from "./require-auth";

function SignIn() {
  return <p>back to {(useLocation().state as { from?: string }).from}</p>;
}

it.each([
  "/master/clients?focus=c7&tab=Documents",
  "/operations/files?focus=d2#costs",
  "/sales/leads",
])("a sign-in asked for at %s goes back there, record, tab and all", (address) => {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/login" element={<SignIn />} />
        <Route path="*" element={<RequireAuth>the page</RequireAuth>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText(`back to ${address}`)).toBeInTheDocument();
});

describe("somebody signed in", () => {
  it("is let through", () => {
    auth.status = "authed";
    render(<MemoryRouter><RequireAuth>the page</RequireAuth></MemoryRouter>);
    expect(screen.getByText("the page")).toBeInTheDocument();
  });
});
