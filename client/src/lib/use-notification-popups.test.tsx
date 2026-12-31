/**
 * B-11 (meeting 03/12/2026): every new notification pops up, live or caught up
 * by the badge poll, once each, and never a backlog on sign-in.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/toast";

const tenant = vi.fn();
vi.mock("./api-client", async () => {
  const actual = await vi.importActual<typeof import("./api-client")>("./api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});
vi.mock("./notif-sound", () => ({ playOnce: vi.fn(), tierFor: (n: { interrupt?: boolean }) => (n.interrupt ? "alert" : "silent") }));

import { useNotificationPopups, NOTIFICATION_ARRIVED_EVENT, type PopUpNotification } from "./use-notification-popups";
import { playOnce } from "./notif-sound";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { markConversationOpen } from "./open-conversation";
import * as windowShown from "./window-shown";

let popUp: ((n: PopUpNotification) => void) | null = null;
const opened: string[] = [];
function Probe({ unread }: { unread: number | null }) {
  popUp = useNotificationPopups(unread, (url) => opened.push(url));
  return null;
}
const view = (unread: number | null) =>
  render(
    <ToastProvider>
      <Probe unread={unread} />
    </ToastProvider>,
  );

beforeEach(() => {
  tenant.mockReset();
  opened.length = 0;
  vi.mocked(playOnce).mockClear();
});

describe("notification pop-ups", () => {
  it("pops up a quiet (non-interrupt) notification too, with Open", async () => {
    view(0);
    act(() => {
      popUp?.({ notification_id: "n1", title: "Leave request", body: "Ama asked for 3 days", link_url: "/hr/leave", interrupt: false });
    });
    expect(screen.getByText("Leave request: Ama asked for 3 days")).toBeTruthy();
    act(() => {
      screen.getByRole("button", { name: "Open" }).click();
    });
    expect(opened).toEqual(["/hr/leave"]);
  });

  it("nothing pops up while this person shows a window in a call: it waits in the bell", () => {
    const shown = vi.spyOn(windowShown, "aWindowIsShown").mockReturnValue(true);
    view(0);
    act(() => popUp?.({ notification_id: "n20", title: "Carine Mbarga", body: "Between us", link_url: "/comms", interrupt: true }));
    expect(screen.queryByText(/Between us/)).toBeNull();
    // They still hear that something came.
    expect(playOnce).toHaveBeenCalledTimes(1);
    shown.mockReturnValue(false);
    act(() => popUp?.({ notification_id: "n21", title: "Carine Mbarga", body: "For all", link_url: "/comms", interrupt: true }));
    expect(screen.getByText("Carine Mbarga: For all")).toBeTruthy();
    shown.mockRestore();
  });

  it("says a line of two on one, a dot between them", () => {
    view(0);
    act(() => {
      popUp?.({ notification_id: "n9", title: "Awa gave you a task", body: "Clear the container\nDue 05/12/2026 at 17:00", link_url: "/hr/leave", interrupt: false });
    });
    expect(screen.getByText("Awa gave you a task: Clear the container · Due 05/12/2026 at 17:00")).toBeTruthy();
  });

  it("does not pop a chat message up over the conversation it belongs to (WhatsApp, 8 Dec 2026)", () => {
    const close = markConversationOpen("g1");
    try {
      view(0);
      act(() => {
        popUp?.({ notification_id: "c1", title: "Brice Mbarga", body: "On my way", link_url: "/comms?channel=g1", interrupt: true });
        popUp?.({ notification_id: "c2", title: "Nadège", body: "Another chat", link_url: "/comms?channel=g2", interrupt: true });
      });
      expect(screen.queryByText("Brice Mbarga: On my way")).toBeNull();
      expect(screen.getByText("Nadège: Another chat")).toBeTruthy();
      expect(vi.mocked(playOnce)).toHaveBeenCalledTimes(1);
    } finally {
      close();
    }
  });

  it("shows each notification once, however many paths deliver it", () => {
    view(0);
    act(() => {
      popUp?.({ notification_id: "n1", title: "Approval needed" });
      popUp?.({ notification_id: "n1", title: "Approval needed" });
    });
    expect(screen.getAllByText("Approval needed")).toHaveLength(1);
  });

  it("announces the arrival, so the alerts offer can appear at that moment", () => {
    const seen = vi.fn();
    window.addEventListener(NOTIFICATION_ARRIVED_EVENT, seen);
    view(0);
    act(() => {
      popUp?.({ notification_id: "n9", title: "Payment received" });
    });
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener(NOTIFICATION_ARRIVED_EVENT, seen);
  });

  it("never pops the backlog up on load: the count is unknown, then known (found live 04/12)", async () => {
    tenant.mockResolvedValue([{ notification_id: "old1", title: "An old unread one" }]);
    const { rerender } = view(null);
    rerender(
      <ToastProvider>
        <Probe unread={76} />
      </ToastProvider>,
    );
    await act(async () => {});
    expect(tenant).not.toHaveBeenCalled();
    expect(screen.queryByText("An old unread one")).toBeNull();
  });

  it("catches up what the live channel missed when the unread count rises", async () => {
    tenant.mockResolvedValue([
      { notification_id: "n3", title: "Newest" },
      { notification_id: "n2", title: "Older" },
    ]);
    const { rerender } = view(4);
    // The first count is the baseline: no backlog on sign-in.
    expect(tenant).not.toHaveBeenCalled();
    rerender(
      <ToastProvider>
        <Probe unread={6} />
      </ToastProvider>,
    );
    await waitFor(() => expect(screen.getByText("Newest")).toBeTruthy());
    expect(tenant).toHaveBeenCalledWith("/notifications?unread=true&limit=2");
    expect(screen.getByText("Older")).toBeTruthy();
  });

  it("does not pop up anything about a screen the reader lost (owner, 08/12/2026)", () => {
    const shell = (modules: string[]) => ({
      access: { modules, groups: [], byGroup: {}, isCeo: false, version: modules.join("|") },
      ready: true,
      resolved: true,
      prefs: EMPTY_SHELL_PREFS,
      setPrefs: () => {},
      grantNotice: null,
      dismissGrantNotice: () => {},
    });
    render(
      <ShellContext.Provider value={shell(["MOD-00A", "MOD-72"])}>
        <ToastProvider>
          <Probe unread={0} />
        </ToastProvider>
      </ShellContext.Provider>,
    );
    act(() => {
      popUp?.({ notification_id: "c1", title: "New message", body: "Team chat", link_url: "/comms?channel=1" });
      popUp?.({ notification_id: "m1", title: "New mail", link_url: "/comms/mail?thread=1" });
    });
    expect(screen.queryByText("New message: Team chat")).toBeNull();
    expect(screen.getByText("New mail")).toBeTruthy();
  });
});
