/**
 * The windows of a transit order and a delivery note: what each status offers,
 * what each window sends, and what it says when the server refuses.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "i18next";
import { choose, optionsOf, untilOffered } from "@/test/choose";
// First of ours: the mock of the api client below is built from it.
import { apiClientMock, apiError, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type * as api from "@/lib/operations-api";
import { tokenStore } from "@/lib/token-store";

const h = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: Record<string, unknown> }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.calls.push({ path, method: opts.method, body: opts.body ?? {} });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ContainerPicker } from "./container-picker";
import { NoteActions } from "./delivery-note-actions";
import { DeliveryForm } from "./delivery-note-form";
import { noteSignatures } from "./delivery-note-model";
import { PaperCallouts, PaperPills, SentPanel } from "./paper-approval";
import { PaperSignatures } from "./paper-signatures";
import { paperHint, paperTitle } from "./paper-words";
import { OrderActions } from "./transit-order-actions";
import { TransitForm } from "./transit-order-form";

const REGIMES = [
  { ref_id: "r-1", kind: "CUSTOMS_REGIME", code: "IM4", name_fr: "Mise à la consommation", name_en: "Home Use", extra: { camcis: "IMP", direction: "IMPORT", when_en: "The goods stay in the country, and the duties and taxes are paid." } },
  { ref_id: "r-2", kind: "CUSTOMS_REGIME", code: "IM9", name_fr: "Enlèvement direct", name_en: "Direct Clearance", extra: { camcis: "END", direction: "IMPORT" } },
  { ref_id: "r-4", kind: "CUSTOMS_REGIME", code: "EX1", name_fr: "Exportation définitive", name_en: "Permanent Export" },
];
const OPERATIONS = { "MOD-30": ["read", "create", "edit"], "MOD-32": ["read", "create", "edit"] };
const MANAGER = { "MOD-30": ["read", "create", "edit", "approve"], "MOD-32": ["read", "create", "edit", "approve"], "MOD-64": ["read", "create", "approve"] };
const READER = { "MOD-30": ["read"], "MOD-32": ["read"] };

function show(ui: React.ReactElement, actions: Record<string, string[]> = OPERATIONS, routes: Record<string, RouteFixture> = {}) {
  const access = { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      {ui}
    </ShellContext.Provider>,
    { routes },
  );
}

const ORDER = {
  transit_order_id: "to-1",
  dossier_id: "d-1",
  ref: "TRO-1",
  status: "ISSUED",
  allowed_transitions: ["SIGNED", "CANCELLED"],
  issue_blockers: [],
} as unknown as api.TransitOrder;
const NOTE = {
  delivery_note_id: "dn-1",
  dossier_id: "d-1",
  ref: "DN-1",
  status: "ISSUED",
  allowed_transitions: ["DELIVERED", "CANCELLED"],
  issue_blockers: [],
} as unknown as api.DeliveryNote;

const order = (over: Partial<api.TransitOrder> = {}, actions = OPERATIONS as Record<string, string[]>, routes = {}, onEdit = () => {}) => {
  const onChanged = vi.fn();
  show(<OrderActions order={{ ...ORDER, ...over }} onEdit={onEdit} onChanged={onChanged} />, actions, routes);
  return onChanged;
};
const note = (over: Partial<api.DeliveryNote> = {}, actions = OPERATIONS as Record<string, string[]>, routes = {}, onEdit: (unlock?: string) => void = () => {}) => {
  const onChanged = vi.fn();
  show(<NoteActions note={{ ...NOTE, ...over }} onEdit={onEdit} onChanged={onChanged} />, actions, routes);
  return onChanged;
};
const offered = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent);
async function menu(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}

beforeEach(() => {
  h.calls.length = 0;
});

describe("what a transit order offers", () => {
  it("sends a draft for approval, and nothing further", () => {
    order({ status: "DRAFT", approval_state: null, allowed_transitions: ["ISSUED", "CANCELLED"] });
    expect(offered()).toEqual(["Send for Approval", "View", "Edit", "Transit order actions"]);
  });

  it("asks for what is missing on it before its approval: never a dead button", async () => {
    const edit = vi.fn();
    order({ status: "DRAFT", approval_state: null, issue_blockers: ["customs regime"] as never }, OPERATIONS, {}, edit);
    expect(offered()).not.toContain("Send for Approval");
    await userEvent.setup().click(screen.getByRole("button", { name: "Complete the Order" }));
    expect(edit).toHaveBeenCalledWith();
  });

  it("is locked while it waits, and can be withdrawn", () => {
    order({ status: "DRAFT", approval_state: "PENDING", allowed_transitions: ["ISSUED", "CANCELLED"] });
    expect(offered()).toEqual(["Withdraw", "View", "Transit order actions"]);
  });

  /** "Once you send for approval, it's no longer a draft" (meeting of 26/12/2026). */
  it("is not called a draft while it waits", () => {
    for (const kind of ["TRANSIT_ORDER", "DELIVERY_NOTE"] as const) {
      const waiting = { status: "DRAFT", approval_state: "PENDING", ref: null };
      expect(paperTitle(kind, waiting)).not.toMatch(/Draft/);
      const { container, unmount } = render(<PaperPills kind={kind} paper={waiting as never} />);
      expect(container).toHaveTextContent(/^Awaiting Approval$/);
      unmount();
    }
  });

  it("goes by its file until its approval gives it a number", async () => {
    const paper = { ref: null, dossier_ref: "F-1", client_name: "Acme" };
    const note = (container_count: number | null) => paperTitle("DELIVERY_NOTE", { ...paper, container_count });
    expect([note(2), note(1), note(null)]).toEqual(["Delivery note for F-1, 2 containers", "Delivery note for F-1, 1 container", "Delivery note for F-1, Acme"]);
    expect(paperTitle("DELIVERY_NOTE", { ...paper, client_name: null, consignee: "Gate 4" })).toBe("Delivery note for F-1, Gate 4");
    expect(paperTitle("TRANSIT_ORDER", paper)).toBe("Transit order for F-1, Acme");
    expect(paperTitle("TRANSIT_ORDER", { ...paper, ref: "OT-1" })).toBe("OT-1");
    expect(paperTitle("DELIVERY_NOTE", null)).toBe("Delivery Note");
    await i18n.changeLanguage("fr");
    expect([note(2), paperTitle("TRANSIT_ORDER", paper)]).toEqual(["Bon de livraison pour F-1, 2 conteneurs", "Ordre de transit pour F-1, Acme"]);
    await i18n.changeLanguage("en");
  });

  it("asks the approver on the order itself, and nobody else", async () => {
    const waiting = { status: "DRAFT", approval_state: "PENDING", allowed_transitions: ["ISSUED", "CANCELLED"], approval: { approval_task_id: "t-1", waits_for: "CEO", may_decide: true, can_override: false } } as never;
    const changed = order(waiting, MANAGER, { "/approvals/t-1/act": { completed: true, approved: true, entityRef: "transit_order:to-1" } });
    expect(offered()).toEqual(["Approve", "Reject", "View", "Transit order actions"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(h.calls).toEqual([{ path: "/approvals/t-1/act", method: "POST", body: { action: "approve" } }]);
  });

  it("says whose turn it is, in one sentence", () => {
    const hint = (approval: object) => paperHint("TRANSIT_ORDER", { status: "DRAFT", approval_state: "PENDING", approval } as never);
    expect(hint({ waits_for: "CEO", may_decide: false })).toBe("Waiting for approval: CEO. It is locked while they decide.");
    expect(hint({ waits_for: null, may_decide: false })).toBe("Waiting for approval. It is locked while the approver decides.");
    expect(hint({ waits_for: "CEO", may_decide: true })).toBe("It waits for your approval. Read it, then approve or reject it.");
  });

  it("goes to the client once approved: the approval gave the number and our signature", () => {
    order({ approval_state: "APPROVED", our_signature: { name: "Ada Test", title: "General Manager", signed_at: "2026-12-26" } });
    expect(offered()).toContain("Send to Client");
    expect(offered()).not.toContain("Sign");
  });

  it("asks for our signature before anything else when approving could not give it", async () => {
    order({ awaits_our_signature: true }, MANAGER);
    expect(offered()).toEqual(["Sign", "View", "Request Unlock", "Transit order actions"]);
    expect(await menu("Transit order actions")).toEqual(["Client Signed on Paper", "Print", "History", "Cancel Order"]);
    expect(paperHint("TRANSIT_ORDER", { status: "ISSUED", awaits_our_signature: true })).toBe("Approved. It waits for our signature before it can go to the client.");
  });

  /** Somebody of ours had signed already, so the page of the next one offered no Sign (SIG-10). */
  it("offers Sign to the colleague whose turn it is, on both papers, and loses nothing else", async () => {
    const mine = { your_turn_to_sign: true, our_signature: { name: "Ada Test", title: null, signed_at: "2026-12-26" } };
    const { unmount } = show(<OrderActions order={{ ...ORDER, ...mine } as never} onEdit={() => {}} onChanged={() => {}} />, MANAGER);
    expect(offered()[0]).toBe("Sign");
    expect(await menu("Transit order actions")).toEqual(["Send to Client", "Client Signed on Paper", "Send for Signature", "Print", "History", "Cancel Order"]);
    unmount();
    show(<NoteActions note={{ ...NOTE, ...mine } as never} onEdit={() => {}} onChanged={() => {}} />, MANAGER);
    expect(offered()[0]).toBe("Sign");
    for (const kind of ["TRANSIT_ORDER", "DELIVERY_NOTE"] as const)
      expect(paperHint(kind, { status: "ISSUED", your_turn_to_sign: true })).toBe("It is your turn to sign it. Read it, then sign it.");
  });

  it("the declaration of a signed order can still be recorded while a colleague's signature is waited for", async () => {
    show(<OrderActions order={{ ...ORDER, status: "SIGNED", allowed_transitions: ["LODGED", "CANCELLED"], your_turn_to_sign: true } as never} onEdit={() => {}} onChanged={() => {}} />, MANAGER);
    expect(offered()[0]).toBe("Sign");
    expect(await menu("Transit order actions")).toContain("Record Declaration");
  });

  it("does not offer Sign to somebody who may not sign for the company", () => {
    order({ your_turn_to_sign: true } as never);
    expect(offered()).not.toContain("Sign");
  });

  it("does not offer to send an order we have not signed", () => {
    order({ awaits_our_signature: true });
    expect(offered()).not.toContain("Send to Client");
  });

  it("numbers an order approved before the approval did it", () => {
    order({ status: "DRAFT", approval_state: "APPROVED", allowed_transitions: ["ISSUED", "CANCELLED"] });
    expect(offered()).toEqual(["Issue Order", "View", "Request Unlock", "Transit order actions"]);
  });

  it("offers a reader the document and its history, and nothing to do", async () => {
    order({}, READER);
    expect(offered()).toEqual(["View", "Transit order actions"]);
    expect(await menu("Transit order actions")).toEqual(["Print", "History"]);
  });

  it("has no strong button while it is the client's turn, however they were asked", () => {
    for (const asked of [{ sent_at: "2026-12-26T09:00:00Z" }, { out_for_signature: { names: "Awa Ndiaye", at: "2026-12-26T09:00:00Z" } }]) {
      const { unmount } = show(<OrderActions order={{ ...ORDER, ...asked } as never} onEdit={() => {}} onChanged={() => {}} />, OPERATIONS);
      expect(offered()).toEqual(["Client Signed on Paper", "View", "Request Unlock", "Transit order actions"]);
      unmount();
    }
  });

  it("keeps cancelling for whoever may approve", async () => {
    order({}, MANAGER);
    expect(await menu("Transit order actions")).toEqual(["Client Signed on Paper", "Send for Signature", "Print", "History", "Cancel Order"]);
  });
});

