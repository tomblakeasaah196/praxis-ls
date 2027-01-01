/**
 * Choosing people for a conversation or a call: everybody can be reached, by
 * name on the server or fifty more at a time (30/12/2026). It stopped at 200.
 */
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, many, registerOf, renderScreen } from "@/test/screen-harness";
import type { Colleague } from "@/lib/smartcomm-api";

vi.mock("@/lib/api-client", async () => apiClientMock());

import { PeoplePicker } from "./people-picker";

const PEOPLE = many(230, (n) => ({ user_id: `u-${n}`, full_name: `Colleague ${n}`, email: `c${n}@example.test` }));

function Box({ exclude, onPicked }: { exclude?: string[]; onPicked?: (people: Colleague[]) => void }) {
  const [picked, setPicked] = React.useState<Colleague[]>([]);
  React.useEffect(() => onPicked?.(picked), [picked, onPicked]);
  return (
    <PeoplePicker
      selected={picked}
      exclude={exclude}
      onToggle={(p) => setPicked((s) => (s.some((x) => x.user_id === p.user_id) ? s.filter((x) => x.user_id !== p.user_id) : [...s, p]))}
    />
  );
}
const names = () => screen.queryAllByRole("checkbox").length;
const more = () => screen.queryByRole("button", { name: "Load More" });

describe("choosing people", () => {
  it("brings everybody, fifty at a time, to the last", async () => {
    const user = userEvent.setup();
    renderScreen(<Box />, { routes: { "/smartcomm/colleagues": registerOf(PEOPLE) } });
    await screen.findByRole("checkbox", { name: "Colleague 050" });
    expect(names()).toBe(50);
    for (const shown of [100, 150, 200, 230]) {
      await user.click(more()!);
      await waitFor(() => expect(names()).toBe(shown));
    }
    expect(more()).toBeNull();
  });

  it("finds one past the first fifty by name, and keeps those ticked before", async () => {
    const user = userEvent.setup();
    const picked = vi.fn();
    renderScreen(<Box onPicked={picked} />, { routes: { "/smartcomm/colleagues": registerOf(PEOPLE) } });
    await user.click(await screen.findByRole("checkbox", { name: "Colleague 003" }));
    await user.type(screen.getByRole("searchbox", { name: "Search colleagues" }), "222");
    await user.click(await screen.findByRole("checkbox", { name: "Colleague 222" }, { timeout: 2000 }));
    expect(picked.mock.lastCall![0].map((p: Colleague) => p.user_id)).toEqual(["u-003", "u-222"]);
    await user.clear(screen.getByRole("searchbox", { name: "Search colleagues" }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Colleague 003" })).toBeChecked(), { timeout: 2000 });
  });

  it("never offers who is there already, and reads on when a whole page is", async () => {
    renderScreen(<Box exclude={PEOPLE.slice(0, 60).map((p) => p.user_id)} />, { routes: { "/smartcomm/colleagues": registerOf(PEOPLE) } });
    expect(await screen.findByRole("checkbox", { name: "Colleague 061" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Colleague 060" })).toBeNull();
    expect(more()).not.toBeNull();
  });

  it("says nobody matches, and never that there is nobody while it is still looking", async () => {
    const user = userEvent.setup();
    renderScreen(<Box />, { routes: { "/smartcomm/colleagues": registerOf(PEOPLE) } });
    await screen.findByRole("checkbox", { name: "Colleague 001" });
    await user.type(screen.getByRole("searchbox", { name: "Search colleagues" }), "nobody");
    expect(await screen.findByText("No one matches.", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(more()).toBeNull();
  });
});
