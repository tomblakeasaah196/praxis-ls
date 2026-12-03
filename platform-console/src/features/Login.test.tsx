import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { ApiError, api, platform, saveSession } from "@/lib/api";
import { Login } from "./Login";

/**
 * Signing in to the console with the email and the Quick PIN (platform 0132),
 * beside the password. Only the network and the session store are replaced.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), saveSession: vi.fn(), platform: { ...real.platform, login: vi.fn() } };
});
vi.mock("@/lib/watch-api", () => ({ renewPass: vi.fn(async () => {}), storedPass: () => null, watchAvailable: () => false }));

const mockApi = vi.mocked(api);
const mockSave = vi.mocked(saveSession);
const mockPasswordLogin = vi.mocked(platform.login);

const USER = { platform_user_id: "u1", email: "owner@example.test", full_name: "Owner", role: "PLATFORM_ROOT_ADMIN", capabilities: [] };
const SIGNED_IN = { access_token: "a", refresh_token: "r", token_type: "Bearer", expires_in: "15m", user: USER };
const NO_MATCH = "That email and PIN don't match. After five wrong PINs the PIN is switched off: sign in with your password, then set a new one.";

function renderLogin() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/overview" element={<p>Home Page</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  mockApi.mockReset();
  mockSave.mockReset();
  mockPasswordLogin.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

describe("signing in with the Quick PIN", () => {
  it("sends the email and the PIN, keeps the session and opens Home", async () => {
    mockApi.mockResolvedValue(SIGNED_IN);
    const user = userEvent.setup();
    renderLogin();
    await user.click(screen.getByRole("button", { name: "Quick PIN" }));
    await user.type(screen.getByLabelText("Email"), " owner@example.test ");
    await user.type(screen.getByLabelText("Quick PIN"), "4826");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(mockApi).toHaveBeenCalledWith("/auth/pin/login", { method: "POST", body: { email: "owner@example.test", pin: "4826" } });
    expect(mockPasswordLogin).not.toHaveBeenCalled();
    expect(mockSave).toHaveBeenCalledWith("a", "r", USER);
    expect(await screen.findByText("Home Page")).toBeTruthy();
    // The next visit opens on the PIN.
    expect(localStorage.getItem("praxis_pc_signin_method")).toBe("pin");
  });

  it("cannot be sent until the PIN has four digits", async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.click(screen.getByRole("button", { name: "Quick PIN" }));
    await user.type(screen.getByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Quick PIN"), "48x2");
    expect((screen.getByLabelText("Quick PIN") as HTMLInputElement).value).toBe("482");
    expect(screen.getByRole("button", { name: "Sign In" })).toHaveProperty("disabled", true);
  });

  it("shows the server's answer to a wrong PIN and empties the box", async () => {
    const e = new ApiError(NO_MATCH);
    e.status = 401;
    e.code = "INVALID_CREDENTIALS";
    mockApi.mockRejectedValue(e);
    const user = userEvent.setup();
    renderLogin();
    await user.click(screen.getByRole("button", { name: "Quick PIN" }));
    await user.type(screen.getByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Quick PIN"), "5093");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByText(NO_MATCH)).toBeTruthy();
    expect((screen.getByLabelText("Quick PIN") as HTMLInputElement).value).toBe("");
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("opens on the PIN when this browser used it last", () => {
    localStorage.setItem("praxis_pc_signin_method", "pin");
    renderLogin();
    expect(screen.getByLabelText("Quick PIN")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByText("No Quick PIN yet? Sign in with your password, then set one in My Security.")).toBeTruthy();
  });
});

describe("signing in with the password", () => {
  it("is still the first way in, and is unchanged", async () => {
    mockPasswordLogin.mockResolvedValue(SIGNED_IN);
    const user = userEvent.setup();
    renderLogin();
    expect(screen.getByRole("button", { name: "Password" }).getAttribute("aria-pressed")).toBe("true");
    await user.type(screen.getByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Password"), "Correct-Horse-9");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(mockPasswordLogin).toHaveBeenCalledWith("owner@example.test", "Correct-Horse-9");
    expect(mockApi).not.toHaveBeenCalled();
    expect(await screen.findByText("Home Page")).toBeTruthy();
    expect(localStorage.getItem("praxis_pc_signin_method")).toBe("password");
  });
});
