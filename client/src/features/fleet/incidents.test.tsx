/**
 * INCIDENTS: no page, so the row says all of it and carries its next step, one
 * button, asked before it is made (owner, 31/12/2026). Closing an incident nobody
 * has reviewed is behind the three dots, for whoever may close.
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

import { IncidentsPage } from "./incidents";

const row = (id: string, status: string, registration: string) => ({
  fleet_incident_id: id, status, registration, severity: "MINOR", driver_name: "Demo Driver", occurred_at: "2026-12-30T08:00:00Z", description: "Scraped the gate",
});
const asked: string[] = [];
const answers = {
  "/incidents": (path: string) => {
    asked.push(path);
    return pageOf([row("i-1", "OPEN", "LT 1"), row("i-2", "UNDER_REVIEW", "LT 2"), row("i-3", "CLOSED", "LT 3")], { all: 3, open: 1, under_review: 1, closed: 1 });
  },
};
const show = (...actions: string[]) =>
  showAs({ actions: { "MOD-45": actions } }, "/fleet/incidents", answers, { "/fleet/incidents": <IncidentsPage /> });
/** Answers the question asked over the list. */
const say = async (words: string) =>
  userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: words }));

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
});

describe("the row", () => {
  it("carries the next step alone, the rest behind the dots, and nothing once closed", async () => {
    show("edit", "approve");
    expect((await rowOffers("LT 1")).buttons).toEqual(["Start Review", "Actions for LT 1"]);
    expect((await rowOffers("LT 2")).buttons).toEqual(["Close Incident"]);
    expect((await rowOffers("LT 3")).buttons).toEqual([]);
    expect((await rowOffers("LT 1")).row).toHaveTextContent("Scraped the gate");
  });

  it("offers each step to whoever may make it: reviewing is edit, closing is approve", async () => {
    const { unmount } = show("edit");
    expect((await rowOffers("LT 1")).buttons).toEqual(["Start Review"]);
    expect((await rowOffers("LT 2")).buttons).toEqual([]);
    unmount();
    show("approve");
    expect((await rowOffers("LT 1")).buttons).toEqual(["Actions for LT 1"]);
    expect((await rowOffers("LT 2")).buttons).toEqual(["Close Incident"]);
  });

  it("asks before the review starts", async () => {
    show("edit");
    await rowOffers("LT 1");
    await userEvent.click(screen.getAllByRole("button", { name: "Start Review" })[0]);
    expect(sent).toEqual([]);
    await say("Start Review");
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/incidents/i-1/status", body: { status: "UNDER_REVIEW" } }]));
  });

  it("closes without a review from the dots, and says that nobody reviewed it", async () => {
    show("approve");
    await rowOffers("LT 1");
    const table = within(screen.getByRole("table"));
    await userEvent.click(table.getByRole("button", { name: "Actions for LT 1" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Close Incident" }));
    expect(await screen.findByText(/It has not been reviewed/)).toBeInTheDocument();
    await say("Close Incident");
    await waitFor(() => expect(sent).toMatchObject([{ path: "/incidents/i-1/status", body: { status: "CLOSED" } }]));
  });
});

describe("the list", () => {
  it("is searched and filtered by its totals, on the server", async () => {
    show();
    await rowOffers("LT 1");
    await userEvent.click(screen.getByRole("button", { name: "Under review: 1" }));
    await waitFor(() => expect(asked.at(-1)).toContain("status=UNDER_REVIEW"));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search incidents" }), "gate");
    await waitFor(() => expect(asked.at(-1)).toContain("q=gate"));
    expect(await menuOf("Actions for LT 1")).toEqual([]);
  });
});
