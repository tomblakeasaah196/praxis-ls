/**
 * The dictionary import's preview and commit (services audit FD-12, FD-07,
 * FD-15, FD-17).
 *
 * The upload engine is replaced by one that hands the staged result straight
 * back: what is pinned here is what the preview SAYS and what Commit SENDS.
 *   - "Commit N Rows" counts only rows that will be imported: a suggested
 *     posting nobody accepted is not counted, not sent, and stays staged.
 *   - A sheet cut at the row limit, and the skipped example row, are said.
 *   - Priced rows from a reader without Expense Rates are warned about.
 *   - "0 created" is not a success toast.
 *   - Postings read "Sale 4111 → 706", not "sale 4111→706".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const posts: { path: string; body?: unknown }[] = [];
let commitAnswer: unknown = null;

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method === "POST") {
        posts.push({ path, body: init.body });
        return Promise.resolve(commitAnswer);
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

let staged: unknown = null;
vi.mock("@/lib/use-upload", () => ({
  useUpload: (opts: { onAllComplete: (r: unknown[]) => void }) => ({
    items: [],
    pick: () => opts.onAllComplete([staged]),
  }),
}));

import { DictImportModal } from "./financial-dictionary-import";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const OWN = {
  row: 3,
  raw: { label_fr: "Frais de dossier", direction: "REVENUE", category: "service", sale_debit: "4111", sale_credit: "706", default_price: 5000 },
  data: {},
};
const SUGGESTED = {
  row: 4,
  raw: { label_fr: "Frais bancaires", direction: "EXPENSE", category: "overhead" },
  data: {},
  ai_posting: {
    source: "local",
    model: null,
    cache_entry_id: null,
    confidence: "medium",
    direction: "EXPENSE",
    acceptable: true,
    rules: [{ applies_context: "purchase", debit_account: "6311", credit_account: "5211", tax_code_id: null, is_disbursement: false }],
    sources: [],
    search_suggestion_html: null,
    fallback_reason: null,
  },
};
const RESULT = {
  valid: [OWN, SUGGESTED],
  rejected: [],
  summary: { total: 3, valid: 2, rejected: 0, ai_suggested: 1, truncated: 12, max_rows: 2000, sample_skipped: 1 },
};

function mount(actions?: Record<string, string[]>) {
  const ui = <DictImportModal open onClose={() => {}} onImported={() => {}} />;
  return renderScreen(
    actions ? (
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
    ) : (
      ui
    ),
    { routes: {} },
  );
}

async function pick(user: ReturnType<typeof userEvent.setup>) {
  const input = screen.getByLabelText("Upload a filled dictionary template") as HTMLInputElement;
  await user.upload(input, new File(["x"], "dict.xlsx"));
}

beforeEach(() => {
  posts.length = 0;
  staged = RESULT;
  commitAnswer = { created: [], rejected: [], summary: { attempted: 1, created: 1, rejected: 0 } };
});

describe("dictionary import, services audit", () => {
  it("counts and sends only the rows that will be imported, and keeps an unaccepted suggestion staged", async () => {
    const user = userEvent.setup();
    mount();
    await pick(user);
    const commit = await screen.findByRole("button", { name: "3 · Commit 1 Rows" });
    expect(screen.getByText("Sale 4111 → 706")).toBeInTheDocument();
    expect(screen.getByText("Purchase 6311 → 5211")).toBeInTheDocument();
    await user.click(commit);
    await waitFor(() => expect(posts.some((p) => p.path === "/financial-dictionary/import/commit")).toBe(true));
    const sent = (posts[0].body as { rows: { row: number }[] }).rows.map((r) => r.row);
    expect(sent).toEqual([3]);
    // The suggested row is still there to accept.
    expect(await screen.findByRole("button", { name: "3 · Commit 0 Rows" })).toBeDisabled();
    expect(screen.getByLabelText("Accept this posting")).toBeInTheDocument();
  });

  it("accepting the suggestion adds it to the count", async () => {
    const user = userEvent.setup();
    mount();
    await pick(user);
    await user.click(await screen.findByLabelText("Accept this posting"));
    expect(screen.getByRole("button", { name: "3 · Commit 2 Rows" })).toBeEnabled();
  });

  it("says what was cut and that the example row was skipped", async () => {
    const user = userEvent.setup();
    mount();
    await pick(user);
    expect(await screen.findByText("Only the first 2,000 rows were read")).toBeInTheDocument();
    expect(screen.getByText("Example row skipped")).toBeInTheDocument();
  });

  it("warns that prices are dropped for a reader without Expense Rates", async () => {
    const user = userEvent.setup();
    mount({ "MOD-05": ["view", "create"] });
    await pick(user);
    expect(await screen.findByText("Prices will not be imported")).toBeInTheDocument();
  });

  it("does not warn a reader who holds Expense Rates create", async () => {
    const user = userEvent.setup();
    mount({ "MOD-05": ["view", "create"], "MOD-10": ["view", "create"] });
    await pick(user);
    await screen.findByRole("button", { name: /Commit/ });
    expect(screen.queryByText("Prices will not be imported")).not.toBeInTheDocument();
  });

  it("nothing created is a warning, not a success", async () => {
    commitAnswer = { created: [], rejected: [{ row: 3, raw: OWN.raw, reasons: ["Code busy"] }], summary: { attempted: 1, created: 0, rejected: 1 } };
    const user = userEvent.setup();
    mount();
    await pick(user);
    await user.click(await screen.findByRole("button", { name: "3 · Commit 1 Rows" }));
    expect(await screen.findByText("Nothing was imported: every row was refused.")).toBeInTheDocument();
    const done = screen.getByText("Import Complete").closest("div")!;
    expect(within(done.parentElement!).getByText(/0 item\(s\) created, 1 rejected/)).toBeInTheDocument();
  });
});
