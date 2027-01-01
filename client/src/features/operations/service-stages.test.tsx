/** A service's stages: each change is saved at once, and the total stays 100 %. */
import { beforeEach, describe, expect, it, vi, afterEach, type MockInstance } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "i18next";
import { choose, optionsOf, untilOffered } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ApiError } from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import * as api from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { daysOf } from "./milestone-words";
import { ServiceStages, StagesByService } from "./service-stages";

const stage = (code: string, en: string, weight: number, more: Partial<api.MilestoneStage> = {}): api.MilestoneStage => ({
  stage_id: `id-${code}`, code, label_en: en, label_fr: `${en} (fr)`, weight, owner_tier: "INTERNAL", is_client_visible: true,
  is_anchor: false, is_target_lock: false, is_optional: false, chain_segment: "MAIN", ...more,
});
const SEA = { service_type_id: "s-sea", key: "SEA", name_fr: "Import maritime", name_en: "Sea import", default_duration_days: 25, duration_basis: "WORKING_DAYS", is_active: true, has_active_template: true } as api.ServiceType;
const NEW = { ...SEA, service_type_id: "s-new", key: "NEW", name_en: "Escort", name_fr: "Escorte", has_active_template: false } as api.ServiceType;
const STAGES = [
  stage("OPEN", "File opened", 20),
  stage("ARRIVED", "Vessel arrived", 40, { is_anchor: true, owner_tier: "CARRIER" }),
  stage("DELIVERY", "Delivery", 40, { is_target_lock: true, required_evidence_doc_type: "POD" }),
];
const LISTS = [{ milestone_template_id: "t-1", service_type_id: "s-sea", service_type_name_en: "Sea import", service_type_name_fr: "Import maritime", stages: STAGES }];

let save: MockInstance<typeof api.saveServiceStages>;
beforeEach(() => {
  vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
  save = vi.spyOn(api, "saveServiceStages").mockResolvedValue({ milestone_template_id: "t-1", stages: [], open_files_renamed: 0 });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
});

