/**
 * The AI-suggested OHADA posting in the dictionary wizard — meeting 6, F3/F7.
 *
 * WHAT THESE PIN
 *   - With the label and category filled, the wizard asks once (debounced) and
 *     PRE-FILLS the posting on existing accounts, saying where it came from.
 *   - A low-confidence posting carries "Check this one" and cannot be saved
 *     until a person ticks that they checked it.
 *   - The save carries the suggestion's provenance for the audit trail.
 *   - It runs on its own switch: the assistant (`ai_enabled`) is OFF here.
 *   - With its switch off, nothing is asked and the form is as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf, untilOffered } from "@/test/choose";

import { apiClientMock, fixtures, renderScreen } from "@/test/screen-harness";

const posts: { path: string; body?: unknown }[] = [];
let aiPosting = true;

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method === "POST" || init?.method === "PATCH") {
        posts.push({ path, body: init.body });
        if (path === "/financial-dictionary/posting-suggestion") {
          return Promise.resolve(SUGGESTION);
        }
        return Promise.resolve({ dictionary_item_id: "new", code: "#E099", posting_rules: [], service_tiers: [] });
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  const mod = await authContextMock({ ai_enabled: false });
  return {
    ...mod,
    useAuth: () => {
      const a = mod.useAuth();
      return { ...a, user: { ...a.user, ai_features: { dictionary_posting: aiPosting } } };
    },
  };
});

import { DictForm } from "./financial-dictionary-form";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const SUGGESTION = {
  source: "search",
  model: "gemini-3.1-pro",
  cache_entry_id: "11111111-1111-4111-8111-111111111111",
  answered_at: "2026-10-01T10:00:00Z",
  direction: "EXPENSE",
  is_disbursement: false,
  vat_treatment: "STANDARD",
  rules: [
    {
      applies_context: "purchase",
      debit_account: "6131",
      credit_account: "4011",
      tax_code_id: null,
      is_disbursement: false,
      mapping: { debit: { suggested: "6131", account: "6131", how: "exact" }, credit: { suggested: "4011", account: "4011", how: "exact" } },
    },
    // The Sale rule the engine adds for a billable line (decision D4).
    {
      applies_context: "sale",
      debit_account: "4111",
      credit_account: "7061",
      tax_code_id: null,
      is_disbursement: false,
      mapping: { debit: { suggested: "4111", account: "4111", how: "exact" }, credit: { suggested: "7061", account: "7061", how: "exact" } },
    },
  ],
  needs_mint: false,
  confidence: "low",
  check_needed: true,
  rationale: "Transport charges bought in on our own account.",
  sources: [{ title: "Plan SYSCOHADA révisé", uri: "https://example.org/ohada" }],
  search_suggestion_html: "<div>chip</div>",
  matched_label: null,
  similarity: null,
  fallback_reason: null,
  cost: { native: 0.02, currency: "USD", search: 0.014 },
};

beforeEach(() => {
  posts.length = 0;
  fixtures.current = {};
  aiPosting = true;
  try {
    localStorage.clear();
  } catch {
    /* @silent:storage — a test without storage starts clean anyway */
  }
});

