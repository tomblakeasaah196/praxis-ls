/**
 * Treasury: a write control is drawn only for a role that holds its grant.
 *
 * THE GAP. Every Treasury route is guarded by MOD-09 and graded by action
 * (`treasury_account.routes.js`, `treasury_category.routes.js`,
 * `reconciliation.routes.js`): `create` for a new account, category, statement
 * import, matcher run, reconciliation and cash count; `edit` for everything
 * that changes a record (flags, signatories, documents, matches, attesting and
 * cancelling a count); `approve` for reversing a journal line, signing off a
 * reconciliation and approving a count. A role that holds MOD-09 read-only was
 * shown all of it and refused on the click.
 *
 * These tests fix the two directions: a view-only role sees none of the write
 * controls (and no orphan Actions column or empty wrapper), and a role that
 * holds the grant sees exactly what it saw before.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { TreasuryDossier } from "./dossier";
import { TreasuryMasterPage } from "./index";
import { ReconciliationTab } from "./reconciliation-tab";
import { CashCountSheet } from "./cash-count-sheet";
import { ReconReadOnly } from "./recon-access";

/** The shell as `/permissions/mine` describes a role: MOD-09 and its actions. */
function as(actions: string[], ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          // Reconciliation moved to its own module (MOD-83, §7.3); a role is
          // given the same actions on both, as the grant copy of PR 1 does.
          modules: ["MOD-09", "MOD-83"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-09": actions, "MOD-83": actions },
        },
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

const VIEWER = ["view"];
const EDITOR = ["view", "create", "edit", "approve"];

const btn = (name: RegExp | string) => screen.queryByRole("button", { name });

/* ── fixtures ─────────────────────────────────────────────────────────────── */

const zero = { debit: 0, credit: 0, net: 0 };
const DOSSIER = {
  account: {
    treasury_account_id: "t1",
    entity_id: "e1",
    category_id: "cat-bank",
    kind: "BANK",
    label: "Afriland First Bank 521-1",
    coa_code: "5211",
    currency: "XAF",
    is_active: true,
    is_primary: false,
    is_verified: false,
    verified_by: null,
    verified_at: null,
    bank_name: "Afriland First Bank",
    branch: null,
    account_number: "1000521000123",
    iban: null,
    swift_bic: null,
    routing_code: null,
    holder_name: "JBS Praxis",
    opening_balance: "0",
    opening_date: "2026-01-01",
    statement_day: null,
    custodian_user_id: null,
    location: null,
    float_limit: null,
    category_code: "BANK",
    category_label: "Bank",
    category_requires_custodian: false,
  },
  category: {
    treasury_category_id: "cat-bank",
    code: "BANK",
    label: "Bank",
    legacy_kind: "BANK",
    coa_parent_code: "521",
    requires_custodian: false,
    is_bank_identity: true,
    is_momo_identity: false,
    is_system: true,
    is_active: true,
  },
  coa_leaf: null,
  custodian: null,
  verifier: null,
  kpis: {
    opening_balance: 0,
    posted_net: 0,
    balance: 0,
    currency: "XAF",
    debit_total: 0,
    credit_total: 0,
    mtd: zero,
    ytd: zero,
    unreconciled_count: null,
  },
  last_debit: null,
  last_credit: null,
  monthly_series: [],
  recent_lines: [
    {
      line_id: "l1",
      entry_id: "en1",
      entry_date: "2026-05-02",
      journal_code: "BQ",
      entry_no: "0042",
      description: "Customer receipt",
      debit: "1000",
      credit: "0",
      currency: "XAF",
      status: "validated",
      reversed_by_entry_no: null,
      reverses_entry_no: null,
    },
  ],
  documents: [
    {
      document_id: "d1",
      treasury_account_id: "t1",
      document_type: "BANK_RIB",
      title: "RIB Afriland",
      document_number: "RIB-1",
      vault_id: "v1",
      is_verified: false,
      issue_date: null,
      expiry_date: null,
      upload_status: "COMPLETED",
    },
  ],
  signatories: [
    {
      signatory_id: "s1",
      treasury_account_id: "t1",
      full_name: "Awa Tchoua",
      email: null,
      phone: null,
      role_title: "Finance Director",
      signatory_type: "PRIMARY",
      rule_type: "SINGLE_SIGNATURE",
      limit_amount: null,
      currency: "XAF",
      effective_from: "2026-01-01",
      effective_to: null,
      is_active: true,
    },
  ],
  timeline: [],
  readiness: { items: [], done: 4, total: 10, percent: 40 },
};

const DOSSIER_ROUTES = {
  "/treasury-accounts/t1/360": DOSSIER,
  "/treasury-categories": [],
  "/entities": [],
};

const dossier = (actions: string[], tab = "Overview") =>
  renderScreen(as(actions, <TreasuryDossier id="t1" />), {
    routes: DOSSIER_ROUTES,
    path: `/?tab=${encodeURIComponent(tab)}`,
  });

/* ── Treasury list ────────────────────────────────────────────────────────── */

describe("Treasury list · write buttons follow MOD-09", () => {
  const list = (actions: string[]) =>
    renderScreen(as(actions, <TreasuryMasterPage />), {
      routes: {
        "/treasury-accounts": [],
        "/treasury-categories": [
          {
            treasury_category_id: "cat-bank",
            code: "BANK",
            label: "Bank",
            is_active: true,
          },
        ],
      },
    });

  it("a view-only role sees neither New account nor New category", async () => {
    list(VIEWER);
    await screen.findByText(/^All \(/);
    expect(btn(/new account/i)).toBeNull();
    expect(btn(/new category/i)).toBeNull();
  });

  it("a role that may create keeps both", async () => {
    list(EDITOR);
    expect(await screen.findByRole("button", { name: /new account/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new category/i })).toBeInTheDocument();
  });
});

/* ── The 360 ──────────────────────────────────────────────────────────────── */

describe("Treasury 360 · header and tabs follow MOD-09", () => {
  it("a view-only role has no Edit, Verify or Account Actions", async () => {
    dossier(VIEWER);
    await screen.findByRole("heading", { name: /Afriland First Bank 521-1/ });
    for (const name of [/^edit$/i, /set as primary/i, /^verify$/i, /unverified/i, /deactivate/i, /^activate$/i, /account actions/i])
      expect(btn(name)).toBeNull();
  });

  it("a role that holds `edit` keeps Edit and Verify in view and the rest behind Account Actions (D1)", async () => {
    const user = userEvent.setup();
    dossier(EDITOR);
    expect(await screen.findByRole("button", { name: /^edit$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^verify$/i })).toBeInTheDocument();
    // Set as Primary and Deactivate are no longer header buttons.
    expect(btn(/set as primary/i)).toBeNull();
    expect(btn(/^deactivate$/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: /account actions/i }));
    const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
    expect(items).toEqual(["Set as Primary", "Deactivate"]);
  });

  it("Reverse is `approve`: edit alone does not see it, approve does", async () => {
    const first = dossier(["view", "edit"], "Statement");
    await screen.findByText("Customer receipt");
    expect(btn(/^reverse$/i)).toBeNull();
    first.unmount();

    dossier(["view", "approve"], "Statement");
    expect(await screen.findByRole("button", { name: /^reverse$/i })).toBeInTheDocument();
  });

  it("Signatories: a view-only role reads the rows with no Add, letter, Remove or Actions column", async () => {
    dossier(VIEWER, "Signatories");
    expect(await screen.findByText("Awa Tchoua")).toBeInTheDocument();
    expect(btn(/add signatory/i)).toBeNull();
    expect(btn(/authorisation letter/i)).toBeNull();
    expect(btn(/^remove$/i)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /actions/i })).toBeNull();
  });

  it("Signatories: a role that holds `edit` keeps them", async () => {
    dossier(EDITOR, "Signatories");
    expect(await screen.findByRole("button", { name: /add signatory/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /authorisation letter/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^remove$/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /actions/i })).toBeInTheDocument();
  });

  it("Documents: a letter of ours opens on its own page, and one that waits or was refused says so (SIG-08)", async () => {
    const letter = (status: string, letter_id: string) => ({ letter_id, status, doc_number: null, written_on: "2026-12-29" });
    const filed = { ...DOSSIER.documents[0], document_id: "d2", title: "Signatory authorisation letter", vault_id: null, letter_id: "l-1" };
    renderScreen(as(EDITOR, <TreasuryDossier id="t1" />), {
      routes: { ...DOSSIER_ROUTES, "/treasury-accounts/t1/360": { ...DOSSIER, documents: [filed], letters: [letter("SUBMITTED_FOR_APPROVAL", "l-2"), letter("REJECTED", "l-3")] } },
      path: "/?tab=Documents",
    });
    expect(await screen.findByRole("button", { name: /^view$/i })).toBeInTheDocument();
    expect(btn(/attach file/i)).toBeNull();
    expect(screen.getByText("Bank Letter Waiting for Approval")).toBeInTheDocument();
    expect(screen.getByText("Bank Letter Not Approved")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open Letter" }).map((a) => a.getAttribute("href"))).toEqual(["/documents/BANK_AUTHORISATION/l-2", "/documents/BANK_AUTHORISATION/l-3"]);
  });

  it("Documents: a view-only role can open the file but not attach, replace, verify or remove", async () => {
    dossier(VIEWER, "Documents");
    expect(await screen.findByText("RIB Afriland")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^view$/i })).toBeInTheDocument();
    expect(btn(/attach document/i)).toBeNull();
    expect(btn(/attach file/i)).toBeNull();
    expect(btn(/replace/i)).toBeNull();
    expect(btn(/^verify$/i)).toBeNull();
    expect(btn(/^remove$/i)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /actions/i })).toBeNull();
  });

  it("Documents: a role that holds `edit` keeps Attach, Replace, Verify and Remove", async () => {
    dossier(EDITOR, "Documents");
    expect(await screen.findByRole("button", { name: /attach document/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /replace/i })).toBeInTheDocument();
    // The account header carries a Verify too, so the document row makes two.
    expect(screen.getAllByRole("button", { name: /^verify$/i })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^remove$/i })).toBeInTheDocument();
  });
});

