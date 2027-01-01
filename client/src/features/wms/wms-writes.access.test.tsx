/**
 * A RECEIPT WAITING FOR ITS QUALITY CHECK OFFERS PASS AND REJECT ONLY TO A ROLE
 * THAT MAY EDIT IT.
 *
 * Both decisions are `POST /inbound/:id/qa`, guarded by
 * `requirePermission("MOD-33", "edit")`. They were on the row until 01/2027 and
 * are on the receipt's own page since (APP-51), for the same people; the row
 * carries none. Outbound, the stock and the counts are pinned beside theirs.
 */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { menuOf, showAs } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { InboundPage } from "./inbound";
import { Inbound360Page } from "./inbound-360";

const HELD = {
  grn_inbound_id: "grn-1",
  doc_number: "REC-0009",
  qa_status: "HOLD",
  putaway_location: null,
  created_at: "2026-12-01T09:00:00Z",
  lines: [{ grn_line_id: "l-1", item: "Pallet A", ordered: "12", received: "10", condition: "Dry" }],
  paper: { state: "OPEN" },
  approval: null,
};
const SCREENS = { "/wms/inbound": <InboundPage />, "/wms/inbound/:receiptId": <Inbound360Page /> };
const open = (access: Partial<NavAccess>, path = "/wms/inbound/grn-1") =>
  showAs({ modules: ["MOD-33"], ...access }, path, {
    "/inbound": pageOf([HELD], { all: 1, hold: 1, passed: 0, rejected: 0 }), "/inbound/grn-1": HELD, "/locations": [],
  }, SCREENS);
const heading = () => screen.findByRole("heading", { level: 1, name: "REC-0009" });
/** The two decisions, wherever they are drawn. */
async function decisions() {
  await heading();
  const main = screen.queryAllByRole("button", { name: "Pass QA" }).map((b) => b.textContent);
  return [...main, ...(await menuOf("Goods receipt actions")).filter((i) => i === "Reject the Goods")];
}

beforeEach(() => {
  sent.length = 0;
});

describe("Inbound: the row opens the receipt", () => {
  it("and carries neither decision, whatever the reader may do", async () => {
    open({ isCeo: true, actions: {} }, "/wms/inbound");
    const row = await rowOffers("REC-0009");
    expect(row.buttons).toEqual([]);
    await userEvent.click(row.open);
    expect(await heading()).toBeInTheDocument();
    expect(await screen.findByText("Pallet A")).toBeInTheDocument();
  });
});

describe("Inbound: QA decisions follow the edit grant", () => {
  it.each([
    ["draws neither for a role that can only read the register", { actions: {} }, []],
    ["draws both for a role that may edit a receipt", { actions: { "MOD-33": ["edit"] } }, ["Pass QA", "Reject the Goods"]],
    ["is not satisfied by `create`, which receives goods and decides nothing", { actions: { "MOD-33": ["create"] } }, []],
    ["is not satisfied by `edit` on another warehouse module", { actions: { "MOD-36": ["edit"] } }, []],
    ["draws them for the CEO, who holds everything", { isCeo: true, actions: {} }, ["Pass QA", "Reject the Goods"]],
  ])("%s", async (_what, access, offered) => {
    open(access);
    expect(await decisions()).toEqual(offered);
  });

  it("asks before it rejects", async () => {
    open({ actions: { "MOD-33": ["edit"] } });
    await decisions();
    await userEvent.click(screen.getByRole("menuitem", { name: "Reject the Goods" }));
    const ask = within(await screen.findByRole("dialog", { name: "Reject these goods?" }));
    expect(sent).toEqual([]);
    await userEvent.click(ask.getByRole("button", { name: "Reject the Goods" }));
    await waitFor(() => expect(sent).toMatchObject([{ path: "/inbound/grn-1/qa", body: { qa_status: "REJECTED" } }]));
  });
});
