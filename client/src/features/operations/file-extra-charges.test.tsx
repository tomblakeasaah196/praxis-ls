/**
 * The extra charges of an operations file (owner, 26/12/2026).
 *
 * 1. Nothing is typed to get a figure: the file already knows.
 * 2. Trying a date changes nothing until Save, and Save sends what the file keeps.
 * 3. A file that does not know enough says what it needs, and where to enter it.
 * 4. Only what was changed is sent, and a change made elsewhere shows at once.
 * 5. A number that cannot be is said on its box, and nothing is counted with it.
 * 6. The costing, the quotation and the PDF use what is saved: anything else is
 *    saved first, and only after asking.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { estimate } from "@/test/extra-charges";
import { aboutFreeDays, usualDays, type CostingPreview, type FileEstimate } from "@/lib/extra-charges";
import { money } from "@/lib/format";
import type { DossierOverview } from "@/lib/operations-api";

const net = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: Record<string, unknown> }[],
  answer: null as unknown,
  costing: null as unknown,
  may: ["view", "edit"],
}));
const went = vi.hoisted(() => ({ to: [] as string[] }));
vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useNavigate: () => (to: string) => went.to.push(to),
}));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const body = (o.body ?? {}) as Record<string, unknown>;
    net.calls.push({ path, method: o.method ?? "GET", body });
    if (path.endsWith("/costing")) return o.method === "POST" ? { how: (net.costing as CostingPreview).how, costing_id: "c-1" } : structuredClone(net.costing);
    if (path.endsWith("/quotation")) return { quotation_id: "q-1" };
    const now = structuredClone(net.answer) as FileEstimate;
    // As the server does: what is saved is what the file keeps from then on.
    if (o.method === "PUT") net.answer = { ...now, plan: { ...now.plan, ...body } };
    return structuredClone(net.answer);
  };
  return { ...actual, tenant, api: tenant };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock({ is_ceo: true }));
vi.mock("@/lib/route-access", async (original) => {
  const actual = await original<typeof import("@/lib/route-access")>();
  return { ...actual, useCan: () => (action: string) => net.may.includes(action) };
});

import { FileExtraCharges } from "./file-extra-charges";

const FILE = "55555555-5555-4555-8555-555555555555";
const header = { dossier_id: FILE, ref: "SL-1", status: "OPEN", client_name: "A Client" } as DossierOverview["dossier"];
const NOTHING = { zone: null, leave_on: null, return_days: null, discount_percent: null, free_port_days: null, free_empty_days: null };
const known: FileEstimate = {
  file: {
    dossier_id: FILE, ref: "SL-1", rate_provider_id: null, shipping_line: "Maersk", port_place_id: null, port_name: "Douala", port_country: "CM",
    place_delivery: "Bastos", arrived_on: "2026-12-01", free_port_days: null, free_empty_days: null, containers: [],
  },
  plan: NOTHING, editable: true, gate_out_passed: false, missing: [], result: estimate,
};
const onContainers = vi.fn();
const onChanged = vi.fn();
const tab = (stamp?: number) => <FileExtraCharges header={header} stamp={stamp} onContainers={onContainers} onChanged={onChanged} />;
const draw = () => renderScreen(tab());
/** The tab as the file's page holds it: `fileChanged` is what its Edit form does once saved. */
function drawInFile() {
  let changed = () => {};
  function Page() {
    const [stamp, setStamp] = React.useState(0);
    changed = () => setStamp((n) => n + 1);
    return tab(stamp);
  }
  renderScreen(<Page />);
  return { fileChanged: () => act(() => changed()) };
}
const asked = () => net.calls.filter((c) => c.method === "POST" && c.path.endsWith(FILE));
const saved = () => net.calls.filter((c) => c.method === "PUT");

beforeEach(() => {
  went.to.length = 0;
  net.calls.length = 0;
  net.answer = known;
  net.may = ["view", "edit"];
  vi.clearAllMocks();
});

