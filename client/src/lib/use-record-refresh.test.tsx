/**
 * A list read a moment ago is read again once a record of it changed on its own
 * page. The app keeps an answer for half a minute, so without this the list
 * said the old stage to whoever went back to it.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { expect, it, vi } from "vitest";
import { makeQueryClient } from "./query-client";
import { useRecordRefresh } from "./use-record-refresh";
import { useResource } from "./use-resource";

const server = { stage: "Open" };
const readList = vi.fn(async () => [{ stage: server.stage }]);
const readRecord = vi.fn(async () => ({ stage: server.stage }));
const onChanged = vi.fn();

function List() {
  const list = useResource(readList, ["list"]);
  return <p>In the list: {list.data?.[0].stage}</p>;
}
function Page() {
  const record = useResource(readRecord, ["record"]);
  const refresh = useRecordRefresh([record.reload], onChanged);
  return (
    <button
      type="button"
      onClick={() => {
        server.stage = "Started";
        refresh();
      }}
    >
      On its page: {record.data?.stage}
    </button>
  );
}
function App() {
  const [page, setPage] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setPage(!page)}>
        Go
      </button>
      {page ? <Page /> : <List />}
    </>
  );
}

it("reads the record at once, and the list when somebody goes back to it", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  await screen.findByText("In the list: Open");
  await user.click(screen.getByRole("button", { name: "Go" }));
  await user.click(await screen.findByRole("button", { name: "On its page: Open" }));
  expect(await screen.findByRole("button", { name: "On its page: Started" })).toBeInTheDocument();
  expect(onChanged).toHaveBeenCalledTimes(1);
  // Not read while nobody looks at it.
  expect(readList).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Go" }));
  await waitFor(() => expect(screen.getByText("In the list: Started")).toBeInTheDocument());
});