describe("the wizard pre-fills a suggested OHADA posting", () => {
  it("asks once the label and category are filled, pre-fills, and saves with its provenance after a check", async () => {
    const user = userEvent.setup();
    renderScreen(<DictForm row={null} onClose={() => {}} onSaved={() => {}} />, {
      routes: { "/chart-of-accounts": [{ code: "6131", label_fr: "Transport routier tiers", class: 6, is_postable: true }, { code: "4011", label_fr: "Fournisseurs", class: 4, is_postable: true }] },
    });
    await user.type(screen.getByLabelText(/Name \(FR\)/), "Frais de ticket");
    await user.type(screen.getByLabelText(/Name \(EN\)/), "Gate-Pass Fee");

    expect(await screen.findByText("AI-suggested posting", {}, { timeout: 3000 })).toBeInTheDocument();
    const asked = posts.filter((p) => p.path === "/financial-dictionary/posting-suggestion");
    expect(asked).toHaveLength(1);
    expect(asked[0].body).toMatchObject({ label_fr: "Frais de ticket", label_en: "Gate-Pass Fee", category: "service", direction: null, is_billable: true });
    expect(screen.getByText(/Suggested from a web search · gemini-3\.1-pro/)).toBeInTheDocument();
    expect(screen.getByText("Low Confidence")).toBeInTheDocument();
    expect(screen.getByText("Check this one")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plan SYSCOHADA révisé" })).toHaveAttribute("href", "https://example.org/ohada");
    expect(screen.getByTitle("Google Search suggestions")).toBeInTheDocument();

    // Low confidence: not savable until a person confirms it.
    const save = screen.getByRole("button", { name: "Create Item" });
    expect(save).toBeDisabled();
    await user.click(screen.getByLabelText("I checked this posting"));
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);

    await waitFor(() => expect(posts.some((p) => p.path === "/financial-dictionary")).toBe(true));
    const body = posts.find((p) => p.path === "/financial-dictionary")!.body as Record<string, unknown>;
    expect(body.direction).toBe("EXPENSE");
    expect(body.posting_rules).toEqual([
      expect.objectContaining({ applies_context: "purchase", debit_account: "6131", credit_account: "4011" }),
      expect.objectContaining({ applies_context: "sale", debit_account: "4111", credit_account: "7061" }),
    ]);
    expect(body.posting_suggestion).toMatchObject({
      source: "search",
      model: "gemini-3.1-pro",
      confidence: "low",
      direction: "EXPENSE",
      checked: true,
    });
  });

  it("with its own switch off, asks nothing", async () => {
    aiPosting = false;
    const user = userEvent.setup();
    renderScreen(<DictForm row={null} onClose={() => {}} onSaved={() => {}} />, { routes: {} });
    await user.type(screen.getByLabelText(/Name \(FR\)/), "Frais de ticket");
    await new Promise((r) => setTimeout(r, 1200));
    expect(posts.filter((p) => p.path === "/financial-dictionary/posting-suggestion")).toHaveLength(0);
    expect(screen.queryByText("AI-suggested posting")).not.toBeInTheDocument();
  });
});

/** An edit of a stored line: billable, with only a Purchase rule. */
const ROW = {
  dictionary_item_id: "di1",
  code: "#E002",
  label_fr: "Frais bancaires",
  label_en: "Bank Charges",
  category: "overhead",
  direction: "EXPENSE",
  applicability_mode: "NON_OPERATIONAL",
  currency: "XAF",
  pricing_mode: "FLAT",
  is_billable: true,
  is_disbursement: false,
  requires_justification: false,
  receipt_requirement: "NOT_REQUIRED",
  disbursement_vat_transparent: true,
  posting_rules: [
    { applies_context: "purchase", debit_account: "6311", credit_account: "5211", tax_code_id: null, is_disbursement: false },
  ],
  service_tiers: [],
} as never;

function withActions(actions: Record<string, string[]>, ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>
  );
}

