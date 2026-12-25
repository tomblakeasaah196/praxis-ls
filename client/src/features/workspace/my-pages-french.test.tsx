/**
 * Notifications, My Appearance and My Security in French (WSP-02).
 *
 * The three tabs of My Workspace whose screens live outside this folder, each
 * in the states a person meets, and the questions they ask before acting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock({ full_name: "P1", display_name: "P1", email: "p1@example.test", has_own_avatar: true });
});
vi.mock("@/app/branding/branding-context", () => {
  // One object for every draw, as the provider gives.
  const value = {
    branding: { name: "C1", fontDisplay: null, fontBody: "'Unknown Face', serif", fontMono: null },
    userAppearance: { fontDisplay: "'Acme Grotesk', sans-serif", fontBody: null, fontMono: null, textSize: null },
    setUserAppearance: () => {},
  };
  return { useBranding: () => value };
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  // The same function at each draw, or a list kept by useMemo is made again anyway.
  const yes = () => true;
  return { ...actual, useCan: () => yes, useCanOpenRoute: () => yes };
});

import i18n, { tr } from "@/lib/i18n";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { useQuickActions } from "@/components/quick-actions";
import { ShellContext, type ShellContextValue } from "@/app/layout/shell-context";
import { fontGroups } from "@/lib/fonts";
import { quickPin } from "@praxis/shared";
import { NotificationsPage } from "@/features/governance/notifications";
import { deviceInWords } from "@/features/security/device-words";
import { MySecurityPage } from "@/features/security/my-security";
import { MyAppearancePage } from "@/features/settings/my-appearance";
import { leftInEnglish, leftInFrench, type TwoLanguageScreen } from "@/test/two-languages";

const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const NOTE = { notification_id: "n-1", title: "A1", body: "B1", category: "approvals", priority: "HIGH", entity_ref: "client:9", link_url: "/clients", read_at: null, created_at: at(-1) };
const INBOX = {
  "/notifications/summary": { total: 3, unread: 2, high: 1 },
  "/notifications/categories": [],
  "/notifications/preferences": [],
  "/notifications": [NOTE, { ...NOTE, notification_id: "n-2", title: "A2", category: "cash", priority: "NORMAL", link_url: null, entity_ref: null, read_at: at(0) }],
};
const SESSION = { session_id: "s-1", ip: "10.0.0.1", user_agent: "UA1", device: "Chrome on Windows", device_label: null, created_at: at(-1), last_seen_at: at(0), killed_at: null, expired: false, current: true };
const OFF = {
  "/auth/2fa": { is_2fa_enabled: false, mfa_frequency: "always", recovery_codes_remaining: 0 },
  "/auth/pin": { enabled: false, created_at: null, updated_at: null, last_used_at: null },
  "/auth/passkey/credentials": [],
  "/sessions/mine": [],
};
const ON = {
  "/auth/2fa/setup": { secret: "S1", otpauth_url: "x", qr_svg: "data:," },
  "/auth/2fa": { is_2fa_enabled: true, mfa_frequency: "daily", recovery_codes_remaining: 8 },
  "/auth/pin": { enabled: true, created_at: at(-3), updated_at: at(-3), last_used_at: at(-1) },
  "/auth/passkey/credentials": [
    { credential_id: "k-1", label: "Chrome on Windows", created_at: at(-5), last_used_at: at(-1), backed_up: true },
    { credential_id: "k-2", label: "Phone", created_at: at(-5), last_used_at: null, backed_up: false },
  ],
  "/sessions/mine": [SESSION, { ...SESSION, session_id: "s-2", current: false }, { ...SESSION, session_id: "s-3", current: false, killed_at: at(0) }, { ...SESSION, session_id: "s-4", current: false, expired: true }],
};

const SHELL: ShellContextValue = {
  access: { modules: ["MOD-03", "MOD-04", "MOD-12"], groups: ["Engage"], byGroup: { Engage: ["MOD-03", "MOD-04", "MOD-12"] }, isCeo: false, version: "v1" },
  ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
};

const AppearanceWithShortcuts = () => <ShellContext.Provider value={SHELL}><MyAppearancePage /></ShellContext.Provider>;

/** Presses the control, in whichever language it is drawn, then waits for its question. */
const press = async (name: RegExp, nth = 0) => {
  const found = await screen.findAllByRole("button", { name });
  await userEvent.click(found[nth]);
};
const asks = async (name: RegExp, nth = 0) => {
  await press(name, nth);
  return screen.findByRole("dialog");
};
const security = (routes: Record<string, unknown>, then?: () => Promise<unknown>): TwoLanguageScreen => ({
  ui: <MySecurityPage />,
  routes,
  ready: async () => {
    await screen.findByText(routes === OFF ? /No passkeys yet|Aucune clé d'accès/ : /8 recovery codes|8 codes de secours/);
    await then?.();
  },
});

const SCREENS: Record<string, TwoLanguageScreen> = {
  "the inbox": { ui: <NotificationsPage />, routes: INBOX, ready: () => screen.findAllByText("A1") },
  "an inbox with nothing in it": {
    ui: <NotificationsPage />,
    routes: { ...INBOX, "/notifications": [] },
    ready: () => screen.findByText(/^(No notifications|Aucune notification)$/),
  },
  "the preferences": {
    ui: <NotificationsPage />,
    path: "/workspace/notifications?tab=preferences",
    routes: INBOX,
    ready: () => screen.findByRole("table"),
  },
  "my appearance": { ui: <AppearanceWithShortcuts />, ready: () => screen.findAllByRole("checkbox") },
  "my appearance, with nothing to pin": { ui: <MyAppearancePage />, ready: () => screen.findByRole("banner") },
  "my security, with nothing set up": security(OFF),
  "my security, with everything set up": security(ON),
  "turning the authenticator off": security(ON, () => asks(/^(Turn Off|Désactiver)$/, 0)),
  "turning the Quick PIN off": security(ON, () => asks(/^(Turn Off|Désactiver)$/, 1)),
  "removing a passkey": security(ON, () => asks(/^(Remove|Retirer)$/)),
  "revoking a session": security(ON, async () => {
    const table = await screen.findByRole("table");
    await userEvent.click(within(table).getAllByRole("button", { name: /^(Revoke|Révoquer)$/ })[0]);
    return screen.findByRole("dialog");
  }),
  "revoking the other sessions": security(ON, () => asks(/^(Revoke All Others|Révoquer toutes les autres)$/)),
  "setting the authenticator up": security({ ...ON, "/auth/2fa": { ...OFF["/auth/2fa"] } }, async () => undefined),
  "a password and a PIN that do not match": security(OFF, async () => {
    const [, next, again, pin, pin2] = document.querySelectorAll<HTMLInputElement>("input[type=password]");
    await userEvent.type(next, "a1");
    await userEvent.type(again, "b2");
    await userEvent.type(pin, "5839");
    await userEvent.type(pin2, "5838");
  }),
};
// Drawn off, so its own sentence is not the eight codes.
SCREENS["setting the authenticator up"].ready = async () => {
  await screen.findByText(/Your Quick PIN|Votre code PIN rapide/);
  await press(/^(Set Up|Configurer)$/);
  await screen.findByRole("img", { name: /Scan this|Scannez ceci/ });
};

/** The rail and the floating button both draw this list. */
function QuickActions() {
  return <>{useQuickActions().map((a) => <button key={a.key}>{a.label}</button>)}</>;
}
SCREENS["the quick actions"] = { ui: <QuickActions />, ready: () => screen.findByText(/^(Help|Aide)$/) };

/** Names, words both languages spell the same way ("Active": a session), and the sample font value. */
const SAME = new Set(["Active", "Notifications", "Notification", "Total", "Quick", "PIN", "Finance", "IP", "Hub", "XAF", "Inter", "CSS", "Windows", "Hello", "PNG", "JPG", "WEBP", "Service", "Message", "Messages", "Actions", "Date", "Type", "Session", "Praxis", "AI", "Acme", "Grotesk", "system", "ui", "sans", "serif"]);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describe("my own pages, in French", () => {
  it.each(Object.keys(SCREENS))("%s", async (name) => {
    const { read, left } = await leftInEnglish(SCREENS[name], SAME);
    expect(read).toBeGreaterThan(name === "the quick actions" ? 1 : 5);
    expect(left.join("\n")).toBe("");
  });

  it.each(["the inbox", "the preferences", "my appearance", "my security, with nothing set up", "my security, with everything set up", "the quick actions"])("%s follows the language button", async (name) => {
    expect((await leftInFrench(SCREENS[name], SAME)).join("\n")).toBe("");
  });

  it("each font says what it is for, and each refused PIN says why", async () => {
    await i18n.changeLanguage("fr");
    const notes = fontGroups("body").flatMap((g) => [g.label, ...g.fonts.map((f) => f.note)]);
    expect(notes.filter((n) => tr(n) === n)).toEqual([]);
    const reasons = ["12", "1111", "1234", "1212", "1122", "2468"].map((p) => quickPin.weakPinReason(p) as string);
    expect(new Set(reasons).size).toBe(6);
    expect(reasons.filter((r) => tr(r) === r)).toEqual([]);
  });

  it("a device keeps the name a person gave it, and Praxis' own name for it is said in French", async () => {
    expect(deviceInWords("Chrome on Windows")).toBe("Chrome on Windows");
    await i18n.changeLanguage("fr");
    expect(deviceInWords("Chrome on Windows")).toBe("Chrome sur Windows");
    expect(deviceInWords("Phone")).toBe("Téléphone");
    expect(deviceInWords("Chrome on my desk")).toBe("Chrome on my desk");
  });
});
