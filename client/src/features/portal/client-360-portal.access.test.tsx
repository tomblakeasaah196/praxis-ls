/**
 * The Client 360's Portal tab, the account manager card and the files a client
 * sent: a write control is drawn only for a role that holds the grant its
 * route checks.
 *
 * THE GAP. A role that could read the client portal (MOD-29) was still offered
 * "+ Invite", Edit, Send invitation, Ask the client, Accept, Send back, Cancel
 * and the onboarding ticks, and a role that could read payment claims (MOD-52)
 * was offered Confirm and Reject. Each is refused by the server.
 *
 * Grants, off the routes (`portal_auth.routes.js`, `client_master.routes.js`):
 *   invite someone            MOD-29 create
 *   edit / resend / revoke    MOD-29 edit
 *   ask, accept, send back,
 *   cancel a request          MOD-29 edit
 *   tick an onboarding step   MOD-29 edit
 *   confirm a payment proof   MOD-52 create
 *   reject a payment proof    MOD-52 edit
 *   account manager, notify   MOD-03 edit OR MOD-64C edit
 */
import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, screen } from "@testing-library/react";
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

import { ClientPortalTab } from "./client-portal-staff";
import { ClientSentFiles } from "./client-kyc";
import { AccountManagerCard } from "./account-manager";
import { ClientPortalSettings } from "./client-portal-settings";

afterEach(cleanup);

const PERSON = {
  portal_access_id: "g1",
  email: "ama@acme.cm",
  client_id: "c1",
  access_scope: "ALL",
  is_client_admin: false,
  invited_by_email: null,
  created_at: "2026-09-01T09:00:00Z",
  expires_at: null,
  full_name: "Ama Owusu",
  last_login_at: null,
  sign_in: "NOT_INVITED",
  invited_at: null,
  invite_expires_at: null,
};
const request = (id: string, status: string) => ({
  client_request_id: id,
  client_id: "c1",
  client_name: "Acme",
  kind: "DOCUMENT",
  title: `Request ${id}`,
  status,
  answer_doc_id: status === "SUBMITTED" ? "d1" : null,
  answered_at: null,
  review_note: null,
  created_at: "2026-09-01T09:00:00Z",
  source: "STAFF",
});
const PROOF = {
  payment_proof_id: "pp1",
  client_id: "c1",
  client_name: "Acme",
  amount: 1000,
  currency: "XAF",
  method: "BANK",
  provider: null,
  paid_on: "2026-09-02",
  reference: "REF1",
  note: null,
  dossier_ref: null,
  status: "SUBMITTED",
  review_note: null,
  created_at: "2026-09-02T09:00:00Z",
  has_file: false,
  allocations: [],
};
const ROUTES = {
  "/portal/clients/c1/people": {
    members: [PERSON],
    defaults: { access_scope: "ALL", first_is_admin: true },
  },
  "/portal/clients/c1/onboarding": {
    steps: [
      { step_key: "kyc", label_en: "KYC pack", label_fr: "Dossier KYC", done: false },
    ],
  },
  "/portal/client-requests": [request("r1", "SUBMITTED"), request("r2", "OPEN")],
  "/portal/payment-proofs": [PROOF],
  "/clients/c1/account-manager": { client_id: "c1", manager: null },
  "/clients/c1/told": {
    client_id: "c1",
    manager: null,
    also_notify: [],
    ceo: [],
    fallback_to_inbox: true,
  },
};

