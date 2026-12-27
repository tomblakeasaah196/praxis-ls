/** A file's chain: what each stage offers, and what is asked before it changes. */
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ApiError } from "@/lib/api-client";
import * as library from "@/lib/document-library-api";
import * as vault from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { MilestoneChain } from "./milestone-chain";

const stage = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  milestone_instance_id: id,
  dossier_id: "d-1",
  stage_seq: Number(id.slice(2)),
  code: name.toUpperCase().replace(/ /g, "_"),
  label: name,
  label_en: name,
  status: "PENDING",
  is_client_visible: true,
  owner_tier: "INTERNAL",
  weight: 20,
  planned_due: "2027-01-10",
  forecast_due: "2027-01-10",
  ...more,
});

const BL = { code: "BL", ref_id: "r-bl", name_en: "Bill of Lading", name_fr: "Connaissement" };
const CHAIN = [
  stage("m-1", "Booking", { status: "DONE", variance_hours: 19, attributed_to: "CARRIER" }),
  stage("m-2", "Pre-alert", { status: "IN_PROGRESS", required_document: BL, document: { doc_id: "v-1", type_code: "BL", type_name_en: "Bill of Lading", type_name_fr: "Connaissement", name: "bl-4411.pdf", created_at: "2027-01-05" }, forecast_due: "2027-01-12" }),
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
    { routes: { "/milestones/dossier/d-1": CHAIN, "/milestones/dossier/d-1/taken-off": [], ...routes } },
  );
}

const row = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;
/** What a stage's menu offers, the menu left open. */
const menu = async (name: string) => {
  await userEvent.click(within(await row(name)).getByRole("button", { name: `More for ${name}` }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};
const pick = async (name: string, item: string) => {
  await menu(name);
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
};

afterEach(() => vi.restoreAllMocks());

describe("a stage's row", () => {
  it("says how late it ran, who for, and the document it waits for", async () => {
    show(<MilestoneChain dossierId="d-1" />);
    expect(within(await row("Booking")).getByText(/2 days late, charged to/)).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByRole("button", { name: "Document: bl-4411.pdf" })).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByRole("img", { name: "In Progress" })).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByText("Estimated 12 Jan 2027")).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByText("20 %")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 stages complete")).toBeInTheDocument();
  });

  it("claims nothing about a stage nobody can date yet", async () => {
    show(<MilestoneChain dossierId="d-1" />, {
      "/milestones/dossier/d-1": [
        stage("m-1", "Put-away", { health: "OK" }),
        stage("m-2", "Cycle count", { health: "OK", cadence: "MONTHLY", planned_due: null, forecast_due: null }),
        stage("m-3", "Pick", { health: "OK", planned_due: null, forecast_due: null }),
        stage("m-4", "Dispatch", { health: "BLOCKED", status: "BLOCKED", planned_due: null, forecast_due: null }),
      ],
    });
    expect(within(await row("Put-away")).getByText("Estimated 10 Jan 2027")).toBeInTheDocument();
    expect(within(await row("Cycle count")).getByText("Monthly")).toBeInTheDocument();
    expect(within(await row("Pick")).getByText("No date yet")).toBeInTheDocument();
    for (const name of ["Cycle count", "Pick"]) expect(within(await row(name)).queryByText(/^Estimated/)).toBeNull();
    // Being blocked is a fact about the work, with a date or without.
    expect(within(await row("Dispatch")).getByText("Blocked")).toBeInTheDocument();
  });

  it("keeps the rest behind its menu, and offers only what the stage allows", async () => {
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": [...CHAIN, stage("m-4", "Handover", { is_target_lock: true, is_promised: true })] });
    // Done: it can be reopened, not changed or taken off.
    expect(await menu("Booking")).toEqual(["Move Down", "Add a Stage Before", "Add a Stage After", "Public Details", "Reopen"]);
    await userEvent.keyboard("{Escape}");
    expect(await menu("Pre-alert")).toEqual(["Edit Name and Share", "Move Up", "Move Down", "Add a Stage Before", "Add a Stage After", "Public Details", "Take Off This File"]);
    await userEvent.keyboard("{Escape}");
    // The client does not see this one, so there is nothing public to word.
    expect(await menu("Delivery")).not.toContain("Public Details");
    await userEvent.keyboard("{Escape}");
    // The one that carries the promise stays on the file.
    expect(await menu("Handover")).not.toContain("Take Off This File");
    expect(within(await row("Handover")).getByText("Promised 10 Jan 2027")).toBeInTheDocument();
  });

  it("shows a refusal on the stage that was pressed", async () => {
    vi.spyOn(api, "advanceMilestone").mockRejectedValue(new ApiError("BAD_TRANSITION", "Not now.", 422));
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Delivery")).getByRole("button", { name: "Start" }));
    expect(await within(await row("Delivery")).findByText("Not now.")).toBeInTheDocument();
    expect(within(await row("Booking")).queryByText("Not now.")).toBeNull();
  });
});

