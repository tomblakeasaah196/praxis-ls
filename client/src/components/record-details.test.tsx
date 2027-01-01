/**
 * What a record says of itself (owner, 30/12/2026): created and by whom, last
 * changed and by whom, approved or posted, last activity, each with its age.
 *
 * The rule these tests hold first is who sees it: "this field is seen only by
 * those with approval rights on that module. Normal work or view do not see
 * these new fields". For the others nothing is drawn, and nothing is asked: the
 * server keeps every refusal as an attempt.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, apiError, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import i18n from "@/lib/i18n";
import type { RecordKind } from "@shared";

vi.mock("@/lib/api-client", async () => apiClientMock());

import { RecordDetails } from "./record-details";

const asked: string[] = [];
const FACTS = {
  created: { at: "2027-01-05T09:00:00Z", by: "JBS Praxis" },
  changed: { at: "2027-01-15T11:00:00Z", by: "Awa Nkemelu", outside: false },
  decided: null,
};

/** The rights of a reader: `{ "MOD-03": ["view"] }`. Null before they are known, "unsaid" from an answer kept by an older app. */
type Rights = Record<string, string[]> | "unsaid" | "CEO" | null;

function Reader({ rights, children }: { rights: Rights; children: React.ReactNode }) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-03"], groups: [], byGroup: {}, isCeo: rights === "CEO", version: "v", actions: typeof rights === "string" ? undefined : (rights ?? {}) } as never,
        ready: rights !== null,
        resolved: rights !== null,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {children}
    </ShellContext.Provider>
  );
}

const APPROVER = { "MOD-03": ["view", "approve"] };

function show(
  facts: RouteFixture = FACTS,
  { rights = APPROVER as Rights, kind = "client" as RecordKind | null, id = "c1" as string | null } = {},
) {
  return renderScreen(
    <Reader rights={rights}>
      <RecordDetails kind={kind} id={id} />
    </Reader>,
    { routes: { "/record-details": (path: string) => (asked.push(path), facts) } },
  );
}