/** "Once approved it is locked and we get an unlock icon there" (owner, 26/12/2026). */
describe("a transit order that is approved is locked", () => {
  it("asks why it is opened again, then opens its form", async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    const changed = order({ sent_at: "2026-12-26T09:00:00Z" }, OPERATIONS, {}, edit);
    expect(offered()).not.toContain("Edit");
    await user.click(screen.getByRole("button", { name: "Request Unlock" }));
    const box = await screen.findByRole("dialog", { name: "Unlock This Transit Order" });
    expect(box).toHaveTextContent("the client's link stops working");
    const go = within(box).getByRole("button", { name: "Unlock and Edit" });
    expect(go).toBeDisabled();
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), " The value is wrong ");
    await user.click(go);
    // The form takes the reason along: saving it is what opens the order.
    await waitFor(() => expect(edit).toHaveBeenCalledWith("The value is wrong"));
    expect(changed).not.toHaveBeenCalled();
    expect(h.calls).toEqual([]);
  });

  it("opens as its next version once the client has signed, for whoever may take a signature out of force", async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    const SIGNED = { status: "SIGNED", allowed_transitions: ["LODGED", "CANCELLED"], paper: { signed: true, asked: false, locked: true, version: 1, earlier: [] } } as const;
    const changed = order(SIGNED as never, MANAGER, {}, edit);
    expect(offered()).not.toContain("Edit");
    await user.click(screen.getByRole("button", { name: "Request Unlock" }));
    const box = await screen.findByRole("dialog", { name: "Unlock This Transit Order" });
    expect(box).toHaveTextContent("back to draft as version 2, with the same number");
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "The port was wrong");
    await user.click(within(box).getByRole("button", { name: "Unlock and Edit" }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith("The port was wrong"));
    expect(changed).not.toHaveBeenCalled();
    expect(h.calls).toEqual([]);
  });

  it("offers no padlock on a signed order to whoever may not approve, nor on one that is over", () => {
    order({ status: "SIGNED", allowed_transitions: ["LODGED"] }, OPERATIONS);
    order({ status: "SIGNED", allowed_transitions: [], file_closed: true }, MANAGER);
    for (const status of ["LODGED", "CANCELLED"] as const) {
      order({ status, allowed_transitions: [] }, MANAGER);
    }
    expect(offered()).not.toContain("Edit");
    expect(offered()).not.toContain("Request Unlock");
  });

  it("says that a draft was opened to be corrected, and only when it was", () => {
    expect(paperHint("TRANSIT_ORDER", { status: "DRAFT", ref: "TRO-1" })).not.toMatch(/Opened/);
    expect(paperHint("TRANSIT_ORDER", { status: "DRAFT", ref: "TRO-1", unlocked_at: "2026-12-26T09:00:00Z" })).toBe("Opened to be corrected. It keeps its number, and is approved and signed again.");
  });
});