describe("services audit: the form's own rules", () => {
  it("FD-01: a billable line with no Sale rule cannot be saved, says why, and asks the AI for one", async () => {
    const user = userEvent.setup();
    renderScreen(<DictForm row={ROW} onClose={() => {}} onSaved={() => {}} />, { routes: {} });
    expect(await screen.findByText(/A billable line needs a Sale rule/)).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save Changes" });
    expect(save).toBeDisabled();
    // The edit asks even with the direction unchanged, and says it is billable.
    await waitFor(
      () => expect(posts.some((p) => p.path === "/financial-dictionary/posting-suggestion")).toBe(true),
      { timeout: 3000 },
    );
    const asked = posts.find((p) => p.path === "/financial-dictionary/posting-suggestion")!;
    expect(asked.body).toMatchObject({ is_billable: true });

    await user.click(screen.getByLabelText("Billable"));
    await waitFor(() => expect(screen.queryByText(/A billable line needs a Sale rule/)).not.toBeInTheDocument());
    expect(save).toBeEnabled();
  });

  it("FD-02: + Rule offers a context the line does not have, and two of one context are refused", async () => {
    aiPosting = false;
    const user = userEvent.setup();
    renderScreen(<DictForm row={{ ...(ROW as object), is_billable: false } as never} onClose={() => {}} onSaved={() => {}} />, { routes: {} });
    await user.click(screen.getByRole("button", { name: "+ Rule" }));
    // The new rule is a Sale rule (the first context the line lacks), named on its ✕.
    expect(screen.getByRole("button", { name: "Remove the Sale Rule" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove the Purchase Rule" })).toBeInTheDocument();
  });

  it("FD-09: a direction change shows the new code letter and is confirmed on Save", async () => {
    aiPosting = false;
    const user = userEvent.setup();
    renderScreen(<DictForm row={{ ...(ROW as object), is_billable: false } as never} onClose={() => {}} onSaved={() => {}} />, { routes: {} });
    await user.click(screen.getByRole("radio", { name: "Revenue" }));
    expect(screen.getByText(/#E002, becomes #R•••/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Give this line a new code?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep the Code" }));
    expect(posts.some((p) => p.path.startsWith("/financial-dictionary/di1"))).toBe(false);
  });

  it("FD-07: Standard Rate is offered on a new line only with Expense Rates create", async () => {
    aiPosting = false;
    const { unmount } = renderScreen(
      withActions({ "MOD-05": ["view", "create", "edit"] }, <DictForm row={null} onClose={() => {}} onSaved={() => {}} />),
      { routes: {} },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Details/ }));
    expect(screen.queryByRole("spinbutton", { name: /Standard Rate/ })).not.toBeInTheDocument();
    unmount();
    renderScreen(
      withActions(
        { "MOD-05": ["view", "create", "edit"], "MOD-10": ["view", "create"] },
        <DictForm row={null} onClose={() => {}} onSaved={() => {}} />,
      ),
      { routes: {} },
    );
    await user.click(screen.getByRole("button", { name: /Details/ }));
    expect(screen.getByRole("spinbutton", { name: /Standard Rate/ })).toBeInTheDocument();
  });

  it("FD-04: a retired heading is listed as retired and not sent back unchanged", async () => {
    aiPosting = false;
    const user = userEvent.setup();
    renderScreen(
      <DictForm row={{ ...(ROW as object), is_billable: false, client_heading_ref_id: "h1" } as never} onClose={() => {}} onSaved={() => {}} />,
      {
        routes: {
          "/financial-dictionary/refs": [
            { ref_id: "h1", kind: "CLIENT_HEADING", code: "OLD", name_fr: "Ancien", name_en: "Old Heading", is_active: false },
            { ref_id: "h2", kind: "CLIENT_HEADING", code: "NEW", name_fr: "Nouveau", name_en: "New Heading", is_active: true },
          ],
        },
      },
    );
    await untilOffered(screen.getByRole("combobox", { name: /^Client Heading/ }), "Old Heading (retired)");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(posts.some((p) => p.path === "/financial-dictionary/di1")).toBe(true));
    const body = posts.find((p) => p.path === "/financial-dictionary/di1")!.body as Record<string, unknown>;
    expect(body.client_heading_ref_id).toBeUndefined();
  });

  it("FD-14: Name (EN) is not marked required", async () => {
    aiPosting = false;
    renderScreen(<DictForm row={null} onClose={() => {}} onSaved={() => {}} />, { routes: {} });
    expect(screen.getByLabelText(/Name \(EN\)/)).not.toBeRequired();
  });
});

describe("air freight end-to-end test (17 Dec 2026)", () => {
  const TAX_ROUTES = {
    "/tax-jurisdictions": [{ jurisdiction_id: "j1", name: "Cameroon" }],
    "/tax-jurisdictions/j1/codes": [
      { tax_code_id: "t-sale", code: "TVA_STD", kind: "VAT", rate_percent: 19.25, applies_to: "sales" },
      { tax_code_id: "t-input", code: "TVA_INPUT_TRANSPORT", kind: "VAT", rate_percent: 19.25, applies_to: "purchases" },
    ],
  };

  it("a purchase rule offers the recoverable input VAT, not the sales codes", async () => {
    aiPosting = false;
    renderScreen(
      <DictForm row={{ ...(ROW as object), is_billable: false } as never} onClose={() => {}} onSaved={() => {}} />,
      { routes: TAX_ROUTES },
    );
    // The line's one rule is a Purchase rule: its Tax Code list is the only one on screen.
    const taxCode = within(screen.getByRole("group", { name: /^Tax Code/ })).getByRole("combobox");
    await untilOffered(taxCode, /TVA_INPUT_TRANSPORT/);
    expect(optionsOf(taxCode).join(" ")).not.toMatch(/TVA_STD/);
  });

  it("a line that is not a disbursement never saves the hidden supplier VAT pass-through", async () => {
    aiPosting = false;
    const user = userEvent.setup();
    renderScreen(
      <DictForm row={{ ...(ROW as object), is_billable: false } as never} onClose={() => {}} onSaved={() => {}} />,
      { routes: TAX_ROUTES },
    );
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(posts.some((p) => p.path.startsWith("/financial-dictionary/di1"))).toBe(true));
    const body = posts.find((p) => p.path.startsWith("/financial-dictionary/di1"))!.body as Record<string, unknown>;
    expect(body.disbursement_vat_transparent).toBe(false);
  });
});