/* ── Reconciliation, bank mode ────────────────────────────────────────────── */

const STATEMENT = {
  statement_id: "st1",
  treasury_account_id: "t1",
  period_start: "2026-04-01",
  period_end: "2026-04-30",
  file_name: "releve.csv",
  source_kind: "CSV",
  line_count: 1,
  unmatched_count: 1,
  foots: true,
  status: "OPEN",
  ocr_used: false,
  imported_at: "2026-05-01T00:00:00Z",
};

const LINE = {
  statement_line_id: "sl1",
  booking_date: "2026-04-03",
  description: "VIR RECU DUPONT SARL",
  counterparty: null,
  external_ref: null,
  amount: "250000",
  fee_amount: "0",
  currency: "XAF",
  match_status: "SUGGESTED",
  duplicate_of: null,
  proposed_entry_id: null,
  ignored_reason: null,
};

const MATCH = {
  match_id: "m1",
  status: "SUGGESTED",
  tier: 2,
  confidence: 0.8,
  entry_date: "2026-04-03",
  journal_code: "BQ",
  entry_no: "7",
  description: "Receipt",
  debit: "250000",
  credit: "0",
  reasons: ["same amount"],
};

const recon = (actions: string[], matches: unknown[] = [MATCH]) =>
  renderScreen(
    as(
      actions,
      <ReconciliationTab
        accountId="t1"
        entityId="e1"
        currency="XAF"
        categoryCode="BANK"
        requiresCustodian={false}
      />,
    ),
    {
      routes: {
        "/reconciliation/statements/st1": { statement: STATEMENT, lines: [LINE] },
        "/reconciliation/statements": [STATEMENT],
        "/reconciliation/lines/sl1/matches": matches,
        "/reconciliation": [],
      },
    },
  );

