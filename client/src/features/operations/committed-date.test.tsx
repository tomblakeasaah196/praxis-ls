/**
 * Changing a file's committed delivery date from the Milestones screen.
 *
 * What the owner decided, 08/12/2026, and what pins it here:
 *   - whoever may edit milestones can change it (the button follows MOD-31 edit);
 *   - a reason is required and there is no approval step;
 *   - telling the client is a choice made each time: the tick is UNCHECKED, and
 *     ticking it opens an email the person edits, in English or French, from a
 *     mailbox they pick, to people they pick;
 *   - the reason is never in that email and never given to the assistant;
 *   - if the assistant is off or fails, a polite fixed wording appears instead.
 */
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import { ApiError } from "@/lib/api-client";
import type { MilestoneCommitment } from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const changeCommittedDate = vi.fn();
vi.mock("@/lib/operations-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/operations-api")>()),
  changeCommittedDate: (...a: unknown[]) => changeCommittedDate(...a),
}));
const myMailboxes = vi.fn();
const sendMessage = vi.fn();
vi.mock("@/lib/mail-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail-api")>()),
  myMailboxes: (...a: unknown[]) => myMailboxes(...a),
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  searchRecipients: async () => [],
}));
const assistCompose = vi.fn();
vi.mock("@/lib/mail-api-work", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail-api-work")>()),
  assistCompose: (...a: unknown[]) => assistCompose(...a),
}));

import { ChangeDateDialog, CommittedDate } from "./committed-date";

const REASON = "Internal: the carrier lost the bill of lading";

const COMMITMENT: MilestoneCommitment = {
  dossier_id: "d-1",
  ref: "SLAS-2026-0007",
  committed_date: "2026-02-27",
  forecast_date: "2026-02-27",
  is_promised: true,
  original_date: "2026-02-27",
  stage: {
    milestone_instance_id: "m-5",
    code: "DELIVER",
    label_fr: "Livraison au client",
    label_en: "Delivery to client",
    status: "IN_PROGRESS",
  },
  can_change: true,
  blocked_by: null,
  blocked_message: null,
  opened_on: "2026-02-02",
  client: {
    client_id: "c-1",
    name: "Acme Cocoa",
    language: "fr",
    contacts: [
      { contact_id: "k-1", name: "Joseph Mbarga", email: "joseph@acme.test", is_primary: true, language: "fr" },
      { contact_id: "k-2", name: "Awa Fotso", email: "awa@acme.test", is_primary: false, language: "en" },
    ],
  },
  history: [],
};

const MAILBOX = {
  email_connection_id: "mb-1",
  email_address: "ops@smartls.test",
  display_name: "Operations",
  provider: "GOOGLE",
  kind: "PERSONAL",
  status: "CONNECTED",
  access_role: "OWNER",
  is_default: true,
  health: "OK",
};

function shell(access: Partial<NavAccess>, ui: ReactElement, routes: Record<string, unknown> = {}) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-31", "MOD-72"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-31": ["view", "edit"], "MOD-72": ["view", "create"] },
          ...access,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { routes },
  );
}

const dialog = (over: Partial<MilestoneCommitment> = {}, access: Partial<NavAccess> = {}, routes: Record<string, unknown> = {}) => {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  shell(access, <ChangeDateDialog commitment={{ ...COMMITMENT, ...over }} onClose={onClose} onChanged={onChanged} />, routes);
  return { onClose, onChanged };
};

async function fill(user: ReturnType<typeof userEvent.setup>, date = "13032026", reason = REASON) {
  await user.type(screen.getByLabelText(/New Delivery Date/), date);
  await user.type(screen.getByRole("textbox", { name: /^Why Is The Date Moving/ }), reason);
}

beforeEach(() => {
  changeCommittedDate.mockReset().mockResolvedValue({ ...COMMITMENT, committed_date: "2026-03-13" });
  myMailboxes.mockReset().mockResolvedValue([MAILBOX]);
  sendMessage.mockReset().mockResolvedValue({ email_send_queue_id: "q-1", status: "QUEUED" });
  assistCompose.mockReset().mockResolvedValue({
    draft_text: "Bonjour Monsieur Mbarga,\n\nLa date de livraison du dossier SLAS-2026-0007 passe au 13/03/2026.",
    subject_text: "Nouvelle date de livraison",
    language: "fr",
  });
});

