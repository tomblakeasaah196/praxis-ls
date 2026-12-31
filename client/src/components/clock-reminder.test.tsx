/**
 * The clock reminder window and the notification tap (TIM-01, TIM-02).
 *
 * What is pinned: the window draws only for the person the server says is due
 * AND whose device agrees (a punch made here wins over a stale reminder), it
 * has no way out but its buttons, it steps aside for the clock's own dialogs,
 * Still Working offers exactly 30 minutes and an hour, and the tap on a push
 * acts once and removes its parameter.
 */
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ToastProvider } from "@/components/ui/toast";
import { liftTopLayer } from "@/components/ui/on-top";
import { TopLayer } from "@/components/ui/top-layer";
import { ClockDeepLink, ClockReminderWindow, type ReminderClock, windowFor } from "@/components/clock-reminder";

function clock(patch: Partial<ReminderClock> = {}): ReminderClock {
  return {
    phase: "in",
    busy: false,
    clockInOpen: false,
    confirming: false,
    reminder: { kind: "CLOCK_IN", due_at: "2026-12-10T07:00:00Z", snooze_minutes: [], snoozed_until: null },
    clockIn: vi.fn(async () => undefined),
    askClockOut: vi.fn(),
    snooze: vi.fn(async () => undefined),
    ...patch,
  };
}

const out = (patch: Partial<ReminderClock> = {}) =>
  clock({
    phase: "on",
    reminder: { kind: "CLOCK_OUT", due_at: "2026-12-10T16:00:00Z", snooze_minutes: [30, 60], snoozed_until: null },
    ...patch,
  });

const show = (c: ReminderClock) =>
  render(
    <ToastProvider>
      <MemoryRouter>
        <ClockReminderWindow clock={c} />
      </MemoryRouter>
    </ToastProvider>,
  );

describe("the clock-in window", () => {
  it("asks for one thing, and the button starts the clock's own clock-in", () => {
    const c = clock();
    show(c);
    const dialog = screen.getByRole("dialog", { name: /clock in/i });
    expect(dialog).toBeTruthy();
    expect(screen.queryByRole("button", { name: /still working/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clock In" }));
    expect(c.clockIn).toHaveBeenCalledTimes(1);
  });

  it("has no close button and ignores Escape and a click on the backdrop", () => {
    show(clock());
    expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
    fireEvent.keyDown(document.activeElement || document.body, { key: "Escape" });
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("draws nothing when nothing is due, or when this device has already punched", () => {
    const { rerender } = show(clock({ reminder: null }));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <ClockReminderWindow clock={clock({ phase: "on" })} />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("while this page is shared in a call it opens outside the page, for its owner alone", () => {
    act(() => liftTopLayer(true));
    render(<ToastProvider><MemoryRouter><TopLayer rank={0}><ClockReminderWindow clock={out()} /></TopLayer></MemoryRouter></ToastProvider>);
    expect(document.querySelector('[data-top-layer="0"]')!.contains(screen.getByRole("dialog"))).toBe(true);
    act(() => liftTopLayer(false));
  });

  it("steps aside while the clock's own dialog is open", () => {
    show(clock({ clockInOpen: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the clock-out window", () => {
  it("offers Clock Out and Still Working for 30 minutes or an hour, nothing else", () => {
    const c = out();
    show(c);
    expect(screen.getByRole("dialog", { name: /clock out/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clock Out" }));
    expect(c.askClockOut).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Still Working")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "30 minutes" }));
    expect(c.snooze).toHaveBeenCalledWith(30);
    expect(screen.getByRole("button", { name: "1 hour" })).toBeTruthy();
  });

  it("steps aside while the clock-out confirmation is open", () => {
    show(out({ confirming: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("picks the window from the server's reminder and this device's phase together", () => {
    expect(windowFor(clock())).toBe("CLOCK_IN");
    expect(windowFor(out())).toBe("CLOCK_OUT");
    expect(windowFor(clock({ phase: "done" }))).toBeNull();
    expect(windowFor(out({ phase: "done" }))).toBeNull();
  });
});

function Where() {
  const { search } = useLocation();
  return <p data-testid="where">{search || "none"}</p>;
}

function tap(search: string, c: ReminderClock) {
  return render(
    <MemoryRouter initialEntries={[`/${search}`]}>
      <ClockDeepLink clock={c} />
      <Where />
    </MemoryRouter>,
  );
}

describe("the tap on the push", () => {
  it("starts the clock-in once and removes the parameter", async () => {
    const c = clock();
    tap("?clock=in", c);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("none"));
    expect(c.clockIn).toHaveBeenCalledTimes(1);
  });

  it("opens the clock-out confirmation for the out tap", async () => {
    const c = out();
    tap("?clock=out", c);
    await waitFor(() => expect(c.askClockOut).toHaveBeenCalledTimes(1));
  });

  it("waits until the clock knows who the person is", () => {
    const c = clock({ phase: "loading" });
    tap("?clock=in", c);
    expect(c.clockIn).not.toHaveBeenCalled();
    expect(screen.getByTestId("where").textContent).toBe("?clock=in");
  });

  it("does nothing, and still cleans the address, when the tap no longer fits", async () => {
    const c = out();
    tap("?clock=in", c);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("none"));
    expect(c.clockIn).not.toHaveBeenCalled();
  });
});
