/**
 * The signature method cards — one component, three audiences.
 *
 * The sender sees them when dispatching, the signer sees them on the public
 * signing page (PR-3), and staff see them when signing in the app. All three
 * render from the SAME catalogue
 * (`signature_preset`, seeded in migration 10741), which is the point: a tenant
 * that renames a card renames it everywhere, and a card that has not shipped
 * cannot appear in one surface and not another.
 *
 * doc/SIGNATURE_ENGINEERING_GUIDE.md §3.3, §3.4.
 */

import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { Pill } from "@/components/ui/pill";
import { ASSURANCE_WORDS, look } from "./signature-vocab";

export type PresetCard = {
  preset_code: string;
  label: string;
  blurb?: string | null;
  tier?: string | null;
  assurance_level: string;
  /**
   * The evidence in words, resolved SERVER-SIDE (services/signatures/presets.js).
   *
   * `ASSURANCE_WORDS` below is the staff app's vocabulary and is English-only,
   * which is right for a screen behind a login and wrong for the public signing
   * page and the verification portal — §3.14 requires FR and EN for everything
   * a counterparty reads. The French signing page rendered "Confirmed by a code
   * sent to your email" under "Cachet numérique" until this field existed.
   *
   * Optional so the staff surfaces keep working unchanged; when present it wins.
   */
  assurance_words?: string | null;
  visual_mark: string;
};

export type SignatureMenu = {
  cards: PresetCard[];
  default: string;
  ceiling?: { signable: boolean; allowsWet: boolean };
};

export function SignatureCard({
  card,
  selected,
  onSelect,
  assuranceWords,
}: {
  card: Pick<PresetCard, "preset_code" | "label" | "blurb" | "tier" | "assurance_level" | "assurance_words">;
  selected?: boolean;
  onSelect?: (code: string) => void;
  /**
   * Plain-language assurance, already translated by the caller.
   *
   * `ASSURANCE_WORDS` is the STAFF app's vocabulary and is English-only, which
   * is right for a screen behind a login and wrong for the public verification
   * portal — §3.14 requires FR and EN for everything a counterparty reads, and
   * the French portal rendered "Confirmed by a code sent to your email"
   * underneath "Cachet numérique". Caught by rendering the page.
   *
   * The portal resolves the words server-side (where the tenant's language
   * lives) and passes them in; every other caller keeps the vocab lookup, so
   * this reuses the card rather than forking it.
   */
  assuranceWords?: string;
}) {
  const interactive = typeof onSelect === "function";
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={interactive ? () => onSelect(card.preset_code) : undefined}
      className={cn(
        "flex w-full flex-col gap-1 rounded-lg border p-3 text-left transition",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "border-primary bg-primary/5 ring-1 ring-primary",
        !selected && "border-border hover:border-primary/60 hover:bg-muted/40",
      )}
    >
      <span className="flex items-center gap-2">
        <span className="text-sm font-semibold">{card.label}</span>
        {card.tier ? (
          <Pill tone="mute" className="shrink-0">
            <span>{tv("Tier {{n}}", { n: card.tier })}</span>
          </Pill>
        ) : null}
      </span>
      {card.blurb ? (
        <span className="text-xs text-muted-foreground">{card.blurb}</span>
      ) : null}
      <span className="text-xs text-muted-foreground">
        {assuranceWords
          ?? card.assurance_words
          ?? tr(look(ASSURANCE_WORDS, card.assurance_level, card.assurance_level))}
      </span>
    </button>
  );
}

/**
 * The ways to sign that this person can use, and no other (SIG-06). The ones
 * that are not available used to be shown greyed out with a reason; a client
 * read them as a page that was broken.
 */
export function SignatureCardGrid({
  menu,
  value,
  onChange,
}: {
  menu: SignatureMenu;
  value: string | null;
  onChange: (code: string) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {menu.cards.map((c) => (
        <SignatureCard key={c.preset_code} card={c} selected={value === c.preset_code} onSelect={onChange} />
      ))}
    </div>
  );
}
