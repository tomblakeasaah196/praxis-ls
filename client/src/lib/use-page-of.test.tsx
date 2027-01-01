/** A list the server sends whole, a page at a time, the page in the address. */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { usePageOf } from "./use-page-of";

const ALL = [1, 2, 3, 4, 5];
const at = (path: string, all: number[] | null = ALL) =>
  renderHook(({ rows }) => ({ ...usePageOf(rows, 2), search: useLocation().search }), {
    initialProps: { rows: all },
    wrapper: ({ children }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
  });

describe("usePageOf", () => {
  it("shows a page, and turning it is written in the address", () => {
    const { result } = at("/x?q=a");
    expect(result.current.rows).toEqual([1, 2]);
    act(() => result.current.pagination.onPageChange(1));
    expect(result.current.rows).toEqual([3, 4]);
    expect(result.current.search).toBe("?q=a&list_page=2");
    act(() => result.current.pagination.onPageChange(0));
    expect(result.current.search).toBe("?q=a");
  });

  it("opens on the page of the address, and on the last one when that page is gone", () => {
    const { result, rerender } = at("/x?list_page=3");
    expect(result.current.rows).toEqual([5]);
    rerender({ rows: [1, 2, 3] });
    expect(result.current.rows).toEqual([3]);
    expect(result.current.pagination).toMatchObject({ page: 1, total: 3 });
  });

  it("has no rows while they are read", () => {
    expect(at("/x", null).result.current.rows).toBeNull();
  });
});
