/**
 * SIG-01: a signed paper is not edited, it is corrected. What its buttons offer
 * once it is locked, what the window says and sends, and the versions before.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type * as api from "@/lib/operations-api";

const h = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: Record<string, unknown> }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.calls.push({ path, method: opts.method, body: opts.body ?? {} });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { EarlierVersions } from "./correct-paper";
import { versionLine } from "./paper-version";
import { NoteActions } from "./delivery-note-actions";

const MANAGER = { "MOD-30": ["read", "create", "edit", "approve"], "MOD-32": ["read", "create", "edit", "approve"], "MOD-64": ["read", "create", "approve"] };
const OPERATIONS = { "MOD-30": ["read", "create", "edit"], "MOD-32": ["read", "create", "edit"] };

const paper = (over: Partial<api.PaperVersions> = {}): api.PaperVersions => ({ signed: false, asked: false, locked: false, version: 1, earlier: [], ...over });
const SIGNED = paper({ signed: true, locked: true });

const PAPERS = {
  "delivery note": {
    menu: "Delivery note actions",
    path: "/delivery-notes/dn-1/correct",
    draw: (over: object, onChanged: () => void) => (
      <NoteActions
        note={{ delivery_note_id: "dn-1", dossier_id: "d-1", ref: "DN-1", status: "DELIVERED", allowed_transitions: [], issue_blockers: [], ...over } as unknown as api.DeliveryNote}
        onEdit={() => {}}
        onChanged={onChanged}
      />
    ),
  },
};

function show(ui: React.ReactElement, actions: Record<string, string[]> = MANAGER, routes: Record<string, RouteFixture> = {}) {
  const access = { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes },
  );
}
async function correct(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Correct This Paper" }));
}
const edit = () => screen.queryByRole("button", { name: "Edit" });

beforeEach(() => {
  h.calls.length = 0;
});

describe.each(Object.entries(PAPERS))("a %s", (_name, p) => {
  it("is unlocked until the client signs it, and corrected as the next version after", async () => {
    const { unmount } = show(p.draw({ paper: SIGNED, status: "ISSUED" }, () => {}));
    expect(edit()).toBeNull();
    expect(screen.getByRole("button", { name: "Request Unlock" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: p.menu }));
    expect(screen.queryByRole("menuitem", { name: "Correct This Paper" })).toBeNull();
    unmount();
    show(p.draw({ paper: SIGNED }, () => {}));
    expect(edit()).toBeNull();
    expect(screen.queryByRole("button", { name: "Request Unlock" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: p.menu }));
    expect(await screen.findByRole("menuitem", { name: "Correct This Paper" })).toBeInTheDocument();
  });

  it("a draft somebody signed all the same is corrected, not edited", async () => {
    show(p.draw({ paper: SIGNED, status: "DRAFT" }, () => {}));
    expect(edit()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: p.menu }));
    expect(await screen.findByRole("menuitem", { name: "Correct This Paper" })).toBeInTheDocument();
  });

  it("offers it to nobody who may only prepare it", async () => {
    show(p.draw({ paper: SIGNED }, () => {}), OPERATIONS);
    await userEvent.click(screen.getByRole("button", { name: p.menu }));
    expect(screen.queryByRole("menuitem", { name: "Correct This Paper" })).toBeNull();
  });

  it("changes nothing when it is cancelled, even with a reason written", async () => {
    const onChanged = vi.fn();
    show(p.draw({ paper: SIGNED }, onChanged), MANAGER, { [p.path]: {} });
    await correct(p.menu);
    const box = within(await screen.findByRole("dialog"));
    await userEvent.type(box.getByRole("textbox"), "The port was wrong");
    await userEvent.click(box.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.calls).toEqual([]);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("says what will happen, wants the reason, and sends it", async () => {
    const onChanged = vi.fn();
    show(p.draw({ paper: SIGNED }, onChanged), MANAGER, { [p.path]: {} });
    await correct(p.menu);
    const box = within(await screen.findByRole("dialog"));
    expect(box.getByText(/as version 2, with the same number/)).toBeInTheDocument();
    const go = box.getByRole("button", { name: "Correct This Paper" });
    expect(go).toBeDisabled();
    await userEvent.type(box.getByRole("textbox"), "The port was wrong");
    await userEvent.click(go);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(h.calls).toEqual([{ path: p.path, method: "POST", body: { reason: "The port was wrong" } }]);
  });
});

it("lists the versions before, with why and by whom, and opens the signed file of those that have one", async () => {
  const earlier = [
    { version_no: 2, replaced_at: "2026-12-26T10:00:00Z", replaced_by_name: "Awa Ndongo", reason: "Wrong vessel", doc_id: "doc-2" },
    { version_no: 1, replaced_at: "2026-12-24T10:00:00Z", replaced_by_name: null, reason: "Wrong port", doc_id: null },
  ];
  show(<EarlierVersions paper={paper({ version: 3, earlier })} />);
  const [second, first] = screen.getAllByRole("listitem");
  expect(second).toHaveTextContent(/Version 2.*Replaced .*Awa Ndongo · Wrong vessel/);
  expect(first).toHaveTextContent(/Version 1.*Wrong port/);
  expect(within(second).getByRole("button", { name: "View Signed File" })).toBeInTheDocument();
  expect(within(first).queryByRole("button")).toBeNull();
});

it("says nothing of versions while there is only one", () => {
  const { container } = show(<EarlierVersions paper={paper()} />);
  expect(container.textContent).toBe("");
  expect(versionLine(paper())).toBeNull();
  expect(versionLine(paper({ version: 2 }))).toBe("Version 2");
});
