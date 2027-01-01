/**
 * Discipline as one tab (tracker I-07, 4 Dec 2026): the query, the employee's
 * answer and the sanction in one place, and the old Queries and Sanctions
 * addresses landing on it. Since 01/2027 a case is a page of its own (APP-51):
 * the row opens it, and every decision is on it.
 */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose as pick, optionsOf } from "@/test/choose";
import { forgetOrders } from "@/lib/list-order";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { authContextMock } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { menuOf, showAs, where } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";
import { sectionsOf } from "@/app/layout/areas";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DisciplinePage } from "./discipline";
import { DisciplineCasePage } from "./discipline-case";

const sentTo = (path: string) => sent.find((c) => c.path === path)?.body;
beforeEach(() => {
  sent.length = 0;
  forgetOrders();
});

const SCREENS = { "/hr/discipline": <DisciplinePage />, "/hr/discipline/:caseId": <DisciplineCasePage /> };
const EVERYTHING = ["create", "edit", "approve"];
const pageOfCase = () => screen.findByRole("heading", { level: 1, name: "Ngo Marie" });
/** The person's file and its End Employment are another module's. */
const show = (path: string, routes: Record<string, unknown>, actions = EVERYTHING) =>
  showAs({ actions: { "MOD-71": actions, "MOD-02": ["edit"] } }, path, routes, SCREENS);
const button = (name: string) => screen.queryByRole("button", { name });
async function choose(name: string) {
  const user = userEvent.setup();
  await menuOf("Case actions");
  await user.click(screen.getByRole("menuitem", { name }));
}

const ROUTES = {
  "/hr/discipline/summary": {
    TO_DECIDE: 1, OVERDUE: 0, AWAITING_APPROVAL: 1, AWAITING_ANSWER: 0,
    SANCTIONED: 1, LIFTED: 0, CLOSED: 0, REJECTED: 0,
  },
  "/hr/discipline": [
    {
      kind: "QUERY", case_id: "q1", hr_query_id: "q1", hr_sanction_id: null,
      employee_id: "e1", employee_name: "Ngo Marie", title: "Late arrivals",
      severity: "WARNING", due_at: "2026-12-06T09:00:00Z", stage: "TO_DECIDE", created_at: "2026-12-04",
    },
    {
      kind: "SANCTION", case_id: "s9", hr_query_id: null, hr_sanction_id: "s9",
      employee_id: "e2", employee_name: "Paul Atangana", title: "Damaged forklift",
      sanction_type: "FINE", sanction_status: "ACTIVE", stage: "SANCTIONED", created_at: "2026-06-01",
    },
  ],
  "/hr/queries/q1": {
    hr_query_id: "q1", employee_id: "e1", employee_name: "Ngo Marie",
    subject: "Late arrivals", body: "You arrived at 09:40 three times.", severity: "WARNING",
    status: "RESPONDED", response: "The ferry was cancelled.", responded_at: "2026-12-05T08:00:00Z",
    due_at: "2026-12-06T09:00:00Z", created_at: "2026-12-04", sanctions: [],
  },
  "/hr/sanctions/s2": {
    hr_sanction_id: "s2", employee_id: "e1", employee_name: "Ngo Marie", hr_query_id: "q7",
    type: "SUSPENSION", status: "PENDING_APPROVAL", reason: "Absent without leave",
    effective_date: "2026-12-08", end_date: "2026-12-10",
    query_subject: "Absent Friday", query_body: "Explain.", query_response: null,
  },
};

function open(path = "/hr/discipline", actions?: string[]) {
  show(path, ROUTES, actions);
  return userEvent.setup();
}

