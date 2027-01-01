/** The Signatories tab of a client and of a lead (SIG-23, meeting of 31/12/2026). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const h = vi.hoisted(() => ({ sent: [] as { path: string; method: string; body?: unknown }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method) h.sent.push({ path, method: opts.method, body: opts.body });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SignatoriesTab } from "./signatories-tab";

const STORE = { signatory_id: "s-1", full_name: "Sam Store", role: "Storekeeper", email: "sam@client.example", phone: null, papers: ["DELIVERY_NOTE"], is_active: true, added_by_name: "Test Colleague", created_at: "2026-12-31T10:00:00Z" };
const CONTACTS = [{ name: "Awa Example", title: "Manager", email: "awa@client.example", phone: null }];
let search = "";
const Where = () => ((search = useLocation().search), null);

const open = ({ rows = [STORE] as unknown[], canEdit = true, path = "/?tab=Signatories", party = "client" as const } = {}) =>
  renderScreen(
    <>
      <SignatoriesTab party={party} id="c-1" contacts={CONTACTS} canEdit={canEdit} />
      <Where />
    </>,
    { routes: { "/clients/c-1/signatories": rows }, path },
  );

beforeEach(() => {
  h.sent.length = 0;
});

describe("the people who may sign", () => {
  it("are listed with what they may sign and who added them", async () => {
    const { container } = open();
    expect(await screen.findByText("Sam Store")).toBeInTheDocument();
    expect(screen.getByText("Delivery Notes")).toBeInTheDocument();
    expect(screen.getByText("Added by Test Colleague on 31 Dec 2026")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("are added from a contact, for every paper unless one is taken off", async () => {
    const user = userEvent.setup();
    open({ rows: [] });
    expect(await screen.findByText("Nobody can sign online for this company yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const box = await screen.findByRole("dialog", { name: "Add Signatory" });
    await user.click(within(box).getByRole("combobox", { name: "Copy From a Contact" }));
    await user.click(await screen.findByRole("option", { name: "Awa Example · Manager" }));
    await user.click(within(box).getByRole("button", { name: "Add Signatory" }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]).toMatchObject({ path: "/clients/c-1/signatories", method: "POST", body: { full_name: "Awa Example", role: "Manager", email: "awa@client.example", papers: [] } });
  });

  it("need an address and at least one paper", async () => {
    const user = userEvent.setup();
    open({ rows: [] });
    await user.click(await screen.findByRole("button", { name: "+ Add" }));
    const box = await screen.findByRole("dialog", { name: "Add Signatory" });
    await user.type(within(box).getByRole("textbox", { name: /Full Name/ }), "Awa Example");
    for (const tick of within(box).getAllByRole("checkbox")) await user.click(tick);
    await user.click(within(box).getByRole("button", { name: "Add Signatory" }));
    expect(box).toHaveTextContent("Choose at least one paper.");
    await user.click(within(box).getByRole("checkbox", { name: "Delivery Notes" }));
    await user.click(within(box).getByRole("button", { name: "Add Signatory" }));
    expect(box).toHaveTextContent("Enter their email address.");
    expect(h.sent).toEqual([]);
  });

  it("stop signing without being removed, and are removed only after the question", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Actions for Sam Store" }));
    await user.click(await screen.findByRole("menuitem", { name: "Stop Signing" }));
    await waitFor(() => expect(h.sent).toEqual([{ path: "/clients/c-1/signatories/s-1", method: "PATCH", body: { is_active: false } }]));
    await user.click(await screen.findByRole("button", { name: "Actions for Sam Store" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    const asked = await screen.findByRole("dialog", { name: "Remove Sam Store from the signatories?" });
    expect(h.sent).toHaveLength(1);
    await user.click(within(asked).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.sent[1]).toMatchObject({ method: "DELETE" }));
  });

  it("the alert about somebody refused opens the form on them, once, with what we hold on them", async () => {
    open({ rows: [], path: "/?tab=Signatories&signatory=EXAMPLE%20Awa&paper=QUOTATION" });
    const box = await screen.findByRole("dialog", { name: "Add Signatory" });
    expect(within(box).getByRole("textbox", { name: /Full Name/ })).toHaveValue("EXAMPLE Awa");
    expect(within(box).getByRole("textbox", { name: /Email/ })).toHaveValue("awa@client.example");
    expect(within(box).getAllByRole("checkbox").filter((c) => c.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(search).toBe("?tab=Signatories");
  });

  it("are read only for who cannot edit the company", async () => {
    open({ canEdit: false, path: "/?tab=Signatories&signatory=Somebody" });
    await screen.findByText("Sam Store");
    expect(screen.queryAllByRole("button", { name: /Add|Actions/ })).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
