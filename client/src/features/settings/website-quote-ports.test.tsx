/** The one setting behind options A and B (PRT-05): off until somebody turns it on. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";

const sent = vi.hoisted(() => [] as { path: string; body?: unknown }[]);
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method === "PUT") sent.push({ path, body: opts.body });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const grants = vi.hoisted(() => ({ edit: true }));
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => (action === "edit" ? grants.edit : true) };
});

import { WebsiteQuotePortsCard } from "./website-quote-ports";

const NAME = "Ports Must Be Chosen From the List";
beforeEach(() => {
  grants.edit = true;
  sent.length = 0;
});

describe("ports on the quote form", () => {
  it("is off for a company that never chose, and turning it on saves that", async () => {
    const user = userEvent.setup();
    const { container } = renderScreen(<WebsiteQuotePortsCard />, { routes: { "/settings/website_messages": [] } });
    const toggle = await screen.findByRole("switch", { name: NAME });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(await axe(container)).toHaveNoViolations();
    await user.click(toggle);
    await waitFor(() => expect(sent).toEqual([{ path: "/settings/website_messages/quote_ports", body: { value: { must_pick: true } } }]));
    expect(toggle).toBeChecked();
  });

  it("shows what was saved", async () => {
    renderScreen(<WebsiteQuotePortsCard />, { routes: { "/settings/website_messages": [{ key: "quote_ports", value: { must_pick: true } }] } });
    await waitFor(() => expect(screen.getByRole("switch", { name: NAME })).toBeChecked());
  });

  it("shows its value, greyed, to somebody who may look and not change it", async () => {
    grants.edit = false;
    const user = userEvent.setup();
    renderScreen(<WebsiteQuotePortsCard />, { routes: { "/settings/website_messages": [{ key: "quote_ports", value: { must_pick: true } }] } });
    const toggle = await screen.findByRole("switch", { name: NAME });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(toggle).toBeDisabled();
    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(sent).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back, and says why, when the save is refused", async () => {
    const user = userEvent.setup();
    renderScreen(<WebsiteQuotePortsCard />, {
      routes: { "/settings/website_messages": [], "/settings/website_messages/quote_ports": apiError(403, "You cannot change this setting.") },
    });
    const toggle = await screen.findByRole("switch", { name: NAME });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    expect(await screen.findByText(/You cannot change this setting/)).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
  });
});