describe("a client who refuses to sign", () => {
  const REFUSED = { sent_at: "2026-12-26T09:00:00Z", client_refusal: { reason: "The declared value is wrong", name: "Awa Ndiaye", at: "2026-12-26T10:00:00Z" } };

  it("makes Correct the Order the next step, with the client's reason", async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    order(REFUSED, OPERATIONS, {}, edit);
    expect(offered()).toEqual(["Correct the Order", "View", "Transit order actions"]);
    await user.click(screen.getByRole("button", { name: "Correct the Order" }));
    expect(edit).toHaveBeenCalledWith("The declared value is wrong");
    expect(h.calls).toEqual([]);
  });

  it("keeps sending it again and the signature on paper in the menu", async () => {
    order(REFUSED, OPERATIONS);
    expect(await menu("Transit order actions")).toEqual(["Send Again", "Client Signed on Paper", "Print", "History"]);
  });

  it("shows the reason in the client's words", () => {
    show(<PaperCallouts paper={{ status: "ISSUED", ...REFUSED }} blockers={[]} onComplete={() => {}} />);
    expect(screen.getByText("Awa Ndiaye refused to sign on 26 Dec 2026.")).toBeInTheDocument();
    expect(screen.getByText("The declared value is wrong")).toBeInTheDocument();
  });

  it("offers no correction on a file that is closed", () => {
    order({ ...REFUSED, file_closed: true });
    expect(offered()).not.toContain("Correct the Order");
  });
});

/** Completed or cancelled, the file is over: what had left it may still be signed or sent again. */
describe("on a file that is closed", () => {
  it("leaves nothing to do with a draft but to read and cancel it", async () => {
    order({ status: "DRAFT", approval_state: "APPROVED", file_closed: true, allowed_transitions: ["CANCELLED"] }, MANAGER);
    expect(offered()).toEqual(["View", "Transit order actions"]);
    expect(await menu("Transit order actions")).toEqual(["Print", "History", "Cancel Order"]);
  });

  it("does not ask for the approval of a note it will never send", () => {
    note({ status: "DRAFT", file_closed: true, allowed_transitions: ["CANCELLED"] });
    expect(offered()).toEqual(["View", "Delivery note actions"]);
  });

  it("still takes the signature of what had gone out, and changes nothing else on it", async () => {
    order({ file_closed: true });
    expect(offered()).toEqual(["Send to Client", "View", "Transit order actions"]);
    expect(await menu("Transit order actions")).toEqual(["Client Signed on Paper", "Print", "History"]);
  });

  it("says so in one line", () => {
    expect(paperHint("DELIVERY_NOTE", { status: "DRAFT", file_closed: true })).toBe("Its file is closed, so this draft can no longer be changed or sent.");
    expect(paperHint("TRANSIT_ORDER", { status: "SIGNED", file_closed: true })).toBe("Signed by the client, so it is locked. The declaration can be lodged.");
  });
});

describe("what a cancelled paper says", () => {
  it("speaks of its number only when it had one", () => {
    const cancelled = { status: "CANCELLED", sent_at: null };
    expect(paperHint("DELIVERY_NOTE", { ...cancelled, ref: "DN-1" })).toBe("Withdrawn. Its number is kept and never used again.");
    expect(paperHint("DELIVERY_NOTE", { ...cancelled, ref: null })).toBe("Withdrawn before it was issued.");
  });
});

describe("the history of an order", () => {
  it("tells who did what, and why, in words", async () => {
    const user = userEvent.setup();
    order({}, READER, {
      "/transit-orders/to-1/history": [
        { what: "UNLOCKED", by: "Brice Test", at: "2026-12-26T10:00:00Z", note: "The value is wrong" },
        { what: "APPROVED", by: "Ada Test", at: "2026-12-26T09:00:00Z", note: null },
      ],
    });
    await menu("Transit order actions");
    await user.click(screen.getByRole("menuitem", { name: "History" }));
    const box = await screen.findByRole("dialog", { name: "Transit Order History" });
    const lines = (await within(box).findAllByRole("listitem")).map((l) => l.textContent);
    expect(lines[0]).toMatch(/^Unlocked to be correctedThe value is wrongBrice Test, 26 Dec 2026/);
    expect(lines[1]).toMatch(/^ApprovedAda Test, 26 Dec 2026/);
  });
});

