/**
 * Settings → Calls (Smart Comms PR-3, guide §4.4/§7.2).
 *
 * "This device" comes first: whether a call can ring here with the app
 * closed, each missing piece with its fix, and a Test ring (audit A15).
 *
 * Then TWO SWITCHES, TWO AUDIENCES:
 *
 *   1. THE TENANT'S DEFAULT for the yard noise filter
 *      (`comms.call_noise_suppression`). Off by default until the filter is
 *      verified on devices (audit E5); a company can turn it on here.
 *   2. THE PERSON'S OWN preference (`/me/preferences/calls`). It can follow the
 *      tenant (null — the honest "no opinion"), or override it either way. That
 *      is why the control is three-state and not a checkbox: a checkbox cannot
 *      tell "I have not chosen" from "I chose off", and collapsing the two
 *      would either pin every user to the setting as it was on their first
 *      login or ignore the tenant's change of mind forever.
 *
 * CALL RECORDING (calls audit PR-6, G1–G4). `comms.call_recording` holds the
 * tenant's opt-in (`enabled`, off unless the company turns it on), how long
 * the audio is kept (`retention_days`) and how long transcripts are kept
 * (`transcript_retention_days`, empty = with the conversation). The three live
 * in ONE setting value (with `summary_send`: "review" when every summary waits
 * for the caller, anything else posts a complete one by itself, PPL-12), so
 * every save writes the merged value: a PUT replaces
 * the whole value, and saving the audio days alone used to drop the other two.
 * "How calls are processed" says whether call data leaves Praxis. The outside
 * companies are named to a settings administrator only, by the server and from
 * its configured vendors (owner, 26/12/2026): everyone else is told that there
 * are some and who can say which.
 *
 * THE CALL SCREEN (call-screen-panel.tsx) is the company's choice of design.
 *
 * LIVE AND TEST SHOW THE SAME COMPANY SETTINGS (owner, 26/12/2026). A call is
 * real in both modes and reads LIVE, so the server reads and saves these on
 * LIVE whichever mode is on screen. Saving in TEST used to change nothing.
 *
 * The person's own call preferences (do not disturb, quiet hours, hide my
 * last seen) and a settings admin's audited erasure of one person's call
 * records close the page.
 *
 * The tenant's RECORDING RETENTION (`comms.call_recording.retention_days`,
 * seeded at 30 by 14020) sits here too: it is the same setting section, it is
 * the same reader (`callSettings` in the call service) and it is the number a
 * compliance question is actually about — "how long do you keep the audio?"
 *
 * NOT A DASHBOARD. The call METRICS live on the platform console
 * (`/ops/comms`), because they are read by the platform operator across
 * tenants, not by a tenant administrator about their own company.
 */
import * as React from "react";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { putSetting } from "@/lib/mail-api";
import { tokenStore } from "@/lib/token-store";
import { errMsg } from "@/lib/use-resource";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { useToast } from "@/components/ui/toast";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { useConfirm } from "@/components/ui/use-confirm";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/ui/skeleton";
import {
  fetchCallPrefs,
  saveCallPrefs,
  type CallPrefs,
} from "@/lib/preferences";
import {
  eraseUserCallRecords,
  fetchCallCapabilities,
  fetchCallCompanySettings,
  fetchCallProcessing,
  type CallCapabilities,
  type CallProcessing,
  type CallProcessor,
} from "@/lib/smartcomm-api";
import { DeviceRingCard } from "./device-ring-card";
import { CallScreenPanel } from "./call-screen-panel";
import { noteCallScreen } from "@/features/comms/call/call-capabilities";
import { TestCalls } from "@/features/comms/call/test-calls";

type TenantCallSettings = {
  noiseSuppression: boolean;
  /** comms.call_recording.enabled — the company's opt-in (G1). */
  recordingEnabled: boolean;
  retentionDays: number;
  /** comms.call_recording.transcript_retention_days; null = with the conversation. */
  transcriptDays: number | null;
  /** comms.call_recording.summary_send — a complete summary posts itself (PPL-12). */
  summaryPosts: boolean;
  /** comms.call_privacy (audit C13): every call through the TURN relay. */
  relayOnly: boolean;
};

/** The ⓘ beside a panel's title: what the panel is for, off the page (CA-04). */
function PanelAbout({ title, children }: { title: string; children: string }) {
  return <InfoHint label={tv("About {{title}}", { title })}>{children}</InfoHint>;
}