function show(ui = <ServiceStages service={SEA} />, { lists = LISTS, shipped = STAGES, actions = ["create", "edit"] }: { lists?: unknown[]; shipped?: api.MilestoneStage[]; actions?: string[] } = {}) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-31"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-31": actions } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      } as never}
    >
      {ui}
    </ShellContext.Provider>,
    {
      routes: {
        "/milestones/templates": lists,
        "/milestones/system-default/s-sea": shipped,
        "/milestones/system-default/s-new": [],
        "/service-types": [SEA, NEW],
        "/financial-dictionary/refs": [
          { ref_id: "r-1", code: "POD", name_en: "Proof of Delivery", name_fr: "Preuve de livraison", is_active: true },
          { ref_id: "r-2", code: "MAWB", name_en: "Air Waybill", name_fr: "LTA", is_active: true },
          { ref_id: "r-3", code: "OLD_PAPER", name_en: "Exit Note", name_fr: "Bon de sortie", is_active: false },
        ],
      },
    },
  );
}
const row = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;
const pick = async (name: string, item: string) => {
  await userEvent.click(within(await row(name)).getByRole("button", { name: `More for ${name}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const sent = () => save.mock.calls.at(-1)![1];
const shares = () => sent().stages.map((s) => [s.code, s.weight]);

describe("reading a service's stages", () => {
  it("one line a stage: its share, about how many days, who owns it and what it asks", async () => {
    show();
    const delivery = await row("Delivery");
    expect(delivery).toHaveTextContent("40 %");
    expect(delivery).toHaveTextContent("≈ 10 days");
    expect(delivery).toHaveTextContent("The date promised to the client");
    await waitFor(() => expect(delivery).toHaveTextContent("Document expected: Proof of Delivery"));
    expect(screen.getByText("25 working days, shared by 3 stages")).toBeInTheDocument();
    expect(await row("Vessel arrived")).toHaveTextContent("The days to the delivery are counted from here");
  });

  it("a document has the name the company gave it, also one it has switched off", async () => {
    const lists = [{ ...LISTS[0], stages: [
      stage("DEPARTED", "Flight departed", 50, { is_target_lock: true, required_evidence_doc_type: "MAWB" }),
      stage("OUT", "Goods out", 50, { required_evidence_doc_type: "OLD_PAPER" }),
    ] }];
    const view = show(undefined, { lists });
    await waitFor(async () => expect(await row("Flight departed")).toHaveTextContent("Document expected: Air Waybill"));
    expect(await row("Goods out")).toHaveTextContent("Document expected: Exit Note");
    await userEvent.click(within(await row("Goods out")).getByRole("button", { name: "Edit Goods out" }));
    const box = await screen.findByRole("dialog", { name: "Edit Goods out" });
    await userEvent.click(within(box).getByText("More Rules"));
    expect(optionsOf(within(box).getByLabelText(/^Required Document/))).toEqual(["None", "Exit Note", "Proof of Delivery", "Air Waybill"]);
    view.unmount();
    await i18n.changeLanguage("fr");
    show(undefined, { lists });
    await waitFor(async () => expect(await row("Flight departed (fr)")).toHaveTextContent("Document attendu : LTA"));
  });

  it("the mark says what it does: it starts a later part, and only counts days in the first", async () => {
    show(undefined, { lists: [{ ...LISTS[0], stages: [
      stage("COUNT", "Stock count", 0, { chain_segment: "STEADY" }),
      stage("GATE_IN", "Goods received", 100, { chain_segment: "INBOUND", is_anchor: true, is_target_lock: true }),
      stage("RELEASE", "Release order received", 50, { chain_segment: "OUTBOUND", is_anchor: true }),
      stage("GATE_OUT", "Goods out", 50, { chain_segment: "OUTBOUND", is_target_lock: true }),
    ] }] });
    const starts = "This part of the work starts here";
    expect(await row("Release order received")).toHaveTextContent(starts);
    const received = await row("Goods received");
    expect(received).not.toHaveTextContent(starts);
    expect(received).toHaveTextContent("The days to the delivery are counted from here");

    const rulesOf = async (name: string) => {
      await userEvent.click(within(await row(name)).getByRole("button", { name: `Edit ${name}` }));
      const box = await screen.findByRole("dialog", { name: `Edit ${name}` });
      await userEvent.click(within(box).getByText("More Rules"));
      return within(box);
    };
    const later = await rulesOf("Release order received");
    expect(later.getByRole("checkbox", { name: "This part of the work starts with this stage" })).toBeChecked();
    await userEvent.click(later.getByRole("button", { name: "Cancel" }));
    const first = await rulesOf("Goods received");
    expect(first.getByRole("checkbox", { name: "Count the days to the delivery from this stage" })).toBeChecked();
  });

  it("a stage that must be done before the goods leave says so, and is chosen in More Rules", async () => {
    show(undefined, { lists: [{ ...LISTS[0], stages: [STAGES[0], { ...STAGES[1], is_before_goods_leave: true }, STAGES[2]] }] });
    const rule = "Must be done before the goods leave";
    expect(await row("Vessel arrived")).toHaveTextContent(rule);
    expect(await row("File opened")).not.toHaveTextContent(rule);
    await userEvent.click(within(await row("File opened")).getByRole("button", { name: "Edit File opened" }));
    const box = within(await screen.findByRole("dialog", { name: "Edit File opened" }));
    await userEvent.click(box.getByText("More Rules"));
    expect(box.getByRole("checkbox", { name: rule })).not.toBeChecked();
    await userEvent.click(box.getByRole("checkbox", { name: rule }));
    await userEvent.click(box.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().stages.map((s) => [s.code, Boolean(s.is_before_goods_leave)])).toEqual([["OPEN", true], ["ARRIVED", true], ["DELIVERY", false]]);
  });

  it("says the days honestly: none without a usual duration, none for work that repeats", () => {
    expect(daysOf(SEA, STAGES, STAGES[0])).toBe(5);
    expect(daysOf({ ...SEA, default_duration_days: null } as api.ServiceType, STAGES, STAGES[0])).toBeNull();
    const steady = stage("COUNT", "Stock count", 0, { chain_segment: "STEADY" });
    expect(daysOf(SEA, [...STAGES, steady], steady)).toBeNull();
    // An agreement's months are how long it runs, not how long its stages take.
    const agreement = { ...SEA, default_duration_days: 12, duration_basis: "MONTHS" } as api.ServiceType;
    const set = stage("SET", "Mandate set up", 50, { chain_segment: "MANDATE", default_offset_days: 20 });
    expect(daysOf(agreement, [set, steady], set)).toBe(10);
    expect(daysOf(agreement, STAGES, STAGES[0])).toBeNull();
  });

  it("reads in the reader's language", async () => {
    await i18n.changeLanguage("fr");
    show();
    expect(await screen.findByText("Delivery (fr)")).toBeInTheDocument();
  });

  it("offers no change without the right, nor in Test", async () => {
    const view = show(undefined, { actions: [] });
    await row("Delivery");
    expect(screen.queryByRole("button", { name: /^(Edit|More)/ })).toBeNull();
    view.unmount();
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    show();
    await row("Delivery");
    expect(screen.queryByRole("button", { name: /^(Edit|More for)/ })).toBeNull();
  });
});

describe("changing them", () => {
  it("a new stage comes with a share, and the others make room for it", async () => {
    show();
    await pick("File opened", "Add a Stage After");
    const box = await screen.findByRole("dialog", { name: "Add a Stage After File opened" });
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Phytosanitary check");
    const share = within(box).getByLabelText(/^Share of the Time/);
    await userEvent.clear(share);
    await userEvent.type(share, "10");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(shares()).toEqual([["OPEN", 18], ["PHYTOSANITARY_CHECK", 10], ["ARRIVED", 36], ["DELIVERY", 36]]);
    expect(sent().seen).toBe("id-OPEN");
    // Nothing the server works out is sent back to it.
    expect(sent().stages[0]).not.toHaveProperty("stage_id");
    expect(await screen.findByText("Saved. New files start with it.")).toBeInTheDocument();
  });

  it("a new share is kept, and the total stays 100 %", async () => {
    show();
    await userEvent.click(within(await row("Vessel arrived")).getByRole("button", { name: "Edit Vessel arrived" }));
    const box = await screen.findByRole("dialog", { name: "Edit Vessel arrived" });
    const share = within(box).getByLabelText(/^Share of the Time/);
    await userEvent.clear(share);
    await userEvent.type(share, "70");
    await userEvent.click(within(box).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(shares()).toEqual([["OPEN", 10], ["ARRIVED", 70], ["DELIVERY", 20]]);
    expect(sent().stages[1]).toMatchObject({ owner_tier: "CARRIER", is_anchor: true });
  });

  it("the promised date moves to another stage, and is never left without one", async () => {
    show();
    await userEvent.click(within(await row("Delivery")).getByRole("button", { name: "Edit Delivery" }));
    let box = await screen.findByRole("dialog", { name: "Edit Delivery" });
    await userEvent.click(within(box).getByText("More Rules"));
    expect(within(box).getByRole("checkbox", { name: "Carries the date promised to the client" })).toBeDisabled();
    await userEvent.click(within(box).getByRole("button", { name: "Cancel" }));

    await userEvent.click(within(await row("Vessel arrived")).getByRole("button", { name: "Edit Vessel arrived" }));
    box = await screen.findByRole("dialog", { name: "Edit Vessel arrived" });
    await userEvent.click(within(box).getByText("More Rules"));
    await userEvent.click(within(box).getByRole("checkbox", { name: "Carries the date promised to the client" }));
    const paper = within(box).getByLabelText(/^Required Document/);
    await untilOffered(paper, "Proof of Delivery");
    choose(paper, "Proof of Delivery");
    await userEvent.click(within(box).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().stages.map((s) => !!s.is_target_lock)).toEqual([false, true, false]);
    expect(sent().stages[1].required_evidence_doc_type).toBe("POD");
  });

  it("moves a stage, and takes one off after asking", async () => {
    show();
    await pick("Vessel arrived", "Move Up");
    await waitFor(() => expect(shares()).toEqual([["ARRIVED", 40], ["OPEN", 20], ["DELIVERY", 40]]));
    await pick("Vessel arrived", "Take Off This Service");
    const box = await screen.findByRole("dialog", { name: "Take Vessel arrived Off This Service?" });
    expect(within(box).getByText(/Files already open keep it/)).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Take It Off" }));
    await waitFor(() => expect(shares()).toEqual([["OPEN", 33], ["DELIVERY", 67]]));
  });

  it("the stage that carries the promise cannot be taken off, and the ends do not move out", async () => {
    show();
    await userEvent.click(within(await row("Delivery")).getByRole("button", { name: "More for Delivery" }));
    const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
    expect(items).toEqual(["Move Up", "Add a Stage Before", "Add a Stage After"]);
  });

  it("a stage added after the last one of a part belongs to that part", async () => {
    const parts = [stage("IN", "Goods in", 60, { chain_segment: "INBOUND", is_target_lock: true }), stage("PUT", "Put away", 40, { chain_segment: "INBOUND" }), stage("OUT", "Goods out", 100, { chain_segment: "OUTBOUND", is_target_lock: true })];
    show(undefined, { lists: [{ ...LISTS[0], stages: parts }] });
    expect(await screen.findByText("Inbound")).toBeInTheDocument();
    await pick("Put away", "Add a Stage After");
    const box = await screen.findByRole("dialog", { name: "Add a Stage After Put away" });
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Label");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().stages.map((s) => [s.code, s.chain_segment, s.weight])).toEqual([["IN", "INBOUND", 40], ["PUT", "INBOUND", 27], ["LABEL", "INBOUND", 33], ["OUT", "OUTBOUND", 100]]);
  });

  it("a refusal is read where the change was made", async () => {
    save.mockRejectedValue(new ApiError("STAGES_CHANGED", "Somebody else changed these stages a moment ago.", 409));
    show();
    await pick("Vessel arrived", "Move Up");
    expect(await screen.findByText(/Somebody else changed these stages/)).toBeInTheDocument();
  });

  it("says when a corrected name reached files already open", async () => {
    save.mockResolvedValue({ milestone_template_id: "t-1", stages: [], open_files_renamed: 3 });
    show();
    await pick("Vessel arrived", "Move Up");
    expect(await screen.findByText("Saved, and the name is corrected on 3 open files.")).toBeInTheDocument();
  });

  it("goes back to the stages it came with, only when they differ", async () => {
    const view = show();
    await row("Delivery");
    await userEvent.click(screen.getByRole("button", { name: "All the Stages" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Milestone Owners"]);
    view.unmount();
    show(undefined, { shipped: [stage("OPEN", "File opened", 60), stage("DELIVERY", "Delivery", 40, { is_target_lock: true })] });
    await row("Delivery");
    await userEvent.click(screen.getByRole("button", { name: "All the Stages" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Go Back to the Original Stages" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Use the Original Stages" }));
    await waitFor(() => expect(shares()).toEqual([["OPEN", 60], ["DELIVERY", 40]]));
  });
});

describe("a service that has none yet", () => {
  it("starts from its first stage, which carries the promise and all the time", async () => {
    show(<ServiceStages service={NEW} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a Stage" }));
    const box = await screen.findByRole("dialog", { name: "Add a Stage" });
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Escort done");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).toMatchObject({ seen: null, stages: [{ code: "ESCORT_DONE", weight: 100, is_target_lock: true }] });
  });

  it("or copies another service", async () => {
    show(<ServiceStages service={NEW} />);
    const other = await screen.findByLabelText("Copy the Stages of Another Service");
    choose(other, "Sea import");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toBe("s-new");
    expect(shares()).toEqual([["OPEN", 20], ["ARRIVED", 40], ["DELIVERY", 40]]);
  });
});

describe("every service, on the Milestones screen", () => {
  it("is chosen from one list, which says who has no stages", async () => {
    show(<StagesByService />);
    await row("Delivery");
    const list = screen.getByLabelText("Service Type");
    expect(optionsOf(list)).toEqual(["Sea import", "Escort (no stages yet)"]);
    choose(list, "Escort (no stages yet)");
    expect(await screen.findByText("No stages yet")).toBeInTheDocument();
  });
});
