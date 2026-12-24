/**
 * E2E-68: a company with several Corporate Entities and no main one had New
 * Request refused with "Choose the Corporate Entity", on a form with no such
 * field. The form now asks for it when the server cannot tell, and any refusal
 * is brought to the reader instead of staying above the fold.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const SECOND = vi.hoisted(() => "5a0f7c5e-6f1f-4a59-8f38-1d5a1f0c2b22");
const state = vi.hoisted(() => ({
  posted: [] as Record<string, unknown>[],
  refuse: null as null | { code: string; message: string; fields?: Record<string, string[]> },
}));

vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
    if (path === "/quote-requests" && opts?.method === "POST") {
      state.posted.push(opts.body || {});
      if (state.refuse && !opts.body?.entity_id) {
        throw new actual.ApiError(state.refuse.code, state.refuse.message, 422, state.refuse.fields);
      }
      return { quote_request_id: "q1" };
    }
    if (path.startsWith("/entities")) {
      return [{ entity_id: SECOND, code: "TWO", legal_name: "Second Company Ltd", registration_status: "ACTIVE" }];
    }
    return [];
  };
  return { ...actual, tenant, api: tenant };
});

import { QuoteRequestForm } from "./quote-request-forms";

const scrolled: string[] = [];
beforeEach(() => {
  state.posted = [];
  state.refuse = null;
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.getAttribute("data-field") || (this.hasAttribute("data-refusal") ? "refusal" : ""));
  };
});

const open = (onSaved = vi.fn()) => {
  renderScreen(<QuoteRequestForm open editing={null} initial={{ lead_id: "0b0f6e0a-4f0e-4b8e-9a51-0a3f0a5b1c11" }} onClose={() => {}} onSaved={onSaved} />);
  return onSaved;
};

describe("New Request when the server cannot tell which of our companies it is for", () => {
  it("shows the field it asks for, in view and focused, and saves with the answer", async () => {
    state.refuse = { code: "ENTITY_REQUIRED", message: "Choose the Corporate Entity this company deals with.", fields: { entity_id: ["Choose the Corporate Entity"] } };
    const user = userEvent.setup();
    const saved = open();
    expect(screen.queryByText("Corporate Entity")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Capture Request" }));

    const picker = await screen.findByRole("combobox", { name: "Corporate Entity" });
    expect(await screen.findByText("Choose the Corporate Entity this company deals with.")).toBeInTheDocument();
    expect(scrolled).toContain("entity_id");
    await waitFor(() => expect(picker).toHaveFocus());

    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Second Company Ltd/ }));
    await user.click(screen.getByRole("button", { name: "Capture Request" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith("q1"));
    expect(state.posted.map((b) => b.entity_id)).toEqual([undefined, SECOND]);
  });

  it("any other refusal is brought into view too", async () => {
    state.refuse = { code: "SERVICE_TYPE_INVALID", message: "Choose one of the services on offer" };
    open();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Capture Request" }));
    expect(await screen.findByText("Choose one of the services on offer")).toBeInTheDocument();
    expect(scrolled).toContain("refusal");
    expect(screen.queryByText("Corporate Entity")).toBeNull();
  });
});
