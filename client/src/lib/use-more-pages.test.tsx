/**
 * A long list, fifty at a time: when there is a next page, when there is not,
 * and what a page never does (repeat a row, stay empty, answer another word).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ tenant: vi.fn() }));
vi.mock("@/lib/api-client", async (original) => ({ ...(await original<object>()), tenant: h.tenant }));

import { ApiError } from "@/lib/api-client";
import { pageUrl, useMorePages } from "./use-more-pages";
import { many, registerOf } from "@/test/screen-harness";

type Client = { client_id: string; name: string };
const clients = (count: number) => many(count, (n) => ({ client_id: `c-${n}`, name: `Client ${n}` }));
const keyOf = (c: Client) => c.client_id;

/** The list as a field holds it: the first page read by the caller, the others by the hook. */
function open(server: (path: string) => Client[], keep?: (c: Client) => boolean) {
  h.tenant.mockImplementation(async (path: string) => server(path));
  /** What the caller does: ask for that word, or again for the same one. */
  const read = (url: string | null) => ({ url, first: url ? server(url) : null });
  const list = renderHook(({ url, first }: ReturnType<typeof read>) => useMorePages(url, first, { keyOf, keep }), {
    initialProps: read(pageUrl("/clients")),
  });
  return { ...list, ask: (url: string | null) => list.rerender(read(url)) };
}
const more = async (list: ReturnType<typeof open>) => {
  act(() => list.result.current.loadMore());
  await waitFor(() => expect(list.result.current.loading).toBe(false));
};

beforeEach(() => h.tenant.mockReset());
afterEach(() => vi.restoreAllMocks());

describe("the address of a first page", () => {
  it("asks for one row more than it shows, and sends no empty word", () => {
    expect(pageUrl("/clients")).toBe("/clients?limit=51");
    expect(pageUrl("/clients", { q: "Ets Ndoé & Fils" })).toBe("/clients?q=Ets%20Ndo%C3%A9%20%26%20Fils&limit=51");
    expect(pageUrl("/suppliers?usable=1", { q: "ho" })).toBe("/suppliers?usable=1&q=ho&limit=51");
    expect(pageUrl("/ports", { q: "ho", param: "search" })).toBe("/ports?search=ho&limit=51");
  });
});

describe("a list too long for one page", () => {
  it("shows fifty, brings fifty more each time, and stops when everything is shown", async () => {
    const list = open(registerOf(clients(120)));
    expect(list.result.current.rows).toHaveLength(50);
    expect(list.result.current.more).toBe(true);
    await more(list);
    expect(h.tenant).toHaveBeenLastCalledWith("/clients?limit=51&offset=50");
    expect(list.result.current.rows).toHaveLength(100);
    await more(list);
    expect(h.tenant).toHaveBeenLastCalledWith("/clients?limit=51&offset=100");
    expect(list.result.current.rows.map((c) => c.client_id)).toEqual(clients(120).map((c) => c.client_id));
    expect(list.result.current.more).toBe(false);
    act(() => list.result.current.loadMore());
    expect(h.tenant).toHaveBeenCalledTimes(2);
  });

  it.each([0, 1, 49, 50])("of %i has no next page", (count) => {
    const list = open(registerOf(clients(count)));
    expect(list.result.current.rows).toHaveLength(count);
    expect(list.result.current.more).toBe(false);
  });

  it("the 51st is the first of the next page, never lost and never twice", async () => {
    const list = open(registerOf(clients(51)));
    expect(list.result.current.rows).toHaveLength(50);
    await more(list);
    expect(list.result.current.rows.at(-1)?.name).toBe("Client 051");
    expect(list.result.current.rows).toHaveLength(51);
    expect(list.result.current.more).toBe(false);
  });

  it("given whole by a server that has no pages, it is shown whole", () => {
    const list = open(() => clients(70));
    expect(list.result.current.rows).toHaveLength(70);
    expect(list.result.current.more).toBe(false);
  });

  it("a double click asks for one page", async () => {
    const list = open(registerOf(clients(200)));
    act(() => list.result.current.loadMore());
    act(() => list.result.current.loadMore());
    await waitFor(() => expect(list.result.current.rows).toHaveLength(100));
    expect(h.tenant).toHaveBeenCalledTimes(1);
  });
});