/** SIGN-4: the button left on a signed order asks them for nothing, and says so. */
describe("once the client has signed", () => {
  it("what is sent is the signed copy", async () => {
    order({ status: "SIGNED", sent_at: "2026-12-26T10:00:00Z", allowed_transitions: ["LODGED", "CANCELLED"] });
    await userEvent.setup().click(screen.getByRole("button", { name: "Transit order actions" }));
    expect(await screen.findByRole("menuitem", { name: "Send the Signed Copy" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Send Again" })).toBeNull();
  });
});

describe("recording the declaration", () => {
  it("says what it does to the file, and sends the number", async () => {
    const user = userEvent.setup();
    const changed = order({ status: "SIGNED", allowed_transitions: ["LODGED", "CANCELLED"] });
    await user.click(screen.getByRole("button", { name: "Record Declaration" }));
    const box = await screen.findByRole("dialog", { name: "Record the Customs Declaration" });
    expect(box).toHaveTextContent("Its file takes this number and completes its declaration milestone, if it has one.");
    await user.type(within(box).getByRole("textbox", { name: /Declaration Reference/ }), "2026 IM4 034127");
    await user.click(within(box).getByRole("button", { name: "Record Declaration" }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(h.calls).toEqual([{ path: "/transit-orders/to-1/lodge", method: "POST", body: { declaration_ref: "2026 IM4 034127" } }]);
  });
});

describe("cancelling a paper", () => {
  it("asks why first, and sends the reason", async () => {
    const user = userEvent.setup();
    const changed = order({}, MANAGER);
    await menu("Transit order actions");
    await user.click(screen.getByRole("menuitem", { name: "Cancel Order" }));
    const box = await screen.findByRole("dialog", { name: "Cancel This Transit Order" });
    const confirm = within(box).getByRole("button", { name: "Cancel Order" });
    expect(confirm).toBeDisabled();
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "  The client withdrew  ");
    await user.click(confirm);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(h.calls).toEqual([{ path: "/transit-orders/to-1/cancel", method: "POST", body: { reason: "The client withdrew" } }]);
  });

  it("keeps the window and what was typed when it is refused", async () => {
    const user = userEvent.setup();
    note({}, MANAGER, { "/delivery-notes/dn-1/cancel": apiError(409, "This note was already delivered.") });
    await menu("Delivery note actions");
    await user.click(screen.getByRole("menuitem", { name: "Cancel Note" }));
    const box = await screen.findByRole("dialog", { name: "Cancel This Delivery Note" });
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "Wrong address");
    await user.click(within(box).getByRole("button", { name: "Cancel Note" }));
    expect(await within(box).findByText("This note was already delivered.")).toBeInTheDocument();
    expect(within(box).getByRole("textbox", { name: /Reason/ })).toHaveValue("Wrong address");
  });
});

/** DEL-01: the same buttons in the same places as a transit order. */
describe("what a delivery note offers", () => {
  const SENT = { sent_at: "2026-12-26T10:00:00Z" };

  it("a draft goes for approval, or asks for what it is missing", async () => {
    const edit = vi.fn();
    note({ status: "DRAFT", approval_state: null, allowed_transitions: ["ISSUED", "CANCELLED"] });
    expect(offered()).toEqual(["Send for Approval", "View", "Edit", "Delivery note actions"]);
    cleanup();
    note({ status: "DRAFT", approval_state: null, issue_blockers: ["containers"] as never }, OPERATIONS, {}, edit);
    await userEvent.setup().click(screen.getByRole("button", { name: "Complete the Note" }));
    expect(edit).toHaveBeenCalledWith();
  });

  it("is locked while it waits; whoever may decide does it here", () => {
    note({ status: "DRAFT", approval_state: "PENDING", allowed_transitions: ["ISSUED", "CANCELLED"] });
    expect(offered()).toEqual(["Withdraw", "View", "Delivery note actions"]);
    cleanup();
    note({ status: "DRAFT", approval_state: "PENDING", approval: { approval_task_id: "t1", waits_for: null, may_decide: true, can_override: false } });
    expect(offered()).toEqual(["Approve", "Reject", "View", "Delivery note actions"]);
  });

  it("approved, it goes to the client; sent, the delivery is what comes next", async () => {
    note();
    expect(offered()).toEqual(["Send to Client", "View", "Request Unlock", "Delivery note actions"]);
    expect(await menu("Delivery note actions")).toContain("Confirm Delivery");
    cleanup();
    note(SENT);
    expect(offered()).toEqual(["Confirm Delivery", "View", "Request Unlock", "Delivery note actions"]);
    expect(await menu("Delivery note actions")).toEqual(expect.arrayContaining(["Send Again", "Print", "History"]));
  });

  it("does not go out before we have signed it", async () => {
    note({ awaits_our_signature: true });
    expect(offered()).not.toContain("Send to Client");
    expect(await menu("Delivery note actions")).not.toContain("Send to Client");
  });

  it("delivered, nothing on it is opened again: what is sent is the signed copy", async () => {
    note({ status: "DELIVERED", proof: "SIGNED", allowed_transitions: [], ...SENT });
    expect(offered()).toEqual(["View", "Delivery note actions"]);
    expect(await menu("Delivery note actions")).toEqual(["Send the Signed Copy", "Print", "History"]);
  });

  it("delivered without a signature, the signed copy is the step, and they may still sign online (BIL-10)", async () => {
    note({ status: "DELIVERED", proof: "NONE", allowed_transitions: [], ...SENT });
    expect(offered()).toEqual(["Client Signed on Paper", "View", "Delivery note actions"]);
    expect(await menu("Delivery note actions")).toEqual(["Send Again", "Print", "History"]);
    cleanup();
    // Confirmed before anybody was asked how: offered, never pressed.
    note({ status: "DELIVERED", proof: null, allowed_transitions: [], ...SENT });
    expect(offered()).toEqual(["View", "Delivery note actions"]);
    expect(await menu("Delivery note actions")).toEqual(["Send the Signed Copy", "Client Signed on Paper", "Print", "History"]);
  });

  it("asks why before it opens an approved one, and changes nothing by itself", async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    note(SENT, OPERATIONS, {}, edit);
    await user.click(screen.getByRole("button", { name: "Request Unlock" }));
    const box = await screen.findByRole("dialog", { name: "Unlock This Delivery Note" });
    expect(box).toHaveTextContent("Nothing changes until you save your correction. The note keeps its number, but the client's link stops working");
    await user.type(within(box).getByRole("textbox", { name: /Reason/ }), "They moved to gate 4");
    await user.click(within(box).getByRole("button", { name: "Unlock and Edit" }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith("They moved to gate 4"));
    expect(h.calls).toEqual([]);
  });

  it("refused by the client, correcting it is the step, with their reason", async () => {
    const edit = vi.fn();
    note({ ...SENT, client_refusal: { reason: "One box is missing", name: "Awa Ndiaye", at: "2026-12-26" } }, OPERATIONS, {}, edit);
    await userEvent.setup().click(screen.getByRole("button", { name: "Correct the Note" }));
    expect(edit).toHaveBeenCalledWith("One box is missing");
  });
});

describe("confirming a delivery", () => {
  const open = async (over = {}) => {
    const user = userEvent.setup();
    note({ sent_at: "2026-12-26T10:00:00Z", ...over } as never);
    await user.click(screen.getByRole("button", { name: "Confirm Delivery" }));
    const box = await screen.findByRole("dialog", { name: "Confirm Delivery" });
    return { user, box, save: within(box).getByRole("button", { name: "Confirm Delivery" }) };
  };

  it("never suggests who received the goods, and sends who, when, why there is no copy and what they noted", async () => {
    const { user, box, save } = await open({ contact_person: "Hervé Kamga" });
    expect(within(box).getByRole("textbox", { name: /Received By/ })).toHaveValue("");
    await user.type(within(box).getByRole("textbox", { name: /Received By/ }), "Awa Ndiaye");
    await user.type(within(box).getByRole("textbox", { name: /Reservations/ }), "One carton torn");
    // The signed copy is what it asks for first, and it waits for it.
    expect(within(box).getByRole("radio", { name: "Signed Copy" })).toBeChecked();
    expect(save).toBeDisabled();
    await user.click(within(box).getByRole("radio", { name: "No Proof Yet" }));
    expect(save).toBeDisabled();
    await user.type(within(box).getByRole("textbox", { name: /Why There Is No Signed Copy/ }), "The driver brings it tomorrow");
    expect(box).toHaveTextContent("It will read Delivered, Not Signed.");
    await user.click(save);
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].path).toBe("/delivery-notes/dn-1/deliver");
    expect(h.calls[0].body).toMatchObject({ received_by_name: "Awa Ndiaye", reservations: "One carton torn", proof: "NONE", reason: "The driver brings it tomorrow" });
    expect(h.calls[0].body).not.toHaveProperty("signature_vault_id");
    expect(String(h.calls[0].body.received_at)).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
  });

  it("the client's message needs the message, not a reason alone", async () => {
    const { user, box, save } = await open();
    await user.type(within(box).getByRole("textbox", { name: /Received By/ }), "Awa Ndiaye");
    await user.click(within(box).getByRole("radio", { name: "Client's Message" }));
    await user.type(within(box).getByRole("textbox", { name: /Why There Is No Signed Copy/ }), "They confirmed by email");
    expect(save).toBeDisabled();
  });
});

describe("a delivery nobody has signed for (BIL-10)", () => {
  const handed = { status: "DELIVERED", proof: "MESSAGE", received_by_name: "Awa Ndiaye", received_at: "2026-12-27T10:00:00Z", proof_vault_id: "v1", proof_reason: "They confirmed by email" };

  it("reads as not signed wherever its state is shown", () => {
    render(<PaperPills kind="DELIVERY_NOTE" paper={handed as never} />);
    expect(screen.getByText("Delivered, Not Signed")).toBeInTheDocument();
    expect(paperHint("DELIVERY_NOTE", handed as never)).toMatch(/confirmed the delivery by message, and has not signed/);
    expect(paperHint("DELIVERY_NOTE", { ...handed, proof: "SIGNED" } as never)).toBe("Signed for by the client, so it is locked.");
  });

  it("says who has the goods and why, never as their signature", () => {
    render(<PaperSignatures order={noteSignatures(handed as never) as never} />);
    expect(screen.getByText("Not signed yet")).toBeInTheDocument();
    expect(screen.getByText(/Handed to Awa Ndiaye/)).toBeInTheDocument();
    expect(screen.getByText("They confirmed by email")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View Message" })).toBeInTheDocument();
    expect(screen.queryByText(/By hand/)).toBeNull();
  });
});

/* Found by clicking, 01/01/2027: a printed copy they signed was shown as signed online. */
describe("how the client signed", () => {
  const signed = { status: "SIGNED", signed_at: "2026-12-29T10:00:00Z", signed_by_name: "Paul Example", signature_request_id: "r1" };
  const byHand = { name: "Paul Example", title: null, signed_at: signed.signed_at, by_hand: true, copy: "v9", confirmed_by: "Ada Test", confirmed_at: signed.signed_at };
  const shows = (over: object) => render(<PaperSignatures order={{ ...signed, ...over } as never} />);

  it("online, when they did it online", () => {
    shows({ client_signature: { name: "Paul Example", title: null, signed_at: signed.signed_at } });
    expect(screen.getByText("Online, 29 Dec 2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View Signed Copy" })).toBeNull();
  });

  it("by hand, with who confirmed it, when, and the copy itself", () => {
    shows({ client_signature: byHand });
    expect(screen.getByText("By hand. Confirmed by Ada Test, 29 Dec 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View Signed Copy" })).toBeInTheDocument();
    expect(screen.queryByText(/Online/)).toBeNull();
  });

  it("by hand on one day and filed by us on another, with no request at all", () => {
    shows({ signature_request_id: null, signature_vault_id: "v9", client_signature: { ...byHand, confirmed_at: "2026-12-31T10:00:00Z" } });
    expect(screen.getByText("By hand, 29 Dec 2026. Confirmed by Ada Test, 31 Dec 2026")).toBeInTheDocument();
  });
});

