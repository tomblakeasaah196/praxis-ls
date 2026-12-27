/**
 * Appearance (white-label). Bound to the real backend contract
 * (`GET/PUT /branding`, branding.service.js): identity, the full colour token
 * set, logo / alt-logo / favicon, typography, corner radius, and theme mode —
 * every field persists. Saving re-applies branding live via the branding
 * context (primary/foreground re-tint immediately through theme.ts).
 *
 * Settings & Admin audit, 15/12/2026:
 *   - ONE LOOK (D2): read and written in LIVE from either environment, and the
 *     screen says "Same in Test and Live".
 *   - Theme Mode is the default for anyone who has not chosen their own (D6).
 *   - Colours and the radius are checked by `@praxis/shared` before Save, the
 *     same rules the API applies (AP-02).
 *   - Save, Discard and the uploads only for a role that holds Settings edit;
 *     everyone else reads (AP-03).
 *   - Leaving with unsaved changes asks first, and Discard Changes goes back to
 *     what is saved (AP-06). A failed read blocks Save (AP-07).
 */
import { Callout } from "@/components/ui/callout";
import { pageShell } from "@/lib/layout";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { useBranding } from "@/app/branding/branding-context";
import { saveBranding, type Branding } from "@/lib/branding";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/checkbox";
import {
  SettingsCard,
  Field,
  Segmented,
  ColorRow,
  ImageField,
} from "@/components/settings/controls";
import { FontPicker } from "@/components/settings/font-picker";
import { fontByValue } from "@/lib/fonts";
import { useFieldHighlight } from "@/lib/use-url-tab";
import { useCan } from "@/lib/route-access";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { useTooSmall } from "@/lib/use-image-size";
import { MIN_SOURCE_PX } from "./pwa/validation";
import { InfoHint } from "@/components/ui/info-hint";
import { PrintedLogoList } from "@/components/printed-logo";
import { branding as brandingRules, paperSubjects } from "@shared";

/**
 * `fallback` is what the app ACTUALLY renders when a token is unset — the values
 * in index.css. It is shown as the placeholder and in the swatch, never put in
 * the field, so an untouched field saves as "not set" rather than as a copy of
 * the default. `label` is a name a person reads, not the CSS token (AP-04).
 */
const COLORS: {
  key: keyof Branding;
  label: string;
  fallback: string;
  about?: string;
}[] = [
  { key: "primary", label: "Primary", fallback: brandingRules.DEFAULT_PRIMARY },
  {
    key: "primaryForeground",
    label: "Text on Primary",
    fallback: "#FFFFFF",
    about: "Leave it empty and the app picks black or white, whichever reads better on your primary.",
  },
  { key: "secondary", label: "Secondary", fallback: "#1C9BD7" },
  { key: "accent", label: "Accent", fallback: "#1C9BD7" },
  { key: "accentDeep", label: "Accent Deep", fallback: "#0C4A7A" },
  {
    key: "accentGlow",
    label: "Accent Glow",
    fallback: "#34AAE2",
    about: "Used in email signatures only. The app itself does not use it.",
  },
  { key: "info", label: "Info", fallback: "#1884C4" },
  { key: "success", label: "Success", fallback: "#2E9B5B" },
  { key: "warn", label: "Warning", fallback: "#B08018" },
  { key: "danger", label: "Danger", fallback: "#C0392B" },
];

type Form = {
  name: string;
  theme: "dark" | "light";
  colors: Record<string, string>;
  logoUrl: string;
  logoAltUrl: string;
  faviconUrl: string;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  radius: string;
  subjectStyle: paperSubjects.Style;
};

/** The three ways an email about a paper may name it (LAN-04), the default first. */
const SUBJECT_STYLES: { value: paperSubjects.Style; label: string }[] = [
  { value: "SLASHES", label: "Slashes" },
  { value: "SENTENCE", label: "Sentence" },
  { value: "ACTION_FIRST", label: "Action First" },
];

/** The saved look in the form's shape. The name is the tenant's own only:
 *  the slug fallback is never put in the field to be saved back (AP-11). */