describe("what changes while the list is open", () => {
  it("a record added meanwhile pushes one onto the next page: it is not shown twice", async () => {
    let rows = clients(80);
    const list = open((path) => registerOf(rows)(path));
    rows = [{ client_id: "c-new", name: "Added meanwhile" }, ...rows];
    await more(list);
    const ids = list.result.current.rows.map(keyOf);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("c-080");
  });

  it("a page that brings nothing new is the end, whatever it says", async () => {
    // A server that does not know `offset` sends its first page again, for ever.
    const list = open(() => clients(51));
    await more(list);
    expect(list.result.current.rows).toHaveLength(50);
    expect(list.result.current.more).toBe(false);
  });

  it("read again with a new record on top, the pages after it start over: the 50th is not lost between two", async () => {
    let rows = clients(80);
    const list = open((path) => registerOf(rows)(path));
    await more(list);
    expect(list.result.current.rows).toHaveLength(80);
    rows = [{ client_id: "c-new", name: "Added meanwhile" }, ...rows];
    list.ask(pageUrl("/clients"));
    expect(list.result.current.rows).toHaveLength(50);
    await more(list);
    expect(list.result.current.rows.map(keyOf)).toEqual(rows.map(keyOf));
  });

  it("read again with the same records, what was brought stays", async () => {
    const list = open(registerOf(clients(80)));
    await more(list);
    list.ask(pageUrl("/clients"));
    expect(list.result.current.rows).toHaveLength(80);
  });

  it("another word starts over, and a late answer to the first one is not added to it", async () => {
    const server = registerOf(clients(120));
    let late: (rows: Client[]) => void = () => {};
    const list = open(server);
    h.tenant.mockImplementationOnce(() => new Promise((done) => { late = done; }));
    act(() => list.result.current.loadMore());
    list.ask(pageUrl("/clients", { q: "Client 1" }));
    expect(list.result.current.rows.map((c) => c.name)).toEqual(clients(120).slice(99).map((c) => c.name));
    await act(async () => late(server("/clients?limit=51&offset=50")));
    expect(list.result.current.rows).toHaveLength(21);
    expect(list.result.current.more).toBe(false);
  });

  it("shut and opened again, it starts from its first page", async () => {
    const list = open(registerOf(clients(120)));
    await more(list);
    expect(list.result.current.rows).toHaveLength(100);
    list.ask(null);
    expect(list.result.current.rows).toHaveLength(0);
    list.ask(pageUrl("/clients"));
    expect(list.result.current.rows).toHaveLength(50);
    expect(list.result.current.more).toBe(true);
  });
});

describe("when the next page does not come", () => {
  it("keeps what it has, says why, and brings it when asked again", async () => {
    const list = open(registerOf(clients(60)));
    h.tenant.mockRejectedValueOnce(new ApiError("NETWORK", "Network unavailable", 0));
    await more(list);
    expect(list.result.current.error).toBe("Network unavailable");
    expect(list.result.current.rows).toHaveLength(50);
    expect(list.result.current.more).toBe(true);
    await more(list);
    expect(list.result.current.error).toBeNull();
    expect(list.result.current.rows).toHaveLength(60);
  });
});

describe("a list that leaves some rows out", () => {
  it("reads on by itself when it offers none of the first fifty", async () => {
    const list = open(registerOf(clients(170)), (c) => c.client_id > "c-120");
    expect(list.result.current.rows).toHaveLength(0);
    // Not "nothing here": it is still reading.
    expect(list.result.current.loading).toBe(true);
    await waitFor(() => expect(list.result.current.rows).toHaveLength(30));
    expect(h.tenant.mock.calls.map(([path]) => path)).toEqual(["/clients?limit=51&offset=50", "/clients?limit=51&offset=100"]);
    // Found some: the next ones are for the reader to ask.
    expect(list.result.current.loading).toBe(false);
    expect(list.result.current.more).toBe(true);
  });

  it("reads to the end and says it has nothing, when it offers none at all", async () => {
    const list = open(registerOf(clients(120)), () => false);
    await waitFor(() => expect(list.result.current.more).toBe(false));
    expect(list.result.current.loading).toBe(false);
    expect(h.tenant).toHaveBeenCalledTimes(2);
  });

  it("does not ask for ever when the reading fails", async () => {
    const list = open(registerOf(clients(120)), () => false);
    h.tenant.mockReset().mockRejectedValue(new ApiError("NETWORK", "Network unavailable", 0));
    await waitFor(() => expect(list.result.current.error).toBe("Network unavailable"));
    const asked = h.tenant.mock.calls.length;
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(h.tenant.mock.calls.length).toBe(asked);
    expect(list.result.current.loading).toBe(false);
  });
});