describe("Send to Client", () => {
  const DEFAULTS = {
    to: "h.kamga@client.example",
    cc: [],
    contacts: [
      { name: "Hervé Kamga", email: "h.kamga@client.example", role: "Buyer", language: "FR" },
      { name: "Acme", email: "office@client.example", role: null, language: "EN" },
    ],
    client_name: "Acme",
    language: "FR",
    languages: ["EN", "FR"],
    subject: { EN: "Transit order, file F-1", FR: "Ordre de transit, dossier F-1" },
    message: { EN: "Dear Sir or Madam,\n\nPlease find attached the transit order.", FR: "Madame, Monsieur,\n\nVeuillez trouver ci-joint l'ordre de transit." },
    sign_online: { available: true, reason: null },
  };
  const routes = { "/transit-orders/to-1/send-defaults": DEFAULTS, "/transit-orders/to-1/send": { ref: "TRO-1", mail: { delivered: true, suppressed: false, reason: null, to: "office@client.example", cc: [], signing: true, sign_before: "2027-01-06" } } };

  const FROM = { mailboxes: [{ id: "00000000-0000-4000-8000-0000000000a1", address: "me@company.example", is_default: true }, { id: "00000000-0000-4000-8000-0000000000a2", address: "info@company.example" }], company: "ops@company.example", selected: null };
  const talk = (n: number, subject: string, to: string[], cc: string[] = [], box = FROM.mailboxes[1]) => ({
    conversation_id: `00000000-0000-4000-8000-00000000000${n}`, subject, reply_subject: `Re: ${subject}`, participants: [...to, ...cc], to, cc,
    connection_id: box.id, mailbox: box.address, with: "Hervé Kamga", preview: "The pumps are on the vessel", last_message_at: "2026-12-24T10:00:00Z",
  });

  /** MAIL-1: "attach to an existing conversation thread ... your To and Cc already prefills ... we should never change the subject". */
  it("opens inside the conversation of the file: its mailbox, its people, its subject locked", async () => {
    const user = userEvent.setup();
    const about = talk(1, "Arrival of the pumps", ["h.kamga@client.example"], ["boss@client.example"]);
    const other = talk(2, "Invoice question", ["someone@client.example"], ["office@client.example"]);
    order({}, OPERATIONS, {
      ...routes,
      "/transit-orders/to-1/send-defaults": { ...DEFAULTS, to: "office@client.example", from: FROM, conversation: { suggested: about } },
      "/transit-orders/to-1/conversations": [about, other],
    });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    expect(await within(box).findByRole("combobox", { name: "From" })).toHaveValue(FROM.mailboxes[1].id);
    expect(within(box).getByRole("checkbox", { name: "Attach to an Existing Conversation" })).toBeChecked();
    expect(within(box).getByRole("button", { name: "Conversation" })).toHaveTextContent("Arrival of the pumps");
    expect(within(box).getByRole("textbox", { name: /^Subject/ })).toHaveValue("Re: Arrival of the pumps");
    expect(within(box).getByRole("textbox", { name: /^Subject/ })).toHaveAttribute("readonly");
    expect(within(box).getByRole("textbox", { name: /^To/ })).toHaveValue("h.kamga@client.example");
    expect(box).toHaveTextContent("boss@client.example");
    expect(within(box).queryByRole("combobox", { name: "Bcc" })).toBeNull();

    // Found by what was written in it: its subject has none of these words. The
    // contact who is on it is written to, and the others are copied.
    await user.click(within(box).getByRole("button", { name: "Conversation" }));
    await user.type(await screen.findByRole("combobox", { name: "Conversation" }), "vessel");
    await user.click(await screen.findByRole("option", { name: /Invoice question/ }));
    expect(within(box).getByRole("textbox", { name: /^To/ })).toHaveValue("office@client.example");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).toMatchObject({ to: "office@client.example", cc: ["someone@client.example"], conversation_id: other.conversation_id, from_connection_id: FROM.mailboxes[1].id, sign_online: true });
  });

  it("another From takes the conversation off and says so; the box unticked is a new email", async () => {
    const user = userEvent.setup();
    const suggested = talk(1, "Arrival", ["h.kamga@client.example"], ["boss@client.example"]);
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, from: FROM, conversation: { suggested } } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    await user.click(await within(box).findByRole("combobox", { name: "From" }));
    await user.click(await screen.findByRole("option", { name: "me@company.example" }));
    expect(box).toHaveTextContent("The conversation you chose is in info@company.example, so it was taken off.");
    expect(within(box).getByRole("button", { name: "Conversation" })).toHaveTextContent("Search This Mailbox");
    // Ticked with none chosen: it is not sent, and it says what is missing.
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    expect(box).toHaveTextContent("Choose a conversation, or untick the box to send a new email.");
    expect(h.calls).toHaveLength(0);

    await user.click(within(box).getByRole("checkbox"));
    expect(within(box).queryByRole("button", { name: "Conversation" })).toBeNull();
    expect(within(box).getByRole("textbox", { name: /^Subject/ })).toHaveValue("Ordre de transit, dossier F-1");
    expect(within(box).getByRole("textbox", { name: /^To/ })).toHaveValue(DEFAULTS.to);
    await user.type(within(box).getByRole("combobox", { name: "Bcc" }), "file@company.example");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).toMatchObject({ from_connection_id: FROM.mailboxes[0].id, bcc: ["file@company.example"], cc: DEFAULTS.cc });
    expect(h.calls[0].body).not.toHaveProperty("conversation_id");
  });

  it("the company's address keeps no conversations: ticking the box moves From to the sender's mailbox, and back", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, from: FROM, conversation: { suggested: null } } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    const from = await within(box).findByRole("combobox", { name: "From" });
    expect(from).toHaveTextContent("ops@company.example");
    await user.click(within(box).getByRole("checkbox"));
    expect(from).toHaveTextContent("me@company.example");
    expect(box).toHaveTextContent("so this now leaves from me@company.example.");
    await user.click(within(box).getByRole("checkbox"));
    expect(from).toHaveTextContent("ops@company.example");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).not.toHaveProperty("from_connection_id");
  });

  it("somebody with no mailbox reads the company's address, and is asked nothing", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, from: { mailboxes: [], company: "ops@company.example", selected: null } } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    expect(await within(box).findByRole("textbox", { name: "From" })).toHaveValue("ops@company.example");
    expect(within(box).queryByRole("checkbox")).toBeNull();
  });

  it("opens in the client's language, and follows the contact who is picked", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, routes);
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    expect(await within(box).findByRole("textbox", { name: /Subject/ })).toHaveValue("Ordre de transit, dossier F-1");
    await user.click(within(box).getByRole("button", { name: "Acme" }));
    expect(within(box).getByRole("textbox", { name: /^To/ })).toHaveValue("office@client.example");
    expect(within(box).getByRole("textbox", { name: /Subject/ })).toHaveValue("Transit order, file F-1");
    // Nobody here has a mailbox to answer from, so no conversation is offered.
    expect(within(box).queryByRole("button", { name: "Conversation" })).toBeNull();
    // The link to sign is on every one of them, and is not a choice (TRO-04).
    expect(within(box).queryByRole("checkbox")).toBeNull();
    expect(box).toHaveTextContent("a button to view it and sign online");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).toMatchObject({ to: "office@client.example", language: "EN", subject: "Transit order, file F-1", sign_online: true });
    expect(await screen.findByText("Sent to office@client.example.")).toBeInTheDocument();
  });

  /** DEL-14: the box was empty, and the client read words the sender had never seen. */
  it("the message is already written in the client's language, and yours to change", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, routes);
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    const message = await within(box).findByRole("textbox", { name: /^Message/ });
    expect(message).toHaveValue(DEFAULTS.message.FR);
    // It follows the language like the subject, until somebody writes their own.
    await user.click(within(box).getByRole("button", { name: "Acme" }));
    expect(message).toHaveValue(DEFAULTS.message.EN);
    await user.type(message, "\n\nSee you on Friday.");
    await user.click(within(box).getByRole("radio", { name: "FR" }));
    expect(message).toHaveValue(`${DEFAULTS.message.EN}\n\nSee you on Friday.`);
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.message).toBe(`${DEFAULTS.message.EN}\n\nSee you on Friday.`);
  });

  it("left as it opened, the server writes it, for the way the document travels", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, routes);
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    await user.click(await within(box).findByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.message).toBeNull();
  });

  /** SIG-23: only somebody the client named may sign, so a paper nobody could sign does not leave. */
  it("asks who may sign when nobody is listed, filled in from the contact, and lists them", async () => {
    const user = userEvent.setup();
    const signatories = { needed: true, company: "Acme", people: [] };
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, signatories } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    const ask = await within(box).findByRole("region", { name: "Who May Sign" });
    // The company's own address: a company does not sign, so its name is not offered as a person's.
    await user.click(within(box).getByRole("button", { name: "Acme" }));
    expect(within(ask).getByRole("textbox", { name: /Full Name/ })).toHaveValue("");
    expect(within(ask).getByRole("textbox", { name: /Their Email/ })).toHaveValue("office@client.example");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    expect(ask).toHaveTextContent("Their full name is required.");
    expect(h.calls).toHaveLength(0);

    await user.click(within(box).getByRole("button", { name: /Hervé Kamga/ }));
    expect(within(ask).getByRole("textbox", { name: /Full Name/ })).toHaveValue("Hervé Kamga");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.signatory).toMatchObject({ full_name: "Hervé Kamga", email: "h.kamga@client.example" });
  });

  it("says who may sign when somebody is listed, and names nobody unless asked to", async () => {
    const user = userEvent.setup();
    const signatories = { needed: false, company: "Acme", people: [{ signatory_id: "s-1", full_name: "Awa Example", role: "Manager", email: "awa@client.example" }] };
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, signatories } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    expect(await within(box).findByText(/Awa Example · Manager/)).toBeInTheDocument();
    expect(within(box).queryByRole("textbox", { name: /Their Email/ })).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body).not.toHaveProperty("signatory");
  });

  it("says the contact it goes to may not sign, and one button names them as well", async () => {
    const user = userEvent.setup();
    const signatories = { needed: false, company: "Acme", people: [{ signatory_id: "s-1", full_name: "Awa Example", role: "Manager", email: "awa@client.example" }] };
    order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send-defaults": { ...DEFAULTS, signatories } });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    await user.click(await within(box).findByRole("button", { name: /Hervé Kamga/ }));
    expect(within(box).getByText("Not on the list of who may sign")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Add to Who May Sign" }));
    expect(within(box).getByRole("textbox", { name: /Full Name/ })).toHaveValue("Hervé Kamga");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.signatory).toMatchObject({ full_name: "Hervé Kamga", email: "h.kamga@client.example" });
  });

  it("asks nobody we do not know to sign online", async () => {
    const user = userEvent.setup();
    order({}, OPERATIONS, routes);
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    const to = await within(box).findByRole("textbox", { name: /^To/ });
    await user.clear(to);
    await user.type(to, "someone@else.example");
    expect(within(box).getByText("This address cannot sign online.")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.sign_online).toBe(false);
  });

  it("reads the refusal in the window, and shows the page the paper as it now is", async () => {
    const user = userEvent.setup();
    const changed = order({}, OPERATIONS, { ...routes, "/transit-orders/to-1/send": apiError(502, "The mail server did not answer.") });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    await user.click(await within(box).findByRole("button", { name: "Send to Client" }));
    expect(await within(box).findByText("The mail server did not answer.")).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
  });
});

