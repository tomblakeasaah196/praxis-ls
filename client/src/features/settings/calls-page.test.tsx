/**
 * Settings → Calls: the relay-only privacy switch (calls audit C13) reads and
 * writes `comms.call_privacy`, the setting the call service turns into
 * iceTransportPolicy "relay". PR-6: the recording opt-in and both retentions
 * save ONE merged `comms.call_recording` value, the processors are named from
 * the server's answer, the person's own preferences save, and an admin's
 * erasure goes through a destructive confirm.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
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
  caps: { calls: true, can_dial: true, recording: false, settings_admin: false } as Record<string, boolean> | null,
  companyFails: false,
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
  fetchCallProcessing: vi.fn(async () => ({
    recording_enabled: false,
    transcription: [
      { vendor: "groq", role: "first", name: "Groq", country: "United States" },
      { vendor: "gemini", role: "when_first_fails", name: "Google (Gemini)", country: "United States" },
    ],
    summary: [{ vendor: "deepseek", role: "last_resort", name: "DeepSeek", country: "China" }],
    network: [],
    relay_configured: api.relayConfigured,
  })),
  eraseUserCallRecords: (id: string) => api.erase(id),
}));
vi.mock("@/components/ui/search-select", () => ({
  SearchSelect: ({ onSelect, label }: { onSelect: (r: Record<string, unknown>) => void; label: string }) => (
    <button type="button" onClick={() => onSelect({ user_id: "u2", full_name: "Moussa K." })}>{`pick ${label}`}</button>
  ),
}));

import { CallsPage } from "./calls-page";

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
    await waitFor(() =>
      expect(putSetting).toHaveBeenCalledWith("comms", "call_recording", {
        enabled: true, retention_days: 14, transcript_retention_days: 90,
      }),
    );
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
