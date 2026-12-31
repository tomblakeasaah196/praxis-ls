/**
 * One rule for every list (owner, 31 December 2026): click the row, the record
 * opens; no buttons on the row, one at most; search and totals narrow it, page
 * by page; and Back finds the list as it was left.
 *
 * `Orders` below is the example of FRONTEND_GUIDE §3.2, transcribed. The API
 * here answers as the real one does, from the address it is asked for.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { renderScreen } from "@/test/screen-harness";

type Order = { order_id: string; ref: string; client: string; status: string; [k: string]: unknown };

const ORDERS: Order[] = Array.from({ length: 60 }, (_, i) => ({
  order_id: `o${i + 1}`,
  ref: `ORD-${String(i + 1).padStart(3, "0")}`,
  client: i % 2 ? "Zanzibar Freight" : "Mount Cargo",
  status: i < 55 ? "DRAFT" : "SIGNED",
}));

let asked: URLSearchParams[];

vi.mock("@/lib/api-client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")),
  tenantPaged: async (path: string) => {
    const ask = new URL(path, "http://api.test").searchParams;
    asked.push(ask);
    const word = (ask.get("q") ?? "").toLowerCase();
    const rows = ORDERS.filter(
      (o) => (!ask.get("status") || o.status === ask.get("status")) && (!word || `${o.ref} ${o.client}`.toLowerCase().includes(word)),
    );
    const [limit, offset] = [Number(ask.get("limit")), Number(ask.get("offset"))];
    return {
      data: rows.slice(offset, offset + limit),
      total: rows.length,
      limit,
      offset,
      hasMore: offset + limit < rows.length,
      meta: { total: rows.length, figures: { all: 60, drafts: 55, signed: 5 } },
    };
  },
}));

import { NavTrailContext, type NavTrailValue } from "@/app/layout/nav-trail-context";
import { DataList } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownMenu } from "@/components/ui/dropdown-menu";
import { Record360Page } from "@/components/record-360";
import { useListAsLeft, useRecordOpener } from "@/lib/record-360";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { forgetOrders } from "@/lib/list-order";

const started = vi.fn();

function Orders() {
  const find = useListFilters(["status"]);
  const list = useRegister<Order>("/orders", find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true });
  const { openRecord } = useRecordOpener("/orders", list.rows, (r) => r.order_id);
  return (
    <ListPage<Order>
      title="Orders"
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(s) => find.set("status", s)}
          tiles={[
            { value: "", label: "All Orders", count: list.figure("all") },
            { value: "DRAFT", label: "Drafts", count: list.figure("drafts") },
            { value: "SIGNED", label: "Signed", count: list.figure("signed") },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label="Search orders" />}
      {...list.table}
      columns={[
        { key: "ref", label: "Number" },
        { key: "client", label: "Client", render: (r) => <a href={`#${r.order_id}`}>{r.client}</a> },
        { key: "status", label: "Status" },
      ]}
      rowKey={(r) => r.order_id}
      onRowClick={openRecord}
      rowAction={(r) =>
        r.status === "SIGNED" ? (
          <Button size="sm" onClick={() => started(r.order_id)}>
            Start
          </Button>
        ) : null
      }
      empty={{ title: "No orders yet" }}
      filtered={find.narrowed}
      emptyFiltered={{ title: "No Matching Orders", action: <Button onClick={find.clear}>Clear Filters</Button> }}
    />
  );
}

/** The arrow of the left rail, and where the reader stands. */
function Shell({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      <button type="button" onClick={() => navigate(-1)}>
        Arrow back
      </button>
      {children}
    </>
  );
}

const open = (at = "/orders") =>
  renderScreen(
    <Shell>
      <Routes>
        <Route path="/orders" element={<Orders />} />
        <Route
          path="/orders/:id"
          element={
            <Record360Page basePath="/orders" backLabel="Orders" id="o1">
              <h1>The order</h1>
            </Record360Page>
          }
        />
      </Routes>
    </Shell>,
    { path: at },
  );

const table = () => screen.getByRole("table");
const row = (ref: string) => within(table()).getByRole("row", { name: new RegExp(ref) });
const address = () => screen.getByTestId("address").textContent;
const settled = async (ref: string) => await waitFor(() => expect(row(ref)).toBeTruthy());

beforeEach(() => {
  asked = [];
  started.mockClear();
  forgetOrders();
});

describe("the row opens the record", () => {
  it("wherever it is clicked", async () => {
    open();
    await settled("ORD-001");
    await userEvent.click(within(row("ORD-001")).getByText("DRAFT"));
    expect(await screen.findByRole("heading", { name: "The order" })).toBeInTheDocument();
  });

  it("not when its one button is pressed: that button answers", async () => {
    open("/orders?status=SIGNED");
    await settled("ORD-056");
    await userEvent.click(within(row("ORD-056")).getByRole("button", { name: "Start" }));
    expect(started).toHaveBeenCalledWith("o56");
    expect(address()).toBe("/orders?status=SIGNED");
  });

  it("not when a link of the row is followed", async () => {
    open();
    await settled("ORD-001");
    await userEvent.click(within(row("ORD-001")).getByRole("link", { name: "Mount Cargo" }));
    expect(address()).toBe("/orders");
  });
});