describe("Treasury reconciliation · bank statement mode follows MOD-83", () => {
  it("a view-only role has no import, matcher, build or approve controls", async () => {
    recon(VIEWER);
    await screen.findByText("VIR RECU DUPONT SARL");
    expect(screen.queryByText(/import a statement/i)).toBeNull();
    expect(btn(/import this statement/i)).toBeNull();
    expect(btn(/find matches/i)).toBeNull();
    expect(btn(/build reconciliation/i)).toBeNull();
    expect(btn(/^approve$/i)).toBeNull();
    // Reading stays: the statement list, the lines and the sign-off heading.
    expect(screen.getByText(/^Statements$/)).toBeInTheDocument();
    expect(screen.getByText(/match against the ledger/i)).toBeInTheDocument();
  });

  it("a view-only role can open a line and read its candidates, but not confirm or reject", async () => {
    const user = userEvent.setup();
    recon(VIEWER);
    await user.click(await screen.findByRole("button", { name: /^review$/i }));
    expect(await screen.findByText(/same amount/)).toBeInTheDocument();
    expect(btn(/^confirm$/i)).toBeNull();
    expect(btn(/not this one/i)).toBeNull();
  });

  it("a view-only role sees no Propose or Set aside on a line nothing explains", async () => {
    const user = userEvent.setup();
    recon(VIEWER, []);
    await user.click(await screen.findByRole("button", { name: /^review$/i }));
    expect(await screen.findByText(/nothing in the ledger explains this line/i)).toBeInTheDocument();
    expect(btn(/propose draft entry/i)).toBeNull();
    expect(btn(/set aside/i)).toBeNull();
  });

  it("a role that holds the grants keeps import, matcher, confirm, reject and build", async () => {
    const user = userEvent.setup();
    recon(EDITOR);
    expect(await screen.findByText(/import a statement/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /find matches/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /build reconciliation/i })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /^review$/i }));
    expect(await screen.findByRole("button", { name: /^confirm$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /not this one/i })).toBeInTheDocument();
  });

  it("with `edit` but not `create`, Find matches and Build stay away and Confirm stays", async () => {
    const user = userEvent.setup();
    recon(["view", "edit"]);
    await user.click(await screen.findByRole("button", { name: /^review$/i }));
    expect(await screen.findByRole("button", { name: /^confirm$/i })).toBeInTheDocument();
    expect(btn(/find matches/i)).toBeNull();
    expect(btn(/build reconciliation/i)).toBeNull();
    expect(screen.queryByText(/import a statement/i)).toBeNull();
  });

  it("with no statements and no create, the empty state does not point at an upload that is not there", async () => {
    renderScreen(
      as(
        VIEWER,
        <ReconciliationTab
          accountId="t1"
          entityId="e1"
          currency="XAF"
          categoryCode="BANK"
          requiresCustodian={false}
        />,
      ),
      { routes: { "/reconciliation/statements": [], "/reconciliation": [] } },
    );
    expect(await screen.findByText(/no statements imported yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/upload your first export above/i)).toBeNull();
  });
});

