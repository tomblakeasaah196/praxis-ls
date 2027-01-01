/**
 * EQUIPMENT: the board is a list like the others, its four columns the totals above
 * it. A piece has no page: the row carries its next step, one button, asked before
 * it is made, with Maintenance and Retire behind the dots (owner, 31/12/2026).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { showAs } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { EquipmentPage } from "./equipment";

const piece = (id: string, label: string, status: string) => ({ wms_equipment_id: id, label, status, zone: "A", aisle: "3", assigned_to_name: status === "IN_USE" ? "Demo Operator" : null });
const PIECES = [piece("e-1", "Forklift 1", "AVAILABLE"), piece("e-2", "Forklift 2", "IN_USE"), piece("e-3", "Forklift 3", "MAINTENANCE"), piece("e-4", "Forklift 4", "OUT_OF_SERVICE")];
const asked: string[] = [];
const answers = {
  "/equipment": (path: string) => {
    asked.push(path);
    return pageOf(PIECES, { all: 4, available: 1, in_use: 1, maintenance: 1, out_of_service: 1 });
  },
  "/users": [],
};
const show = (...actions: string[]) =>
  showAs({ actions: { "MOD-37": actions } }, "/wms/equipment", answers, { "/wms/equipment": <EquipmentPage /> });
const press = async (name: string) => userEvent.click(within(await screen.findByRole("table")).getByRole("button", { name }));
const say = async (words: string) =>
  userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: words }));

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
});

describe("the row", () => {
  it("carries the next step, and the rest behind the dots", async () => {
    show("edit", "approve");
    expect((await rowOffers("Forklift 1")).buttons).toEqual(["Check Out", "Actions for Forklift 1"]);
    expect((await rowOffers("Forklift 2")).buttons).toEqual(["Return", "Actions for Forklift 2"]);
    expect((await rowOffers("Forklift 3")).buttons).toEqual(["Back in Service", "Actions for Forklift 3"]);
    expect((await rowOffers("Forklift 4")).buttons).toEqual(["Restore"]);
    expect((await rowOffers("Forklift 2")).row).toHaveTextContent("Demo Operator");
  });

  it("offers nothing to a reader, and Retire only to whoever approves", async () => {
    const { unmount } = show("view");
    expect((await rowOffers("Forklift 1")).buttons).toEqual([]);
    unmount();
    show("edit");
    expect((await rowOffers("Forklift 3")).buttons).toEqual(["Back in Service"]);
  });

  it("asks before one comes back, and before one goes to maintenance", async () => {
    show("edit");
    await press("Return");
    expect(sent).toEqual([]);
    await say("Return");
    await waitFor(() => expect(sent).toMatchObject([{ path: "/equipment/e-2/status", body: { status: "AVAILABLE" } }]));
    await press("Actions for Forklift 1");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Send to Maintenance" }));
    await say("Send to Maintenance");
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: "/equipment/e-1/status", body: { status: "MAINTENANCE" } }));
  });

  it("checks one out in the window that says to whom", async () => {
    show("edit");
    await press("Check Out");
    expect(await screen.findByText("Hand Forklift 1 to an operator.")).toBeInTheDocument();
    await say("Check Out");
    await waitFor(() => expect(sent).toMatchObject([{ path: "/equipment/e-1/status", body: { status: "IN_USE" } }]));
  });
});

describe("the list", () => {
  it("is filtered by where each piece stands, on the server", async () => {
    show("view");
    await rowOffers("Forklift 1");
    await userEvent.click(screen.getByRole("button", { name: "Maintenance: 1" }));
    await waitFor(() => expect(asked.at(-1)).toContain("status=MAINTENANCE"));
  });
});