describe("a row that opens, whatever it carries", () => {
  const opened = vi.fn();
  const cancelled = vi.fn();
  beforeEach(() => {
    opened.mockClear();
    cancelled.mockClear();
  });

  const draw = (rowAction?: (r: Order) => React.ReactNode) =>
    renderScreen(
      <DataList<Order>
        columns={[
          { key: "ref", label: "Number" },
          { key: "client", label: "Client" },
          {
            key: "menu",
            label: "",
            render: () => (
              <DropdownMenu trigger={<button type="button">More</button>}>
                <DropdownItem onSelect={cancelled}>Cancel Order</DropdownItem>
              </DropdownMenu>
            ),
          },
        ]}
        rows={ORDERS.slice(0, 1)}
        error={null}
        loading={false}
        rowKey={(r) => r.order_id}
        onRowClick={opened}
        rowAction={rowAction}
      />,
    );

  it("stays shut when something is chosen in a menu of the row", async () => {
    draw();
    await userEvent.click(within(row("ORD-001")).getByRole("button", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Cancel Order" }));
    expect(cancelled).toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
  });

  it("stays shut when a number is being copied off it", async () => {
    draw();
    const client = within(row("ORD-001")).getByText("Mount Cargo");
    window.getSelection()?.selectAllChildren(client);
    fireEvent.click(client);
    expect(opened).not.toHaveBeenCalled();
    window.getSelection()?.removeAllRanges();
    fireEvent.click(client);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("has no empty column where no row has a button, and one on the phone's card where it has", () => {
    const none = draw(() => null);
    expect(within(table()).getAllByRole("columnheader")).toHaveLength(3);
    none.unmount();
    draw(() => <Button>Start</Button>);
    expect(within(table()).getAllByRole("columnheader")).toHaveLength(4);
    // The table and the card list are both in the page; CSS shows one.
    expect(screen.getAllByRole("button", { name: "Start" })).toHaveLength(2);
  });
});

describe("the link at the top of a record", () => {
  const Left = () => <p>{useListAsLeft("/orders")}</p>;
  const after = (...urls: string[]) =>
    renderScreen(
      <NavTrailContext.Provider
        value={
          {
            steps: () => urls.map((url, i) => ({ delta: -1 - i, entry: { idx: i, url, label: "", context: undefined } })),
          } as unknown as NavTrailValue
        }
      >
        <Left />
      </NavTrailContext.Provider>,
    );

  it("goes to the list as it was left, without the record that was open over it", () => {
    after("/orders/o1?tab=cargo", "/orders?status=DRAFT&list_page=2&focus=o1", "/orders?status=SIGNED");
    expect(screen.getByText("/orders?status=DRAFT&list_page=2")).toBeInTheDocument();
  });

  it("goes to the whole list for a reader who came by a link", () => {
    after("/workspace");
    expect(screen.getByText("/orders")).toBeInTheDocument();
  });
});

describe("Back finds the list as it was left", () => {
  it("with its search, its total and its page", async () => {
    open();
    await settled("ORD-001");
    await userEvent.click(screen.getByRole("button", { name: "Drafts: 55" }));
    await waitFor(() => expect(asked.at(-1)?.get("status")).toBe("DRAFT"));
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await settled("ORD-051");
    await userEvent.click(within(row("ORD-051")).getByText("DRAFT"));
    await screen.findByRole("heading", { name: "The order" });

    await userEvent.click(screen.getByRole("button", { name: "Arrow back" }));
    await settled("ORD-051");
    expect(screen.getByRole("button", { name: "Drafts: 55" })).toHaveAttribute("aria-pressed", "true");
  });

  it("starts on the first page when the question changes", async () => {
    open("/orders?list_page=2");
    await settled("ORD-051");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search orders" }), "ORD-00");
    await settled("ORD-001");
    expect(address()).toBe("/orders?q=ORD-00");
    expect(asked.at(-1)?.get("offset")).toBe("0");
  });
});

describe("the totals narrow the list", () => {
  it("a second press shows everything again", async () => {
    open();
    await settled("ORD-001");
    const signed = screen.getByRole("button", { name: "Signed: 5" });
    await userEvent.click(signed);
    await settled("ORD-056");
    expect(within(table()).getAllByRole("row")).toHaveLength(6);
    await userEvent.click(signed);
    await settled("ORD-001");
    expect(address()).toBe("/orders");
  });

  it("nothing matching offers to clear, and clearing brings everything back", async () => {
    open("/orders?q=nobody&status=SIGNED");
    await userEvent.click(await screen.findByRole("button", { name: "Clear Filters" }));
    await settled("ORD-001");
    expect(address()).toBe("/orders");
    expect(screen.getByRole("searchbox", { name: "Search orders" })).toHaveValue("");
  });

  it("has no accessibility fault", async () => {
    const { container } = open("/orders?status=SIGNED");
    await settled("ORD-056");
    expect(await axe(container)).toHaveNoViolations();
  });
});