describe("the extra charges of a file", () => {
  it("are there at once, from what the file knows", async () => {
    const { container } = draw();
    expect(await screen.findByText(money(estimate.today.total, "XAF"))).toBeVisible();
    expect(screen.getByText("Maersk")).toBeVisible();
    expect(screen.getByText("Bastos")).toBeVisible();
    expect(screen.getByLabelText(/^Free Time in Port/)).toHaveValue("");
    expect(screen.getByLabelText(/^Free Time in Port/)).toHaveAttribute("placeholder", String(estimate.free_time.standard[0].port));
    // Nothing is sent but the question itself: the server answers with what the file keeps.
    expect(asked()).toHaveLength(1);
    expect(asked()[0].body).toEqual({});
    expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("follow a date being tried, and keep it only on Save", async () => {
    const user = userEvent.setup();
    draw();
    const date = await screen.findByLabelText(/^Estimated Gate-Out/);
    await user.type(date, "05/01/2027");
    fireEvent.blur(date);
    await user.type(screen.getByLabelText(/^Free Time in Port/), "21");
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ leave_on: "2027-01-05", free_port_days: 21 }));
    expect(saved()).toHaveLength(0);

    await waitFor(() => expect(screen.getByRole("button", { name: "Save on the File" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save on the File" }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0].path).toBe(`/extra-charge-simulations/file/${FILE}`);
    // The other three are not sent: a copy would put back what somebody else has changed since.
    expect(saved()[0].body).toEqual({ leave_on: "2027-01-05", free_port_days: 21 });
    expect(await screen.findByText("Saved on the file.")).toBeVisible();
    expect(onChanged).toHaveBeenCalledOnce();
    // What was typed is now what the file keeps, and there is nothing left to save.
    expect(screen.getByLabelText(/^Free Time in Port/)).toHaveValue("21");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("say the fewest and the most days when the containers do not all pay the same", async () => {
    net.answer = { ...known, result: { ...estimate, charges: estimate.charges.map((c) => (c.code === "DEMURRAGE" ? { ...c, days: 24, least_days: 15 } : c)) } };
    draw();
    expect(await screen.findByRole("cell", { name: "15 to 24" })).toBeVisible();
  });

  it("show the free days of each kind of container, and say which is which", async () => {
    const standard = [{ kind: "DRY" as const, port: 11, empty: 4 }, { kind: "REEFER" as const, port: 2, empty: 2 }];
    net.answer = { ...known, result: { ...estimate, free_time: { ...estimate.free_time, standard } } };
    draw();
    expect(await screen.findByLabelText(/^Free Time in Port/)).toHaveAttribute("placeholder", "11 / 2");
    expect(screen.getByLabelText(/^Free Time for the Empty/)).toHaveAttribute("placeholder", "4 / 2");
    expect(aboutFreeDays(standard)).toContain("Dry: 11 days in port, 4 for the empty. Reefer: 2 days in port, 2 for the empty.");
    // Alike, there is nothing to tell apart.
    expect(usualDays([standard[0], { ...standard[0], kind: "SPECIAL" }], "port")).toBe("11");
    expect(aboutFreeDays([standard[0]])).not.toContain("Dry");
  });

  it("follow the file when it is changed while they are open, and keep what is being tried", async () => {
    const user = userEvent.setup();
    const { fileChanged } = drawInFile();
    await user.type(await screen.findByLabelText(/^Empty Back After/), "9");
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ return_days: 9 }));
    const before = asked().length;
    net.answer = { ...known, plan: { ...NOTHING, free_empty_days: 4 }, result: { ...estimate, today: { ...estimate.today, total: 12345 } } };
    fileChanged();
    expect(await screen.findByText(money(12345, "XAF"))).toBeVisible();
    expect(asked().length).toBeGreaterThan(before);
    expect(screen.getByLabelText(/^Free Time for the Empty/)).toHaveValue("4");
    expect(screen.getByLabelText(/^Empty Back After/)).toHaveValue("9");
  });

  it("refuse a number that cannot be, on its box, and count nothing with it", async () => {
    const user = userEvent.setup();
    draw();
    const free = await screen.findByLabelText(/^Free Time in Port/);
    await user.type(free, "40");
    await waitFor(() => expect(asked().at(-1)?.body).toMatchObject({ free_port_days: 40 }));
    const before = asked().length;
    await user.type(free, "0");
    expect(await screen.findByText("Enter a number of days, from 0 to 365.")).toBeVisible();
    expect(free).toBeInvalid();
    await new Promise((r) => setTimeout(r, 400));
    expect(asked()).toHaveLength(before);
    expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Update Costing" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(free).toHaveValue("");
    expect(free).toBeValid();

    await user.type(screen.getByLabelText(/^Estimated Discount/), "130");
    expect(await screen.findByText("Enter a percentage, from 0 to 100.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByLabelText(/^Estimated Discount/)).toHaveValue("");
  });

  it("go back to what the file keeps on Undo", async () => {
    const user = userEvent.setup();
    net.answer = { ...known, plan: { ...NOTHING, free_port_days: 14 } };
    draw();
    const free = await screen.findByLabelText(/^Free Time in Port/);
    expect(free).toHaveValue("14");
    await user.clear(free);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByLabelText(/^Free Time in Port/)).toHaveValue("14");
  });

  it("keep the estimated discount on the file, so that its PDF prints it", async () => {
    const user = userEvent.setup();
    draw();
    await user.type(await screen.findByLabelText(/^Estimated Discount/), "30");
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ discount_percent: 30 }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save on the File" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save on the File" }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0].body).toEqual({ discount_percent: 30 });
    expect(screen.getByLabelText(/^Estimated Discount/)).toHaveValue("30");
  });

  it("show the discount the file keeps, and take it off with an empty box", async () => {
    const user = userEvent.setup();
    net.answer = { ...known, plan: { ...NOTHING, discount_percent: 10 } };
    draw();
    const box = await screen.findByLabelText(/^Estimated Discount/);
    expect(box).toHaveValue("10");
    await user.clear(box);
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ discount_percent: null }));
  });

  it("say when the estimated gate-out has gone by", async () => {
    net.answer = { ...known, plan: { ...NOTHING, leave_on: "2026-12-20" }, gate_out_passed: true };
    draw();
    expect(await screen.findByText(/The estimated gate-out of 20 Dec 2026 has passed/)).toBeVisible();
  });

  it("can be tried but not saved by somebody who may only look, or on a closed file", async () => {
    net.may = ["view"];
    const first = draw();
    expect(await screen.findByLabelText(/^Estimated Gate-Out/)).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Save on the File" })).toBeNull();
    first.unmount();
    net.may = ["view", "edit"];
    net.answer = { ...known, editable: false };
    draw();
    await screen.findByLabelText(/^Estimated Gate-Out/);
    expect(screen.queryByRole("button", { name: "Save on the File" })).toBeNull();
  });
});