/** TEST withholds every email (PSL-01): the order moves on, and never says that somebody has it. */
describe("sending in TEST", () => {
  const SENT = { sent_at: "2026-12-26T09:00:00Z", sent_to: "awa@client.example", sent_by_name: "Brice Test" };
  const papers = async () => {
    const user = userEvent.setup();
    const { unmount } = show(
      <>
        <OrderActions order={{ ...ORDER, ...SENT } as never} onEdit={() => {}} onChanged={() => {}} />
        <SentPanel paper={SENT as never} />
        <PaperSignatures order={{ ...ORDER, ...SENT } as never} />
      </>,
      OPERATIONS,
      { "/transit-orders/to-1/history": [{ what: "SENT", by: "Brice Test", at: SENT.sent_at, note: null }] },
    );
    const page = document.body.textContent || "";
    await menu("Transit order actions");
    await user.click(screen.getByRole("menuitem", { name: "History" }));
    const [line] = await within(await screen.findByRole("dialog", { name: "Transit Order History" })).findAllByRole("listitem");
    const history = line.textContent || "";
    unmount();
    return { page, history };
  };
  afterEach(() => vi.restoreAllMocks());

  it("says on the order and in its history that no email was sent, and in LIVE that it was", async () => {
    const mode = vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    const test = await papers();
    expect(test.page).toContain("No Email Was Sent (Test Mode)");
    expect(test.page).toContain("Test mode: no email was sent to awa@client.example, 26 Dec 2026");
    expect(test.page).not.toMatch(/Sent to|Sent By/);
    expect(test.history).toMatch(/^Test mode: no email was sentBrice Test/);

    mode.mockReturnValue("live");
    const live = await papers();
    expect(live.page).toContain("Sent to the Client");
    expect(live.page).toContain("Sent to awa@client.example, 26 Dec 2026");
    expect(live.page).not.toMatch(/no email/i);
    expect(live.history).toMatch(/^Sent to the clientBrice Test/);
  });

  it("says it in the window, before and after", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    const user = userEvent.setup();
    order({}, OPERATIONS, {
      "/transit-orders/to-1/send-defaults": { to: "awa@client.example", cc: [], contacts: [], client_name: "Acme", language: "EN", languages: ["EN"], subject: { EN: "Transit order" }, message: { EN: "Dear Sir or Madam,", FR: "Madame, Monsieur," }, sign_online: null },
      "/transit-orders/to-1/send": { ref: "TRO-1", mail: { delivered: false, suppressed: true, reason: "TEST does not send emails or client links.", to: "awa@client.example", cc: [], signing: false, sign_before: null } },
    });
    await user.click(screen.getByRole("button", { name: "Send to Client" }));
    const box = await screen.findByRole("dialog", { name: "Send Transit Order" });
    expect(await within(box).findByText("Test mode sends no email")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    const done = await screen.findByRole("dialog", { name: "No Email Was Sent · TRO-1" });
    expect(done).toHaveTextContent("TEST does not send emails or client links.");
  });
});