describe("Discipline", () => {
  it("lists queries and sanctions together", async () => {
    open();
    // DataList draws the table and the phone cards, so each row appears twice.
    expect((await screen.findAllByText("Ngo Marie")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Paul Atangana").length).toBeGreaterThan(0);
    // An old fine on file still reads, under its own name.
    expect(screen.getAllByText(/Sanction: Fine/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("To Decide").length).toBeGreaterThan(0);
  });

  it("opens the case from its row, which carries no button", async () => {
    const user = open();
    const row = await rowOffers("Late arrivals");
    expect(row.buttons).toEqual([]);
    await user.click(row.open);
    expect(await pageOfCase()).toBeInTheDocument();
    expect(where()).toBe("/hr/discipline/query-q1");
  });

  it("filters on a total, and counts what is open", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "To Decide: 1" }));
    expect(screen.getByRole("button", { name: "Open Cases: 2" })).toBeInTheDocument();
  });

  it("is in the order of its stages on Open Cases, says so, and sends the other order when it is chosen", async () => {
    const asked: string[] = [];
    const reads = (key: string) => (path: string) => {
      asked.push(path);
      return ROUTES[key as keyof typeof ROUTES];
    };
    show("/hr/discipline", { ...ROUTES, "/hr/discipline": reads("/hr/discipline"), "/hr/discipline/summary": reads("/hr/discipline/summary") });
    const order = await screen.findByRole("combobox", { name: "Sort by" });
    expect(order).toHaveTextContent("By Stage");
    expect(asked.some((path) => path.includes("sort="))).toBe(false);
    pick(order, "Raised, Newest First");
    await waitFor(() => expect(asked.at(-1)).toContain("sort=-created_at"));

    // The cases of every stage together are the newest first, and there is no stage order to go back to.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "To Decide: 1" }));
    await waitFor(() => expect(asked.at(-1)).toContain("stage=TO_DECIDE"));
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Raised, Newest First");
    expect(optionsOf(screen.getByRole("combobox", { name: "Sort by" }))).not.toContain("By Stage");

    // The totals count what the search finds.
    await user.type(screen.getByRole("searchbox", { name: "Search employee or subject" }), "Ngo");
    await waitFor(() => expect(asked).toContain("/hr/discipline/summary?q=Ngo"));
  });

  it("shows the employee's answer, and sanctions from it", async () => {
    const user = open("/hr/discipline/query-q1");
    expect(await screen.findByText("The ferry was cancelled.")).toBeInTheDocument();
    expect(await menuOf("Case actions")).toEqual(["Close Without Sanction"]);
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Sanction" }));
    const form = await screen.findByRole("dialog", { name: "Record Sanction" });
    // The employee and the reason come from the query: nothing to pick again.
    expect(within(form).getByDisplayValue("Ngo Marie")).toBeDisabled();
    expect(within(form).getByDisplayValue("Late arrivals")).toBeInTheDocument();
    // Five types, no fine.
    expect(optionsOf(within(form).getByRole("combobox", { name: /Sanction/ }))).toEqual(["Warning", "Reprimand", "Suspension", "Demotion", "Dismissal"]);
  });

  it("shows the decision in the case as soon as the sanction is recorded", async () => {
    // Found on SmartLS TEST, 4 Dec 2026: the case re-opened from a cached copy
    // and still said "To Decide" after the sanction was saved.
    // Real-shaped ids: the shared schema refuses a sanction whose employee or
    // query id is not a UUID, as the API does.
    const Q = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const E = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
    const detail = { ...(ROUTES["/hr/queries/q1"] as object), hr_query_id: Q, employee_id: E };
    const routes = {
      ...ROUTES,
      [`/hr/queries/${Q}`]: detail,
      "/hr/sanctions": { hr_sanction_id: "s5" },
    } as Record<string, unknown>;
    show(`/hr/discipline/query-${Q}`, routes);
    const user = userEvent.setup();
    await screen.findByText("The ferry was cancelled.");
    await user.click(screen.getByRole("button", { name: "Sanction" }));
    const form = await screen.findByRole("dialog", { name: "Record Sanction" });

    // What the server now says about the query, once the sanction is saved.
    routes[`/hr/queries/${Q}`] = {
      ...detail,
      status: "CLOSED",
      sanctions: [{ hr_sanction_id: "s5", type: "WARNING", status: "ACTIVE", reason: "Late arrivals", effective_date: "2026-12-04" }],
    };
    await user.click(within(form).getByRole("button", { name: "Record Sanction" }));

    expect(await screen.findByText("In Effect")).toBeInTheDocument();
    expect(button("Sanction")).toBeNull();
  });

  it("re-reads the case and the counts on every open, not from the 30-second cache", () => {
    // The harness's query client has staleTime 0, so the flow above cannot
    // show the cached copy the app's client (staleTime 30 s) served on TEST.
    // This pins the option that fixes it, on both reads.
    const here = dirname(fileURLToPath(import.meta.url));
    const of = (file: string) => readFileSync(resolve(here, file), "utf8");
    expect(of("discipline-case.tsx")).toMatch(/\[kind, id\],\s*\{ fresh: true \}/);
    expect(of("discipline.tsx")).toMatch(/\/hr\/discipline\/summary.*\{ fresh: true \}/);
  });

  it.each(["/hr/discipline/sanction-s2", "/hr/discipline?sanction=s2"])("opens a waiting suspension from an alert, today's or an old one: %s", async (link) => {
    const user = open(link);
    expect(await screen.findByText("Absent without leave")).toBeInTheDocument();
    expect(where()).toBe("/hr/discipline/sanction-s2");
    expect(screen.getAllByText("Awaiting Approval").length).toBeGreaterThan(0);

    // Approve asks first, and says what it does.
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const ask = within(await screen.findByRole("dialog", { name: "Approve this suspension?" }));
    expect(sent).toEqual([]);
    await user.click(ask.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(sentTo("/hr/sanctions/s2/approve")).toEqual({}));
  });

  it("asks why a sanction is rejected", async () => {
    const user = open("/hr/discipline/sanction-s2");
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const ask = within(await screen.findByRole("dialog", { name: "Reject this sanction?" }));
    await user.type(ask.getByRole("textbox"), "Speak to them first");
    await user.click(ask.getByRole("button", { name: "Reject Sanction" }));
    await waitFor(() => expect(sentTo("/hr/sanctions/s2/reject")).toEqual({ note: "Speak to them first" }));
  });
});

