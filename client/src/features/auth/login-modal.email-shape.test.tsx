/**
 * Fault 12e339a0 (10/12/2026): "VALIDATION_ERROR: email" on sign-in, three
 * times. The sign-in forms are `noValidate`, so text that is not an email
 * address went to the server, and the person read "Invalid input". The shape is
 * now checked before anything is sent, and the reason is said under the field.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const loginMock = vi.fn<(email: string, password: string) => Promise<{ pending2fa: boolean }>>(async () => ({
  pending2fa: false,
}));

vi.mock("@/app/auth/auth-context", () => ({
  useAuth: () => ({ login: loginMock, verify2fa: vi.fn(), pinLogin: vi.fn(), passkeyLogin: vi.fn() }),
}));
vi.mock("@/lib/device-memory", () => ({
  recallDevice: vi.fn(async () => null),
  keepDeviceStorage: vi.fn(async () => {}),
}));
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({
    branding: { name: "Acme Freight", primary: "#1188ff", primaryForeground: "#fff", logoUrl: null },
    setBranding: vi.fn(),
    ready: true,
  }),
}));

import { LoginModal } from "./login-modal";

function renderModal() {
  return render(
    <MemoryRouter>
      <LoginModal onClose={() => {}} />
    </MemoryRouter>,
  );
}

describe("Sign in: an email field holding something that is not an email address", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    loginMock.mockClear();
  });

  it("says what to type, under the field, and sends nothing", async () => {
    const user = userEvent.setup();
    renderModal();
    const email = screen.getByLabelText("Email");
    await user.type(email, "PRE");
    await user.type(screen.getByLabelText("Password"), "secret");
    await user.keyboard("{Enter}");

    expect(loginMock).not.toHaveBeenCalled();
    expect(await screen.findByText("Enter your full email address, like you@company.com.")).toBeInTheDocument();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter your full email address, like you@company.com.");
  });

  it("clears the message as soon as the address is corrected, and then signs in", async () => {
    const user = userEvent.setup();
    renderModal();
    const email = screen.getByLabelText("Email");
    await user.type(email, "PRE");
    await user.type(screen.getByLabelText("Password"), "secret");
    await user.keyboard("{Enter}");
    await screen.findByText("Enter your full email address, like you@company.com.");

    await user.clear(email);
    await user.type(email, "kofi@acme.cm");
    expect(screen.queryByText("Enter your full email address, like you@company.com.")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Password"));
    await user.keyboard("{Enter}");
    expect(loginMock).toHaveBeenCalledWith("kofi@acme.cm", "secret");
  });
});
