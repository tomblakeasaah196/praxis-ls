/**
 * CARD COLOURS — which of the tenant's brand colours paints which part of the
 * signature card.
 *
 * WHAT THIS IS NOT. It is not a colour picker, and the distinction is the whole
 * reason it is allowed to exist next to a rule that says the card's colours are
 * not editable outside Appearance. Nothing here sets a colour: every option is a
 * brand colour the tenant has already chosen, and what gets stored is its NAME.
 * Change that colour in Appearance afterwards and the card follows, because the
 * card was never told a hex.
 *
 * WHY IT WAS NEEDED. The card maps `ink` to the brand's deep accent, `glow` to
 * its glow and `warm` to its primary (signature.palette.js explains why that
 * mapping and not the obvious one). The mapping is right for a brand whose deep
 * accent is its dark colour — and a tenant whose deep accent is their ORANGE
 * gets an orange name with no way to change it short of editing the brand
 * itself, which would move that colour everywhere else in the product too. The
 * gap was never a missing colour, it was a missing mapping.
 *
 * CUSTOM, FOR A SIGNATURE THE THEME DOES NOT CARRY. Smart LS's approved card
 * is deep blue and cyan on a tenant whose Appearance is all orange, so no brand
 * colour could paint it. "Custom" stores a colour on the template alone; the
 * app theme is untouched.
 *
 * EVERYONE ON THE TEMPLATE, NOT JUST YOU. The mapping lives on
 * `signature_template.layout`, so it is MOD-70 and it moves every card rendered
 * from that template at once. The footer says so in words rather than leaving it
 * to be discovered from someone else's mail.
 */
import { AccessLink } from "@/components/ui/access-link";
import { entityCommon } from "@shared";
import * as React from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { RadioGroup } from "@/components/ui/checkbox";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { InfoHint } from "@/components/ui/info-hint";
import * as api from "@/lib/mail-api";
import { errMsg, useResource } from "@/lib/use-resource";

/**
 * The brand colours, in words.
 *
 * Client-side rather than on the wire so `tr()` can reach them — the server
 * sends keys and hexes, which are not language. The keys are Appearance's own
 * field names; the labels are what Appearance calls them on screen, so a person
 * moving between the two screens is choosing from the same list under the same
 * names.
 */
const BRAND_LABEL: Record<api.BrandColorKey, string> = {
  primary: "Primary",
  secondary: "Secondary",
  accent: "Accent",
  accentDeep: "Accent deep",
  accentGlow: "Accent glow",
};

/**
 * What each role paints, for a person who has never read the renderer.
 *
 * The server also sends a `paints` string, and this is not a duplicate of it:
 * that one is the renderer's own description, written beside the CSS, and it is
 * a fallback for a role this screen has not been taught yet. These are the
 * headings, and they are here because they are translated copy.
 */
const ROLE_COPY: Record<
  api.SignatureRole["role"],
  { title: string; paints: string }
> = {
  ink: {
    title: "Name and Headline",
    paints: "The person's name, the website, the motto and the divider rule.",
  },
  glow: {
    title: "Edges and Background",
    paints: "The card's border, its background tint and the middle of the top bar.",
  },
  warm: {
    title: "Accent Marks",
    paints: "The dash beside the job title, and the phone and website icons.",
  },
};

type Role = api.SignatureRole["role"];
type Choice = api.BrandColorKey | "custom";

/** What is chosen on screen: a brand key, or "custom" with its colour in
 *  `hexDraft`. Clearing a role back to the default is a save of `null`. */
type Draft = Partial<Record<Role, Choice>>;

/** The write shape: a brand key, a `#rrggbb`, or `null` for the default. */
type Roles = Partial<Record<Role, api.BrandColorKey | string | null>>;

/** A swatch that opens the system picker, and the code beside it. */
function CustomColour({
  value,
  label,
  disabled,
  onChange,
}: {
  value: string;
  label: string;
  disabled: boolean;
  onChange: (next: string) => void;
}) {
  const resolved = entityCommon.colourInput(value);
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        value={resolved || "#000000"}
        disabled={disabled}
        aria-label={tv("{{label}}: {{value}}", { label, value: tr("picker") })}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-9 flex-none cursor-pointer rounded border bg-transparent p-0.5"
      />
      <Input
        value={value}
        placeholder="#0D5C8A"
        disabled={disabled}
        aria-label={label}
        aria-invalid={(value.trim() !== "" && !resolved) || undefined}
        className="max-w-[140px] font-mono"
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => resolved && resolved !== value && onChange(resolved)}
      />
    </div>
  );
}

