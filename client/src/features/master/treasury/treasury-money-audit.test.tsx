/**
 * The Treasury rows of the money audit of 15/12/2026
 * (doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md), on the screen:
 *
 *   T-01..T-06, A-05  the list: deep link, chip counts, pills, empty states, search
 *   D1, TD-01, TD-04   Account Actions, confirmations, the primary handover
 *   D2, A-04           "Sent for approval", the Pending Approval card, toasts
 *   TD-02              Verify says what is missing
 *   TD-06..TD-10       words for codes, Title Case, date and time
 *   TF-01, TF-03..05   the account form
 *   D8, TF-06          categories
 *   TF-07              signatories
 *   TF-08              the matcher's strength in words
 */
import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { TreasuryDossier } from "./dossier";
import { actionLabel, missingFields, datesOutOfOrder, matchStrength } from "./treasury-helpers";
import { TreasuryMasterPage } from "./index";
import { SignatoryModal } from "./signatory-modal";
import { NewCategoryModal } from "./new-category-modal";

const EDITOR = ["view", "create", "edit", "approve"];

function as(actions: string[], ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-09", "MOD-55"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-09": actions },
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

/** Spy every write; reads still reach the fixtures. */
function spyWrites(answer: (path: string, body: unknown) => unknown = () => ({})) {
  const sent: { path: string; method: string; body: Record<string, unknown> }[] = [];
  const readThrough = apiClient.tenant;
  const spy = vi.spyOn(apiClient, "tenant").mockImplementation((async (
    p: string,
    init?: { method?: string; body?: Record<string, unknown> },
  ) => {
    if (!init?.method || init.method === "GET") return readThrough(p, init as never);
    sent.push({ path: p, method: init.method, body: init.body || {} });
    return answer(p, init.body);
  }) as typeof apiClient.tenant);
  return { sent, spy };
}

afterEach(() => vi.restoreAllMocks());

const ACCOUNT = {
  treasury_account_id: "t1",
  entity_id: "e1",
  category_id: "cat-bank",
  kind: "BANK",
  label: "Afriland First Bank 521-1",
  coa_code: "521101",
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
  swift_bic: "CCEICMCX",
  routing_code: null,
  holder_name: null,
  opening_balance: "0",
  opening_date: "2026-01-01",
  statement_day: null,
  custodian_user_id: null,
  location: null,
  float_limit: null,
  momo_number: null,
  momo_till: null,
  momo_agent: null,
  momo_network: null,
  momo_fee_account: null,
  category_code: "BANK",
  category_label: "Bank",
  category_requires_custodian: false,
  category_is_bank_identity: true,
  category_is_momo_identity: false,
};
const CATEGORY = {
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
};
const zero = { debit: 0, credit: 0, net: 0 };
const dossierOf = (over: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  account: { ...ACCOUNT, ...account },
  category: CATEGORY,
  coa_leaf: null,
  custodian: null,
  verifier: null,
  kpis: { opening_balance: 0, posted_net: 0, balance: 0, currency: "XAF", debit_total: 0, credit_total: 0, mtd: zero, ytd: zero, unreconciled_count: null },
  last_debit: null,
  last_credit: null,
  monthly_series: [],
  recent_lines: [],
  documents: [],
  signatories: [],
  timeline: [],
  readiness: { items: [], done: 5, total: 5, percent: 100 },
  verify_missing: [],
  pending_changes: [],
  ...over,
});

const openDossier = (d: unknown, extra: Record<string, unknown> = {}, tab = "Overview") =>
  renderScreen(as(EDITOR, <TreasuryDossier id="t1" />), {
    routes: { "/treasury-accounts/t1/360": d, "/treasury-categories": [CATEGORY], "/entities": [], ...extra },
    path: `/?tab=${encodeURIComponent(tab)}`,
  });

/* ── the list ─────────────────────────────────────────────────────────────── */

