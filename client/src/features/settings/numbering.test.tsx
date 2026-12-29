import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { choose, optionsOf } from "@/test/choose";

/**
 * Settings › Numbering & Signatures (Settings & Admin audit, 15/12/2026).
 *
 *   DN-01  what is typed is sent, "" included;
 *   DN-02  no Prefix field: each company's Document Prefix leads (D4);
 *   DN-08  a change to a series that has issued numbers is confirmed;
 *   DN-09  each company's next number, from the server's counters (D5);
 *   DN-13  a view-only role gets no inputs and no Save Scheme.
 *
 * And of the launch review (22/12/2026):
 *   NUM-01  the year may print in two digits, joined to the code;
 *   NUM-02  past client codes are renumbered from More Options, after the list.
 */

let canEdit = true;
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => (action === "edit" ? canEdit : true) };
});

const READ = {
  module_key: "MOD-51",
  scheme: { code: "INV", padding: 5, reset: "yearly", separator: "-" },
  default_code: "INV",
  is_default: false,
  preview: "SLAS-INV-2026-00044",
  entities: [
    {
      entity_id: "e1", code: "SLAS", name: "Smart LS Agency", prefix: "SLAS", calendar_year: 2026,
      next: { yearly: 44, never: 1 }, next_number: "SLAS-INV-2026-00044",
      start_seq: null, issued_this_period: true, issued_ever: true,
    },
    {
      entity_id: "e2", code: "SLTR", name: "Smart LS Transit", prefix: "SLTR", calendar_year: 2026,
      next: { yearly: 1, never: 1 }, next_number: "SLTR-INV-2026-00001",
      start_seq: null, issued_this_period: false, issued_ever: false,
    },
  ],
};

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...args: unknown[]) => tenant(...args) };
});

import { ApiError } from "@/lib/api-client";
import { NumberingEditor } from "./numbering";

beforeEach(() => {
  canEdit = true;
  tenant.mockReset();
  tenant.mockImplementation(async (_path: string, init?: { method?: string; body?: { scheme?: object } }) =>
    init?.method === "PUT" ? { ...READ, scheme: { ...READ.scheme, ...(init.body?.scheme || {}) } } : READ,
  );
});

describe("NumberingEditor", () => {
  it("shows each company's next number with its own prefix, and no Prefix field (DN-09, DN-02)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    expect(await screen.findByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-2026-00044");
    expect(screen.getByTestId("next-SLTR")).toHaveTextContent("SLTR-INV-2026-00001");
    expect(screen.queryByLabelText(/^Prefix/)).toBeNull();
    // The module key is not printed beside the name (DN-16).
    expect(screen.queryByText("MOD-51")).toBeNull();
  });

  it("still draws the scheme when the read carries no companies (no crash on .map)", async () => {
    tenant.mockImplementation(async () => ({ module_key: "MOD-51", scheme: READ.scheme, default_code: "INV" }));
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    expect(await screen.findByLabelText(/^Code/)).toHaveValue("INV");
    expect(screen.queryByTestId("next-SLAS")).toBeNull();
  });

  it("previews an edit with the server's counter", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const padding = await screen.findByLabelText(/^Padding/);
    fireEvent.change(padding, { target: { value: "4" } });
    expect(screen.getByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-2026-0044");
  });

  it("sends an empty Code as empty, after confirming what changes (DN-01, DN-08)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const code = await screen.findByLabelText(/^Code/);
    fireEvent.change(code, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Scheme/ }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText(/SLAS-INV-2026-00044 → SLAS-2026-00044/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Change Numbering/ }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/numbering-schemes/MOD-51", expect.objectContaining({ method: "PUT" })));
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT");
    expect(put?.[1].body).toEqual({
      scheme: { code: "", padding: 5, reset: "yearly", separator: "-", year_digits: 4, year_joined: false },
    });
  });

  it("gives a view-only role no inputs and no Save Scheme (DN-13)", async () => {
    canEdit = false;
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const code = await screen.findByLabelText(/^Code/);
    expect(code).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /Save Scheme/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Set Starting Number/ })).toBeNull();
  });

  it("offers a starting number only where nothing is issued (D5)", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    await screen.findByTestId("next-SLAS");
    // SLAS has issued this year; SLTR has not.
    expect(screen.getAllByRole("button", { name: /Set Starting Number/ })).toHaveLength(1);
  });
});

describe("Reset: Never", () => {
  it("previews the never-reset counter with no year", async () => {
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    const reset = await screen.findByLabelText(/^Reset/);
    choose(reset, "never");
    expect(screen.getByTestId("next-SLAS")).toHaveTextContent("SLAS-INV-00001");
  });
});

