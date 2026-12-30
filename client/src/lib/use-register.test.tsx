/**
 * `useRegister`: a register read a page at a time (owner, 30 December 2026).
 *
 * The screens asked for "the list", got its first 50 rows and counted those.
 * What has to stay true is what the reader sees: how many records there are,
 * the figures over all of them, every one of them reachable, and the record a
 * link points at on the page that opens. The API here answers as the real one
 * does, from the address it is asked for.
 *
 * And the order (same day): each record says when somebody last changed it, and
 * the reader sorts ALL of them by that day, or by what a column shows.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSearchParams } from "react-router-dom";
import { DataList } from "@/components/data-list";
import { choose, optionsOf } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";
import { forgetOrders } from "./list-order";

type Paper = { id: string; status: "DRAFT" | "SENT"; issued: string; changed_at: string };

let papers: Paper[];
let asked: string[];

vi.mock("@/lib/api-client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")),
  tenantPaged: async (path: string) => {
    asked.push(path);
    const q = new URL(path, "http://api.test").searchParams;
    const [limit, offset] = [Number(q.get("limit")), Number(q.get("offset"))];
    const matching = papers.filter((p) => !q.get("status") || p.status === q.get("status"));
    const [, back, by] = /^(-?)(\w+)$/.exec(q.get("sort") ?? "-issued") as RegExpExecArray;
    matching.sort((a, b) => a[by as keyof Paper].localeCompare(b[by as keyof Paper]) * (back ? -1 : 1));
    const linked = matching.filter((p) => p.id === q.get("focus"));
    const rows = [...linked, ...matching.filter((p) => !linked.includes(p))];
    return {
      data: rows.slice(offset, offset + limit),
      total: rows.length,
      limit,
      offset,
      hasMore: offset + limit < rows.length,
      meta: { total: rows.length, figures: { drafts: matching.filter((p) => p.status === "DRAFT").length } },
    };
  },
}));

import { useRegister } from "./use-register";

function Papers({ bringForward }: { bringForward?: boolean }) {
  const [status, setStatus] = React.useState<string | undefined>();
  const [params, setParams] = useSearchParams();
  const list = useRegister<Paper>("/papers", { status }, { opensBy: "-issued", bringForward });
  return (
    <>
      <p>{`${list.total} papers, ${list.figure("drafts")} drafts`}</p>
      <p>{`Address: ${params.get("focus") ?? "nothing"}`}</p>
      <button type="button" onClick={() => setStatus("SENT")}>Sent only</button>
      <button type="button" onClick={list.reload}>Read again</button>
      <button type="button" onClick={() => setParams({}, { replace: true })}>Close</button>
      <button type="button" onClick={() => setParams({ focus: "p40" })}>Open p40</button>
      <DataList
        {...list.table}
        columns={[{ key: "id", label: "Paper" }, { key: "issued", label: "Issued", sort: "issued" }]}
        rowKey={(p) => p.id}
        empty={{ title: "No papers" }}
      />
    </>
  );
}

const open = (path = "/", props: React.ComponentProps<typeof Papers> = {}) => {
  const { unmount } = renderScreen(<Papers {...props} />, { path });
  return Object.assign(userEvent.setup({ delay: null }), { leave: unmount });
};
const rows = () => [...document.querySelectorAll<HTMLElement>("tbody tr[data-row-key]")];
const shown = () => rows().map((r) => r.dataset.rowKey);
const ringed = () => rows().filter((r) => /outline-primary/.test(r.className)).map((r) => r.dataset.rowKey);
const press = (name: string) => screen.getByRole("button", { name });

/** The day `n` days before 31 December 2026. */
const day = (n: number) => new Date(Date.UTC(2026, 11, 31 - n, 12)).toISOString();

beforeEach(() => {
  asked = [];
  forgetOrders();
  // p1 is the newest, p60 the oldest; the first five are drafts. The oldest is
  // the one somebody changed last, on 5 January.
  papers = Array.from({ length: 60 }, (_, i) => ({
    id: `p${i + 1}`,
    status: i < 5 ? "DRAFT" : "SENT",
    issued: day(i),
    changed_at: i === 59 ? "2027-01-05T12:00:00Z" : day(i),
  }));
});

