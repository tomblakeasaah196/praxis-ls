/**
 * Settings → Calls: the relay-only privacy switch (calls audit C13) reads and
 * writes `comms.call_privacy`, the setting the call service turns into
 * iceTransportPolicy "relay". PR-6: the recording opt-in and both retentions
 * save ONE merged `comms.call_recording` value, the processors are named from
 * the server's answer and to an administrator only, the person's own
 * preferences save, and an admin's erasure goes through a destructive confirm.
 * The company's call screen is an administrator's to choose, for everyone.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const settings: Record<string, unknown> = {};
const putSetting = vi.fn(async () => ({}));
const toastSuccess = vi.fn();
/** Every path the page asked the tenant API for: none may be `/settings/...` (CA-01). */
const tenantPaths: string[] = [];

vi.mock("@/lib/api-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/api-client")>()),
  tenant: vi.fn(async (path: string) => {
    tenantPaths.push(path);
    const key = path.split("/").pop() as string;
    return { value: settings[key] ?? null };
  }),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: toastSuccess, error: vi.fn() }) }));
vi.mock("@/lib/mail-api", () => ({ putSetting: (...a: unknown[]) => putSetting(...(a as [])) }));
const prefs = vi.hoisted(() => ({
  stored: { noiseSuppression: null, doNotDisturb: null, quietHours: null, hideLastSeen: null } as Record<string, unknown>,
  save: vi.fn(),
}));
// The real module, with the two call-preference calls replaced. A stub of the
// WHOLE module broke the page's breadcrumb, which asks the shell what the
// reader can open and the shell's default reads `EMPTY_SHELL_PREFS` from here.
vi.mock("@/lib/preferences", async (orig) => ({
  ...(await orig<typeof import("@/lib/preferences")>()),
  fetchCallPrefs: vi.fn(async () => ({ ...prefs.stored })),
  saveCallPrefs: vi.fn(async (p: Record<string, unknown>) => {
    prefs.save(p);
    return { ...prefs.stored, ...p };
  }),
}));
const api = vi.hoisted(() => ({
  caps: { calls: true, can_dial: true, recording: false, settings_admin: false } as Record<string, unknown> | null,
  companyFails: false,
  recordingOn: false,
  saveScreen: vi.fn(async (design: string) => ({ design })),
  /** Whether this deployment has a TURN relay at all (FN-2 / audit C13). */
  relayConfigured: true,
  erase: vi.fn(async (_id: string) => ({ user_id: "u2", calls: 3, audio_parts: 5, audio_failed: 0, transcripts: 3, drafts: 1 })),
}));
vi.mock("@/lib/smartcomm-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/smartcomm-api")>()),
  fetchCallCapabilities: vi.fn(async () => {
    if (api.caps === null) throw new Error("capabilities unavailable");
    return api.caps;
  }),
  fetchCallCompanySettings: vi.fn(async () => {
    if (api.companyFails) throw new Error("Could not read the company call settings");
    return {
      call_recording: settings.call_recording ?? null,
      call_noise_suppression: settings.call_noise_suppression ?? null,
      call_privacy: settings.call_privacy ?? null,
    };
  }),
  // As the server answers: the names go to a settings administrator only.
  fetchCallProcessing: vi.fn(async () => {
    const named = api.caps?.settings_admin === true;
    return {
      recording_enabled: api.recordingOn,
      named,
      outside_services: true,
      transcription: named ? [
        { vendor: "groq", role: "first", name: "Groq", country: "United States" },
        { vendor: "gemini", role: "when_first_fails", name: "Google (Gemini)", country: "United States" },
      ] : [],
      summary: named ? [{ vendor: "deepseek", role: "last_resort", name: "DeepSeek", country: "China" }] : [],
      network: [],
      relay_configured: api.relayConfigured,
    };
  }),
  saveCallScreen: (design: string) => api.saveScreen(design),
  eraseUserCallRecords: (id: string) => api.erase(id),
}));
vi.mock("@/app/auth/auth-context", async (orig) => ({
  ...(await orig<typeof import("@/app/auth/auth-context")>()),
  useAuth: () => ({ user: { id: "me", display_name: "Paul Etoa" } }),
}));
vi.mock("@/components/ui/search-select", () => ({
  SearchSelect: ({ onSelect, label }: { onSelect: (r: Record<string, unknown>) => void; label: string }) => (
    <button type="button" onClick={() => onSelect({ user_id: "u2", full_name: "Moussa K." })}>{`pick ${label}`}</button>
  ),
}));

import { CallsPage } from "./calls-page";
import { tokenStore } from "@/lib/token-store";

const renderPage = () => render(<MemoryRouter><CallsPage /></MemoryRouter>);

