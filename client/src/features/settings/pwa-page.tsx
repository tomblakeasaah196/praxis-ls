/**
 * App & PWA — the tenant's INSTALLED app.
 *
 * Appearance (settings/appearance-page.tsx) governs how the product looks once
 * you are inside it. This screen governs what it is when it leaves the browser:
 * the icon the operating system puts on a home screen, the name under it, the
 * screen that shows while it starts, and the wording of the install, offline and
 * update prompts. They are separate screens because they are separate jobs — the
 * wide wordmark that belongs in a sidebar is almost never the right thing to
 * crop into a circle — and because everything here has a manifest-shaped
 * consequence that the in-app token layer does not.
 *
 * NOTHING IS REQUIRED. Every field inherits: an unset name falls back to the
 * brand name, an unset colour to the brand primary, an unset icon to the brand
 * logo. Text inputs show what they inherit as their placeholder, so "empty"
 * always reads as "same as the brand" rather than as "missing". That is what
 * makes this screen safe to open and close without changing anything.
 *
 * TENANT ISOLATION. Everything here writes to this tenant's own `setting` rows
 * and this tenant's own `tenant_<slug>/` storage namespace, and the manifest is
 * served per origin from the Host header (src/routes/pwa.js). There is no
 * cross-tenant read path to get wrong: one workspace cannot address, fetch or
 * render another's icon.
 */
import { pageShell } from "@/lib/layout";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Callout } from "@/components/ui/callout";
// Two `Field`s, on purpose. `FormField` (ui/modal) is the one that ASSOCIATES a
// label with a single control — id, htmlFor, aria-describedby — and every plain
// input here uses it. `Field` (settings/controls) is a visual label for a GROUP
// of controls, like a colour swatch next to a reset button; those carry their
// own aria-labels because a group has no single control to point a label at.
import { Field as FormField } from "@/components/ui/modal";
import {
  SettingsCard,
  Field,
  Segmented,
  Toggle,
  Slider,
  ImageField,
} from "@/components/settings/controls";
import { useBranding } from "@/app/branding/branding-context";
import { ApiError } from "@/lib/api-client";
import {
  brandSource,
  effectivePwa,
  savePwaConfig,
  uploadAppIcon,
  uploadTitlebarImage,
  EMPTY_PWA_CONFIG,
  PWA_RANGES,
  type PwaConfig,
  type EffectivePwa,
} from "@/lib/pwa-config";
import { cn } from "@/lib/cn";
import { useCan } from "@/lib/route-access";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import {
  AppIcon,
  HomeScreenPreview,
  MaskRow,
  MaskLegend,
  TitleBarPreview,
  TitleBarStatus,
} from "./pwa/previews";
import { SplashPreview } from "./pwa/splash-preview";
import {
  iconWarnings,
  splashWarnings,
  manifestWarnings,
  type PwaWarning,
  type SourceMeta,
} from "./pwa/validation";

// @prose:keep tab labels are chrome; their values are not URLs (local state).
const TABS = [
  { value: "icon", label: "Icon" },
  { value: "identity", label: "Identity" },
  { value: "titlebar", label: "Title Bar" },
  { value: "splash", label: "Splash" },
  { value: "install", label: "Install" },
  { value: "offline", label: "Offline" },
];

const SPLASH_PRESETS: {
  value: NonNullable<PwaConfig["splashPreset"]>;
  label: string;
  desc: string;
}[] = [
  { value: "none", label: "None", desc: "Static. The mark simply appears." },
  {
    value: "fade",
    label: "Fade",
    desc: "A short rise and fade-in. The quiet default.",
  },
  {
    value: "pulse",
    label: "Pulse",
    desc: "The mark breathes while the app loads.",
  },
  {
    value: "shimmer",
    label: "Shimmer",
    desc: "A light sweep crosses the mark.",
  },
  {
    value: "ring",
    label: "Ring",
    desc: "A brand-coloured arc orbits the mark.",
  },
  {
    value: "mesh",
    label: "Mesh",
    desc: "Soft brand blooms drift behind a still mark.",
  },
];