describe("what is late", () => {
  const chain = (first: Record<string, unknown>) => ({
    "/milestones/dossier/d-1": [stage("m-1", "Booking", { status: "IN_PROGRESS", planned_due: "2020-01-01", ...first }), stage("m-2", "Pre-alert", { health: "AT_RISK" })],
  });

  it("is said once, above the list, and the stages waiting behind it carry no mark", async () => {
    show(<MilestoneChain dossierId="d-1" />, chain({ health: "DELAYED" }));
    expect(await screen.findByText(/Late: Booking, by [\d,]+ days/)).toBeInTheDocument();
    expect(within(await row("Pre-alert")).getByText("Estimated 10 Jan 2027")).toBeInTheDocument();
    expect(screen.queryByText("At Risk")).toBeNull();
  });

  it("is not said when nothing is, nor on a file that is closed", async () => {
    show(<MilestoneChain dossierId="d-1" />, chain({ health: "DUE" }));
    await row("Booking");
    expect(screen.queryByText(/^Late|Late:/)).toBeNull();
    cleanup();
    show(<MilestoneChain dossierId="d-1" closed />, chain({ health: "DELAYED" }));
    await row("Booking");
    expect(screen.queryByText(/^Late|Late:/)).toBeNull();
  });
});

describe("a promised date that has passed", () => {
  it("says what was promised and what is expected, and still names the stage that holds it up", async () => {
    show(<MilestoneChain dossierId="d-1" />, {
      "/milestones/dossier/d-1": [
        stage("m-1", "Booking", { status: "IN_PROGRESS", health: "DELAYED" }),
        stage("m-2", "Pre-alert", { health: "AT_RISK" }),
        stage("m-3", "Delivery", { health: "BREACH_FORECAST", is_target_lock: true, planned_due: "2027-01-10", forecast_due: "2027-01-14" }),
      ],
    });
    expect(await screen.findByText("The promised date has passed")).toBeInTheDocument();
    expect(screen.getByText(/^Delivery was promised for 10 Jan 2027 and is now expected on 14 Jan 2027\./)).toBeInTheDocument();
    expect(screen.getByText(/Late: Booking/)).toBeInTheDocument();
    expect(within(await row("Delivery")).getByText(/^Late/)).toBeInTheDocument();
  });
});