describe("Settings → Calls: relay-only calls (C13)", () => {
  beforeEach(() => {
    putSetting.mockClear();
    prefs.save.mockClear();
    api.erase.mockClear();
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: true };
    api.relayConfigured = true;
    for (const k of Object.keys(settings)) delete settings[k];
  });

  it("is off when the company has not chosen, and turning it on saves comms.call_privacy", async () => {
    renderPage();
    const box = await screen.findByRole("checkbox", { name: /send every call through the relay/i });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(putSetting).toHaveBeenCalledWith("comms", "call_privacy", { relay_only: true }));
  });

  it("shows the stored choice", async () => {
    settings.call_privacy = { relay_only: true };
    renderPage();
    expect(await screen.findByRole("checkbox", { name: /send every call through the relay/i })).toBeChecked();
  });

  /**
   * The switch is honoured literally: with no relay configured, relay-only
   * calls do not fall back to peer-to-peer, they simply do not connect. So it
   * must not be reachable in a deployment that has no relay — the admin who
   * turns it on would be switching calls off, and nothing on the screen said
   * so.
   */
  it("cannot be switched on when no relay is configured, and says why", async () => {
    api.relayConfigured = false;
    renderPage();
    const box = await screen.findByRole("checkbox", { name: /send every call through the relay/i });
    expect(box).toBeDisabled();
    expect(screen.getByText(/no call relay is configured/i)).toBeInTheDocument();
    await userEvent.click(box);
    expect(putSetting).not.toHaveBeenCalled();
  });

  /** A tenant already on relay-only keeps the one action that fixes calls. */
  it("can still be switched OFF when no relay is configured", async () => {
    api.relayConfigured = false;
    settings.call_privacy = { relay_only: true };
    renderPage();
    const box = await screen.findByRole("checkbox", { name: /send every call through the relay/i });
    expect(box).not.toBeDisabled();
    await userEvent.click(box);
    await waitFor(() => expect(putSetting).toHaveBeenCalledWith("comms", "call_privacy", { relay_only: false }));
  });
});

