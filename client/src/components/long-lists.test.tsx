/**
 * Every field that searches a register keeps one promise: the first 50, any
 * other as you type, and 50 more each time Load More is pressed (owner,
 * 30/12/2026).
 *
 * The fields are drawn in five ways, for five kinds of form. They are held to
 * the same four things here, so one of them cannot fall behind the others. What
 * a page is, and when there is no next one, is `lib/use-more-pages.test.tsx`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { apiClientMock, apiError, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { EmployeePicker } from "@/components/employee-picker";
import { EmployeeSelect } from "@/components/employee-select";
import { EntityPicker } from "@/components/entity-picker";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { ClientSelect } from "@/components/record-select";
import { useEmployeeSearch } from "@/lib/employee-search";

type Row = Record<string, unknown>;
const people = (n: string): Row => ({ employee_id: `id-${n}`, full_name: `Zanzibar ${n}` });

function StaffOnARecord({ onPick }: { onPick: (id: string) => void }) {
  return <EmployeeSelect {...useEmployeeSearch()} label="Manager" value="" onChange={(e) => onPick(e?.employee_id ?? "")} />;
}

const FIELDS = [
  {
    field: "a client, and every register field",
    path: "/clients",
    row: (n: string): Row => ({ client_id: `id-${n}`, name: `Zanzibar ${n}` }),
    draw: (onPick: (id: string) => void) => <ClientSelect value={null} onChange={(c) => onPick(c?.id ?? "")} />,
    open: () => fireEvent.click(screen.getByRole("button", { name: "Client" })),
    typed: () => screen.getByRole("combobox", { name: "Client" }),
  },
  {
    field: "a company",
    path: "/entities",
    row: (n: string): Row => ({ entity_id: `id-${n}`, code: `Z${n}`, legal_name: `Zanzibar ${n}`, registration_status: "ACTIVE" }),
    draw: (onPick: (id: string) => void) => <EntityPicker label="Company" allowEmpty={false} onChange={(id) => onPick(id ?? "")} />,
    open: () => fireEvent.click(screen.getByRole("combobox", { name: "Company" })),
    typed: () => screen.getByRole("combobox", { name: "Search entity" }),
  },
  {
    field: "somebody added to a list",
    path: "/employees",
    row: people,
    draw: (onPick: (id: string) => void) => <EmployeePicker label="Attendee" onPick={(e) => onPick(e.employee_id)} />,
    open: () => fireEvent.focus(screen.getByRole("combobox", { name: "Attendee" })),
    typed: () => screen.getByRole("combobox", { name: "Attendee" }),
  },
  {
    field: "somebody on a record",
    path: "/employees",
    row: people,
    draw: (onPick: (id: string) => void) => <StaffOnARecord onPick={onPick} />,
    open: () => fireEvent.click(screen.getByRole("button", { name: "Manager" })),
    typed: () => screen.getByRole("combobox", { name: "Search employees" }),
  },
  {
    field: "an operations file",
    path: "/operations",
    row: (n: string): Row => ({ dossier_id: `id-${n}`, ref: `Zanzibar ${n}` }),
    draw: (onPick: (id: string) => void) => <OperationsFilePicker label="File" onSelect={(f) => onPick(f.dossier_id)} />,
    open: () => fireEvent.focus(screen.getByRole("combobox", { name: "File" })),
    typed: () => screen.getByRole("combobox", { name: "File" }),
  },
];

const offered = () => screen.queryAllByRole("option", { name: /Zanzibar/ }).map((o) => o.textContent?.match(/Zanzibar (\d+)/)?.[1]);
const loadMore = () => screen.queryByRole("button", { name: "Load More" });

describe.each(FIELDS)("$field", ({ path, row, draw, open, typed }) => {
  /** The field, opened, over a register of `count` names. */
  async function over(count: number, server: (path: string) => unknown = registerOf(many(count, row))) {
    const onPick = vi.fn();
    renderScreen(draw(onPick), { routes: { [path]: server } });
    open();
    await waitFor(() => expect(offered()).toHaveLength(Math.min(count, 50)));
    return onPick;
  }

  it("shows the first 50 and brings 50 more on each press, to the last", async () => {
    await over(120);
    expect(offered().at(-1)).toBe("050");
    fireEvent.click(loadMore()!);
    await waitFor(() => expect(offered()).toHaveLength(100));
    fireEvent.click(loadMore()!);
    await waitFor(() => expect(offered()).toHaveLength(120));
    expect(offered().at(-1)).toBe("120");
    // Everything is shown: nothing is left to press.
    expect(loadMore()).toBeNull();
  });

  it("finds any other as you type", async () => {
    const onPick = await over(120);
    fireEvent.change(typed(), { target: { value: "117" } });
    const found = await screen.findByRole("option", { name: /Zanzibar 117/ });
    await waitFor(() => expect(offered()).toEqual(["117"]));
    expect(loadMore()).toBeNull();
    fireEvent.mouseDown(found);
    fireEvent.click(found);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith("id-117");
  });

  it("the arrow goes past the last row into the next 50, and Enter picks there", async () => {
    const onPick = await over(60);
    const rowUnderTheCursor = () => document.getElementById(typed().getAttribute("aria-activedescendant") ?? "")?.textContent;
    // Up from the first is the last: past "Nobody", where the list begins with it.
    for (let press = 0; press < 2 && !/050/.test(rowUnderTheCursor() ?? ""); press++) fireEvent.keyDown(typed(), { key: "ArrowUp" });
    expect(rowUnderTheCursor()).toMatch(/Zanzibar 050/);
    fireEvent.keyDown(typed(), { key: "ArrowDown" });
    await waitFor(() => expect(rowUnderTheCursor()).toMatch(/Zanzibar 051/));
    expect(offered()).toHaveLength(60);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(typed(), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("id-051");
  });

  it("says why the next ones did not come, keeps the others, and brings them when asked again", async () => {
    let broken = true;
    const answers = registerOf(many(60, row));
    await over(60, (asked) => (broken && asked.includes("offset=") ? apiError(503, "The server is restarting.") : answers(asked)));
    fireEvent.click(loadMore()!);
    expect(await screen.findByRole("alert")).toHaveTextContent("The server is restarting.");
    expect(offered()).toHaveLength(50);
    broken = false;
    fireEvent.click(loadMore()!);
    await waitFor(() => expect(offered()).toHaveLength(60));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
