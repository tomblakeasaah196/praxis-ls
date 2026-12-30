/**
 * `useRegister`: a register read a page at a time (owner, 30 December 2026).
 *
 * The screens asked for "the list", got its first 50 rows and counted those.
 * What has to stay true is what the reader sees: how many records there are,
 * the figures over all of them, every one of them reachable, and the record a
 * link points at on the page that opens. The API here answers as the real one
 * does, from the address it is asked for.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSearchParams } from "react-router-dom";
import { DataList } from "@/components/data-list";
import { renderScreen } from "@/test/screen-harness";

type Paper = { id: string; status: "DRAFT" | "SENT" };

let papers: Paper[];
let asked: string[];

vi.mock("@/lib/api-client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")),
  tenantPaged: async (path: string) => {
    asked.push(path);
    const q = new URL(path, "http://api.test").searchParams;
    const [limit, offset] = [Number(q.get("limit")), Number(q.get("offset"))];
    const matching = papers.filter((p) => !q.get("status") || p.status === q.get("status"));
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
  const list = useRegister<Paper>("/papers", { status }, { bringForward });
  return (
    <>
      <p>{`${list.total} papers, ${list.figure("drafts")} drafts`}</p>
      <p>{`Address: ${params.get("focus") ?? "nothing"}`}</p>
      <button type="button" onClick={() => setStatus("SENT")}>Sent only</button>
      <button type="button" onClick={list.reload}>Read again</button>
      <button type="button" onClick={() => setParams({}, { replace: true })}>Close</button>
      <button type="button" onClick={() => setParams({ focus: "p40" })}>Open p40</button>
      <DataList {...list.table} columns={[{ key: "id", label: "Paper" }]} rowKey={(p) => p.id} empty={{ title: "No papers" }} />
    </>
  );
}

const open = (path = "/", props: React.ComponentProps<typeof Papers> = {}) => {
  renderScreen(<Papers {...props} />, { path });
  return userEvent.setup({ delay: null });
};
const rows = () => [...document.querySelectorAll<HTMLElement>("tbody tr[data-row-key]")];
const shown = () => rows().map((r) => r.dataset.rowKey);
const ringed = () => rows().filter((r) => /outline-primary/.test(r.className)).map((r) => r.dataset.rowKey);
const press = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  asked = [];
  // p1 is the newest, p60 the oldest; the first five are drafts.
  papers = Array.from({ length: 60 }, (_, i) => ({ id: `p${i + 1}`, status: i < 5 ? "DRAFT" : "SENT" }));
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
