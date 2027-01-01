/**
 * A delivery note whose file has steps to finish before the goods leave (owner
 * decision, 31/12/2026): the page says so before anybody presses Send for
 * Approval, with the way to them, and only the CEO is offered to let it through.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "i18next";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ApiError } from "@/lib/api-client";
import { errText } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { DeliveryNote360Page } from "./delivery-note-360";

const LEFT = [
  { code: "DUTIES_PAID", label_en: "Duties paid", label_fr: "Droits payés" },
  { code: "CARRIER_RELEASE", label_en: "Carrier release", label_fr: "Mainlevée de la compagnie" },
];
const SHIPMENT = {
  dossier: { dossier_id: "d-1", ref: "SBX-1" }, field_set: null, facets: {}, facet_order: [], route_label: "Antwerp to Douala", groups: [],
  containers: { enabled: false, lines: [] }, completeness: { total: 0, filled: 0, missing_required: [], is_complete: false },
};
const DRAFT = {
  delivery_note_id: "dn-1", dossier_id: "d-1", dossier_ref: "SBX-1", status: "DRAFT", approval_state: null, consignee: "A client", address: "Gate 4",
  allowed_transitions: ["ISSUED", "CANCELLED"], issue_blockers: [], containers: [], lines: [], steps_left: LEFT,
};

function show(note: object = {}, { isCeo = false } = {}) {
  const access = { modules: ["MOD-29", "MOD-32"], groups: [], byGroup: {}, isCeo, version: "v", actions: { "MOD-29": ["read"], "MOD-32": ["read", "create", "edit", "approve"] } };
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} } as never}>
      <DeliveryNote360Page />
    </ShellContext.Provider>,
    { routes: { "/delivery-notes/dn-1": { ...DRAFT, ...note }, "/operations/d-1/shipment-details": SHIPMENT }, path: "/operations/delivery-notes/dn-1", pattern: "/operations/delivery-notes/:noteId" },
  );
}
const held = async () => (await screen.findByText("The goods cannot leave yet.")).closest("[role]") as HTMLElement;
afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
});

describe("a note whose file is not ready", () => {
  it("names the steps, and the one main button goes to them", async () => {
    show();
    expect(await held()).toHaveTextContent("Still to be done on the file: Duties paid, Carrier release. Only the CEO can let this note through before.");
    expect(screen.getByRole("button", { name: "Open the Milestones" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the Milestones" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send for Approval" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Let It Through" })).toBeNull();
  });

  it("is completed first, when the note itself has a blank", async () => {
    show({ issue_blockers: ["address"] });
    expect(within(await held()).getByRole("link", { name: "Open the Milestones" })).toHaveAttribute("href", "/operations/files/d-1?tab=milestones");
    expect(screen.getByRole("button", { name: "Complete the Note" })).toBeInTheDocument();
  });

  it("tells its approver so, when a step was reopened while it waited: the server refuses the approval", async () => {
    show({ approval_state: "PENDING", approval: { approval_task_id: "t-1", may_decide: true, waits_for: null, can_override: false } });
    expect(within(await held()).getByRole("link", { name: "Open the Milestones" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("is not issued, nor sent for approval again, when a step was reopened after it was approved", async () => {
    show({ approval_state: "APPROVED" });
    expect(within(await held()).getByRole("link", { name: "Open the Milestones" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Issue|Send for Approval/ })).toBeNull();
  });

  it("is sent for approval as before, once they are done", async () => {
    show({ steps_left: [] });
    expect(await screen.findByRole("button", { name: "Send for Approval" })).toBeInTheDocument();
    expect(screen.queryByText("The goods cannot leave yet.")).toBeNull();
  });

  it("in French, with the French names", async () => {
    await i18n.changeLanguage("fr");
    show();
    expect(await screen.findByText(/Il reste à faire sur le dossier : Droits payés, Mainlevée de la compagnie\./)).toBeInTheDocument();
  });
});

describe("the CEO", () => {
  it("lets it through with a reason, which is required", async () => {
    const sent = vi.spyOn(api, "letDeliveryNoteThrough").mockResolvedValue({ ...DRAFT, steps_left: [] } as unknown as api.DeliveryNote);
    show({}, { isCeo: true });
    await userEvent.click(within(await held()).getByRole("button", { name: "Let It Through" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Your reason stays in the history of the note and of its file.");
    const go = within(dialog).getByRole("button", { name: "Let It Through" });
    if (!(go as HTMLButtonElement).disabled) await userEvent.click(go);
    expect(sent).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByRole("textbox"), "The truck is waiting");
    await userEvent.click(go);
    await waitFor(() => expect(sent).toHaveBeenCalledWith("dn-1", "The truck is waiting"));
  });

  it("is named on the note until it is approved, with the reason", async () => {
    show({ steps_left: [], let_through_at: "2026-12-31T10:00:00Z", let_through_by_name: "A director", let_through_reason: "The truck is waiting" });
    expect(await screen.findByText("Let through by A director on 31 Dec 2026, before the steps of its file were done.")).toBeInTheDocument();
    expect(screen.getByText("The truck is waiting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send for Approval" })).toBeInTheDocument();
  });
});

describe("a note without a planned date (DEL-18)", () => {
  const ISSUED = { status: "ISSUED", ref: "DN-1", steps_left: [], allowed_transitions: ["DELIVERED", "CANCELLED"] };

  it("says so in the question before it goes for approval", async () => {
    const sent = vi.spyOn(api, "submitDeliveryNote").mockResolvedValue({ ...DRAFT, steps_left: [] } as never);
    show({ steps_left: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent("This note has no planned date: the client will not know when the goods should arrive. To add it, use the pencil first.");
    expect(sent).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  });

  it("asks before it goes to the client, and says how the date is added", async () => {
    show(ISSUED);
    await userEvent.click(await screen.findByRole("button", { name: "Send to Client" }));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent("Send it without a planned date?");
    expect(ask).toHaveTextContent("To add the date, use the open padlock: the note is then approved again.");
  });

  it("says nothing of it when the date is there", async () => {
    show({ steps_left: [], delivery_date: "2027-01-08" });
    await userEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    expect(await screen.findByRole("dialog")).not.toHaveTextContent("planned date");
  });
});

describe("the refusal of the server", () => {
  const refusal = (steps: string) =>
    new ApiError("STEPS_NOT_DONE", `These steps come before the goods leave and are not done yet: ${steps}. Finish them on the operations file, or ask the CEO to let this delivery note through.`, 422,
      { steps: LEFT, link: "/operations/files/d-1?tab=milestones" } as never);
  it("is its sentence alone, not the address it carries", () => {
    expect(errText(refusal("Duties paid"))).toBe("These steps come before the goods leave and are not done yet: Duties paid. Finish them on the operations file, or ask the CEO to let this delivery note through.");
  });
  it("is said in French", async () => {
    await i18n.changeLanguage("fr");
    expect(errText(refusal("Droits payés")).replace(/\u00a0|\u202f/g, " ")).toBe("Ces étapes précèdent le départ des marchandises et ne sont pas encore faites : Droits payés. Terminez-les sur le dossier, ou demandez au DG de laisser passer ce bon de livraison.");
  });
});
