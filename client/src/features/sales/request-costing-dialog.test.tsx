/**
 * Request Costing (CST-01, CST-03, CST-06).
 *
 *   KEPT      the lead page rebuilds the list of requests on every background
 *             refresh. What was typed in the open form survives it, on screen
 *             AND in what is sent: a colleague picked before a refresh was once
 *             saved as nobody.
 *   NOBODY    when nobody on the Operations team can price, the form says so
 *             before it is sent and asks for a person.
 *   MARKED    a required field left empty is marked where it is and focused,
 *             instead of a sentence out of sight and a button that looks dead.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";
import * as React from "react";
import { choose, untilOffered } from "@/test/choose";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method || "GET", body: (o.body || {}) as Record<string, unknown> });
    const bare = path.split("?")[0];
    const key = Object.keys(routes.current).filter((k) => bare === k).pop();
    return key ? routes.current[key] : [];
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (p: string) => ({ data: await tenant(p), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { RequestCostingDialog } from "./request-costing-dialog";
import type { RequestCard } from "@/lib/lead-api";

const Q1 = "11111111-1111-4111-8111-111111111111";
const Q2 = "22222222-2222-4222-8222-222222222222";
const AMA = "33333333-3333-4333-8333-333333333333";
const BEN = "44444444-4444-4444-8444-444444444444";

const cards = (): RequestCard[] => [
  { quote_request_id: Q1, public_ref: "SQ-1", stage: "NEW" },
  { quote_request_id: Q2, public_ref: "SQ-2", stage: "NEW" },
];

const field = (key: string, label: string, is_required = false) => ({
  key, label, data_type: "TEXT", is_required, width: "HALF", options: null, column_name: null, ref_kind: null,
});
const FORM = {
  form: { groups: [{ code: "g", label: "Cargo", fields: [field("commodity", "Commodity", true), field("marks", "Marks")] }] },
  values: { marks: "AB" },
};
const TEAM = { officers: [{ user_id: BEN, name: "Ben Ops" }], team_empty: false, can_grant: [] };

/** A background refresh, as the page behind the dialog has it: nothing is clicked. */
let rerenderParent: () => void = () => {};
const refresh = () => act(() => rerenderParent());

/** A parent like the lead page: every render hands the dialog a NEW array. */
function Parent({ onSaved = () => {}, requestId = Q1 }: { onSaved?: () => void; requestId?: string }) {
  const [n, bump] = React.useReducer((x: number) => x + 1, 0);
  rerenderParent = bump;
  return (
    <>
      <span data-testid="renders">{n}</span>
      <RequestCostingDialog open requests={cards()} initialRequestId={requestId} onClose={() => {}} onSaved={onSaved} />
    </>
  );
}
const sent = () => calls.filter((c) => c.method === "POST" && c.path === "/costing-requests");
/** Who prices it. The team's people arrive after the form is drawn. */
const sendTo = () => screen.getByRole("combobox", { name: /Send To/ });
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send to Operations" }));

beforeEach(() => {
  calls.length = 0;
  routes.current = {
    "/costing-requests/who-can-price": TEAM,
    "/costing-requests/file-form": FORM,
    "/users": [{ user_id: AMA, full_name: "Ama Sales" }],
    "/costing-requests": { costing_request_id: "cr1" },
  };
});

async function fillIn() {
  fireEvent.change(await screen.findByLabelText(/^Commodity/), { target: { value: "Cement" } });
  fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Client needs it Friday" } });
  await untilOffered(sendTo(), "Ben Ops");
  choose(sendTo(), "Ben Ops");
  fireEvent.change(screen.getByLabelText(/^Needed By/), { target: { value: "05/01/2027 10:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Also Tell" }));
  fireEvent.mouseDown(await screen.findByRole("option", { name: "Ama Sales" }));
  expect(await screen.findByRole("button", { name: "Remove Ama Sales" })).toBeInTheDocument();
}

