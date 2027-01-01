/**
 * A record is changed on its own page, and the list it came from says so when
 * somebody goes back to it, whatever page it was and whether or not that page
 * remembered to say so (click tests of 1 January 2027).
 */
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tenant } from "./api-client";
import { forgetListsAfterAWrite, makeQueryClient } from "./query-client";
import { useResource } from "./use-resource";
import { changesLists } from "./write-signal";

const server = { status: "Draft", refuses: false };
const asked: string[] = [];
let qc: QueryClient;
let stop: () => void;

beforeEach(() => {
  Object.assign(server, { status: "Draft", refuses: false });
  asked.length = 0;
  qc = makeQueryClient();
  stop = forgetListsAfterAWrite(qc);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url}`);
    if (method !== "GET" && server.refuses)
      return new Response(JSON.stringify({ error: { code: "NO", message: "No" } }), { status: 422 });
    if (url.endsWith("/submit")) server.status = "Waiting";
    return new Response(JSON.stringify({ data: [{ status: server.status }] }), { status: 200 });
  });
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

function List() {
  const list = useResource(() => tenant<{ status: string }[]>("/papers"), ["/papers"]);
  return <p>In the list: {list.data?.[0].status}</p>;
}
/** What the server refuses is not what is tested: the list is. */
const ignore = () => undefined;
function App({ send }: { send: string }) {
  const [page, setPage] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setPage(!page)}>Go</button>
      {page ? (
        <button type="button" onClick={() => void tenant(send, { method: "POST" }).catch(ignore)}>Act</button>
      ) : (
        <List />
      )}
    </>
  );
}
const reads = () => asked.filter((a) => a === "GET /api/tenant/papers").length;

async function actAndGoBack(send: string) {
  const user = userEvent.setup();
  render(<QueryClientProvider client={qc}><App send={send} /></QueryClientProvider>);
  await screen.findByText("In the list: Draft");
  await user.click(screen.getByRole("button", { name: "Go" }));
  await user.click(screen.getByRole("button", { name: "Act" }));
  await vi.waitFor(() => expect(asked.some((a) => a.startsWith("POST"))).toBe(true));
  expect(reads()).toBe(1); // not read while nobody looks at it
  await user.click(screen.getByRole("button", { name: "Go" }));
}

it("reads the list again when somebody goes back to it after a change", async () => {
  await actAndGoBack("/papers/1/submit");
  expect(await screen.findByText("In the list: Waiting")).toBeInTheDocument();
});

it("keeps what it read when the server refused, or when nothing was changed", async () => {
  server.refuses = true;
  await actAndGoBack("/papers/1/submit");
  await screen.findByText("In the list: Draft");
  expect(reads()).toBe(1);
});

it("knows what changes no list", () => {
  for (const quiet of ["/tenant/notifications/read-all", "/tenant/notifications/9/read", "/tenant/smartcomm/channels/7/read", "/tenant/smartcomm/channels/7/draft", "/tenant/mail/drafts/3", "/tenant/mail/assist/search", "/tenant/operations/reconciliation/5/settle/preview?x=1"])
    expect(changesLists(quiet), quiet).toBe(false);
  for (const change of ["/tenant/sops/4/draft", "/tenant/intake/enquiries/2/read", "/tenant/purchase-requests/2/submit", "/tenant/smartcomm/channels", "/tenant/operations/drafts/1", "/tenant/helpdesk/1"])
    expect(changesLists(change), change).toBe(true);
});