describe("Treasury list (T-01..T-06, A-05)", () => {
  const list = (rows: unknown[], extra: Record<string, unknown> = {}, path = "/") =>
    renderScreen(as(EDITOR, <TreasuryMasterPage />), {
      routes: {
        "/treasury-accounts": rows,
        "/treasury-accounts/summary": { total: 25, by_category: { "cat-bank": 23 }, uncategorised: 2 },
        "/treasury-categories": [CATEGORY],
        ...extra,
      },
      path,
    });

  it("counts the chips over the whole register and says which is pressed (T-02, T-04)", async () => {
    list([ACCOUNT]);
    const all = await screen.findByRole("button", { name: "All (25)" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Bank (23)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "New Category" })).toBeInTheDocument();
    expect(screen.queryByText(/\+ New/)).toBeNull();
  });

  it("names the row's state in words, and nothing for a missing category (T-03)", async () => {
    list([{ ...ACCOUNT, is_primary: true, category_label: null, kind: "MOMO" }]);
    expect(await screen.findByText("Primary")).toBeInTheDocument();
    expect(screen.getByText("Unverified")).toBeInTheDocument();
    expect(screen.getByText("Mobile Money")).toBeInTheDocument();
    for (const glyph of ["★", "✓", "?", "—", "MOMO"]) expect(screen.queryByText(glyph)).toBeNull();
  });

  it("labels the search box (A-05) and tells an empty register from a search that matched nothing (T-06)", async () => {
    const user = userEvent.setup();
    list([]);
    expect(await screen.findByText("No treasury accounts yet")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Search treasury accounts" }), "zzz");
    expect(await screen.findByText("No accounts match")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear Filters" })).toBeInTheDocument();
  });

  it("opens a deep-linked account that is not on the page by reading it on its own (T-01)", async () => {
    list([], {
      "/treasury-accounts/t9": { ...ACCOUNT, treasury_account_id: "t9", label: "SGBC Old Account" },
      "/treasury-accounts/t9/360": dossierOf({}, { treasury_account_id: "t9", label: "SGBC Old Account" }),
    }, "/?open=t9");
    expect(await screen.findByRole("heading", { name: /SGBC Old Account/ })).toBeInTheDocument();
    expect(screen.queryByText("No account selected")).toBeNull();
  });
});

/* ── the 360 ──────────────────────────────────────────────────────────────── */

describe("Treasury 360 actions (D1, D2, TD-01, TD-02, TD-04, A-04)", () => {
  it("Deactivate on the primary asks who takes over and sends it (TD-01)", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites();
    openDossier(dossierOf({}, { is_primary: true }), {
      "/treasury-accounts": [
        { ...ACCOUNT, is_primary: true },
        { ...ACCOUNT, treasury_account_id: "t2", label: "SGBC Main" },
      ],
    });
    await user.click(await screen.findByRole("button", { name: "Account Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog", { name: /Deactivate the Primary Account/ });
    const select = await within(dialog).findByLabelText(/New Primary Account/);
    await waitFor(() => expect(within(select).getByRole("option", { name: "SGBC Main" })).toBeInTheDocument());
    // Not itself.
    expect(within(select).queryByRole("option", { name: "Afriland First Bank 521-1" })).toBeNull();
    await user.selectOptions(select, "t2");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate Account" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].path).toBe("/treasury-accounts/t1/active");
    expect(sent[0].body).toEqual({ active: false, replacement_account_id: "t2" });
  });

  it("or confirms there will be no primary account", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites();
    openDossier(dossierOf({}, { is_primary: true }), { "/treasury-accounts": [{ ...ACCOUNT, is_primary: true }] });
    await user.click(await screen.findByRole("button", { name: "Account Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog", { name: /Deactivate the Primary Account/ });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Deactivate Account" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Deactivate Account" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ active: false, force_clear_primary: true });
  });

  it("Verify is confirmed first, and in LIVE says it was sent for approval (TD-04, D2)", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites(() => ({ pending: true, pending_changes: [{ change_request_id: "cr1", change_type: "VERIFY", summary: "Verify" }] }));
    openDossier(dossierOf());
    await user.click(await screen.findByRole("button", { name: "Verify" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText("Verify this account?")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Verify Account" }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(["/treasury-accounts/t1/verify"]));
    expect(await screen.findByText("Sent for approval")).toBeInTheDocument();
  });

  it("in TEST names what happened (A-04)", async () => {
    const user = userEvent.setup();
    spyWrites(() => ({ ...ACCOUNT, is_primary: true }));
    openDossier(dossierOf());
    await user.click(await screen.findByRole("button", { name: "Account Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Set as Primary" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Set as Primary" }));
    expect(await screen.findByText("Afriland First Bank 521-1 is now the primary account")).toBeInTheDocument();
  });

  it("Verify says what is still missing instead of failing on the click (TD-02)", async () => {
    openDossier(dossierOf({ verify_missing: ["Account Number", "IBAN or SWIFT / BIC"] }));
    const verify = await screen.findByRole("button", { name: "Verify" });
    expect(verify).toBeDisabled();
    expect(verify).toHaveAccessibleDescription(/Fill in Account Number, IBAN or SWIFT \/ BIC first, using Edit\./);
  });

  it("shows a change waiting on the chain, who decides it, and no Approve for the requester (D2)", async () => {
    openDossier(
      dossierOf({
        pending_changes: [
          {
            change_request_id: "cr1",
            change_type: "TREASURY_IDENTITY",
            status: "PENDING",
            summary: "Treasury Account · Afriland First Bank 521-1 · Account Number: ending 0123 to ending 4567",
            change: "Account Number: ending 0123 to ending 4567",
            requested_by_name: "Awa Treasury",
            requested_at: "2026-12-15T09:00:00Z",
            via_chain: true,
            decider_role: "CEO",
            mine: true,
            chain_decides: false,
          },
        ],
      }),
    );
    expect(await screen.findByText(/ending 0123 to ending 4567/)).toBeInTheDocument();
    expect(screen.getAllByText(/CEO/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull();
  });

  // Seen in LIVE while writing the chapter: with Verify already waiting for the
  // CEO, the header still offered Verify, which only raised the same request again.
  it("does not offer Verify while a Verify waits for the chain (D2)", async () => {
    const waiting = (change_type: string) => ({
      change_request_id: "cr2", change_type, status: "PENDING", summary: "Verify", change: "Verify",
      requested_by_name: "Serge Ndzana", requested_at: "2026-12-15T09:00:00Z", via_chain: true,
      decider_role: "CEO", mine: false, chain_decides: true,
    });
    openDossier(dossierOf({ pending_changes: [waiting("VERIFY")] }, { is_verified: false }));
    expect(await screen.findByText("Changes Waiting for Approval")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
  });
});

describe("Treasury 360 words (TD-06..TD-10)", () => {
  it("uses Title Case KPI labels and no glyph on Back (TD-06)", async () => {
    openDossier(dossierOf());
    for (const n of ["Debits Posted", "Credits Posted", "Net This Month", "Net This Year", "Opening Balance"])
      expect(await screen.findByText(n)).toBeInTheDocument();
    expect(screen.queryByText(/\(posted\)|\(net\)/)).toBeNull();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("calls a validated line Posted and keeps the note behind the ⓘ (TD-07)", async () => {
    openDossier(
      dossierOf({
        recent_lines: [
          { line_id: "l1", entry_id: "en1", entry_date: "2026-05-02", journal_code: "BQ", entry_no: 42, description: "Customer receipt", debit: "1000", credit: "0", currency: "XAF", status: "validated" },
        ],
      }),
      {},
      "Statement",
    );
    expect(await screen.findByText("Posted")).toBeInTheDocument();
    expect(screen.queryByText("validated")).toBeNull();
    expect(screen.queryByText(/^Note:/)).toBeNull();
  });

  it("shows signatory types in words and offers Edit (TD-08)", async () => {
    const user = userEvent.setup();
    openDossier(
      dossierOf({
        signatories: [
          { signatory_id: "s1", treasury_account_id: "t1", full_name: "Awa Tchoua", email: null, phone: null, role_title: "Finance Director", signatory_type: "JOINT", rule_type: "JOINT_REQUIRED", limit_amount: null, currency: "XAF", effective_from: "2026-01-01", effective_to: null, is_active: true, notes: null },
        ],
      }),
      {},
      "Signatories",
    );
    expect(await screen.findByText("Joint")).toBeInTheDocument();
    expect(screen.queryByText("JOINT")).toBeNull();
    expect(screen.getByText("Authorised Signatories")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Awa Tchoua" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Authorised Signatory/ });
    expect(within(dialog).getByDisplayValue("Awa Tchoua")).toBeInTheDocument();
  });

  it("a failed Remove says so instead of going silent (TD-08)", async () => {
    const user = userEvent.setup();
    openDossier(
      dossierOf({
        signatories: [
          { signatory_id: "s1", treasury_account_id: "t1", full_name: "Awa Tchoua", signatory_type: "PRIMARY", rule_type: "SINGLE_SIGNATURE", limit_amount: null, currency: "XAF", effective_from: "2026-01-01", effective_to: null, is_active: true },
        ],
      }),
      { "/treasury-accounts/t1/signatories/s1": apiError(409, "The bank mandate still names this person.") },
      "Signatories",
    );
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    await user.click(within(dialog).getByRole("button", { name: "Remove Signatory" }));
    expect(await screen.findByText(/bank mandate still names this person/)).toBeInTheDocument();
  });

  it("names a document's type and says where a removed file went (TD-09)", async () => {
    const user = userEvent.setup();
    spyWrites(() => ({ deleted: true, trashed: true, vault_id: "v1" }));
    openDossier(
      dossierOf({
        documents: [
          { document_id: "d1", treasury_account_id: "t1", document_type: "BANK_RIB", title: "RIB Afriland", document_number: null, vault_id: "v1", is_verified: true, issue_date: null, expiry_date: null, upload_status: "COMPLETED" },
        ],
      }),
      {},
      "Documents",
    );
    expect(await screen.findByText("Bank RIB / Attestation")).toBeInTheDocument();
    expect(screen.queryByText("BANK_RIB")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText(/Library Trash/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Remove Document" }));
    expect(await screen.findByText("RIB Afriland removed. Its file is in the Library Trash.")).toBeInTheDocument();
  });

  it("writes the timeline's action in words with the date and time (TD-10)", async () => {
    openDossier(
      dossierOf({
        timeline: [{ audit_id: "a1", action: "treasury_account.verified", actor_user_id: "u1", actor_name: "Awa", before_snapshot: null, after_snapshot: null, occurred_at: "2026-12-15T09:30:00Z" }],
      }),
      {},
      "Timeline",
    );
    expect(await screen.findByText("Verified")).toBeInTheDocument();
    expect(screen.queryByText("treasury_account.verified")).toBeNull();
    expect(screen.getByText(/15 Dec 2026.*\d{2}:\d{2}/)).toBeInTheDocument();
    expect(actionLabel("treasury_account.something_new")).toBe("Something new");
  });
});

/* ── the account form ─────────────────────────────────────────────────────── */

describe("Treasury account form (TF-01, TF-03..TF-05, D8)", () => {
  it("says what is missing, MoMo Network included (TF-04, TF-05)", () => {
    const base = { isEdit: false, entityId: "e1", categoryId: "c1", label: "MTN Float", needCust: false, custodian: "", showMomo: true, momoNetwork: "", reasonRequired: false, reason: "" };
    expect(missingFields(base)).toEqual(["MoMo Network"]);
    expect(missingFields({ ...base, momoNetwork: "MTN" })).toEqual([]);
    expect(missingFields({ ...base, isEdit: true, momoNetwork: "MTN", reasonRequired: true })).toEqual(["Reason for the Change"]);
  });

  it("a new account starts in the base currency, with Title Case buttons and the reason it cannot be created (TF-03, TF-05)", async () => {
    const user = userEvent.setup();
    renderScreen(as(EDITOR, <TreasuryMasterPage />), {
      routes: {
        "/treasury-accounts": [],
        "/treasury-accounts/summary": { total: 0, by_category: {}, uncategorised: 0 },
        "/treasury-categories": [CATEGORY],
        "/entities": [{ entity_id: "e1", code: "JBS", legal_name: "JBS Praxis" }],
        "/currencies": [{ code: "XAF", is_active: true }, { code: "EUR", is_base: true, is_active: true }],
      },
    });
    await user.click((await screen.findAllByRole("button", { name: "New Account" }))[0]);
    const dialog = await screen.findByRole("dialog", { name: /New Treasury Account/ });
    await waitFor(() => expect((within(dialog).getByLabelText(/^Currency/) as HTMLSelectElement).value).toBe("EUR"));
    expect(within(dialog).getByRole("button", { name: "Create Account" })).toBeDisabled();
    expect(within(dialog).getByText("Fill in Corporate Entity, Category, Label first.")).toBeInTheDocument();
    expect(dialog.textContent || "").not.toMatch(/[–—★]/);
  });

  it("asks for a reason when the opening balance of an account with entries changes (TF-01)", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites(() => ACCOUNT);
    openDossier(
      dossierOf({
        recent_lines: [{ line_id: "l1", entry_id: "en1", entry_date: "2026-05-02", journal_code: "BQ", entry_no: 1, description: "x", debit: "1", credit: "0", currency: "XAF", status: "validated" }],
      }),
    );
    await user.click(await screen.findByRole("button", { name: /^edit$/i }));
    const bal = await screen.findByLabelText(/^opening balance$/i);
    await user.clear(bal);
    await user.type(bal, "15000000");
    const save = screen.getByRole("button", { name: "Save Changes" });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(/^Reason for the Change/), "Bank opening letter");
    await user.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.opening_balance_reason).toBe("Bank opening letter");
  });

  it("lets an account with no category pick one of its own kind, once (D8)", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites(() => ACCOUNT);
    const momo = { ...CATEGORY, treasury_category_id: "cat-mtn", code: "MTN_MOMO", label: "MTN MoMo", legacy_kind: "MOMO", is_bank_identity: false, is_momo_identity: true };
    renderScreen(as(EDITOR, <TreasuryDossier id="t1" />), {
      routes: {
        "/treasury-accounts/t1/360": { ...dossierOf({}, { category_id: null, category_label: null }), category: null },
        "/treasury-categories": [CATEGORY, momo],
        "/entities": [],
      },
    });
    await user.click(await screen.findByRole("button", { name: /^edit$/i }));
    const pick = await screen.findByLabelText(/^Category/);
    expect(within(pick).queryByRole("option", { name: "MTN MoMo" })).toBeNull();
    await user.selectOptions(pick, "cat-bank");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.category_id).toBe("cat-bank");
  });

  it("offers New Category in the form only to a role that may create one (check:access)", async () => {
    const user = userEvent.setup();
    const routes = {
      "/treasury-accounts/t1/360": { ...dossierOf({}, { category_id: null, category_label: null }), category: null },
      "/treasury-categories": [CATEGORY],
      "/entities": [],
    };
    const first = renderScreen(as(["view", "edit"], <TreasuryDossier id="t1" />), { routes });
    await user.click(await screen.findByRole("button", { name: /^edit$/i }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByLabelText(/^Category/);
    expect(within(dialog).queryByRole("button", { name: "New Category" })).toBeNull();
    first.unmount();

    renderScreen(as(EDITOR, <TreasuryMasterPage />), {
      routes: {
        "/treasury-accounts": [],
        "/treasury-accounts/summary": { total: 0, by_category: {}, uncategorised: 0 },
        "/treasury-categories": [CATEGORY],
        "/entities": [],
        "/currencies": [{ code: "EUR", is_base: true, is_active: true }],
      },
    });
    await user.click((await screen.findAllByRole("button", { name: "New Account" }))[0]);
    const again = await screen.findByRole("dialog", { name: /New Treasury Account/ });
    expect(within(again).getByRole("button", { name: "New Category" })).toBeInTheDocument();
    // The list keeps its name with New Category beside it (found while writing
    // the chapter: the wrapper took the label's id and the list had none).
    expect(within(again).getByRole("combobox", { name: "Category" })).toBeInTheDocument();
  });
});

/* ── signatories, categories, reconciliation ──────────────────────────────── */

describe("Signatory form (TF-07)", () => {
  it("refuses To before From, and defaults From to the local day", async () => {
    expect(datesOutOfOrder("2026-12-15", "2026-12-01")).toBe(true);
    expect(datesOutOfOrder("2026-12-15", "")).toBe(false);
    const src = readFileSync(resolve(__dirname, "signatory-modal.tsx"), "utf8");
    expect(src).not.toMatch(/toISOString\(\)/);
    expect(src).toMatch(/todayISO\(\)/);

    const user = userEvent.setup();
    renderScreen(
      <SignatoryModal open onClose={() => {}} accountId="t1" currency="XAF" onSaved={() => {}} />,
      { routes: {} },
    );
    await user.type(await screen.findByLabelText(/^Full Name/), "Awa");
    const to = screen.getByLabelText(/^Effective To/);
    await user.type(to, "01/01/2020");
    await user.tab();
    expect(await screen.findByText("Effective To cannot be before Effective From.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Signatory" })).toBeDisabled();
  });
});

describe("Treasury categories (TF-06, D8)", () => {
  it("picks the heading account from the chart and says so on save", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites((_p, body) => ({ ...CATEGORY, ...(body as object), treasury_category_id: "c9" }));
    renderScreen(<NewCategoryModal open onClose={() => {}} onCreated={() => {}} />, {
      routes: { "/treasury-categories/parents": [{ code: "5383", label_en: "Mobile money", label_fr: null }] },
    });
    await user.type(await screen.findByLabelText(/^Code/), "airtel smart cash");
    await user.type(screen.getByLabelText(/^Label/), "Airtel SmartCash");
    const create = screen.getByRole("button", { name: "Create Category" });
    expect(create).toBeDisabled();
    await user.selectOptions(await screen.findByLabelText(/^Heading Account/), "5383");
    await user.click(create);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ code: "AIRTEL_SMART_CASH", coa_parent_code: "5383" });
    expect(await screen.findByText("Airtel SmartCash category created")).toBeInTheDocument();
  });

  it("edits a category the company added, keeping its code", async () => {
    const user = userEvent.setup();
    const { sent } = spyWrites((_p, body) => ({ ...CATEGORY, ...(body as object) }));
    const ours = { ...CATEGORY, treasury_category_id: "c9", code: "AIRTEL", label: "Airtel", legacy_kind: "MOMO" as const, coa_parent_code: "5383", is_system: false };
    renderScreen(<NewCategoryModal open editing={ours} onClose={() => {}} onCreated={() => {}} />, {
      routes: { "/treasury-categories/parents": [{ code: "5383", label_en: "Mobile money", label_fr: null }] },
    });
    expect(await screen.findByLabelText(/^Code/)).toBeDisabled();
    const label = screen.getByLabelText(/^Label/);
    await user.clear(label);
    await user.type(label, "Airtel Money");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: "/treasury-categories/c9", method: "PATCH" });
    expect(sent[0].body.label).toBe("Airtel Money");
  });
});

describe("Reconciliation (TF-08)", () => {
  it("says why a candidate matched instead of 'tier 1 · 92%'", () => {
    expect(matchStrength(1, 0.99)).toBe("Same reference · 99% sure");
    expect(matchStrength(4, 0.9)).toBe("Same amount, near date · 90% sure");
    expect(matchStrength(9, 0.5)).toBe("Possible match · 50% sure");
  });
});