describe("Settings → Calls: recording and privacy (PR-6, G1–G4)", () => {
  beforeEach(() => {
    putSetting.mockClear();
    prefs.save.mockClear();
    api.erase.mockClear();
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: true };
    api.companyFails = false;
    tenantPaths.length = 0;
    toastSuccess.mockClear();
    for (const k of Object.keys(settings)) delete settings[k];
  });

  it("recording is off unless the company opted in, and turning it on keeps the retention days", async () => {
    settings.call_recording = { retention_days: 14, transcript_retention_days: 90 };
    renderPage();
    const box = await screen.findByRole("checkbox", { name: /record and summarise calls/i });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await userEvent.click(await screen.findByRole("button", { name: "Turn On Recording" }));
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: true, retention_days: 14, transcript_retention_days: 90,
      }),
    );
  });

  // Nobody can refuse a recorded call, so the staff are told in writing (owner, 29/12/2026).
  it("turning it on asks first whether the staff were told; Not Now leaves it off, and turning it off asks nothing (G0)", async () => {
    settings.call_recording = { enabled: false, retention_days: 14 };
    const view = renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: /record and summarise calls/i }));
    expect(await screen.findByText("Tell your staff in writing that their calls are recorded before you turn this on.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Not Now" }));
    expect(putSetting).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /record and summarise calls/i })).not.toBeChecked();
    view.unmount();

    settings.call_recording = { enabled: true, retention_days: 14 };
    renderPage();
    const on = await screen.findByRole("checkbox", { name: /record and summarise calls/i });
    await waitFor(() => expect(on).toBeChecked());
    await userEvent.click(on);
    await waitFor(() => expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", expect.objectContaining({ enabled: false })));
    expect(screen.queryByText(/Tell your staff in writing/)).toBeNull();
  });

  it("saving the audio days alone no longer drops the opt-in", async () => {
    settings.call_recording = { enabled: true, retention_days: 30 };
    renderPage();
    const days = await screen.findByRole("spinbutton", { name: /keep recordings for/i });
    await userEvent.clear(days);
    await userEvent.type(days, "10");
    await userEvent.tab();
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: true, retention_days: 10, transcript_retention_days: null,
      }),
    );
  });

  it("PPL-12: summaries send themselves unless the company chose to check them first", async () => {
    settings.call_recording = { enabled: true, retention_days: 30 };
    renderPage();
    const box = await screen.findByRole("checkbox", { name: /send each summary by itself/i });
    expect(box).toBeChecked();
    await userEvent.click(box);
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: true, retention_days: 30, transcript_retention_days: null, summary_send: "review",
      }),
    );
  });

  it("PPL-12: another change keeps the company's choice about summaries", async () => {
    settings.call_recording = { enabled: true, retention_days: 30, summary_send: "review" };
    renderPage();
    expect(await screen.findByRole("checkbox", { name: /send each summary by itself/i })).not.toBeChecked();
    const days = screen.getByRole("spinbutton", { name: /keep recordings for/i });
    await userEvent.clear(days);
    await userEvent.type(days, "10");
    await userEvent.tab();
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: true, retention_days: 10, transcript_retention_days: null, summary_send: "review",
      }),
    );
  });

  it("an empty transcript retention keeps transcripts with the conversation; a number is clamped", async () => {
    settings.call_recording = { enabled: false, retention_days: 30 };
    renderPage();
    const days = await screen.findByRole("spinbutton", { name: /keep transcripts for/i });
    expect(days).toHaveValue(null);
    await userEvent.type(days, "5");
    await userEvent.tab();
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: false, retention_days: 30, transcript_retention_days: 30,
      }),
    );
  });

  it("names the outside companies from the server, not from the page", async () => {
    renderPage();
    expect(await screen.findByText("Google (Gemini)")).toBeInTheDocument();
    expect(screen.getByText("DeepSeek")).toBeInTheDocument();
    expect(screen.getByText(/recording is off, so no call audio leaves/i)).toBeInTheDocument();
  });

  it("tells everyone else that outside services are used and who can say which, and names none", async () => {
    api.caps = { ...api.caps!, settings_admin: false };
    api.recordingOn = true;
    try {
      renderPage();
      expect(await screen.findByText(/outside services your company uses\. A settings administrator can tell you which/i)).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/groq|gemini|google|deepseek|anthropic/i);
    } finally {
      api.recordingOn = false;
    }
  });

  it("saves the person's do-not-disturb, quiet hours and hide-last-seen", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: /do not disturb/i }));
    await waitFor(() => expect(prefs.save).toHaveBeenCalledWith({ doNotDisturb: true }));
    await userEvent.click(screen.getByRole("checkbox", { name: /quiet hours/i }));
    await waitFor(() => expect(prefs.save).toHaveBeenCalledWith({ quietHours: { from: "20:00", to: "07:00" } }));
    expect(await screen.findByLabelText(/from/i)).toHaveValue("20:00");
    await userEvent.click(screen.getByRole("checkbox", { name: /hide my last seen/i }));
    await waitFor(() => expect(prefs.save).toHaveBeenCalledWith({ hideLastSeen: true }));
  });

  it("tells someone without MOD-70 the company half is read-only, instead of the 403 (F10)", async () => {
    api.caps = { ...api.caps!, settings_admin: false };
    renderPage();
    expect(await screen.findByText(/only a settings administrator can change them/i)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /record and summarise calls/i })).toBeDisabled();
    // Their own preferences stay theirs.
    expect(screen.getByRole("checkbox", { name: /do not disturb/i })).toBeEnabled();
  });

  it("offers erasure only to a settings admin", async () => {
    api.caps = { ...api.caps!, settings_admin: false };
    renderPage();
    await screen.findByRole("checkbox", { name: /do not disturb/i });
    expect(screen.queryByRole("button", { name: /erase call records/i })).not.toBeInTheDocument();
  });

  it("erasure asks first, destructively, then reports what went", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /pick person/i }));
    await userEvent.click(screen.getByRole("button", { name: /erase call records/i }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/erase moussa k\.'s call records/i);
    expect(api.erase).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: /erase call records/i }));
    await waitFor(() => expect(api.erase).toHaveBeenCalledWith("u2"));
    expect(await screen.findByText(/erased 3 calls/i)).toBeInTheDocument();
  });
});

describe("Settings → Calls: the company half for every role (audit 15/12/2026)", () => {
  beforeEach(() => {
    putSetting.mockClear();
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: false };
    api.companyFails = false;
    tenantPaths.length = 0;
    toastSuccess.mockClear();
    for (const k of Object.keys(settings)) delete settings[k];
  });

  it("shows a role without MOD-70 the company's real values, read under Calls (CA-01)", async () => {
    settings.call_recording = { enabled: true, retention_days: 14 };
    settings.call_noise_suppression = { enabled: true };
    renderPage();
    expect(await screen.findByRole("checkbox", { name: /record and summarise calls/i })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /filter calls by default/i })).toBeChecked();
    expect(screen.getByRole("spinbutton", { name: /keep recordings for/i })).toHaveValue(14);
    expect(screen.getByText(/filter on/i)).toBeInTheDocument();
    expect(tenantPaths.filter((p) => p.startsWith("/settings"))).toEqual([]);
  });

  it("a failed company read shows no defaults as the company's", async () => {
    api.companyFails = true;
    renderPage();
    expect(await screen.findByText(/^Company default:/)).toBeInTheDocument();
    expect(screen.queryByText(/shown for reference/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/in force for you now/i)).not.toBeInTheDocument();
  });

  it("locks the company controls when the capabilities read failed (CA-03)", async () => {
    api.caps = null;
    renderPage();
    expect(await screen.findByRole("checkbox", { name: /record and summarise calls/i })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /send every call through the relay/i })).toBeDisabled();
  });

  it("a clamped number shows the value kept, and a save says so in a toast (CA-03)", async () => {
    api.caps = { ...api.caps!, settings_admin: true };
    settings.call_recording = { enabled: true, retention_days: 365 };
    renderPage();
    const days = await screen.findByRole("spinbutton", { name: /keep recordings for/i });
    await userEvent.clear(days);
    await userEvent.type(days, "900");
    await userEvent.tab();
    expect(days).toHaveValue(365);
    await userEvent.clear(days);
    await userEvent.type(days, "20");
    await userEvent.tab();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved"));
  });

  it("names the relay switch in Title Case (CA-04)", async () => {
    renderPage();
    expect(await screen.findByText("Relay-Only Calls")).toBeInTheDocument();
  });
});

