/**
 * The 360's Pending Approval card (D1, audit A-04): it says what changes, from
 * and to, and who raised it; Approve is offered only to someone who may decide
 * it, never to the person who raised it (the CEO excepted, asked first); a
 * rejection always says why.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PendingChangesCard } from "./pending-changes-card";
import { mayDecide } from "./pending-changes";
import type { PendingChange } from "@/lib/masterdata-api";
import i18n from "@/lib/i18n";

const row = (over: Partial<PendingChange> = {}): PendingChange => ({
  change_request_id: "cr1",
  change_type: "STATUS",
  status: "PENDING",
  change: "Status: Draft to Active",
  requested_by_name: "Serge Mbarga",
  requested_at: "2026-12-14T09:00:00Z",
  via_chain: true,
  decider_role: "CEO",
  chain_decides: true,
  mine: false,
  can_override: false,
  ...over,
});

describe("mayDecide", () => {
  it("on a chain, the step's role decides, whatever the grant", () => {
    expect(mayDecide(row(), false)).toBe(true);
    expect(mayDecide(row({ chain_decides: false }), true)).toBe(false);
  });
  it("with no chain, the approve grant decides", () => {
    expect(mayDecide(row({ via_chain: false, chain_decides: false }), true)).toBe(true);
    expect(mayDecide(row({ via_chain: false, chain_decides: false }), false)).toBe(false);
  });
  it("the requester never decides, unless the CEO", () => {
    expect(mayDecide(row({ mine: true }), true)).toBe(false);
    expect(mayDecide(row({ mine: true, can_override: true }), true)).toBe(true);
  });
});

describe("PendingChangesCard", () => {
  afterEach(() => void i18n.changeLanguage("en"));

  it("names the change from and to, who raised it and who decides", () => {
    render(<PendingChangesCard items={[row()]} approveGrant={false} onDecide={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByText("Status: Draft to Active")).toBeInTheDocument();
    expect(screen.getByText(/Raised by Serge Mbarga/)).toBeInTheDocument();
    expect(screen.getByText(/Decided by CEO/)).toBeInTheDocument();
  });

  it("says the change in French, and whose decision it is", async () => {
    await i18n.changeLanguage("fr");
    const said = (change: string) => row({ change_request_id: change, change, decider_role: "Accountant" });
    render(
      <PendingChangesCard
        items={[
          said("Status: Draft to Active"),
          said("Bank Name: Ecobank to UBA; IBAN: None to ending 0142"),
          said("NIU: None to M012300012345X"),
          said("Block: Unpaid since June"),
          said("Something nobody translated"),
        ]}
        approveGrant={false}
        onDecide={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    const lines = screen.getAllByRole("listitem").map((li) => (li.querySelector("p")?.textContent ?? "").replace(/\s/g, " "));
    expect(lines).toEqual([
      "Statut : Brouillon → Actif",
      "Nom de la banque : Ecobank → UBA ; IBAN : Aucun → se terminant par 0142",
      "NIU : Aucun → M012300012345X",
      "Blocage : Unpaid since June",
      "Something nobody translated",
    ]);
    expect(screen.getAllByText(/Comptable/)).toHaveLength(5);
  });

  it("offers no Approve to the person who raised it", () => {
    render(<PendingChangesCard items={[row({ mine: true })]} approveGrant onDecide={vi.fn()} onDone={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText(/someone else decides it/)).toBeInTheDocument();
  });

  it("a rejection asks why, and sends the reason", async () => {
    const onDecide = vi.fn().mockResolvedValue({});
    const onDone = vi.fn();
    render(<PendingChangesCard items={[row()]} approveGrant={false} onDecide={onDecide} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    await userEvent.type(await screen.findByRole("textbox"), "Wrong legal form");
    await userEvent.click(screen.getByRole("button", { name: "Reject Change" }));
    expect(onDecide).toHaveBeenCalledWith("cr1", "reject", { note: "Wrong legal form" });
    expect(onDone).toHaveBeenCalledWith("Change rejected");
  });

  it("renders nothing when nothing waits", () => {
    const { container } = render(<PendingChangesCard items={[]} approveGrant onDecide={vi.fn()} onDone={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
