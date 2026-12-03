/**
 * B-11 (meeting 03/12/2026): offer alerts on this device at a sensible moment
 * (a notification arriving), in one line; say so when the device blocks them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/toast";

vi.mock("@/lib/push-sync", () => ({
  pushSupported: () => true,
  enablePushOnThisDevice: vi.fn(async () => ({ ok: true })),
}));

import { PushEnrolmentBanner } from "./push-enrolment-banner";
import { NOTIFICATION_ARRIVED_EVENT } from "@/lib/use-notification-popups";

function setPermission(p: NotificationPermission) {
  vi.stubGlobal("Notification", { permission: p });
}
function setSubscription(sub: unknown) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => sub } }) },
  });
}
const view = () =>
  render(
    <ToastProvider>
      <PushEnrolmentBanner />
    </ToastProvider>,
  );
const arrive = () => act(() => void window.dispatchEvent(new CustomEvent(NOTIFICATION_ARRIVED_EVENT)));

beforeEach(() => {
  localStorage.clear();
  setSubscription(null);
});
afterEach(() => vi.unstubAllGlobals());

describe("PushEnrolmentBanner", () => {
  it("says nothing on page load: it waits for a notification to arrive", async () => {
    setPermission("default");
    view();
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();
    arrive();
    await waitFor(() => expect(screen.getByRole("region", { name: "Turn On Alerts" })).toBeTruthy());
    expect(screen.getByText("Get alerts like this on this device, even when the app is closed.")).toBeTruthy();
  });

  it("says plainly when this device blocks alerts", async () => {
    setPermission("denied");
    view();
    arrive();
    await waitFor(() => expect(screen.getByRole("region", { name: "Alerts Blocked" })).toBeTruthy());
    expect(screen.getByText(/blocks alerts from this app/)).toBeTruthy();
    expect(screen.getByText(/Do Not Disturb or Focus/)).toBeTruthy();
  });

  it("'Not Now' waits two weeks instead of hiding it for ever", async () => {
    setPermission("default");
    view();
    arrive();
    await waitFor(() => screen.getByRole("button", { name: "Not Now" }));
    act(() => screen.getByRole("button", { name: "Not Now" }).click());
    const until = Number(localStorage.getItem("praxis.push-enrol-snoozed-until"));
    expect(until - Date.now()).toBeGreaterThan(13 * 24 * 3600_000);
    expect(until - Date.now()).toBeLessThanOrEqual(14 * 24 * 3600_000);
  });

  it("forgets the old 'dismissed for ever' answer", async () => {
    localStorage.setItem("praxis.push-enrol-dismissed", "1");
    setPermission("default");
    view();
    arrive();
    await waitFor(() => expect(screen.getByRole("region", { name: "Turn On Alerts" })).toBeTruthy());
  });

  it("stays quiet on a device that already gets alerts", async () => {
    setPermission("default");
    setSubscription({ endpoint: "https://push.example/1" });
    view();
    arrive();
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();
  });
});
