/** Who is asked about lateness, set from the employee's own page (TIM-41). */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { LatenessExemption } from "./lateness-exemption";

/** What the screen sent: the harness answers a path, it does not record it. */
const sent: { path: string; method: string; body?: unknown }[] = [];
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenant: (path: string, o: { method?: string; body?: unknown } = {}) => {
      if (o.method) sent.push({ path, method: o.method, body: o.body });
      return m.tenant(path);
    },
  };
});
const sentTo = (path: string) => sent.find((c) => c.path === path)?.body;

const PATH = "/hr/discipline/exemptions/e1";

describe("LatenessExemption", () => {
  it("says the person at the top is never asked, and offers nothing to change", async () => {
    renderScreen(<LatenessExemption employeeId="e1" />, { routes: { [PATH]: { exempt: true, source: "TOP" } } });
    expect(await screen.findByText("At the top of the company: never asked about lateness.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("takes a person out only with a reason", async () => {
    renderScreen(<LatenessExemption employeeId="e1" />, { routes: { [PATH]: { exempt: false, source: null } } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Stop Lateness Queries" }));
    const form = await screen.findByRole("dialog");
    const send = within(form).getByRole("button", { name: "Stop Lateness Queries" });
    expect(send).toBeDisabled();
    await user.type(within(form).getByRole("textbox"), "Works from the port at any hour");
    await user.click(send);
    await vi.waitFor(() => expect(sentTo(PATH)).toEqual({ exempt: true, note: "Works from the port at any hour" }));
  });
});
