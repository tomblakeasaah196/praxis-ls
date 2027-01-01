/**
 * What a reader presses while a list is being read stays pressed.
 *
 * The address asks for a page the list no longer has, so the list goes back a
 * page and corrects the address by itself. What the reader pressed is drawn once
 * its code has come (`v7_startTransition`, main.tsx). Until then the list is
 * still on the screen, with the address before the press: writing that one again
 * took the reader back to where they were.
 */
import * as React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";

const net = vi.hoisted(() => ({ answer: () => {}, asked: [] as string[] }));
vi.mock("@/lib/api-client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")),
  // The second page is empty, and answers when the test says so.
  tenantPaged: (path: string) => {
    net.asked.push(path);
    return new Promise((done) => {
      net.answer = () => done({ data: [], total: 0, limit: 50, offset: 0, hasMore: false, meta: null });
    });
  },
}));

import { useRegister } from "./use-register";
import { useUrlTab } from "./use-url-tab";

function Papers({ Rates }: { Rates: React.ComponentType }) {
  const [tab, setTab] = useUrlTab(["papers", "rates"], "papers", undefined, ["q", "list_page"]);
  return tab === "rates" ? <Rates /> : <PapersTab onRates={() => setTab("rates")} />;
}
function PapersTab({ onRates }: { onRates: () => void }) {
  useRegister("/papers", {}, { opensBy: "-issued", pageInAddress: true });
  return (
    <>
      <button type="button" onClick={onRates}>Rates</button>
      <Link to="/clients">Clients</Link>
    </>
  );
}

/** The list on its second page, and the code of the next screen, which comes when `arrive` is called. */
function open() {
  let arrive = () => {};
  const code = new Promise<{ default: () => React.JSX.Element }>((done) => {
    arrive = () => done({ default: () => <p>The next screen</p> });
  });
  const Next = React.lazy(() => code);
  window.history.replaceState(null, "", "/papers?q=msc&list_page=2");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter future={{ v7_startTransition: true }}>
        <React.Suspense fallback={<p>Loading</p>}>
          <Routes>
            <Route path="/papers" element={<Papers Rates={Next} />} />
            <Route path="/clients" element={<Next />} />
          </Routes>
        </React.Suspense>
      </BrowserRouter>
    </QueryClientProvider>,
  );
  return { arrive: () => act(async () => arrive()) };
}
const address = () => window.location.pathname + window.location.search;
/** The list hears that its second page is empty, and asks for the first. */
async function listAnswers() {
  net.asked = [];
  net.answer();
  await waitFor(() => expect(net.asked).toHaveLength(1));
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("a list that corrects its page", () => {
  it.each([
    ["the tab", "button", "Rates", "/papers?tab=rates"],
    ["the link to another page", "link", "Clients", "/clients"],
  ])("does not undo %s pressed meanwhile", async (_what, role, name, to) => {
    const { arrive } = open();
    await act(async () => screen.getByRole(role, { name }).click());
    expect(address()).toBe(to);
    await listAnswers();
    expect(address()).toBe(to);
    await arrive();
    expect(await screen.findByText("The next screen")).toBeInTheDocument();
  });

  it("still corrects the address when nothing was pressed", async () => {
    open();
    await listAnswers();
    await waitFor(() => expect(address()).toBe("/papers?q=msc"));
  });
});