type Held = Record<string, string[]>;
function mount(ui: React.ReactElement, actions: Held | undefined) {
  return renderScreen(
    actions ? (
      <ShellContext.Provider
        value={{
          access: {
            modules: Object.keys(actions),
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions,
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
    { routes: ROUTES },
  );
}
const tab = (actions: Held | undefined) =>
  mount(<ClientPortalTab clientId="c1" dossiers={[]} />, actions);
const btn = (re: RegExp) => screen.queryByRole("button", { name: re });
const loaded = () => screen.findByText("Request r1");

describe("Client 360 · Portal tab", () => {
  it("a View-only role reads everything and is offered no write control", async () => {
    tab({ "MOD-29": [], "MOD-52": [] });
    await loaded();
    await screen.findByText("Ama Owusu");

    for (const re of [
      /\+ invite/i,
      /^edit$/i,
      /ask the client/i,
      /^accept$/i,
      /send back/i,
      /^cancel$/i,
      /^reject$/i,
      /^confirm$/i,
      /send invitation/i,
    ])
      expect(btn(re), String(re)).toBeNull();
    // The onboarding step is still shown, as a tick that cannot be changed.
    expect(screen.getByRole("checkbox", { name: /kyc pack/i })).toBeDisabled();
  });

  it("MOD-29 `edit` brings back Edit, Accept, Send back, Cancel, Ask and the ticks, not + Invite", async () => {
    tab({ "MOD-29": ["edit"], "MOD-52": [] });
    await loaded();
    await screen.findByText("Ama Owusu");

    for (const re of [
      /^edit$/i,
      /ask the client/i,
      /^accept$/i,
      /send back/i,
      /send invitation/i,
    ])
      expect(btn(re), String(re)).not.toBeNull();
    // Cancel lives on the "Waiting for client" view.
    await userEvent.click(screen.getByText(/waiting for client/i));
    expect(await screen.findByText("Request r2")).toBeInTheDocument();
    expect(btn(/^cancel$/i)).not.toBeNull();
    expect(btn(/\+ invite/i)).toBeNull();
    expect(screen.getByRole("checkbox", { name: /kyc pack/i })).toBeEnabled();
  });

  it("MOD-29 `create` brings back + Invite and nothing that edits", async () => {
    tab({ "MOD-29": ["create"], "MOD-52": [] });
    await loaded();
    expect(btn(/\+ invite/i)).not.toBeNull();
    expect(btn(/^edit$/i)).toBeNull();
    expect(btn(/^accept$/i)).toBeNull();
  });

  it("payment proofs split: `edit` rejects, `create` confirms", async () => {
    tab({ "MOD-29": [], "MOD-52": ["edit"] });
    await screen.findByText(/REF1/);
    expect(btn(/^reject$/i)).not.toBeNull();
    expect(btn(/^confirm$/i)).toBeNull();

    cleanup();
    tab({ "MOD-29": [], "MOD-52": ["create"] });
    await screen.findByText(/REF1/);
    expect(btn(/^confirm$/i)).not.toBeNull();
    expect(btn(/^reject$/i)).toBeNull();
  });

  it("an API that sends no `actions` offers everything (absent means unknown)", async () => {
    tab(undefined);
    await loaded();
    for (const re of [/\+ invite/i, /^accept$/i, /^confirm$/i, /^reject$/i])
      expect(btn(re), String(re)).not.toBeNull();
  });
});

describe("Client 360 · files the client sent", () => {
  it("Accept and Send back need MOD-29 `edit`; Open file does not", async () => {
    mount(<ClientSentFiles clientId="c1" />, { "MOD-29": [] });
    await screen.findByText("Request r1");
    expect(btn(/open file/i)).not.toBeNull();
    expect(btn(/^accept$/i)).toBeNull();
    expect(btn(/send back/i)).toBeNull();

    cleanup();
    mount(<ClientSentFiles clientId="c1" />, { "MOD-29": ["edit"] });
    await screen.findByText("Request r1");
    expect(btn(/^accept$/i)).not.toBeNull();
    expect(btn(/send back/i)).not.toBeNull();
  });
});

describe("Client 360 · files the client sent, on a company without the portal", () => {
  it("draws nothing rather than the feature's refusal", async () => {
    const { container } = renderScreen(<ClientSentFiles clientId="c1" />, {
      routes: {
        "/portal/client-requests": {
          __error: { code: "FEATURE_DISABLED", message: "This is switched off for your company.", status: 403 },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("This is switched off for your company.")).toBeNull();
    expect(container.textContent).toBe("");
  });
});

describe("Client 360 · account manager card", () => {
  const card = (actions: Held | undefined) =>
    mount(<AccountManagerCard clientId="c1" />, actions);

  it("a View-only role sees who looks after the client and no way to change it", async () => {
    card({ "MOD-03": [] });
    await screen.findByText("Nobody yet");
    expect(btn(/^assign$/i)).toBeNull();
    expect(btn(/add a person/i)).toBeNull();
  });

  it("MOD-03 `edit` or MOD-64C `edit` is enough, as the route accepts either", async () => {
    card({ "MOD-03": ["edit"] });
    await screen.findByText("Nobody yet");
    expect(btn(/^assign$/i)).not.toBeNull();
    expect(btn(/add a person/i)).not.toBeNull();

    cleanup();
    card({ "MOD-03": [], "MOD-64C": ["edit"] });
    await screen.findByText("Nobody yet");
    expect(btn(/^assign$/i)).not.toBeNull();
  });
});

describe("Master Data settings · Client portal panel", () => {
  const SETTINGS = {
    invite_defaults: { access_scope: "ALL", first_is_admin: true },
    onboarding_steps: [
      { step_key: "kyc", label_en: "KYC pack", label_fr: "Dossier KYC", sort_order: 1, is_active: true },
      { step_key: "old", label_en: "Old step", label_fr: "Ancienne", sort_order: 2, is_active: false },
    ],
  };
  const panel = (actions: Held | undefined) =>
    renderScreen(
      actions ? (
        <ShellContext.Provider
          value={{
            access: { modules: ["MOD-29"], groups: [], byGroup: {}, isCeo: false, version: "v", actions },
            ready: true,
            resolved: true,
            prefs: EMPTY_SHELL_PREFS,
            setPrefs: () => {},
            grantNotice: null,
            dismissGrantNotice: () => {},
          }}
        >
          <ClientPortalSettings />
        </ShellContext.Provider>
      ) : (
        <ClientPortalSettings />
      ),
      { routes: { "/portal/settings": SETTINGS } },
    );
  const link = (re: RegExp) => screen.queryByText(re);

  it("a View-only role reads the defaults and the steps and can change none of it", async () => {
    panel({ "MOD-29": [] });
    await screen.findByText("KYC pack");
    expect(btn(/^save$/i)).toBeNull();
    expect(btn(/\+ add new/i)).toBeNull();
    for (const re of [/^rename$/i, /^switch off$/i, /^switch on$/i]) expect(link(re), String(re)).toBeNull();
    expect(screen.queryByRole("button", { name: /move .* (up|down)/i })).toBeNull();
  });

  it("MOD-29 `edit` brings every one of them back", async () => {
    panel({ "MOD-29": ["edit"] });
    await screen.findByText("KYC pack");
    expect(btn(/^save$/i)).not.toBeNull();
    expect(btn(/\+ add new/i)).not.toBeNull();
    expect(link(/^rename$/i)).not.toBeNull();
    expect(link(/^switch off$/i)).not.toBeNull();
    expect(link(/^switch on$/i)).not.toBeNull();
  });
});