describe("Settings → Calls: the company's call screen (owner, 26/12/2026)", () => {
  beforeEach(() => {
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: true, call_screen: "route" };
    api.companyFails = false;
    api.saveScreen.mockClear();
    api.saveScreen.mockImplementation(async (design: string) => ({ design }));
    putSetting.mockClear();
    toastSuccess.mockClear();
  });

  it("shows both designs with the company's marked, and saves the other for everyone", async () => {
    const { container } = renderPage();
    const group = await screen.findByRole("radiogroup", { name: "Call Screen" });
    expect(within(group).getByRole("radio", { name: "Route" })).toBeChecked();
    expect([...container.querySelectorAll("[data-call-design]")].map((d) => d.getAttribute("data-call-design"))).toEqual(["route", "portrait"]);
    await userEvent.click(within(group).getByRole("radio", { name: "Portrait" }));
    await waitFor(() => expect(within(group).getByRole("radio", { name: "Portrait" })).toBeChecked());
    expect(api.saveScreen).toHaveBeenCalledWith("portrait");
    expect(toastSuccess).toHaveBeenCalledWith("Saved");
    // Its own route, on LIVE: never the setting of whichever mode is on screen.
    expect(putSetting).not.toHaveBeenCalled();
  });

  it("a refused save says so and leaves the choice where it was", async () => {
    api.saveScreen.mockRejectedValueOnce(new Error("You may not change this"));
    renderPage();
    const group = await screen.findByRole("radiogroup", { name: "Call Screen" });
    await userEvent.click(within(group).getByRole("radio", { name: "Portrait" }));
    expect(await within((await screen.findByRole("heading", { name: "Call Screen" })).closest("div.p-5") as HTMLElement).findByRole("alert")).toBeInTheDocument();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(within(group).getByRole("radio", { name: "Route" })).toBeChecked();
  });

  it("everyone else sees which one is used and cannot change it", async () => {
    api.caps = { ...api.caps!, settings_admin: false, call_screen: "portrait" };
    renderPage();
    const group = await screen.findByRole("radiogroup", { name: "Call Screen" });
    expect(within(group).getByRole("radio", { name: "Portrait" })).toBeChecked();
    for (const r of within(group).getAllByRole("radio")) expect(r).toBeDisabled();
  });

  it("when what this person may do could not be read, neither is claimed and both are locked", async () => {
    api.caps = null;
    renderPage();
    const group = await screen.findByRole("radiogroup", { name: "Call Screen" });
    for (const r of within(group).getAllByRole("radio")) {
      expect(r).not.toBeChecked();
      expect(r).toBeDisabled();
    }
  });
});

describe("Settings → Calls: the same company settings in LIVE and TEST", () => {
  const note = "Calls are real in both modes, so the company settings here apply to real calls.";
  beforeEach(() => {
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: true };
    tokenStore.setEnv("live");
  });
  afterEach(() => tokenStore.setEnv("live"));

  it("tells an administrator in TEST that a change here reaches real calls", async () => {
    tokenStore.setEnv("sandbox");
    renderPage();
    expect(await screen.findByText(note)).toBeInTheDocument();
  });

  it("says nothing in LIVE, nor to someone who cannot change them", async () => {
    const live = renderPage();
    await screen.findByLabelText("Record and summarise calls");
    expect(screen.queryByText(note)).toBeNull();
    live.unmount();
    tokenStore.setEnv("sandbox");
    api.caps = { calls: true, can_dial: true, recording: false, settings_admin: false };
    renderPage();
    await screen.findByLabelText("Record and summarise calls");
    expect(screen.queryByText(note)).toBeNull();
  });
});
