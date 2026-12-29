/**
 * Library has no overview page: /library opens Documents with its tab marked,
 * and keeps the query string so a `?focus=` link still opens its document
 * (Library audit X-05, owner decision D5, 15/12/2026).
 */
import * as React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ShellContext, useShell } from "@/app/layout/shell-context";
import { LibraryHub } from "./hub";

function Where() {
  const loc = useLocation();
  return <p>{`${loc.pathname}${loc.search}`}</p>;
}

/** The shell once it knows what this person may see. */
function Knows({ modules, children }: { modules: string[]; children: React.ReactNode }) {
  const nobody = useShell();
  const access = { ...nobody.access, modules, byGroup: { configure: modules } };
  return <ShellContext.Provider value={{ ...nobody, resolved: true, access }}>{children}</ShellContext.Provider>;
}

const openAs = (modules: string[]) =>
  render(
    <Knows modules={modules}>
      <MemoryRouter initialEntries={["/library?focus=v-1"]}>
        <Routes>
          <Route path="library" element={<LibraryHub />} />
          <Route path="library/documents" element={<Where />} />
          <Route path="library/reference" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </Knows>,
  );

describe("/library", () => {
  it("opens Documents, query string kept", async () => {
    openAs(["MOD-64"]);
    expect(await screen.findByText("/library/documents?focus=v-1")).toBeInTheDocument();
  });

  it("opens Reference for somebody with no Library module", async () => {
    openAs(["MOD-12"]);
    expect(await screen.findByText("/library/reference?focus=v-1")).toBeInTheDocument();
  });
});
