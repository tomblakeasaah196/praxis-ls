/**
 * NewMessageDialog — the ONLY compose wrapper in the product (PR #268) —
 * integration-checked against the mailbox decisions it owns.
 *
 * The wrapper answers "from where": it fetches the mailboxes the caller can
 * work (their own and the shared ones they were given), refuses to compose with
 * none it can send from, names the only mailbox when there is one, and
 * preselects the default when there are several. The
 * Master Composer it hands the decision to is stubbed here — its own suite
 * lives in composer.test.tsx, and TipTap does not mount in jsdom anyway.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";
import type { Mailbox } from "@/lib/mail-api";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

/* The wrapper lazy-loads the composer; the test replaces it with a probe that
   records the decision the wrapper made (which connection, which mode). */
vi.mock("@/features/comms/inbox/composer/index", () => ({
  Composer: (props: {
    connectionId: string;
    kind?: string;
    initialTo?: string[];
    entityRef?: string | null;
    onSent?: () => void;
    onDiscarded?: () => void;
    onClose?: () => void;
    threadId?: string | null;
    attach?: { on: boolean; conversation: { conversation_id: string } | null };
  }) => (
    <div
      data-testid="composer"
      data-connection-id={props.connectionId}
      data-kind={props.kind ?? ""}
      data-to={(props.initialTo ?? []).join(",")}
      data-entity={props.entityRef ?? ""}
      data-thread={props.threadId ?? ""}
      data-attach={props.attach?.on ? props.attach.conversation?.conversation_id ?? "none" : "off"}
    >
      <button type="button" onClick={() => props.onSent?.()}>probe send</button>
      <button type="button" onClick={() => { props.onDiscarded?.(); props.onClose?.(); }}>probe discard</button>
    </div>
  ),
}));

import { NewMessageDialog } from "./new-message";

const conn = (id: string, address: string, over: Partial<Mailbox> = {}): Mailbox => ({
  email_connection_id: id,
  email_address: address,
  provider: "imap_smtp",
  kind: "PERSONAL",
  status: "CONNECTED",
  is_default: false,
  access_role: "OWNER",
  health: { level: "ok", reason: "" },
  ...over,
} as Mailbox);

/** `myMailboxes`: the caller's own mailbox and every shared one they hold a grant on. */
const MINE = "/mail/mailboxes/mine";

