import * as React from "react";
import { cn } from "@/lib/cn";
import { englishFor } from "@/lib/i18n";
import { textRuns } from "@/lib/text-runs";
import {
  PlusIcon,
  TrashIcon,
  DownloadIcon,
  PencilIcon,
  CheckIcon,
  SearchIcon,
  FilterIcon,
  RefreshIcon,
  SendIcon,
} from "@/components/ui/icons";

type Variant = "default" | "outline" | "ghost" | "destructive" | "confirm";
type Size = "default" | "sm" | "lg" | "icon";

// Auto-icon: infer a leading icon from a button's verb so action buttons read as
// finished without every call site passing one. An explicit `icon` prop always
// wins, and `icon={null}` opts out.
//
// The verb is the first word of the ENGLISH label, whatever the reader's
// language: French often starts with another word ("Mark All Read" is « Tout
// marquer comme lu », "Create Another" is « En créer un autre »), and those
// buttons were plain in French alone (WSP-08). The French verbs below are for a
// label the dictionary does not hold as it stands, one with a name in it.
// "Enregistrer" is both Save and Record: with "un" or "une" after it something
// is being added, otherwise it saves. "Saisir" adds what it names, except when
// it only types a figure ("Saisir le montant").
type IconCmp = React.ComponentType<React.SVGProps<SVGSVGElement>>;
const verbs = (en: string, fr: string) => new RegExp(`^(${en}|${fr})(?![\\p{L}\\p{N}])`, "iu");
const ACTION_ICONS: { re: RegExp; Icon: IconCmp }[] = [
  {
    re: verbs(
      "new|add|create|grant|register|invite|generate|issue|assign|record",
      // @french:keep these are the French verbs
      "nouveau|nouvel|nouvelle|ajouter|créer|accorder|inviter|générer|émettre|attribuer|enregistrer une?|saisir (?:une?|la|les)",
    ),
    Icon: PlusIcon,
  },
  { re: verbs("delete|remove|revoke|archive|purge", "supprimer|retirer|révoquer|archiver|purger"), Icon: TrashIcon },
  { re: verbs("export|download", "exporter|télécharger"), Icon: DownloadIcon },
  { re: verbs("edit|rename", "modifier|renommer"), Icon: PencilIcon },
  {
    re: verbs("save|apply|confirm|enable|approve|mark", "enregistrer|appliquer|confirmer|activer|approuver|marquer"),
    Icon: CheckIcon,
  },
  { re: verbs("search|find", "rechercher|chercher|trouver"), Icon: SearchIcon },
  { re: verbs("filter", "filtrer"), Icon: FilterIcon },
  {
    re: verbs("refresh|reload|retry|sync|renew", "actualiser|recharger|réessayer|synchroniser|renouveler"),
    Icon: RefreshIcon,
  },
  { re: verbs("send|submit", "envoyer|renvoyer|soumettre"), Icon: SendIcon },
];
const iconOfVerb = (label: string): IconCmp | null => ACTION_ICONS.find(({ re }) => re.test(label))?.Icon ?? null;

function inferIcon(children: React.ReactNode): IconCmp | null {
  if (typeof children !== "string") return null;
  const label = children.trim();
  const own = iconOfVerb(label);
  const english = englishFor(label);
  if (!english.length) return own;
  // One French word for two English ones ("Enregistrer"): its own verb decides.
  const icons = english.map(iconOfVerb);
  return own && icons.includes(own) ? own : (icons.find(Boolean) ?? null);
}

const variants: Record<Variant, string> = {
  default: "btn-primary",
  outline: "btn-surface",
  ghost: "hover:bg-accent hover:text-accent-foreground",
  destructive: "bg-destructive text-destructive-foreground hover:opacity-90",
  // The affirmative counterpart of `destructive` (Answer on a ring): the ok
  // token as the ground, the page background as the ink — AA in both themes
  // (scripts/check-contrast.mjs measures the pair).
  confirm: "bg-ok text-background hover:opacity-90",
};
const sizes: Record<Size, string> = {
  default: "h-10 px-[17px] py-2 text-[13px]",
  sm: "h-9 px-3 text-[13px]",
  lg: "h-11 px-6 text-base",
  icon: "h-10 w-10",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  /** Explicit leading icon. Omit to auto-infer from the label verb; pass `null` to opt out. */
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "default",
      size = "default",
      loading,
      disabled,
      children,
      icon,
      // F-02 (parties audit, 14/12/2026): a <button> with no type SUBMITS the
      // form around it, so "Change" beside a picked account manager created the
      // client. A Button is a plain button unless it says type="submit".
      type = "button",
      ...props
    },
    ref,
  ) => {
    const Auto =
      icon === undefined && size !== "icon" ? inferIcon(children) : null;
    const leading = loading ? null : icon !== undefined ? (
      icon
    ) : Auto ? (
      <Auto width={16} height={16} />
    ) : null;
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-[11px] font-semibold transition-all",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "disabled:pointer-events-none disabled:opacity-50",
          variants[variant],
          sizes[size],
          className,
        )}
        {...props}
      >
        {loading && (
          <span
            className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            aria-hidden
          />
        )}
        {leading}
        {/* The spinner goes in FRONT of the label. A label that is a bare text
            node is not where React left it once Chrome or Edge has translated
            the page, and pressing Send on a reply took the whole mail screen
            down (SmartLS, 22 Dec 2026). */}
        {textRuns(children)}
      </button>
    );
  },
);
Button.displayName = "Button";
