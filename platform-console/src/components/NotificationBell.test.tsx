import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { errorsApi, type Notification } from "@/lib/errors-api";
import { NotificationBell } from "./NotificationBell";

/**
 * A bell line opens what it is about. A fault opens the fault; a new support
 * ticket (support-alerts.service.js, 8 Dec 2026) opens that ticket on the
 * board; and a path that is not a console page is never followed.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, session: { ...real.session, token: null } };
});

const line = (over: Partial<Notification>): Notification =>
  ({
    id: "n1",
    to_user_id: "u1",
    from_user_id: null,
    from_name: null,
    type: "system",
    title: "New support ticket from Smart Logistics",
    body: "I need the captions off by default.",
    metadata: {},
    read_at: null,
    created_at: new Date().toISOString(),
    ...over,
  }) as Notification;

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

async function openLine(n: Notification) {
  vi.spyOn(errorsApi, "notifications").mockResolvedValue([n]);
  render(
    <MemoryRouter initialEntries={["/overview"]}>
      <NotificationBell />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("button", { name: /notifications/i }));
  await userEvent.click(await screen.findByText(n.title));
  return screen.getByTestId("where").textContent;
}

beforeEach(() => {
  vi.spyOn(errorsApi, "unreadCount").mockResolvedValue({ unread: 1 });
  vi.spyOn(errorsApi, "markNotificationRead").mockResolvedValue({ id: "n1", read_at: "now" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the bell", () => {
  it("opens a new ticket on the Support board", async () => {
    expect(await openLine(line({ metadata: { path: "/#/support?id=abc-123", ticket_id: "abc-123" } }))).toBe(
      "/support?id=abc-123",
    );
  });

  it("still opens a fault by its id", async () => {
    expect(await openLine(line({ title: "Fault", metadata: { error_id: "e1", path: "/#/support" } }))).toBe(
      "/error-center?id=e1",
    );
  });

  it("follows no path that is not a console page", async () => {
    expect(await openLine(line({ metadata: { path: "https://evil.example/#/support" } }))).toBe("/overview");
  });
});
