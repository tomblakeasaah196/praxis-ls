/**
 * Library has no overview page: /library opens Documents with its tab marked,
 * and keeps the query string so a `?focus=` link still opens its document
 * (Library audit X-05, owner decision D5, 15/12/2026).
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { LibraryHub } from "./hub";

function Where() {
  const loc = useLocation();
  return <p>{`${loc.pathname}${loc.search}`}</p>;
}

describe("/library", () => {
  it("opens Documents, query string kept", async () => {
    render(
      <MemoryRouter initialEntries={["/library?focus=v-1"]}>
        <Routes>
          <Route path="library" element={<LibraryHub />} />
          <Route path="library/documents" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("/library/documents?focus=v-1")).toBeInTheDocument();
  });
});