describe("starting the next one", () => {
  const complete = async (chain: unknown[] = CHAIN) => {
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": chain });
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    return advance;
  };

  it("is ticked already, and names the one it starts", async () => {
    const advance = await complete();
    const box = await screen.findByRole("dialog", { name: "Complete Pre-alert?" });
    expect(within(box).getByRole("checkbox", { name: "Start the next one: Delivery" })).toBeChecked();
    expect(advance).not.toHaveBeenCalled();
    await userEvent.click(within(box).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_vault_id: "v-1", show_to_client: true, start_next_id: "m-3" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("may be refused, and then nothing starts", async () => {
    const advance = await complete();
    const box = await screen.findByRole("dialog", { name: "Complete Pre-alert?" });
    await userEvent.click(within(box).getByRole("checkbox", { name: /^Start the next one/ }));
    await userEvent.click(within(box).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_vault_id: "v-1", show_to_client: true }));
  });

  it("keeps the window and says why when it cannot be completed", async () => {
    const advance = await complete();
    advance.mockRejectedValue(new ApiError("BAD_TRANSITION", "Not now.", 422));
    const box = await screen.findByRole("dialog", { name: "Complete Pre-alert?" });
    await userEvent.click(within(box).getByRole("button", { name: "Complete" }));
    expect(await within(box).findByText("Not now.")).toBeInTheDocument();
  });

  // It waits for no document, so there is none to show to the client either.
  const FREE = { ...CHAIN[1], required_document: null, document: null };
  it.each([
    ["the next one was started already", [CHAIN[0], FREE, stage("m-3", "Delivery", { status: "IN_PROGRESS" })]],
    ["only closing the file can complete what is left", [CHAIN[0], FREE, stage("m-3", "File closed", { auto_advance_on_event: "dossier.completed" })]],
    ["the next part waits for an event of its own", [CHAIN[0], FREE, stage("m-3", "Release order", { chain_segment: "OUTBOUND", is_anchor: true })]],
    ["it is the last one", [CHAIN[0], FREE]],
  ])("is not asked when %s: one press completes it", async (_why, chain) => {
    const advance = await complete(chain);
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("passes over those already done", async () => {
    await complete([CHAIN[0], CHAIN[1], stage("m-3", "Survey", { status: "DONE" }), stage("m-4", "Delivery")]);
    expect(await screen.findByRole("checkbox", { name: "Start the next one: Delivery" })).toBeChecked();
  });
});

describe("the document a milestone asks for", () => {
  const NO_BL = [CHAIN[0], { ...CHAIN[1], document: null }, CHAIN[2]];
  const RIGHTS = { "MOD-31": ["edit"], "MOD-64": ["create"] };
  const DOCS = [{ doc_id: "v-9", type_code: "REPORT", type_name_en: "Report", type_name_fr: "Rapport", name: "survey.pdf", created_at: "2027-01-04" }];
  const open = async (chain: unknown[], docs: unknown[] = DOCS, rights: Record<string, string[]> = RIGHTS) => {
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": chain, "/milestones/dossier/d-1/documents": docs }, rights as never);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    return screen.findByRole("dialog", { name: "Complete Pre-alert?" });
  };

  it("is asked for only when it is not on the file", async () => {
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    const box = await screen.findByRole("dialog", { name: "Complete Pre-alert?" });
    expect(within(box).queryByText(/Bill of Lading/)).toBeNull();
    expect(within(box).queryByRole("radio")).toBeNull();
  });

  it("may be another document of the file", async () => {
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    const box = await open(NO_BL);
    expect(within(await row("Pre-alert")).getByText(/Document expected: Bill of Lading/)).toBeInTheDocument();
    await userEvent.click(await within(box).findByRole("radio", { name: "Already on the File" }));
    expect(within(box).getByRole("button", { name: "Complete" })).toBeDisabled();
    choose(within(box).getByLabelText(/Document on the File/), "v-9");
    await userEvent.click(within(box).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_vault_id: "v-9", show_to_client: true, start_next_id: "m-3" }));
  });

  it("or a reason, and a real one", async () => {
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    const box = await open(NO_BL, []);
    await userEvent.click(within(box).getByRole("radio", { name: "It Is Missing" }));
    await userEvent.click(within(box).getByRole("checkbox", { name: "Start the next one: Delivery" }));
    const go = within(box).getByRole("button", { name: "Complete Without It" });
    await userEvent.type(within(box).getByRole("textbox", { name: /Why Is It Missing/ }), "later");
    expect(go).toBeDisabled();
    await userEvent.type(within(box).getByRole("textbox", { name: /Why Is It Missing/ }), ", the carrier is late");
    await userEvent.click(go);
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_missing_reason: "later, the carrier is late" }));
  });

  it("asks a role that adds no document for the reason at once", async () => {
    const box = await open(NO_BL, [], { "MOD-31": ["edit"] });
    expect(within(box).queryByRole("radio")).toBeNull();
    expect(within(box).getByRole("textbox", { name: /Why Is It Missing/ })).toBeInTheDocument();
  });
});