const card = () => screen.findByTestId("record-details");
/** What stands beside a label: "Created" gives "05 Jan 2027 by JBS Praxis · 11 days ago". */
const beside = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
/** Long enough for a request that was going to leave to have left. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(50));

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2027-01-16T14:00:00Z"));
});
afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage("en");
});

describe("who sees it", () => {
  it.each([
    ["may only open the record", { "MOD-03": ["view"] }],
    ["creates and edits there, without approving", { "MOD-03": ["view", "create", "edit"] }],
    ["approves in another module", { "MOD-03": ["view", "edit"], "MOD-51": ["view", "approve"] }],
    ["has rights we do not know yet", null],
    ["has rights an older app did not say", "unsaid"],
  ] as [string, Rights][])("a reader who %s sees nothing, and nothing is asked", async (_who, rights) => {
    show(FACTS, { rights });
    await settle();
    expect(screen.queryByTestId("record-details")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("an approver of the module sees it", async () => {
    show();
    expect(within(await card()).getByRole("heading", { name: "Record Details" })).toBeInTheDocument();
    await waitFor(() => expect(beside("Created")).toBeTruthy());
    expect(asked).toEqual(["/record-details/client/c1"]);
  });

  it("the CEO sees it everywhere", async () => {
    show(FACTS, { rights: "CEO" });
    await waitFor(() => expect(beside("Created")).toBeTruthy());
  });

  it("each kind of record is asked in its own module", async () => {
    show(FACTS, { kind: "invoice", rights: { "MOD-03": ["view", "approve"], "MOD-51": ["view"] } });
    await settle();
    expect(asked).toEqual([]);
  });

  it("a right taken back since the page was opened: nothing, and no error", async () => {
    show(apiError(403, "You do not have the right to do this.", "PERMISSION_DENIED"));
    await waitFor(() => expect(asked).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("record-details")).toBeNull());
  });

  it("a paper that has no record of its own shows none", async () => {
    show(FACTS, { kind: null });
    await settle();
    expect(screen.queryByTestId("record-details")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("nothing is asked before the record is known", async () => {
    show(FACTS, { id: null });
    await settle();
    expect(asked).toEqual([]);
  });
});

describe("what it says", () => {
  it("the day, who, and how long ago", async () => {
    show();
    await waitFor(() => expect(beside("Created")).toBe("05 Jan 2027 by JBS Praxis · 11 days ago"));
    expect(beside("Updated")).toBe("15 Jan 2027 by Awa Nkemelu · yesterday");
    // Nobody approved or posted it, and it is not a client or a supplier.
    for (const label of ["Approved", "Posted", "Last Activity"]) expect(screen.queryByText(label)).toBeNull();
  });

  it("a day alone where nobody is known to have done it", async () => {
    show({ ...FACTS, created: { at: "2027-01-05T09:00:00Z", by: null } });
    await waitFor(() => expect(beside("Created")).toBe("05 Jan 2027 · 11 days ago"));
  });

  it("the app itself, for a record nobody entered by hand", async () => {
    show({ ...FACTS, created: { at: "2027-01-05T09:00:00Z", by: null, system: true } });
    await waitFor(() => expect(beside("Created")).toBe("05 Jan 2027 by System · 11 days ago"));
  });

  it("somebody who answered from a link, without a name we could be wrong about", async () => {
    show({ ...FACTS, changed: { at: "2027-01-16T13:35:00Z", by: null, outside: true } });
    await waitFor(() => expect(beside("Updated")).toBe("16 Jan 2027 by someone without a Praxis account · 25 minutes ago"));
  });

  it.each([
    ["APPROVED", "Approved"],
    ["POSTED", "Posted"],
  ])("%s: who did it, and when", async (says, label) => {
    show({ ...FACTS, decided: { says, at: "2027-01-13T08:00:00Z", by: "Paul Etoa" } });
    await waitFor(() => expect(beside(label)).toBe("13 Jan 2027 by Paul Etoa · 3 days ago"));
  });

  it.each([
    ["FILE", "operations file"],
    ["QUOTATION", "quotation"],
    ["INVOICE", "invoice"],
    ["PAYMENT", "payment"],
    ["MESSAGE", "message"],
    ["ORDER", "purchase order"],
  ])("the last activity of a client or supplier: %s", async (what, words) => {
    show({ ...FACTS, last_activity: { what, at: "2026-11-02" } });
    await waitFor(() => expect(beside("Last Activity")).toBe(`02 Nov 2026, ${words} · 2 months ago`));
  });

  it("says none was found only when every place was looked at", async () => {
    show({ ...FACTS, last_activity: null });
    await waitFor(() => expect(beside("Last Activity")).toBe("None yet"));
  });

  it("explains itself behind the ⓘ", async () => {
    show();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const hint = within(await card()).getByRole("button", { name: "About Record Details" });
    expect(hint).toHaveAccessibleDescription(/^Only people with approval rights here see this\./);
    await user.click(hint);
    expect(await screen.findByRole("dialog", { hidden: true })).toHaveTextContent("Opening the page does not count as an update.");
  });

  it("is in French for a French reader", async () => {
    await i18n.changeLanguage("fr");
    show({
      ...FACTS,
      changed: { at: "2027-01-16T13:35:00Z", by: null, outside: true },
      decided: { says: "APPROVED", at: "2027-01-13T08:00:00Z", by: "Paul Etoa" },
      last_activity: { what: "ORDER", at: "2026-12-10" },
    });
    expect(await screen.findByRole("heading", { name: "Détails de la fiche" })).toBeInTheDocument();
    await waitFor(() => expect(beside("Créé")).toBe("05 janv. 2027 par JBS Praxis · il y a 11 jours"));
    expect(beside("Mis à jour")).toBe("16 janv. 2027 par quelqu'un sans compte Praxis · il y a 25 minutes");
    expect(beside("Approuvé")).toBe("13 janv. 2027 par Paul Etoa · il y a 3 jours");
    expect(beside("Dernière activité")).toBe("10 déc. 2026, bon de commande · il y a 1 mois");
  });

  it("a record nothing is known of has no empty card", async () => {
    show({ created: null, changed: null, decided: null });
    await waitFor(() => expect(asked).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("record-details")).toBeNull());
  });
});

describe("reading it", () => {
  it("keeps its place while it is read", async () => {
    renderScreen(
      <Reader rights={APPROVER}>
        <RecordDetails kind="client" id="c1" />
      </Reader>,
      { pending: true },
    );
    expect(await card()).toHaveAttribute("aria-busy", "true");
  });

  it("a failed read says so, and can be tried again", async () => {
    let down = true;
    renderScreen(
      <Reader rights={APPROVER}>
        <RecordDetails kind="client" id="c1" />
      </Reader>,
      { routes: { "/record-details": () => (down ? apiError(500, "The server could not answer.") : FACTS) } },
    );
    const again = await screen.findByRole("button", { name: "Try Again" });
    expect(await card()).toHaveTextContent("The server could not answer.");
    down = false;
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(again);
    await waitFor(() => expect(beside("Created")).toBeTruthy());
  });

  it("asks for a code whole, whatever is in it", async () => {
    show(FACTS, { kind: "dict", id: "#D035", rights: { "MOD-05": ["view", "approve"] } });
    await waitFor(() => expect(asked).toEqual(["/record-details/dict/%23D035"]));
  });

  /** A page that reads its record, and opens another. */
  function open(first: { id: string; readWith?: unknown }) {
    let set: (next: { id: string; readWith?: unknown }) => void = () => {};
    function Page() {
      const [shown, setShown] = React.useState(first);
      set = setShown;
      return (
        <Reader rights={APPROVER}>
          <RecordDetails kind="client" id={shown.id} readWith={shown.readWith} />
        </Reader>
      );
    }
    renderScreen(<Page />, { routes: { "/record-details": (path: string) => (asked.push(path), FACTS) } });
    return (next: { id: string; readWith?: unknown }) => act(() => set(next));
  }

  it("is read again when the page reads its record again and it has changed", async () => {
    const show = open({ id: "c1" });
    await waitFor(() => expect(asked).toHaveLength(1));
    const record = { name: "One" };
    // The page's own first answer arrives: nothing has changed.
    await show({ id: "c1", readWith: record });
    await settle();
    expect(asked).toHaveLength(1);
    // Drawn again with the same record.
    await show({ id: "c1", readWith: record });
    await settle();
    expect(asked).toHaveLength(1);
    // Somebody saved a change on the page.
    await show({ id: "c1", readWith: { name: "Two" } });
    await waitFor(() => expect(asked).toHaveLength(2));
  });

  it("a page that reads its record in parts says each of them", async () => {
    const order = { status: "DRAFT" };
    const lines = [{ line: 1 }];
    const show = open({ id: "c1", readWith: [order, null] });
    await waitFor(() => expect(asked).toHaveLength(1));
    await show({ id: "c1", readWith: [order, lines] });
    await settle();
    expect(asked).toHaveLength(1);
    await show({ id: "c1", readWith: [order, [{ line: 1 }, { line: 2 }]] });
    await waitFor(() => expect(asked).toHaveLength(2));
  });

  it("another record is read once", async () => {
    const show = open({ id: "c1", readWith: { name: "One" } });
    await waitFor(() => expect(asked).toEqual(["/record-details/client/c1"]));
    await show({ id: "c2", readWith: { name: "Two" } });
    await waitFor(() => expect(asked).toHaveLength(2));
    await settle();
    expect(asked).toEqual(["/record-details/client/c1", "/record-details/client/c2"]);
  });
});
