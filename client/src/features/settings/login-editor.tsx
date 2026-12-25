/**
 * Login Screen editor. Bound to the real backend contract
 * (`GET/PUT /branding/login`, branding.service.js): background image, headline,
 * subtext, layout (centered/split), show-logo, and an optional accent override.
 *
 * Settings & Admin audit, 15/12/2026:
 *   - One look for TEST and LIVE (D2): the sign-in page is read signed out from
 *     LIVE, so this screen reads and writes LIVE too, and says so.
 *   - Layout default and placeholders come from lib/login-defaults, the copy the
 *     sign-in page prints (LS-01, LS-05).
 *   - A failed read blocks Save instead of offering a blank form (LS-02).
 *   - The Accent Override shows the inherited primary and is sent only once it
 *     is changed (LS-03).
 *   - Save, Discard and Replace only for Settings edit (LS-04), in the header,
 *     enabled only when something changed (LS-07), as on Appearance.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Callout } from "@/components/ui/callout";
import {
  fetchLogin,
  saveLogin,
  uploadLoginBackground,
  type LoginConfig,
} from "@/lib/branding";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  SettingsCard,
  Field,
  TextArea,
  Segmented,
  Toggle,
  ColorRow,
  ImageField,
} from "@/components/settings/controls";
import { useBranding } from "@/app/branding/branding-context";
import { useCan } from "@/lib/route-access";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import {
  LOGIN_LAYOUT_DEFAULT,
  defaultLoginSubtext,
  defaultLoginHeadline,
  type LoginLayout,
} from "@/lib/login-defaults";
import { branding as brandingRules } from "@shared";

type Form = {
  backgroundUrl: string;
  headline: string;
  subtext: string;
  layout: LoginLayout;
  showLogo: boolean;
  accentOverride: string;
};

const EMPTY: Form = {
  backgroundUrl: "",
  headline: "",
  subtext: "",
  layout: LOGIN_LAYOUT_DEFAULT,
  showLogo: true,
  accentOverride: "",
};

export function formFromLogin(c: Partial<LoginConfig> | null): Form {
  return {
    backgroundUrl: c?.backgroundUrl || "",
    headline: c?.headline || "",
    subtext: c?.subtext || "",
    layout: c?.layout || LOGIN_LAYOUT_DEFAULT,
    showLogo: c?.showLogo ?? true,
    accentOverride: c?.accentOverride || "",
  };
}

export function LoginEditor() {
  const { branding } = useBranding();
  const canEdit = useCan("MOD-70")("edit");
  const readOnly = !canEdit;

  const [state, setState] = React.useState<"loading" | "ready" | "failed">("loading");
  const [saved, setSaved] = React.useState<Form>(EMPTY);
  const [form, setForm] = React.useState<Form>(EMPTY);
  const set = <K extends keyof Form>(k: K, v: Form[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const load = React.useCallback(() => {
    setState("loading");
    fetchLogin()
      .then((c) => {
        const f = formFromLogin(c);
        setSaved(f);
        setForm(f);
        setState("ready");
      })
      .catch(() => setState("failed"));
  }, []);
  React.useEffect(load, [load]);

  const dirty = state === "ready" && JSON.stringify(form) !== JSON.stringify(saved);
  React.useEffect(() => {
    if (dirty) setMsg((m) => (m?.kind === "ok" ? null : m));
  }, [dirty]);
  const leaveEl = useLeaveGuard(dirty && canEdit);

  const accentError = brandingRules.colourError(form.accentOverride);
  const brandName = branding.name || "Praxis LS";
  const inheritedAccent = branding.primary || brandingRules.DEFAULT_PRIMARY;

  async function onSave() {
    if (state !== "ready" || accentError) return;
    setBusy(true);
    setMsg(null);
    // Only what changed: an untouched Accent Override is never sent, so it
    // cannot turn the sign-in page black or pin today's primary (LS-03).
    const patch: Partial<LoginConfig> = {};
    if (form.backgroundUrl !== saved.backgroundUrl) patch.backgroundUrl = form.backgroundUrl || null;
    if (form.headline !== saved.headline) patch.headline = form.headline.trim() || null;
    if (form.subtext !== saved.subtext) patch.subtext = form.subtext.trim() || null;
    if (form.layout !== saved.layout) patch.layout = form.layout;
    if (form.showLogo !== saved.showLogo) patch.showLogo = form.showLogo;
    if (form.accentOverride !== saved.accentOverride) patch.accentOverride = form.accentOverride.trim() || null;
    try {
      const next = formFromLogin(await saveLogin(patch));
      setSaved(next);
      setForm(next);
      setMsg({ kind: "ok", text: tr("Saved. The sign-in screen shows this now.") });
    } catch (err) {
      setMsg({
        kind: "err",
        text:
          err instanceof ApiError && err.status === 403
            ? tr("You need the Settings edit permission.")
            : err instanceof ApiError
              ? err.message
              : tr("Couldn't save. Try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    // Full desktop width (SET-15): the two cards sit side by side from `lg`.
    <section className={pageShell.wide}>
      {leaveEl}
      <div className="sticky top-[calc(var(--strip-top,0px)-1px)] z-20 -mx-4 -mt-4 bg-background px-4 pt-4 md:-mx-6 md:-mt-6 md:px-6 md:pt-6">
        <PageHeader
          eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
          title={tr("Login Screen")}
          description={tr("Configure the signed-out door: no code, no redeploy.")}
          action={
            canEdit && (
              <div className="flex items-center gap-2">
                {dirty && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setForm(saved);
                      setMsg(null);
                    }}
                  >
                    {tr("Discard Changes")}
                  </Button>
                )}
                <Button
                  loading={busy}
                  onClick={onSave}
                  disabled={!dirty || busy || !!accentError || state !== "ready"}
                  title={dirty ? undefined : tr("No unsaved changes")}
                >
                  {busy ? tr("Saving…") : tr("Save Changes")}
                </Button>
              </div>
            )
          }
        />
        {msg && (
          <p
            role={msg.kind === "err" ? "alert" : "status"}
            className={
              msg.kind === "ok"
                ? "-mt-2 mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
                : "-mt-2 mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            }
          >
            {msg.text}
          </p>
        )}
        <HubTabs />
      </div>

      <div className="mt-2">
        <Callout tone="info" title={tr("Same in Test and Live.")}>
          {tr("There is one sign-in page: saving here changes it in both environments.")}
        </Callout>
      </div>

      {state === "loading" ? (
        <p className="mt-6 text-sm text-muted-foreground">{tr("Loading…")}</p>
      ) : state === "failed" ? (
        <div className="mt-4">
          <Callout
            tone="bad"
            title={tr("The saved sign-in screen did not load.")}
            action={
              <Button size="sm" variant="outline" onClick={load}>
                {tr("Try Again")}
              </Button>
            }
          >
            {tr("Nothing can be saved until it loads, so a blank form cannot replace what the sign-in page shows.")}
          </Callout>
        </div>
      ) : (
        <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
          <SettingsCard
            title={tr("Words")}
            desc={tr("Headline and supporting line shown on the sign-in screen.")}
          >
            <div className="flex flex-col gap-4">
              <Field label={trc("Headline", "hero")}>
                <TextArea
                  rows={2}
                  value={form.headline}
                  onChange={(e) => set("headline", e.target.value)}
                  placeholder={defaultLoginHeadline(brandName)}
                  disabled={readOnly}
                />
              </Field>
              <Field label={tr("Subtext")}>
                <TextArea
                  rows={2}
                  value={form.subtext}
                  onChange={(e) => set("subtext", e.target.value)}
                  placeholder={defaultLoginSubtext()}
                  disabled={readOnly}
                />
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard
            title={tr("Layout & Background")}
            desc={tr("How the sign-in screen is composed.")}
          >
            <div className="flex flex-col gap-4">
              <Field label={tr("Layout")}>
                <Segmented
                  value={form.layout}
                  onChange={(v) => set("layout", v)}
                  disabled={readOnly}
                  options={[
                    { value: "centered", label: tr("Centered") },
                    { value: "split", label: tr("Split") },
                  ]}
                />
              </Field>
              <ImageField
                label={tr("Background Image")}
                about={tr("A dark scrim is added automatically. A large landscape picture works best.")}
                value={form.backgroundUrl}
                onChange={(v) => set("backgroundUrl", v)}
                shape="wide"
                // The stored path means nothing to a person (LS-06): Replace and Clear only.
                showUrl={false}
                disabled={readOnly}
                // A photograph, not a brand mark — so it gets the enhancement
                // chain (auto-level, white balance, sharpen) that a logo must
                // never get.
                profile="photo"
                upload={(d, onProgress) =>
                  uploadLoginBackground(d, onProgress).then(
                    (r) => r.backgroundUrl,
                  )
                }
              />
              <Toggle
                checked={form.showLogo}
                onChange={(v) => set("showLogo", v)}
                label={tr("Show Logo")}
                disabled={readOnly}
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <ColorRow
                      label={tr("Accent Override")}
                      about={tr("Optional. Empty means the sign-in page uses your primary colour; the text on it is worked out for you.")}
                      value={form.accentOverride}
                      placeholder={inheritedAccent}
                      onChange={(v) => set("accentOverride", v)}
                      error={accentError ? tr(accentError) : null}
                      disabled={readOnly}
                    />
                  </div>
                  {form.accentOverride && !readOnly && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => set("accentOverride", "")}
                    >
                      {tr("Clear")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </SettingsCard>
        </div>
      )}
    </section>
  );
}

export default LoginEditor;
