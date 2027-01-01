/**
 * THE TAX CENTER'S RETURNS ACT ON THE RETURN THEY ARE BESIDE.
 *
 * The API names a return by `tax_declaration_id` and what is due by
 * `amount_due`. The screen read `declaration_id` and `amount`, which nothing
 * sends: its Amount column was empty, and Approve, Submit and Request Payment
 * all asked for a return called "undefined" (found 30 December 2026, while the
 * list was given its pages).
 *
 * ONE BUTTON A ROW (owner, 31 December 2026): the step that comes next, for
 * whoever may take it. The payment is behind the dots, asked for once. Each of
 * them asks first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { ShellContext } from "@/app/layout/shell-context";
import type { FieldErrors } from "@/lib/api-client";
import i18n from "@/lib/i18n";
import type { GrantAction } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { serverWords } from "@/lib/server-words";
import { rowOffers } from "@/test/register-row";
import { where } from "@/test/record-page";
import { pageOf, renderScreen } from "@/test/screen-harness";
import { Where } from "@/test/where";

const posts: { path: string; body?: unknown }[] = [];
/** What the server answers to the writes, in turn; nothing left is a yes. */
const refusals: [code: string, message: string, details?: FieldErrors][] = [];
const asked: string[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) posts.push({ path, body: init.body });
      const no = init?.method ? refusals.shift() : undefined;
      if (no) return Promise.reject(new base.ApiError(no[0], no[1], 409, no[2]));
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { TaxCenterPage } from "./tax-center";

const RETURNS = [
  { tax_declaration_id: "t-dec", kind: "TVA", period_code: "2026-12", status: "COMPUTED", amount_due: "1250000", due_on: "2027-01-15" },
  { tax_declaration_id: "t-nov", kind: "TVA", period_code: "2026-11", status: "APPROVED", amount_due: "980000", left_to_request: "980000", due_on: "2026-12-15", company_name: "Example Logistics" },
  { tax_declaration_id: "t-oct", kind: "WHT", period_code: "2026-10", status: "FILED", amount_due: "70000", filed_ref: "DGI-77", payment_request_id: "cr-1", left_to_request: "0" },
  { tax_declaration_id: "t-sep", kind: "TVA", period_code: "2026-09", status: "PAID", amount_due: "60000", payment_request_id: "cr-2", left_to_request: "0" },
];
const FIGURES = { all: 4, computed: 1, approved: 1, filed: 1, paid: 1 };

/** The address an alert about a return opens. */
const HERE = "/accounting/tax?tab=declarations";
/** The companies there are. */
const companies: object[] = [];
const open = async (grants: GrantAction[] | "ceo" = "ceo", path = HERE, returns: object[] = RETURNS, modules = ["MOD-07", "MOD-49"]) => {
  const screenOf = renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules, groups: [], byGroup: {}, isCeo: grants === "ceo", version: "v",
          actions: grants === "ceo" ? {} : { "MOD-07": grants },
        },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <TaxCenterPage />
      <Where />
    </ShellContext.Provider>,
    {
      path,
      routes: {
        "/entities": () => companies,
        "/tax/declarations": (at: string) => {
          asked.push(at);
          return pageOf(returns, FIGURES);
        },
      },
    },
  );
  const user = userEvent.setup({ delay: null });
  // The table, and not the cards a phone reads instead, which are drawn too.
  const table = async () => within(await screen.findByRole("table"));
  return { ...screenOf, user, row: async (period: string) => within((await (await table()).findByText(period)).closest("tr") as HTMLElement) };
};
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  posts.length = 0;
  asked.length = 0;
  refusals.length = 0;
  companies.length = 0;
});