export function AccentRoles({
  /** Re-fetch the preview next door: the card is server-rendered, so a saved
   *  colour only appears once it has been asked for again. */
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const toast = useToast();
  // Reading the palette is MOD-70 `view`; saving it is `edit`
  // (`PUT /mail/signature/templates/:id/palette`). Audit S4: offered, then refused.
  const mayEdit = useCan("MOD-70")("edit");
  const { data, error, reload } = useResource(() => api.getSignaturePalette(), []);
  const [busy, setBusy] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  /**
   * What is on screen but not yet saved.
   *
   * Kept separate from `data` rather than written into it so the Save button has
   * something to compare against, and so a failed save leaves the person's
   * choice in front of them instead of snapping back to the server's.
   */
  const [draft, setDraft] = React.useState<Draft>({});
  const [hexDraft, setHexDraft] = React.useState<Partial<Record<Role, string>>>({});
  React.useEffect(() => {
    setDraft({});
    setHexDraft({});
  }, [data]);

  const roles = React.useMemo(
    () => (data && !Array.isArray(data) ? data.roles : []) || [],
    [data],
  );
  const brand = React.useMemo(
    () => (data && !Array.isArray(data) ? data.brand : []) || [],
    [data],
  );
  const template = data && !Array.isArray(data) ? data.template : null;

  const sourceOf = (r: api.SignatureRole): Choice => draft[r.role] ?? r.source;
  const hexOf = (r: api.SignatureRole) => hexDraft[r.role] ?? (r.is_custom ? r.hex : "");
  /** The value a role would save as, or undefined when it is unchanged. */
  const nextOf = (r: api.SignatureRole): string | undefined => {
    const chosen = sourceOf(r);
    if (chosen !== "custom") return chosen !== r.source ? chosen : undefined;
    const hex = entityCommon.colourInput(hexOf(r));
    if (!hex) return undefined;
    return r.is_custom && hex.toLowerCase() === r.hex.toLowerCase() ? undefined : hex;
  };
  const changes = Object.fromEntries(
    roles.map((r) => [r.role, nextOf(r)]).filter(([, v]) => v !== undefined),
  ) as Roles;
  const dirty = Object.keys(changes).length > 0;
  const repointed = roles.filter((r) => r.is_repointed || r.is_custom);

  async function save(next: Roles) {
    if (!template) return;
    setBusy(true);
    setSaveError(null);
    try {
      await api.saveSignaturePalette(template.signature_template_id, next);
      toast.success(tr("Card colours updated"));
      reload();
      onSaved?.();
    } catch (err) {
      setSaveError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /** Hand every role back to the default mapping. `null` is the reset — there is
   *  no separate endpoint, because "the default" is a value like any other. */
  const resetAll = () => save({ ink: null, glow: null, warm: null });

  // The hosts only mount this for a caller who can administer mail, so an error
  // here is a real one — a 403 would mean the capability answer and the grant
  // disagree, which is worth seeing rather than hiding.
  if (error) return <ErrorState message={error} />;
  if (data === null) return <SkeletonTable />;
  if (!template) return null;

  const brandOptions = brand.map((b) => ({
    value: b.key as Choice,
    label: (
      <span className="whitespace-nowrap">
        {tr(BRAND_LABEL[b.key] ?? b.key)}
        {!b.is_set && (
          <span className="text-muted-foreground"> · {tr("default")}</span>
        )}
      </span>
    ),
    swatch: b.hex,
  }));

  return (
    <div className="lux-card space-y-4 p-4">
      <div>
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="text-sm font-semibold">{tr("Card Colours")}</h2>
          <InfoHint label={tr("About card colours")}>
            {tr("A brand colour from Appearance, or a custom colour for the signature alone.")}
          </InfoHint>
          <AccessLink className="ml-auto text-sm underline" to="/settings/appearance">
            {tr("Open Appearance")}
          </AccessLink>
        </div>
      </div>

      {saveError && <ErrorState message={saveError} />}

      {template.kind !== "card" && (
        <Callout tone="info" title={tr("This template is not the card")}>
          {tr(
            "“{name}” renders a plain table, which uses none of these. Switch to the signature card to see them.",
          ).replace("{name}", tr(template.name))}
        </Callout>
      )}

      <div className="space-y-4">
        {roles.map((r) => {
          const copy = ROLE_COPY[r.role];
          const chosen = sourceOf(r);
          const swatch = brand.find((b) => b.key === chosen);
          const customHex = entityCommon.colourInput(hexOf(r));
          const options = [
            ...brandOptions,
            {
              value: "custom" as Choice,
              label: <span className="whitespace-nowrap">{tr("Custom")}</span>,
              swatch: customHex || (r.is_custom ? r.hex : "#ffffff"),
            },
          ];
          return (
            <div key={r.role} className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h3 className="text-sm font-medium">
                  {tr(copy ? copy.title : r.role)}
                </h3>
                {(r.is_repointed || r.is_custom) && (
                  <Pill tone="blue">{tr("changed")}</Pill>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {tr(copy ? copy.paints : r.paints)}
              </p>
              <RadioGroup
                layout="inline"
                aria-label={tr(copy ? copy.title : r.role)}
                value={chosen}
                disabled={busy || !mayEdit}
                onValueChange={(v) => setDraft((d) => ({ ...d, [r.role]: v as Choice }))}
                options={options}
              />
              {chosen === "custom" && (
                <CustomColour
                  value={hexOf(r)}
                  label={tv("{{label}}: {{value}}", { label: tr(copy ? copy.title : r.role), value: tr("Custom") })}
                  disabled={busy}
                  onChange={(v) => setHexDraft((d) => ({ ...d, [r.role]: v }))}
                />
              )}
              {/* The chosen colour in words and in hex. Without it the row's
                  state rests on a ring around a swatch, which is not something
                  a screen reader or a printout carries. */}
              <p className="text-xs text-muted-foreground">
                {tr("Now:")}{" "}
                <span className="font-medium text-foreground">
                  {chosen === "custom" ? tr("Custom") : tr(BRAND_LABEL[chosen] ?? chosen)}
                </span>{" "}
                <span className="font-mono">
                  {chosen === "custom" ? customHex || "" : swatch ? swatch.hex : ""}
                </span>
                {chosen === r.default_source && ` · ${tr("the default")}`}
              </p>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <p className="min-w-[200px] flex-1 text-xs text-muted-foreground">
          {tr(
            "Applies to everyone whose signature uses “{name}”.",
          ).replace("{name}", tr(template.name))}
        </p>
        {mayEdit && repointed.length > 0 && (
          <Button size="sm" variant="outline" disabled={busy} onClick={resetAll}>
            {tr("Back to Brand Defaults")}
          </Button>
        )}
        {mayEdit && (
          <Button size="sm" loading={busy} disabled={busy || !dirty} onClick={() => save(changes)}>
            {tr("Save Colours")}
          </Button>
        )}
      </div>
    </div>
  );
}

export default AccentRoles;