describe("Change Date, without telling the client", () => {
  it("needs a new date and a reason before it will go", async () => {
    const user = userEvent.setup();
    dialog();
    const go = screen.getByRole("button", { name: "Change Date" });
    expect(go).toBeDisabled();
    await user.type(screen.getByLabelText(/New Delivery Date/), "13032026");
    expect(go).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /^Why Is The Date Moving/ }), "ok");
    expect(go).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /^Why Is The Date Moving/ }), " then");
    expect(go).toBeEnabled();
  });

  it("will not take the date it already has", async () => {
    const user = userEvent.setup();
    dialog();
    await fill(user, "27022026", "No change at all");
    expect(screen.getByRole("button", { name: "Change Date" })).toBeDisabled();
  });

  it("saves the date and the reason, closes, and sends no email", async () => {
    const user = userEvent.setup();
    const { onClose, onChanged } = dialog();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change Date" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(changeCommittedDate).toHaveBeenCalledWith("d-1", { date: "2026-03-13", reason: REASON });
    expect(onChanged).toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(assistCompose).not.toHaveBeenCalled();
    expect(myMailboxes).not.toHaveBeenCalled();
  });

  it("keeps the dialog open and says why when the server refuses", async () => {
    const user = userEvent.setup();
    changeCommittedDate.mockRejectedValue(new ApiError("DELIVERED", "The delivery stage is already complete.", 422));
    const { onClose } = dialog();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change Date" }));
    expect(await screen.findByText("The delivery stage is already complete.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("the first date given to the client", () => {
  const estimated = { is_promised: false, original_date: null };

  it("asks for no reason, and may be the very date the app worked out", async () => {
    const user = userEvent.setup();
    const { onClose } = dialog(estimated);
    expect(screen.getByRole("dialog", { name: "Promise a Delivery Date" })).toBeInTheDocument();
    expect(screen.getByText("Estimated Now")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Why Is The Date Moving/ })).toBeNull();
    await user.type(screen.getByLabelText(/^Delivery Date/), "27022026");
    await user.click(screen.getByRole("button", { name: "Save Date" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(changeCommittedDate).toHaveBeenCalledWith("d-1", { date: "2026-02-27" });
  });

  it("is told to the client as a date, not as a change to apologise for", async () => {
    const user = userEvent.setup();
    assistCompose.mockRejectedValue(new Error("off"));
    dialog(estimated);
    await user.type(screen.getByLabelText(/^Delivery Date/), "13032026");
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    const message = (await screen.findByDisplayValue(/sera livrée le 13\/03\/2026/)) as HTMLTextAreaElement;
    expect(message.value).not.toMatch(/27\/02\/2026|excuser/);
    expect(assistCompose.mock.calls[0][0].instruction).not.toMatch(/27\/02\/2026|Apologise/);
    expect(screen.getByRole("button", { name: "Save and Send" })).toBeEnabled();
  });
});

describe("Tell the client", () => {
  it("is UNCHECKED by default, so nobody is emailed by accident", () => {
    dialog();
    expect(screen.getByRole("checkbox", { name: "Tell the client" })).not.toBeChecked();
    expect(screen.queryByLabelText("Subject")).not.toBeInTheDocument();
  });

  it("is not offered to a role that cannot send mail", () => {
    dialog({}, { actions: { "MOD-31": ["view", "edit"], "MOD-72": ["view"] } });
    expect(screen.queryByRole("checkbox", { name: "Tell the client" })).not.toBeInTheDocument();
  });

  it("opens an email in the client's language, from the default mailbox, to their primary contact", async () => {
    const user = userEvent.setup();
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));

    expect(await screen.findByDisplayValue(/Bonjour Monsieur Mbarga/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("Nouvelle date de livraison")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Français" })).toBeChecked();
    expect(screen.getByText("Written by the assistant")).toBeInTheDocument();
    expect(screen.getByText("joseph@acme.test")).toBeInTheDocument();
    expect(optionsOf(screen.getByRole("combobox", { name: "From" }))).toContain("Operations (ops@smartls.test)");
  });

  it("writes in the company's one language, with no other to pick (LAN-02)", async () => {
    const user = userEvent.setup();
    dialog({}, {}, { "/document-templates/languages": { types: {}, families: { BUSINESS: ["en"] } } });
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await waitFor(() => expect(assistCompose).toHaveBeenCalledWith(expect.objectContaining({ language: "en" })));
    expect(screen.queryByRole("radiogroup", { name: "Language Of The Email" })).toBeNull();
  });

  it("gives the assistant the file, the two dates and the one line, and never the reason", async () => {
    const user = userEvent.setup();
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Bonjour Monsieur Mbarga/);
    await user.type(screen.getByRole("textbox", { name: /^One Line For The Assistant/ }), "The container is at the port");
    await user.click(screen.getByRole("button", { name: "Write It Again" }));
    await waitFor(() => expect(assistCompose).toHaveBeenCalledTimes(2));

    expect(assistCompose).toHaveBeenCalled();
    const input = assistCompose.mock.calls[assistCompose.mock.calls.length - 1][0];
    expect(input).toMatchObject({ tone: "notice", language: "fr", want_subject: true });
    expect(input.instruction).toContain("SLAS-2026-0007");
    expect(input.instruction).toContain("27/02/2026");
    expect(input.instruction).toContain("13/03/2026");
    expect(input.instruction).toContain("The container is at the port");
    expect(JSON.stringify(input)).not.toContain("carrier lost");
    // Nothing that points at a thread, a client or an address.
    expect(Object.keys(input).sort()).toEqual(["instruction", "language", "tone", "want_subject"]);
  });

  it("falls back to polite fixed wording when the assistant is off", async () => {
    const user = userEvent.setup();
    assistCompose.mockRejectedValue(new Error("The assistant is switched off."));
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    expect(await screen.findByDisplayValue(/Votre expédition, dossier [^,]*, sera livrée le/)).toBeInTheDocument();
    expect(screen.getByText("Standard wording")).toBeInTheDocument();
    // The person is told nothing alarming: the date change and the email both still work.
    expect(screen.getByRole("button", { name: "Change Date And Send" })).toBeEnabled();
  });

  it("falls back too when the assistant answers with nothing", async () => {
    const user = userEvent.setup();
    assistCompose.mockResolvedValue({ draft_text: "", language: "fr", note: "Give it something to work from" });
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    expect(await screen.findByDisplayValue(/Votre expédition, dossier/)).toBeInTheDocument();
  });

  it("switches language and writes the email again in it", async () => {
    const user = userEvent.setup();
    assistCompose.mockRejectedValue(new Error("off"));
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Votre expédition, dossier/);
    await user.click(screen.getByRole("radio", { name: "English" }));
    expect(await screen.findByDisplayValue(/will be delivered on 13\/03\/2026 instead of 27\/02\/2026/)).toBeInTheDocument();
    expect(assistCompose.mock.calls.at(-1)?.[0]).toMatchObject({ language: "en" });
  });

  it("asks before it replaces words the person has edited", async () => {
    const user = userEvent.setup();
    assistCompose.mockRejectedValue(new Error("off"));
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    const message = (await screen.findByDisplayValue(/Votre expédition, dossier/)) as HTMLTextAreaElement;
    await user.type(message, " Merci.");
    const calls = assistCompose.mock.calls.length;

    await user.click(screen.getByRole("radio", { name: "English" }));
    const ask = await screen.findByRole("dialog", { name: /Write The Email In English/ });
    await user.click(within(ask).getByRole("button", { name: "Keep My Edits" }));

    expect(assistCompose.mock.calls.length).toBe(calls);
    expect(screen.getByRole("radio", { name: "Français" })).toBeChecked();
    expect((screen.getByRole("textbox", { name: /^Message/ }) as HTMLTextAreaElement).value).toContain("Merci.");
  });

  it("offers the client's contacts and sends from the chosen mailbox to the chosen people", async () => {
    const user = userEvent.setup();
    const { onClose } = dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Bonjour Monsieur Mbarga/);

    await user.click(screen.getByRole("button", { name: "Change Date And Send" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(changeCommittedDate).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const sent = sendMessage.mock.calls[0][0];
    expect(sent).toMatchObject({
      connectionId: "mb-1",
      to: ["joseph@acme.test"],
      subject: "Nouvelle date de livraison",
    });
    expect(sent.body_json.type).toBe("doc");
    // The reason stays with the team: not in the subject, the body, or anywhere else.
    expect(JSON.stringify(sent)).not.toContain("carrier lost");
  });

  it("changes the date first, then sends: the email never goes out for a date that was refused", async () => {
    const user = userEvent.setup();
    changeCommittedDate.mockRejectedValue(new ApiError("REFUSED", "Refused", 422));
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Bonjour Monsieur Mbarga/);
    await user.click(screen.getByRole("button", { name: "Change Date And Send" }));
    expect(await screen.findByText("Refused")).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("says the date IS changed when only the email fails, and retries without changing it twice", async () => {
    const user = userEvent.setup();
    sendMessage.mockRejectedValueOnce(new ApiError("MAIL_REFUSED", "The mailbox refused the message.", 422));
    const { onClose, onChanged } = dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Bonjour Monsieur Mbarga/);
    await user.click(screen.getByRole("button", { name: "Change Date And Send" }));

    expect(await screen.findByText("The date is changed but the email was not sent")).toBeInTheDocument();
    expect(screen.getByText("The mailbox refused the message.")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Send Email" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(changeCommittedDate).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    // Same key both times, so a retry cannot become a second email.
    expect(sendMessage.mock.calls[1][0].idempotency_key).toBe(sendMessage.mock.calls[0][0].idempotency_key);
  });

  it("will not send with no mailbox that can send, and says so", async () => {
    const user = userEvent.setup();
    myMailboxes.mockResolvedValue([{ ...MAILBOX, status: "DISABLED" }]);
    dialog();
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    expect(await screen.findByText("No mailbox to send from")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change Date And Send" })).toBeDisabled();
    // Unticking is the way out, and the date can still change.
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    expect(screen.getByRole("button", { name: "Change Date" })).toBeEnabled();
  });

  it("will not send with no one to send to", async () => {
    const user = userEvent.setup();
    dialog({ client: { ...COMMITMENT.client!, contacts: [] } });
    await fill(user);
    await user.click(screen.getByRole("checkbox", { name: "Tell the client" }));
    await screen.findByDisplayValue(/Nous vous informons|Bonjour/);
    expect(screen.getByRole("button", { name: "Change Date And Send" })).toBeDisabled();
  });
});

describe("the committed date strip", () => {
  const strip = (c: Partial<MilestoneCommitment> | null, access: Partial<NavAccess> = {}, canEdit = true) => {
    const onChanged = vi.fn();
    renderScreen(
      <ShellContext.Provider
        value={{
          access: { modules: ["MOD-31"], groups: [], byGroup: {}, isCeo: false, version: "v", ...access },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <CommittedDate dossierId="d-1" canEdit={canEdit} onChanged={onChanged} />
      </ShellContext.Provider>,
      { routes: { "/milestones/dossier/d-1/commitment": c ?? {} } },
    );
    return { onChanged };
  };

  it("leads with the promised date, the SLA stage and a Change Date button", async () => {
    strip(COMMITMENT);
    expect(await screen.findByText("Promised")).toBeInTheDocument();
    expect(screen.getByText("Delivery to client")).toBeInTheDocument();
    expect(screen.getByText("27 Feb 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change Date" })).toBeInTheDocument();
  });

  it("never calls a date nobody gave the client a promise", async () => {
    strip({ ...COMMITMENT, is_promised: false, original_date: null });
    expect(await screen.findByText("Estimated")).toBeInTheDocument();
    expect(screen.queryByText("Promised")).toBeNull();
    expect(screen.getByRole("button", { name: "About this date" })).toBeInTheDocument();
  });

  it("says what the engine now forecasts when it disagrees with the promise", async () => {
    strip({ ...COMMITMENT, forecast_date: "2026-03-02" });
    expect(await screen.findByText("Forecast 02 Mar 2026, 3 days later")).toBeInTheDocument();
  });

  it("forecasts nothing on a file that closed before its goods arrived", async () => {
    strip({ ...COMMITMENT, forecast_date: "2026-03-02", can_change: false, blocked_by: "FILE_CLOSED", blocked_message: "This file is closed, so its delivery date can no longer be changed." });
    expect(await screen.findByText("27 Feb 2026")).toBeInTheDocument();
    expect(screen.queryByText(/Forecast/)).not.toBeInTheDocument();
  });

  it("keeps the first promise on view once the date has moved, with the history behind a button", async () => {
    const user = userEvent.setup();
    strip({
      ...COMMITMENT,
      committed_date: "2026-03-13",
      forecast_date: "2026-03-13",
      history: [
        {
          id: "h-1", occurred_at: "2026-03-01T10:00:00Z", old_date: "2026-02-27", new_date: "2026-03-13",
          reason: "Port strike at Douala", source: "MILESTONES", changed_by_name: "Amina Tchoua",
        },
      ],
    });
    expect(await screen.findByText(/First promised 27 Feb 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Port strike at Douala/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /History \(1\)/ }));
    expect(screen.getByText(/27 Feb 2026 to 13 Mar 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Port strike at Douala/)).toBeInTheDocument();
    expect(screen.getByText(/Amina Tchoua/)).toBeInTheDocument();
  });

  it("is read-only for a role that cannot edit milestones", async () => {
    strip(COMMITMENT, {}, false);
    await screen.findByRole("region", { name: "Delivery date" });
    expect(screen.queryByRole("button", { name: "Change Date" })).not.toBeInTheDocument();
  });

  it("offers no Change Date once the delivery stage is complete, and says why behind the hint", async () => {
    strip({
      ...COMMITMENT,
      can_change: false,
      blocked_by: "DELIVERED",
      blocked_message: "The delivery stage is already complete, so its date can no longer be changed.",
    });
    await screen.findByRole("region", { name: "Delivery date" });
    expect(screen.queryByRole("button", { name: "Change Date" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "About the delivery date" })).toBeInTheDocument();
  });

  it("draws nothing for a chain with no single SLA stage", async () => {
    strip({ ...COMMITMENT, stage: null, can_change: false, blocked_by: "SEVERAL_SLA_STAGES" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Delivery date" })).toBeNull());
  });
});