describe("a register longer than one page", () => {
  it("counts every record and every figure, not the 50 it holds", async () => {
    open();
    expect(await screen.findByText("60 papers, 5 drafts")).toBeInTheDocument();
    expect(shown()).toHaveLength(50);
    expect(screen.getByText("Showing 1 to 50 of 60")).toBeInTheDocument();
  });

  it("reaches the other ten", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    await user.click(press("Next"));
    expect(await screen.findByText("Showing 51 to 60 of 60")).toBeInTheDocument();
    expect(shown()).toEqual(["p51", "p52", "p53", "p54", "p55", "p56", "p57", "p58", "p59", "p60"]);
  });

  it("starts a filter on its first page, without asking for the old one", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    await user.click(press("Next"));
    await screen.findByText("Showing 51 to 60 of 60");
    asked = [];
    await user.click(press("Sent only"));
    expect(await screen.findByText("55 papers, 0 drafts")).toBeInTheDocument();
    expect(shown()[0]).toBe("p6");
    expect(asked).toEqual(["/papers?limit=50&offset=0&status=SENT"]);
  });

  it("goes back a page when the last record of the last page is gone", async () => {
    papers = papers.slice(0, 51);
    const user = open();
    await screen.findByText("Showing 1 to 50 of 51");
    await user.click(press("Next"));
    await waitFor(() => expect(shown()).toEqual(["p51"]));
    papers = papers.slice(0, 50);
    await user.click(press("Read again"));
    await waitFor(() => expect(shown()).toHaveLength(50));
    expect(screen.queryByText("No papers")).not.toBeInTheDocument();
  });
});

describe("the record a link points at", () => {
  it("comes first and is ringed, whatever its age", async () => {
    open("/?focus=p60");
    await waitFor(() => expect(shown().slice(0, 2)).toEqual(["p60", "p1"]));
    expect(ringed()).toEqual(["p60"]);
  });

  it("stays where it is once the address lets go of it", async () => {
    const user = open("/?focus=p60");
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    asked = [];
    await user.click(press("Close"));
    await screen.findByText("Address: nothing");
    expect(shown()[0]).toBe("p60");
    expect(asked).toEqual([]);
  });

  it("does not move when the address holds the record that is OPEN over the list", async () => {
    const user = open("/", { bringForward: false });
    await waitFor(() => expect(shown()).toHaveLength(50));
    asked = [];
    await user.click(press("Open p40"));
    await screen.findByText("Address: p40");
    expect(shown().slice(0, 2)).toEqual(["p1", "p2"]);
    expect(ringed()).toEqual([]);
    expect(asked).toEqual([]);
  });
});

describe("the order a reader gives it", () => {
  const sortMenu = () => screen.getByRole("combobox", { name: "Sort by" });
  const heading = () => within(screen.getByRole("table")).getByRole("columnheader", { name: "Issued" });

  it("says under each record when it was last changed", async () => {
    open("/?focus=p60");
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    expect(within(rows()[0]).getByText("Updated 05 Jan 2027")).toBeInTheDocument();
    expect(within(rows()[1]).getByText("Updated 31 Dec 2026")).toBeInTheDocument();
  });

  it("offers the day of the last change and what the page shows, and says which it opened in", async () => {
    open();
    await screen.findByText("Showing 1 to 50 of 60");
    expect(sortMenu()).toHaveTextContent("Issued, Newest First");
    expect(optionsOf(sortMenu())).toEqual([
      "Updated, Newest First",
      "Updated, Oldest First",
      "Issued, Newest First",
      "Issued, Oldest First",
    ]);
  });

  it("puts all sixty in that order, from the first page", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    await user.click(press("Next"));
    await screen.findByText("Showing 51 to 60 of 60");
    asked = [];
    choose(sortMenu(), "Updated, Newest First");
    await waitFor(() => expect(shown().slice(0, 2)).toEqual(["p60", "p1"]));
    expect(asked).toEqual(["/papers?limit=50&offset=0&sort=-changed_at"]);
  });

  it("sorts by a heading too: the other way at the second press", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    expect(heading()).toHaveAttribute("aria-sort", "descending");
    await user.click(within(heading()).getByRole("button"));
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    expect(heading()).toHaveAttribute("aria-sort", "ascending");
    expect(sortMenu()).toHaveTextContent("Issued, Oldest First");
    // Back to the order it opens in, which is asked for by asking for none.
    await user.click(within(heading()).getByRole("button"));
    await waitFor(() => expect(shown()[0]).toBe("p1"));
    expect(asked.at(-1)).toBe("/papers?limit=50&offset=0");
  });

  it("is still in it when the reader comes back from a record", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    choose(sortMenu(), "Updated, Newest First");
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    user.leave();
    open();
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    expect(sortMenu()).toHaveTextContent("Updated, Newest First");
  });

  it("still brings a link's record first, and lets it go once the reader sorts", async () => {
    const user = open();
    await screen.findByText("Showing 1 to 50 of 60");
    choose(sortMenu(), "Issued, Oldest First");
    await waitFor(() => expect(shown()[0]).toBe("p60"));
    user.leave();
    // The order is the one it was left in, and the record of the link is first in it.
    open("/?focus=p30");
    await waitFor(() => expect(shown().slice(0, 2)).toEqual(["p30", "p60"]));
    choose(sortMenu(), "Updated, Newest First");
    await waitFor(() => expect(shown().slice(0, 2)).toEqual(["p60", "p1"]));
    expect(ringed()).toEqual(["p30"]);
  });
});
