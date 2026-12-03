import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/Toast";
import { ApiError, api } from "@/lib/api";
import type { QuickPinStatus } from "@/lib/quick-pin";
import { MySecurity } from "./MySecurity";

/**
 * My Security: set, change and turn off the Quick PIN (platform 0132).
 * Only the network is replaced: every call goes through the real lib/quick-pin
 * helpers to a mocked `api`, so the paths, methods and bodies asserted here are
 * the ones the API receives.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn() };
});
const mockApi = vi.mocked(api);

const OFF: QuickPinStatus = { enabled: false, created_at: null, updated_at: null, last_used_at: null };
const ON: QuickPinStatus = { enabled: true, created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-01T12:00:00Z", last_used_at: "2026-12-02T09:30:00Z" };

function renderPage() {
  return render(
    <ToastProvider>
      <MySecurity />
    </ToastProvider>,
  );
}

/** Answer the status read, then whatever the test scripts next. */
function serve(status: QuickPinStatus, then?: (path: string, opts?: { method?: string; body?: unknown }) => unknown) {
  mockApi.mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/me/pin" && (!opts || !opts.method || opts.method === "GET")) return status;
    if (then) return then(path, opts);
    throw new Error(`unexpected call ${opts?.method ?? "GET"} ${path}`);
  });
}

// A block, not an arrow returning the mock: a function returned from
// beforeEach is run as a cleanup hook.
beforeEach(() => {
  mockApi.mockReset();
});
afterEach(cleanup);

describe("My Security, with no Quick PIN", () => {
  it("says it is off and offers to set one up", async () => {
    serve(OFF);
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "My Security" })).toBeTruthy();
    expect(await screen.findByText("Off")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set Up Quick PIN" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Turn Off" })).toBeNull();
    // The consequence is on the page, not behind the info button.
    expect(screen.getByText("Five wrong PINs in a row switch it off on every device.")).toBeTruthy();
  });

  it("refuses a guessable PIN as it is typed", async () => {
    serve(OFF);
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText("PIN"), "1234");
    expect(screen.getByText(/straight run like 1234/)).toBeTruthy();
    await user.type(screen.getByLabelText("Confirm PIN"), "1234");
    await user.type(screen.getByLabelText("Current Password"), "pw");
    expect(screen.getByRole("button", { name: "Set Up Quick PIN" })).toHaveProperty("disabled", true);
  });

  it("keeps only digits, and says when the two PINs differ", async () => {
    serve(OFF);
    const user = userEvent.setup();
    renderPage();
    const pin = await screen.findByLabelText("PIN");
    await user.type(pin, "4a8-26");
    expect((pin as HTMLInputElement).value).toBe("4826");
    await user.type(screen.getByLabelText("Confirm PIN"), "4827");
    expect(screen.getByText("The two PINs don't match.")).toBeTruthy();
  });

  it("sets the PIN with the current password, then shows it on", async () => {
    serve(OFF, (path, opts) => {
      expect([opts?.method, path]).toEqual(["PUT", "/me/pin"]);
      return ON;
    });
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText("PIN"), "4826");
    await user.type(screen.getByLabelText("Confirm PIN"), "4826");
    const button = screen.getByRole("button", { name: "Set Up Quick PIN" });
    expect(button).toHaveProperty("disabled", true); // no password yet
    await user.type(screen.getByLabelText("Current Password"), "Correct-Horse-9");
    await user.click(button);

    expect(mockApi).toHaveBeenCalledWith("/me/pin", { method: "PUT", body: { pin: "4826", current_password: "Correct-Horse-9" } });
    expect(await screen.findByText("On")).toBeTruthy();
    expect(await screen.findByText("Quick PIN is set up. It signs you in on any device.")).toBeTruthy();
    // The boxes are emptied: nothing secret stays on screen.
    expect((screen.getByLabelText("New PIN") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Current Password") as HTMLInputElement).value).toBe("");
  });

  it("shows the server's answer when the password is wrong, and stays off", async () => {
    serve(OFF, () => {
      const e = new ApiError("That's not your current password.");
      e.status = 403;
      e.code = "INVALID_CURRENT_PASSWORD";
      throw e;
    });
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText("PIN"), "4826");
    await user.type(screen.getByLabelText("Confirm PIN"), "4826");
    await user.type(screen.getByLabelText("Current Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Set Up Quick PIN" }));
    expect(await screen.findByText("That's not your current password.")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
  });

  it("offers to try again when the status cannot be read", async () => {
    mockApi.mockRejectedValueOnce(new ApiError("The main server is not answering."));
    renderPage();
    expect(await screen.findByText("The main server is not answering.")).toBeTruthy();
    serve(OFF);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByText("Off")).toBeTruthy();
  });
});

describe("My Security, with a Quick PIN", () => {
  it("shows when it was set and last used, and offers a change", async () => {
    serve(ON);
    renderPage();
    expect(await screen.findByText("On")).toBeTruthy();
    expect(screen.getByText("1 Dec 2026")).toBeTruthy();
    expect(screen.getByText(/2 Dec 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change Quick PIN" })).toBeTruthy();
    expect(screen.getByLabelText("New PIN")).toBeTruthy();
  });

  it("turns it off only after a confirmation that says what it does", async () => {
    serve(ON, (path, opts) => {
      expect([opts?.method, path]).toEqual(["DELETE", "/me/pin"]);
      return OFF;
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Turn Off" }));
    const dialog = screen.getByRole("dialog", { name: "Turn off your Quick PIN?" });
    expect(within(dialog).getByText(/stops signing you in on every device/)).toBeTruthy();
    expect(mockApi).toHaveBeenCalledTimes(1); // nothing removed yet

    await user.click(within(dialog).getByRole("button", { name: "Turn Off Quick PIN" }));
    await waitFor(() => expect(mockApi).toHaveBeenCalledWith("/me/pin", { method: "DELETE" }));
    expect(await screen.findByText("Off")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancelling the confirmation keeps the PIN", async () => {
    serve(ON);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Turn Off" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockApi).toHaveBeenCalledTimes(1);
    expect(screen.getByText("On")).toBeTruthy();
  });
});