describe("what is done with them", () => {
  const version: CostingPreview = {
    how: "VERSION", costing: { costing_id: "c-1", doc_number: "CST-0007", status: "APPROVED_LOCKED" }, replaces: false, currency: "XAF", leave_on: "2027-01-05",
    changes: [{ charge: "DEMURRAGE", label: "Demurrage", label_fr: "Surestaries", was: 20000, now: 161580 }], was: 20000, now: 161580,
  };
  const sent = (end: string) => net.calls.filter((c) => c.method === "POST" && c.path.endsWith(end));
  beforeEach(() => {
    net.costing = version;
    net.may = ["view", "edit", "create"];
  });

  it("sends an approved costing its next version, with a reason, and says it stays as it is", async () => {
    const user = userEvent.setup();
    draw();
    await user.click(await screen.findByRole("button", { name: "Update Costing" }));
    const w = within(await screen.findByRole("dialog"));
    expect(await w.findByText("Costing CST-0007 is approved and stays as it is. The new amounts go for approval as its next version.")).toBeVisible();
    expect(w.getByRole("row", { name: /Demurrage 20,000 XAF 161,580 XAF/ })).toBeVisible();
    const why = w.getByLabelText(/^Why It Changes/);
    expect(why).toHaveValue("Extra charges counted to a gate-out on 05 Jan 2027.");
    await user.clear(why);
    await user.click(w.getByRole("button", { name: "Send for Approval" }));
    expect(await w.findByText("Say why the costing changes.")).toBeVisible();
    expect(sent("/costing")).toHaveLength(0);
    await user.type(why, "The truck comes later");
    expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
    await user.click(w.getByRole("button", { name: "Send for Approval" }));
    expect(await screen.findByText("New version sent for approval.")).toBeVisible();
    expect(sent("/costing")[0].body).toEqual({ reason: "The truck comes later" });
    expect(onChanged).toHaveBeenCalled();
  });

  it("asks to save first, and goes nowhere when the answer is no", async () => {
    const user = userEvent.setup();
    net.costing = { ...version, how: "EDIT" };
    draw();
    await user.type(await screen.findByLabelText(/^Free Time in Port/), "21");
    const press = () => screen.getByRole("button", { name: "Update Costing" });
    await waitFor(() => expect(press()).toBeEnabled());
    await user.click(press());
    await user.click(await screen.findByRole("button", { name: "Go Back" }));
    expect(saved()).toHaveLength(0);
    expect(screen.queryByText("Update the Costing")).toBeNull();

    await user.click(press());
    await user.click(await screen.findByRole("button", { name: "Save and Continue" }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(await screen.findByText("The costing is a draft: these amounts are written on it.")).toBeVisible();
  });

  it("writes nothing while the costing is being decided, or when it says so already", async () => {
    const user = userEvent.setup();
    net.costing = { ...version, how: "WAIT" };
    const first = draw();
    await user.click(await screen.findByRole("button", { name: "Update Costing" }));
    expect(await screen.findByText("The costing is waiting for a decision. Update it once it is decided.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Send|Create Costing/ })).toBeNull();
    first.unmount();
    net.costing = { ...version, changes: [] };
    draw();
    await user.click(await screen.findByRole("button", { name: "Update Costing" }));
    expect(await screen.findByText("The costing already has these amounts. There is nothing to change.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send for Approval" })).toBeNull();
  });

  it("makes a quotation and opens it", async () => {
    const user = userEvent.setup();
    draw();
    await user.click(await screen.findByRole("button", { name: "Add to a Quotation" }));
    await user.click(await screen.findByRole("button", { name: "Create Quotation" }));
    await waitFor(() => expect(went.to).toEqual(["/sales/quotations/q-1"]));
    expect(sent("/quotation")[0].body).toEqual({ quotation_id: null });
  });

  it("asks which quotation when one is already started", async () => {
    const user = userEvent.setup();
    draw();
    await user.click(await screen.findByRole("button", { name: "Add to a Quotation" }));
    await user.click(await screen.findByRole("radio", { name: "One Already Started" }));
    await user.click(screen.getByRole("button", { name: "Add to the Quotation" }));
    expect(await screen.findByText("Choose the quotation.")).toBeVisible();
    expect(sent("/quotation")).toHaveLength(0);
  });

  it("opens the PDF of the file", async () => {
    const user = userEvent.setup();
    draw();
    await user.click(await screen.findByRole("button", { name: "PDF for the Client" }));
    await waitFor(() => expect(went.to[0]).toMatch(new RegExp("^/documents/EXTRA_CHARGES/" + FILE)));
  });

  it("offers only what somebody may do", async () => {
    net.may = ["view"];
    draw();
    expect(await screen.findByRole("button", { name: "PDF for the Client" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Update Costing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to a Quotation" })).toBeNull();
  });
});

describe("a file that does not know enough", () => {
  beforeEach(() => {
    net.answer = { ...known, missing: ["CONTAINERS", "ARRIVAL_DATE"], result: null };
  });

  it("counts as soon as the file has been told", async () => {
    const { fileChanged } = drawInFile();
    await screen.findByText(/The file still needs/);
    net.answer = known;
    fileChanged();
    expect(await screen.findByText(money(estimate.today.total, "XAF"))).toBeVisible();
  });

  it("names what it needs, and leads there", async () => {
    const user = userEvent.setup();
    draw();
    expect(await screen.findByText("The file still needs the containers with their types; the day the ship arrives, or the day every container was unloaded.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit the File" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add Containers" }));
    expect(onContainers).toHaveBeenCalledOnce();
  });

  it("offers nothing to somebody who may not change it", async () => {
    net.may = ["view"];
    draw();
    await screen.findByText(/The file still needs/);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