describe("what was typed stays (CST-01)", () => {
  it("survives the parent rebuilding its list, on screen and in what is sent", async () => {
    const onSaved = vi.fn();
    renderScreen(<Parent onSaved={onSaved} />);
    await fillIn();
    refresh();
    refresh();
    expect(screen.getByTestId("renders")).toHaveTextContent("2");

    expect(screen.getByLabelText("Note")).toHaveValue("Client needs it Friday");
    expect(screen.getByLabelText(/^Commodity/)).toHaveValue("Cement");
    expect(screen.getByLabelText(/^Needed By/)).toHaveValue("05/01/2027 10:30");
    expect(sendTo()).toHaveTextContent("Ben Ops");
    expect(screen.getByRole("button", { name: "Remove Ama Sales" })).toBeInTheDocument();

    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0].body).toMatchObject({
      quote_request_id: Q1,
      due_at: "2027-01-05T10:30",
      assigned_to: BEN,
      watcher_ids: [AMA],
      note: "Client needs it Friday",
      file_details: { commodity: "Cement", marks: "AB" },
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("starts empty the next time it is opened", async () => {
    let show: (open: boolean) => void = () => {};
    function Toggle() {
      const [open, setOpen] = React.useState(true);
      show = setOpen;
      return <RequestCostingDialog open={open} requests={cards()} initialRequestId={Q1} onClose={() => {}} onSaved={() => {}} />;
    }
    renderScreen(<Toggle />);
    fireEvent.change(await screen.findByLabelText("Note"), { target: { value: "Old note" } });
    fireEvent.change(await screen.findByLabelText(/^Commodity/), { target: { value: "Cement" } });
    act(() => show(false));
    await waitFor(() => expect(screen.queryByLabelText("Note")).toBeNull());
    act(() => show(true));
    expect(await screen.findByLabelText("Note")).toHaveValue("");
    expect(await screen.findByLabelText(/^Commodity/)).toHaveValue("");
  });
});

describe("it never goes to nobody (CST-03)", () => {
  it("says so before sending, and asks for a person", async () => {
    routes.current["/costing-requests/who-can-price"] = {
      officers: [{ user_id: BEN, name: "Ben Director" }],
      team_empty: true,
      can_grant: [{ user_id: BEN, name: "Ben Director" }],
    };
    renderScreen(<Parent />);
    expect(await screen.findByText("Nobody on the Operations team can price costings yet.")).toBeInTheDocument();
    expect(screen.getByText("Pick a person under Send To, or ask Ben Director to give someone that right.")).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText(/^Commodity/), { target: { value: "Cement" } });

    send();
    expect(await screen.findByText("Pick the person who prices it.")).toBeInTheDocument();
    expect(sendTo()).toHaveFocus();
    expect(sent()).toHaveLength(0);

    choose(sendTo(), BEN);
    expect(screen.queryByText("Pick the person who prices it.")).toBeNull();
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0].body.assigned_to).toBe(BEN);
  });

  it("names who can give the right when nobody at all can price", async () => {
    routes.current["/costing-requests/who-can-price"] = {
      officers: [], team_empty: true, can_grant: [{ user_id: AMA, name: "Ama Admin" }],
    };
    renderScreen(<Parent />);
    expect(await screen.findByText("Nobody can price a costing yet.")).toBeInTheDocument();
    expect(screen.getByText("Ask Ama Admin to give someone that right.")).toBeInTheDocument();
    send();
    await waitFor(() => expect(screen.getAllByText("Nobody can price a costing yet.")).toHaveLength(2));
    expect(sent()).toHaveLength(0);
  });

  it("says nothing of it when the team can price", async () => {
    renderScreen(<Parent />);
    await untilOffered(sendTo(), "Ben Ops");
    expect(screen.queryByText("Nobody on the Operations team can price costings yet.")).toBeNull();
    expect(sendTo()).toHaveTextContent("Operations");
  });
});

describe("a required field left empty (CST-06)", () => {
  it("is marked beside itself, brought into view and focused", async () => {
    const seen: Element[] = [];
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this);
    });
    const { container } = renderScreen(<Parent />);
    const commodity = await screen.findByLabelText(/^Commodity/);
    send();
    expect(await screen.findByText("Commodity is required.")).toBeInTheDocument();
    expect(commodity).toHaveAttribute("aria-invalid", "true");
    expect(commodity).toHaveFocus();
    expect(seen.some((el) => el.contains(commodity))).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in the marked fields.");
    expect(sent()).toHaveLength(0);
    expect(await axe(container)).toHaveNoViolations();

    fireEvent.change(commodity, { target: { value: "Cement" } });
    expect(screen.queryByText("Commodity is required.")).toBeNull();
    // Nothing is missing any more, so the line beside Send goes with the last mark (CST-05).
    expect(screen.queryByText("Fill in the marked fields.")).toBeNull();
    scroll.mockRestore();
  });

  it("asks which request when the company has more than one", async () => {
    renderScreen(<Parent requestId="" />);
    await untilOffered(sendTo(), "Ben Ops");
    send();
    expect(await screen.findByText("Pick the request to price.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Request/ })).toHaveFocus();
  });
});