describe("the year (NUM-01)", () => {
  const CLIENTS = {
    ...READ,
    module_key: "MOD-03",
    default_code: "CL",
    scheme: { code: "CL", padding: 3, reset: "yearly", separator: "-" },
    can_renumber: true,
    entities: [{ ...READ.entities[1], next: { yearly: 1, never: 1 } }],
  };

  beforeEach(() => {
    tenant.mockImplementation(async (_path: string, init?: { method?: string; body?: { scheme?: object } }) =>
      init?.method === "PUT" ? { ...CLIENTS, scheme: { ...CLIENTS.scheme, ...(init.body?.scheme || {}) } } : CLIENTS,
    );
  });

  it("names each choice by how it reads, and the example follows at once", async () => {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    const year = await screen.findByLabelText(/^Year/);
    expect(optionsOf(year)).toEqual(["CL-2026", "CL-26", "CL2026", "CL26"]);
    expect(screen.getByTestId("next-SLTR")).toHaveTextContent("SLTR-CL-2026-001");
    choose(year, "2+");
    expect(screen.getByTestId("next-SLTR")).toHaveTextContent("SLTR-CL26-001");
  });

  it("saves the two digits joined to the code", async () => {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    choose(await screen.findByLabelText(/^Year/), "2+");
    fireEvent.click(screen.getByRole("button", { name: /Save Scheme/ }));
    await screen.findByText("Saved.");
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT");
    expect(put?.[1].body.scheme).toMatchObject({ year_digits: 2, year_joined: true });
    expect(screen.getByLabelText(/^Year/)).toHaveAttribute("value", "2+");
    // Past codes did not move: where to do that is said at once (NUM-04).
    expect(screen.getByText(/Past ones stay as they are until you press Renumber Past Codes/)).toBeInTheDocument();
  });

  it("an empty Separator reads None, never a dash that looks typed (NUM-04)", async () => {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    const box = await screen.findByLabelText(/^Separator/);
    fireEvent.change(box, { target: { value: "" } });
    expect(box).toHaveAttribute("placeholder", "None");
    expect(screen.getByTestId("next-SLTR")).toHaveTextContent("SLTRCL2026001");
  });

  it("offers only what reads differently: no code to join, no year printed", async () => {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "" } });
    expect(optionsOf(screen.getByLabelText(/^Year/))).toEqual(["2026", "26"]);
    choose(screen.getByLabelText(/^Reset/), "never");
    expect(screen.getByLabelText(/^Year/)).toBeDisabled();
    expect(screen.getByLabelText(/^Year/)).toHaveTextContent("Not Printed");
  });
});

describe("Renumber Past Codes (NUM-02)", () => {
  const CLIENTS = { ...READ, module_key: "MOD-03", default_code: "CL", can_renumber: true };
  const row = (n: number, over = {}) => ({
    client_id: `c${n}`, name: `Client ${n}`, created_at: `2026-0${n}-05T09:00:00Z`,
    from: `SLAS-CLI-000${n}`, to: `SLAS-CL26-00${n}`, kept: null, ...over,
  });
  const PLAN = {
    module_key: "MOD-03", plan: "a".repeat(64), changes: 2, kept: 1,
    rows: [row(1), row(2), row(3, { to: "SLAS-CLI-0003", kept: { reason: "PRINTED", on: "SLAS-CST-2026-0009" } })],
  };
  let post: () => unknown;
  let lists: object[];

  beforeEach(() => {
    lists = [PLAN];
    post = () => ({ ...CLIENTS, renumbered: 2 });
    tenant.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (!path.endsWith("/renumber")) return CLIENTS;
      if (init?.method === "POST") return post();
      return lists.length > 1 ? lists.shift() : lists[0];
    });
  });

  async function openList() {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    const more = await screen.findByRole("button", { name: "More Options" });
    more.focus();
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Renumber Past Codes" }));
    return screen.findByRole("dialog");
  }
  const posted = () => tenant.mock.calls.filter((c) => c[1]?.method === "POST");

  it("shows old and new side by side, oldest first, and changes nothing yet", async () => {
    const dialog = await openList();
    await within(dialog).findByText("SLAS-CL26-001");
    const lines = within(dialog).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(lines[0]).toBe("Client 105/01/2026SLAS-CLI-0001SLAS-CL26-001");
    expect(lines[2]).toMatch(/SLAS-CLI-0003.*Keeps its code.*Printed on costing SLAS-CST-2026-0009/);
    expect(within(dialog).getByText(/1 client keeps its code/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
  });

  it("renumbers the list that was read, then says so", async () => {
    const dialog = await openList();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Renumber 2 Clients" }));
    expect(await screen.findByText("2 clients have their new code.")).toBeTruthy();
    expect(posted()).toEqual([["/numbering-schemes/MOD-03/renumber", { method: "POST", body: { plan: PLAN.plan } }]]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a list that changed is shown again, not applied", async () => {
    lists = [PLAN, { ...PLAN, plan: "b".repeat(64), changes: 3, kept: 0, rows: [row(1), row(2), row(4)] }];
    post = () => {
      throw new ApiError("RENUMBER_CHANGED", "changed", 409);
    };
    const dialog = await openList();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Renumber 2 Clients" }));
    expect(await within(dialog).findByText(/This is the new list/)).toBeTruthy();
    expect(await within(dialog).findByRole("button", { name: "Renumber 3 Clients" })).toBeTruthy();
  });

  it("with nothing to change there is no button to press", async () => {
    lists = [{ ...PLAN, changes: 0, kept: 0, rows: [row(1, { from: "SLAS-CL26-001" })] }];
    const dialog = await openList();
    expect(await within(dialog).findByText(/already reads this way/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /^Renumber/ })).toBeNull();
  });

  it("asks to save the scheme first, because the codes follow the saved one", async () => {
    render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    fireEvent.change(await screen.findByLabelText(/^Code/), { target: { value: "KL" } });
    const more = screen.getByRole("button", { name: "More Options" });
    more.focus();
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Renumber Past Codes" }));
    expect(await screen.findByText(/Save the scheme first/)).toBeTruthy();
    expect(tenant.mock.calls.some((c) => String(c[0]).endsWith("/renumber"))).toBe(false);
  });

  it("is not offered to a view-only role, nor on a series of papers", async () => {
    canEdit = false;
    const { unmount } = render(<NumberingEditor moduleKey="MOD-03" label="Client Code" />);
    await screen.findByLabelText(/^Code/);
    expect(screen.queryByRole("button", { name: "More Options" })).toBeNull();
    unmount();
    canEdit = true;
    tenant.mockImplementation(async () => READ);
    render(<NumberingEditor moduleKey="MOD-51" label="Final Invoice" />);
    await screen.findByLabelText(/^Code/);
    expect(screen.queryByRole("button", { name: "More Options" })).toBeNull();
  });
});
