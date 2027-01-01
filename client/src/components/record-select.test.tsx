/**
 * A field that names one record of a register: a client, a supplier, a place in
 * the warehouse. What its list does past the first 50 is `long-lists.test.tsx`;
 * this is what the field says and hands back.
 */
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { apiClientMock, authContextMock, many, registerOf, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { pickRow } from "@/test/choose";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { Field } from "@/components/ui/modal";
import { ClientSelect, DriverSelect, LocationSelect, ProcedureSelect, StockItemSelect, SupplierSelect, UserSelect, VehicleSelect } from "./record-select";
import { pickedOf, type Picked } from "@/lib/picked";

const CLIENTS = [
  { client_id: "c-1", name: "Example Trading" },
  { client_id: "c-2", name: "Second Trading" },
];

/** The field in a form, which keeps what it is told. */
function Form({ start = null, onChange = () => {}, ...props }: { start?: Picked; onChange?: (...a: unknown[]) => void } & Partial<React.ComponentProps<typeof ClientSelect>>) {
  const [client, setClient] = React.useState<Picked>(start);
  return (
    <ClientSelect
      {...props}
      value={client}
      onChange={(picked, row) => {
        setClient(picked);
        (onChange as (...a: unknown[]) => void)(picked, row);
      }}
    />
  );
}
const show = (ui: React.ReactElement, routes: Record<string, RouteFixture> = { "/clients": registerOf(CLIENTS) }) => renderScreen(ui, { routes });
const field = (name = "Client") => screen.getByRole("button", { name });

describe("what the field says", () => {
  it("names the record it was given, before and without its list", async () => {
    const asked: string[] = [];
    // Not one the list offers: the supplier who was approved the day the bill was entered.
    show(<Form start={pickedOf("c-99", "Closed Since SARL")} />, { "/clients": registerOf(CLIENTS, asked) });
    expect(field()).toHaveTextContent("Closed Since SARL");
    // A form with six of these asks for nothing until one is opened.
    expect(asked).toEqual([]);
  });

  it("without a name, says the start of the id rather than nothing", () => {
    expect(pickedOf("0a1b2c3d-4e5f", null)).toEqual({ id: "0a1b2c3d-4e5f", name: "0a1b2c3d" });
    expect(pickedOf(null, "Nobody")).toBeNull();
    expect(pickedOf("", "")).toBeNull();
  });

  it("an empty one says what empty means here", () => {
    show(<ClientSelect value={null} onChange={() => {}} placeholder="No named client" />);
    expect(field()).toHaveTextContent("No named client");
  });

  it("carries the error and the label of the field around it", () => {
    show(
      <Field label="Bill To" error="Choose the client.">
        <ClientSelect value={null} onChange={() => {}} />
      </Field>,
    );
    const control = field();
    expect(control).toHaveAccessibleDescription("Choose the client.");
    expect(control).toHaveAttribute("data-invalid", "true");
    // The words above the field open it, as they do for any other.
    expect(screen.getByText("Bill To").closest("label")).toHaveAttribute("for", control.id);
  });
});

describe("what it hands back", () => {
  it("the id with the name, and the row for a form that fills more from it", async () => {
    const onChange = vi.fn();
    show(<Form onChange={onChange} />);
    await pickRow(field(), "Second Trading");
    expect(onChange).toHaveBeenCalledWith({ id: "c-2", name: "Second Trading" }, CLIENTS[1]);
    expect(field()).toHaveTextContent("Second Trading");
  });

  it("nothing again, only where the answer is optional", async () => {
    const onChange = vi.fn();
    const { unmount } = show(<Form start={pickedOf("c-1", "Example Trading")} onChange={onChange} clearable />);
    fireEvent.click(screen.getByRole("button", { name: "Clear Client" }));
    expect(onChange).toHaveBeenCalledWith(null, null);
    expect(field()).not.toHaveTextContent("Example Trading");
    // Empty, there is nothing to take off.
    expect(screen.queryByRole("button", { name: "Clear Client" })).toBeNull();
    unmount();
    show(<Form start={pickedOf("c-1", "Example Trading")} />);
    expect(screen.queryByRole("button", { name: "Clear Client" })).toBeNull();
  });

  it("is not opened or emptied while it is locked", () => {
    show(<Form start={pickedOf("c-1", "Example Trading")} clearable disabled />);
    expect(field()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Clear Client" })).toBeNull();
  });
});

it("leaves out the record the form is about", async () => {
  show(<UserSelect value={null} onChange={() => {}} without="u-1" label="Copy access from" />, {
    "/users": registerOf([{ user_id: "u-1", full_name: "Ama Mensah" }, { user_id: "u-2", full_name: "Brice Nkoulou" }]),
  });
  fireEvent.click(field("Copy access from"));
  expect(await screen.findByRole("option", { name: "Brice Nkoulou" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Ama Mensah" })).toBeNull();
});

it("says why no supplier is found, and where they are verified", async () => {
  renderScreen(<SupplierSelect value={null} onChange={() => {}} />, { routes: { "/suppliers": [] } });
  fireEvent.click(screen.getByRole("button", { name: "Supplier" }));
  expect((await screen.findAllByText("No matches. Only suppliers who are active, verified and approved are listed.")).length).toBeGreaterThan(0);
  const link = screen.getByRole("link", { name: "Go to Suppliers" });
  expect(link).toHaveAttribute("href", "/master/suppliers");
  // What is typed in the form stays: the list opens beside it.
  expect(link).toHaveAttribute("target", "_blank");
});

/** Each register: the address it asks, and what tells two of its rows apart. */
describe.each([
  { register: "Supplier", Select: SupplierSelect, path: "/suppliers", asks: "/suppliers?usable=1&limit=51", row: { supplier_id: "s-1", name: "Example Haulage" }, reads: "Example Haulage" },
  { register: "Vehicle", Select: VehicleSelect, path: "/vehicles", asks: "/vehicles?limit=51", row: { vehicle_id: "v-1", registration: "LT 101 AA", category: "Truck" }, reads: "LT 101 AATruck" },
  { register: "Driver", Select: DriverSelect, path: "/employees", asks: "/employees?limit=51", row: { employee_id: "e-1", full_name: "Didier Fotso", job_title: "Driver" }, reads: "Didier FotsoDriver" },
  { register: "Location", Select: LocationSelect, path: "/locations", asks: "/locations?limit=51", row: { location_id: "l-1", zone: "A", aisle: "3", rack: "2", bin: "B" }, reads: "A · 3 · 2 · B" },
  {
    register: "Stock Item", Select: StockItemSelect, path: "/inventory", asks: "/inventory?limit=51",
    row: { inventory_item_id: "i-1", description: "Malt pallets", sku: "CLI-001", qty_on_hand: "12.0000", zone: "A", aisle: "3" }, reads: "Malt palletsCLI-001 · A · 3 · 12 on hand",
  },
  { register: "Colleague", Select: UserSelect, path: "/users", asks: "/users?limit=51", row: { user_id: "u-1", full_name: "Ama Mensah" }, reads: "Ama Mensah" },
  { register: "Procedure", Select: ProcedureSelect, path: "/sops", asks: "/sops?limit=51", row: { sop_document_id: "p-1", title: "House Rules", version_no: 3 }, reads: "House RulesVersion 3" },
])("$register", ({ register, Select, path, asks, row, reads }) => {
  it("asks its own register, and says enough to tell two rows apart", async () => {
    const asked: string[] = [];
    const Any = Select as React.ComponentType<{ value: Picked; onChange: (p: Picked) => void }>;
    show(<Any value={null} onChange={() => {}} />, { [path]: registerOf([row as Record<string, unknown>], asked) });
    fireEvent.click(field(register));
    const option = await screen.findByRole("option");
    expect(asked).toEqual([asks]);
    expect(option.textContent?.replace(/\s+/g, " ")).toBe(reads);
  });
});

it("asks the server for the word, so a name past the first page is found", async () => {
  const asked: string[] = [];
  show(<Form />, { "/clients": registerOf(many(80, (n) => ({ client_id: n, name: `Client ${n}` })), asked) });
  fireEvent.click(field());
  fireEvent.change(await screen.findByRole("combobox", { name: "Client" }), { target: { value: " 079 " } });
  await waitFor(() => expect(asked.at(-1)).toBe("/clients?q=079&limit=51"));
  expect(await screen.findByRole("option", { name: "Client 079" })).toBeInTheDocument();
});