/** Two-column editor: controls, and the evidence for them. The preview column
 *  sticks so it stays in view while the sliders are being worked. */
function Split({
  children,
  preview,
  readOnly = false,
}: {
  children: React.ReactNode;
  preview: React.ReactNode;
  /** A role without Settings edit reads every control and changes none (PW-01). */
  readOnly?: boolean;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <fieldset
        disabled={readOnly}
        className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
      >
        {children}
      </fieldset>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <div className="lux-card flex flex-col items-center gap-4 p-5">
          {preview}
        </div>
      </div>
    </div>
  );
}

function Warnings({ items }: { items: PwaWarning[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {items.map((w) => (
        <Callout
          key={w.id}
          tone={w.tone === "warn" ? "warn" : "info"}
          title={w.title}
        >
          {w.detail}
        </Callout>
      ))}
    </div>
  );
}

/** The choices, and the names the Identity preview repeats. */
const displayModes = (): { value: EffectivePwa["display"]; label: string }[] => [
  { value: "standalone", label: trc("Standalone", "window") },
  { value: "fullscreen", label: tr("Full Screen") },
  { value: "minimal-ui", label: tr("Minimal UI") },
  { value: "browser", label: trc("Browser", "window") },
];
const orientations = (): { value: EffectivePwa["orientation"]; label: string }[] => [
  { value: "any", label: trc("Any", "orientation") },
  { value: "portrait", label: tr("Portrait") },
  { value: "landscape", label: tr("Landscape") },
];

/** "20%", and "20 %" in French, which sets the sign apart. */
const percentSign = () => (screenLang() === "fr" ? "\u202f%" : "%");

export function PwaPage() {
  const { branding, ready, pwaConfig, setPwaConfig, pwaFailed, reload } =
    useBranding();
  const canEdit = useCan("MOD-70")("edit");
  const readOnly = !canEdit;
  const [tab, setTab] = React.useState("icon");
  const [draft, setDraft] = React.useState<PwaConfig>(pwaConfig);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [safeZone, setSafeZone] = React.useState(true);
  const [source, setSource] = React.useState<SourceMeta>(null);

  // Re-seed once the public fetch lands — this screen can mount before it does,
  // and a form seeded from the pre-fetch defaults would save those defaults over
  // the tenant's real configuration on the first click. Same guard as Appearance.
  const syncedRef = React.useRef(false);
  React.useEffect(() => {
    if (!ready || syncedRef.current) return;
    syncedRef.current = true;
    setDraft(pwaConfig);
  }, [ready, pwaConfig]);

  // Everything below previews from the SAME resolver the API renders from, so
  // what is on screen is what the device will get.
  const cfg: EffectivePwa = React.useMemo(
    () => effectivePwa(draft, brandSource(branding)),
    [draft, branding],
  );

  // Measure the source image so the checks can talk about real pixels ("it's
  // 400×120") instead of generalities. Runs for a pasted URL too, not just an
  // upload — the field accepts both.
  React.useEffect(() => {
    if (!cfg.iconUrl) return setSource(null);
    let live = true;
    const img = new Image();
    img.onload = () =>
      live && setSource({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => live && setSource(null);
    img.src = cfg.iconUrl;
    return () => {
      live = false;
    };
  }, [cfg.iconUrl]);

  const set = <K extends keyof PwaConfig>(key: K, value: PwaConfig[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  /** Sliders are always concrete — the editor shows the inherited value and the
   *  tenant moves it, so there is no "unset" state to preserve. */
  const num = (key: keyof PwaConfig, current: number) => ({
    value: current,
    onChange: (v: number) => set(key, v as PwaConfig[typeof key]),
    min: PWA_RANGES[key]?.[0] ?? 0,
    max: PWA_RANGES[key]?.[1] ?? 100,
  });
  /** Text fields store null for empty, which is what "inherit" means. */
  const text = (key: keyof PwaConfig) => ({
    value: (draft[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(key, (e.target.value || null) as PwaConfig[typeof key]),
  });

  // Appearance's pattern (PW-06): Save Changes only when something changed, and
  // a "Saved" note that goes the moment the form is edited again.
  const dirty =
    ready &&
    JSON.stringify({ ...EMPTY_PWA_CONFIG, ...draft }) !==
      JSON.stringify({ ...EMPTY_PWA_CONFIG, ...pwaConfig });
  React.useEffect(() => {
    if (dirty) setMsg((m) => (m?.kind === "ok" ? null : m));
  }, [dirty]);
  const leaveEl = useLeaveGuard(dirty && canEdit);

  // Not memoised: their sentences follow the reader's language.
  const iconIssues = iconWarnings(cfg, source);
  const splashIssues = splashWarnings(cfg);
  const manifestIssues = manifestWarnings(cfg);

  async function onSave() {
    // A failed read leaves the defaults in the form; saving them would replace
    // the real design (PW-03).
    if (pwaFailed) return;
    setBusy(true);
    setMsg(null);
    try {
      const saved = await savePwaConfig(draft);
      setPwaConfig(saved);
      setDraft(saved);
      setMsg({
        kind: "ok",
        // Desktop Chrome and Edge keep the icon from install time (PW-02).
        text: tr("Saved. New installs and phones pick this up on their own. A desktop install keeps its old icon until it is reinstalled once."),
      });
    } catch (err) {
      setMsg({
        kind: "err",
        text:
          err instanceof ApiError && err.status === 403
            ? tr("You need the Settings edit permission to change the app design.")
            : err instanceof ApiError
              ? err.message
              : tr("Couldn't save. Try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  const iconPanel = (
    <Split
      readOnly={readOnly}
      preview={
        <>
          <MaskRow cfg={cfg} safeZone={safeZone} />
          <MaskLegend />
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={safeZone}
              onChange={(e) => setSafeZone(e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            {tr("Show the Maskable Safe Zone")}
          </label>
          <HomeScreenPreview cfg={cfg} mask="circle" />
        </>
      }
    >
      <SettingsCard
        title={tr("Source Image")}
        desc={tr("A square PNG or SVG, at least 512×512. This is the mark the operating system puts on a home screen: it does not have to be your sidebar logo, and usually shouldn't be.")}
      >
        <div className="flex flex-col gap-4">
          <ImageField
            label={tr("App Icon")}
            disabled={readOnly}
            value={draft.iconUrl || ""}
            onChange={(url) => set("iconUrl", url || null)}
            shape="square"
            maxBytes={2_000_000}
            minimumWidth={512}
            minimumHeight={512}
            // Profile defaults to "brand": the icon pipeline derives every
            // PWA/apple-touch PNG from this master, so a colour shift here
            // would propagate to every installed home-screen icon.
            upload={async (dataUrl, onProgress) =>
              (await uploadAppIcon(dataUrl, onProgress)).iconUrl
            }
            about={
              draft.iconUrl
                ? undefined
                : branding.logoUrl
                  ? tr("Not set: your brand logo is used.")
                  : tr("Not set, and neither is the brand logo, so a letter mark is used.")
            }
          />
          <Warnings items={iconIssues} />
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Framing")}
        desc={tr("How the artwork sits inside the tile. The safe-zone padding applies to the maskable variant: the one Android crops.")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Slider
            label={tr("Zoom")}
            unit={percentSign()}
            step={1}
            {...num("iconZoom", cfg.iconZoom)}
          />
          <Slider
            label={tr("Safe-Zone Padding")}
            unit={percentSign()}
            {...num("maskablePadding", cfg.maskablePadding)}
            about={tr("20% is the platform recommendation.")}
          />
          <Slider
            label={tr("Nudge Left or Right")}
            unit={percentSign()}
            {...num("iconOffsetX", cfg.iconOffsetX)}
          />
          <Slider
            label={tr("Nudge Up or Down")}
            unit={percentSign()}
            {...num("iconOffsetY", cfg.iconOffsetY)}
          />
          <Slider
            label={tr("Padding (Plain Icon)")}
            unit={percentSign()}
            {...num("iconPadding", cfg.iconPadding)}
            about={tr("Used where the icon isn't cropped: iOS, desktop, the install dialog.")}
          />
          <Slider
            label={tr("Corner Rounding (Plain Icon)")}
            unit={percentSign()}
            {...num("iconRadius", cfg.iconRadius)}
            about={tr("Ignored on the maskable variant: the launcher supplies the shape.")}
          />
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Backgrounds")}
        desc={tr("What sits behind the artwork in each variant.")}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={tr("Plain Icon Background")}>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={tr("Plain icon background colour")}
                value={
                  cfg.iconBackground === "transparent"
                    ? "#ffffff"
                    : cfg.iconBackground
                }
                onChange={(e) => set("iconBackground", e.target.value)}
                className="h-8 w-8 flex-none cursor-pointer rounded border bg-transparent p-0.5"
              />
              <Button
                type="button"
                variant={
                  cfg.iconBackground === "transparent" ? "default" : "outline"
                }
                size="sm"
                onClick={() =>
                  set(
                    "iconBackground",
                    cfg.iconBackground === "transparent"
                      ? "#ffffff"
                      : "transparent",
                  )
                }
              >
                {tr("Transparent")}
              </Button>
            </div>
          </Field>
          <Field
            label={tr("Maskable Background")}
            about={tr("Always opaque: a transparent maskable icon shows the wallpaper through the crop.")}
          >
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={tr("Maskable icon background colour")}
                value={cfg.maskableBackground}
                onChange={(e) => set("maskableBackground", e.target.value)}
                className="h-8 w-8 flex-none cursor-pointer rounded border bg-transparent p-0.5"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set("maskableBackground", null)}
              >
                {tr("Use Brand Colour")}
              </Button>
            </div>
          </Field>
        </div>
      </SettingsCard>
    </Split>
  );

  const identityPanel = (
    <Split
      readOnly={readOnly}
      preview={
        <>
          <AppIcon cfg={cfg} size={84} />
          <div className="text-center">
            <p className="font-display text-base">{cfg.name}</p>
            <p className="micro mt-0.5">{tv("Home screen label: {{name}}", { name: cfg.shortName })}</p>
          </div>
          <dl className="w-full space-y-1 text-xs">
            {[
              [tr("Display Mode"), displayModes().find((o) => o.value === cfg.display)?.label],
              [tr("Orientation"), orientations().find((o) => o.value === cfg.orientation)?.label],
              [tr("Theme Colour"), cfg.themeColor],
              [tr("Launch Background"), cfg.backgroundColor],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </>
      }
    >
      <SettingsCard
        title={tr("Names")}
        desc={tr("What the install dialog, the home-screen label and the app switcher show.")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={tr("App Name")}>
            <Input
              {...text("appName")}
              placeholder={branding.name || "Praxis LS"}
              maxLength={60}
            />
          </FormField>
          <FormField label={tr("Short Name")}>
            <Input
              {...text("shortName")}
              placeholder={cfg.name.slice(0, 12)}
              maxLength={12}
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label={tr("Description")}>
              <Textarea
                {...text("description")}
                placeholder={cfg.description}
                rows={2}
                maxLength={300}
              />
            </FormField>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard title={tr("Window")} desc={tr("How the installed app opens.")}>
        <div className="flex flex-col gap-4">
          <FormField label={tr("Display Mode")}>
            <Segmented
              value={cfg.display}
              onChange={(v) => set("display", v)}
              options={displayModes()}
            />
          </FormField>
          <FormField label={tr("Orientation")}>
            <Segmented
              value={cfg.orientation}
              onChange={(v) => set("orientation", v)}
              options={orientations()}
            />
          </FormField>
          <Warnings items={manifestIssues} />
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Colours")}
        desc={tr("The system chrome around the app, and the plate the operating system paints while it launches.")}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={tr("Theme Colour")}
            about={tr("Paints the desktop title bar and the Android status bar. Your brand colour is bold there; matching the app background makes the window look continuous instead.")}
          >
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={tr("Theme Colour")}
                value={cfg.themeColor}
                onChange={(e) => set("themeColor", e.target.value)}
                className="h-8 w-8 flex-none cursor-pointer rounded border bg-transparent p-0.5"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set("themeColor", null)}
              >
                {tr("Use Brand Colour")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set("themeColor", cfg.backgroundColor)}
              >
                {tr("Match App")}
              </Button>
            </div>
          </Field>
          <Field
            label={tr("Launch Background")}
            about={tr("Painted by the operating system before any of your code runs, so it should match the splash background.")}
          >
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={tr("Launch background colour")}
                value={cfg.backgroundColor}
                onChange={(e) => set("backgroundColor", e.target.value)}
                className="h-8 w-8 flex-none cursor-pointer rounded border bg-transparent p-0.5"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set("backgroundColor", null)}
              >
                {tr("Follow Theme")}
              </Button>
            </div>
          </Field>
        </div>
      </SettingsCard>
    </Split>
  );

  const splashPanel = (
    <Split readOnly={readOnly} preview={<SplashPreview cfg={cfg} />}>
      <SettingsCard
        title={tr("Launch Screen")}
        desc={tr("Shown while the app starts. The operating system paints a still plate first (that's the launch background); this is what your app draws over it.")}
      >
        <div className="flex flex-col gap-4">
          <Toggle
            checked={cfg.splashEnabled}
            onChange={(v) => set("splashEnabled", v)}
            label={tr("Show a Branded Launch Screen")}
          />
          <Warnings items={splashIssues} />
        </div>
      </SettingsCard>

      {cfg.splashEnabled && (
        <>
          <SettingsCard
            title={tr("Animation")}
            desc={tr("Every preset falls back to its still composition for anyone whose device asks for reduced motion.")}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {SPLASH_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => set("splashPreset", p.value)}
                  aria-pressed={cfg.splashPreset === p.value}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors hover:bg-accent/40",
                    cfg.splashPreset === p.value &&
                      "border-primary bg-accent/50",
                  )}
                >
                  <span className="block text-sm font-semibold text-foreground">
                    {p.value === "none" ? trc("None", "animation") : tr(p.label)}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {tr(p.desc)}
                  </span>
                </button>
              ))}
            </div>
          </SettingsCard>

          <SettingsCard
            title={tr("Content")}
            desc={tr("What appears on the launch screen, and for how long.")}
          >
            <div className="flex flex-col gap-4">
              <FormField label={tr("Tagline")}>
                <Input
                  {...text("splashTagline")}
                  placeholder={tr(cfg.splashTagline)}
                  maxLength={60}
                />
              </FormField>
              <Field
                label={trc("Background", "splash")}
                about={tr("Text colour is chosen automatically for contrast.")}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={tr("Splash background colour")}
                    value={cfg.splashBackground}
                    onChange={(e) => set("splashBackground", e.target.value)}
                    className="h-8 w-8 flex-none cursor-pointer rounded border bg-transparent p-0.5"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => set("splashBackground", null)}
                  >
                    {tr("Reset")}
                  </Button>
                </div>
              </Field>
              <Slider
                label={tr("Minimum Hold")}
                unit={"\u00a0ms"}
                step={50}
                {...num("splashDuration", cfg.splashDuration)}
                about={tr("It stays up this long even when the app is ready sooner, so keep it short.")}
              />
              <Toggle
                checked={cfg.splashShowProgress}
                onChange={(v) => set("splashShowProgress", v)}
                label={tr("Show the Progress Bar")}
              />
            </div>
          </SettingsCard>
        </>
      )}
    </Split>
  );

  const installPanel = (
    <Split
      readOnly={readOnly}
      preview={
        <div className="w-full">
          <p className="micro mb-2">{tr("Install Prompt")}</p>
          <div className="flex items-start gap-3 rounded-2xl border bg-popover p-3.5 shadow-l">
            <AppIcon cfg={cfg} size={40} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">
                {cfg.installTitle || tv("Install {{brandName}}", { brandName: cfg.name })}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                {cfg.installBody ||
                  tv("Add {{brandName}} to your device for a faster, full-screen app that works offline.", { brandName: cfg.name })}
              </p>
              <div className="mt-3 flex items-center gap-2">
                <span className="rounded-lg bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground">
                  {cfg.installButton || trc("Install", "action")}
                </span>
                <span className="px-3 py-1.5 text-sm text-muted-foreground">
                  {tr("Not now")}
                </span>
              </div>
            </div>
          </div>
          <p className="micro mb-2 mt-5">{tr("On iOS")}</p>
          <div className="rounded-2xl border bg-popover p-3.5 text-[13px] leading-snug text-muted-foreground shadow-l">
            {cfg.installIosBody ||
              tv("Tap Share, then Add to Home Screen to use {{brandName}} like an app: full screen, on your home screen.", { brandName: cfg.name })}
          </div>
        </div>
      }
    >
      <SettingsCard
        title={tr("Install Prompt")}
        desc={tr("The banner offering to add the app to a device. Android and desktop Chromium get a real install button; iOS can only be told where the Share menu is, because Apple provides no install API.")}
      >
        <div className="flex flex-col gap-4">
          <Toggle
            checked={cfg.installEnabled}
            onChange={(v) => set("installEnabled", v)}
            label={tr("Show the Install Prompt")}
            hint={tr("Staff can still install from the account menu when this is off.")}
          />
          <FormField label={tr("Title")}>
            <Input
              {...text("installTitle")}
              placeholder={tv("Install {{brandName}}", { brandName: cfg.name })}
              maxLength={60}
            />
          </FormField>
          <FormField label={trc("Body", "text")}>
            <Textarea
              {...text("installBody")}
              rows={2}
              placeholder={tv("Add {{brandName}} to your device for a faster, full-screen app that works offline.", { brandName: cfg.name })}
              maxLength={200}
            />
          </FormField>
          <FormField label={tr("Body (iOS)")}>
            <Textarea
              {...text("installIosBody")}
              rows={2}
              placeholder={tr("Tap Share, then Add to Home Screen…")}
              maxLength={200}
            />
          </FormField>
          <FormField label={tr("Button")}>
            <Input
              {...text("installButton")}
              placeholder={trc("Install", "action")}
              maxLength={24}
            />
          </FormField>
        </div>
      </SettingsCard>
    </Split>
  );

  const offlinePanel = (
    <Split
      readOnly={readOnly}
      preview={
        <div className="flex w-full flex-col gap-5">
          <div>
            <p className="micro mb-2">{tr("Offline")}</p>
            <div className="flex items-center gap-2 rounded-full border bg-popover px-3.5 py-1.5 text-[13px] font-medium text-muted-foreground shadow-m">
              <span
                className="h-2 w-2 rounded-full bg-[rgb(var(--warn))]"
                aria-hidden
              />
              {cfg.offlineText ||
                tr("You're offline: some data may be out of date.")}
            </div>
          </div>
          <div>
            <p className="micro mb-2">{tr("Update Available")}</p>
            <div className="flex items-center gap-3 rounded-xl border bg-popover p-3 pl-4 shadow-l">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground">
                  {cfg.updateTitle || tr("New version available")}
                </p>
                <p className="text-[13px] text-muted-foreground">
                  {cfg.updateBody || tr("Reload to get the latest update.")}
                </p>
              </div>
              <span className="flex-none rounded-lg bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground">
                {cfg.updateButton || tr("Reload")}
              </span>
            </div>
          </div>
          <div>
            <p className="micro mb-2">{tr("Ready Offline")}</p>
            <div className="rounded-xl border bg-popover p-3 pl-4 text-sm font-medium text-foreground shadow-l">
              {cfg.offlineReadyText || tr("Ready to work offline.")}
            </div>
          </div>
        </div>
      }
    >
      <SettingsCard
        title={tr("Offline & Updates")}
        desc={tr("Wording only. When these appear is decided by the service worker (going offline, or a new build finishing its download) and is not a design choice.")}
      >
        <div className="flex flex-col gap-4">
          <FormField label={tr("Offline Notice")}>
            <Input
              {...text("offlineText")}
              placeholder={tr("You're offline: some data may be out of date.")}
              maxLength={120}
            />
          </FormField>
          <FormField label={tr("Ready Offline Confirmation")}>
            <Input
              {...text("offlineReadyText")}
              placeholder={tr("Ready to work offline.")}
              maxLength={120}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={tr("Update Title")}>
              <Input
                {...text("updateTitle")}
                placeholder={tr("New version available")}
                maxLength={60}
              />
            </FormField>
            <FormField label={tr("Update Button")}>
              <Input
                {...text("updateButton")}
                placeholder={tr("Reload")}
                maxLength={24}
              />
            </FormField>
          </div>
          <FormField label={tr("Update Body")}>
            <Input
              {...text("updateBody")}
              placeholder={tr("Reload to get the latest update.")}
              maxLength={120}
            />
          </FormField>
        </div>
      </SettingsCard>
    </Split>
  );

  /**
   * Title bar. The one surface here that only exists once the app is INSTALLED:
   * with window-controls-overlay the OS stops drawing a title bar and the page
   * draws it instead, so this is a real design surface rather than a colour
   * field — and it is invisible from the browser tab you are configuring it in,
   * which is why both themes are previewed side by side.
   */
  const titlebarPanel = (
    <Split
      readOnly={readOnly}
      preview={
        <div className="flex w-full flex-col gap-4">
          <TitleBarPreview cfg={cfg} theme="dark" caption={tr("Dark Theme")} />
          <TitleBarPreview cfg={cfg} theme="light" caption={tr("Light Theme")} />
        </div>
      }
    >
      <SettingsCard
        title={tr("Colour")}
        desc={tr("What the installed window's title bar is painted with. It also colours the small strip the operating system keeps behind the minimise, maximise and close buttons, so the two never disagree.")}
      >
        <div className="flex flex-col gap-4">
          <Field
            label={tr("Treatment")}
            about={
              cfg.titlebarMode === "surface"
                ? tr("Follows your app's own surface in each theme: the window reads as one continuous instrument.")
                : cfg.titlebarMode === "brand"
                  ? tr("Your brand colour, edge to edge. Bold, and the same in both themes: check it against dark.")
                  : tr("Two explicit colours, one per theme.")
            }
          >
            <Segmented
              value={cfg.titlebarMode}
              onChange={(v) => set("titlebarMode", v)}
              options={[
                { value: "surface", label: tr("Match App") },
                { value: "brand", label: tr("Brand Colour") },
                { value: "custom", label: tr("Custom") },
              ]}
            />
          </Field>

          {cfg.titlebarMode === "custom" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Dark Theme")}>
                <input
                  type="color"
                  aria-label={tr("Title bar colour, dark theme")}
                  value={cfg.titlebarDark}
                  onChange={(e) => set("titlebarDark", e.target.value)}
                  className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
                />
              </Field>
              <Field label={tr("Light Theme")}>
                <input
                  type="color"
                  aria-label={tr("Title bar colour, light theme")}
                  value={cfg.titlebarLight}
                  onChange={(e) => set("titlebarLight", e.target.value)}
                  className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
                />
              </Field>
            </div>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Artwork")}
        desc={tr("An optional image behind the bar. It sits on its own layer under the text, so keep it as texture: a low opacity and a wide, quiet image. Anything busy competes with the controls sitting on top of it.")}
      >
        <div className="flex flex-col gap-4">
          <ImageField
            label={tr("Background Image")}
            disabled={readOnly}
            value={draft.titlebarImageUrl || ""}
            onChange={(url) => set("titlebarImageUrl", url || null)}
            shape="wide"
            maxBytes={2_000_000}
            profile="photo"
            upload={uploadTitlebarImage}
            about={tr("Wide and low: roughly 1600×44 on a laptop.")}
          />
          {cfg.titlebarImageUrl && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Slider
                label={tr("Opacity")}
                unit={percentSign()}
                {...num("titlebarImageOpacity", cfg.titlebarImageOpacity)}
                about={tr("Capped at 60%: above that, text on the bar starts to lose contrast.")}
              />
              <Slider
                label={tr("Blur")}
                unit={"\u00a0px"}
                {...num("titlebarBlur", cfg.titlebarBlur)}
                about={tr("Softens detail into texture. A little goes a long way.")}
              />
            </div>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Where This Shows")}
        desc={tr("Installed windows only, on desktop Chromium (Windows, macOS, Linux, ChromeOS).")}
      >
        <div className="flex flex-col gap-3">
          <Warnings
            items={manifestIssues.filter(
              (w) => w.id === "display-blocks-titlebar",
            )}
          />
          <TitleBarStatus />
          {/* @prose:keep nothing on this screen can break the app's header. */}
          <p className="text-sm text-muted-foreground">
            {tr("Nothing here can leave the app without a usable header.")}
          </p>
        </div>
      </SettingsCard>
    </Split>
  );

  const PANELS: Record<string, React.ReactNode> = {
    icon: iconPanel,
    titlebar: titlebarPanel,
    identity: identityPanel,
    splash: splashPanel,
    install: installPanel,
    offline: offlinePanel,
  };

  return (
    <section className={pageShell.wide}>
      {leaveEl}
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={tr("App & PWA")}
        description={tr("How your workspace looks once it's installed: the home-screen icon, the launch screen, and the prompts around installing and going offline.")}
        action={
          canEdit && (
            <div className="flex items-center gap-2">
              {dirty && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setDraft(pwaConfig);
                    setMsg(null);
                  }}
                >
                  {tr("Discard Changes")}
                </Button>
              )}
              <Button
                loading={busy}
                onClick={onSave}
                disabled={!dirty || busy || pwaFailed}
                title={dirty ? undefined : tr("No unsaved changes")}
              >
                {busy ? tr("Saving…") : tr("Save Changes")}
              </Button>
            </div>
          )
        }
      />
      <HubTabs />

      {/* There is one installed app per workspace, so this screen is the same in
          Test and Live (see branding.controller.js). Said here, unprompted,
          because the environment banner sits directly above it and "I am in
          TEST" would otherwise imply "this is not real" — the opposite of the
          truth. */}
      <div className="mb-4">
        <Callout tone="info" title={tr("Same in Test and Live.")}>
          {tr("A workspace has one installed app, so there is nothing to sandbox here: saving applies to the real app in both environments.")}
        </Callout>
      </div>

      {pwaFailed && (
        <div className="mb-4">
          <Callout
            tone="bad"
            title={tr("The saved app design did not load.")}
            action={
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                {tr("Try Again")}
              </Button>
            }
          >
            {tr("Saving is off so the defaults shown here cannot replace your real design.")}
          </Callout>
        </div>
      )}

      {msg && (
        <div className="mb-4">
          <Callout tone={msg.kind === "ok" ? "ok" : "bad"}>{msg.text}</Callout>
        </div>
      )}

      <Tabs
        value={tab}
        onValueChange={setTab}
        label={tr("App and PWA sections")}
        tabs={TABS.map((t) => ({ ...t, label: tr(t.label), content: PANELS[t.value] }))}
      />
    </section>
  );
}