export function formFrom(b: Branding): Form {
  const colors: Record<string, string> = {};
  for (const { key } of COLORS) colors[key] = (b[key] as string | null) || "";
  return {
    name: b.nameIsSet === false ? "" : b.name || "",
    theme: b.theme || "dark",
    colors,
    logoUrl: b.logoUrl || "",
    logoAltUrl: b.logoAltUrl || "",
    faviconUrl: b.faviconUrl || "",
    fontDisplay: b.fontDisplay || "",
    fontBody: b.fontBody || "",
    fontMono: b.fontMono || "",
    radius: b.radius || "",
    subjectStyle: paperSubjects.subjectStyle(b.emailSubjectStyle),
  };
}

export function AppearancePage() {
  const { branding, setBranding, ready, brandingFailed, reload } = useBranding();
  const canEdit = useCan("MOD-70")("edit");
  const readOnly = !canEdit;
  useFieldHighlight();

  const [form, setForm] = React.useState<Form>(() => formFrom(branding));
  const set = <K extends keyof Form>(k: K, v: Form[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const setColor = (k: string, v: string) =>
    setForm((f) => ({ ...f, colors: { ...f.colors, [k]: v } }));

  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  // The form is seeded from `branding` at mount. On a hard reload this
  // component can mount BEFORE the public GET /branding resolves, so it captures
  // the defaults. Re-seed once, when branding becomes ready, so the fields hold
  // the tenant's saved values. Guarded so a later edit is never clobbered.
  const syncedRef = React.useRef(false);
  React.useEffect(() => {
    if (!ready || syncedRef.current) return;
    syncedRef.current = true;
    setForm(formFrom(branding));
  }, [ready, branding]);

  // Save is enabled only when the form differs from what is saved, so an
  // accidental tap cannot re-post the same values. `branding` is replaced by
  // the saved row on success, so a save re-baselines by itself.
  const saved = React.useMemo(() => JSON.stringify(formFrom(branding)), [branding]);
  const dirty = ready && JSON.stringify(form) !== saved;
  React.useEffect(() => {
    if (dirty) setMsg((m) => (m?.kind === "ok" ? null : m));
  }, [dirty]);

  // Inline errors from the shared rules (AP-02): the API refuses the same.
  const colorErrors: Record<string, string | null> = {};
  for (const { key } of COLORS)
    colorErrors[key] = brandingRules.colourError(form.colors[key]);
  const radiusError = brandingRules.lengthError(form.radius);
  const invalid =
    !!radiusError || Object.values(colorErrors).some((e) => e !== null);

  // The icon of the browser tab, of the website in a search, and of the
  // installed app where no other is set. Chrome asks for 512 pixels, and a
  // 500 pixel one was stored without a word (PPL-15).
  const smallIcon = useTooSmall(form.faviconUrl, MIN_SOURCE_PX);

  const leaveEl = useLeaveGuard(dirty && canEdit);

  const primary = form.colors.primary || brandingRules.DEFAULT_PRIMARY;
  const saveBlocked = brandingFailed || invalid;

  async function onSave() {
    if (saveBlocked) return;
    setBusy(true);
    setMsg(null);
    const patch: Partial<Branding> = {
      name: form.name.trim() || null,
      theme: form.theme,
      logoUrl: form.logoUrl || null,
      logoAltUrl: form.logoAltUrl || null,
      faviconUrl: form.faviconUrl || null,
      fontDisplay: form.fontDisplay || null,
      fontBody: form.fontBody || null,
      fontMono: form.fontMono || null,
      radius: form.radius.trim() || null,
      emailSubjectStyle: form.subjectStyle,
    };
    const colorPatch = patch as Record<string, string | null>;
    for (const { key } of COLORS)
      colorPatch[key] = form.colors[key].trim() || null;
    try {
      const next = await saveBranding(patch);
      setBranding(next); // re-tints this session at once
      setForm(formFrom(next));
      setMsg({
        kind: "ok",
        text: tr("Saved. Other people see it the next time they open the app."),
      });
    } catch (err) {
      setMsg({
        kind: "err",
        text:
          err instanceof ApiError && err.status === 403
            ? tr("You need the Settings edit permission to change branding.")
            : err instanceof ApiError
              ? err.message
              : tr("Couldn't save. Try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  function onDiscard() {
    setForm(formFrom(branding));
    setMsg(null);
  }

  return (
    /*
     * WIDE PAGE, NARROW MEASURE (SET-14): the controls keep a readable width on
     * the left and the live preview holds the right, sticky, so a colour change
     * is seen without scrolling. Same composition as My Appearance and App &
     * PWA. Below `lg` the preview stacks under the controls.
     */
    <section className={pageShell.wide}>
      {leaveEl}
      {/* The header IS the save bar: Save sits at the right of the title and
          the whole strip sticks to the top of <main> (the app's scroll
          container). Negative margins bleed the opaque strip over <main>'s
          padding so content scrolls cleanly underneath. */}
      <div className="sticky top-[calc(var(--strip-top,0px)-1px)] z-20 -mx-4 -mt-4 bg-background px-4 pt-4 md:-mx-6 md:-mt-6 md:px-6 md:pt-6">
        <PageHeader
          eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
          title={tr("Appearance")}
          description={tr("White-label the workspace: identity, colours, logos, type. Changes apply on save.")}
          action={
            canEdit && (
              <div className="flex items-center gap-2">
                {dirty && (
                  <Button variant="ghost" onClick={onDiscard} disabled={busy}>
                    {tr("Discard Changes")}
                  </Button>
                )}
                <Button
                  loading={busy}
                  onClick={onSave}
                  disabled={!dirty || busy || saveBlocked}
                  title={
                    brandingFailed
                      ? tr("The saved look did not load")
                      : invalid
                        ? tr("Fix the highlighted fields first")
                        : dirty
                          ? undefined
                          : tr("No unsaved changes")
                  }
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

      <div className="mt-2 flex flex-col gap-3">
        {/* One look for both environments (D2). Said here, unprompted, because
            the TEST banner above says changes do not affect live operations. */}
        <Callout tone="info" title={tr("Same in Test and Live.")}>
          {tr("The company has one look: saving here changes it in both environments.")}
        </Callout>
        {brandingFailed && (
          <Callout
            tone="bad"
            title={tr("The saved look did not load.")}
            action={
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                {tr("Try Again")}
              </Button>
            }
          >
            {tr("Saving is off so the defaults shown here cannot replace your real look.")}
          </Callout>
        )}
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <SettingsCard
            title={tr("Identity")}
            desc={tr("Shown across the app and on the login screen.")}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Display Name")}>
                <Input
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder={tr("Your Company")}
                  disabled={readOnly}
                />
              </Field>
              <Field
                label={tr("Theme Mode")}
                about={tr("The default for everyone who has not picked their own under My Appearance. People who picked keep their choice.")}
              >
                <Segmented
                  value={form.theme}
                  onChange={(v) => set("theme", v)}
                  disabled={readOnly}
                  options={[
                    { value: "dark", label: tr("Dark") },
                    { value: "light", label: tr("Light") },
                  ]}
                />
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard
            title={tr("Colours")}
            desc={tr("The brand token set.")}
            notice={
              /* @prose:keep says who sees a save, and when. */
              <Callout tone="warn">
                {tr("Saving changes the look for everyone. Other people see it the next time they open the app.")}
              </Callout>
            }
          >
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {COLORS.map(({ key, label, fallback, about }) => (
                <ColorRow
                  key={key}
                  label={trc(label, "feminine")}
                  about={about ? tr(about) : undefined}
                  value={form.colors[key]}
                  placeholder={fallback}
                  onChange={(v) => setColor(key, v)}
                  error={colorErrors[key] ? tr(colorErrors[key]!) : null}
                  disabled={readOnly}
                />
              ))}
            </div>
          </SettingsCard>

          <SettingsCard
            title={tr("Logos & Favicon")}
            action={
              /* The format note and where the home-screen icon lives (AP-09):
                 behind the ⓘ, a sibling of the heading. */
              <InfoHint label={tr("About Logos & Favicon")}>
                <>
                  {tr("Transparent PNG or WebP recommended, 512 KB at most.")}{" "}
                  {tr("Installing the app on a phone or desktop uses a separate square icon:")}{" "}
                  <AccessLink
                    to="/settings/pwa"
                    className="font-medium text-primary-ink hover:underline"
                  >
                    {tr("App & PWA")}
                  </AccessLink>
                  . {tr("Left unset, it uses the logo here.")}
                </>
              </InfoHint>
            }
          >
            <div className="grid gap-4 sm:grid-cols-3">
              {/* `data-field="logo"`: a signature reporting "no logo" links
                straight here rather than to the top of Appearance. */}
              <div data-field="logo">
                <ImageField
                  label={tr("Logo")}
                  value={form.logoUrl}
                  onChange={(v) => set("logoUrl", v)}
                  field="logo"
                  disabled={readOnly}
                />
              </div>
              <ImageField
                label={tr("Alt Logo")}
                about={tr("Shown instead of the logo in the dark theme: the sidebar, the sign-in page, the website footer and the client portal.")}
                value={form.logoAltUrl}
                onChange={(v) => set("logoAltUrl", v)}
                field="logoAlt"
                disabled={readOnly}
              />
              <ImageField
                label={tr("Favicon")}
                value={form.faviconUrl}
                onChange={(v) => set("faviconUrl", v)}
                shape="square"
                field="favicon"
                minimumWidth={MIN_SOURCE_PX}
                minimumHeight={MIN_SOURCE_PX}
                warning={
                  smallIcon
                    ? tv("Too small: this picture is {{width}} by {{height}} pixels. Load a larger one.", smallIcon)
                    : null
                }
                disabled={readOnly}
              />
            </div>
            {/* LAN-05: a company with its own logo does not print the one above.
                The SAVED logo, not the draft: that is what the papers print. */}
            <PrintedLogoList mainLogo={branding.logoUrl} />
          </SettingsCard>

          <SettingsCard
            title={tr("Typography & Shape")}
            desc={tr("Fifteen self-hosted families, so every user renders exactly what you pick. Each can override it for themselves under My Appearance.")}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Display Font")}>
                <FontPicker
                  slot="display"
                  value={form.fontDisplay}
                  onChange={(v) => set("fontDisplay", v)}
                  disabled={readOnly}
                  aria-label={tr("Display font")}
                />
              </Field>
              <Field label={tr("Body Font")}>
                <FontPicker
                  slot="body"
                  value={form.fontBody}
                  onChange={(v) => set("fontBody", v)}
                  disabled={readOnly}
                  aria-label={tr("Body font")}
                />
              </Field>
              <Field label={tr("Mono Font")}>
                <FontPicker
                  slot="mono"
                  value={form.fontMono}
                  onChange={(v) => set("fontMono", v)}
                  disabled={readOnly}
                  aria-label={tr("Mono font")}
                />
              </Field>
              <div className="flex flex-col gap-1">
                <Field label={tr("Corner Radius")}>
                  <Input
                    value={form.radius}
                    onChange={(e) => set("radius", e.target.value)}
                    placeholder="12px"
                    disabled={readOnly}
                    aria-invalid={radiusError ? true : undefined}
                  />
                </Field>
                {radiusError && (
                  <p role="alert" className="text-xs text-destructive">
                    {tr(radiusError)}
                  </p>
                )}
              </div>
            </div>
          </SettingsCard>

          <SettingsCard
            title={tr("Email Subjects")}
            desc={tr("How the subject reads on every email that carries a paper or asks for a signature.")}
          >
            <div data-field="email_subjects">
              <RadioGroup
                aria-label={tr("Email Subjects")}
                value={form.subjectStyle}
                onValueChange={(v) => set("subjectStyle", paperSubjects.subjectStyle(v))}
                disabled={readOnly}
                options={SUBJECT_STYLES.map(({ value, label }) => ({
                  value,
                  label: tr(label),
                  hint: paperSubjects.paperSubject({
                    paper: tr("Transit order"),
                    number: "ABC-TRO-2027-0001",
                    ask: "SIGN",
                    language: screenLang(),
                    style: value,
                  }),
                }))}
              />
            </div>
          </SettingsCard>
        </div>

        <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <SettingsCard title={tr("Preview")}>
            {(() => {
              // An invalid value previews as its default, as the app would paint it.
              const c = (k: string, fb: string) =>
                brandingRules.isColour(form.colors[k]) ? form.colors[k] : fb;
              const pvPrimary = brandingRules.isColour(primary)
                ? primary
                : brandingRules.DEFAULT_PRIMARY;
              const radiusVal = radiusError ? "12px" : form.radius || "12px";
              const isDark = form.theme === "dark";
              const pv = {
                "--pv-primary": pvPrimary,
                "--pv-primary-fg": c("primaryForeground", "#ffffff"),
                "--pv-secondary": c("secondary", "#1c9bd7"),
                "--pv-accent": c("accent", "#1c9bd7"),
                "--pv-info": c("info", "#1884c4"),
                "--pv-success": c("success", "#2e9b5b"),
                "--pv-warn": c("warn", "#b08018"),
                "--pv-danger": c("danger", "#c0392b"),
                borderRadius: radiusVal,
                fontFamily: form.fontBody || "inherit",
                color: isDark ? "#e5e7eb" : "#0f172a",
                background: isDark ? "#0b1220" : "#ffffff",
                borderColor: isDark
                  ? "rgba(255,255,255,0.12)"
                  : "rgba(0,0,0,0.1)",
              } as React.CSSProperties;
              const pill = (label: string, v: string) => (
                <span
                  key={label}
                  className="px-2 py-0.5 text-[11px] font-semibold"
                  style={{ borderRadius: 999, background: `${v}22`, color: v }}
                >
                  {label}
                </span>
              );
              const logo = (isDark && form.logoAltUrl) || form.logoUrl;
              const shownName = form.name || tr("Your Company");
              return (
                <div className="space-y-4 border p-4" style={pv}>
                  {/* Top bar: logo/avatar + name + primary/secondary actions */}
                  <div className="flex items-center gap-3">
                    {logo ? (
                      <img
                        src={logo}
                        alt=""
                        className="h-10 w-auto"
                        style={{ borderRadius: radiusVal }}
                      />
                    ) : (
                      <span
                        className="flex h-10 w-10 items-center justify-center text-lg font-semibold"
                        style={{
                          background: pvPrimary,
                          color: "var(--pv-primary-fg)" as string,
                          borderRadius: radiusVal,
                          fontFamily: form.fontDisplay || "inherit",
                        }}
                      >
                        {shownName.charAt(0)}
                      </span>
                    )}
                    <div
                      className="flex-1 text-lg font-semibold"
                      style={{ fontFamily: form.fontDisplay || "inherit" }}
                    >
                      {shownName}
                    </div>
                    <span
                      className="px-3 py-1.5 text-sm font-semibold"
                      style={{
                        background: pvPrimary,
                        color: "var(--pv-primary-fg)" as string,
                        borderRadius: radiusVal,
                      }}
                    >
                      {tr("Primary")}
                    </span>
                    <span
                      className="px-3 py-1.5 text-sm font-semibold"
                      style={{
                        background: "var(--pv-secondary)" as string,
                        color: "#fff",
                        borderRadius: radiusVal,
                      }}
                    >
                      {tr("Secondary")}
                    </span>
                  </div>

                  {/* Typography samples */}
                  <div className="space-y-1">
                    <div
                      className="text-base font-semibold"
                      style={{ fontFamily: form.fontDisplay || "inherit" }}
                    >
                      {tr("Display heading:")}{" "}
                      {fontByValue(form.fontDisplay)?.name ??
                        (form.fontDisplay ? tr("custom") : tr("default"))}
                    </div>
                    <p
                      className="text-sm opacity-80"
                      style={{ fontFamily: form.fontBody || "inherit" }}
                    >
                      {tr("Body text in")}{" "}
                      {fontByValue(form.fontBody)?.name ??
                        (form.fontBody ? tr("a custom font") : tr("the default font"))}
                      . {tr("The quick brown fox clears customs at Douala.")}
                    </p>
                    <code
                      className="text-xs opacity-80"
                      style={{ fontFamily: form.fontMono || "monospace" }}
                    >
                      {/* @french:keep a sample number, as on any invoice */}
                      INV-2026-0142 · {num(12000000)} XAF
                    </code>
                  </div>

                  {/* Status tokens */}
                  <div className="flex flex-wrap gap-1.5">
                    {pill(tr("Info"), c("info", "#1884c4"))}
                    {pill(tr("Success"), c("success", "#2e9b5b"))}
                    {pill(tr("Warning"), c("warn", "#b08018"))}
                    {pill(tr("Danger"), c("danger", "#c0392b"))}
                    <span
                      className="px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        borderRadius: 999,
                        background: "var(--pv-accent)" as string,
                        color: "#fff",
                      }}
                    >
                      {tr("Accent")}
                    </span>
                  </div>

                  {/* A card using the radius + accent edge */}
                  <div
                    className="p-3 text-sm"
                    style={{
                      borderRadius: radiusVal,
                      // @french:keep a CSS value
                      borderLeft: `3px solid ${c("accent", "#1c9bd7")}`,
                      background: isDark
                        ? "rgba(255,255,255,0.04)"
                        : "rgba(0,0,0,0.03)",
                    }}
                  >
                    {tr("Card surface")} · {radiusVal} · {isDark ? tr("Dark") : tr("Light")}
                  </div>
                </div>
              );
            })()}
          </SettingsCard>
        </div>
      </div>
    </section>
  );
}

export default AppearancePage;