describe("the transit order form", () => {
  const PREFILL = {
    body: {
      dossier_id: "d-1",
      entity_id: "e-1",
      customs_regime: null,
      service_direction: "EXPORT",
      declared_currency: "EUR",
      lines: [{ label: "Cocoa beans", marks: "02*40'HC", packages: 24, weight: "48 000 KG" }],
    },
    inferred: ["service_direction"],
  };
  const routes = {
    "/transit-orders/prefill": PREFILL,
    "/transit-orders/currencies": [
      { code: "XAF", name: "CFA Franc", rate_to_xaf: 1 },
      { code: "EUR", name: "Euro", rate_to_xaf: 655.957, rate_as_of_date: "2026-12-23" },
    ],
    "/transit-orders/document-types": [],
    "/financial-dictionary/refs": REGIMES,
    "/entities": [{ entity_id: "e-1", legal_name: "Acme SARL" }],
    "/operations": [{ dossier_id: "d-1", ref: "F-1", client_name: "Acme" }],
    "/operations/d-1/shipment-details": {
      dossier: { dossier_id: "d-1", ref: "F-1", status: "OPEN" },
      field_set: null,
      facets: { COMMODITY: { role: "COMMODITY", label: "Commodity", value: "Cocoa", parts: [] } },
      facet_order: ["COMMODITY"],
      route_label: "Kribi → Antwerp",
      groups: [],
      containers: { enabled: false, lines: [] },
      completeness: { total: 0, filled: 0, missing_required: [], is_complete: false },
    },
    "/transit-orders": { transit_order_id: "to-2" },
  };
  const open = (dossierId?: string, over: Record<string, RouteFixture> = {}, grants: Record<string, string[]> = OPERATIONS) => {
    const onSaved = vi.fn();
    show(<TransitForm row={null} dossierId={dossierId} onClose={() => {}} onSaved={onSaved} />, grants, { ...routes, ...over });
    return onSaved;
  };

  it("leaves the customs regime to be chosen, and asks for the other one only when that is the answer", async () => {
    open();
    const regime = await screen.findByRole("combobox", { name: /Customs Regime/ });
    expect(regime).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: /Other Regime/ })).toBeNull();
    choose(regime, "Another regime");
    expect(screen.getByRole("textbox", { name: /Other Regime/ })).toBeInTheDocument();
  });

  /** The company's own list, one for every service, and a missing one added without leaving the order (FIL-01). */
  it("offers the company's regimes by name, and adds one that is missing", async () => {
    const user = userEvent.setup();
    // One path answers both: the list, and the regime it was just given.
    const added = { ref_id: "r-3", kind: "CUSTOMS_REGIME", code: "IM5", name_fr: "Admission temporaire", name_en: "Temporary Admission" };
    open("d-1", { "/financial-dictionary/refs": Object.assign([...REGIMES], added) }, { ...OPERATIONS, "MOD-84": ["read", "create"] });
    const regime = await screen.findByRole("combobox", { name: /Customs Regime/ });
    await untilOffered(regime, "END (IM9) Direct Clearance");
    expect(optionsOf(regime)).toEqual(expect.arrayContaining(["IMP (IM4) Home UseThe goods stay in the country, and the duties and taxes are paid.", "EX1 Permanent Export", "Another regime"]));

    await user.click(screen.getByRole("button", { name: "Add a Customs Regime" }));
    const box = await screen.findByRole("dialog", { name: "New Customs Regime" });
    await user.click(within(box).getByRole("button", { name: "Add to the List" }));
    expect(within(box).getByText("Enter at least one of the two codes.")).toBeInTheDocument();
    // A refused save puts the cursor on the first empty field, one moment later.
    const camcis = within(box).getByRole("textbox", { name: /CAMCIS Code/ });
    await waitFor(() => expect(camcis).toHaveFocus());
    await user.type(camcis, "adt");
    await user.type(within(box).getByRole("textbox", { name: /Old Code/ }), "im5");
    await user.type(within(box).getByRole("textbox", { name: /Name \(FR\)/ }), "Admission temporaire");
    await user.type(within(box).getByRole("textbox", { name: /Name \(EN\)/ }), "Temporary Admission");
    await user.click(within(box).getByRole("button", { name: "Add to the List" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New Customs Regime" })).toBeNull());
    expect(h.calls.find((c) => c.path === "/financial-dictionary/refs")?.body).toEqual({
      kind: "CUSTOMS_REGIME", code: "IM5", name_fr: "Admission temporaire", name_en: "Temporary Admission",
      extra: { camcis: "ADT", direction: null, when_fr: null, when_en: null },
    });
    expect(regime).toHaveValue("IM5");
  });

  /** "Choosing Other must let you write which document it is" (TRO-06). */
  it("asks for the name of the other document, and saves it", async () => {
    const user = userEvent.setup();
    open("d-1", { "/transit-orders/document-types": [{ code: "INVOICE", label_en: "Invoice", label_fr: "Facture" }, { code: "OTHER", label_en: "Other", label_fr: "Autres" }] });
    expect(await screen.findByDisplayValue("Cocoa beans")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Name of the Other Document/ })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Invoice" }));
    await user.click(screen.getByRole("checkbox", { name: "Other" }));
    await user.type(screen.getByRole("textbox", { name: /Name of the Other Document/ }), "Fumigation certificate");
    // As many as there are (TO-1): one is taken out again, and one left empty is nobody's.
    for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole("button", { name: "Add Another Document" }));
    await user.type(screen.getByRole("textbox", { name: /Name of the Other Document 2/ }), "Wrong one");
    await user.type(screen.getByRole("textbox", { name: /Name of the Other Document 3/ }), "Health certificate");
    await user.click(screen.getByRole("button", { name: "Remove document 2" }));
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].body.submitted_docs).toEqual([{ code: "INVOICE" }, { code: "OTHER", note: "Fumigation certificate" }, { code: "OTHER", note: "Health certificate" }]);
  });

  /** Owner, 26/12/2026: a file has one transit order. */
  const HAS = { transit_order_id: "to-9", ot_number: "TRO-2026-0018", status: "SIGNED", approval_state: "APPROVED" };

  it("shows the order a file already has, in place of a form nobody could save", async () => {
    open("d-1", { "/transit-orders/prefill": { ...PREFILL, existing: HAS } });
    expect(await screen.findByText("This file already has its transit order.")).toBeInTheDocument();
    expect(screen.getByText("TRO-2026-0018")).toBeInTheDocument();
    expect(screen.getByText("Signed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open It" })).toHaveAttribute("href", "/operations/transit-orders/to-9");
    expect(screen.queryByRole("button", { name: "Save Draft" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /Declared Value/ })).toBeNull();
  });

  it("shows it too when somebody else wrote it in the meantime", async () => {
    const user = userEvent.setup();
    open("d-1", { "/transit-orders": apiError(409, "This file has one.", "DUPLICATE_ORDER", { existing: HAS } as never) });
    await screen.findByDisplayValue("Cocoa beans");
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    expect(await screen.findByRole("link", { name: "Open It" })).toHaveAttribute("href", "/operations/transit-orders/to-9");
    expect(screen.queryByRole("button", { name: "Create Another" })).toBeNull();
  });

  it("is filled from the file, and saves what is on it", async () => {
    const user = userEvent.setup();
    const saved = open("d-1");
    expect(await screen.findByDisplayValue("Cocoa beans")).toBeInTheDocument();
    expect(screen.getByDisplayValue("02*40'HC")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Direction/ })).toHaveValue("EXPORT");
    expect(await screen.findByText(/1 EUR = 655\.957 XAF/)).toBeInTheDocument();
    await untilOffered(screen.getByRole("combobox", { name: /Customs Regime/ }), "EX1");
    choose(screen.getByRole("combobox", { name: /Customs Regime/ }), "EX1");
    await user.type(screen.getByRole("textbox", { name: /Declared Value/ }), "1000");
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const [call] = h.calls;
    expect(call).toMatchObject({ path: "/transit-orders", method: "POST" });
    expect(call.body).toMatchObject({ dossier_id: "d-1", customs_regime: "EX1", customs_regime_other: null, declared_value: 1000, declared_currency: "EUR" });
    expect(call.body.lines).toEqual([expect.objectContaining({ label: "Cocoa beans", marks: "02*40'HC", packages: 24, weight: "48 000 KG" })]);
  });
});