/* ── Reconciliation, cash count mode ──────────────────────────────────────── */

const COUNT = {
  cash_count_id: "c1",
  counted_on: "2026-05-02",
  currency: "XAF",
  denominations: [{ note: 10000, qty: 14 }],
  counted_total: "150000.00",
  ledger_balance: "155000.00",
  difference: "-5000.00",
  over_float_limit: false,
  variance_reason: null,
  status: "DRAFT",
  attested_at: null,
};

const counts = (actions: string[], rows: unknown[]) =>
  renderScreen(
    as(actions, <CashCountSheet accountId="t1" currency="XAF" floatLimit={null} />),
    { routes: { "/reconciliation/cash-counts": rows } },
  );

describe("Treasury cash count sheet follows MOD-83", () => {
  it("a view-only role has no count form and no Attest or Cancel on a draft", async () => {
    counts(VIEWER, [COUNT]);
    await screen.findByText(/-5[  ,]?000/);
    expect(screen.queryByText(/count the cash/i)).toBeNull();
    expect(btn(/record this count/i)).toBeNull();
    expect(btn(/^attest$/i)).toBeNull();
    expect(btn(/^cancel$/i)).toBeNull();
    // A draft has nothing a reader may do, so no empty Actions column either.
    expect(screen.queryByRole("columnheader", { name: /actions/i })).toBeNull();
  });

  it("a view-only role keeps Issue sheet on an attested count, and loses Approve and Cancel", async () => {
    counts(VIEWER, [{ ...COUNT, status: "ATTESTED", attested_at: "2026-05-02" }]);
    expect(await screen.findByRole("button", { name: /issue sheet/i })).toBeInTheDocument();
    expect(btn(/^approve$/i)).toBeNull();
    expect(btn(/^cancel$/i)).toBeNull();
  });

  it("`edit` without `approve` sees Cancel but not Approve", async () => {
    counts(["view", "edit"], [{ ...COUNT, status: "ATTESTED", attested_at: "2026-05-02" }]);
    expect(await screen.findByRole("button", { name: /^cancel$/i })).toBeInTheDocument();
    expect(btn(/^approve$/i)).toBeNull();
  });

  it("a role that holds the grants keeps the form, Attest and Cancel", async () => {
    counts(EDITOR, [COUNT]);
    expect(await screen.findByRole("button", { name: /record this count/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^attest$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^cancel$/i })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: /actions/i })).toBeInTheDocument(),
    );
  });
});

describe("The account 360 keeps reconciliation as a history (MOD-83, §7.3)", () => {
  it("offers no import, matcher, build or approve, even to a role that holds every grant", async () => {
    renderScreen(
      as(
        EDITOR,
        <ReconReadOnly.Provider value>
          <ReconciliationTab accountId="t1" entityId="e1" currency="XAF" categoryCode="BANK" requiresCustodian={false} />
        </ReconReadOnly.Provider>,
      ),
      {
        routes: {
          "/reconciliation/statements/st1": { statement: STATEMENT, lines: [LINE] },
          "/reconciliation/statements": [STATEMENT],
          "/reconciliation/lines/sl1/matches": [MATCH],
          "/reconciliation": [],
        },
      },
    );
    await screen.findByText("VIR RECU DUPONT SARL");
    expect(screen.queryByText(/import a statement/i)).toBeNull();
    expect(btn(/find matches/i)).toBeNull();
    expect(btn(/build reconciliation/i)).toBeNull();
    // Reading stays.
    expect(screen.getByText(/^Statements$/)).toBeInTheDocument();
  });

  it("a count history offers no count form, Attest or Cancel", async () => {
    renderScreen(
      as(
        EDITOR,
        <ReconReadOnly.Provider value>
          <CashCountSheet accountId="t1" currency="XAF" floatLimit={null} />
        </ReconReadOnly.Provider>,
      ),
      { routes: { "/reconciliation/cash-counts": [COUNT] } },
    );
    await screen.findByText(/-5[  ,]?000/);
    expect(btn(/record this count/i)).toBeNull();
    expect(btn(/^attest$/i)).toBeNull();
    expect(btn(/^cancel$/i)).toBeNull();
  });
});