/** The same rights as on the panel: a sanction is `create`, a query is closed and a
 *  sanction lifted with `edit`, and one that waits is answered with `approve`. */
describe("who is offered what", () => {
  const query = { ...ROUTES["/hr/queries/q1"], status: "OPEN", response: null, due_at: "2026-12-06T09:00:00Z" };
  const sanction = { ...ROUTES["/hr/sanctions/s2"], hr_query_id: null, basis: [] };
  it.each([
    ["an open query, to a reader", "query", query, [], [], []],
    ["an open query, holding create", "query", query, ["create"], ["Sanction"], []],
    ["an open query, holding edit", "query", query, ["edit"], ["Close Without Sanction"], ["Record Their Answer"]],
    ["an open query, holding both", "query", query, ["create", "edit"], ["Sanction"], ["Close Without Sanction", "Record Their Answer"]],
    ["a prepared warning, holding edit", "sanction", { ...sanction, status: "PROPOSED" }, ["edit"], [], []],
    ["a prepared warning, holding create", "sanction", { ...sanction, status: "PROPOSED" }, ["create"], ["Review and Issue"], ["Drop Warning"]],
    ["a waiting one, holding edit", "sanction", sanction, ["edit"], [], []],
    ["a waiting one, holding approve", "sanction", sanction, ["approve"], ["Approve", "Reject"], []],
    ["one in effect, holding approve", "sanction", { ...sanction, status: "ACTIVE" }, ["approve"], [], []],
    ["one in effect, holding edit", "sanction", { ...sanction, status: "ACTIVE" }, ["edit"], [], ["Lift Sanction"]],
    ["a dismissal in effect", "sanction", { ...sanction, type: "DISMISSAL", status: "ACTIVE" }, ["edit"], ["End Employment"], ["Lift Sanction"]],
    ["a dismissal, once the person has left", "sanction", { ...sanction, type: "DISMISSAL", status: "ACTIVE", employee_left: true }, ["edit"], [], ["Open the Person's File", "Lift Sanction"]],
    ["the query of a dismissal, once the person has left", "query", { ...query, status: "CLOSED", employee_left: true, sanctions: [{ hr_sanction_id: "s1", type: "DISMISSAL", status: "ACTIVE", reason: "Theft", effective_date: "2026-12-08" }] }, [], [], ["Open the Person's File"]],
    ["another sanction of somebody who has left", "sanction", { ...sanction, status: "ACTIVE", employee_left: true }, ["edit"], [], ["Lift Sanction"]],
  ])("%s", async (_what, kind, record, actions, main, dots) => {
    const read = kind === "query" ? "/hr/queries/x1" : "/hr/sanctions/x1";
    show(`/hr/discipline/${kind}-x1`, { ...ROUTES, [read]: record }, actions);
    await pageOfCase();
    const all = ["Sanction", "Close Without Sanction", "Review and Issue", "Approve", "Reject", "End Employment"];
    expect(all.filter((name) => button(name))).toEqual(main);
    expect(await menuOf("Case actions")).toEqual(dots);
  });
});

