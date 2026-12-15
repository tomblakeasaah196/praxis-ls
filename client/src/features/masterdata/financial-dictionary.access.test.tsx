/**
 * Financial Dictionary · a write control is drawn only for a role that holds
 * the grant its route checks.
 *
 * THE GAP. The Operations Officer role was set to View on the dictionary
 * (MOD-05) and still saw Edit and Deactivate on every line: the buttons never
 * asked, the server refused the save, and the person had already filled the
 * form in. The screen asked for `create` on "New item" and nothing else.
 *
 * What this pins, against the real screen with only the socket faked:
 *   - View only: no New item, Import, Edit or Deactivate, and no empty row
 *     where they were; the figures and the Settings button stay;
 *   - `edit`: Edit and Deactivate come back, New item and Import do not
 *     (those are `create`);
 *   - the Settings dialog follows the same split: "+ Add new" is `create`,
 *     Deactivate on a value is `edit`;
 *   - `create` + `edit` (and the CEO, and an API with no `actions`): all of it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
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

import { FinancialDictionaryPage } from "./financial-dictionary";

afterEach(cleanup);

const ITEM = {
  dictionary_item_id: "di1",
  code: "#A003",
  label_fr: "Caution Ambassade",
  label_en: "Embassy Caution",
  direction: "ASSET",
  category: "asset",
  subcategory: "BANK_FINANCE",
  applicability_mode: "SERVICE_SCOPED",
  is_active: true,
  currency: "XAF",
  posting_rules: [],
  service_tiers: [],
};

const DOSSIER = {
  item: ITEM,
  posting_rules: [],
  service_tiers: [],
  usage: {
    costing_lines: 0,
    cash_request_lines: 0,
    purchase_order_items: 0,
    invoice_lines: 0,
    supplier_invoice_lines: 0,
    cost_entries: 0,
    expense_rates: 0,
  },
  compliance: {
    requires_justification: false,
    receipt_requirement: "NOT_REQUIRED",
    proof_source: null,
    is_disbursement: false,
    disbursement_vat_transparent: false,
    needs_attention: false,
  },
  capabilities: { edit_rates: false },
};

const REF = {
  ref_id: "r1",
  kind: "SUBCATEGORY",
  code: "BANK_FINANCE",
  name_fr: "Banque",
  name_en: "Bank & Finance",
  is_system: false,
  is_active: true,
};

function renderAs(actions: string[] | undefined) {
  const ui = <FinancialDictionaryPage />;
  return renderScreen(
    actions ? (
      <ShellContext.Provider
        value={{
          access: {
            modules: ["MOD-05"],
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions: { "MOD-05": actions },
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
    ) : (
      ui
    ),
    {
      path: "/master/financial-dictionary",
      routes: {
        "/financial-dictionary": [ITEM],
        "/financial-dictionary/di1/360": DOSSIER,
        "/financial-dictionary/refs": [REF],
      },
    },
  );
}

const name = (re: RegExp) => screen.queryByRole("button", { name: re });
const moreMenu = () => name(/^more actions/i);

/**
 * Import sits behind the header's `⋮` (a phone had no room for four buttons in
 * one row). Opens the menu, reads whether Import is on it, and closes it again:
 * an open Radix menu hides the rest of the page from the accessibility tree, so
 * any "this button is absent" check made while it is open would pass for the
 * wrong reason.
 */
async function importIsOffered() {
  const trigger = moreMenu();
  if (!trigger) return false;
  const user = userEvent.setup();
  await user.click(trigger);
  const offered = screen.queryByRole("menuitem", { name: /^import$/i }) !== null;
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  return offered;
}

async function untilLoaded() {
  // The dossier header is the last thing to arrive.
  await screen.findByRole("heading", { level: 2, name: /embassy caution/i });
}

describe("Financial Dictionary · write controls follow the grant", () => {
  it("a View-only role is offered no write control on the line or the header", async () => {
    renderAs([]);
    await untilLoaded();

    expect(name(/^edit$/i)).toBeNull();
    expect(name(/^deactivate$/i)).toBeNull();
    expect(name(/^activate$/i)).toBeNull();
    expect(name(/^new item$/i)).toBeNull();
    expect(await importIsOffered()).toBe(false);
    // Import was the only thing behind the `⋮`, so there is no `⋮` to open.
    expect(moreMenu()).toBeNull();
    // Reading is untouched: the line, its status and the settings gear stay.
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(name(/settings/i)).not.toBeNull();
  });

  it("an `edit` holder gets Edit and Deactivate, but not New item or Import", async () => {
    renderAs(["edit"]);
    await untilLoaded();

    expect(name(/^edit$/i)).not.toBeNull();
    expect(name(/^deactivate$/i)).not.toBeNull();
    expect(name(/^new item$/i)).toBeNull();
    expect(await importIsOffered()).toBe(false);
  });

  it("a `create` holder gets New item and Import, but not Edit or Deactivate", async () => {
    renderAs(["create"]);
    await untilLoaded();

    expect(name(/^new item$/i)).not.toBeNull();
    expect(await importIsOffered()).toBe(true);
    expect(name(/^edit$/i)).toBeNull();
    expect(name(/^deactivate$/i)).toBeNull();
  });

  it("create + edit sees every control, as before", async () => {
    renderAs(["create", "edit"]);
    await untilLoaded();

    for (const re of [/^edit$/i, /^deactivate$/i, /^new item$/i])
      expect(name(re)).not.toBeNull();
    expect(await importIsOffered()).toBe(true);
  });

  it("an API that sends no `actions` still offers everything (absent means unknown)", async () => {
    renderAs(undefined);
    await untilLoaded();

    for (const re of [/^edit$/i, /^deactivate$/i, /^new item$/i])
      expect(name(re)).not.toBeNull();
    expect(await importIsOffered()).toBe(true);
  });
});

describe("Financial Dictionary · the Settings dialog follows the grant", () => {
  const openSettings = async () => {
    const user = userEvent.setup();
    await untilLoaded();
    await user.click(screen.getByRole("button", { name: /settings/i }));
    await screen.findByText("BANK_FINANCE", {
      selector: "td",
    });
    return user;
  };

  it("a View-only role reads the values and cannot add or retire one", async () => {
    renderAs([]);
    await openSettings();

    expect(screen.queryByRole("button", { name: /\+ add new/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^deactivate$/i })).toBeNull();
  });

  it("`edit` retires a value, `create` adds one, and each only its own", async () => {
    renderAs(["edit"]);
    await openSettings();
    // The open dialog hides the page behind it, so this is the value's own
    // Deactivate, not the line's.
    expect(
      screen.getByRole("button", { name: /^deactivate$/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\+ add new/i })).toBeNull();

    cleanup();
    renderAs(["create"]);
    await openSettings();
    expect(
      screen.getByRole("button", { name: /\+ add new/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^deactivate$/i })).toBeNull();
  });
});
