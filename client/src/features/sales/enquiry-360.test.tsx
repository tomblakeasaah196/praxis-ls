/**
 * General Enquiries and the page of one message (APP-51).
 *
 * The list: no button on a row, totals that add up and filter, a row that opens.
 * The page: one next step for this reader, each step asks first, and opening a
 * message marks it read for whoever may answer it, once.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { Route, Routes, useLocation } from "react-router-dom";
import { rowOffers } from "@/test/register-row";
import { apiClientMock, authContextMock, fixtures, pageOf, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { setLang } from "@/lib/i18n";

const calls = vi.hoisted(() => [] as { path: string; method: string; body: unknown }[]);
vi.mock("@/lib/api-client", async () => {
  const real = await apiClientMock();
  return {
    ...real,
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method && init.method !== "GET") calls.push({ path, method: init.method, body: init.body });
      return real.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { EnquiriesPage } from "./enquiries";
import { Enquiry360Page } from "./enquiry-360";

const ID = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const ENQUIRY = {
  contact_enquiry_id: ID, public_ref: "MSG-8Z2GQS82", status: "READ", enquiry_type: "GENERAL_ENQUIRY", name: "Amina Bello", company_name: "Example Trading",
  email: "amina@example.test", phone: "+237 600 00 00 00", subject: "Two containers", message: "Can you clear two containers?", source: "WEBSITE",
  created_at: "2026-12-22T09:00:00Z", origin_page: "/contact", inbox_notified_at: "2026-12-22T09:00:05Z", internal_notes: null, lead_id: null, responses: [], attachments: [],
};

const Where = () => {
  const at = useLocation();
  return <output data-testid="at">{at.pathname + at.search}</output>;
};
const at = () => screen.getByTestId("at").textContent;
function show(path: string, { actions = ["view", "edit"], row = {}, routes = {} }: { actions?: string[]; row?: object; routes?: object } = {}) {
  const access = { modules: ["MOD-25", "MOD-20"], actions: { "MOD-25": actions, "MOD-20": ["view"] }, groups: [], byGroup: {}, isCeo: false, version: "1" } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <Routes>
        <Route path="/sales/enquiries" element={<EnquiriesPage />} />
        <Route path="/sales/enquiries/:enquiryId" element={<Enquiry360Page />} />
      </Routes>
      <Where />
    </ShellContext.Provider>,
    { path, routes: { [`/intake/enquiries/${ID}`]: { ...ENQUIRY, ...row }, ...routes } },
  );
}
const PAGE = `/sales/enquiries/${ID}`;
const button = (name: string) => screen.findByRole("button", { name });
const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await button("Enquiry actions"));
  await user.click(await screen.findByRole("menuitem", { name }));
};
const road = () => [...document.querySelectorAll('ol:has([aria-current="step"]) > li')].map((li) => li.textContent);
const sent = (step: string) => calls.find((c) => c.path === `/intake/enquiries/${ID}${step}`)?.body;

beforeEach(() => {
  calls.length = 0;
  fixtures.current = { routes: {} };
  setLang("en");
});

describe("where a message is on its road", () => {
  const step = () => document.querySelector('[aria-current="step"]')?.textContent;
  it.each([
    ["READ", {}, "Read", ["New", "Read", "Responded", "Closed"]],
    ["RESPONDED", { responded_at: "2026-12-23T09:00:00Z" }, "Responded", ["New", "Read", "Responded", "Closed"]],
    ["CLOSED", { responded_at: "2026-12-23T09:00:00Z" }, "Closed", ["New", "Read", "Responded", "Closed"]],
    // Nobody answered it: the road does not say somebody did.
    ["CLOSED", {}, "Closed", ["New", "Read", "Closed"]],
  ])("%s %o", async (status, row, at, steps) => {
    show(PAGE, { row: { status, ...row } });
    await screen.findByText("What Was Written");
    expect(step()).toBe(at);
    expect(road()).toEqual(steps);
  });
});

describe("the list", () => {
  const LIST = { "/intake/enquiries": pageOf([ENQUIRY], { all: 6, new: 3, read: 1, responded: 2, closed: 0 }) };

  it("has no button on its rows, and a row opens the message", async () => {
    const user = userEvent.setup();
    show("/sales/enquiries", { routes: LIST });
    const { open, buttons } = await rowOffers("Two containers");
    expect(buttons).toEqual([]);
    await user.click(open);
    expect(at()).toBe(PAGE);
  });

  it("keeps the pressed total, the type and the search in the address", async () => {
    const user = userEvent.setup();
    show("/sales/enquiries", { routes: LIST });
    await user.click(await screen.findByRole("button", { name: /New \(Unread\)/ }));
    expect(at()).toBe("/sales/enquiries?status=NEW");
    await user.type(screen.getByRole("searchbox"), "ben");
    await waitFor(() => expect(at()).toContain("q=ben"));
  });

  it("opens the message a link of before its page existed names", async () => {
    show(`/sales/enquiries?focus=${ID}`, { routes: LIST });
    await waitFor(() => expect(at()).toBe(PAGE));
  });
});

describe("the page", () => {
  it("shows what was written and by whom, and has no accessibility fault", async () => {
    const { container } = show(PAGE);
    expect(await screen.findByRole("heading", { name: "Two containers" })).toBeInTheDocument();
    expect(screen.getByText("Can you clear two containers?")).toBeInTheDocument();
    expect(screen.getByText("MSG-8Z2GQS82")).toBeInTheDocument();
    expect(screen.getByText("Nobody has answered it yet. Reply by email and it is marked as responded.")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("marks a new one read once, for whoever may answer it", async () => {
    show(PAGE, { row: { status: "NEW" } });
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith("/read"))).toHaveLength(1));
  });

  it("offers a reader without the right to act nothing, and marks nothing", async () => {
    show(PAGE, { actions: ["view"], row: { status: "NEW" } });
    await screen.findByRole("heading", { name: "Two containers" });
    for (const name of ["Reply by Email", "Type and Notes", "Enquiry actions"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("answers by email, and keeps what was typed when the email is refused", async () => {
    const user = userEvent.setup();
    let refuse = true;
    show(PAGE, {
      routes: {
        [`/intake/enquiries/${ID}/respond`]: () => {
          return refuse ? { __error: { status: 502, message: "The mail server refused the address." } } : {};
        },
        [`/intake/enquiries/${ID}/reply-window`]: {
          subject: "Re: Two containers", conversation: { suggested: null },
          from: { mailboxes: [], company: "support@forwarder.test", selected: null },
        },
      },
    });
    await user.click(await button("Reply by Email"));
    const box = within(await screen.findByRole("dialog"));
    expect(await box.findByRole("textbox", { name: "Subject" })).toHaveValue("Re: Two containers");
    await user.type(box.getByLabelText(/^Message/), "Yes, we can.");
    await user.click(box.getByRole("button", { name: "Send Reply" }));
    expect(await box.findByText(/refused the address/)).toBeInTheDocument();
    expect(box.getByLabelText(/^Message/)).toHaveValue("Yes, we can.");
    refuse = false;
    await user.click(box.getByRole("button", { name: "Send Reply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("/respond")).toEqual({ body: "Yes, we can." });
  });

  it("raises a lead and closes it only once asked", async () => {
    const user = userEvent.setup();
    show(PAGE);
    await button("Reply by Email");
    await pick(user, "Raise Lead");
    expect(calls).toEqual([]);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Raise Lead" }));
    await waitFor(() => expect(sent("/triage")).toEqual({ to_lead: true }));

    await pick(user, "Close Enquiry");
    const box = within(await screen.findByRole("dialog"));
    expect(box.getByText(/Nobody has answered it by email/)).toBeInTheDocument();
    await user.click(box.getByRole("button", { name: "Close Enquiry" }));
    await waitFor(() => expect(sent("/transition")).toEqual({ to: "CLOSED" }));
  });

  it("names the company already on file before the message is attached to it", async () => {
    const user = userEvent.setup();
    show(PAGE, { row: { status: "RESPONDED", responded_at: "2026-12-23T09:00:00Z" }, routes: { "/leads/duplicates": { exact: [{ lead_id: LEAD, client_id: null, company_name: "Example Trading Ltd", is_client: true, matched_on: ["email"], exact: true }], similar: [] } } });
    // Answered: making something of it is what is left.
    await user.click(await button("Attach to This Company"));
    expect(await screen.findByRole("dialog", { name: "Attach It to Example Trading Ltd?" })).toBeInTheDocument();
  });

  it("answered and with its lead, it is put away, and can still be answered again", async () => {
    const user = userEvent.setup();
    show(PAGE, { row: { status: "RESPONDED", lead_id: LEAD, responses: [{ contact_enquiry_response_id: "r1", send_status: "FAILED", to_address: "amina@example.test", body: "Yes.", error: "Mailbox full", created_at: "2026-12-23T09:00:00Z" }] } });
    expect(await button("Close Enquiry")).toBeInTheDocument();
    expect(screen.getByText("Mailbox full")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Lead/ })).toHaveAttribute("href", `/sales/leads/${LEAD}`);
    await pick(user, "Reply Again");
    expect(await screen.findByRole("dialog", { name: /Reply by Email/ })).toBeInTheDocument();
  });

  it("one sent without an address says so, and offers no reply", async () => {
    show(PAGE, { row: { email: null } });
    expect(await screen.findByText(/there is nowhere to reply to/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reply by Email" })).toBeNull();
    expect(screen.getByRole("button", { name: "Raise Lead" })).toBeInTheDocument();
  });

  it("closed, it is opened again and nothing else", async () => {
    const user = userEvent.setup();
    show(PAGE, { row: { status: "CLOSED" } });
    await user.click(await button("Reopen"));
    expect(screen.queryByRole("button", { name: "Type and Notes" })).toBeNull();
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(sent("/transition")).toEqual({ to: "READ" }));
  });

  it("is read in French", async () => {
    setLang("fr");
    show(PAGE);
    expect(await button("Répondre par e-mail")).toBeInTheDocument();
  });
});