const NOISE_KEY = "call_noise_suppression";
const RECORDING_KEY = "call_recording";
const PRIVACY_KEY = "call_privacy";
const SECTION = "comms";
const TRANSCRIPT_MIN = 30;
const TRANSCRIPT_MAX = 3650;

function readBool(v: unknown, fallback: boolean): boolean {
  const raw = (v as { enabled?: unknown } | null)?.enabled;
  if (raw === undefined) return fallback;
  return raw === true || raw === "true";
}

function readRelayOnly(v: unknown): boolean {
  const raw = (v as { relay_only?: unknown } | null)?.relay_only;
  return raw === true || raw === "true";
}

function readDays(v: unknown, fallback: number): number {
  const raw = Number((v as { retention_days?: unknown } | null)?.retention_days);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(Math.max(Math.trunc(raw), 1), 365);
}

function readTranscriptDays(v: unknown): number | null {
  const raw = (v as { transcript_retention_days?: unknown } | null)?.transcript_retention_days;
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.min(Math.max(Math.trunc(n), TRANSCRIPT_MIN), TRANSCRIPT_MAX);
}

function readSummaryPosts(v: unknown): boolean {
  return (v as { summary_send?: unknown } | null)?.summary_send !== "review";
}

function asObject(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const ROLE_LABEL: Record<string, string> = {
  first: "First Choice",
  when_first_fails: "When the First Fails",
  last_resort: "Last Resort",
  connection_setup: "Connection Set-up Only (No Audio)",
};

function ProcessorList({ title, rows }: { title: string; rows: CallProcessor[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {rows.map((p) => (
          <li key={`${p.vendor}-${p.role}`}>
            <span className="font-medium">{p.name}</span>{" "}
            <span className="text-muted-foreground">
              · {tr(ROLE_LABEL[p.role] ?? p.role)} · {tr(p.country)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Whether call data leaves Praxis. The list under it is an administrator's. */
function processingLine(p: CallProcessing): string {
  if (p.named && p.outside_services) {
    return p.recording_enabled
      ? tr("Recording is on. These outside companies receive call data:")
      : tr("Recording is off, so no call audio leaves Praxis. If it is turned on, these outside companies receive call data:");
  }
  if (!p.recording_enabled) return tr("Recording is off, so no call audio leaves Praxis.");
  return p.outside_services
    ? tr("Recording is on. Calls are transcribed and summarised by outside services your company uses. A settings administrator can tell you which.")
    : tr("Recording is on.");
}

const userText = (u: Row) => String(u.full_name ?? u.name ?? u.email ?? u.user_id ?? "");

export function CallsPage() {
  const [tenantSettings, setTenantSettings] = React.useState<TenantCallSettings | null>(null);
  /** The stored comms.call_recording value, whole: every save merges into it. */
  const recordingRaw = React.useRef<Record<string, unknown>>({});
  const [prefs, setPrefs] = React.useState<CallPrefs | null>(null);
  const [caps, setCaps] = React.useState<CallCapabilities | null>(null);
  const [processing, setProcessing] = React.useState<CallProcessing | null>(null);
  const [processingError, setProcessingError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  /** A refused read of the COMPANY settings, kept apart from the screen's own
   *  error: a person who may set their own preference but not the company's
   *  still gets the half they are allowed, with the other half saying why. */
  const [tenantError, setTenantError] = React.useState<string | null>(null);
  /** A failed read of the PERSON's preference. Named, not swallowed: without
   *  this the screen shows the company default in a control the person does not
   *  own, which reads as "you have no preference" when the truth is "we could
   *  not ask". Class E in doc/ERROR_HANDLING.md — a degraded read the user has
   *  to be able to see. */
  const [prefsError, setPrefsError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();
  const [eraseUser, setEraseUser] = React.useState<{ id: string; name: string } | null>(null);
  const [erased, setErased] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  React.useEffect(() => {
    let live = true;
    Promise.all([
      // The company half, read under Calls rather than Settings (CA-01): the
      // same three stored values the call service reads, for every role that
      // may use calls. A failure is said out loud, never shown as defaults.
      fetchCallCompanySettings().catch((e) => {
        setTenantError(errMsg(e));
        return null;
      }),
      // The user half is a preference, not a setting: it belongs to the person
      // and follows them across environments.
      fetchCallPrefs().catch((e) => {
        setPrefsError(errMsg(e));
        return null;
      }),
      // Who may do what here. A failed read hides the admin-only erasure
      // rather than offering a button the server would refuse.
      fetchCallCapabilities().catch(() => {
        /* @silent:parse — no answer means no admin controls; the server refuses them anyway. */
        return null;
      }),
      fetchCallProcessing().catch((e) => {
        setProcessingError(errMsg(e));
        return null;
      }),
    ])
      .then(([company, mine, capabilities, disclosure]) => {
        if (!live) return;
        // No company values when the read failed: the controls stay empty and
        // locked rather than presenting the shipped defaults as the company's.
        if (company) {
          recordingRaw.current = asObject(company.call_recording);
          setTenantSettings({
            noiseSuppression: readBool(company.call_noise_suppression, false),
            recordingEnabled: readBool(company.call_recording, false),
            retentionDays: readDays(company.call_recording, 30),
            transcriptDays: readTranscriptDays(company.call_recording),
            summaryPosts: readSummaryPosts(company.call_recording),
            relayOnly: readRelayOnly(company.call_privacy),
          });
        }
        // A preference read that failed leaves this null AND raises the note
        // below, so the screen says which of the two happened rather than
        // pretending the person has no opinion.
        setPrefs(mine);
        setCaps(capabilities);
        setProcessing(disclosure);
      })
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);

  const saveTenant = async (patch: Partial<TenantCallSettings>) => {
    if (!tenantSettings) return;
    const next = { ...tenantSettings, ...patch };
    setBusy(true);
    setError(null);
    try {
      if (patch.noiseSuppression !== undefined) {
        await putSetting(SECTION, NOISE_KEY, { enabled: next.noiseSuppression });
      }
      if (
        patch.recordingEnabled !== undefined || patch.retentionDays !== undefined
        || patch.transcriptDays !== undefined || patch.summaryPosts !== undefined
      ) {
        // One value, several fields: write them all, over whatever else is stored.
        const value = {
          ...recordingRaw.current,
          enabled: next.recordingEnabled,
          retention_days: next.retentionDays,
          transcript_retention_days: next.transcriptDays,
          ...(patch.summaryPosts === undefined ? {} : { summary_send: next.summaryPosts ? "auto" : "review" }),
        };
        await putSetting(SECTION, RECORDING_KEY, value);
        recordingRaw.current = value;
      }
      if (patch.relayOnly !== undefined) {
        await putSetting(SECTION, PRIVACY_KEY, { relay_only: next.relayOnly });
      }
      setTenantSettings(next);
      if (patch.recordingEnabled !== undefined) {
        setProcessing((p) => (p ? { ...p, recording_enabled: next.recordingEnabled } : p));
      }
      toast.success(tr("Saved"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const saveMine = async (patch: Partial<CallPrefs>) => {
    setBusy(true);
    setError(null);
    try {
      const stored = await saveCallPrefs(patch);
      setPrefs(stored);
      toast.success(tr("Saved"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  // Nobody can refuse a recorded call (owner, 29/12/2026), so the company says it
  // in writing first. Turning it off asks nothing.
  const setRecordingOn = async (on: boolean) => {
    if (on) {
      const ok = await confirm({
        title: tr("Turn on call recording?"),
        body: tr("Tell your staff in writing that their calls are recorded before you turn this on."),
        confirmLabel: tr("Turn On Recording"),
        cancelLabel: tr("Not Now"),
      });
      if (!ok) return;
    }
    await saveTenant({ recordingEnabled: on });
  };

  const erase = async () => {
    if (!eraseUser) return;
    const ok = await confirm({
      title: tv("Erase {{name}}'s call records?", { name: eraseUser.name }),
      body: tr(
        "Deletes the audio, transcripts, live notes and unsent summary drafts of every call this person took part in, for both sides of each call. Summaries already sent to a conversation stay there. This cannot be undone.",
      ),
      confirmLabel: tr("Erase call records"),
      cancelLabel: tr("Keep them"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setErased(null);
    try {
      const r = await eraseUserCallRecords(eraseUser.id);
      setErased(
        tv("Erased {{calls}} calls: {{parts}} audio parts, {{transcripts}} transcripts, {{drafts}} drafts.", {
          calls: r.calls,
          parts: r.audio_parts,
          transcripts: r.transcripts,
          drafts: r.drafts,
        }),
      );
      setEraseUser(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <PageSkeleton rows={4} cols={2} />;

  const mine = prefs?.noiseSuppression ?? null;
  const effective = mine === null ? (tenantSettings?.noiseSuppression ?? false) : mine;
  // Locked unless the capabilities read SAID this person administers settings:
  // an unknown answer is not a yes (CA-03).
  const tenantLocked = busy || tenantSettings === null || !!tenantError || caps === null || !caps.settings_admin;
  /**
   * Relay-only cannot be switched ON into a deployment with no relay: the
   * switch is honoured literally, so every call would simply fail to connect.
   * A tenant who already has it on keeps the ability to switch it OFF, which
   * is the one action that fixes calls for them right now.
   */
  const relayBlocked = processing !== null && !processing.relay_configured && !tenantSettings?.relayOnly;
  const quiet = prefs?.quietHours ?? null;

  return (
    <div className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={tr("Calls")}
        description={tr("Whether this device can ring, recording and privacy, and your own call preferences.")}
      />
      <HubTabs />

      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}

      {/* A failed company read comes first: the values are not on the screen
          at all, so "shown for reference" would be untrue (CA-01). F10: company
          settings are MOD-70's to change; someone without it is told so. */}
      {tenantError ? (
        <div className="mb-3">
          <ErrorState message={`${tr("Company default")}: ${tenantError}`} />
        </div>
      ) : caps && !caps.settings_admin ? (
        <div className="mb-3">
          <Callout tone="info">
            {tr("Company call settings are shown for reference. Only a settings administrator can change them.")}
          </Callout>
        </div>
      ) : null}

      {/* The banner above this page says changes in TEST do not reach live work.
          Here they do (the settings service keeps these on LIVE), so whoever can
          change them is told before they do. */}
      {caps?.settings_admin && tokenStore.getEnv() === "sandbox" && (
        <div className="mb-3">
          <Callout tone="info" title={tr("Same in Test and Live.")}>
            {tr("Calls are real in both modes, so the company settings here apply to real calls.")}
          </Callout>
        </div>
      )}

      <DeviceRingCard />

      {/* The end-to-end call test, for whoever holds the Test right on Smart
          Comms. It lived on Comms → Setup, an email page; this is where
          somebody with a call problem looks. Directly under the ring check,
          because the two answer the same question from either end. */}
      {caps?.can_test && (
        <div className="mb-4 space-y-4">
          <TestCalls />
        </div>
      )}

      <CallScreenPanel
        design={caps?.call_screen ?? null}
        locked={busy || !caps?.settings_admin}
        onSaved={(design) => {
          setCaps((c) => (c ? { ...c, call_screen: design } : c));
          noteCallScreen(design);
        }}
      />

      <Panel
        title={tr("Yard Noise Filter")}
        action={
          <PanelAbout title={tr("Yard Noise Filter")}>
            {tr(
              "Removes steady background noise (engines, forklifts, a loading bay) from what the other side hears. Every call already has the browser's baseline noise suppression; this is the stronger filter the corridor needs.",
            )}
          </PanelAbout>
        }
        className="mb-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Company Setting")} about={tr("Applies to everyone who has not chosen for themselves.")}>
            <Checkbox
              checked={tenantSettings?.noiseSuppression ?? false}
              disabled={tenantLocked}
              onCheckedChange={(v) => void saveTenant({ noiseSuppression: v })}
              label={tr("Filter calls by default")}
            />
          </Field>

          <Field
            label={tr("My Preference")}
            about={tr("Your choice follows you to every device and overrides the company default.")}
          >
            <div className="flex flex-wrap items-center gap-2">
              {[
                { value: null as boolean | null, label: tr("Follow the Company") },
                { value: true, label: tr("Always On") },
                { value: false, label: tr("Always Off") },
              ].map((opt) => (
                <Button
                  key={String(opt.value)}
                  size="sm"
                  variant={mine === opt.value ? "default" : "ghost"}
                  aria-pressed={mine === opt.value}
                  disabled={busy || prefs === null}
                  onClick={() => void saveMine({ noiseSuppression: opt.value })}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            {prefsError && (
              <p className="mt-2 text-xs text-warn" role="status">
                {tr("Your personal preference could not be read: the company default is shown, but your own setting may differ.")}
              </p>
            )}
          </Field>
        </div>

        {/* Not shown when the personal half could not be read: "in force" is a
            claim about the person's setting, and the screen has just said it
            does not know it. */}
        {prefs !== null && tenantSettings !== null && (
          <p className="mt-4 text-xs text-muted-foreground" aria-live="polite">
            {tr("In force for you now:")}{" "}
            <strong>{effective ? tr("filter on") : tr("filter off")}</strong>
          </p>
        )}
      </Panel>

      <Panel
        title={tr("Call Privacy")}
        action={
          <PanelAbout title={tr("Call Privacy")}>
            {tr(
              "A direct call lets each person's device learn the other's network address. Relay-only calls send the audio through your company's relay server instead, so no address is shared.",
            )}
          </PanelAbout>
        }
        className="mb-4"
      >
        {relayBlocked && (
          <Callout tone="warn" title={tr("No call relay is configured")}>
            {tr(
              "This deployment has no relay server set up yet, so relay-only calls would not connect at all. An administrator has to configure the relay before this can be switched on.",
            )}
          </Callout>
        )}
        <div className={relayBlocked ? "mt-4" : undefined}>
          <Field
            label={tr("Relay-Only Calls")}
            /* @prose:keep without the relay, ticking this stops calls connecting. */
            hint={tr("Without the call relay set up, calls will not connect.")}
          >
            <Checkbox
              checked={tenantSettings?.relayOnly ?? false}
              disabled={tenantLocked || relayBlocked}
              onCheckedChange={(v) => void saveTenant({ relayOnly: v })}
              label={tr("Send every call through the relay")}
            />
          </Field>
        </div>
      </Panel>

      <Panel
        title={tr("Call Recording")}
        action={
          <PanelAbout title={tr("Call Recording")}>
            {tr(
              "When recording is on, each call's audio is transcribed and summarised for the conversation, unless the caller unticks Record This Call while it rings. Both people are told before the call is answered and during all of it.",
            )}
          </PanelAbout>
        }
        className="mb-4"
      >
        <div className="space-y-4">
          <Checkbox
            checked={tenantSettings?.recordingEnabled ?? false}
            disabled={tenantLocked}
            onCheckedChange={(v) => void setRecordingOn(v)}
            label={tr("Record and summarise calls")}
            /* @prose:keep ticking this is not sufficient on its own. */
            hint={tr("The call recording feature must also be on for your company.")}
          />
          <Checkbox
            checked={tenantSettings?.summaryPosts ?? false}
            disabled={tenantLocked}
            onCheckedChange={(v) => void saveTenant({ summaryPosts: v })}
            label={tr("Send each summary by itself")}
            about={tr("When the whole call was transcribed, its summary is posted in the conversation as soon as it is ready. A summary with missing minutes waits for the caller. Untick this and every summary waits for the caller to check and send.")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={tr("Keep Recordings for (Days)")}
              about={tr("A daily job deletes each call's audio this many days after the call, whether or not it was transcribed. Transcripts and summaries are kept on their own setting.")}
            >
              <Input
                key={`audio-${tenantSettings?.retentionDays ?? 30}`}
                type="number"
                min={1}
                max={365}
                className="num text-right"
                defaultValue={tenantSettings?.retentionDays ?? 30}
                disabled={tenantLocked}
                onBlur={(e) => {
                  const days = Number(e.target.value);
                  if (!Number.isFinite(days) || e.target.value === "") return;
                  const next = Math.min(Math.max(Math.trunc(days), 1), 365);
                  // Show the value that will be kept, not the one typed (CA-03).
                  e.target.value = String(next);
                  if (next !== tenantSettings?.retentionDays) void saveTenant({ retentionDays: next });
                }}
              />
            </Field>
            <Field
              label={tr("Keep Transcripts for (Days)")}
              about={tv("Empty keeps them with the conversation. {{min}} to {{max}} days otherwise.", { min: TRANSCRIPT_MIN, max: TRANSCRIPT_MAX })}
            >
              <Input
                key={`text-${tenantSettings?.transcriptDays ?? "none"}`}
                type="number"
                min={TRANSCRIPT_MIN}
                max={TRANSCRIPT_MAX}
                className="num text-right"
                defaultValue={tenantSettings?.transcriptDays ?? ""}
                disabled={tenantLocked}
                onBlur={(e) => {
                  const text = e.target.value.trim();
                  const next = text === ""
                    ? null
                    : Math.min(Math.max(Math.trunc(Number(text)), TRANSCRIPT_MIN), TRANSCRIPT_MAX);
                  if (next !== null && !Number.isFinite(next)) return;
                  e.target.value = next === null ? "" : String(next);
                  if (next !== (tenantSettings?.transcriptDays ?? null)) void saveTenant({ transcriptDays: next });
                }}
              />
            </Field>
          </div>
        </div>
      </Panel>

      <Panel title={tr("How Calls Are Processed")} className="mb-4">
        {processingError ? (
          <ErrorState message={processingError} />
        ) : processing ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{processingLine(processing)}</p>
            <ProcessorList title={tr("Transcription (the call's audio)")} rows={processing.transcription} />
            <ProcessorList title={tr("Summary (the transcript)")} rows={processing.summary} />
            <ProcessorList title={tr("Network")} rows={processing.network} />
            {!processing.outside_services && (
              <p className="text-sm">{tr("No transcription or summary provider is configured, so calls are not transcribed.")}</p>
            )}
          </div>
        ) : null}
      </Panel>

      <Panel title={tr("My Call Preferences")} className="mb-4">
        {prefs === null ? (
          <p className="text-sm text-warn" role="status">
            {tr("Your call preferences could not be read, so they cannot be changed right now.")}
          </p>
        ) : (
          <div className="space-y-4">
            <Checkbox
              checked={prefs.doNotDisturb === true}
              disabled={busy}
              onCheckedChange={(v) => void saveMine({ doNotDisturb: v })}
              label={tr("Do not disturb")}
              about={tr("Calls to you are refused and the caller is told you are not taking calls.")}
            />
            <div>
              <Checkbox
                checked={quiet !== null}
                disabled={busy}
                onCheckedChange={(v) => void saveMine({ quietHours: v ? { from: "20:00", to: "07:00" } : null })}
                label={tr("Quiet hours")}
                about={tr("Summaries still arrive in the app, without an email or a push.")}
              />
              {quiet && (
                <div className="mt-2 grid max-w-sm grid-cols-2 gap-3 pl-6">
                  <Field label={tr("From")}>
                    <Input
                      type="time"
                      value={quiet.from}
                      disabled={busy}
                      onChange={(e) => e.target.value && void saveMine({ quietHours: { ...quiet, from: e.target.value } })}
                    />
                  </Field>
                  <Field label={tr("To")}>
                    <Input
                      type="time"
                      value={quiet.to}
                      disabled={busy}
                      onChange={(e) => e.target.value && void saveMine({ quietHours: { ...quiet, to: e.target.value } })}
                    />
                  </Field>
                </div>
              )}
            </div>
            <Checkbox
              checked={prefs.hideLastSeen === true}
              disabled={busy}
              onCheckedChange={(v) => void saveMine({ hideLastSeen: v })}
              label={tr("Hide my last seen")}
              about={tr("Colleagues see whether you are online now, but not when you were last active.")}
            />
          </div>
        )}
      </Panel>

      {caps?.settings_admin && (
        <Panel
          title={tr("Erase a Person's Call Records")}
          action={
            <PanelAbout title={tr("Erase a Person's Call Records")}>
              {tr("For a data-protection request. The erasure is recorded in the audit log.")}
            </PanelAbout>
          }
        >
          <div className="flex flex-wrap items-end gap-3">
            <Field label={tr("Person")} className="min-w-[16rem] flex-1">
              <SearchSelect
                path="/users"
                label={tr("Person")}
                value={eraseUser?.name ?? null}
                placeholder={tr("Search users…")}
                getLabel={userText}
                getKey={(u) => String(u.user_id)}
                onSelect={(u) => setEraseUser({ id: String(u.user_id), name: userText(u) })}
              />
            </Field>
            <Button variant="destructive" disabled={busy || !eraseUser} onClick={() => void erase()}>
              {tr("Erase call records")}
            </Button>
          </div>
          {erased && (
            <div className="mt-3">
              <Callout tone="ok">{erased}</Callout>
            </div>
          )}
        </Panel>
      )}

      {confirmDialog}
    </div>
  );
}
