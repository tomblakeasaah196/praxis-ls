/**
 * E2E-68: a company with several Corporate Entities and no main one had New
 * Request refused with "Choose the Corporate Entity", on a form with no such
 * field. The form now asks for it when the server cannot tell, and any refusal
 * is brought to the reader instead of staying above the fold.
 *
 * And an existing request may be moved to another of the companies until it is
 * priced (owner decision, 27/12/2026): a client of the portal may leave the
 * office to the team, or ask for the wrong one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const FIRST = vi.hoisted(() => "4b1f7c5e-6f1f-4a59-8f38-1d5a1f0c2b11");
const SECOND = vi.hoisted(() => "5a0f7c5e-6f1f-4a59-8f38-1d5a1f0c2b22");
const state = vi.hoisted(() => ({
  posted: [] as Record<string, unknown>[],
  patched: [] as Record<string, unknown>[],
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
    if (opts?.method === "PATCH") {
      state.patched.push(opts.body || {});
      if (state.refuse) throw new actual.ApiError(state.refuse.code, state.refuse.message, 422, state.refuse.fields);
      return { quote_request_id: "q1" };
    }
    if (path.startsWith("/entities")) {
      const companies = [
        { entity_id: FIRST, code: "ONE", legal_name: "First Company Ltd", registration_status: "ACTIVE" },
        { entity_id: SECOND, code: "TWO", legal_name: "Second Company Ltd", registration_status: "ACTIVE" },
      ];
      return companies.find((e) => path === `/entities/${e.entity_id}`) ?? companies;
    }
    return [];
  };
  return { ...actual, tenant, api: tenant };
});

import { QuoteRequestForm } from "./quote-request-forms";

const scrolled: string[] = [];
beforeEach(() => {
  state.posted = [];
  state.patched = [];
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

describe("an existing request, for a tenant with several companies", () => {
  const editing = { quote_request_id: "q1", stage: "NEW", entity_id: FIRST, entity_name: "First Company Ltd", several_companies: true, company_held_by: null };
  const edit = (over: Record<string, unknown> = {}) => {
    const onSaved = vi.fn();
    renderScreen(<QuoteRequestForm open editing={{ ...editing, ...over }} onClose={() => {}} onSaved={onSaved} />);
    return onSaved;
  };
  const save = () => userEvent.setup().click(screen.getByRole("button", { name: /^Save/ }));
  const pickSecond = async () => {
    const user = userEvent.setup();
    const picker = await screen.findByRole("combobox", { name: "Corporate Entity" });
    await waitFor(() => expect(picker).toHaveTextContent("First Company Ltd"));
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Second Company Ltd/ }));
  };

  it("can be moved to another one", async () => {
    const saved = edit();
    await pickSecond();
    await save();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(state.patched[0].entity_id).toBe(SECOND);
  });

  it("says nothing of the company when it was left alone", async () => {
    const saved = edit();
    await screen.findByRole("combobox", { name: "Corporate Entity" });
    await save();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(state.patched[0]).not.toHaveProperty("entity_id");
  });

  it("reads the company, and cannot change it, once it is priced", async () => {
    edit({ company_held_by: "COSTING" });
    expect(await screen.findByRole("textbox", { name: "Corporate Entity" })).toHaveValue("First Company Ltd");
    expect(screen.queryByRole("combobox", { name: "Corporate Entity" })).toBeNull();
  });

  it("shows the server's reason at the field when it was priced meanwhile", async () => {
    state.refuse = { code: "COMPANY_SETTLED", message: "This request has a costing, so its company can no longer change.", fields: { entity_id: ["cannot be changed now"] } };
    const saved = edit();
    await pickSecond();
    await save();
    expect(await screen.findByText("This request has a costing, so its company can no longer change.")).toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });

  it("does not ask a tenant with one company", async () => {
    edit({ several_companies: false });
    await screen.findByRole("button", { name: /^Save/ });
    expect(screen.queryByText("Corporate Entity")).toBeNull();
  });
});
