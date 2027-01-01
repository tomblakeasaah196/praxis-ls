/**
 * A transit order beside its document (TRO-03, TRO-04, TRO-05): the same Send as
 * on its page, both signatures in sight, and a page drawn again after a change.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { TransitOrder } from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import TransitOrderOnDocument from "./transit-order-on-document";

const ORDER = {
  transit_order_id: "to-1", dossier_id: "d-1", ref: "TRO-1", status: "ISSUED", allowed_transitions: ["SIGNED"], issue_blockers: [],
  our_signature: { name: "Ada Test", title: "General Manager", signed_at: "2026-12-26" },
} as unknown as TransitOrder;
const SEND = {
  to: "awa@client.example", cc: [], contacts: [{ name: "Awa Ndiaye", email: "awa@client.example", role: null, language: "EN" }],
  client_name: "Acme", language: "EN", languages: ["EN", "FR"], subject: { EN: "Transit order", FR: "Ordre de transit" }, message: { EN: "Dear Sir or Madam,", FR: "Madame, Monsieur," }, sign_online: { available: true, reason: null },
};
const changed = vi.fn();

function open(over: Partial<TransitOrder> = {}, routes: Record<string, RouteFixture> = {}) {
  const actions = { "MOD-30": ["read", "create", "edit"] };
  const access = { modules: ["MOD-30"], groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <TransitOrderOnDocument id="to-1" onChanged={changed} />
    </ShellContext.Provider>,
    { routes: { "/transit-orders/to-1": { ...ORDER, ...over }, ...routes } },
  );
}
/** What stands on each side, ours first. */
const signatures = async () => (await screen.findAllByRole("definition")).map((d) => d.textContent);

beforeEach(() => changed.mockClear());

describe("a transit order beside its document", () => {
  it("opens the order's own send window, and has the document drawn again", async () => {
    const user = userEvent.setup();
    open({}, {
      "/transit-orders/to-1/send-defaults": SEND,
      "/transit-orders/to-1/send": { ref: "TRO-1", mail: { delivered: true, suppressed: false, reason: null, to: "awa@client.example", cc: [], signing: true, sign_before: "2027-01-06" } },
    });
    await user.click(await screen.findByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    await user.click(await within(box).findByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it("does not offer to open the document it stands beside", async () => {
    open();
    await screen.findByRole("button", { name: "Send to Client" });
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
  });

  it("shows our signature with the job title, and what the client still owes", async () => {
    open({ sent_at: "2026-12-26T09:00:00Z", sent_to: "awa@client.example" });
    expect(await signatures()).toEqual(["Ada TestGeneral Manager, 26 Dec 2026", "Waiting for their signatureSent to awa@client.example, 26 Dec 2026"]);
  });

  it("says who signed for the client, and how", async () => {
    open({ status: "SIGNED", signed_at: "2026-12-26", signed_by_name: "Awa Ndiaye", signature_request_id: "r1" });
    expect((await signatures())[1]).toBe("Awa NdiayeOnline, 26 Dec 2026");
  });

  it("says that they refused", async () => {
    open({ sent_at: "2026-12-26T09:00:00Z", client_refusal: { reason: "Wrong value", name: "Awa Ndiaye", at: "2026-12-26T10:00:00Z" } });
    expect((await signatures())[1]).toBe("Refused to sign26 Dec 2026");
  });

  it("has no line for us in a company that does not sign in the app", async () => {
    open({ our_signature: null, awaits_our_signature: false });
    expect(await signatures()).toEqual(["Not yet"]);
  });
});