describe("the returns filed", () => {
  it("say what is due, whose they are and what they were filed under", async () => {
    const { container, row } = await open();
    expect((await row("2026-12")).getByText(/1,250,000/)).toBeInTheDocument();
    expect((await row("2026-11")).getByText("Example Logistics")).toBeInTheDocument();
    expect((await row("2026-10")).getByText("DGI-77")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("are a tab of their own address, which another tab leaves", async () => {
    const { user } = await open("ceo", "/accounting/tax");
    expect(screen.queryByRole("table")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Declarations / Filing" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("offer one step a row, and the payment behind the dots", async () => {
    await open();
    expect((await rowOffers("2026-12")).buttons).toEqual(["Approve"]);
    expect((await rowOffers("2026-11")).buttons).toEqual(["Mark as Filed", "Tax return actions"]);
    expect((await rowOffers("2026-10")).buttons).toEqual(["Tax return actions"]);
  });

  it("offer each step only to whoever may take it", async () => {
    const { unmount } = await open(["approve"]);
    expect((await rowOffers("2026-12")).buttons).toEqual(["Approve"]);
    expect((await rowOffers("2026-11")).buttons).toEqual([]);
    expect(screen.queryByRole("button", { name: "New Return" })).toBeNull();
    unmount();
    await open(["edit"]);
    expect((await rowOffers("2026-12")).buttons).toEqual([]);
    expect((await rowOffers("2026-11")).buttons).toEqual(["Mark as Filed", "Tax return actions"]);
  });

  it("are searched, and narrowed by their totals", async () => {
    const { user } = await open();
    await user.click(await screen.findByRole("button", { name: "To File: 1" }));
    await waitFor(() => expect(asked.some((p) => p.includes("status=APPROVED"))).toBe(true));
    await user.type(screen.getByRole("searchbox", { name: "Search tax returns" }), "2026-11");
    await waitFor(() => expect(asked.some((p) => p.includes("q=2026-11"))).toBe(true));
  });

  it("are approved one at a time, each by its own id", async () => {
    const { user, row } = await open();
    await user.click((await row("2026-12")).getByRole("button", { name: "Approve" }));
    expect(posts).toEqual([]);
    await user.click((await dialog()).getByRole("button", { name: "Approve" }));
    expect(posts).toEqual([{ path: "/tax/declarations/t-dec/approve", body: {} }]);
  });

  it("are marked filed with their own id", async () => {
    const { user, row } = await open();
    await user.click((await row("2026-11")).getByRole("button", { name: "Mark as Filed" }));
    const box = await dialog();
    await user.type(box.getByLabelText("Filing Reference"), "DGI-88");
    await user.click(box.getByRole("button", { name: "Mark as Filed" }));
    expect(posts).toEqual([{ path: "/tax/declarations/t-nov/submit", body: { filed_ref: "DGI-88" } }]);
  });

  it("ask for their payment once, then open the request", async () => {
    const { user, row } = await open();
    await user.click((await row("2026-11")).getByRole("button", { name: "Tax return actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Request Payment" }));
    expect(posts).toEqual([]);
    const box = await dialog();
    expect(box.getByText(/980,000.*TVA 2026-11, Example Logistics/)).toBeInTheDocument();
    await user.click(box.getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ source_kind: "TAX", source_id: "t-nov", amount: 980000 });
    await user.click((await row("2026-10")).getByRole("button", { name: "Tax return actions" }));
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Open the Payment Request"]);
  });

  it("whose payment was closed short ask for the rest, and keep the request", async () => {
    const short = { ...RETURNS[2], left_to_request: "30000" };
    const { user, row } = await open("ceo", HERE, [short]);
    await user.click((await row("2026-10")).getByRole("button", { name: "Tax return actions" }));
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Open the Payment Request", "Request Payment"]);
    await user.click(screen.getByRole("menuitem", { name: "Request Payment" }));
    const box = await dialog();
    expect(box.getByText(/asked to pay 30,000/)).toBeInTheDocument();
    await user.click(box.getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ source_kind: "TAX", source_id: "t-oct", amount: 30000 });
  });

  it("leave their search and their page behind when another tab is pressed", async () => {
    const { user } = await open("ceo", `${HERE}&q=tva&status=FILED&list_page=2`);
    await user.click(await screen.findByRole("button", { name: "TVA Return" }));
    expect(where()).toBe("/accounting/tax");
  });
});

describe("working out a return that was made already", () => {
  /** The window filled in for TVA 2026-11, and File pressed. */
  async function workOut(modules?: string[]) {
    const screenOf = await open(["create"], HERE, RETURNS, modules);
    await screenOf.user.click(await screen.findByRole("button", { name: "New Return" }));
    const box = await dialog();
    await screenOf.user.type(box.getByLabelText(/^Period/), "2026-11");
    await screenOf.user.click(box.getByRole("button", { name: "Work Out the Return" }));
    return { ...screenOf, box };
  }
  const APPROVED: (typeof refusals)[number] = ["APPROVAL_LOST", "This return is already approved.", { kind: "TVA", period_code: "2026-11", amount_due: "980000.00" }];

  it("asks first when it is approved, because its approval is lost", async () => {
    refusals.push(APPROVED);
    const { user } = await workOut();
    const ask = within(await screen.findByRole("dialog", { name: "Work Out This Return Again?" }));
    expect(ask.getByText(/TVA 2026-11 is already approved, for .*980,000.*its approval is lost/)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).not.toHaveProperty("lose_approval");
    await user.click(ask.getByRole("button", { name: "Work It Out Again" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].body).toMatchObject({ kind: "TVA", period_code: "2026-11", lose_approval: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("is for a period that exists, and says which days it takes when none are typed", async () => {
    const { user } = await open(["create"]);
    await user.click(await screen.findByRole("button", { name: "New Return" }));
    const box = await dialog();
    for (const [field, said] of [["From", "Empty: the first day of the period."], ["To", "Empty: the last day of the period."]]) {
      expect(box.getByRole("button", { name: `About ${field}` })).toHaveAccessibleDescription(said);
    }
    await user.type(box.getByLabelText(/^Period/), "2026-13");
    expect(box.getByText("Write a month, 2026-06, or a year, 2026.")).toBeInTheDocument();
    expect(box.getByRole("button", { name: "Work Out the Return" })).toBeDisabled();
  });

  it("keeps the approved one, and what was typed, when the answer is no", async () => {
    refusals.push(APPROVED);
    const { user } = await workOut();
    await user.click(await screen.findByRole("button", { name: "Keep the Approved One" }));
    const box = await dialog();
    expect(box.getByLabelText(/^Period/)).toHaveValue("2026-11");
    expect(box.getByRole("button", { name: "Work Out the Return" })).toBeEnabled();
    expect(posts).toHaveLength(1);
  });

  it("says why one that is filed cannot be", async () => {
    refusals.push(["RETURN_CLOSED", "This return is already filed. It cannot be worked out again."]);
    const { box } = await workOut();
    expect(await box.findByText("This return is already filed. It cannot be worked out again.")).toBeInTheDocument();
    expect(posts).toHaveLength(1);
  });

  const BEING_PAID = "This return is being paid with payment request DEMO-CR-2026-0012. Reject that request first.";
  const PAYING: (typeof refusals)[number] = ["RETURN_BEING_PAID", BEING_PAID, { cash_request_id: "cr-9" }];

  it("names the payment request that stops it, and opens it", async () => {
    refusals.push(PAYING);
    const { user, box } = await workOut();
    expect(await box.findByText(BEING_PAID)).toBeInTheDocument();
    // What was typed stays, and nothing is asked: its approval is not what stops it.
    expect(box.getByLabelText(/^Period/)).toHaveValue("2026-11");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.click(box.getByRole("button", { name: "Open the Payment Request" }));
    expect(where()).toBe("/payments/requests/cr-9");
  });

  it("names it without the way to it, for somebody who may not open it", async () => {
    refusals.push(PAYING);
    const { user, box } = await workOut(["MOD-07"]);
    expect(await box.findByText(BEING_PAID)).toBeInTheDocument();
    expect(box.queryByRole("button", { name: "Open the Payment Request" })).toBeNull();
    // Tried again once the request was stopped: the note is gone with the window.
    await user.click(box.getByRole("button", { name: "Work Out the Return" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posts).toHaveLength(2);
  });
});

/** A return goes to one tax office, and each company has its own (1 January 2027). */
describe("the company a new return is for", () => {
  const FIRST = { entity_id: "e-1", code: "EX", legal_name: "Example Logistics", is_active: true };
  const SECOND = { entity_id: "e-2", code: "SC", legal_name: "Second Company", is_active: true };
  const form = async () => {
    const { user } = await open(["create"]);
    await user.click(await screen.findByRole("button", { name: "New Return" }));
    const box = await dialog();
    await user.type(box.getByLabelText(/^Period/), "2026-11");
    return { user, box, go: () => user.click(box.getByRole("button", { name: "Work Out the Return" })) };
  };

  it("is asked for when there are several, and is never every company", async () => {
    companies.push(FIRST, SECOND);
    const { user, box, go } = await form();
    await user.click(box.getByRole("combobox", { name: /^Entity/ }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Select entity…", "EX · Example Logistics", "SC · Second Company"]);
    await user.keyboard("{Escape}");
    await go();
    expect(box.getByText("Choose the company this return is for.")).toBeInTheDocument();
    expect(posts).toEqual([]);
    await user.click(box.getByRole("combobox", { name: /^Entity/ }));
    await user.click(await screen.findByRole("option", { name: "SC · Second Company" }));
    expect(box.queryByText("Choose the company this return is for.")).toBeNull();
    await go();
    await waitFor(() => expect(posts).toMatchObject([{ path: "/tax/declarations", body: { entity_id: "e-2", kind: "TVA", period_code: "2026-11" } }]));
  });

  it("is the only one there is, one that is closed left aside", async () => {
    companies.push(FIRST, { ...SECOND, is_active: false });
    const { box, go } = await form();
    await waitFor(() => expect(box.getByRole("combobox", { name: /^Entity/ })).toHaveTextContent("EX · Example Logistics"));
    await go();
    await waitFor(() => expect(posts).toHaveLength(1));
  });
});

/**
 * The VAT of one month had a return for every company, filed, and one for a
 * single company, so it could be declared and paid twice (1 January 2027).
 */
describe("a tax that another return covers already", () => {
  const SAID = "TVA 2026-11 is already in another return (All Companies), filed on 12/12/2026.";
  const COVERED: (typeof refusals)[number] = ["TAX_IN_ANOTHER_RETURN", SAID, { tax_declaration_id: "t-all", kind: "TVA", period_code: "2026-11" }];
  const THERE = "/accounting/tax?tab=declarations&q=TVA%202026-11&focus=t-all";
  const TWO = [
    { tax_declaration_id: "t-all", kind: "TVA", period_code: "2026-11", status: "FILED", amount_due: "980000", left_to_request: "980000", entity_id: null, company_name: null, also_in: { tax_declaration_id: "t-own", status: "APPROVED", entity_id: "e-1", company_name: "Example Logistics" } },
    { tax_declaration_id: "t-own", kind: "TVA", period_code: "2026-11", status: "APPROVED", amount_due: "980000", left_to_request: "980000", entity_id: "e-1", company_name: "Example Logistics", also_in: { tax_declaration_id: "t-all", status: "FILED", entity_id: null, company_name: null } },
    { tax_declaration_id: "t-other", kind: "WHT", period_code: "2026-11", status: "APPROVED", amount_due: "5000", left_to_request: "5000", entity_id: "e-2", company_name: "Second Company", also_in: null },
  ];
  const rowOf = async (company: string) => within((await within(await screen.findByRole("table")).findByText(company)).closest("tr") as HTMLElement);

  it("is said on both returns in one line, and on no other", async () => {
    const { container } = await open("ceo", HERE, TWO);
    expect((await rowOf("All Companies")).getByText("Also in another return: Example Logistics, Approved")).toBeInTheDocument();
    expect((await rowOf("Example Logistics")).getByText("Also in another return: All Companies, Filed")).toBeInTheDocument();
    expect((await rowOf("Second Company")).queryByText(/Also in another return/)).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is not worked out a second time: the other one is named, and opened", async () => {
    refusals.push(COVERED);
    const { user } = await open(["create"]);
    await user.click(await screen.findByRole("button", { name: "New Return" }));
    const box = await dialog();
    await user.type(box.getByLabelText(/^Period/), "2026-11");
    await user.click(box.getByRole("button", { name: "Work Out the Return" }));
    expect(await box.findByText(SAID)).toBeInTheDocument();
    expect(box.getByText("A Tax Is Declared and Paid Once")).toBeInTheDocument();
    expect(box.getByLabelText(/^Period/)).toHaveValue("2026-11");
    await user.click(box.getByRole("button", { name: "Open That Return" }));
    expect(where()).toBe(THERE);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(asked.at(-1)).toMatch(/q=TVA(\+|%20)2026-11/));
  });

  it("is refused in the language of the reader, every company included", async () => {
    await i18n.changeLanguage("fr");
    try {
      expect(serverWords(SAID)).toBe("TVA 2026-11 figure déjà dans une autre déclaration (Toutes les sociétés), déposée le 12/12/2026.");
      expect(serverWords("IS 2026 is already in another return (Kamga S.A.), approved on 02/01/2027, and its payment is asked for.")).toBe(
        "IS 2026 figure déjà dans une autre déclaration (Kamga S.A.), approuvée le 02/01/2027, et son paiement est demandé.",
      );
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("is not filed a second time, and what was typed stays", async () => {
    refusals.push(COVERED);
    const { user } = await open("ceo", HERE, TWO);
    await user.click((await rowOf("Example Logistics")).getByRole("button", { name: "Mark as Filed" }));
    const box = await dialog();
    await user.type(box.getByLabelText("Filing Reference"), "DGI-88");
    await user.click(box.getByRole("button", { name: "Mark as Filed" }));
    expect(await box.findByText(SAID)).toBeInTheDocument();
    expect(box.getByLabelText("Filing Reference")).toHaveValue("DGI-88");
    await user.click(box.getByRole("button", { name: "Open That Return" }));
    expect(where()).toBe(THERE);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("is not asked for a second time", async () => {
    refusals.push(COVERED);
    const { user } = await open("ceo", HERE, TWO);
    await user.click((await rowOf("Example Logistics")).getByRole("button", { name: "Tax return actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Request Payment" }));
    const box = await dialog();
    await user.click(box.getByRole("button", { name: "Request Payment" }));
    expect(await box.findByText(SAID)).toBeInTheDocument();
    await user.click(box.getByRole("button", { name: "Open That Return" }));
    expect(where()).toBe(THERE);
  });
});