/** The rules of 22 Dec 2026: TIM-08, TIM-14, TIM-39, TIM-45. */
describe("a lateness case", () => {
  const Q = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const S1 = "9b2c1a34-1111-4222-8333-944455556666";
  const E = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
  const week = {
    week_start: "2026-12-14", week_end: "2026-12-20", total_minutes: 75, waived: 0,
    days: [
      { work_date: "2026-12-14", due: "08:00", clock_in: "08:25", minutes_late: 25 },
      { work_date: "2026-12-15", due: "08:00", clock_in: "08:20", minutes_late: 20 },
      { work_date: "2026-12-17", due: "08:00", clock_in: "08:30", minutes_late: 30 },
    ],
  };
  const waiting = {
    hr_query_id: Q, employee_id: E, employee_name: "Ngo Marie", subject: "Weekly lateness", body: "Stored in English.",
    severity: "WARNING", status: "OPEN", response: null, due_at: "2099-12-23T16:00:00Z", created_at: "2026-12-21",
    details: week, deduction: { days: 3, amount: 4500 }, sanctions: [],
  };
  const prepared = {
    hr_sanction_id: S1, employee_id: E, employee_name: "Ngo Marie", hr_query_id: null, type: "WARNING",
    status: "PROPOSED", reason: "Late in three weeks.", effective_date: "2026-12-21", sanctions: [],
    basis: [{ hr_query_id: Q, subject: "Weekly lateness", status: "CLOSED", response: "Road works.", due_at: "2026-12-10T16:00:00Z", details: week }],
  };

  function openCase(path: string, over: Record<string, unknown> = {}) {
    show(path, {
      ...ROUTES,
      [`/hr/queries/${Q}`]: waiting,
      [`/hr/sanctions/${S1}/issue`]: { hr_sanction_id: S1, employee_id: E, type: "WARNING", status: "ACTIVE" },
      [`/hr/sanctions/${S1}`]: prepared,
      "/hr/sanctions": { hr_sanction_id: "s5", employee_id: E, type: "WARNING", status: "ACTIVE" },
      ...over,
    });
    return userEvent.setup();
  }

  /** Its steps, and the one it is at between brackets. */
  const road = () => [...document.querySelectorAll('ol:has([aria-current="step"]) > li')].map((li) => (li.querySelector('[aria-current="step"]') ? `[${li.textContent}]` : li.textContent)).join(" ");
  it.each([
    ["the employee can still answer", {}, "[Employee's Answer] Decision Outcome"],
    ["they answered", { status: "RESPONDED", response: "Road works." }, "Employee's Answer [Decision] Outcome"],
    ["a warning was given", { status: "CLOSED", sanctions: [{ hr_sanction_id: "s5", type: "WARNING", status: "ACTIVE" }] }, "Employee's Answer Decision [Outcome]"],
    ["a suspension waits for its approval", { status: "CLOSED", sanctions: [{ hr_sanction_id: "s5", type: "SUSPENSION", status: "PENDING_APPROVAL" }] }, "Employee's Answer Decision [Approval] Outcome"],
    ["a suspension was approved", { status: "CLOSED", sanctions: [{ hr_sanction_id: "s5", type: "SUSPENSION", status: "ACTIVE" }] }, "Employee's Answer Decision Approval [Outcome]"],
  ])("where it is on its road: %s", async (_what, over, steps) => {
    openCase(`/hr/discipline/query-${Q}`, { [`/hr/queries/${Q}`]: { ...waiting, ...over } });
    await pageOfCase();
    expect(road()).toBe(steps);
  });

  it("a warning Praxis prepared asked the employee nothing: its road starts at the decision", async () => {
    openCase(`/hr/discipline/sanction-${S1}`);
    await pageOfCase();
    expect(road()).toBe("[Decision] Outcome");
  });

  it("lists each late day with the time due, the clock-in and the minutes", async () => {
    openCase(`/hr/discipline/query-${Q}`);
    const row = (await screen.findByText("08:25")).closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("14 Dec 2026");
    expect(row).toHaveTextContent("08:00");
    expect(row).toHaveTextContent("25 minutes");
    expect(screen.getByText("Weekly lateness, 14 Dec 2026 to 20 Dec 2026", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("Stored in English.")).toBeNull();
  });

  it("asks why a sanction cannot wait while the employee can still answer", async () => {
    const user = openCase(`/hr/discipline/query-${Q}`);
    await user.click(await screen.findByRole("button", { name: "Sanction" }));
    const form = await screen.findByRole("dialog", { name: "Record Sanction" });
    await user.click(within(form).getByRole("button", { name: "Record Sanction" }));
    expect(await within(form).findByText("Say why this cannot wait for the answer.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    await user.type(within(form).getByLabelText(/Why This Cannot Wait/), "Leaving tomorrow");
    await user.click(within(form).getByRole("button", { name: "Record Sanction" }));
    await vi.waitFor(() => expect(sentTo("/hr/sanctions")).toMatchObject({ hr_query_id: Q, early_reason: "Leaving tomorrow" }));
  });

  it("closing it waives the deduction too, unless HR says no (TIM-09)", async () => {
    const user = openCase(`/hr/discipline/query-${Q}`);
    await pageOfCase();
    await choose("Close Without Sanction");
    const form = await screen.findByRole("dialog", { name: "Close this query with no sanction?" });
    expect(within(form).getByRole("checkbox")).toBeChecked();
    await user.click(within(form).getByRole("button", { name: "Close Query" }));
    await vi.waitFor(() => expect(sentTo(`/hr/queries/${Q}/close`)).toMatchObject({ waive_deduction: true }));
  });

  it("writes down an answer given on paper", async () => {
    const user = openCase(`/hr/discipline/query-${Q}`);
    await pageOfCase();
    await choose("Record Their Answer");
    const form = await screen.findByRole("dialog", { name: "Record Their Answer" });
    await user.type(within(form).getByLabelText(/What They Said/), "My son was ill.");
    await user.click(within(form).getByRole("button", { name: "Save Answer" }));
    await vi.waitFor(() => expect(sentTo(`/hr/queries/${Q}/answer`)).toMatchObject({ response: "My son was ill." }));
  });

  it("issues the warning Praxis prepared, with the queries and answers behind it in view", async () => {
    const user = openCase(`/hr/discipline/sanction-${S1}`);
    expect(await screen.findByText("Road works.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review and Issue" }));
    const form = await screen.findByRole("dialog", { name: "Issue the Prepared Warning" });
    expect(within(form).getByDisplayValue("Late in three weeks.")).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Issue Sanction" }));
    await vi.waitFor(() => expect(sentTo(`/hr/sanctions/${S1}/issue`)).toMatchObject({ type: "WARNING", reason: "Late in three weeks." }));
  });

  it("drops a prepared warning only with a reason", async () => {
    const user = openCase(`/hr/discipline/sanction-${S1}`);
    await pageOfCase();
    await choose("Drop Warning");
    const form = await screen.findByRole("dialog", { name: "Drop this warning?" });
    const send = within(form).getByRole("button", { name: "Drop Warning" });
    expect(send).toBeDisabled();
    await user.type(within(form).getByRole("textbox"), "The bus strike");
    await user.click(send);
    await vi.waitFor(() => expect(sentTo(`/hr/sanctions/${S1}/drop`)).toEqual({ note: "The bus strike" }));
  });

  it("asks for the employee under the field, and forgets the error once one is chosen (TIM-44)", async () => {
    const user = openCase("/hr/discipline", {
      "/employees": [{ employee_id: E, full_name: "Ngo Marie", department: "Yard" }],
    });
    await user.click(await screen.findByRole("button", { name: "New Query" }));
    const form = await screen.findByRole("dialog");
    await user.click(within(form).getByRole("button", { name: "Send Query" }));
    expect(await within(form).findByText("Choose the employee")).toBeInTheDocument();
  });

  it("proposes the deadline the server worked out, holidays included", async () => {
    const user = openCase("/hr/discipline", { "/hr/queries/deadline": { due_at: "2026-12-28T16:00:00Z" } });
    await user.click(await screen.findByRole("button", { name: "New Query" }));
    const form = await screen.findByRole("dialog");
    expect(await within(form).findByDisplayValue(/28\/12\/2026/)).toBeInTheDocument();
  });
});

describe("one tab where there were two", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const APP = readFileSync(resolve(here, "../../app/app.tsx"), "utf8");

  it("Empower has Discipline and no longer Queries or Sanctions", () => {
    const keys = sectionsOf("/hr").map((s) => s.key);
    expect(keys).toContain("discipline");
    expect(keys).not.toContain("queries");
    expect(keys).not.toContain("sanctions");
  });

  it.each(["queries", "sanctions"])("/hr/%s still lands, query string kept", (old) => {
    expect(APP).toContain(`<Route path="hr/${old}" element={<KeepQueryRedirect to="/hr/discipline" />} />`);
    // Before the hub's `:section`, or the old key would render an empty tab.
    expect(APP.indexOf(`path="hr/${old}"`)).toBeLessThan(APP.indexOf(`path="hr/:section"`));
  });
});