describe("a document chosen in a milestone's window", () => {
  const NO_BL = [CHAIN[0], { ...CHAIN[1], document: null }, CHAIN[2]];
  const scan = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });
  const open = async (chain: unknown[], button: string, rights: string[] = ["create"]) => {
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": chain, "/milestones/dossier/d-1/documents": [] }, { "MOD-31": ["edit"], "MOD-64": rights } as never);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: button }));
    return screen.findByRole("dialog");
  };
  const choosing = (box: HTMLElement, file: File) => userEvent.upload(box.querySelector('input[type="file"]') as HTMLInputElement, file);

  it("is sent at once, and the milestone completes with it in one press", async () => {
    let arrive: (sent: { doc_id: string }) => void = () => {};
    const send = vi.spyOn(vault, "uploadVaultFile").mockImplementation((_file, _data, ctx) => {
      ctx?.onProgress?.(40);
      return new Promise((resolve) => { arrive = resolve as never; });
    });
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    const box = await open(NO_BL, "Complete");
    const complete = within(box).getByRole("button", { name: "Complete" });
    await choosing(box, scan("bl.pdf"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(await within(box).findByText(/40\s*%/)).toBeInTheDocument();
    expect(complete).toBeDisabled();
    arrive({ doc_id: "v-7" });
    await waitFor(() => expect(complete).toBeEnabled());
    await userEvent.click(complete);
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_vault_id: "v-7", show_to_client: true, start_next_id: "m-3" }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("goes on a milestone completed without it with no other press, a second try included", async () => {
    const send = vi.spyOn(vault, "uploadVaultFile").mockRejectedValueOnce(new ApiError("OFFLINE", "No connection.", 0)).mockResolvedValue({ doc_id: "v-8" } as never);
    const add = vi.spyOn(api, "setMilestoneDocument").mockResolvedValue({} as never);
    const box = await open([{ ...NO_BL[1], status: "DONE" }], "Add the Document");
    await userEvent.click(within(box).getByRole("checkbox", { name: "Show to the client" }));
    await choosing(box, scan("late.pdf"));
    await userEvent.click(await within(box).findByRole("button", { name: /Retry|Try again/i }));
    await waitFor(() => expect(add).toHaveBeenCalledWith("m-2", "v-8", false));
    expect(send).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    [["create", "delete"], "comes off the file"],
    [["create"], "stays there, and the window says so, for a role that removes none"],
  ])("replaced by another one, %s: it %s", async (rights) => {
    vi.spyOn(vault, "uploadVaultFile").mockResolvedValueOnce({ doc_id: "v-1" } as never).mockResolvedValue({ doc_id: "v-2" } as never);
    const removed = vi.spyOn(library, "removeDocuments").mockResolvedValue({ removed: [{ id: "v-1", kind: "library" }], refused: [] });
    const box = await open(NO_BL, "Complete", rights);
    await choosing(box, scan("wrong.pdf"));
    await waitFor(() => expect(within(box).getByRole("button", { name: "Complete" })).toBeEnabled());
    await choosing(box, scan("right.pdf"));
    if (rights.includes("delete")) await waitFor(() => expect(removed).toHaveBeenCalledWith(["v-1"]));
    else {
      expect(await within(box).findByText(/The first document stays/)).toBeInTheDocument();
      expect(removed).not.toHaveBeenCalled();
    }
  });
});

describe("the end of the chain", () => {
  const LAST = stage("m-4", "File closed", { status: "PENDING", auto_advance_on_event: "dossier.completed" });

  it("completes itself with the file, so it offers no button", async () => {
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": [...CHAIN, LAST] });
    const last = within(await row("File closed"));
    expect(last.getByText(/Completed by itself when the file is completed/)).toBeInTheDocument();
    expect(last.queryByRole("button", { name: "Start" })).toBeNull();
  });

  it("on a closed file, says what was not done and takes only a late document", async () => {
    const add = vi.spyOn(api, "setMilestoneDocument").mockResolvedValue({} as never);
    const gone = stage("m-5", "Survey", { status: "DONE", required_document: BL, document: null, evidence_missing_reason: "Sent by courier." });
    show(
      <MilestoneChain dossierId="d-1" closed />,
      {
        "/milestones/dossier/d-1": [...CHAIN, gone],
        "/milestones/dossier/d-1/documents": [{ doc_id: "v-9", type_code: "BL", type_name_en: "Bill of Lading", type_name_fr: null, name: "late.pdf", created_at: "2027-02-01" }],
      },
      { "MOD-31": ["edit"] } as never,
    );
    expect(within(await row("Delivery")).getByText("Not Done")).toBeInTheDocument();
    for (const name of ["Complete", "Start", "Note", "More for Pre-alert", "All the Stages"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    const survey = within(await row("Survey"));
    expect(survey.getByText("Done without its document, Bill of Lading: Sent by courier.")).toBeInTheDocument();
    await userEvent.click(survey.getByRole("button", { name: "Add the Document" }));
    const box = await screen.findByRole("dialog", { name: "Add the Document of Survey" });
    choose(await within(box).findByLabelText(/Document on the File/), "v-9");
    await userEvent.click(within(box).getByRole("button", { name: "Add the Document" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith("m-5", "v-9", true));
  });
});

describe("reopening a stage", () => {
  it("says what is lost and sends the reason", async () => {
    const reopen = vi.spyOn(api, "reopenMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await pick("Booking", "Reopen");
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
    await pick("Pre-alert", "Add a Stage After");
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
      expect.objectContaining({ after_seq: 2, code: "BOOKING_2", label: "Booking", label_en: "Booking", weight: 25 }),
    ]);
  });

  it("takes an even share of the time, or the one it is given, and leaves the others some", async () => {
    const add = vi.spyOn(api, "addDossierMilestone").mockResolvedValue({} as never);
    const box = await open();
    const share = within(box).getByLabelText(/^Share of the Time/);
    expect(share).toHaveValue("25");
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Inspection");
    await userEvent.clear(share);
    await userEvent.type(share, "98");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    expect(within(box).getByText("At most 97 %.")).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
    await userEvent.clear(share);
    await userEvent.type(share, "10");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(add.mock.calls[0][1]).toMatchObject({ weight: 10 }));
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

describe("changing the stages of one file", () => {
  it("adds one before the first", async () => {
    const add = vi.spyOn(api, "addDossierMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await pick("Booking", "Add a Stage Before");
    const box = await screen.findByRole("dialog", { name: "Add a Stage Before Booking" });
    await userEvent.type(within(box).getByLabelText(/^Name \(English\)/), "Survey");
    await userEvent.click(within(box).getByRole("button", { name: "Add Stage" }));
    await waitFor(() => expect(add.mock.calls[0][1]).toMatchObject({ after_seq: 0, code: "SURVEY" }));
  });

  it("moves one up or down, in one press", async () => {
    const move = vi.spyOn(api, "moveStage").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await pick("Pre-alert", "Move Up");
    await waitFor(() => expect(move).toHaveBeenLastCalledWith("m-2", null));
    await pick("Pre-alert", "Move Down");
    await waitFor(() => expect(move).toHaveBeenLastCalledWith("m-2", "m-3"));
  });

  it("changes its name without touching its share, and its share when asked", async () => {
    const edit = vi.spyOn(api, "editStage").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await pick("Pre-alert", "Edit Name and Share");
    let box = await screen.findByRole("dialog", { name: "Edit Pre-alert" });
    const name = within(box).getByLabelText(/^Name \(English\)/);
    await userEvent.clear(name);
    await userEvent.type(name, "Notice");
    await userEvent.click(within(box).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]).toEqual(["m-2", { label_fr: "Pre-alert", label_en: "Notice", owner_tier: "INTERNAL", is_client_visible: true }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await pick("Pre-alert", "Edit Name and Share");
    box = await screen.findByRole("dialog", { name: "Edit Pre-alert" });
    const share = within(box).getByLabelText(/^Share of the Time/);
    await userEvent.clear(share);
    await userEvent.type(share, "35");
    await userEvent.click(within(box).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(edit.mock.calls[1][1]).toMatchObject({ weight: 35 }));
  });

  it("takes one off with a reason, and says who did and why, with a way back", async () => {
    const off = vi.spyOn(api, "takeStageOff").mockResolvedValue({} as never);
    const back = vi.spyOn(api, "putStageBack").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, {
      "/milestones/dossier/d-1/taken-off": [{ milestone_instance_id: "m-9", label_fr: "Visite", label_en: "Inspection", reason: "Not asked for", taken_off_at: "2027-01-06T09:00:00Z", taken_off_by_name: "A. Colleague" }],
    });
    await pick("Pre-alert", "Take Off This File");
    const box = await screen.findByRole("dialog", { name: "Take Pre-alert Off This File?" });
    await userEvent.type(within(box).getByLabelText(/Why Is It Not Needed/), "Sent by the client");
    await userEvent.click(within(box).getByRole("button", { name: "Take It Off" }));
    await waitFor(() => expect(off).toHaveBeenCalledWith("m-2", "Sent by the client"));

    const gone = screen.getByRole("region", { name: "Taken Off This File" });
    expect(within(gone).getByText("1 stage taken off this file")).toBeInTheDocument();
    expect(within(gone).getByText(/Not asked for · A\. Colleague · 06 Jan 2027/)).toBeInTheDocument();
    await userEvent.click(within(gone).getByRole("button", { name: "Put Back" }));
    await waitFor(() => expect(back).toHaveBeenCalledWith("m-9"));
  });
});

describe("the days agreed with the shipping line", () => {
  const back = (way: Record<string, unknown> = {}) => ({
    "/milestones/dossier/d-1": [...CHAIN, stage("m-4", "Empty return", { planned_due: null, forecast_due: null, way_back: { days: null, left_on: null, abroad: true, last_free_day: null, ...way } })],
  });

  it("are asked for on that stage alone, and nothing is late without them", async () => {
    show(<MilestoneChain dossierId="d-1" />, back());
    expect(within(await row("Empty return")).getByText("No date yet")).toBeInTheDocument();
    expect(within(await row("Empty return")).getByText(/^No deadline until/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add the Days" })).toHaveLength(1);
    expect(await menu("Pre-alert")).not.toContain("Days of the Shipping Line");
  });

  it("are saved with the last free day in sight, and the day it left only when a person says it", async () => {
    const save = vi.spyOn(api, "saveFreeDays").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, back({ left_on: "2027-01-03" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add the Days" }));
    const box = await screen.findByRole("dialog", { name: "Empty Container" });
    await userEvent.type(within(box).getByLabelText(/^Days Agreed with the Shipping Line/), "10");
    expect(within(box).getByText("Last free day 13 Jan 2027")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Save Days" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("m-4", { days: 10 }));
  });

  it("can be changed or taken away, and a wrong number is said", async () => {
    const save = vi.spyOn(api, "saveFreeDays").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, back({ days: 10, left_on: "2027-01-03", last_free_day: "2027-01-13" }));
    expect(within(await row("Empty return")).getByText("Last free day 13 Jan 2027")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add the Days" })).toBeNull();
    await pick("Empty return", "Days of the Shipping Line");
    const box = await screen.findByRole("dialog", { name: "Empty Container" });
    const days = within(box).getByLabelText(/^Days Agreed with the Shipping Line/);
    await userEvent.clear(days);
    await userEvent.type(days, "ten");
    await userEvent.click(within(box).getByRole("button", { name: "Save Days" }));
    expect(await within(box).findByText("Enter a whole number, 365 at most.")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    await userEvent.clear(days);
    await userEvent.click(within(box).getByRole("button", { name: "Save Days" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("m-4", { days: null }));
  });
});

describe("the note of a stage", () => {
  const save = () => vi.spyOn(api, "saveStageNote").mockResolvedValue({} as never);

  it("stays with the team unless the box is ticked", async () => {
    const saved = save();
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Note" }));
    const box = await screen.findByRole("dialog", { name: "Note on Pre-alert" });
    expect(within(box).getByRole("checkbox", { name: "Show to the client" })).not.toBeChecked();
    await userEvent.type(within(box).getByRole("textbox"), "Call the agent again.");
    await userEvent.click(within(box).getByRole("button", { name: "Save Note" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith("m-2", { note: "Call the agent again.", show_to_client: false }));
  });

  it("says when the client reads it, and unticking takes it back", async () => {
    const saved = save();
    show(<MilestoneChain dossierId="d-1" />, {
      "/milestones/dossier/d-1": [CHAIN[0], { ...CHAIN[1], public_progress_note: "Terminal closed until Monday." }, { ...CHAIN[2], team_note: "Agent not answering." }],
    });
    expect(within(await row("Pre-alert")).getByText("The client sees this")).toBeInTheDocument();
    expect(within(await row("Delivery")).getByText("Agent not answering.")).toBeInTheDocument();
    expect(within(await row("Delivery")).queryByText("The client sees this")).toBeNull();
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Note" }));
    const box = await screen.findByRole("dialog", { name: "Note on Pre-alert" });
    await userEvent.click(within(box).getByRole("checkbox", { name: "Show to the client" }));
    await userEvent.click(within(box).getByRole("button", { name: "Save Note" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith("m-2", { note: "Terminal closed until Monday.", show_to_client: false }));
  });

  it("stops saying so once the stage itself is internal", async () => {
    show(<MilestoneChain dossierId="d-1" />, {
      "/milestones/dossier/d-1": [{ ...CHAIN[1], is_client_visible: false, public_progress_note: "Terminal closed until Monday.", public_location: "Port of Douala" }],
    });
    const stage = await row("Pre-alert");
    expect(within(stage).getByText("Terminal closed until Monday.")).toBeInTheDocument();
    expect(within(stage).getByText("Internal")).toBeInTheDocument();
    expect(within(stage).queryByText("The client sees this")).toBeNull();
    expect(within(stage).queryByText(/Public tracking/)).toBeNull();
  });

  it("offers no tick on a stage the client does not see", async () => {
    show(<MilestoneChain dossierId="d-1" />);
    await userEvent.click(within(await row("Delivery")).getByRole("button", { name: "Note" }));
    const box = await screen.findByRole("dialog", { name: "Note on Delivery" });
    expect(within(box).queryByRole("checkbox")).toBeNull();
  });
});

describe("showing a stage's document to the client", () => {
  const held = { ...CHAIN[1], document: { ...(CHAIN[1] as unknown as api.MilestoneInstance).document, linked: true } };
  const tick = (box: HTMLElement) => within(box).getByRole("checkbox", { name: "Show to the client" });

  it("is ticked when it is completed with one, even as the last stage, and can be unticked", async () => {
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": [CHAIN[0], CHAIN[1]] });
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    const box = await screen.findByRole("dialog", { name: "Complete Pre-alert?" });
    expect(within(box).getByText("Document: bl-4411.pdf")).toBeInTheDocument();
    expect(tick(box)).toBeChecked();
    await userEvent.click(tick(box));
    await userEvent.click(within(box).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE", evidence_vault_id: "v-1", show_to_client: false }));
  });

  it("is never offered on a stage the client does not see", async () => {
    const advance = vi.spyOn(api, "advanceMilestone").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": [{ ...held, is_client_visible: false }] });
    expect(within(await row("Pre-alert")).queryByRole("checkbox")).toBeNull();
    await userEvent.click(within(await row("Pre-alert")).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(advance).toHaveBeenCalledWith("m-2", { to: "DONE" }));
  });

  it("stays off for one already there until somebody ticks it, on a closed file too", async () => {
    const shown = vi.spyOn(api, "showMilestoneDocument").mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" closed />, { "/milestones/dossier/d-1": [{ ...held, status: "DONE" }] });
    const box = tick(await row("Pre-alert"));
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(shown).toHaveBeenCalledWith("m-2", true));
  });

  it("is only for whoever works the file", async () => {
    show(<MilestoneChain dossierId="d-1" />, { "/milestones/dossier/d-1": [held] }, { "MOD-31": ["view"] } as never);
    expect(within(await row("Pre-alert")).getByRole("button", { name: "Document: bl-4411.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("public details", () => {
  it("clears what was emptied and keeps the window's answer on a refusal", async () => {
    const save = vi.spyOn(api, "updateMilestonePublicDetails").mockRejectedValueOnce(new ApiError("X", "Try again.", 500)).mockResolvedValue({} as never);
    show(<MilestoneChain dossierId="d-1" />);
    await pick("Pre-alert", "Public Details");
    const box = await screen.findByRole("dialog", { name: "Public Tracking: Pre-alert" });
    fireEvent.change(within(box).getByLabelText(/^Location/), { target: { value: " Port of Douala " } });
    await userEvent.click(within(box).getByRole("button", { name: "Save Public Details" }));
    expect(await within(box).findByText("Try again.")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Save Public Details" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).toHaveBeenLastCalledWith("m-2", {
      public_location: "Port of Douala",
      public_stage_reference: null,
    });
  });
});
