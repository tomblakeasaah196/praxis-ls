/** A file's chain: what each stage offers, and what is asked before it changes. */
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ApiError } from "@/lib/api-client";
import * as api from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { MilestoneChain } from "./milestone-chain";
import { MilestoneTemplates } from "./milestone-templates";
import { tokenStore } from "@/lib/token-store";

const stage = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  milestone_instance_id: id,
  stage_seq: Number(id.slice(2)),
  code: name.toUpperCase().replace(/ /g, "_"),
  label: name,
  label_en: name,
  status: "PENDING",
  is_client_visible: true,
  owner_tier: "INTERNAL",
  planned_due: "2027-01-10",
  forecast_due: "2027-01-10",
  ...more,
});

const CHAIN = [
  stage("m-1", "Booking", { status: "DONE", variance_hours: 19, attributed_to: "CARRIER" }),
  stage("m-2", "Pre-alert", { status: "IN_PROGRESS", required_evidence_doc_type: "BL", forecast_due: "2027-01-12" }),
  stage("m-3", "Delivery", { is_client_visible: false }),
];

function show(ui: ReactElement, routes: Record<string, unknown> = {}, actions = { "MOD-31": ["edit", "create", "approve"] }) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-31"], groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      } as never}
    >
      {ui}
    </ShellContext.Provider>,
    { routes: { "/milestones/dossier/d-1": CHAIN, ...routes } },
  );
}

const row = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;

afterEach(() => vi.restoreAllMocks());

describe("a stage's row", () => {
  it("says how late it ran, who for, and the document it waits for", async () => {
    show(<MilestoneChain dossierId="d-1" />);
    expect(within(await row("Booking")).getByText(/2 days late, charged to/)).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByText(/Document expected: Bill of Lading/)).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByText("Forecast 12 Jan 2027, 2 days later")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 stages complete")).toBeInTheDocument();
  });

  it("offers a stage the client does not see no public details", async () => {
    show(<MilestoneChain dossierId="d-1" />);
    expect(within(await row("Delivery")).queryByRole("button", { name: "Public Details" })).toBeNull();
    expect(within(await row("Pre-alert")).getByRole("button", { name: "Public Details" })).toBeInTheDocument();
  });

  it("shows a refusal on the stage that was pressed", async () => {
    vi.spyOn(api, "advanceMilestone").mockRejectedValue(new ApiError("BAD_TRANSITION", "Not now.", 422));
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    expect(await within(await row("Pre-alert")).findByText("Not now.")).toBeInTheDocument();
    expect(within(await row("Booking")).queryByText("Not now.")).toBeNull();
  });
});

describe("reopening a stage", () => {
  it("says what is lost and sends the reason", async () => {
    const reopen = vi.spyOn(api, "reopenMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Booking")).getByRole("button", { name: "Reopen" }));
    const box = await screen.findByRole("dialog", { name: "Reopen Booking?" });
    expect(within(box).getByText(/how late it ran are removed/)).toBeInTheDocument();
    const go = within(box).getByRole("button", { name: "Reopen" });
    const why = within(box).getByLabelText(/Why Is This Being Reopened/);
    await userEvent.type(why, "ok");
    expect(go).toBeDisabled();
    await userEvent.type(why, " wrong file");
    await userEvent.click(go);
    await waitFor(() => expect(reopen).toHaveBeenCalledWith("m-1", "ok wrong file"));
  });
});

describe("adding a stage", () => {
  const open = async () => {
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Add a stage after Pre-alert" }));
    return screen.findByRole("dialog", { name: "Add a Stage After Pre-alert" });
  };

  it("asks for a name, and makes the code from it", async () => {
    const add = vi.spyOn(api, "addDossierMilestone").mockResolvedValue({} as never);
    const box = await open();
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    expect(within(box).getByText("Name the stage.")).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();

    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Booking");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(add).toHaveBeenCalled());
    // One name serves both languages, and the chain already has a BOOKING.
    expect(add.mock.calls[0]).toEqual([
      "d-1",
      expect.objectContaining({ after_seq: 2, code: "BOOKING_2", label: "Booking", label_en: "Booking", min_duration_hours: 8 }),
    ]);
  });

  it("sends each language its own name", async () => {
    const add = vi.spyOn(api, "addDossierMilestone").mockResolvedValue({} as never);
    const box = await open();
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Customs query");
    await userEvent.type(within(box).getByLabelText(/^Name \(French\)/), "Réserve douanière");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(add).toHaveBeenCalled());
    expect(add.mock.calls[0][1]).toMatchObject({ code: "CUSTOMS_QUERY", label: "Réserve douanière", label_en: "Customs query" });
  });
});

describe("public details", () => {
  it("clears what was emptied and keeps the window's answer on a refusal", async () => {
    const save = vi.spyOn(api, "updateMilestonePublicDetails").mockRejectedValueOnce(new ApiError("X", "Try again.", 500)).mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Public Details" }));
    const box = await screen.findByRole("dialog", { name: "Public Tracking: Pre-alert" });
    fireEvent.change(within(box).getByLabelText(/^Location/), { target: { value: " Port of Douala " } });
    await userEvent.click(within(box).getByRole("button", { name: "Save Public Details" }));
    expect(await within(box).findByText("Try again.")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Save Public Details" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).toHaveBeenLastCalledWith("m-2", {
      public_location: "Port of Douala",
      public_stage_reference: null,
      public_progress_note: null,
    });
  });
});

describe("the templates", () => {
  const TEMPLATES = [
    { milestone_template_id: "t-2", service_type_id: "s-1", service_type_name: "Sea freight", service_type_name_en: "Sea freight", service_type_name_fr: "Fret maritime", version: 2, is_active: true, stage_count: 1, stages: [{ stage_id: "x", stage_seq: 1, code: "NEW", label_fr: "Nouvelle", label_en: "Newer" }] },
    { milestone_template_id: "t-1", service_type_id: "s-1", service_type_name: "Sea freight", service_type_name_en: "Sea freight", service_type_name_fr: "Fret maritime", version: 1, is_active: false, stage_count: 1, stages: [{ stage_id: "y", stage_seq: 1, code: "OLD", label_fr: "Ancienne", label_en: "Older" }] },
  ];
  beforeEach(() => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
  });

  it("asks before new files open with another version", async () => {
    const use = vi.spyOn(api, "activateMilestoneTemplate").mockResolvedValue({} as never);
    show(<MilestoneTemplates />, { "/milestones/templates": TEMPLATES });
    // The list draws a table and a stack of cards; the first is the table's.
    await userEvent.click((await screen.findAllByRole("button", { name: "Use This Version" }))[0]);
    const box = await screen.findByRole("dialog", { name: "Use Version 1 Again?" });
    expect(within(box).getByText(/Files already open keep theirs/)).toBeInTheDocument();
    expect(use).not.toHaveBeenCalled();
    await userEvent.click(within(box).getByRole("button", { name: "Use This Version" }));
    await waitFor(() => expect(use).toHaveBeenCalledWith("t-1"));
  });
});
