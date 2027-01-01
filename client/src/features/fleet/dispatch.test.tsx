/**
 * DISPATCH: the row opens the trip and carries no button; out, in and cancel
 * are on its page, for the same people as before (APP-51).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { menuOf, showAs } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DispatchPage } from "./dispatch";
import { Dispatch360Page } from "./dispatch-360";

const TRIP = {
  fleet_dispatch_id: "t-1", doc_number: "TRP-0004", registration: "LT-482-CM", vehicle_id: "v-1", driver_name: "Demo Driver",
  dossier_ref: "SEA-26-001", dossier_id: "d-1", status: "ASSIGNED", paper: { state: "OPEN" }, approval: null,
};
const SCREENS = { "/fleet/dispatch": <DispatchPage />, "/fleet/dispatch/:tripId": <Dispatch360Page /> };
const answers = (trip: object = {}) => ({
  "/dispatch": pageOf([TRIP], { all: 1, assigned: 1, out: 0, returned: 0, cancelled: 0 }),
  "/dispatch/t-1": { ...TRIP, ...trip },
});
const page = (trip: object, actions: string[]) => showAs({ actions: { "MOD-42": actions } }, "/fleet/dispatch/t-1", answers(trip), SCREENS);
const heading = () => screen.findByRole("heading", { level: 1, name: "TRP-0004" });
const button = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));

beforeEach(() => {
  sent.length = 0;
});

it("the row opens the trip, and carries no button", async () => {
  showAs({ actions: { "MOD-42": ["edit", "approve"] } }, "/fleet/dispatch", answers(), SCREENS);
  const { open, buttons } = await rowOffers("TRP-0004");
  expect(buttons).toEqual([]);
  await userEvent.click(open);
  expect(await heading()).toBeInTheDocument();
});

describe("the page: who is offered what", () => {
  it.each([
    ["ASSIGNED", [], null, []],
    ["ASSIGNED", ["edit"], "Check Out", []],
    // Cancelling is `approve` on the server.
    ["ASSIGNED", ["edit", "approve"], "Check Out", ["Cancel the Trip"]],
    ["OUT", ["edit", "approve"], "Check In", []],
    ["RETURNED", ["edit", "approve"], null, []],
  ])("%s, holding %j", async (status, held, main, dots) => {
    page({ status }, held);
    await heading();
    for (const name of ["Check Out", "Check In"]) expect(Boolean(button(name))).toBe(name === main);
    expect(button("View")).toBeInTheDocument();
    expect((await menuOf("Trip actions")).filter((i) => i === "Cancel the Trip")).toEqual(dots);
  });

  it("asks what the odometer reads before the vehicle comes back in", async () => {
    page({ status: "OUT", check_out_at: "2026-12-30T07:00:00Z", odometer_out: 48000 }, ["edit"]);
    await heading();
    await press("Check In");
    const box = within(await screen.findByRole("dialog", { name: "Check the Vehicle In" }));
    expect(sent).toEqual([]);
    await userEvent.type(box.getByRole("spinbutton"), "48250");
    await userEvent.click(box.getByRole("button", { name: "Check In" }));
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/dispatch/t-1/status", body: { status: "RETURNED", odometer: 48250 } }]));
  });

  it("says how far it went once it is back", async () => {
    page({ status: "RETURNED", check_out_at: "2026-12-30T07:00:00Z", odometer_out: 48000, check_in_at: "2026-12-30T18:00:00Z", odometer_in: 48250 }, []);
    await heading();
    expect(screen.getByText("250 km")).toBeInTheDocument();
  });

  it("asks before a trip is cancelled", async () => {
    page({}, ["approve"]);
    await heading();
    await press("Trip actions");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Cancel the Trip" }));
    const ask = within(await screen.findByRole("dialog", { name: "Cancel this trip?" }));
    expect(sent).toEqual([]);
    await userEvent.click(ask.getByRole("button", { name: "Cancel the Trip" }));
    // No odometer is asked here, and none is sent: the server refuses an empty one.
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/dispatch/t-1/status", body: { status: "CANCELLED" } }]));
  });
});