describe("the delivery note form", () => {
  /** DEL-06: no need to leave the note to put a container on the file. */
  it("adds a number the file does not have to the file, from the note", async () => {
    const user = userEvent.setup();
    const picked = vi.fn();
    const counted = vi.fn();
    const Host = () => {
      const [boxes, setBoxes] = React.useState<api.DeliveryNoteContainer[]>([]);
      picked(boxes);
      return <ContainerPicker dossierId="d-1" selected={boxes} onChange={setBoxes} onAddedToFile={counted} />;
    };
    show(<Host />, { ...OPERATIONS, "MOD-29": ["read", "edit"] }, {
      "/delivery-notes/available-containers": [{ dossier_container_unit_id: "u-1", container_no: "MSKU1234560", container_type_code: "FT40HC", container_type: "40HC" }],
      "/financial-dictionary/refs": [{ ref_id: "t-40", kind: "CONTAINER_TYPE", code: "FT40HC", name_en: "40' HC", name_fr: "40' HC" }],
      "/operations/d-1/containers": { dossier_container_unit_id: "u-9", container_no: "MSKU1234586" },
    });
    await user.type(await screen.findByRole("textbox", { name: /Container Not on the File/ }), "msku1234586");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(picked).toHaveBeenLastCalledWith([{ container_no: "MSKU1234586" }]);
    // The file has one type of container, so that is what it is.
    await user.click(await screen.findByRole("button", { name: "Add to the File" }));
    await waitFor(() => expect(picked).toHaveBeenLastCalledWith([{ dossier_container_unit_id: "u-9" }]));
    expect(h.calls).toEqual([{ path: "/operations/d-1/containers", method: "POST", body: { container_no: "MSKU1234586", container_type_ref_id: "t-40" } }]);
    // The window counts the file's containers again.
    expect(counted).toHaveBeenCalledTimes(1);
  });

  /** OPS-15: six digits were let through, here and on the file. */
  it("wants all seven digits of a typed number, and only warns of a last one that does not match", async () => {
    const user = userEvent.setup();
    const Host = () => {
      const [boxes, setBoxes] = React.useState<api.DeliveryNoteContainer[]>([]);
      return <ContainerPicker dossierId="d-1" selected={boxes} onChange={setBoxes} />;
    };
    show(<Host />, OPERATIONS, { "/delivery-notes/available-containers": [] });
    const typing = await screen.findByRole("textbox", { name: /Container Not on the File/ });
    await user.type(typing, "MSKU123456{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("A container number is four letters and seven digits, like MSKU1234565.");
    expect(typing).toHaveValue("MSKU123456");
    await user.type(typing, "{Backspace}");
    expect(screen.queryByRole("alert")).toBeNull();
    // Said when the box is left too, without pressing Add.
    await user.tab();
    expect(screen.getByRole("alert")).toHaveTextContent("A container number is four letters and seven digits, like MSKU1234565.");
    await user.type(typing, "67");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("Check this number: its last digit does not match the others.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove MSKU1234567" })).toBeInTheDocument();
    expect(typing).toHaveValue("");
  });

  it("corrects an approved note in one move: the reason goes with the change, and its file does not", async () => {
    const user = userEvent.setup();
    const row = { ...NOTE, entity_id: "e-1", consignee: "Acme", address: "Gate 3", containers: [], lines: [] } as unknown as api.DeliveryNote;
    show(<DeliveryForm note={row} unlock="They moved" onClose={() => {}} onSaved={() => {}} />, OPERATIONS, {
      "/delivery-notes/prefill": { body: {}, inferred: [], file: { ref: "F-1", captures_containers: false, captures_cargo: true } },
      "/operations": [{ dossier_id: "d-1", ref: "F-1", client_name: "Acme" }],
      "/delivery-notes/dn-1": row,
    });
    expect(screen.getByRole("dialog", { name: "Edit DN-1" })).toHaveTextContent("Nothing changes until you save your correction.");
    const address = screen.getByDisplayValue("Gate 3");
    await user.clear(address);
    await user.type(address, "Gate 4");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ path: "/delivery-notes/dn-1", method: "PATCH", body: { unlock_reason: "They moved", address: "Gate 4", consignee: "Acme" } });
    expect(h.calls[0].body.dossier_id).toBeUndefined();
  });

  it("is filled from the file, and names its boxes by the file's own", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    show(<DeliveryForm dossierId="d-1" onClose={() => {}} onSaved={onSaved} />, OPERATIONS, {
      "/delivery-notes/prefill": {
        body: {
          dossier_id: "d-1",
          consignee: "Acme",
          contact_person: "Hervé Kamga",
          phone: "+237 6 99 00 11 22",
          containers: [{ dossier_container_unit_id: "u-1", container_no: "MSKU1234560", seal_no: "SL1" }],
          lines: [],
        },
        inferred: ["consignee"],
        file: { ref: "F-1", title: "Cocoa", client_name: "Acme", service_name_en: "Sea Freight Import", captures_containers: true },
      },
      "/delivery-notes/available-containers": [
        { dossier_container_unit_id: "u-1", container_no: "MSKU1234560", seal_no: "SL1", container_type: "40HC" },
      ],
      "/operations": [{ dossier_id: "d-1", ref: "F-1", client_name: "Acme" }],
      "/delivery-notes": { delivery_note_id: "dn-2" },
    });
    expect(await screen.findByDisplayValue("Acme")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Hervé Kamga")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.calls[0]).toMatchObject({ path: "/delivery-notes", method: "POST" });
    expect(h.calls[0].body.containers).toEqual([expect.objectContaining({ dossier_container_unit_id: "u-1" })]);
  });
});
