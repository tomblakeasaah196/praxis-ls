/**
 * The extra charges of an operations file (owner, 26/12/2026).
 *
 * 1. Nothing is typed to get a figure: the file already knows.
 * 2. Trying a date changes nothing until Save, and Save sends what the file keeps.
 * 3. A file that does not know enough says what it needs, and where to enter it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { estimate } from "@/test/extra-charges";
import type { FileEstimate } from "@/lib/extra-charges";
import { money } from "@/lib/format";
import type { DossierOverview } from "@/lib/operations-api";

const net = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: Record<string, unknown> }[],
  answer: null as unknown,
  may: ["view", "edit"],
}));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const body = (o.body ?? {}) as Record<string, unknown>;
    net.calls.push({ path, method: o.method ?? "GET", body });
    const now = structuredClone(net.answer) as FileEstimate;
    // As the server does: what is saved is what the file keeps from then on.
    if (o.method === "PUT") net.answer = { ...now, plan: body };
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
const NOTHING = { zone: null, leave_on: null, return_days: null, free_port_days: null, free_empty_days: null };
const known: FileEstimate = {
  file: {
    dossier_id: FILE, ref: "SL-1", rate_provider_id: null, shipping_line: "Maersk", port_place_id: null, port_name: "Douala", port_country: "CM",
    place_delivery: "Bastos", arrived_on: "2026-12-01", free_port_days: null, free_empty_days: null, containers: [],
  },
  plan: NOTHING, editable: true, gate_out_passed: false, missing: [], result: estimate,
};
const onContainers = vi.fn();
const onChanged = vi.fn();
const draw = () => renderScreen(<FileExtraCharges header={header} onContainers={onContainers} onChanged={onChanged} />);
const asked = () => net.calls.filter((c) => c.method === "POST");
const saved = () => net.calls.filter((c) => c.method === "PUT");

beforeEach(() => {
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
    expect(asked()[0].body).toEqual({ discount_percent: null });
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
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ ...NOTHING, leave_on: "2027-01-05", free_port_days: 21, discount_percent: null }));
    expect(saved()).toHaveLength(0);

    await waitFor(() => expect(screen.getByRole("button", { name: "Save on the File" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save on the File" }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]).toMatchObject({ path: `/extra-charge-simulations/file/${FILE}`, body: { ...NOTHING, leave_on: "2027-01-05", free_port_days: 21 } });
    expect(await screen.findByText("Saved on the file.")).toBeVisible();
    expect(onChanged).toHaveBeenCalledOnce();
    // What was typed is now what the file keeps, and there is nothing left to save.
    expect(screen.getByLabelText(/^Free Time in Port/)).toHaveValue("21");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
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

  it("try a discount without it being something to save", async () => {
    const user = userEvent.setup();
    draw();
    await user.type(await screen.findByLabelText(/^Try a Discount/), "30");
    await waitFor(() => expect(asked().at(-1)?.body).toEqual({ discount_percent: 30 }));
    expect(screen.getByRole("button", { name: "Save on the File" })).toBeDisabled();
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

describe("a file that does not know enough", () => {
  beforeEach(() => {
    net.answer = { ...known, missing: ["CONTAINERS", "ARRIVAL_DATE"], result: null };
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