describe("NewMessageDialog", () => {
  it("WITH NO MAILBOX CONNECTED it says so, and names the screen that fixes it", async () => {
    renderScreen(<NewMessageDialog open onClose={() => {}} />, {
      routes: { [MINE]: [] },
    });
    expect(await screen.findByText("No mailbox connected")).toBeInTheDocument();
    expect(screen.getByText(/Connect your mailbox in the Email Setup tab/)).toBeInTheDocument();
    expect(screen.queryByTestId("composer")).not.toBeInTheDocument();
  });

  it("WITH ONE CONNECTION it composes straight away — no chooser to stare at", async () => {
    renderScreen(<NewMessageDialog open onClose={() => {}} />, {
      routes: { [MINE]: [conn("c1", "ops@company.cm")] },
    });
    const composer = await screen.findByTestId("composer");
    expect(composer).toHaveAttribute("data-connection-id", "c1");
    expect(composer).toHaveAttribute("data-kind", "NEW");
    // Named, and nothing to choose.
    expect(screen.getByLabelText("From")).toHaveValue("ops@company.cm");
    expect(screen.getByLabelText("From")).toHaveAttribute("readonly");
  });

  it("WITH TWO CONNECTIONS it shows the chooser and picks the default first", async () => {
    renderScreen(<NewMessageDialog open onClose={() => {}} />, {
      routes: {
        [MINE]: [
          conn("c1", "ops@company.cm"),
          conn("c2", "ada@company.cm", { is_default: true }),
        ],
      },
    });
    const chooser = await screen.findByLabelText("From");
    expect(optionsOf(chooser)).toEqual([
      "ops@company.cm",
      "ada@company.cm",
    ]);
    expect(chooser).toHaveAttribute("value", "c2");
    // …and the composer opens on that default, not on an undecided state.
    const composer = await screen.findByTestId("composer");
    expect(composer).toHaveAttribute("data-connection-id", "c2");
  });

  it("PREFERS THE MAILBOX THE CALLER IS ALREADY IN, over the tenant default", async () => {
    // Reading admin@ and pressing Compose means writing from admin@. Taking the
    // mailbox on the screen behind this dialog to be a fact about reading only
    // is what made "it always sends from the default" true.
    renderScreen(
      <NewMessageDialog open onClose={() => {}} connectionId="c1" />,
      {
        routes: {
          [MINE]: [
            conn("c1", "ops@company.cm"),
            conn("c2", "ada@company.cm", { is_default: true }),
          ],
        },
      },
    );
    const composer = await screen.findByTestId("composer");
    expect(composer).toHaveAttribute("data-connection-id", "c1");
    expect((await screen.findByLabelText("From") as HTMLButtonElement).value).toBe("c1");
  });

  it("a preference that is not connected falls back rather than seeding a dead mailbox", async () => {
    // The mailbox was disconnected while the screen was open. Seeding it would
    // put a value in the picker that is not one of its options, and open a
    // composer that cannot send.
    renderScreen(
      <NewMessageDialog open onClose={() => {}} connectionId="c-gone" />,
      {
        routes: {
          [MINE]: [
            conn("c1", "ops@company.cm"),
            conn("c2", "ada@company.cm", { is_default: true }),
          ],
        },
      },
    );
    expect(await screen.findByTestId("composer")).toHaveAttribute("data-connection-id", "c2");
  });

  it("a reopened draft keeps its own mailbox, whatever the caller is reading", async () => {
    renderScreen(
      <NewMessageDialog
        open
        onClose={() => {}}
        connectionId="c1"
        draft={{ email_draft_id: "d1", email_connection_id: "c2", kind: "NEW" } as never}
      />,
      {
        routes: {
          [MINE]: [
            conn("c1", "ops@company.cm"),
            conn("c2", "ada@company.cm"),
          ],
        },
      },
    );
    expect(await screen.findByTestId("composer")).toHaveAttribute("data-connection-id", "c2");
  });

  it("a reopened draft SHOWS the mailbox it will leave from, and can change it", async () => {
    // It opened on the right one and said nothing about it: a draft kept from
    // hr@ looked the same as one from the person's own mailbox (24/12/2026).
    renderScreen(
      <NewMessageDialog
        open
        onClose={() => {}}
        draft={{ email_draft_id: "d1", email_connection_id: "c2", kind: "REPLY" } as never}
      />,
      {
        routes: {
          [MINE]: [
            conn("c1", "ada@company.cm", { is_default: true }),
            conn("c2", "hr@company.cm", { kind: "SHARED", access_role: "AGENT" }),
          ],
        },
      },
    );
    expect(await screen.findByTestId("composer")).toHaveAttribute("data-connection-id", "c2");
    expect(screen.getByLabelText("From")).toHaveTextContent("hr@company.cm");
    await choose(screen.getByLabelText("From"), /ada@company\.cm/);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-connection-id", "c1");
  });

  it("A SHARED MAILBOX the caller can send from is offered; a read-only one is not", async () => {
    renderScreen(<NewMessageDialog open onClose={() => {}} />, {
      routes: {
        [MINE]: [
          conn("c1", "ada@company.cm", { is_default: true }),
          conn("c2", "billing@company.cm", { kind: "SHARED", access_role: "AGENT" }),
          conn("c3", "board@company.cm", { kind: "SHARED", access_role: "VIEWER" }),
        ],
      },
    });
    const picker = await screen.findByLabelText("From");
    const options = optionsOf(picker);
    expect(options.some((t) => t.startsWith("billing@company.cm"))).toBe(true);
    expect(options.some((t) => t.startsWith("board@company.cm"))).toBe(false);
  });

  it("A MAILBOX WHOSE SYNC FAILED still sends, and says why it did not sync", async () => {
    renderScreen(<NewMessageDialog open onClose={() => {}} />, {
      routes: {
        [MINE]: [conn("c1", "ada@company.cm", {
          status: "ERROR", last_error: "AADSTS70008: expired", last_failure_at: "2026-10-15T17:34:00Z",
        })],
      },
    });
    expect(await screen.findByTestId("composer")).toHaveAttribute("data-connection-id", "c1");
    expect(screen.getByText(/This mailbox did not sync at .*: AADSTS70008: expired/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry Sync" })).toBeInTheDocument();
    expect(screen.queryByText("No mailbox connected")).not.toBeInTheDocument();
  });

  it("hands prefill through to the composer untouched", async () => {
    renderScreen(
      <NewMessageDialog
        open
        onClose={() => {}}
        to={["client@maersk.cm"]}
        entityRef="transit_order:to-1"
      />,
      { routes: { [MINE]: [conn("c1", "ops@company.cm")] } },
    );
    const composer = await screen.findByTestId("composer");
    expect(composer).toHaveAttribute("data-to", "client@maersk.cm");
    expect(composer).toHaveAttribute("data-entity", "transit_order:to-1");
  });

  it("A DISCARDED DRAFT IS NOT A SENT ONE: callers record an email as sent on onSent", async () => {
    const onSent = vi.fn();
    const onDiscarded = vi.fn();
    const onClose = vi.fn();
    renderScreen(<NewMessageDialog open onClose={onClose} onSent={onSent} onDiscarded={onDiscarded} />, {
      routes: { [MINE]: [conn("c1", "ops@example.test")] },
    });
    await userEvent.click(await screen.findByRole("button", { name: "probe discard" }));
    expect(onDiscarded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSent).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "probe send" }));
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  /** Owner and CEO, 26/12/2026: From, then "Attach to an Existing Conversation" (MAIL-1). */
  describe("attached to an existing conversation", () => {
    const TWO = [conn("c1", "ops@company.cm", { is_default: true }), conn("c2", "sales@company.cm", { kind: "SHARED", access_role: "AGENT" })];
    const talk = {
      conversation_id: "t1", subject: "Rates for three pumps", reply_subject: "Re: Rates for three pumps", connection_id: "c1", mailbox: "ops@company.cm",
      with: "Ama", participants: ["ama@client.test"], to: ["ama@client.test"], cc: [], preview: null, last_message_at: "2026-12-20T09:00:00Z",
    };

    it("finds it in the mailbox of From, this record's first, and another From takes it off", async () => {
      const asked: string[] = [];
      renderScreen(<NewMessageDialog open onClose={() => {}} entityRef="lead:l1" conversationRefs={["client:k1"]} />, {
        routes: { [MINE]: TWO, "/mail/conversations": (path: string) => { asked.push(path); return [talk]; } },
      });
      const composer = await screen.findByTestId("composer");
      expect(composer).toHaveAttribute("data-attach", "off");
      await userEvent.click(screen.getByRole("checkbox", { name: "Attach to an Existing Conversation" }));
      expect(composer).toHaveAttribute("data-attach", "none");
      await userEvent.click(screen.getByLabelText(/^Conversation/));
      await userEvent.click(await screen.findByText("Rates for three pumps"));
      expect(composer).toHaveAttribute("data-attach", "t1");
      expect(asked[0]).toContain("ref=lead%3Al1%2Cclient%3Ak1&mailbox=c1");

      await choose(screen.getByLabelText("From"), /sales@company\.cm/);
      expect(screen.getByTestId("composer")).toHaveAttribute("data-attach", "none");
      expect(screen.getByText(/is in ops@company\.cm, so it was taken off/)).toBeInTheDocument();
    });

    it("a draft kept in one opens on it; a kept reply is not asked", async () => {
      const kept = { email_draft_id: "d1", email_connection_id: "c1", email_thread_id: "t1", to_address: ["ama@client.test"], cc_address: [], bcc_address: [], subject: "Re: Rates for three pumps" };
      const first = renderScreen(<NewMessageDialog open onClose={() => {}} draft={{ ...kept, kind: "NEW" } as never} />, { routes: { [MINE]: TWO } });
      expect(await screen.findByTestId("composer")).toHaveAttribute("data-attach", "t1");
      expect(screen.getByRole("checkbox", { name: "Attach to an Existing Conversation" })).toBeChecked();
      first.unmount();
      renderScreen(<NewMessageDialog open onClose={() => {}} draft={{ ...kept, kind: "REPLY" } as never} />, { routes: { [MINE]: TWO } });
      expect(await screen.findByTestId("composer")).toHaveAttribute("data-thread", "t1");
      expect(screen.queryByRole("checkbox", { name: "Attach to an Existing Conversation" })).not.toBeInTheDocument();
    });
  });
});
